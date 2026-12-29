const {asIds}=require('./selection')
const {catalog} = require('./generate')
const {isSet,categories,arrange}=require('./sets')
const {rank} = require('./rank')
const {allowed,cover}=require('./publication')
const slots = [
  ['breakfast','早餐','sunrise'],['lunch','午餐','sun'],['dinner','晚餐','moon'],['snack','加餐 · 可选','today']
]
const dayMs=86400000
function dateAt(now=Date.now(),offset=0) {
  return new Date(now+28800000+offset*dayMs).toISOString().slice(0,10)
}
function dayOf(start,date){
  if(!start)return 0
  for(const value of [date,start]){
    if(!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value))||
        new Date(value).toISOString().slice(0,10)!==value)throw Error('请选择有效日期')
  }
  const n=(Date.parse(date)-Date.parse(start))/dayMs+1
  if(n<1)throw Error('开始日期不能晚于今天')
  return n
}
function stage(day){
  if(!day)return '自由搭配 · 可设置月子开始日'
  if(day>42)return '日常模式 · 继续搭配家常菜'
  return day<=7?'第 1 周 · 软烂做法优先':'第 '+Math.ceil(day/7)+' 周 · 轮换食材和做法'
}
function ordered(slot,params,used=[]){
  const {day,date,weather,exclude,prefer,recent,quick}=params
  const pool=catalog.filter(m=>m.slots.includes(slot) && !!m.course===isSet(slot) && allowed(m.id))
  const scored=rank(pool,{slot,day,date,weather,exclude,prefer,recent,quick,used})
  // 跨餐次避开同一道菜。不同餐次可以共用的食材和做法，按真实选餐记录分别统计。
  const ids=params.bySlot ? params.bySlot[slot]||[] : recent||[]
  const history=ids.map(id=>pool.find(m=>m.id===id)).filter(Boolean)
  const frequent=history.find(h=>history.filter(m=>m.method===h.method && m.course===h.course).length>=2)
  for(const meal of scored){
    // 防止某种天气把三餐全部挤成同一做法。没有其他选项时仍可使用。
    if (used.filter(other=>other.method===meal.method && other.course===meal.course).length>=2) meal.score-=65
    if (meal.veg && history.some(other=>other.veg===meal.veg)) meal.score-=8
    if (history.some(other=>other.protein && other.protein===meal.protein)) meal.score-=6
    if(frequent && frequent.course===meal.course && meal.course!=='soup'){
      if(frequent.method===meal.method)meal.score-=50
      else meal.reasons.push('换个做法，前三天这餐已选过至少两次'+frequent.method)
    }
    // 首周仅影响排序，永远不能撤销食材排除。各项权重是产品参数。
    if(day>=1 && day<=7 && meal.soft){
      meal.score+=18
      meal.reasons.unshift('首周优先软烂做法')
    }
    if(quick)meal.reasons.push('不超过 20 分钟')
    if(used.length && meal.protein && !used.some(m=>m.protein===meal.protein))meal.reasons.push('与其他餐错开主料')
    meal.why=meal.reasons.join(' · ')
    meal.cover=cover(meal.id)
  }
  return scored.sort((a,b)=>b.score-a.score || a.id.localeCompare(b.id))
}
function dishes(row){
  return row.meals || (row.meal?[row.meal]:[])
}
function rowWith(row,meals,locked){
  return Object.assign({},row,{meal:meals[0]||null,meals,locked})
}
// 先保留有效的用户选择，再按类补齐。重复主料只影响排序，不会解除忌口。
function completeSet(pool,kept){
  const chosen=kept.slice()
  for(const {key} of categories){
    if(chosen.some(m=>m.course===key))continue
    const best=byVariety(pool.filter(m=>m.course===key),chosen)[0]
    if(best)chosen.push(best)
  }
  return arrange(chosen)
}
function byVariety(pool,other){
  const tags=new Set(other.reduce((list,m)=>list.concat(m.tags),[]))
  const score=m=>m.score-m.tags.filter(t=>t!=='菜籽油'&&tags.has(t)).length*44
  return pool.slice().sort((a,b)=>score(b)-score(a))
}
function plan(params){
  const rows=slots.map(([slot,label,icon])=>({slot,label:label.split(' ')[0],icon:'/assets/icons/'+icon+'.png'}))
  const locks=params.locks||{},used=[]
  // 按同一上下文保留自动菜单。确认一餐后切到明天再回来，不应重排另一餐。
  const defaults=Object.keys(locks).length?plan({...params,locks:{}}):[]
  // 先为各餐保留仍符合条件的已选菜，再补齐没有选择的餐次。
  for(const row of rows){
    const ids=asIds(locks[row.slot])
    if(!ids.length)continue
    const pool=ordered(row.slot,params,used)
    const valid=ids.map(id=>pool.find(m=>m.id===id)).filter(Boolean)
    const kept=isSet(row.slot)?arrange(valid,ids):valid
    if(kept.length){Object.assign(row,rowWith(row,kept,true));used.push(...kept)}
  }
  return rows.map(row=>{
    const baseline=defaults.find(r=>r.slot===row.slot)
    const ids=baseline?baseline.meals.map(m=>m.id):[]
    if(isSet(row.slot)){
      const kept=dishes(row)
      const pool=ordered(row.slot,params,used)
      const meals=!row.locked&&baseline?arrange(pool,ids):completeSet(pool,kept)
      used.push(...meals.filter(m=>!kept.includes(m)))
      return rowWith(row,meals,!!row.locked)
    }
    if(row.locked)return row
    const pool=ordered(row.slot,params,used)
    const first=pool.find(m=>ids.includes(m.id))||pool[0]
    if(first)used.push(first)
    return rowWith(row,first?[first]:[],false)
  })
}
function available(slot,params,rows){
  const used=rows.filter(row=>row.slot!==slot).reduce((list,row)=>list.concat(dishes(row)),[])
  return ordered(slot,params,used)
}
function alternatives(slot,params,rows){
  const current=rows.find(row=>row.slot===slot)
  if(!current)return []
  const ids=dishes(current).map(m=>m.id)
  const choices=available(slot,params,rows).filter(m=>!ids.includes(m.id))
  // 首屏同时考虑已选的菜，优先给出主料或做法有区别的高分选项。
  const selected=dishes(current).slice(),first=[]
  while(selected.length<4 && choices.length){
    const value=m=>m.score
      -(selected.some(s=>s.protein&&s.protein===m.protein)?24:0)
      -(selected.some(s=>s.veg===m.veg)?18:0)
      -(selected.some(s=>s.method===m.method)?16:0)
    let best=0
    for(let i=1;i<choices.length;i++)if(value(choices[i])>value(choices[best]))best=i
    const next=choices.splice(best,1)[0]
    selected.push(next)
    first.push(next)
  }
  return first.concat(choices)
}
function swap(rows,slot,meal){
  const group=Array.isArray(meal)?meal:[meal]
  return rows.map(row=>row.slot!==slot?row:rowWith(row,group,true))
}
module.exports={dateAt,dayOf,stage,plan,alternatives,swap,slots,available,byVariety}
