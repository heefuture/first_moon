'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const C=require('../workshop/core')
const {catalog}=require('../planner/season')
const {initial}=require('../staging/releases')
const {createMenu,items}=require('../miniprogram/pages/today/menu')
const {seed,inspect,toItem}=require('./ops-record.cjs')
const s=seed()
const record=id=>structuredClone(s.recipes.find(r=>r.recipeId===id))
const line=(i,name,amount)=>{
  const {foodId,foodVersion}=C.dictionary(s,name)
  return {...C.line(i),name,foodId,foodVersion,amount}
}

test('完整工作台与纯源码均可恢复 150 份草稿和 64 种固定编号食材，并精确还原原版下发目录',()=>{
  const clean=seed(path.join(__dirname,'no-workshop-files'))
  const baseline=initial(catalog).items
  for(const source of [s,clean]){
    const db=C.initial(source)
    assert.equal(db.records.length,150)
    assert.deepEqual(C.restore(JSON.parse(JSON.stringify(db)),source),db)
    assert.equal(source.foodTable.length,64)
    assert.equal(new Set(source.foodTable.map(f=>f.foodId)).size,64)
    assert.equal(source.foodTable.filter(f=>f.foodId.startsWith('local-')).length,30)
    assert.deepEqual(source.foodTable.map(({name,unit})=>({name,unit})),items)
    assert.equal(C.dictionary(source,'小麦 馒头').foodId,'fm-027')
    assert.equal(C.dictionary(source,'玉米粒').foodId,'fm-034')
    assert.equal(C.dictionary(source,'毛豆').foodId,'local-p32-edamame')
    assert.ok(source.foodTable.every(f=>f.foodVersion===1&&!f.approvedForNutrition))
    const rows=db.records.map(r=>{
      assert.ok(r.sourceRef&&r.status==='草稿'&&!r.publishable)
      assert.equal(r.servings,null)
      assert.ok(r.ingredients.every(i=>i.edibleG===null&&!i.mappingRef))
      assert.deepEqual(inspect(r,source).errors,[],r.recipeId)
      return toItem(r,source)
    })
    assert.deepEqual(rows,baseline)
    assert.doesNotThrow(()=>createMenu(rows))
  }
})

test('新菜只投影公开字段，按实测耗时、实录用量和实际食材组下发',()=>{
  const r=record('steam-apple')
  Object.assign(r,{recipeId:'new-test-1',recipeVersion:7,texture:'普通',declaredTags:'鸡蛋、私密备注',
    editor:'编辑编号',allergenRef:'复核单',servings:1,prepMinutes:3,cookMinutes:0,
    ingredients:[line(1,'牛奶','100毫升'),line(2,'原味酸奶','20 克'),line(3,'香蕉','30 克')]})
  r.ingredients[0].original='苹果 100 克'
  r.ingredients[0].edibleG=130
  assert.deepEqual(inspect(r,s),{errors:[],allergens:['奶类'],tags:['奶类','香蕉']})
  const row=toItem(r,s)
  assert.deepEqual(row,{id:r.recipeId,title:r.title,method:r.method,course:r.course,
    tags:['奶类','香蕉'],soft:false,art:r.artKey,steps:r.steps,climate:r.climate,minutes:3,
    ingredients:['牛奶 100 毫升','原味酸奶 20 克','香蕉 30 克'],revision:1,imageVersion:1})
  row.steps[0]='更新'
  assert.notEqual(row.steps[0],r.steps[0])
})

test('换菜后重算过敏提示和豆制品替代标记，无肉蛋或大豆主料时拦截',()=>{
  const r=record('fast-22')
  r.ingredients[0].amount='90 克'
  assert.equal(toItem(r,s).group,'beef')
  r.ingredients[0]=line(1,'北豆腐','80 克')
  assert.equal(toItem(r,s).group,'legume')
  assert.deepEqual(inspect(r,s).allergens,['大豆'])
  assert.ok(!toItem(r,s).tags.includes('牛肉'))
  r.ingredients[0]=line(1,'鸡蛋','1 个')
  assert.equal(toItem(r,s).group,undefined)
  assert.deepEqual(inspect(r,s).allergens,['鸡蛋'])
  r.ingredients[0]=line(1,'番茄','80 克')
  assert.throws(()=>toItem(r,s),/主料/)
})

test('空草稿可展示，不能下发非法字段、错误餐次、多人份或未登记图稿',()=>{
  for(const r of [null,{},C.draft('new')]){
    assert.ok(inspect(r,s).errors.length)
    assert.throws(()=>toItem(r,s),/菜名/)
  }
  for(const patch of [
    {recipeId:'New.Item'},{artKey:'unregistered'},{title:'<script>'},{method:'做'.repeat(13)},
    {texture:'硬'},{climate:'neutral'},{steps:['']},{steps:['步'.repeat(161)]},{steps:Array(13).fill('步骤')},
    {slots:['lunch']},{servings:2},{prepMinutes:0},{prepMinutes:-1,cookMinutes:2},
    {prepMinutes:0,cookMinutes:0},{prepMinutes:1,cookMinutes:180},{declaredMinutes:1.5}
  ]){
    const r={...record('fast-22'),...patch}
    assert.ok(inspect(r,s).errors.length,JSON.stringify(patch))
    assert.throws(()=>toItem(r,s),/[\u4e00-\u9fff]/)
  }
})

test('用量不能丢精度或默换单位，重复行、复合配料与未知编号须人工处理',()=>{
  const r=record('steam-apple')
  const first=r.ingredients[0]
  for(const amount of ['1 千克','1 个','1 毫升','0 克','1.5 克','-1 克','100000 克','十克','5 克多','']){
    r.ingredients=[{...first,amount}]
    assert.throws(()=>toItem(r,s),/单位为克/)
  }
  for(const patch of [{name:'未登记'},{foodId:'fm-002'},{foodVersion:2}]){
    r.ingredients=[{...first,...patch}]
    assert.throws(()=>toItem(r,s),/未登记/)
  }
  r.ingredients=[first,{...first,line:2}]
  assert.throws(()=>toItem(r,s),/重复/)
  r.ingredients=[first,{...line(2,'水','30 毫升'),parentLine:1}]
  assert.throws(()=>toItem(r,s),/复合用料/)
  r.ingredients=[line(1,'水','30 毫升'),line(2,'盐','1 克')]
  assert.throws(()=>toItem(r,s),/主料/)
})
