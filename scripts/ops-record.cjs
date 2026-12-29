'use strict'
// P1 keeps provenance and review history. Only an explicit selection of fields
// crosses into the device format. This projection alone never approves a draft.
const fs=require('node:fs')
const path=require('node:path')
const C=require('../workshop/core')
const {catalog}=require('../planner/season')
const {groupOf,nameOf}=require('../planner/food')
const {rowsFor}=require('./family-drafts.cjs')
const {items,createMenu}=require('../miniprogram/pages/today/menu')
const {validateItem}=require('../miniprogram/catalog/contract')
const prototypes=new Map(catalog.map(m=>[m.id,m]))
const units=new Map(items.map(f=>[f.name,f.unit]))
const animal=['鸡肉','猪肉','牛肉','鸡蛋','鱼类','虾类']
// Device exclusion hints only. The reviewer still has to verify each product.
const hints=['小麦','奶类','鸡蛋','鱼类','虾类','大豆','荞麦面','燕麦片']

function preload(dir,file,key){
  const target=path.join(dir,file)
  if(!fs.existsSync(target))return null
  // The local workshop files are JSON assignments. Never execute them.
  const raw=fs.readFileSync(target,'utf8')
  const prefix='window.'+key+'='
  const start=raw.indexOf(prefix)
  if(start<0)throw Error('无法读取工作台预载文件 '+file)
  return JSON.parse(raw.slice(start+prefix.length))
}

function seed(dir=path.resolve(__dirname,'../workshop')){
  const pilot=preload(dir,'seed.js','MOON_SEED')
  const family=preload(dir,'family-data.js','FAMILY_DRAFTS')
  const season=preload(dir,'season-data.js','SEASON_DRAFTS')
  const local=[...(pilot?.recipes||[]),...(family||[]),...(season||[])]
  const byId=new Map(local.map(r=>[r.recipeId,r]))
  const art=new Map((pilot?.art||[]).map(a=>[a.key,a]))
  const candidates=new Map((pilot?.foodTable||[]).map(f=>[f.name,f]))
  const foods=new Map()
  const recipes=rowsFor(catalog).map(r=>{
    const script=['breakfast','snack'].includes(r.course)?'generate':'courses'
    if(!r.sourceRef)r.sourceRef='miniprogram/recipes/'+script+'.js#'+r.recipeId
    if(!art.has(r.artKey))art.set(r.artKey,{key:r.artKey,label:r.title})
    for(const {name,foodId,foodVersion} of r.ingredients){
      if(foods.has(name))continue
      const f=candidates.get(name)
      if(f&&(f.foodId!==foodId||f.foodVersion!==foodVersion))throw Error('工作台食材编号或版次不匹配 '+name)
      foods.set(name,{label:name,status:'待核对',...f,name,foodId,foodVersion,unit:units.get(name),approvedForNutrition:false})
    }
    return byId.get(r.recipeId)||r
  })
  const batch=pilot?.batch||'pilot-01'
  return {batch,recipes:C.initial({batch,recipes}).records,foodTable:[...foods.values()],art:[...art.values()]}
}

const validKey=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(s)
const validText=(s,n)=>typeof s==='string'&&s.trim()&&s.length<=n&&!/[\x00-\x1f<>]/.test(s)

function project(record,seed){
  const r=record||{}
  const errors=[]
  const prior=prototypes.get(r.recipeId)
  if(!validKey(r.recipeId))errors.push('菜谱编号须为 1–64 位小写字母、数字或短横线，首位不能是短横线')
  if(!validKey(r.artKey)||!seed.art.some(a=>a.key===r.artKey))errors.push('请选择已登记的配图')
  if(!validText(r.title,32))errors.push('菜名须为 1–32 字，不能含尖括号或控制字符')
  if(!validText(r.method,12))errors.push('做法类型须为 1–12 字，不能含尖括号或控制字符')
  if(!Object.hasOwn(C.courses,r.course))errors.push('请选择有效分类')
  const single=['breakfast','snack'].includes(r.course)
  const slots=single?[r.course]:['lunch','dinner']
  if(!Array.isArray(r.slots)||r.slots.length!==slots.length||!slots.every(s=>r.slots.includes(s)))
    errors.push(single?'餐次与分类不一致':'当前下发仅支持午餐、晚餐同时适用')
  if(!['软烂','普通',''].includes(r.texture))errors.push('口感请选择软烂或普通')
  if(!['fresh','warm'].includes(r.climate))errors.push('请设置清爽或温热偏好')
  if(!Array.isArray(r.steps)||!r.steps.length||r.steps.length>12||r.steps.some(s=>!validText(s,160)))
    errors.push('做法须有 1–12 步，每步 1–160 字，不能含尖括号或控制字符')
  // Preview may use an estimate. P1 submission requires measured times and yield.
  if(r.servings!=null&&r.servings!==1)errors.push('仅支持一人份，请核对并重录单份用量，不能自动折算')
  let minutes=r.declaredMinutes
  if(r.prepMinutes!=null||r.cookMinutes!=null){
    minutes=[r.prepMinutes,r.cookMinutes].every(n=>Number.isSafeInteger(n)&&n>=0)
      ?r.prepMinutes+r.cookMinutes:null
  }
  if(!Number.isSafeInteger(minutes)||minutes<1||minutes>180)errors.push('备料和烹调均须为非负整数，合计 1–180 分钟')

  const lines=Array.isArray(r.ingredients)?r.ingredients:[]
  if(!lines.length||lines.length>14)errors.push('每道菜须有 1–14 行用料')
  const used=new Set(),groups=new Set(),ingredients=[]
  lines.forEach((line,i)=>{
    const {name,foodId,foodVersion,amount,parentLine}=line||{}
    const row='用料 '+(i+1)+' · '
    if(parentLine!=null)errors.push(row+'暂不支持带上级行的复合用料，不能重复计量')
    const f=seed.foodTable.find(food=>food.name===name)
    if(!f||f.foodId!==foodId||f.foodVersion!==foodVersion||!units.has(name)||units.get(name)!==f.unit){
      errors.push(row+'食材未登记，或名称、编号、版次与设备食材表不一致')
      return
    }
    if(used.has(name))errors.push(row+name+' 重复，请核对并合并用量')
    used.add(name)
    const group=groupOf(name)
    if(!['水','盐'].includes(group))groups.add(group)
    const qty=typeof amount==='string'&&/^([1-9]\d{0,4}) *(克|个|毫升)$/.exec(amount.trim())
    if(!qty||qty[2]!==f.unit){
      errors.push(row+name+' 须按 1–99999 的整数填写，单位为'+f.unit)
      return
    }
    const text=name+' '+qty[1]+' '+f.unit
    // Preserve the legacy spaces in “小麦 馒头” and “玉米 粒” on unchanged rows.
    const old=prior?.ingredients[i]
    ingredients.push(old&&old.replace(/ /g,'')===text.replace(/ /g,'')?old:text)
  })
  if(![...groups].some(t=>t!=='菜籽油'))errors.push('请添加主料，不能仅有水、盐或油')
  const tags=[...groups]
  const allergens=tags.filter(t=>hints.includes(t))
  const item={id:r.recipeId,title:r.title,course:r.course,method:r.method,minutes,tags,ingredients,
    climate:r.climate,soft:r.texture==='软烂',steps:r.steps,art:r.artKey,revision:1,imageVersion:1}
  // Never reuse stale tags or a stale protein group after replacing ingredients.
  if(prior&&prior.course===r.course&&ingredients.length===prior.ingredients.length&&ingredients.every((v,i)=>nameOf(v)===nameOf(prior.ingredients[i]))){
    if(prior.group)item.group=prior.group
    if(prior.tags.length===tags.length&&prior.tags.every(t=>groups.has(t)))item.tags=prior.tags.slice()
  }
  if(r.course==='meat'&&!animal.some(t=>groups.has(t))){
    if(groups.has('大豆'))item.group='legume'
    else errors.push('荤菜须含鸡肉、猪肉、牛肉、蛋、鱼、虾或大豆类主料')
  }
  if(!errors.length){
    item.steps=r.steps.slice()
    try{validateItem(item);createMenu([item])}
    catch{errors.push('下发格式或食材组合与当前小程序不兼容')}
  }
  return {errors,allergens,tags:item.tags,item}
}

function inspect(record,seed){
  const {errors,allergens,tags}=project(record,seed)
  return {errors,allergens,tags}
}
function toItem(record,seed){
  const {errors,item}=project(record,seed)
  if(errors.length)throw Error(errors.join('；'))
  return item
}
module.exports={seed,inspect,toItem}
