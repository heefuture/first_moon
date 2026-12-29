'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {pilot}=require('../planner/catalog')
const {createSimulator}=require('../planner/engine')
const {makeCases}=require('../planner/cases')
const {benchmark,measure,sensitivity}=require('../planner/bench')
const root=path.resolve(__dirname,'..')
const read=name=>fs.readFileSync(path.join(root,name),'utf8')
const encode=o=>JSON.stringify(o).replace(/</g,'\\u003c')
function generate(){
  const sim=createSimulator(pilot)
  const cases=makeCases(sim)
  const results=cases.map(c=>{
    const r=sim(c.params)
    return {...c,menu:r.picked,gaps:r.gaps,need:r.need,warnings:r.warnings}
  })
  const stats=benchmark()
  const limits=[['单道快手 · 无备熟食材',{quick:true}],['不吃蛋',{exclude:['蛋']}],
    ['排除蛋、豆、奶',{exclude:['蛋','大豆','牛奶']}],['荤菜候选全部冲突',{exclude:['鸡蛋','猪肉','牛肉','鸡肉']}]]
    .map(([title,params])=>({title,params,current:measure(sim,params)}))
  const effect=sensitivity()
  const report={mode:'draft-preview',publishable:false,start:'2026-01-01',days:42,stats,limits,results,
    effect:{weatherOrder:['无天气','炎热','寒冷'],dayOrder:[4,18],...effect}}
  const images={}
  for(const m of pilot){
    if(!/^[a-z0-9-]+$/.test(m.art))throw Error('图稿编号异常')
    const file=path.join(root,'miniprogram/dishes',m.art+'.png')
    if(fs.existsSync(file))images[m.art]='data:image/png;base64,'+fs.readFileSync(file).toString('base64')
  }
  const modules=['food','engine','cases'].map(name=>'lib["./'+name+'"]=(function(){const module={exports:{}};\n'+
    read((name==='cases'?'planner/':'miniprogram/engine/')+name+'.js')+'\nreturn module.exports})()').join(';\n')
  const code='const lib={},require=k=>lib[k];\n'+modules+';\nconst payload='+encode({pilot,images,stats,limits})+';\n'+read('planner/view.js')
  const html=read('planner/page.html').replace('/*STYLE*/',()=>read('planner/style.css')).replace('/*SCRIPT*/',()=>code)
  return {html,report}
}
if(require.main===module){
  const {html,report}=generate()
  fs.mkdirSync(path.join(root,'design/demo'),{recursive:true})
  fs.mkdirSync(path.join(root,'output'),{recursive:true})
  fs.writeFileSync(path.join(root,'design/demo/scenarios.html'),html)
  fs.writeFileSync(path.join(root,'output/初月-P3场景明细.json'),JSON.stringify(report,null,2)+'\n')
  for(const c of report.results)console.log(c.label,Object.values(c.menu).map(m=>m.title).join(' / '),c.gaps.length?'空位 '+c.gaps.length:'')
}
module.exports={generate}
