'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {groupOf,describe,weatherHint}=require('../planner/food')
const {createSimulator,replace,positions,category}=require('../planner/engine')
const {pilot}=require('../planner/catalog')
const {makeCases,base,hot,cold,lunch}=require('../planner/cases')
const {benchmark,measure,dayParams,sensitivity}=require('../planner/bench')
const sim=createSimulator(pilot)
const cases=makeCases(sim)
const dishes=r=>Object.values(r.picked)
const ids=r=>dishes(r).map(m=>m.id)
const meals=r=>dishes(r).concat(Object.values(r.choices).flat())
const profile=p=>sim({...base,...p})
test('试算只使用首批 50 项，保留 152 行用料，不允许发布',()=>{
  assert.equal(pilot.length,50)
  assert.equal(pilot.flatMap(m=>m.ingredients).length,152)
  const sheet=path.resolve(__dirname,'../docs/examples/首批复核.csv')
  if(fs.existsSync(sheet)){
    const seed=require('./catalog.cjs').buildSeed()
    for(const m of pilot){
      const row=seed.recipes.find(r=>r.recipeId===m.id)
      assert.equal(row.course,m.course)
      assert.equal(row.artKey,m.art)
      assert.deepEqual(row.ingredients.map(i=>i.original),m.ingredients)
    }
  }
  assert.equal(sim(base).publishable,false)
  assert.throws(()=>createSimulator([...pilot,pilot[0]]))
  assert.throws(()=>createSimulator([{...pilot[0],ingredients:[]}]))
})
test('食材组归一，分清库存与熟制状态',()=>{
  for(const [label,group] of Object.entries({'小麦 馒头 1 个':'小麦','北豆腐 50 克':'大豆','熟鸡胸肉 55 克':'鸡肉','熟米饭':'大米','原味酸奶':'奶类','玉米 粒 40 克':'玉米','瘦猪肉末':'猪肉','番茄':'番茄','西红柿':'番茄'}))assert.equal(groupOf(label),group)
  assert.equal(describe(pilot.find(m=>m.title==='白米饭')).needs[0],'熟米饭')
  const row=profile({pantry:['大米','猪肉','牛肉']})
  assert(!meals(row).some(m=>m.stock.includes('熟米饭')))
  assert.throws(()=>profile({exclude:['不明确的类别']}),/忌口/)
  assert.throws(()=>profile({date:'2026-02-30'}))
})
test('温湿度仅影响排序，天气缺失、不可信或者过界时恢复基线',()=>{
  assert.equal(weatherHint({temp:25,humidity:75}),'fresh')
  assert.equal(weatherHint({temp:12,humidity:15}),'warm')
  for(const w of [{temp:12,humidity:102},{temp:null,humidity:5},{temp:33},null,{temp:24,humidity:75}]){
    assert.equal(weatherHint(w),'')
    assert.deepEqual(profile({weather:w}).picked,sim(base).picked)
  }
  for(const w of [hot,cold])assert.deepEqual(profile({weather:w}).rejections,sim(base).rejections)
})
test('同日可重放，未设置天数与第 8 天以后不套用口感偏好',()=>{
  const before=JSON.stringify(pilot)
  assert.deepEqual(sim(base),sim(base))
  for(const day of [0,8,42,43])assert.deepEqual(profile({day}),sim(base))
  for(const m of meals(profile({day:4})))assert.equal(m.terms.some(t=>t.reason.includes('首周')),m.soft)
  assert.equal(JSON.stringify(pilot),before)
})
test('所有场景单日不重复、餐次正确、备选不会挤占其他菜',()=>{
  for(const c of cases){
    const r=sim(c.params)
    assert.equal(new Set(ids(r)).size,ids(r).length)
    for(const [key,m] of Object.entries(r.picked)){
      assert.equal(m.course,category(key))
      for(const alt of r.choices[key]){
        assert.equal(alt.course,m.course)
        assert(!ids(r).includes(alt.id))
      }
    }
  }
})
test('排除优先于天气、库存、手选和偏好，包含配料中未单列的标签',()=>{
  for(const name of ['蛋','北豆腐','鸡胸肉','牛奶','米饭','小麦','菜籽油','盐']){
    const x=profile({weather:cold,prefer:[name],exclude:[name],pantry:[name],locks:lunch})
    assert(meals(x).every(m=>!m.groups.includes(groupOf(name))))
  }
  const unavailable=profile({withdrawn:Object.values(lunch),locks:lunch})
  assert.equal(unavailable.warnings.length,4)
  assert(!meals(unavailable).some(m=>Object.values(lunch).includes(m.id)))
})
test('手选午餐排除鸡蛋时仅替换荤菜，显式说明冲突',()=>{
  const r=sim(cases[7].params)
  assert.equal(r.warnings.length,1);assert.match(r.warnings[0].reason,/蛋/)
  for(const [key,id] of Object.entries(lunch))assert.equal(r.picked[key].id===id,key!=='lunch.meat')
})
test('换菜只改变目标位置，与当前冲突的候选不能提交',()=>{
  const initial=sim(base),key='lunch.meat',id=initial.choices[key][0].id
  const {next}=replace(sim,base,initial,key,id)
  for(const k of positions)assert.equal(next.picked[k].id,k===key?id:initial.picked[k].id)
  assert.equal(dishes(next).filter(m=>m.locked).length,1)
  assert.throws(()=>replace(sim,{...base,withdrawn:[id]},initial,key,id))
  assert.throws(()=>replace(sim,base,initial,key,initial.picked['dinner.meat'].id))
})
test('快手条件排除需要未备熟食材的菜单和替换项',()=>{
  const none=profile({quick:true,pantry:['鸡肉','大米']})
  assert(meals(none).every(m=>m.minutes<=20&&!m.needs.length))
  const some=profile({quick:true,pantry:['熟米饭','熟鸡肉']})
  assert(meals(some).some(m=>m.needs.includes('熟米饭')))
  assert(meals(some).every(m=>!m.needs.includes('熟鸡胸肉')&&m.minutes<=20))
})
test('只把前三天确认记录当作历史，不把预览当已吃',()=>{
  const normal=sim(base)
  for(const [date,confirmed] of [['2026-01-17',false],['2026-01-14',true],['2026-01-18',true],['2026-01-19',true]]){
    assert.deepEqual(profile({history:[{date,confirmed,ids:ids(normal)}]}),normal)
  }
  const c=cases[6]
  assert(!ids(sim(c.params)).some(id=>c.params.history.flatMap(e=>e.ids).includes(id)))
})
test('食材全部冲突时留空，单一可选项先保留给手选餐，关闭加餐生效',()=>{
  const gap=sim(cases[8].params)
  assert.deepEqual(gap.gaps.map(g=>g.key),['lunch.meat','dinner.meat'])
  assert(!gap.picked.snack)
  const only=pilot.find(m=>m.title==='香菇鸡片')
  const result=profile({withdrawn:pilot.filter(m=>m.course==='meat'&&m!==only).map(m=>m.id),locks:{'dinner.meat':only.id}})
  assert.equal(result.picked['dinner.meat'].id,only.id)
  assert.equal(result.gaps[0].key,'lunch.meat')
})
test('42 天 × 3 组均达到普通场景覆盖、可换、频次和连续天数目标',()=>{
  for(const {current:m} of benchmark()){
    assert.equal(m.full,84);assert.equal(m.alternatives,336)
    assert(m.distinct>=70&&m.count<=28&&m.streak<=2)
  }
})
test('天气与首周口感在同日对照中有效，不强制所有菜同步变化',()=>{
  const {warm,changed,soft,positions}=sensitivity()
  assert.equal(positions,420)
  assert(warm[1]<warm[0]&&warm[2]>warm[0])
  assert(changed.slice(1).every(n=>n>0&&n<positions))
  assert(soft[0]>soft[1])
})
test('快手、忌蛋、组合忌口连续 42 天验证，无法配齐不回填',()=>{
  for(const params of [{quick:true},{exclude:['鸡蛋']},{exclude:['蛋','大豆','奶类']}]){
    const stats=measure(sim,params)
    assert.equal(stats.full,84)
    for(let n=1;n<=42;n++){
      const out=sim({...dayParams(n),...params})
      for(const m of meals(out)){
        if(params.quick)assert(!m.needs.length&&m.minutes<=20)
        for(const ex of params.exclude||[])assert(!m.groups.includes(groupOf(ex)))
      }
    }
  }
  assert.equal(measure(sim,{exclude:['鸡蛋','鸡肉','牛肉','猪肉']}).filled,252)
})
