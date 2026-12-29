'use strict'
// Convert only the public, unreviewed P3.1 samples. No access to a user's shelf.
const fs=require('node:fs')
const path=require('node:path')
const C=require('../workshop/core')
const {extra}=require('../planner/extra')
const output=path.resolve(__dirname,'../output/初月-P3.1新增16份草稿.json')

// Match exact P1 food names, not the broad preference and exclusion groups.
const ids=new Map(Object.entries({
  番茄:'fm-007',北豆腐:'fm-010',小白菜:'fm-011',鲜香菇:'fm-013',熟米饭:'fm-014',
  胡萝卜:'fm-015',水:'fm-016',南瓜:'fm-018',菜籽油:'fm-029',冬瓜:'fm-033',玉米粒:'fm-034',
  山药:'local-p31-yam',燕麦片:'local-p31-oats',鲈鱼肉:'local-p31-bass',鳕鱼肉:'local-p31-cod',
  虾仁:'local-p31-shrimp',油麦菜:'local-p31-lettuce',菜心:'local-p31-choy-sum',蒜:'local-p31-garlic'
}))
function ingredient(original,index){
  const match=original.match(/^(.+?)\s+(\d+(?:\.\d+)?\s*(?:克|个|毫升))$/)
  const name=match?.[1].replace(/\s/g,'')
  if(!ids.has(name)||!(parseFloat(match[2])>0))throw Error('请核对食材编号或用量 '+original)
  return {...C.line(index+1),original,name,amount:match[2],foodId:ids.get(name)}
}
function buildDrafts(){
  return extra.map(m=>({
    ...C.draft(m.id),title:m.title,course:m.course,method:m.method,artKey:m.art,
    declaredMinutes:m.minutes,declaredTags:m.tags.join('、'),texture:m.soft?'软烂':'',
    sourceRef:m.sourceRef,climate:m.climate,steps:m.steps.slice(),ingredients:m.ingredients.map(ingredient),
    priority:'核对配料、过敏原及交叉接触，补充试做称量、出成、耗时、图文授权与营养核算依据'
  }))
}
function buildPacket(){
  return C.exchange(buildDrafts())+'\n'
}
if(require.main===module){
  const text=buildPacket()
  const preload=path.resolve(__dirname,'../workshop/family-data.js')
  const source='window.FAMILY_DRAFTS='+JSON.stringify(buildDrafts()).replace(/</g,'\\u003c')+'\n'
  if(process.argv.includes('--check')){
    if(fs.readFileSync(output,'utf8')!==text)throw Error('工作台导入文件与当前试做稿不一致')
    if(fs.readFileSync(preload,'utf8')!==source)throw Error('新增草稿与工作台预载文件不一致')
  }else{
    fs.mkdirSync(path.dirname(output),{recursive:true})
    fs.writeFileSync(output,text,'utf8')
    fs.writeFileSync(preload,source)
  }
  console.log(extra.length+' 份未审草稿 · 0 份可发布 · '+path.basename(output))
}
module.exports={buildDrafts,buildPacket}
