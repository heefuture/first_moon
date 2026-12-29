'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {catalog,additions}=require('../planner/season')
const {structure,profileFor}=require('../planner/structure')
const {indexFoods,ingredient}=require('../planner/stock')
const {initial,scenarios}=require('../planner/households')
const {current,baseline,measure}=require('../planner/season-bench')
const {dayParams}=require('../planner/bench')
const {samples}=require('./season.cjs')
const at=(params={})=>current.simulate({...initial,...params})
const dishes=r=>Object.values(r.picked)
const titles=r=>dishes(r).map(m=>m.title)
const get=id=>catalog.find(m=>m.id===id)
test('150 份试做稿按 24/28/28/28/28/14 分配，按实际食材单位合并',()=>{
  assert.equal(new Set(catalog.map(m=>m.id)).size,150)
  assert.equal(new Set(catalog.map(m=>m.title)).size,150)
  assert.equal(catalog.flatMap(m=>m.ingredients).length,468)
  assert.equal(indexFoods(catalog).names.size,64)
  assert.deepEqual(['breakfast','staple','meat','veg','soup','snack'].map(c=>catalog.filter(m=>m.course===c).length),[24,28,28,28,28,14])
  const quick=additions.filter(m=>m.minutes<=11&&!m.ingredients.some(x=>x.startsWith('熟')))
  assert.deepEqual(['staple','meat','veg','soup'].map(c=>quick.filter(m=>m.course===c).length),[9,8,9,8])
  assert(catalog.every(m=>m.steps.length&&profileFor(m).labels.length))
})
test('同源食物合并，保留可核验的原料单位，不生成营养结论',()=>{
  const rules=structure(catalog)
  const selected=['fast-11','fast-70','fast-01','fast-07','fast-83'].map(id=>({m:get(id)}))
  const x=rules.report(selected)
  assert.equal(x.portions.milkMl,360)
  assert.equal(x.portions.fruitG,65)
  assert.equal(x.kinds.filter(n=>n==='小麦').length,1)
  assert(!x.kinds.includes('水')&&!x.kinds.includes('菜籽油'))
  assert.deepEqual(x.missing,['鱼禽肉蛋'])
  assert.equal(x.differentMains,false)
  assert(x.hasWhole)
  assert.throws(()=>profileFor({...get('fast-11'),ingredients:['未知食材 10 克']}),/分类待核对/)
})
test('按每人份显示蔬果、牛奶和酸奶，和全家用量独立核对',()=>{
  const locks={breakfast:'fast-70',snack:'fast-81'}
  for(const people of [1,4,8]){
    const r=at({people,locks,limit:0})
    const q=r.structure.portions
    assert.equal(q.milkMl*people,r.bill.find(x=>x.name==='牛奶').qty)
    assert.equal(q.yogurtG*people,r.bill.find(x=>x.name==='原味酸奶').qty)
    assert.equal(q.fruitG,65)
    assert(q.vegetablesG>0)
    assert.equal(r.publishable,false)
    assert.equal(r.version,'family-3.2')
  }
})
test('原有与新增候选、替换及手选均尊重食材排除',()=>{
  const exclude=['鸡蛋','大豆','小麦','奶类','鸡肉','鱼类','虾类']
  const r=at({exclude,soyMain:true,locks:{snack:'fast-83',breakfast:'fast-70','lunch.staple':'fast-07','lunch.meat':'fast-18'}})
  assert.equal(r.warnings.length,4)
  for(const m of dishes(r).concat(...Object.values(r.choices)))assert(!m.groups.some(g=>exclude.includes(g)))
  assert(r.structure.missing.includes('奶类'))
  assert(r.structure.missing.includes('大豆及制品'))
})
test('豆制品替代需明确开启，排除大豆优先于替代，不能填造动物类覆盖',()=>{
  const params=scenarios[5].params
  assert.equal(at(params).gaps.length,2)
  const r=at({...params,soyMain:true})
  assert.equal(r.gaps.length,0)
  assert(r.picked['lunch.meat'].soyMain&&r.picked['dinner.meat'].soyMain)
  assert(r.structure.missing.includes('鱼禽肉蛋'))
  assert.equal(at({...params,soyMain:true,exclude:params.exclude.concat('大豆')}).gaps.length,2)
})
test('单道替换同步重算全日食材、时间和清单，口味与临时原因仍可区分',()=>{
  const r=at(),k='lunch.meat'
  const alt=r.choices[k].find(m=>m.id==='fast-26')
  const change=current.swap(initial,r,k,alt.id,'taste')
  const t=change.next
  assert.equal(t.kitchen.lunch.minutes,alt.mealMinutes)
  assert.equal(dishes(t).filter(m=>!titles(r).includes(m.title)).length,1)
  const fresh=at({feedback:change.params.feedback})
  assert(dishes(fresh).concat(fresh.choices[k]).concat(fresh.choices['dinner.meat']).some(m=>m.id===r.picked[k].id&&m.feedbackPoints<0))
  assert(t.bill.some(b=>b.name==='鳕鱼肉'))
  assert(t.structure.kinds.includes('鱼类'))
  assert.deepEqual(titles(at({feedback:current.swap(initial,r,k,alt.id,'stock').params.feedback})),titles(r))
})
test('三天确认记录、日期轮换、重复运行和原版保持独立',()=>{
  const first=at(),ids=dishes(first).map(m=>m.id)
  const next=at({...dayParams(20),history:[{ids,date:initial.date,confirmed:true}]})
  const one=next.choices['lunch.meat'].concat(next.choices['dinner.meat'],dishes(next)).find(m=>m.id===first.picked['lunch.meat'].id)
  assert(one.terms.some(t=>t.reason==='近三天已确认过'))
  assert.deepEqual(titles(at()),titles(first))
  assert.equal(baseline.simulate(initial).version,'family-3.1')
})
test('7 个场景的库存守恒、配方原用量、未审状态和单灶排程',()=>{
  for(const r of samples()){
    assert(!r.publishable)
    for(const b of r.bill){
      assert.equal(b.used+b.missing,b.qty)
      assert.equal(b.used+b.left,b.available)
      const total=dishes(r).flatMap(m=>get(m.id).ingredients.map(ingredient)).filter(i=>i.name===b.name).reduce((n,i)=>n+i.qty,0)
      assert.equal(total*r.params.people,b.qty)
    }
    if(r.params.burners===1)for(const meal of Object.values(r.kitchen)){
      let end=0
      for(const t of meal.timeline){assert(t.start>=end);end=t.end}
      assert.equal(end,meal.minutes)
    }
  }
})
test('42 天四人单灶与 P3.1 同条件，整餐、相邻日、隔日及食物类别可追溯',()=>{
  const params=scenarios[2].params
  const old=measure(baseline,params),now=measure(current,params)
  assert.deepEqual([old.full,old.within,old.distinct,old.adjacent,old.twoDays],[84,0,69,95,87])
  assert.equal(now.daily.length,42)
  assert.equal(now.within,84)
  assert(now.minutes<old.minutes&&now.distinct>old.distinct&&now.streak<old.streak)
  assert(now.adjacent<old.adjacent&&now.twoDays<old.twoDays&&now.six>old.six)
  const rows=now.daily.map(d=>d.lunch.menu.concat(d.dinner.menu))
  assert(rows.every(a=>new Set(a).size===8))
  for(const [lag,key] of [[1,'adjacent'],[2,'twoDays']]){
    const hits=rows.slice(lag).reduce((n,a,i)=>n+a.filter(s=>rows[i].includes(s)).length,0)
    assert.equal(now[key],hits)
  }
  assert.equal(now.six,now.daily.filter(d=>d.info.groups.length===6).length)
})
