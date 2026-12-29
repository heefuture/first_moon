'use strict'
const {pilot}=require('./catalog')
const {extra}=require('./extra')
const {catalog}=require('./season')
const {prepareHousehold}=require('./family')
const {scenarios}=require('./households')
const {structure}=require('./structure')
const {dayParams}=require('./bench')
const old=pilot.concat(extra)
const rules=structure(catalog)
const baseline=prepareHousehold(old)
const expanded=prepareHousehold(catalog)
const current=prepareHousehold(catalog,rules)
const mean=arr=>arr.length?Number((arr.reduce((a,b)=>a+b,0)/arr.length).toFixed(2)):null
function measure(api,params){
  const daily=[],menus=new Set(),counts=new Map(),minutes=[],daysById=new Map(),weekly=[]
  let within=0,full=0,adjacent=0,paired=0,filled=0,streak=0,longest=null
  for(let day=1;day<=42;day++){
    const r=api.simulate({...params,...dayParams(day)})
    const items=Object.entries(r.picked).map(([key,m])=>({key,m}))
    const info=rules.report(items)
    const row={...dayParams(day),info,breakfast:r.picked.breakfast?.title,snack:r.picked.snack?.title}
    for(const slot of ['lunch','dinner']){
      const dishes=items.filter(x=>x.key.startsWith(slot+'.')).map(x=>x.m)
      const time=r.kitchen[slot]
      row[slot]={menu:dishes.map(m=>m.title),minutes:time?.minutes||0,over:time?.over||0,complete:dishes.length===4}
      if(dishes.length===4){
        full++
        if(!time.over)within++
        minutes.push(time.minutes)
        menus.add(dishes.map(m=>m.id).join('/'))
      }
      for(const m of dishes){
        const prev=daysById.get(m.id)
        const repeated=prev?.day===day-1
        if(repeated)adjacent++
        const run=repeated?prev.run+1:1
        daysById.set(m.id,{day,run})
        if(run>streak){streak=run;longest={title:m.title,firstDay:day-run+1,lastDay:day}}
        counts.set(m.title,(counts.get(m.title)||0)+1)
        filled++
      }
    }
    if(row.lunch.complete&&row.dinner.complete&&info.differentMains)paired++
    daily.push(row)
  }
  for(let i=0;i<42;i+=7)weekly.push(new Set(daily.slice(i,i+7).flatMap(d=>d.info.kinds)).size)
  const top=[...counts].sort((a,b)=>b[1]-a[1])[0]
  const atLimit=minutes.filter(n=>n===params.limit).length
  const menusByDay=daily.map(d=>d.lunch.menu.concat(d.dinner.menu))
  const twoDays=menusByDay.slice(2).reduce((n,menus,i)=>n+menus.filter(m=>menusByDay[i].includes(m)).length,0)
  return {full,within,atLimit,minutes:mean(minutes),distinct:menus.size,filled,uniqueDishes:counts.size,
    adjacent,twoDays,streak,longest,most:top?.[0],count:top?.[1],paired,
    kinds:mean(daily.map(d=>d.info.kinds.length)),weekly,
    six:daily.filter(d=>!d.info.missing.length).length,
    whole:daily.filter(d=>d.info.hasWhole).length,greens:daily.filter(d=>d.info.hasGreens).length,
    sourceKinds:mean(daily.map(d=>d.info.sources.length)),daily}
}
function compare(){
  const results=scenarios.slice(0,6).map(({label,params})=>{
    const before=measure(baseline,params)
    const after=measure(current,params)
    return {label,params,before,after}
  })
  const soy=measure(current,{...scenarios[5].params,soyMain:true})
  const margin=measure(current,{...scenarios[2].params,limit:50})
  // Hold the scoring policy constant to separate new recipes from new rules.
  for(const i of [0,2,3])results[i].catalogOnly=measure(expanded,results[i].params)
  return {start:'2026-01-01',days:42,meals:84,results,soy,margin}
}
if(require.main===module){
  const fs=require('node:fs'),path=require('node:path')
  const dir=path.resolve(__dirname,'../output')
  fs.mkdirSync(dir,{recursive:true})
  const report=compare()
  fs.writeFileSync(path.join(dir,'初月-P3.2连续42天对照.json'),JSON.stringify(report,null,2)+'\n')
  console.log('场景 / 配齐 / 目标内 / 平均分钟 / 整餐组合 / 单菜种数 / 与昨天重复 / 与前天重复 / 连用 / 食材 / 六类 / 全谷杂豆 / 绿菜 / 不同主菜来源')
  function print(label,x){
    console.log(label,x.full,x.within,x.minutes,x.distinct,x.uniqueDishes,x.adjacent,x.twoDays,x.streak,x.kinds,x.six,x.whole,x.greens,x.paired)
  }
  for(const r of report.results){
    print(r.label+' 3.1',r.before)
    if(r.catalogOnly)print('仅扩库',r.catalogOnly)
    print('3.2',r.after)
  }
  print('允许豆类主菜',report.soy)
  print('四人单灶留五分钟',report.margin)
}
module.exports={compare,measure,baseline,current,expanded}
