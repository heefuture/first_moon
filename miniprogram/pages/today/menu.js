'use strict'
// Translate the existing four WeChat meal cards to the engine's course keys.
// The full search result never goes through setData or local storage.
const {catalog}=require('../../engine/season')
const {catalog:legacy}=require('../../recipes/generate')
const {structure}=require('../../engine/structure')
const {prepareHousehold}=require('../../engine/family')
const {describe,groupOf}=require('../../engine/food')
const {duration}=require('../../engine/timing')
const {reasons}=require('../../engine/feedback')
const {slots}=require('../../recipes/plan')
const {asIds,shiftDate}=require('../../recipes/selection')
const {isSet}=require('../../recipes/sets')
const publication=require('../../recipes/publication')
const {createDraft}=require('./profile')
const api=prepareHousehold(catalog,structure(catalog))
const byId=new Map(catalog.map(m=>[m.id,m]))
const items=api.foods
const foods=Array.from(new Set(catalog.reduce((a,m)=>a.concat(describe(m).groups),[])))
  .filter(f=>f!=='水'&&f!=='盐')
const reasonRows=Object.keys(reasons).map(key=>({key,label:reasons[key]}))
function validDate(d){
  return typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&shiftDate(d,0)===d
}
function restore(raw={},{review=false,onMissing}={}){
  const draft=createDraft(raw,items)
  draft.exclude=Array.from(new Set(draft.exclude.map(groupOf)))
  if(!review&&draft.exclude.some(n=>!foods.includes(n)))throw Error('有未识别的忌口，请核对设置')
  draft.exclude=draft.exclude.filter(n=>foods.includes(n))
  draft.prefer=draft.prefer.map(groupOf).filter(n=>foods.includes(n)&&!draft.exclude.includes(n))
  const choices={}
  for(const d of Object.keys(raw.choices||{})){
    if(!validDate(d)||!raw.choices[d])continue
    const row={}
    for(const [slot] of slots){
      const before=asIds(raw.choices[d][slot])
      const ids=before.filter(id=>byId.has(id))
      if(onMissing&&ids.length!==before.length)onMissing(d,slot)
      if(ids.length)row[slot]=ids
    }
    if(Object.keys(row).length)choices[d]=row
  }
  const feedback=[]
  for(const e of Array.isArray(raw.feedback)?raw.feedback.slice(-100):[]){
    if(!e||e.confirmed!==true||!validDate(e.date)||
      !byId.has(e.from)||!byId.has(e.to)||!reasonRows.some(t=>t.key===e.reason)||typeof e.key!=='string')continue
    const {from,to,key,date,reason}=e
    feedback.push({from,to,key,date,reason,confirmed:true})
  }
  return {...draft,choices,feedback}
}
function context(profile,date,day,weather){
  const history=[],bySlot={},priorMethods={}
  for(const [slot] of slots)bySlot[slot]=[]
  for(const d of Object.keys(profile.choices)){
    if(d<date&&d>=shiftDate(date,-3)){
      const ids=[]
      for(const [slot] of slots){
        const selected=asIds(profile.choices[d][slot])
        bySlot[slot].push(...selected)
        ids.push(...selected)
      }
      history.push({date:d,confirmed:true,ids})
    }
  }
  for(const slot of ['breakfast','snack']){
    const recent=bySlot[slot].map(id=>byId.get(id)||legacy.find(m=>m.id===id)).filter(Boolean)
    const repeated=recent.find(x=>recent.filter(m=>m.method===x.method).length>=2)
    if(repeated)priorMethods[slot]=repeated.method
  }
  const {people,burners,limit,inventory,soyMain,exclude,prefer,quick,feedback}=profile
  return {people,burners,limit,inventory,soyMain,exclude,prefer,quick,feedback,day,date,weather,history,bySlot,priorMethods,
    locks:profile.choices[date]||{}}
}
function eligible(m,ctx){
  m=m&&byId.get(m.id)
  if(!m||!publication.allowed(m.id)||(ctx.quick&&m.minutes>20))return false
  if(m.group==='legume'&&m.course==='meat'&&!ctx.soyMain)return false
  return !describe(m).groups.some(g=>ctx.exclude.includes(g))
}
function keysFor(rows,ctx){
  const keys={}
  for(const [slot] of slots){
    let i=0
    for(const id of asIds(rows[slot])){
      const m=byId.get(id)
      if(!eligible(m,ctx))continue
      if(isSet(slot)){
        if(!['staple','meat','veg','soup'].includes(m.course))continue
        const key=slot+'.'+m.course
        if(!keys[key])keys[key]=id
      }else if(m.course===slot){
        keys[i?slot+'.'+i+'.'+slot:slot]=id
        i++
      }
    }
  }
  return keys
}
function snapshot(rows,except){
  const held={}
  for(const r of rows)if(r.slot!==except)held[r.slot]=r.meals.map(m=>m.id)
  return held
}
function dish(m,ctx){
  const source=byId.get(m.id)
  const protein=m.groups.find(n=>['鸡肉','猪肉','牛肉','鱼类','虾类','鸡蛋','大豆'].includes(n))||''
  const ready=m.needs.filter(n=>!m.missing.includes(n))
  const minutes=duration([source],{people:ctx.people,burners:ctx.burners,ready})
  const ingredients=m.details.map(v=>v.name+' '+v.qty+' '+v.unit)
  const parts=m.details.filter(v=>m.missing.includes(v.name))
  const short=ctx.inventory.length&&parts.length?'还缺 '+parts[0].name+' '+parts[0].missing+parts[0].unit:''
  const why=m.reasons.filter(t=>t!=='本日轮换')
  const summary=short||why[0]||m.groupsUsed.join(' · ')
  return {id:m.id,title:m.title,cover:publication.cover(m.id),tags:m.groups,course:m.course,protein,
    ingredients,steps:m.steps,minutes,baseMinutes:ctx.quick?source.minutes:0,people:ctx.people,method:m.method,summary,soyMain:m.soyMain,
    why:why.concat(m.groupsUsed).join(' · '),mealMinutes:m.mealMinutes,over:m.over}
}
function calculate(ctx,held={}){
  // Keep the old quick switch as an additional single-recipe filter.
  const withdrawn=catalog.filter(m=>!publication.allowed(m.id)||(ctx.quick&&m.minutes>20)).map(m=>m.id)
  const locks=keysFor(ctx.locks,ctx)
  const result=api.simulate({...ctx,quick:false,locks,withdrawn},keysFor(held,ctx))
  const picked=Object.keys(result.picked).map(k=>result.picked[k])
  const rows=slots.map(([slot,name,icon])=>{
    const matches=picked.filter(m=>m.key.split('.')[0]===slot)
    const meals=matches.map(m=>dish(m,ctx))
    const time=result.kitchen[slot]
    const confirmed=matches.filter(m=>m.locked).map(m=>m.title)
    return {slot,label:name.split(' ')[0],icon:'/assets/icons/'+icon+'.png',meal:meals[0]||null,meals,
      confirmed,partial:confirmed.length>0&&confirmed.length<meals.length,
      locked:confirmed.length>0,minutes:time?time.minutes:0,over:time?time.over:0}
  })
  return {result,rows}
}
function candidates(plan,ctx,key){
  return (plan.result.choices[key]||[]).map(m=>dish(m,ctx))
}
function recordChanges(ctx,slot,original,updated,why){
  const feedback=ctx.feedback.slice()
  for(const m of updated){
    const old=original.find(v=>v.course===m.course)
    const reason=why[m.course]
    if(old&&old.id!==m.id&&reasonRows.some(v=>v.key===reason)){
      feedback.push({key:slot+'.'+m.course,date:ctx.date,from:old.id,to:m.id,reason,confirmed:true})
    }
  }
  return feedback.slice(-100)
}
module.exports={foods,items,reasonRows,restore,context,eligible,snapshot,calculate,candidates,recordChanges}
