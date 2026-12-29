'use strict'
const {pilot}=require('./catalog')
const {extra}=require('./extra')
const {prepareHousehold}=require('./family')
const {scenarios}=require('./households')
const {dayParams}=require('./bench')
const {duration}=require('./timing')
const catalog=pilot.concat(extra)
const api=prepareHousehold(catalog)
function measure(params){
  let full=0,within=0,filled=0,replaceable=0,streak=0,maxMinutes=0,prior=new Map()
  const menus=new Set(),counts=new Map(),daily=[]
  let longest
  for(let day=1;day<=42;day++){
    // Each date is an independent trial with the same starting cupboard.
    const r=api.simulate({...params,...dayParams(day)})
    const current=new Map()
    const row={day,date:dayParams(day).date}
    for(const slot of ['lunch','dinner']){
      const keys=Object.keys(r.picked).filter(k=>k.startsWith(slot+'.'))
      const time=r.kitchen[slot]
      row[slot]={menu:keys.map(k=>r.picked[k].title),minutes:time?.minutes||0,complete:keys.length===4,over:time?.over||0}
      if(keys.length===4){
        full++
        if(!r.kitchen[slot].over)within++
        menus.add(keys.map(k=>r.picked[k].id).join('/'))
      }
      maxMinutes=Math.max(maxMinutes,r.kitchen[slot]?.minutes||0)
      for(const k of keys){
        filled++
        const id=r.picked[k].id
        if(r.choices[k].length)replaceable++
        counts.set(id,(counts.get(id)||0)+1)
        current.set(id,1+(prior.get(id)||0))
        if(current.get(id)>streak){
          streak=current.get(id)
          longest={title:r.picked[k].title,firstDay:day-streak+1,lastDay:day}
        }
      }
    }
    prior=current
    daily.push(row)
  }
  const [id,count]=[...counts].sort((a,b)=>b[1]-a[1])[0]||[]
  return {full,within,filled,replaceable,distinct:menus.size,maxMinutes,streak,longest,most:catalog.find(m=>m.id===id)?.title,count,daily}
}
// In the four-person demo 240 g of rice cannot cover even one rice dish.
// No cooked chicken is on hand. Enumerate the entire four-course pool.
function singleBurnerBound(){
  const groups=['staple','meat','veg','soup'].map(k=>catalog.filter(m=>m.course===k))
  let best=Infinity,tried=0,menu=[]
  for(const a of groups[0])for(const b of groups[1])for(const c of groups[2])for(const d of groups[3]){
    const items=[a,b,c,d]
    const minutes=duration(items,{people:4,burners:1,ready:[]})
    tried++
    if(minutes<best){best=minutes;menu=items.map(m=>m.title)}
  }
  return {tried,best,menu}
}
function benchmark(){
  return {start:'2026-01-01',days:42,meals:84,singleBurner:singleBurnerBound(),
    scenarios:scenarios.slice(0,6).map(({label,params})=>({label,...measure(params)}))}
}
if(require.main===module){
  const fs=require('node:fs'),path=require('node:path')
  const dir=path.resolve(__dirname,'../output')
  const b=benchmark()
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'初月-P3.1连续42天.json'),JSON.stringify(b,null,2)+'\n')
  console.log('四人单灶完整组合',b.singleBurner)
  for(const {label,full,within,distinct,streak,longest} of b.scenarios)
    console.log(label,'配齐',full,'目标内',within,'不同整餐',distinct,'最长连用',streak,longest)
}
module.exports={measure,benchmark,singleBurnerBound}
