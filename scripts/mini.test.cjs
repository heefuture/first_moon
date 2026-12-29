'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const menu=require('../miniprogram/pages/today/menu')
const {catalog}=require('../miniprogram/engine/season')
const publication=require('../miniprogram/recipes/publication')
const {shiftDate}=require('../miniprogram/recipes/selection')
const {samples}=require('./season.cjs')
const {fixed}=require('../planner/households')
const event=(dataset,value)=>({currentTarget:{dataset},detail:{value}})
const date='2026-01-18'
const selected=p=>menu.snapshot(p.data.rows)
const raw=()=>({exclude:[],prefer:[],choices:{}})
function page(t,initial=''){
  t.mock.method(Date,'now',()=>Date.parse(date+'T05:00:00Z'))
  let p
  const io={cache:initial,writes:0,alerts:[],confirm:true}
  global.Page=value=>{p=value}
  global.wx={
    getStorageSync:()=>structuredClone(io.cache),
    setStorageSync(key,data){assert.equal(key,'firstMoon.meals.v1');io.cache=structuredClone(data);io.writes++},
    removeStorageSync(){io.cache=null},
    showToast:({title})=>io.alerts.push(title),
    showModal:o=>o.success({confirm:io.confirm}),
    setClipboardData:o=>{io.copy=o.data}
  }
  const file=require.resolve('../miniprogram/pages/today/index')
  delete require.cache[file]
  require(file)
  p.io=io
  p.setData=patch=>{
    assert(!('result' in patch||'plan' in patch))
    Object.assign(p.data,structuredClone(patch))
  }
  p.onLoad()
  return p
}
test('记录沿用本机保存开关，保留第 42 天选餐并清理更早的日期，照片和位置不入库',t=>{
  const p=page(t)
  p.checkin()
  p.writeNote()
  p.noteInput(event({},'记住今天的午餐'))
  p.saveNote()
  assert.equal(p.io.writes,0)
  p.journalMine()
  p.profile.choices[shiftDate(date,-42)]={lunch:[fixed['lunch.meat']]}
  p.profile.choices[shiftDate(date,-41)]={lunch:[fixed['lunch.meat']]}
  p.setData({photoUrl:'local-test-image',city:'仅作测试'})
  p.mineItem(event({key:'storage'}))
  p.rememberChange(event({},true))
  p.confirmMine()
  assert.equal(p.io.cache.entries[date].note,'记住今天的午餐')
  assert.ok(p.io.cache.choices[shiftDate(date,-41)])
  assert.equal(p.io.cache.choices[shiftDate(date,-42)],undefined)
  assert.doesNotMatch(JSON.stringify(p.io.cache),/local-test-image|仅作测试|weather|latitude|photoUrl/)
  p.onLoad()
  assert.equal(p.data.dayDone,true)
  p.settings()
  p.mineItem(event({key:'storage'}))
  p.rememberChange(event({},false))
  p.confirmMine()
  assert.deepEqual(p.entries,{})
  assert.equal(p.io.cache,null)
})

test('损坏的打卡档案暂停覆盖。只有明确清除后才进入忌口复核',t=>{
  const p=page(t,{...raw(),entries:{[date]:{note:'不可读旧记录'}}})
  assert.equal(p.data.archiveError,true)
  p.reviewExclusions()
  p.confirmMine()
  assert.equal(p.io.writes,0)
  p.io.confirm=false
  p.discardBrokenArchive()
  assert.equal(p.io.cache.entries[date].note,'不可读旧记录')
  p.io.confirm=true
  p.discardBrokenArchive()
  assert.equal(p.io.cache,null)
  assert.equal(p.data.panel,'exclude')
  assert.equal(p.data.saved,false)
})

test('七个家庭场景与 P3.2 试算逐菜、逐项用量、时序和缺位一致',()=>{
  assert.equal(catalog.length,150)
  const fixtures=samples()
  assert.equal(fixtures.length,7)
  for(const x of fixtures){
    const {date,day,weather,locks}=x.params
    const chosen={}
    for(const [key,id] of Object.entries(locks||{}))(chosen[key.split('.')[0]]??=[]).push(id)
    const profile=menu.restore({...x.params,choices:{[date]:chosen}})
    const {result,rows}=menu.calculate(menu.context(profile,date,day,weather))
    for(const k of ['picked','bill','structure','kitchen','gaps'])assert.deepEqual(result[k],x[k],x.label+' '+k)
    assert.equal(result.publishable,false)
    assert.deepEqual(rows.flatMap(r=>r.meals.map(m=>m.id)),Object.values(x.picked).map(m=>m.id))
  }
})
test('家庭与厨房可返回放弃，更改人数、灶眼和目标才重算，默认不落盘',t=>{
  const p=page(t)
  assert.deepEqual([p.ctx.people,p.ctx.burners,p.ctx.limit],[2,2,55])
  p.settings()
  const open=()=>p.mineItem(event({key:'kitchen'}))
  open()
  p.kitchenChange(event({key:'people',value:8}))
  p.mineBack()
  open()
  assert.equal(p.data.draftPeople,2)
  for(const [key,value] of [['people','4'],['people',9],['burners','1'],['limit','25'],['limit',-5]])p.kitchenChange(event({key,value}))
  p.soyChange(event({},true))
  p.confirmMine()
  assert.deepEqual([p.ctx.people,p.ctx.burners,p.ctx.limit,p.ctx.soyMain],[4,1,25,true])
  assert.equal(p.io.writes,0)
  p.mineToday()
  p.swap(event({slot:'lunch'}))
  assert.equal(p.data.mealOver,p.data.mealMinutes-25)
  assert(p.data.mealOver>0)
  p.kitchenNotes()
  assert(p.data.tasks.length>0&&p.data.tasks.every(x=>x.lane!=='灶 2'))
  assert.equal(Math.max(...p.data.tasks.map(x=>x.end)),p.data.mealMinutes)
  assert.deepEqual(p.data.needs.map(x=>x.name),p.plan.result.need)
  p.close()
  assert.equal(p.data.sheet,'set')
})
test('库存按克、个、毫升记账，可取消或确认清空，不重复扣减',t=>{
  const p=page(t)
  p.settings()
  p.mineItem(event({key:'inventory'}))
  assert.equal(menu.items.length,64)
  const stock=(key,n)=>p.stockInput(event({key},n))
  stock('鸡蛋','12')
  for(const bad of ['-3','5.5','1e2','10000001'])assert.equal(stock('鸡蛋',bad),'12')
  stock('熟米饭','400')
  stock('牛奶','150')
  p.stockCategory(event({key:'filled'}))
  assert.equal(p.data.stockRows.length,3)
  stock('牛奶','')
  assert(p.data.stockRows.some(x=>x.name==='牛奶'&&x.qty===''))
  p.confirmMine()
  assert.deepEqual(p.ctx.inventory,[{name:'鸡蛋',qty:12,unit:'个'},{name:'熟米饭',qty:400,unit:'克'}])
  const bill=p.plan.result.bill
  for(const b of bill){
    assert.equal(b.qty,b.used+b.missing)
    assert.equal(b.used,Math.min(b.qty,b.available))
  }
  p.refresh()
  assert.deepEqual(p.plan.result.bill,bill)
  p.mineItem(event({key:'inventory'}))
  p.io.confirm=false;p.clearStock()
  assert.equal(p.data.stockCount,2)
  p.io.confirm=true;p.clearStock()
  assert.equal(p.data.stockCount,0)
  assert.equal(p.ctx.inventory.length,2)
  p.confirmMine()
  assert.deepEqual(p.ctx.inventory,[])
})
test('详情和复制使用全家用量，本机记录只保存允许的字段',t=>{
  const p=page(t,{...raw(),people:4,start:'2026-01-11',city:'上海',photoUrl:'local:photo',lat:20,
    choices:{[date]:{lunch:[fixed['lunch.meat']]}}})
  assert.equal(p.data.day,8)
  p.detail(event({slot:'lunch'}))
  const picked=p.plan.result.picked['lunch.meat']
  assert.equal(p.data.detailMeal.people,4)
  assert.deepEqual(p.data.pairs,picked.details.map(x=>({name:x.name,amount:x.qty+' '+x.unit})))
  p.copy()
  assert.equal(p.io.copy.match(/4 人份/g).length,4)
  assert(!/上海|local:photo|2026-|月子|忌口/.test(p.io.copy+JSON.stringify(p.io.cache.inventory)))
  for(const key of ['city','lat','photoUrl','weather'])assert(!(key in p.io.cache))
})
test('多选早餐与加餐跨餐保存，每个明细都纳入全天用量',t=>{
  const p=page(t,raw())
  for(const slot of ['breakfast','snack']){
    p.swap(event({slot}));p.more()
    for(const index of [1,2,3,4])p.choose(event({index}))
    p.confirm()
    assert.equal(selected(p)[slot].length,5)
    assert(p.plan.result.kitchen[slot].assumptions.some(s=>s.includes('分批')))
  }
  p.swap(event({slot:'dinner'}));p.confirmSet()
  assert.equal(Object.keys(p.plan.result.picked).length,18)
  const lines=Object.values(p.plan.result.picked).flatMap(m=>m.details)
  for(const b of p.plan.result.bill)assert.equal(b.qty,lines.filter(r=>r.name===b.name).reduce((sum,r)=>sum+r.qty,0))
  for(const slot of ['breakfast','snack'])assert.deepEqual(p.io.cache.choices[date][slot],selected(p)[slot])
})
test('预览、取消、撤销不写反馈，确认一道才记录原因，其他餐保持不动',t=>{
  const p=page(t,raw()),before=selected(p)
  const change=()=>{
    p.swap(event({slot:'lunch'}))
    p.openCourse(event({key:'meat'}))
    p.pickReason(event({key:'taste'}))
    const {id,mealMinutes}=p.data.replacements[0]
    p.useDish(event({id}))
    assert.equal(p.data.mealMinutes,mealMinutes)
    return id
  }
  change();p.close()
  assert.deepEqual(p.io.cache.feedback,[])
  change();p.undoCourse(event({key:'meat'}));p.close()
  const id=change()
  assert.deepEqual(selected(p),before)
  p.confirmSet()
  assert.deepEqual(selected(p),{...before,lunch:before.lunch.map((v,i)=>i===1?id:v)})
  assert.deepEqual(p.io.cache.feedback,[{date,key:'lunch.meat',from:before.lunch[1],to:id,reason:'taste',confirmed:true}])
  assert(p.plan.result.picked['lunch.meat'].feedbackPoints>0)
  p.settings();p.mineItem(event({key:'storage'}));p.rememberChange(event({},false));p.confirmMine()
  assert.equal(p.io.cache,null)
  assert.deepEqual(p.profile.feedback,[])
})
test('旧版忌口和选择兼容，失效菜有提示，自动补位不计为确认',t=>{
  const p=page(t,{...raw(),exclude:['虾仁'],choices:{[date]:{breakfast:'soup-tofu-tomato',
    lunch:[fixed['lunch.meat'],fixed['lunch.staple']]}}})
  assert.deepEqual(p.ctx.exclude,['虾类'])
  assert(p.io.alerts.some(s=>s.includes('旧菜谱')))
  p.settings();p.mineItem(event({key:'exclude'}));p.pick(event({key:'鸡蛋',kind:'exclude'}));p.confirmMine()
  const lunch=p.data.rows[1]
  assert(lunch.partial)
  assert.equal(lunch.meals.length,4)
  assert.equal(lunch.confirmed.length,1)
  assert.deepEqual(p.io.cache.choices[date].lunch,[fixed['lunch.staple']])
  p.record()
  assert.equal(p.data.recordRows[0].titles,lunch.meals[0].title)
  for(const m of Object.values(p.plan.result.picked).concat(Object.values(p.plan.result.choices).flat()))
    assert(m.groups.every(g=>!p.ctx.exclude.includes(g)))
})
test('无法识别的旧忌口暂停推荐，核对前不覆盖原记录',t=>{
  const p=page(t,{...raw(),exclude:['鸡蛋','未识别的食材']})
  assert(p.data.reviewRequired)
  assert.equal(p.data.rows.length,0)
  p.reviewExclusions();p.mineBack();p.refresh()
  assert.equal(p.io.writes,0)
  p.reviewExclusions();p.confirmMine()
  assert.equal(p.data.reviewRequired,false)
  assert.deepEqual(p.ctx.exclude,['鸡蛋'])
  assert.equal(p.data.rows.length,4)
})
test('快手开关筛选单份时间，动态撤回立即拦截确认及后续候选',t=>{
  const p=page(t,{...raw(),quick:true})
  const ids=()=>Object.values(p.plan.result.picked).concat(Object.values(p.plan.result.choices).flat())
  assert(ids().every(x=>x.minutes<=20))
  p.swap(event({slot:'lunch'}))
  const id=p.working[1].id
  t.mock.method(publication,'allowed',key=>key!==id)
  p.confirmSet()
  assert(!ids().some(m=>m.id===id))
  assert.deepEqual(p.profile.choices,{})
})
test('今日天气不外推到明天，历史只使用近三天确认项',t=>{
  const p=page(t,{...raw(),choices:{[shiftDate(date,-3)]:{lunch:[fixed['lunch.meat']]},
    [shiftDate(date,-4)]:{lunch:[fixed['lunch.staple']]}}})
  p.live={city:'上海',time:Date.now(),temp:30,humidity:72}
  p.refresh()
  assert.equal(p.ctx.weather.temp,30)
  assert.equal(p.ctx.history.length,1)
  p.jump()
  assert.equal(p.ctx.weather,null)
  assert.deepEqual(p.ctx.history,[])
  assert.equal(p.data.date,shiftDate(date,1))
})
