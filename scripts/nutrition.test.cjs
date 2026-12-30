'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {check,scan,exportCsv,priorityCsv}=require('./nutrition.cjs')
const dict=require('./ops-record.cjs').seed()
const day='2026-12-30'
const recipe=id=>structuredClone(dict.recipes.find(r=>r.recipeId===id))
const row=id=>check(recipe(id),dict,day)

test('工作稿逐份计数，优先项与缺材料分开，导出仅含提示',()=>{
  const report=scan(dict.recipes,dict,day)
  const {summary:s}=report
  assert.deepEqual([s.total,s.priority,s.byGroup.conflict,s.byGroup.source,s.byGroup.recipe],[150,24,16,8,0])
  assert.deepEqual([s.byCode.peel,s.byCode.product,s.byCode.labels,s.byCode.trial],[8,9,68,150])
  assert(report.rows.every(r=>r.issues.some(i=>i.code==='references')))
  assert.equal(report.rows.find(r=>r.payload.title==='苹果燕麦粥').highlights,2)
  assert.equal(report.rows.find(r=>r.payload.title==='西葫芦鳕鱼汤').highlights,0)
  assert(exportCsv(report).includes('R2001501'))
  assert.equal(priorityCsv(report).trim().split('\r\n').length,25)
  assert(!exportCsv(report).includes('approvedForNutrition'))
})
test('已确认的替代条目清除原候选提示，同一候选仍报警',()=>{
  const r=recipe('fast-10')
  const l=r.ingredients.find(i=>i.name==='荞麦面')
  l.mappingRef='映射核对记录'
  l.compositionRef='TFDA R2001501'
  const a=check(r,dict,day)
  assert(a.issues.some(i=>i.code==='product'))
  l.compositionRef='本地纯荞麦面检测单-052'
  const b=check(r,dict,day)
  assert(!b.issues.some(i=>i.code==='product'))
  assert.notEqual(a.token,b.token)
})
test('遗漏配料、重量异常、缺值和空白草稿可区分',()=>{
  const r=recipe('steam-apple')
  r.steps.push('加盐后淋入蛋液。')
  r.measuredYieldG=90;r.servings=1
  Object.assign(r.nutrition,{fat:3,protein:10,carbs:99})
  const codes=check(r,dict,day).issues.map(i=>i.code)
  assert.equal(codes.filter(v=>v==='missing').length,2)
  assert(codes.includes('mass')&&codes.includes('values'))
  r.nutrition.carbs=null
  assert(!check(r,dict,day).issues.some(i=>i.code==='mass'))
  assert(check(require('../workshop/core').draft('blank'),dict,day).issues.length)
})
test('红黄混合甜椒需分色核算，单色红椒不报混色',()=>{
  const r=recipe('fast-30')
  assert(row('fast-30').issues.some(i=>i.evidence.includes('2258590')))
  r.steps=['红甜椒去籽切丁。']
  assert(!check(r,dict,day).issues.some(i=>i.code==='product'))
})
test('燕麦规格兼容前后两种语序，其他食材的速煮说明不误报',()=>{
  for(const id of ['fast-11','fast-03','fast-69','fast-70','fast-71','fast-72']){
    assert(row(id).issues.some(i=>i.code==='product'),id)
  }
  const r=recipe('fast-11')
  r.steps=['选单一燕麦配方的速煮薄片和原味纯牛奶。']
  assert(check(r,dict,day).issues.some(i=>i.code==='product'))
  r.steps=['用传统燕麦片。另取速煮面。']
  assert(!check(r,dict,day).issues.some(i=>i.code==='product'))
})
test('去皮针对本食材，按同一菜谱合并两种水果',()=>{
  const r=recipe('fast-69')
  r.steps=['苹果洗净，削皮。']
  assert(check(r,dict,day).issues.some(i=>i.code==='peel'))
  r.steps=['苹果洗净，山药去皮。']
  assert(!check(r,dict,day).issues.some(i=>i.code==='peel'))
  assert.equal(row('fast-77').issues.filter(i=>i.code==='peel').length,2)
})
test('内置试做步骤与预载工作稿一致，用水、净重和产品限制可追溯',()=>{
  const pure=require('./ops-record.cjs').seed('absent')
  const lookup=new Map(pure.recipes.map(r=>[r.recipeId,r.steps]))
  for(const r of dict.recipes){
    assert.deepEqual(r.steps,lookup.get(r.recipeId),r.recipeId)
    assert(!r.steps.join('').includes('盖盖'))
  }
  const steps=id=>recipe(id).steps.join('')
  assert.match(steps('fast-65'),/另备足量沸水.*倒掉煮面水.*配方中的水/)
  assert.match(steps('fast-72'),/配方中的水.*另用沸水/)
  assert.match(steps('fast-66'),/称净重后将一半/)
  assert.match(steps('fast-10'),/含小麦的面条不适用/)
  assert.match(steps('fast-30'),/分色称净重/)
})
test('扫描全部配方不改动草稿或登记签核',()=>{
  const records=structuredClone(dict.recipes)
  scan(records,dict,day)
  assert.deepEqual(records,dict.recipes)
})
