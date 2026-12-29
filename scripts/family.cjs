'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {pilot}=require('../planner/catalog')
const {extra}=require('../planner/extra')
const {prepareHousehold}=require('../planner/family')
const {scenarios}=require('../planner/households')
const root=path.resolve(__dirname,'..')
const read=f=>fs.readFileSync(path.join(root,f),'utf8')
const catalog=pilot.concat(extra)
function build(items=catalog,comparison=null){
  const images={}
  for(const m of items){
    if(!/^[a-z0-9-]+$/.test(m.art))throw Error('图稿编号无效')
    const source=m.art.startsWith('fast-')?'design/food/season':m.art.startsWith('extra-')?'design/food/family':'miniprogram/dishes'
    const file=path.join(root,source,m.art+'.png')
    if(fs.existsSync(file))images[m.art]='data:image/png;base64,'+fs.readFileSync(file).toString('base64')
  }
  const modules=['food','engine','cases','stock','timing','feedback','family','households','structure'].map(name=>
    'lib["./'+name+'"]=(function(){const module={exports:{}};\n'+
    read((name==='cases'||name==='households'?'planner/':'miniprogram/engine/')+name+'.js')+'\nreturn module.exports})()').join(';\n')
  const script='const lib={},require=k=>lib[k];\n'+modules+';\nconst payload='+
    JSON.stringify({catalog:items,images,comparison}).replace(/</g,'\\u003c')+';\n'+
    (comparison?read('planner/season-view.js')+'\n':'')+read('planner/family-view.js')
  return read('planner/family-page.html').replace('66 份试做稿',items.length+' 份试做稿')
    .replace('/*STYLE*/',()=>read('planner/style.css')+'\n'+read('planner/family.css')+(comparison?read('planner/season.css'):''))
    .replace('/*SCRIPT*/',()=>script)
}
function report(){
  const api=prepareHousehold(catalog)
  return scenarios.map(({label,params})=>{
    const {version,mode,publishable,picked,bill,kitchen,gaps}=api.simulate(params)
    return {label,version,mode,publishable,params,picked,bill,kitchen,gaps}
  })
}
if(require.main===module){
  fs.mkdirSync(path.join(root,'design/demo'),{recursive:true})
  fs.mkdirSync(path.join(root,'output'),{recursive:true})
  fs.writeFileSync(path.join(root,'design/demo/family.html'),build())
  const runs=report()
  fs.writeFileSync(path.join(root,'output/初月-P3.1家庭配餐明细.json'),JSON.stringify(runs,null,2)+'\n')
  for(const r of runs)console.log(r.label,'午/晚',r.kitchen.lunch.minutes,r.kitchen.dinner.minutes,'空位',r.gaps.length)
}
module.exports={catalog,build,report}
