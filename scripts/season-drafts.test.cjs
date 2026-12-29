'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const C=require('../workshop/core')
const {missingDrafts,importedRows}=require('../workshop/app')
const {pilot}=require('../planner/catalog')
const {additions}=require('../planner/season')
const family=require('./family-drafts.cjs')
const {buildDrafts,buildPacket,buildPreload}=require('./season-drafts.cjs')
const familyRows=family.buildDrafts(),season=buildDrafts(),batch=[...familyRows,...season]

// Public checkouts do not include the workshop seed. Use only its IDs to test
// migration there. If installed, verify against the actual local seed as well.
const local=path.resolve(__dirname,'../workshop/seed.js')
const seed=fs.existsSync(local)?JSON.parse(fs.readFileSync(local,'utf8').split('window.MOON_SEED=')[1]):
  {batch:'pilot-01',recipes:pilot.map(m=>({recipeId:m.id,ingredients:[]})),foodTable:[],art:[]}

test('新增 84 份预载内容与内审文件一致，餐次、图稿、步骤和用量与原型一致',()=>{
  assert.equal(season.length,84)
  assert.deepEqual(JSON.parse(buildPreload().split('window.SEASON_DRAFTS=')[1]),season)
  const packet=JSON.parse(buildPacket())
  assert.deepEqual(packet.records,season)
  assert.equal(packet.publishable,false)
  for(const [index,r] of season.entries()){
    const m=additions[index]
    assert.equal(r.recipeId,m.id)
    assert.equal(r.artKey,m.art)
    assert.deepEqual(r.slots,['breakfast','snack'].includes(m.course)?[m.course]:['lunch','dinner'])
    assert.deepEqual(r.steps,m.steps)
    assert.deepEqual(r.ingredients.map(i=>i.original),m.ingredients)
    assert.equal(r.declaredMinutes,m.minutes)
    assert.equal(r.sourceRef,m.sourceRef)
    assert.equal(r.status,'草稿')
    assert(!r.publishable&&!r.events.length&&!r.history.length&&!r.testCookRef&&!r.textRights&&!r.imageRights)
    assert(r.ingredients.every(i=>i.edibleG===null&&!i.rightsRef&&!i.compositionRef&&!i.mappingRef&&!i.allergen))
    assert([r.servings,r.measuredYieldG,r.prepMinutes,r.cookMinutes,...Object.values(r.nutrition)].every(x=>x===null))
    assert.throws(()=>C.transition(r,'提交',{},seed,'2026-12-29'),/待补材料/)
  }
})
test('食材按实际规格复用旧编号，新增 22 项使用唯一的 local-p32 编号',()=>{
  const items=season.flatMap(r=>r.ingredients)
  const map=new Map(items.map(i=>[i.name,i.foodId]))
  assert.equal(new Set(map.values()).size,map.size)
  assert.equal([...map.values()].filter(id=>id.startsWith('local-p32-')).length,22)
  assert(items.every(i=>map.get(i.name)===i.foodId))
  const previous=new Map(familyRows.flatMap(r=>r.ingredients).map(i=>[i.name,i.foodId]))
  for(const [name,id] of map){
    if(previous.has(name))assert.equal(id,previous.get(name))
    if(seed.foodTable.length){
      const match=C.dictionary(seed,name)
      if(match)assert.equal(match.foodId,id)
      else assert(id.startsWith('local-'))
    }
  }
  assert.equal(map.get('熟鸡胸肉'),'fm-017')
  assert.notEqual(map.get('鸡胸肉'),map.get('熟鸡胸肉'))
  assert.notEqual(map.get('小麦馒头片'),'fm-027')
})
test('首次初始化和原有 50、66 份资料均可补足到 150 份，再次载入不重复、不替换编辑',()=>{
  for(const previous of [[],familyRows]){
    const db=C.initial(seed)
    db.records.push(...structuredClone(previous))
    db.records.at(-1).notes='留存原手写记录'
    const old=structuredClone(db.records)
    const rows=missingDrafts(db.records,batch)
    assert.equal(rows.length,previous.length===0?100:84)
    db.records.push(...structuredClone(rows))
    const saved=C.restore(JSON.parse(JSON.stringify(db)),seed)
    assert.equal(saved.records.length,150)
    assert.deepEqual(saved.records.slice(0,old.length),old)
    assert.deepEqual(missingDrafts(saved.records,batch),[])
  }
})
test('按编号和来源去重预置包，手改后的交接文件仍以未审副本导入',()=>{
  const db=C.initial(seed)
  let n=0
  const uid=()=> 'local-test-'+(++n)
  const imported=importedRows(C,buildPacket(),uid,db.records,batch)
  assert.equal(imported.length,84)
  assert(imported.every(r=>r.recipeId.startsWith('local-test-')&&!r.publishable&&r.status==='草稿'))
  const kept=structuredClone(familyRows)
  kept[0].sourceRef='已修订的来源定位'
  imported[0].title='在本机编辑过的菜名'
  db.records.push(...kept,...imported)
  const prior=C.restore(db,seed)
  assert.deepEqual(missingDrafts(prior.records,batch),[])
  assert.deepEqual(importedRows(C,buildPacket(),uid,prior.records,batch),[])
  const handoff=structuredClone(season[0])
  handoff.notes='补充试做观察'
  const copies=importedRows(C,C.exchange([handoff,season[1]]),uid,prior.records,batch)
  assert.equal(copies.length,1)
  assert.equal(copies[0].notes,handoff.notes)
  assert.equal(prior.records.find(r=>r.recipeId===imported[0].recipeId).title,imported[0].title)
})
