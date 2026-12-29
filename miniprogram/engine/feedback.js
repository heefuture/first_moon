'use strict'
const {category,positions}=require('./engine')
const reasons={taste:'这道不合口味',variety:'想换个花样',time:'今天来不及',stock:'今天缺食材'}
const day=86400000
function valid(date){
  return typeof date==='string'&&/^\d{4}-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date
}
function signals(rows,date,catalog){
  if(!Array.isArray(rows)||!valid(date))throw Error('换菜记录格式错误')
  const byId=new Map(catalog.map(m=>[m.id,m]))
  const scores=new Map(),seen=new Set()
  function adjust(id,n){
    scores.set(id,(scores.get(id)||0)+n)
  }
  for(const row of rows){
    if(!row||row.confirmed!==true||!valid(row.date)||!Object.prototype.hasOwnProperty.call(reasons,row.reason)||positions.indexOf(row.key)===-1)continue
    const ago=(Date.parse(date)-Date.parse(row.date))/day
    if(ago<0||ago>=7||row.from===row.to||!byId.has(row.from)||!byId.has(row.to))continue
    if([row.from,row.to].some(id=>byId.get(id).course!==category(row.key)))continue
    // A temporary shortage or an urgent meal says nothing about future taste.
    if(row.reason==='stock'||row.reason==='time')continue
    const unique=[row.date,row.from,row.to,row.key].join('|')
    if(seen.has(unique))continue
    seen.add(unique)
    const weight=(7-ago)/7
    adjust(row.from,-Math.round((row.reason==='taste'?42:12)*weight))
    adjust(row.to,Math.round(7*weight))
  }
  for(const [id,n] of scores)scores.set(id,Math.min(14,Math.max(-60,n)))
  return scores
}
module.exports={signals,reasons}
