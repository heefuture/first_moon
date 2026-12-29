'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const C=require('../workshop/core')
const validate=require('../workshop/validate')
const shelf=require('../workshop/storage')
const {buildSeed,bundle}=require('./catalog.cjs')
const seed=buildSeed()
const initial=()=>C.initial(seed)
const day='2026-12-29'
const tomorrow='2026-12-30'
const record=id=>initial().records.find(x=>x.recipeId===id)
const submit=r=>C.transition(r,'提交',{},seed,day)
const a={actor:'R-01',note:'测试意见',ref:'mock-1',recheckBy:tomorrow}
const b={actor:'R-02',note:'测试意见',ref:'mock-2'}
const run=(r,action,args,d=day)=>C.transition(r,action,args,seed,d)
const review=r=>run(run(submit(r),'营养复核',a),'权益复核',b)
function fixture(){
  // Synthetic, never saved into the repository, packaged seed, or product.
  const r=C.draft('local-test')
  for(const k of ['title','method','scope','editor','sourceRef','textRights','imageRights','rightsScope','testCookRef',
    'cook','calculator','calculationRef','allergenRef','calcMethod'])r[k]='mock-'+k
  Object.assign(r,{artKey:seed.art[0].key,steps:['mock-step'],licenseUntil:'permanent',servings:1,measuredYieldG:1,prepMinutes:0,cookMinutes:1})
  for(const k of Object.keys(r.nutrition))r.nutrition[k]=0
  const i=r.ingredients[0]
  for(const k of ['name','spec','state','amount','retention','mappingRef','compositionRef','rightsRef','allergen'])i[k]='mock-'+k
  i.edibleG=1;i.foodId='local-test'
  return r
}
function restore(r){
  const db=initial();db.records.unshift(r)
  return C.restore(JSON.parse(JSON.stringify(db)),seed).records[0]
}
test('01 · 交付种子可复现，编号、关联用料、图稿、零发布',()=>{
  assert.equal(fs.readFileSync(path.join(__dirname,'../workshop/seed.js'),'utf8'),bundle(seed))
  const db=initial()
  assert.deepEqual(C.restore(db,seed),db)
  assert.equal(db.records.length,50)
  assert.equal(db.records.flatMap(m=>m.ingredients).length,152)
  assert(db.records.every(r=>r.status==='草稿'&&!r.publishable&&C.issues(r,seed,day).length&&r.history.length===0))
  assert.deepEqual(Object.keys(C.courses).map(c=>db.records.filter(r=>r.course===c).length),[12,8,8,8,8,6])
  assert.deepEqual(record('soup-egg-tomato').slots,['breakfast'])
  assert.deepEqual(record('set-soup-egg').slots,['lunch','dinner'])
})
test('02 · 34 项字典保持名称和计量口径，候选不自动入账',()=>{
  const foods=initial().records.flatMap(r=>r.ingredients)
  assert.equal(seed.foodTable.length,34)
  assert.equal(seed.foodTable.filter(f=>f.candidate).length,22)
  assert(seed.foodTable.every(f=>!f.approvedForNutrition))
  assert(foods.every(i=>i.edibleG===null&&!i.mappingRef&&!i.compositionRef))
  assert.equal(foods.find(i=>i.name==='玉米粒').original,'玉米 粒 40 克')
  assert.equal(C.dictionary(seed,'小麦 馒头').foodId,C.dictionary(seed,'小麦馒头').foodId)
  assert.notEqual(C.dictionary(seed,'水').foodId,C.dictionary(seed,'汤底用水').foodId)
  assert.deepEqual(record('set-meat-tomato-egg').ingredients.map(i=>i.amount),['1 个','60 克','3 毫升','45 毫升'])
})
test('03 · 替换原料保留初稿原文，清除实测和成分依据',()=>{
  const before=fixture().ingredients[0]
  before.original='测试原文'
  const after=C.chooseFood(before,'鸡蛋',seed)
  assert.equal(after.original,before.original)
  assert.equal(after.edibleG,null);assert.equal(after.compositionRef,'')
  assert.equal(after.foodId,C.dictionary(seed,'鸡蛋').foodId)
  assert.equal(C.chooseFood(after,'自定义',seed).foodId,'')
})
test('04 · 表单校验纯函数与异常输入',()=>{
  for(const v of [null,[],undefined,0,'',{}, {ingredients:[null]}])assert(validate(v,day).length>0)
  const r=fixture(),before=structuredClone(r)
  assert.deepEqual(validate(r,day),[])
  assert.deepEqual(before,r)
  for(const v of [0,-1,NaN,Infinity,'2',null]){
    const d=fixture();d.ingredients[0].edibleG=v
    assert.throws(()=>submit(d))
  }
  for(const v of [day,'2027-02-29','2027-10-33','2027-00-06','2026-4-5'])assert.throws(()=>submit({...r,licenseUntil:v}))
  assert.doesNotThrow(()=>submit({...r,licenseUntil:'2028-02-29'}))
})
test('05 · 数值留空与 0 分开，规格、凭据、过敏原缺失时拦截',()=>{
  const r=fixture()
  assert.equal(C.issues(r,seed,day).length,0)
  for(const patch of [{slots:['breakfast']},{slots:['lunch','lunch']},{steps:[' ']},{licenseUntil:'过期'},
    {imageRights:'D2'},{prepMinutes:-1},{servings:1.5},{cookMinutes:0},{artKey:'not-in-library'},
    {nutrition:{...r.nutrition,iron:null}},{nutrition:{...r.nutrition,iron:-1}}]){
    assert.throws(()=>submit({...r,...patch}))
  }
  for(const patch of [{mappingRef:''},{allergen:'未知'},{spec:'待确认'},{rightsRef:'D1'},{foodVersion:0},{name:'鸡蛋'}]){
    assert.throws(()=>submit({...r,ingredients:[{...r.ingredients[0],...patch}]}))
  }
})
test('06 · 复合配料上级、循环、同名冲突与无效标准编号',()=>{
  const r=fixture(),i=r.ingredients[0]
  r.ingredients.push({...i,line:2,parentLine:1})
  assert.doesNotThrow(()=>submit(r))
  for(const patch of [{parentLine:2},{parentLine:9},{foodId:'local-other'},{foodId:'fm-001'},{line:2}]){
    assert.throws(()=>submit({...r,ingredients:[{...i,...patch},r.ingredients[1]]}))
  }
})
test('07 · 不允许跳过送审、重复签核或同一人担任多个复核角色',()=>{
  const r=fixture(),pending=submit(r)
  assert.equal(r.status,'草稿')
  assert.throws(()=>run(r,'营养复核',a))
  assert.throws(()=>submit(pending))
  for(const actor of [r.editor.toUpperCase(),' '+r.calculator,r.cook])assert.throws(()=>run(pending,'营养复核',{...a,actor}))
  const half=run(pending,'权益复核',b)
  assert.equal(half.status,'待复核')
  assert.throws(()=>run(half,'权益复核',a))
  assert.throws(()=>run(half,'营养复核',{...a,actor:b.actor}))
  const complete=run(half,'营养复核',a)
  assert.equal(complete.status,'已审')
  assert.equal(complete.publishable,false)
  assert.throws(()=>run(complete,'发布',b))
  assert.deepEqual(restore(complete),complete)
})
test('08 · 到期、跨天复核与长期授权复查',()=>{
  const r=fixture()
  assert.equal(C.stage(review(r),tomorrow),'到期复审')
  assert.throws(()=>run(submit({...r,licenseUntil:tomorrow}),'营养复核',{...a,recheckBy:'2027-03-01'}))
  const first=run(submit(r),'营养复核',a)
  assert.throws(()=>run(first,'权益复核',b,tomorrow))
  assert.throws(()=>run(submit(r),'营养复核',{...a,recheckBy:'2027-02-29'}))
})
test('09 · 退回及已审改版保留旧版本，重置称量、营养和许可',()=>{
  for(const [old,op] of [[submit(fixture()),'退回'],[review(fixture()),'新版']]){
    assert.throws(()=>run(old,op,{...b,note:''}))
    const next=run(old,op,b)
    assert.equal(next.status,'草稿')
    assert.equal(next.recipeVersion,2)
    assert.equal(next.history[0].ingredients[0].edibleG,1)
    assert.equal(next.ingredients[0].edibleG,null)
    assert.equal(next.imageRights,'')
    assert.equal(next.nutrition.protein,null)
    assert.throws(()=>submit(next))
    assert.deepEqual(restore(next),next)
    const retry={...fixture(),recipeVersion:2,events:next.events,history:next.history}
    const third=run(review(retry),'新版',b)
    assert.deepEqual(restore(third),third)
  }
})
test('10 · 导入不信任审批，刷新、重新提交、退回及再刷新',()=>{
  const imported=C.importDrafts(C.exchange([review(fixture())]),()=> 'local-import')[0]
  assert.equal(imported.status,'草稿')
  assert.equal(imported.events.length,1)
  assert.equal(imported.publishable,false)
  assert.equal(imported.recipeId,'local-import')
  assert.deepEqual(restore(imported),imported)
  const returned=run(restore(submit(imported)),'退回',b)
  assert.deepEqual(restore(returned),returned)
})
test('11 · 拒绝伪造发布标志、重复编号、无效数据类型和损坏的审校记录',()=>{
  for(const patch of [{publishable:true},{ingredients:[]},{steps:[2]},{title:'x'.repeat(2001)},{history:[{}]}]){
    assert.throws(()=>restore({...review(fixture()),...patch}))
  }
  const d=review(fixture())
  assert.throws(()=>C.importDrafts(C.exchange([d,d]),()=> 'local-copy'))
  assert.throws(()=>C.importDrafts(C.exchange([{...d,publishable:true}]),()=> 'local-copy'))
  d.events.at(-1).actor=a.actor
  assert.throws(()=>restore(d))
  const next=run(review(fixture()),'新版',b)
  next.history[0].events.pop()
  assert.throws(()=>restore(next))
})
test('12 · CSV 导出防止配方文本变成公式并保留引号',()=>{
  const r=fixture();r.title='  =hello,"abc"'
  const value=C.csv([r],seed,day)
  assert(value.startsWith('\uFEFF'))
  assert(value.includes('"\u0027  =hello,""abc"""'))
  assert(value.endsWith('"否"\r\n'))
})
test('13 · 本机存储阻止旧标签页覆盖，读写失败时不删除原件',()=>{
  let raw=null,quota=false
  const disk={getItem:()=>raw,setItem:(_,v)=>{if(quota)throw Error();raw=v}}
  const first=shelf(disk,'catalog'),other=shelf(disk,'catalog')
  assert.throws(()=>first.save(initial()))
  first.load();other.load()
  first.save(initial())
  assert.throws(()=>other.save(initial()),/冲突/)
  const previous=raw
  quota=true
  assert.throws(()=>first.save({bad:1}),/失败/)
  assert.equal(raw,previous)
  quota=false;first.save(initial())
  raw='broken'
  assert.throws(()=>first.load());assert.throws(()=>first.save(initial()))
  assert.equal(first.raw(),'broken')
})
test('14 · 自建食材沿用相同编号，跨菜谱冲突在提交时拦截',()=>{
  const one=fixture(),two=fixture()
  two.recipeId='local-other'
  assert.doesNotThrow(()=>C.transition(two,'提交',{},seed,day,undefined,[one,two]))
  two.ingredients[0].name='another-name'
  assert.throws(()=>C.transition(two,'提交',{},seed,day,undefined,[one,two]))
})
test('15 · 交付的食材字典、交换结构以及番茄炒蛋示例与程序一致',()=>{
  const contract=require('./catalog-contract.cjs')
  const files=contract.files()
  for(const [name,body] of Object.entries(files))assert.equal(fs.readFileSync(path.join(__dirname,'../docs/examples',name),'utf8'),body)
  const imported=C.importDrafts(files['P1番茄炒蛋.json'],()=> 'local-sample')[0]
  assert.equal(imported.ingredients.length,4)
  assert.equal(imported.status,'草稿')
  assert.throws(()=>submit(imported))
  const verifyKeys=(name,row)=>assert.deepEqual(contract.schema.$defs[name].required.slice().sort(),Object.keys(row).sort())
  const r=run(review(fixture()),'新版',a)
  verifyKeys('recipe',r);verifyKeys('archive',r.history[0]);verifyKeys('ingredient',r.ingredients[0]);verifyKeys('event',r.events[0])
})
