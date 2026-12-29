'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {catalog}=require('../planner/season')
const {initial,next}=require('../staging/releases')
const {project,writeNew}=require('./cloud-project.cjs')
const {createMenu}=require('../miniprogram/pages/today/menu')
const {run,preview}=require('./delivery.cjs')
const settings={env:'test-isolated',bucket:'test-files',appid:'wx0000000000000000'}
const event=dataset=>({currentTarget:{dataset}})
const lunch=event({slot:'lunch'})
const start=initial(catalog)
const pause=async()=>new Promise(resolve=>setTimeout(resolve,38))

function setup(t,mode='database'){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'moon-test-project-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const out=project(mode,start,settings)
  writeNew(path.join(dir,'app'),out)
  const load=file=>require(path.join(dir,'app',file))
  const state={out,current:start,calls:[],files:[],storage:new Map(),offline:false,now:Date.parse('2026-01-18T05:00:00Z')}
  t.mock.method(Date,'now',()=>state.now)
  const {createHandler}=load('cloudfunctions/moonCatalog/index.js')
  const serve=createHandler(()=>state.current,{source:'database',env:settings.env},()=>settings.env)
  global.wx={
    cloud:{
      init:options=>{assert.deepEqual(options,{env:settings.env,traceUser:false})},
      callFunction:async ({name,config,data})=>{
        assert.equal(name,'moonCatalog')
        assert.deepEqual(config,{env:settings.env})
        state.calls.push(data)
        if(state.offline)throw Error('offline')
        if(state.hold)await state.hold
        return {result:await serve(data)}
      },
      downloadFile:async({fileID})=>{
        state.files.push(fileID)
        if(state.badImage||state.offline)throw Error('no photo')
        return {tempFilePath:'wxfile://tmp/'+fileID.split('/').slice(-2).join('-')}
      }
    },
    getStorageSync:key=>structuredClone(state.storage.get(key)||''),
    setStorageSync:(key,value)=>state.storage.set(key,structuredClone(value)),
    removeStorageSync:key=>state.storage.delete(key),
    showModal:opts=>{state.modal=opts},
    setClipboardData:opts=>{state.copied=opts.data},
    showToast:opts=>{state.toast=opts.title}
  }
  state.load=async()=>{
    let p
    global.Page=value=>{p=value}
    const file=path.join(dir,'app/miniprogram/pages/today/index.js')
    delete require.cache[file]
    require(file)
    p.setData=delta=>Object.assign(p.data,structuredClone(delta))
    t.after(()=>p.onUnload())
    await p.onLoad()
    return p
  }
  return state
}
test('本地交付包离线工作，按需读图，真实测试包不夹带模拟目录',async t=>{
  const s=setup(t,'local')
  const p=await s.load()
  assert(p.data.ready)
  assert.equal(s.calls.length,0)
  assert.equal(p.visibleItems.length,150)
  await pause()
  assert(p.data.rows.every(r=>r.art.startsWith('/plates/')))
  const cloud=project('database',start,settings)
  assert(!Object.keys(cloud).some(k=>k.includes('sample')||k.includes('/catalog/dispatch')||k.includes('quick-')))
  assert(!Object.entries(cloud).some(([k,v])=>k.startsWith('miniprogram/')&&String(v).includes('fast-84')))
  assert(!cloud['data/active.json'])
  assert.match(cloud['data/active.sql'],/INSERT INTO public\.moon_catalog_test_v3/)
  assert(!s.out['data/active.sql'])
  assert.deepEqual(JSON.parse(s.out['data/active.json']),start)
  assert.throws(()=>project('database',start,{}))
  assert.throws(()=>project('production',start,settings))
})
test('微信包真实入口对接模拟 SDK，检查请求不携带任何家庭字段，同版不重复下载',async t=>{
  const s=setup(t)
  const p=await s.load()
  assert.equal(s.calls.length,8)
  assert.equal(p.data.versionLabel,'menu-r1 · 150 道')
  await pause()
  assert.equal(s.files.length,4)
  assert(s.files.every(url=>url.startsWith('cloud://test-isolated.test-files/moon-test/')))
  assert(p.data.rows.every(r=>r.art.startsWith('wxfile://')))
  p.settings()
  p.mineItem(event({key:'exclude'}))
  p.pick(event({key:'鸡蛋',kind:'exclude'}));p.confirmMine()
  p.mineToday()
  p.swap(lunch);await p.confirmSet()
  assert.equal(s.calls.length,9)
  for(const c of s.calls)assert(Object.keys(c).every(k=>['op','clientSchema','part','releaseId','generation','blockRevision'].includes(k)))
  const count=s.files.length
  await p.syncDirectory()
  assert.equal(s.files.length,count)
  p.onUnload()
  const again=await s.load()
  assert.equal(s.calls.length,11)
  assert(again.data.ready)
})
test('真实新增 ID 进入推荐，保留在库外的家庭忌口和库存，下架版本不能回退内置试做稿',async t=>{
  const s=setup(t)
  const p=await s.load()
  p.profile.exclude=['鸡蛋']
  p.profile.inventory=[{name:'鸡蛋',qty:3,unit:'个'}]
  const sample={...start.items.find(m=>m.id==='steam-apple'),id:'new-fruit',title:'新版蒸苹果',art:'fresh-apple'}
  s.current=next(start,'update',{items:[sample]})
  assert(await p.syncDirectory())
  assert.equal(p.data.rows[3].meal.id,'new-fruit')
  assert.equal(p.data.rows[1].meals.length,0)
  assert.deepEqual(p.profile.exclude,['鸡蛋'])
  assert.equal(p.profile.inventory.length,1)
  s.current=next(s.current,'rollback',{snapshot:start})
  await p.syncDirectory()
  assert(p.data.rows.flatMap(r=>r.meals).every(m=>!m.tags.includes('鸡蛋')))
  assert.throws(()=>createMenu([{...sample,ingredients:['新食材 1 克']}]))
  assert.throws(()=>createMenu([{...sample,ingredients:['苹果 1 个']}]))
})
test('主菜修订或撤回使旧详情及复制失效，确认记录只保留原版未变的菜',async t=>{
  const s=setup(t)
  const p=await s.load()
  p.settings();p.mineItem(event({key:'storage'}));p.rememberChange({detail:{value:true}});p.confirmMine();p.mineToday()
  p.swap(lunch);await p.confirmSet()
  const id=p.data.rows[1].meals[1].id
  p.detail(lunch);p.copy()
  s.current=next(start,'update',{items:start.items.map(m=>m.id===id?{...m,revision:2,title:'改版主菜',imageVersion:2}:m)})
  await s.modal.success({confirm:true})
  assert(!s.copied)
  assert.equal(p.data.sheet,'')
  assert.deepEqual(p.data.detailMeals,[])
  assert.equal(p.data.rows[1].confirmed.length,3)
  p.swap(lunch);await p.confirmSet()
  assert.equal(s.storage.get('firstMoon.meals.v1').versions[id],2)
  p.onUnload()
  const again=await s.load()
  assert.equal(again.data.rows[1].confirmed.length,4)
  again.swap(lunch)
  s.current=next(s.current,'remove',{id})
  await again.confirmSet()
  assert.equal(again.data.rows[1].confirmed.length,3)
  assert(!again.data.rows.flatMap(r=>r.meals).some(m=>m.id===id))
  assert(!again.data.courseRows.length)
})
test('断网短期只读，禁止复制与确认。到期或冷启动断网均隐藏菜谱，暂停时可编辑家庭资料',async t=>{
  const s=setup(t)
  const p=await s.load()
  s.offline=true
  p.detail(lunch);p.copy();await s.modal.success({confirm:true})
  assert(!s.copied)
  assert(p.data.offline)
  p.close();p.swap(lunch);await p.confirmSet()
  assert.deepEqual(p.profile.choices,{})
  assert(p.data.ready)
  s.now+=300001
  p.checkTime()
  assert(!p.data.ready)
  assert.equal(p.data.rows.length,0)
  p.onUnload()
  const again=await s.load()
  assert(!again.data.ready)
  s.offline=false;s.current=next(start,'pause')
  await again.syncDirectory()
  assert.equal(again.data.catalogNote,'菜谱已暂停供应')
  again.settings();again.mineItem(event({key:'kitchen'}))
  again.kitchenChange(event({key:'people',value:4}));again.confirmMine()
  s.current=next(s.current,'resume')
  assert(await again.syncDirectory())
  assert.equal(again.ctx.people,4)
})
test('异步复核期间放弃选择不会提交，图片异常只影响插画，重试后恢复',async t=>{
  const s=setup(t)
  s.badImage=true
  const p=await s.load()
  await pause()
  assert(p.data.rows.every(r=>r.art==='/assets/spot/bowl.png'&&r.meal.steps.length))
  s.badImage=false
  await p.directoryStatus()
  await pause()
  assert(p.data.rows.every(r=>r.art.startsWith('wxfile://')))
  p.swap(lunch)
  let resume
  s.hold=new Promise(r=>{resume=r})
  const delayed=p.confirmSet()
  p.close()
  resume()
  await delayed
  assert.deepEqual(p.profile.choices,{})
})
test('无云环境可直接复跑 12 步目录模拟及生成浏览器交互稿',async()=>{
  const report=await run()
  assert.equal(report.length,12)
  assert.equal(report.at(-1).visible,149)
  assert.match(preview(),/模拟分块中断/)
})
