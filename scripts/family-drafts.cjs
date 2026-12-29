'use strict'
// Convert public, unreviewed samples. No access to a user's shelf.
const fs=require('node:fs')
const path=require('node:path')
const C=require('../workshop/core')
const {extra}=require('../planner/extra')
const output=path.resolve(__dirname,'../output/初月-P3.1新增16份草稿.json')

// Match exact P1 food names, not the broad preference and exclusion groups.
const ids=new Map(Object.entries({
  苹果:'fm-001',原味酸奶:'fm-002',梨:'fm-003',香蕉:'fm-004',小麦挂面:'fm-005',鸡蛋:'fm-006',
  番茄:'fm-007',盐:'fm-008',汤底用水:'fm-009',北豆腐:'fm-010',小白菜:'fm-011',瘦牛肉末:'fm-012',
  鲜香菇:'fm-013',熟米饭:'fm-014',胡萝卜:'fm-015',水:'fm-016',熟鸡胸肉:'fm-017',南瓜:'fm-018',
  瘦猪肉末:'fm-019',菠菜:'fm-020',西葫芦:'fm-021',西兰花:'fm-022',鲜米粉:'fm-023',红薯:'fm-024',
  土豆:'fm-025',小米:'fm-026',小麦馒头:'fm-027',牛肉:'fm-028',菜籽油:'fm-029',熟鸡肉:'fm-030',
  猪肉:'fm-031',甜椒:'fm-032',冬瓜:'fm-033',玉米粒:'fm-034',
  山药:'local-p31-yam',燕麦片:'local-p31-oats',鲈鱼肉:'local-p31-bass',鳕鱼肉:'local-p31-cod',
  虾仁:'local-p31-shrimp',油麦菜:'local-p31-lettuce',菜心:'local-p31-choy-sum',蒜:'local-p31-garlic',
  玉米面:'local-p32-cornmeal',小麦馒头片:'local-p32-bun-slices',全麦粉:'local-p32-whole-wheat-flour',
  荞麦面:'local-p32-buckwheat-noodles',牛奶:'local-p32-milk',鲜豌豆:'local-p32-green-peas',
  红扁豆:'local-p32-red-lentils',紫薯:'local-p32-purple-sweet-potato',芋头:'local-p32-taro',
  鸡胸肉:'local-p32-raw-chicken-breast',平菇:'local-p32-oyster-mushroom',口蘑:'local-p32-button-mushroom',
  生菜:'local-p32-lettuce',娃娃菜:'local-p32-baby-napa',空心菜:'local-p32-water-spinach',
  包菜:'local-p32-cabbage',白萝卜:'local-p32-daikon',莲藕:'local-p32-lotus-root',
  杏鲍菇:'local-p32-king-oyster',丝瓜:'local-p32-loofah',黄瓜:'local-p32-cucumber',毛豆:'local-p32-edamame'
}))
function ingredient(original,index){
  const match=original.match(/^(.+?)\s+(\d+(?:\.\d+)?\s*(?:克|个|毫升))$/)
  const name=match?.[1].replace(/\s/g,'')
  if(!ids.has(name)||!(parseFloat(match[2])>0))throw Error('请核对食材编号或用量 '+original)
  return {...C.line(index+1),original,name,amount:match[2],foodId:ids.get(name)}
}
function rowsFor(meals){
  return meals.map(m=>({
    ...C.draft(m.id),title:m.title,course:m.course,method:m.method,artKey:m.art,
    slots:['breakfast','snack'].includes(m.course)?[m.course]:['lunch','dinner'],
    declaredMinutes:m.minutes,declaredTags:m.tags.join('、'),texture:m.soft?'软烂':'',
    sourceRef:m.sourceRef,climate:m.climate,steps:m.steps.slice(),ingredients:m.ingredients.map(ingredient),
    priority:'核对配料、过敏原及交叉接触，补充试做称量、出成、耗时、图文授权与营养核算依据'
  }))
}
function buildDrafts(){return rowsFor(extra)}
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
module.exports={buildDrafts,buildPacket,rowsFor}
