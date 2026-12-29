'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const vm=require('node:vm')
const {createClient,cloudTransport}=require('../staging/client')
const {assemble,html}=require('./staging.cjs')
const {next}=require('../staging/revisions')
const {main,createHandler}=require('../cloudfunctions/moonCatalogTest')
const {dispatch}=require('../cloudfunctions/moonCatalogTest/dispatch')
const seed=require('../cloudfunctions/moonCatalogTest/fixture.json')
const head={op:'head',clientSchema:2}
const part={op:'part',clientSchema:2,releaseId:seed.releaseId,generation:1,blockRevision:0,part:0}
const copy=()=>structuredClone(seed)
const transport=load=>createHandler(load)
const req=(data)=>({currentTarget:{dataset:data}})
const emit=(code)=>new RegExp(code)
const config={appid:'wx0000000000000000',env:'test-sample-env'}
const fakeCloud=fn=>({
  init(options){assert.equal(options.env,config.env);assert.equal(options.traceUser,false)},
  async callFunction({name,config:target,data}){
    assert.equal(name,'moonCatalogTest')
    assert.equal(target.env,config.env)
    return {result:await fn(data)}
  }
})

// Set only in this isolated worker. No test is allowed to target a real database.
delete process.env.TCB_ENV

test('01 · 127.0.0.1 经真实 HTTP 序列化调用 main，首拉四块，复拉只核对头',async t=>{
  const calls=[]
  const server=http.createServer(async (request,response)=>{
    let body=''
    for await(const buffer of request)body+=buffer
    const data=JSON.parse(body)
    calls.push(data)
    response.writeHead(200,{'Content-Type':'application/json'})
    response.end(JSON.stringify(await main(data)))
  })
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
  t.after(()=>new Promise(ok=>{server.close(ok);server.closeAllConnections()}))
  const invoke=async data=>(await fetch('http://127.0.0.1:'+server.address().port,{
    method:'POST',body:JSON.stringify(data),signal:AbortSignal.timeout(4000)
  })).json()
  const c=createClient(cloudTransport(fakeCloud(invoke),config.env),'fixture')
  const first=await c.sync()
  assert.deepEqual(first.items,seed.items)
  assert.equal(first.calls,6)
  assert.equal((await c.sync()).calls,1)
  assert.deepEqual(calls.map(m=>m.op),['head','part','part','part','part','head','head'])
  assert.deepEqual(calls[0],head)
  assert.deepEqual(calls[1],part)
})
test('02 · 只读投影过滤编辑备注与自动附加身份，不接收自选数据源',async()=>{
  const s=copy()
  s.items[0].internalMemo='internal-only'
  const reply=await transport(()=>s)({...part,userInfo:{sample:true}})
  assert.deepEqual(reply.items,seed.items.slice(0,4))
  assert.equal((await main({...head,collection:'other'})).error,'INVALID_REQUEST')
  for(const bad of [null,[],{}, {...head,clientSchema:1},{...part,part:-1},{...part,part:4},{op:'write'}]){
    assert.equal((await main(bad)).error,'INVALID_REQUEST')
  }
})
test('03 · 拒绝非测试环境、真实 ID、重复编号和缺失食材',()=>{
  for(const bad of [{...seed,channel:'other'}, {...seed,generation:0}, {...seed,items:[]},
       {...seed,items:[...seed.items,seed.items[0]]}, {...seed,items:[{...seed.items[0],id:'recipe-real'}]},
       {...seed,items:[{...seed.items[0],ingredients:[]}]}])
    assert.equal(dispatch(head,bad).error,'INVALID_SNAPSHOT')
})
test('04 · 模拟新版本、撤回、暂停、恢复，保持禁用项',async()=>{
  let s=copy()
  const c=createClient(transport(()=>s),'fixture')
  assert.equal((await c.sync()).items.length,16)
  s=next(s,'update')
  const fresh=await c.sync()
  assert.equal(fresh.items.length,17)
  assert.equal(fresh.head.partCount,5)
  s=next(s,'remove')
  assert.equal((await c.sync()).items.length,16)
  assert.equal(dispatch(part,s).error,'STALE_RELEASE')
  s=next(s,'pause')
  await assert.rejects(c.sync(),emit('PAUSED'))
  assert.equal(c.current(),null)
  s=next(s,'resume')
  assert(!(await c.sync()).items.some(r=>r.id==='sim-meat-1'))
})
test('05 · 分块传输中切换版本或在末次复核前撤回，不安装半包',async()=>{
  for(const point of [3,6]){
    let count=0,s=copy()
    const c=createClient(transport(()=>{if(++count===point)s=next(s,'remove');return s}),'fixture')
    await assert.rejects(c.sync(),/STALE_RELEASE|MIXED_VERSION/)
    assert.equal(c.current(),null)
    assert.equal((await c.sync()).items.length,15)
  }
})
test('06 · 拒绝错序、短块、重复记录和泄漏字段',async()=>{
  for(const patch of [r=>r.part++,r=>r.items.pop(),r=>r.items[1]=r.items[0],r=>r.items[0].memo='x']){
    const c=createClient(async e=>{
      const r=await main(e)
      if(r.part===0)patch(r)
      return r
    },'fixture')
    await assert.rejects(c.sync())
    assert.equal(c.current(),null)
  }
})
test('07 · 旧版回滚或撤回名单倒退不恢复已禁用菜',async()=>{
  let s=next(copy(),'remove')
  const c=createClient(transport(()=>s),'fixture')
  await c.sync()
  s=copy()
  await assert.rejects(c.sync(),/ROLLBACK/)
  s={...s,generation:3,releaseId:'test-r3',blockRevision:2}
  await assert.rejects(c.sync(),/LOST_BLOCK/)
  assert.equal(c.current(),null)
})
test('08 · 超期、时钟回拨、断网及重连时不复用失效缓存',async()=>{
  let now=1000,broken=false
  const c=createClient(e=>{if(broken)throw Error('OFFLINE');return main(e)},'fixture',()=>now)
  await c.sync()
  now+=300000
  assert.equal(c.current(),null)
  assert.equal((await c.sync()).calls,6)
  now--
  assert.equal(c.current(),null)
  broken=true
  await assert.rejects(c.sync(),/OFFLINE/)
  assert.equal(c.current(),null)
  broken=false
  assert.equal((await c.sync()).hit,false)
})
test('09 · 并发请求只采纳最新响应',async()=>{
  let release,s=copy(),first=true
  const c=createClient(transport(()=>{
    if(first){first=false;return new Promise(resolve=>{release=resolve})}
    return s
  }),'fixture')
  const late=c.sync()
  s=next(s,'remove')
  await c.sync()
  release(seed)
  await assert.rejects(late,/SUPERSEDED/)
  assert.equal(c.current().head.generation,2)
})
test('10 · 数据库模式未配置或读取失败不回退到模拟包',async()=>{
  const target={source:'database',env:config.env}
  const wrong=createHandler(()=>seed,target,()=> 'another-env')
  assert.equal((await wrong(head)).error,'WRONG_ENV')
  const fail=createHandler(()=>{throw Error('hidden')},target,()=>config.env)
  assert.deepEqual(await fail(head),{error:'SOURCE_UNAVAILABLE'})
  const db=createHandler((source,env)=>{
    assert.equal(source,'database')
    assert.equal(env,config.env)
    return seed
  },target,()=>config.env)
  const c=createClient(db,'database')
  assert.equal((await c.sync()).head.source,'database')
  await assert.rejects(createClient(main,'database').sync(),/INVALID_RESPONSE/)
})
test('11 · 云构建必须指定环境，客户端不带本地菜谱或模拟开关',()=>{
  for(const mode of ['fixture','database']){
    assert.throws(()=>assemble(mode,{}))
    const files=assemble(mode,config)
    const client=Object.entries(files).filter(([k])=>k.startsWith('miniprogram/')).map(([,s])=>s).join('\n')
    assert(!client.includes('香菇鸡片')&&!client.includes('createSimulation'))
    assert(client.includes('wx.cloud'))
    if(mode==='database'){
      assert.equal(JSON.parse(files['seed/active.jsonl'])._id,'active')
      assert.equal(JSON.parse(files['seed/active.jsonl']).releaseId,'test-db-r1')
      assert(!files['cloudfunctions/moonCatalogTest/fixture.json'])
      assert.equal(JSON.parse(files['cloudbaserc.json']).functionRoot,'./cloudfunctions')
      assert.deepEqual(JSON.parse(files['cloudfunctions/moonCatalogTest/target.json']),{source:'database',env:config.env})
      assert.equal(JSON.parse(files['cloudfunctions/moonCatalogTest/package.json']).dependencies['@cloudbase/node-sdk'],'4.3.0')
    }
  }
  assert.throws(()=>cloudTransport(null,''))
})
test('12 · 微信测试页实际脚本取目录并在本地排餐，排除、撤回与暂停即时生效',async t=>{
  const files=assemble('local')
  assert(html(files).includes('初月 · 菜谱联调'))
  const libs={}
  let page
  function load(key){
    if(libs[key])return libs[key].exports
    const file=files['miniprogram/pages/probe/'+key+'.js']
    assert(file,key)
    const m=libs[key]={exports:{}}
    const fn=vm.runInThisContext('(function(module,require,Page){'+file+'\n})',{filename:key})
    fn(m,id=>load(key.slice(0,key.lastIndexOf('/')+1)+id.slice(2)),obj=>page=obj)
    return m.exports
  }
  load('index')
  page.setData=d=>Object.assign(page.data,d)
  t.after(()=>page.onUnload())
  await page.onLoad()
  assert.equal(page.data.rows.length,4)
  assert.equal(page.data.list.length,16)
  page.filterEgg()
  assert(!page.data.list.some(m=>m.title.includes('蛋')))
  page.filterEgg()
  await page.simulate(req({action:'remove'}))
  assert(!page.data.list.some(m=>m.id==='sim-meat-1'))
  assert(!JSON.stringify(page.data.rows).includes('香菇鸡片'))
  await page.simulate(req({action:'pause'}))
  assert(!page.data.ready&&!page.data.rows.length)
})
test('13 · 拒绝来自其他数据源的同版本分块',async()=>{
  const c=createClient(async event=>{
    const reply=await main(event)
    if(event.op==='part')reply.source='database'
    return reply
  },'fixture')
  await assert.rejects(c.sync(),/MIXED_VERSION/)
  assert.equal(c.current(),null)
})
test('14 · 迟到的请求失败不清空更新后的目录',async()=>{
  let fail,first=true
  const c=createClient(e=>{
    if(first){first=false;return new Promise((_,reject)=>{fail=reject})}
    return main(e)
  },'fixture')
  const older=c.sync()
  c.clear()
  const fresh=await c.sync()
  fail(Error('OFFLINE'))
  await assert.rejects(older,/SUPERSEDED/)
  assert.equal(c.current(),fresh)
})
test('15 · 数据库构建产物通过模拟 SDK 读取生成的快照，空集合停止下发',async()=>{
  const files=assemble('database',config)
  const root='cloudfunctions/moonCatalogTest/'
  const settings=JSON.parse(files[root+'target.json'])
  const sample=JSON.parse(files['seed/active.jsonl'])
  const seen=[]
  let data=[sample]
  const db={
    collection(name){seen.push(name);return this},
    doc(id){seen.push(id);return this},
    async get(){return {data}}
  }
  const sdk={init(options){seen.push(options.env);return {database:()=>db}}}
  const modules={'./dispatch':{dispatch},'./target.json':settings,'@cloudbase/node-sdk':sdk}
  const entry={}
  const load=vm.runInThisContext('(function(exports,require,process){'+files[root+'index.js']+'\n})')
  load(entry,key=>modules[key],{env:{TCB_ENV:config.env}})
  const client=createClient(cloudTransport(fakeCloud(entry.main),config.env),'database')
  const result=await client.sync()
  assert.equal(result.calls,6)
  assert.deepEqual(result.items,sample.items)
  assert.deepEqual(seen,Array(6).fill([config.env,'moon_catalog_staging_v2','active']).flat())
  data=[]
  assert.deepEqual(await entry.main(head),{error:'INVALID_SNAPSHOT'})
  await assert.rejects(client.sync(),/INVALID_SNAPSHOT/)
  assert.equal(client.current(),null)
})
