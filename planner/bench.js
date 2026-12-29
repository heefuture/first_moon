'use strict'
const fs=require('node:fs')
const vm=require('node:vm')
const {createRequire}=require('node:module')
const {createSimulator,courses}=require('./engine')
const {pilot}=require('./catalog')
const {hot,cold}=require('./cases')
const {catalog}=require('../miniprogram/recipes/generate')
// Execute the existing planner with just the pilot subset. No production module mutations.
function baseline(){
  const filename=require.resolve('../miniprogram/recipes/plan')
  const local=createRequire(filename)
  const selected=new Set(pilot.map(m=>m.id))
  const source={catalog:catalog.filter(m=>selected.has(m.id))}
  const box={exports:{}}
  vm.compileFunction(fs.readFileSync(filename,'utf8'),['require','module'],{filename})(
    name=>name==='./generate'?source:local(name),box)
  return params=>{
    const picked={}
    for(const row of box.exports.plan(params)){
      if(['lunch','dinner'].includes(row.slot))for(const m of row.meals)picked[row.slot+'.'+m.course]=m
    }
    return {picked}
  }
}
const dayParams=n=>({date:new Date(Date.UTC(2026,0,n)).toISOString().slice(0,10),day:n})
function measure(simulate,profile={}){
  const menus=new Set(),counts=new Map()
  let full=0,alternatives=0,streak=0,prior=new Map(),filled=0
  for(let d=1;d<=42;d++){
    const result=simulate({...dayParams(d),...profile})
    const current=new Map()
    for(const slot of ['lunch','dinner']){
      const combo=[]
      for(const course of courses){
        const key=slot+'.'+course,m=result.picked[key]
        if(!m)continue
        filled++
        if(result.choices?.[key].length)alternatives++
        combo.push(m.id);counts.set(m.title,(counts.get(m.title)||0)+1)
        const run=(prior.get(m.id)||0)+1
        streak=Math.max(streak,run);current.set(m.id,run)
      }
      if(combo.length===4){full++;menus.add(combo.join('|'))}
    }
    prior=current
  }
  const [dish='',count=0]=[...counts].sort((a,b)=>b[1]-a[1])[0]||[]
  return {distinct:menus.size,full,filled,alternatives:simulate.hasChoices===false?null:alternatives,streak,dish,count}
}
function benchmark(){
  const legacy=baseline(),sim=createSimulator(pilot)
  legacy.hasChoices=false
  return [['无天气',null],['炎热',hot],['寒冷',cold]].map(([title,weather])=>({
    title,legacy:measure(legacy,{weather}),current:measure(sim,{weather})
  }))
}
function sensitivity(){
  const sim=createSimulator(pilot)
  const totals={warm:[0,0,0],changed:[0,0,0],soft:[0,0],positions:0}
  for(let d=1;d<=42;d++){
    const p=dayParams(d)
    const rows=[null,hot,cold].map(weather=>sim({...p,weather}).picked)
    totals.positions+=Object.keys(rows[0]).length
    rows.forEach((row,i)=>{
      for(const [key,m] of Object.entries(row)){
        if(m.climate==='warm')totals.warm[i]++
        if(m.id!==rows[0][key].id)totals.changed[i]++
      }
    })
    for(const [i,day] of [4,18].entries())totals.soft[i]+=Object.values(sim({...p,day}).picked).filter(x=>x.soft).length
  }
  return totals
}
module.exports={dayParams,measure,benchmark,baseline,sensitivity}
if(require.main===module)console.log(JSON.stringify({comparison:benchmark(),sensitivity:sensitivity()},null,2))
