'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const http=require('node:http')
const path=require('node:path')
const {listen}=require('./operations.cjs')
const {createClient}=require('../miniprogram/catalog/client')
const {loadSharp,MAX_BYTES}=require('./ops-art.cjs')

test('辅助审校只读并区分两区，拒绝旧版本和客户端自带配方',async t=>{
  const {get,post}=await setup(t)
  const url='/api/nutrition'
  const read=async()=>await (await get(url)).json()
  const data=await read()
  assert.equal(data.ai,'disabled')
  assert.equal(data.summary.total,150)
  const row=data.rows.find(r=>r.id==='steam-apple')
  const input={mode:'demo',id:row.id,token:row.token}
  const before=await (await get('/api/recipe?id=steam-apple')).json()
  const result=await post(url+'/assist',input)
  assert.equal((await result.json()).mode,'demo')
  assert.deepEqual(await (await get('/api/recipe?id=steam-apple')).json(),before)
  await rejected(await post(url+'/assist',{...input,mode:'local'}),400)
  await rejected(await post(url+'/assist',{...input,payload:{}}),400)
  await rejected(await post(url+'/assist?lab=1',input),400)
  await rejected(await get(url+'/assist',{method:'POST'}),403)
  before.record.notes='只在编辑区保留'
  const change=await post('/api/edit',{id:row.id,rev:before.rev,action:'save',record:before.record})
  assert.equal(change.status,200)
  await rejected(await post(url+'/assist',input),400)
  const newer=await read()
  assert(!JSON.stringify(newer).includes(before.record.notes))
  assert.notEqual(newer.rows.find(r=>r.id===row.id).token,row.token)
})

async function setup(t,albumOptions){
  const temp=fs.realpathSync(os.tmpdir())
  const base=fs.mkdtempSync(path.join(temp,'moon-http-'))
  const pool=await require('./pg-test.cjs').testPool(t)
  const server=await listen({port:0,base,pool,albumOptions})
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve))
    assert.equal(path.dirname(base),temp)
    assert(path.basename(base).startsWith('moon-http-')&&fs.lstatSync(base).isDirectory())
    fs.rmSync(base,{recursive:true,force:true})
  })
  assert.equal(server.address().address,'127.0.0.1')
  const origin='http://127.0.0.1:'+server.address().port
  const get=(suffix,options)=>fetch(origin+suffix,options)
  const post=(suffix,value,mime='application/json')=>get(suffix,{
    method:'POST',headers:{origin,'X-Moon-Desk':'1','Content-Type':mime},
    body:mime==='application/json'?JSON.stringify(value):value
  })
  return {base,origin,get,post}
}
async function rejected(response,status){
  assert.equal(response.status,status)
  assert.equal(response.headers.get('Access-Control-Allow-Origin'),null)
  const obj=await response.json()
  assert.deepEqual(Object.keys(obj),['error'])
  assert.match(obj.error,/[\u4e00-\u9fff]/)
  assert.doesNotMatch(obj.error,/[\\/]|\bat Object\b/)
}

test('模拟档案按浏览器与工作区隔离，设备编号只区分缓存，后台接口不包含留言',async t=>{
  const {origin,get,post}=await setup(t)
  const url='/api/household?target=sim'
  const read={op:'read'}
  await rejected(await post('/api/household',read),404)
  const initial=await post(url,read)
  const header=initial.headers.get('set-cookie')
  assert.match(header,/HttpOnly; SameSite=Strict/)
  const cookie=header.split(';')[0]
  const call=async(data,query='')=>(await get(url+query,{
    method:'POST',headers:{cookie,origin,'X-Moon-Desk':'1','Content-Type':'application/json'},body:JSON.stringify(data)
  })).json()
  const {account}=await initial.json()
  const now=Date.now(),date=require('../miniprogram/recipes/plan').dateAt(now)
  const value={profile:require('../miniprogram/pages/today/menu').restore(),
    entries:{[date]:{note:'仅合成数据蓝色帆船',createdAt:now,updatedAt:now}}}
  const write={op:'write',value,revision:0,account}
  assert.equal((await (await post(url,write)).json()).error,'UNAUTHORIZED')
  assert.equal((await call({...read,account})).error,'INVALID_REQUEST')
  assert.equal((await call(write)).revision,1)
  assert.deepEqual((await call(read,'&device=2')).value,value)
  assert.equal((await call(read,'&lab=1')).value,null)
  assert.equal((await call(write,'&lab=1')).error,'ACCOUNT_CHANGED')
  assert.equal((await (await post(url,read)).json()).value,null)
  assert.doesNotMatch(await (await get('/api/state')).text(),/蓝色帆船|moon_household|firstMoon\.meals/)
})

test('图片仅向匹配的模拟账号和区域返回，不能直接链接，未审、跨账号与删除后不取图',async t=>{
  let now=Date.now()
  const {origin,get,post}=await setup(t,{clock:()=>now})
  const root='/api/household/album',suffix='?target=sim'
  const call=(cookie,event,route='',query=suffix,extra={})=>get(root+route+query,{
    method:'POST',headers:{origin,cookie,'X-Moon-Desk':'1','Content-Type':'application/json',...extra},
    body:Buffer.isBuffer(event)?event:JSON.stringify(event)
  })
  const status=async()=>{
    const response=await post(root+suffix,{op:'status'})
    const cookie=response.headers.get('set-cookie').split(';')[0]
    return {cookie,account:(await response.json()).account}
  }
  const a=await status(),b=await status()
  assert.notEqual(a.account,b.account)
  const act=async(op,fields={})=>(await call(a.cookie,{account:a.account,op,...fields})).json()
  assert.deepEqual(await act('consent'),{ok:true})
  const {id}=await act('prepare')
  const input=await loadSharp()({create:{width:80,height:64,channels:3,background:'#fee'}}).png().toBuffer()
  const send=async who=>(await call(who.cookie,input,'/confirm',suffix,{
    'Content-Type':'image/png','X-Moon-Album':who.account,'X-Moon-Photo':id
  })).json()
  assert.ok((await send(b)).error)
  assert.equal((await send(a)).status,'pending')
  const view=(who,query)=>call(who.cookie,{account:who.account,id,thumb:true},'/view',query)
  assert.equal((await (await view(a)).json()).error,'NOT_FOUND')
  await rejected(await get(root+'/view'+suffix),404)
  await rejected(await post(root,{op:'status'}),404)
  assert.equal((await act('review',{id})).error,'INVALID_REQUEST')
  now+=1100
  const image=await view(a)
  assert.equal(image.headers.get('content-type'),'image/jpeg')
  assert.equal(image.headers.get('cache-control'),'no-store')
  await image.arrayBuffer()
  assert.ok((await (await view(b)).json()).error)
  assert.equal((await (await view(a,suffix+'&lab=1')).json()).error,'ACCOUNT_CHANGED')
  assert.ok((await act('remove',{id})).ok)
  assert.equal((await (await view(a)).json()).error,'NOT_FOUND')
})

test('本机入口采用静态白名单，同源与请求头检查在创建工作区前执行',async t=>{
  const {base,origin,get,post}=await setup(t)
  const wrongHost=await new Promise((resolve,reject)=>{
    http.get(origin+'/api/state',{headers:{Host:'localhost:'+new URL(origin).port}},res=>{
      res.resume()
      resolve(res.statusCode)
    }).on('error',reject)
  })
  assert.equal(wrongHost,403)
  const page=await get('/')
  assert.ok((await page.text()).includes('src="/app.js"'))
  assert.match((await get('/app.js')).headers.get('Content-Type'),/^text\/javascript/)
  assert.equal(page.headers.get('Cache-Control'),'no-store')
  assert.equal(page.headers.get('Cross-Origin-Resource-Policy'),'same-origin')
  assert.doesNotMatch(page.headers.get('Content-Security-Policy'),/unsafe-/)
  for(const url of ['/scripts/operations.cjs','/core.js','/art/a%2fb','/spot/app.js','/.git/config','/api/edit'])
    await rejected(await get(url),404)
  await rejected(await get('/api/state?lab=1&lab=0'),400)
  await rejected(await get('/api/state',{headers:{origin:'https://example.invalid'}}),403)
  await rejected(await get('/api/state',{headers:{'Sec-Fetch-Site':'same-site'}}),403)
  await rejected(await get('/api/edit',{method:'OPTIONS'}),405)
  for(const h of [{origin},{'X-Moon-Desk':'1'},{origin:'null','X-Moon-Desk':'1'},{origin:origin+'0','X-Moon-Desk':'1'}]){
    await rejected(await get('/api/edit',{method:'POST',headers:{...h,'Content-Type':'application/json'},body:'{"action":"new"}'}),403)
  }
  await rejected(await post('/api/edit','{}','text/plain'),415)
  await rejected(await post('/api/edit',[]),400)
  await rejected(await get('/api/edit',{method:'POST',headers:{origin,'X-Moon-Desk':'1','Content-Type':'application/json'},body:'{'}),400)
  assert.deepEqual(fs.readdirSync(base),[])
})

test('工作区与演练区独立建库，可新增、读取、保存和导出草稿',async t=>{
  const {get,post,base}=await setup(t)
  const work=await (await get('/api/state')).json()
  assert.equal(work.lab,false)
  assert.equal(work.storage,'PostgreSQL')
  assert.equal(work.rows.length,150)
  assert.deepEqual(fs.readdirSync(base),['work'])
  await rejected(await post('/api/edit',{action:'example'}),400)
  const {id}=await (await post('/api/edit?lab=1',{action:'new'})).json()
  assert.match(id,/^local-/)
  const {record,rev}=await (await get('/api/recipe?lab=1&id='+id)).json()
  assert.equal(record.status,'草稿')
  record.title='本机编辑测试'
  const save={action:'save',id,rev,record}
  const result=await (await post('/api/edit?lab=1',save)).json()
  assert.equal(result.rev,rev+1)
  await rejected(await post('/api/edit?lab=1',save),400)
  await rejected(await get('/api/recipe?id='+id),400)
  const archive=await get('/api/export?lab=1')
  assert.match(archive.headers.get('Content-Disposition'),/^attachment;/)
  const data=await archive.json()
  assert.equal(data.records.length,151)
  assert.equal(data.records.find(r=>r.recipeId===id).title,record.title)
  assert.equal(data.publishable,false)
  assert.equal((await (await get('/api/state')).json()).rows.length,150)
})

test('D 首页以本机目录预览，提交、回滚与已撤回菜谱遵循真实客户端协议',async t=>{
  const {get,post}=await setup(t)
  const response=await get('/today?lab=1')
  const page=await response.text()
  const csp=response.headers.get('Content-Security-Policy')
  assert.match(csp,/script-src 'self' 'unsafe-inline'/)
  assert.doesNotMatch(csp,/unsafe-eval/)
  assert.ok(page.includes('返回演练区')&&page.includes('wx.previewScope=true'))
  assert.doesNotMatch(page,/navigator\.geolocation|fetch\(o\.url/)
  assert.ok(page.includes("fetch('/api/catalog'+suffix")&&page.includes("fetch('/art/'+match[1]+suffix"))
  assert.ok(page.includes('const memory=new Map()')&&page.includes('URL.createObjectURL(await response.blob())'))
  const transport=async request=>(await post('/api/catalog?lab=1',request)).json()
  const client=createClient({source:'local',transport})
  const prior=await client.sync()
  assert.equal(prior.items.length,150)
  const id=prior.items[0].id
  const remove={action:'remove',expect:1,id,actor:'测试人',note:'撤回演练'}
  const preview=await (await post('/api/preview?lab=1',remove)).json()
  assert.equal(preview.generation,2)
  assert.deepEqual(preview.blocked,[id])
  assert.equal((await client.sync()).head.generation,1)
  const commit=await (await post('/api/commit?lab=1',remove)).json()
  assert.equal(commit.generation,2)
  assert.equal(commit.sync.status,'synced')
  const target=createClient({source:'database',transport:async request=>(await post('/api/catalog?lab=1&target=sim',request)).json()})
  const received=await target.sync()
  assert.equal(received.head.generation,2)
  assert.equal(received.items.length,149)
  await rejected(await post('/api/sync?target=cloud',{expect:1}),400)
  await rejected(await post('/api/sync',{expect:1,target:'real'}),400)
  await rejected(await post('/api/sync',{expect:1,simulateFailure:true}),400)
  await rejected(await post('/api/sync?lab=1',{expect:1}),400)
  const item=received.items[0]
  const image=await get('/art/'+item.art+'?target=sim&lab=1&v='+item.imageVersion)
  assert.equal(image.headers.get('content-type'),'image/png')
  await rejected(await get('/art/'+item.art+'?target=sim&v='+item.imageVersion),404)
  await rejected(await post('/api/commit?lab=1',remove),400)
  const next=await client.sync()
  assert.equal(next.items.length,149)
  assert.ok(!next.items.some(row=>row.id===id))
  const rolled=await (await post('/api/commit?lab=1',{...remove,action:'rollback',expect:2,target:1})).json()
  assert.equal(rolled.generation,3)
  assert.equal(rolled.sync.target,3)
  assert.deepEqual((await target.sync()).head.blocked,[id])
  assert.deepEqual((await client.sync()).head.blocked,[id])
  const head=await (await post('/api/catalog',{op:'head',clientSchema:3})).json()
  assert.equal(head.total,150)
  assert.equal(head.generation,1)
  await rejected(await post('/api/catalog',{}),400)
})

test('图片路径缺失时返回静态占位，拦截异常类型、无效图片和超限请求',async t=>{
  const {get,post}=await setup(t)
  for(const route of ['/art/missing?sm=1','/spot/missing']){
    const missing=await get(route)
    assert.match(missing.headers.get('Content-Type'),/^image\/svg\+xml/)
    assert.doesNotMatch(await missing.text(),/script|missing/)
  }
  await rejected(await post('/api/upload','<svg>','image/svg+xml'),415)
  await rejected(await post('/api/upload','abc','image/png'),400)
  await rejected(await post('/api/upload',Buffer.alloc(MAX_BYTES+1),'application/octet-stream'),413)
})

test('上传原始图片后可加载标准版和缩略图，演练区配图无法从工作区读取',async t=>{
  let sharp
  try{sharp=loadSharp()}catch(e){assert.match(e.message,/npm install/);return t.skip('本机未安装 sharp')}
  const {get,post}=await setup(t)
  const image=await sharp({create:{width:600,height:300,channels:3,background:'#cc7454'}}).jpeg().toBuffer()
  const upload=await (await post('/api/upload?lab=1',image,'image/jpeg')).json()
  assert.match(upload.key,/^upload-[a-f0-9]+$/)
  const route='/art/'+upload.key
  for(const [suffix,width] of [['?lab=1',400],['?sm=1&lab=1',112]]){
    const result=await get(route+suffix)
    assert.equal(result.headers.get('Content-Type'),'image/png')
    const meta=await sharp(Buffer.from(await result.arrayBuffer())).metadata()
    assert.equal(meta.width,width)
  }
  assert.match((await get(route)).headers.get('Content-Type'),/svg/)
})
