'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const http=require('node:http')
const path=require('node:path')
const vm=require('node:vm')
const {catalog}=require('../planner/season')
const {initial,next}=require('../staging/releases')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')
const {main,createHandler}=require('../cloudfunctions/moonCatalog')
const {version,validateItems,digest}=require('../miniprogram/catalog/contract')
const {createClient}=require('../miniprogram/catalog/client')
const origin=initial(catalog)
const head={clientSchema:3,op:'head'}
const part=(header,n=0)=>({...head,op:'part',...version(header),part:n})
const settings={source:'local',env:''}
const now=Date.UTC(2026,11,29)
function readAll(s){
  const h=dispatch(head,s)
  const items=[]
  for(let n=0;n<h.partCount;n++){
    const block=dispatch(part(h,n),s)
    assert.equal(block.part,n)
    assert.deepEqual(version(block),version(h))
    assert.equal(block.source,'local')
    items.push(...block.items)
  }
  validateItems(items,h)
  return items
}

test('测试渠道下发 150 份试做稿，6 块内容完整，响应与底稿相互隔离',()=>{
  const s=initial(catalog.map(m=>({...m,reviewer:'内部字段',approved:true})))
  const h=dispatch(head,s,'local',now)
  assert.equal(h.channel,'moon-test')
  assert.equal(h.validUntil,now+300000)
  assert.equal(h.total,150)
  assert.equal(h.partCount,6)
  assert.equal(h.digest,digest(s.items))
  const rows=readAll(s)
  assert.deepEqual(rows,origin.items)
  for(const row of rows){
    assert(!('approved' in row||'sourceRef' in row||'reviewer' in row))
    assert.equal(row.revision,1)
    assert.equal(row.imageVersion,1)
  }
  assert.deepEqual(rows.map(m=>m.ingredients),catalog.map(m=>m.ingredients))
  rows[0].steps[0]='不应修改数据源'
  h.blocked.push(rows[0].id)
  assert.deepEqual(s,origin)
  assert.equal(dispatch(part(h,6),s).error,'INVALID_REQUEST')
})

test('只接受只读操作及固定参数，错误请求不读数据库，用户上下文不转发',async()=>{
  let calls=0
  const service=createHandler((...args)=>{
    assert.deepEqual(args,['local',''])
    calls++
    return origin
  },settings,()=>'',()=>now)
  for(const bad of [null,{},[],{...head,clientSchema:2},{...head,op:'rollback'},{...head,op:'remove'},
    {...head,source:'database'},{...head,env:'custom'},{...head,blocked:[]},{...head,people:3},
    {...head,op:'part'},part(origin,-1),part(origin,'1'),{...part(origin),url:'other'}]){
    assert.equal((await service(bad)).error,'INVALID_REQUEST')
  }
  assert.equal(calls,0)
  assert.deepEqual(await service({...head,userInfo:{uid:'internal'}}),dispatch(head,origin,'local',now))
  assert.equal(calls,1)
  assert.equal((await main(head)).error,'WRONG_ENV')
  const offline=createHandler(()=>{throw Error('internal connection details')},settings,()=>'')
  assert.deepEqual(await offline(head),{error:'SOURCE_UNAVAILABLE'})
})

test('整版更新拒绝原地改配方和复用旧图版本，过时请求不能拼块',()=>{
  const items=structuredClone(origin.items)
  const row=items[0]
  row.title='蒸苹果块'
  assert.throws(()=>next(origin,'update',{items}),/REVISION_CONFLICT/)
  row.revision++
  row.art='steam-apple-cubes'
  assert.throws(()=>next(origin,'update',{items}),/IMAGE_CONFLICT/)
  row.imageVersion++
  const s=next(origin,'update',{items})
  row.steps[0]='不应修改快照'
  assert.equal(s.items[0].title,'蒸苹果块')
  assert.equal(s.items[0].steps[0],origin.items[0].steps[0])
  assert.equal(s.generation,2)
  assert.equal(s.releaseId,'menu-r2')
  assert.notEqual(dispatch(head,origin).digest,dispatch(head,s).digest)
  for(const k of ['releaseId','generation','blockRevision']){
    const req=part(s)
    req[k]=k==='releaseId'?'menu-r1':req[k]+1
    assert.equal(dispatch(req,s).error,'STALE_RELEASE')
  }
  const extra={...s.items[0],id:'another-apple',title:'蒸苹果试做',imageVersion:3}
  assert.throws(()=>next(s,'update',{items:s.items.concat(extra)}),/IMAGE_CONFLICT/)
  extra.imageVersion=2
  const newer=next(s,'update',{items:s.items.concat(extra)})
  assert.deepEqual(readAll(newer).at(-1),extra)
  assert.equal(dispatch(part(newer,6),newer).items.length,1)
  assert.throws(()=>next(newer,'update',{items:s.items.concat(s.items[0])}),/DUPLICATE_ID/)
})

test('撤回、暂停、回滚、恢复沿用最新禁用名单，旧内容只按新代次下发',()=>{
  const items=structuredClone(origin.items)
  items[1].revision++
  items[1].title='梨块试做'
  const edited=next(origin,'update',{items})
  const id=origin.items[0].id
  const removed=next(edited,'remove',{id})
  assert.equal(dispatch(part(edited),removed).error,'STALE_RELEASE')
  assert.equal(dispatch(head,removed).total,149)
  assert.throws(()=>next(removed,'remove',{id}),/NOT_AVAILABLE/)
  const paused=next(removed,'pause')
  const h=dispatch(head,paused)
  assert.deepEqual([h.state,h.total,h.partCount,h.digest],['paused',0,0,digest([])])
  assert.equal(dispatch(part(paused),paused).error,'STALE_RELEASE')
  assert.throws(()=>next(paused,'rollback',{snapshot:paused}),/INVALID_ROLLBACK/)
  const restored=next(paused,'rollback',{snapshot:origin})
  assert.equal(dispatch(head,restored).state,'paused')
  const active=next(restored,'resume')
  assert.deepEqual(version(active),{generation:6,releaseId:'menu-r6',blockRevision:1})
  assert.deepEqual(active.blocked,[id])
  assert.deepEqual(readAll(active),origin.items.slice(1))
  assert.deepEqual(readAll(next(active,'update',{items:origin.items})),origin.items.slice(1))
  const last=initial(catalog.slice(0,1))
  assert.equal(dispatch(head,next(last,'remove',{id})).state,'paused')
})

test('渠道或试做稿异常时停止整个版本，私有字段不进入响应',()=>{
  const row=origin.items[0]
  for(const patch of [{channel:'other'},{items:[]},{blocked:[row.id,row.id]},{generation:0},{items:[row,row]},
    {items:[{...row,sourceRef:'内部字段'}]},{items:[{...row,art:'../private'}]},{items:[{...row,imageVersion:0}]},
    {items:[{...row,steps:['<script>']}]},{items:[{...row,ingredients:['苹果 1 斤']}]}]){
    for(const req of [head,part(origin)])assert.deepEqual(dispatch(req,{...origin,...patch}),{error:'INVALID_SNAPSHOT'})
  }
})

// Run the unmodified entry point with just the SDK and target config mocked.
function loadDatabase(){
  const dir=path.resolve(__dirname,'../cloudfunctions/moonCatalog')
  const env='isolated-sandbox'
  const calls=[]
  const db={status:200,error:null,data:[{snapshot:origin}]}
  const sdk={init(config){
    calls.push(config)
    return {rdb:()=>({
      from(name){calls.push(name);return this},
      select(columns){calls.push(columns);return this},
      async eq(key,value){
        calls.push(key,value)
        if(db.fail)throw Error('internal runtime detail')
        return db
      }
    })}
  }}
  const files={'./dispatch':require('../cloudfunctions/moonCatalog/dispatch'),'./target.json':{env},'@cloudbase/node-sdk':sdk}
  const source=fs.readFileSync(path.join(dir,'index.js'),'utf8')
  const load=vm.runInThisContext('(function(exports,require,process){'+source+'\n})')
  const entry={},runtime={env:{TCB_ENV:env,TENCENTCLOUD_SECRETID:'id',TENCENTCLOUD_SECRETKEY:'sk',TENCENTCLOUD_SESSIONTOKEN:'st'}}
  load(entry,k=>files[k],runtime)
  return {entry,runtime,env,calls,db}
}

test('云函数真实入口验证目标环境，PostgreSQL 只读活动行的快照列，拒绝无效行和客户端选择表名',async()=>{
  const {entry,runtime,env,calls,db}=loadDatabase()
  runtime.env.TCB_ENV='wrong-environment'
  assert.equal((await entry.main(head)).error,'WRONG_ENV')
  assert.equal(calls.length,0)
  runtime.env.TCB_ENV=env
  assert.equal((await entry.main({...head,table:'other'})).error,'INVALID_REQUEST')
  assert.equal(calls.length,0)
  const h=await entry.main(head)
  assert.equal(h.source,'database')
  assert.equal(h.total,150)
  assert.deepEqual((await entry.main(part(h))).items,origin.items.slice(0,25))
  assert.deepEqual(calls,Array(2).fill([{env},'moon_catalog_test_v3','snapshot','id','active']).flat())
  for(const data of [[],origin,[origin],[{snapshot:origin},{snapshot:origin}],[{snapshot:JSON.stringify(origin)}]]){
    db.data=data
    assert.equal((await entry.main(head)).error,'INVALID_SNAPSHOT')
  }
})

test('兼容函数 V1 临时身份和 V2 平台绑定凭据，缺少身份或 PG 错误时停止下发，不泄漏内部错误',async()=>{
  const {entry,runtime,calls,db}=loadDatabase()
  for(const field of ['TENCENTCLOUD_SECRETID','TENCENTCLOUD_SECRETKEY','TENCENTCLOUD_SESSIONTOKEN']){
    const value=runtime.env[field]
    delete runtime.env[field]
    assert.deepEqual(await entry.main(head),{error:'SOURCE_UNAVAILABLE'})
    runtime.env[field]=value
  }
  assert.equal(calls.length,0)
  runtime.env={TCB_ENV:runtime.env.TCB_ENV}
  assert.deepEqual(await entry.main({...head,userInfo:{CLOUDBASE_APIKEY:'mock'}}),{error:'SOURCE_UNAVAILABLE'})
  assert.equal(calls.length,0)
  runtime.env.CLOUDBASE_APIKEY='v2'
  assert.equal((await entry.main(head)).total,150)
  assert.deepEqual(calls[0],{env:runtime.env.TCB_ENV})
  for(const patch of [{status:403},{status:200,error:{message:'access denied'}},{error:null,fail:true}]){
    Object.assign(db,patch)
    assert.deepEqual(await entry.main(head),{error:'SOURCE_UNAVAILABLE'})
  }
})

test('127.0.0.1 经 HTTP 连接小程序客户端与云函数 main，首拉 8 次、复查 1 次并验证暂停与回滚',async t=>{
  const {entry,db}=loadDatabase()
  const requests=[]
  const server=http.createServer(async(req,res)=>{
    try{
      let body=''
      for await(const chunk of req)body+=chunk
      const event=JSON.parse(body)
      requests.push(event)
      const data=await entry.main(event)
      res.writeHead(200,{'Content-Type':'application/json'})
      res.end(JSON.stringify(data))
    }catch(_){res.writeHead(400);res.end()}
  })
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
  t.after(()=>new Promise(ok=>{server.close(ok);server.closeAllConnections()}))
  const url='http://127.0.0.1:'+server.address().port
  const transport=async event=>{
    const r=await fetch(url,{method:'POST',body:JSON.stringify(event),signal:AbortSignal.timeout(4000)})
    if(!r.ok)throw Error('HTTP')
    return r.json()
  }
  const client=createClient({transport,source:'database'})
  const first=await client.sync()
  assert.deepEqual(first.items,origin.items)
  assert.deepEqual(requests,[head,...Array.from({length:6},(_,i)=>part(origin,i)),head])
  assert.equal((await client.sync()).items,first.items)
  assert.deepEqual(requests.slice(8),[head])
  const row=db.data[0]
  row.snapshot=next(origin,'remove',{id:origin.items[0].id})
  assert.equal((await client.sync()).items.length,149)
  row.snapshot=next(row.snapshot,'pause')
  await assert.rejects(client.sync(),/PAUSED/)
  assert.equal(client.current(),null)
  row.snapshot=next(next(row.snapshot,'rollback',{snapshot:origin}),'resume')
  const restored=await client.sync()
  assert.equal(restored.head.generation,5)
  assert.deepEqual(restored.items,origin.items.slice(1))
})
