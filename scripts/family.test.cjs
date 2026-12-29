'use strict'
const assert=require('node:assert/strict'),test=require('node:test')
const {catalog,build}=require('./family.cjs')
const {scenarios,initial,fixed}=require('../planner/households')
const {prepareHousehold}=require('../planner/family')
const {signals}=require('../planner/feedback')
const {benchmark}=require('../planner/family-bench')
const {ingredient,indexFoods,inventoryTable}=require('../planner/stock')
const {simulate,swap}=prepareHousehold(catalog)
const calc=overrides=>simulate({...initial,...overrides})
const all=r=>Object.values(r.picked).concat(...Object.values(r.choices))
const selected=r=>Object.values(r.picked).map(m=>m.id)
const line=(r,name)=>r.bill.find(m=>m.name===name)
const day='2026-01-18'
test('66 项独立试做稿，195 行用料有可缩放单位，未审状态不下发',()=>{
  assert.equal(catalog.length,66)
  assert.equal(new Set(catalog.map(m=>m.id)).size,66)
  assert.equal(catalog.flatMap(m=>m.ingredients).length,195)
  assert(catalog.every(m=>m.steps.length&&m.art&&m.ingredients.every(v=>ingredient(v).qty>0)))
  assert.equal(calc({}).publishable,false)
  assert(!/<script[^>]+src=/.test(build()))
})
test('库存按同一计量单位汇总，拒绝混用克、毫升和个数',()=>{
  const {names}=indexFoods(catalog)
  const rows=inventoryTable(names,[{name:'熟米饭',qty:0.2,unit:'kg'},{name:'熟米饭',qty:40,unit:'g'},
    {name:'菜籽油',qty:0.01,unit:'升'}])
  assert.equal(rows.get('熟米饭'),240);assert.equal(rows.get('菜籽油'),10)
  for(const v of [[-1,'克'],[Infinity,'克'],['2','个'],[1,'克'],[0.5,'个'],[1,'份']]){
    assert.throws(()=>inventoryTable(names,[{name:'鸡蛋',qty:v[0],unit:v[1]}]))
  }
  assert.throws(()=>inventoryTable(names,[{name:'大米',qty:500,unit:'克'}]))
})
test('份量翻倍，库存不会翻倍，时间随人数、灶眼与备熟情况变化',()=>{
  const locks={...fixed,'dinner.meat':'extra-05'}
  const r=calc({locks}),s=calc({locks,people:4}),t=calc({locks,people:4,burners:1})
  const more=calc({locks,people:4,burners:1,inventory:[{name:'熟米饭',qty:360,unit:'克'}]})
  assert.deepEqual([r,s,t,more].map(x=>x.kitchen.lunch.minutes),[51,91,106,73])
  assert.equal(r.picked['lunch.meat'].details[0].qty,2)
  assert.equal(s.picked['lunch.meat'].details[0].qty,4)
  assert.equal(s.picked['lunch.staple'].details[0].missing,120)
  assert.equal(s.kitchen.lunch.over,36)
  for(const [k,v] of Object.entries(locks))assert.equal(t.picked[k].id,v)
})
test('先用先扣，早餐午餐晚餐加餐共用一份库存，不能重复抵扣',()=>{
  const r=calc({locks:{breakfast:'soup-tofu-cabbage','lunch.staple':'set-staple-rice','dinner.staple':'extra-01'}})
  const rice=line(r,'熟米饭')
  assert.deepEqual([rice.qty,rice.used,rice.missing,rice.left],[440,240,200,0])
  assert.equal(r.picked['lunch.staple'].details[0].used,240)
  assert.equal(r.picked['dinner.staple'].details[0].used,0)
  assert(r.kitchen.dinner.timeline.some(t=>t.id==='pre-rice'))
  assert(!r.kitchen.lunch.timeline.some(t=>t.id==='pre-rice'))
  const few=calc({inventory:[{name:'熟米饭',qty:1,unit:'克'}],locks:{...fixed}})
  assert(few.kitchen.lunch.timeline.some(t=>t.id==='pre-rice'))
})
test('单独改变数量即可改变排序，库存不足与零库存均保留缺口',()=>{
  const plenty=calc({}),few=calc({inventory:initial.inventory.map(i=>({...i,qty:1}))})
  assert.notDeepEqual(selected(plenty),selected(few))
  assert.equal(line(plenty,'小白菜').missing,80)
  assert.deepEqual(line(plenty,'小白菜').bySlot,{lunch:170,dinner:110})
  assert.equal(line(plenty,'猪肉').missing,10)
  assert(calc({inventory:[]}).bill.every(t=>t.missing===t.qty))
})
test('连续模拟七个场景，完整核对库存守恒、用量和备选类别',()=>{
  for(const {params} of scenarios){
    const r=simulate(params)
    assert.equal(new Set(selected(r)).size,selected(r).length)
    for(const b of r.bill){
      assert.equal(b.used+b.missing,b.qty);assert.equal(b.used+b.left,b.available)
      assert.equal(Object.values(b.bySlot).reduce((a,x)=>a+x,0),b.qty)
      assert.equal(Object.values(r.picked).flatMap(m=>m.details).filter(t=>t.name===b.name).reduce((s,t)=>s+t.used,0),b.used)
    }
    for(const [k,v] of Object.entries(r.choices))for(const m of v){
      assert.equal(m.course,r.picked[k].course)
      assert(!selected(r).includes(m.id))
    }
  }
})
test('新增鱼虾可补位，忌口也覆盖虾汤；全部冲突宁可留空',()=>{
  const r=simulate(scenarios[4].params),s=simulate(scenarios[5].params)
  assert.equal(r.gaps.length,0)
  for(const k of ['lunch.meat','dinner.meat'])assert(r.picked[k].groups.some(g=>['鱼类','虾类'].includes(g)))
  assert.deepEqual(s.gaps.map(g=>g.key),['lunch.meat','dinner.meat'])
  const avoid=calc({exclude:['虾仁','鱼'],locks:{'lunch.soup':'extra-14','lunch.meat':'extra-05'}})
  assert.equal(avoid.warnings.length,2)
  assert(all(avoid).every(m=>!m.groups.some(g=>['鱼类','虾类'].includes(g))))
})
test('只换目标菜，其他九道不变，排程和库存按新菜更新',()=>{
  const before=calc({}),k='lunch.meat',alternative=before.choices[k].find(a=>a.id==='extra-05')
  const out=swap(initial,before,k,alternative.id,'taste')
  assert.equal(out.next.kitchen.lunch.minutes,alternative.mealMinutes)
  assert.equal(out.next.kitchen.dinner.minutes,alternative.mainMinutes.dinner)
  assert.equal(line(out.next,'鲈鱼肉').qty,180)
  assert.equal(Object.entries(before.picked).filter(([s,m])=>out.next.picked[s].id!==m.id).length,1)
  assert(!initial.feedback);assert.equal(out.params.feedback.length,1)
  assert.throws(()=>swap({...initial,exclude:['鱼类']},before,k,'extra-05','variety'))
  assert.throws(()=>swap(initial,before,k,'extra-05','bad'))
})
test('只有确认换菜才记录，反馈可衰减、去重、限幅，临时原因不改变口味',()=>{
  const e={from:'extra-05',to:'extra-08',date:day,key:'lunch.meat',reason:'taste',confirmed:true}
  const score=(patch={},d=day)=>signals([{...e,...patch}],d,catalog).get(e.from)||0
  assert.equal(score(),-42);assert.equal(score({},'2026-01-19'),-36)
  assert.equal(score({},'2026-01-25'),0)
  for(const patch of [{date:'2026-01-19'},{confirmed:false},{key:'dinner.soup'},{reason:'time'},{reason:'stock'}])assert.equal(score(patch),0)
  assert.equal(signals([e,e],day,catalog).get(e.from),-42)
  assert.equal(signals([e,{...e,to:'extra-06'}],day,catalog).get(e.from),-60)
  assert.equal(score({reason:'variety'}),-12)
  assert(all(calc({feedback:[e],exclude:['虾']})).every(m=>!m.groups.includes('虾类')))
})
test('反馈真实影响下一轮未锁定菜谱，不把换掉的菜设成永久忌口',()=>{
  const r=calc({}),key='lunch.meat',alt=r.choices[key][0]
  const {params}=swap(initial,r,key,alt.id,'taste')
  const fresh=calc({feedback:params.feedback})
  assert.notEqual(fresh.picked[key].id,r.picked[key].id)
  assert(all(fresh).some(m=>m.id===r.picked[key].id&&m.feedbackPoints<0))
  for(const reason of ['time','stock']){
    const change=swap(initial,r,key,alt.id,reason)
    assert.deepEqual(selected(calc({feedback:change.params.feedback})),selected(r))
  }
})
test('关闭加餐、不限时、空位与非法厨房参数',()=>{
  const r=calc({snack:false,limit:0})
  assert(!r.picked.snack&&!r.kitchen.snack)
  assert(!r.kitchen.lunch.over)
  for(const patch of [{people:0},{people:9},{people:1.1},{burners:0},{limit:-30},{limit:NaN}])assert.throws(()=>calc(patch))
})
test('42 天试算和 20736 套单灶时间下界可复现',()=>{
  const b=benchmark()
  assert.equal(b.singleBurner.tried,20736);assert.equal(b.singleBurner.best,57)
  assert.deepEqual(b.scenarios.map(m=>m.full),[84,84,84,84,84,0])
  assert.deepEqual(b.scenarios.map(m=>m.within),[84,84,0,84,84,0])
  assert.equal(b.scenarios.at(-1).filled,252)
  assert(b.scenarios.every(m=>m.filled===m.replaceable))
  for(const s of b.scenarios){
    assert.equal(s.daily.length,42)
    const meals=s.daily.flatMap(d=>[d.lunch,d.dinner])
    assert.equal(meals.filter(m=>m.complete&&!m.over).length,s.within)
    const {firstDay,lastDay,title}=s.longest
    assert.equal(lastDay-firstDay+1,s.streak)
    assert(s.daily.slice(firstDay-1,lastDay).every(d=>d.lunch.menu.includes(title)||d.dinner.menu.includes(title)))
  }
})
