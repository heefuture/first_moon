'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {buildDrafts,buildPacket}=require('./family-drafts.cjs')
const {extra}=require('../planner/extra')
const C=require('../workshop/core')
test('家庭菜谱导出为独立草稿，保留原用量和步骤，不填造实测与审核',()=>{
  const rows=buildDrafts()
  assert.equal(rows.length,16)
  assert.deepEqual(['staple','meat','veg','soup'].map(c=>rows.filter(r=>r.course===c).length),[4,4,4,4])
  assert.equal(buildPacket(),C.exchange(rows)+'\n')
  for(const [i,r] of rows.entries()){
    const m=extra[i]
    assert.equal(r.recipeId,'extra-'+String(i+1).padStart(2,'0'))
    assert.equal(r.artKey,m.id)
    assert.deepEqual(r.slots,['lunch','dinner'])
    assert.deepEqual(r.steps,m.steps)
    assert.equal(r.declaredMinutes,m.minutes)
    assert.equal(r.sourceRef,m.sourceRef)
    assert.deepEqual(r.ingredients.map(row=>row.original),m.ingredients)
    assert(r.ingredients.every(x=>x.edibleG===null&&!x.mappingRef&&!x.rightsRef&&!x.compositionRef&&!x.allergen))
    assert(!r.textRights&&!r.imageRights&&!r.calculationRef&&!r.licenseUntil&&!r.testCookRef)
    assert([r.servings,r.measuredYieldG,r.prepMinutes,r.cookMinutes,...Object.values(r.nutrition)].every(x=>x===null))
    assert.equal(r.status,'草稿')
    assert(!r.publishable&&!r.events.length&&!r.history.length)
  }
})
test('复用 11 个原有食材编号，8 种新增食材使用独立稳定编号',()=>{
  const lines=buildDrafts().flatMap(r=>r.ingredients)
  const foods=new Map(lines.map(i=>[i.name,i.foodId]))
  assert.equal(foods.size,19)
  assert.equal(new Set(foods.values()).size,19)
  assert(lines.every(i=>i.foodId===foods.get(i.name)&&i.foodVersion===1))
  assert.equal([...foods.values()].filter(v=>v.startsWith('local-p31-')).length,8)
  assert.equal(foods.get('玉米粒'),'fm-034')
  assert.equal(foods.get('熟米饭'),'fm-014')
  assert.equal(foods.get('虾仁'),'local-p31-shrimp')
})
test('工作台导入并重新加载，保留旧库且缺材料时拒绝送审',()=>{
  // The private seed is optional. When present, cross-check the actual pilot dictionary.
  const file=path.resolve(__dirname,'../workshop/seed.js')
  const seed=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8').split('window.MOON_SEED=')[1]):
    {batch:'test',recipes:[],foodTable:[],art:[]}
  const db=C.initial(seed),prior=structuredClone(db.records)
  let n=0
  const rows=C.importDrafts(buildPacket(),()=> 'local-copy-'+(++n))
  db.records.unshift(...rows)
  const reloaded=C.restore(JSON.parse(JSON.stringify(db)),seed)
  assert.deepEqual(reloaded.records.slice(16),prior)
  assert.equal(reloaded.records.length,prior.length+16)
  for(const r of reloaded.records.slice(0,16)){
    assert.equal(r.events[0].action,'导入副本')
    assert.equal(r.status,'草稿')
    assert.equal(r.publishable,false)
    assert.throws(()=>C.transition(r,'提交',{},seed,'2026-12-29'),/待补材料/)
    if(seed.foodTable.length){
      for(const i of r.ingredients){
        const food=C.dictionary(seed,i.name)
        if(food)assert.equal(i.foodId,food.foodId)
        else assert(i.foodId.startsWith('local-p31-'))
      }
    }
  }
})
