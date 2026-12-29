'use strict'
const {nameOf}=require('./food')
const units={克:['克',1],g:['克',1],千克:['克',1000],kg:['克',1000],毫升:['毫升',1],ml:['毫升',1],升:['毫升',1000],l:['毫升',1000],个:['个',1]}
const basic=new Set(['水','汤底用水','盐','菜籽油'])
const readyFoods=new Set(['熟米饭','熟鸡肉','熟鸡胸肉'])
function amount(name,qty,unit){
  const u=String(unit).toLowerCase()
  if(typeof name!=='string'||!name.trim()||!Object.prototype.hasOwnProperty.call(units,u)||!Number.isFinite(qty)||qty<0)throw Error('库存须有食材名、非负数量与有效单位')
  const [measure,scale]=units[u]
  const normalized=qty*scale
  if(!Number.isSafeInteger(Math.round(normalized))||normalized>10000000||Math.abs(normalized-Math.round(normalized))>1e-7)throw Error('请按整克、整毫升或整个登记库存')
  const food=nameOf(name)
  if(!food)throw Error('食材名无效')
  return {name:food,qty:Math.round(normalized),unit:measure}
}
function ingredient(raw){
  const m=/^(.+?)\s+(\d+(?:\.\d+)?)\s*(克|个|毫升)$/.exec(raw)
  if(!m||!(+m[2]>0))throw Error('无法核对原始用量 '+raw)
  return amount(m[1],+m[2],m[3])
}
function indexFoods(catalog){
  const names=new Map(),lines=new Map()
  for(const m of catalog){
    const recipe=m.ingredients.map(ingredient)
    for(const r of recipe){
      if(names.has(r.name)&&names.get(r.name)!==r.unit)throw Error('同一食材有多种计量口径 '+r.name)
      names.set(r.name,r.unit)
    }
    lines.set(m.id,recipe)
  }
  return {names,lines}
}
function inventoryTable(names,rows){
  if(!Array.isArray(rows))throw Error('库存列表无效')
  const onHand=new Map()
  for(const item of rows){
    if(!item)throw Error('库存记录缺失')
    const row=amount(item.name,item.qty,item.unit)
    if(names.get(row.name)!==row.unit)throw Error(row.name+' 未登记或计量单位不符')
    const total=(onHand.get(row.name)||0)+row.qty
    if(total>10000000)throw Error('库存数量过大')
    onHand.set(row.name,total)
  }
  return onHand
}
module.exports={ingredient,indexFoods,inventoryTable,basic,readyFoods}
