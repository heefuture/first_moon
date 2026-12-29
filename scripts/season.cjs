'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {build}=require('./family.cjs')
const {catalog}=require('../planner/season')
const {current,compare}=require('../planner/season-bench')
const {scenarios}=require('../planner/households')
const root=path.resolve(__dirname,'..')
const file=path.join(root,'output/初月-P3.2连续42天对照.json')
function compact(x){
  const {full,within,minutes,distinct,adjacent,twoDays,streak,kinds,six,whole,daily}=x
  return {full,within,minutes,distinct,adjacent,twoDays,streak,kinds,six,whole,
    daily:daily.map(d=>({lunch:d.lunch,dinner:d.dinner,kinds:d.info.kinds.length,groups:d.info.groups.length}))}
}
function createPage(report){
  const comparison=report.results.map(r=>({label:r.label,before:compact(r.before),after:compact(r.after)}))
  const {margin}=report
  comparison[2].note='55 分钟目标中有 '+report.results[2].after.atLimit+' 餐正好用满。把目标改成 50 分钟预留余量，'+margin.within+' 餐在目标内，整餐组合减少到 '+margin.distinct+' 套。'
  return build(catalog,comparison)
}
function samples(){
  return scenarios.map(({label,params})=>{
    const {version,mode,publishable,picked,bill,kitchen,gaps,structure}=current.simulate(params)
    return {label,version,mode,publishable,params,picked,bill,kitchen,gaps,structure}
  })
}
if(require.main===module){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.mkdirSync(path.join(root,'design/demo'),{recursive:true})
  const cached=process.argv.includes('--reuse-report')
  const report=cached?JSON.parse(fs.readFileSync(file,'utf8')):compare()
  if(!cached)fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n')
  const html=createPage(report)
  fs.writeFileSync(path.join(root,'design/demo/season.html'),html)
  fs.writeFileSync(path.join(root,'output/初月-P3.2家庭配餐明细.json'),JSON.stringify(samples(),null,2)+'\n')
  console.log('P3.2 ·',catalog.length,'份试做稿 ·',catalog.reduce((n,m)=>n+m.ingredients.length,0),'行用料 ·',current.foods.length,'种库存 ·',(html.match(/data:image\/png;base64,/g)||[]).length,'张内嵌图')
}
module.exports={samples,createPage}
