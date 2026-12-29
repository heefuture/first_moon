'use strict'
const {nameOf,groupOf,describe,weatherHint}=require('./food')
const courseNames={breakfast:'早餐',staple:'主食',meat:'荤菜',veg:'素菜',soup:'汤品',snack:'加餐'}
const courses=['staple','meat','veg','soup']
const positions=['breakfast'].concat(courses.map(c=>'lunch.'+c),courses.map(c=>'dinner.'+c),'snack')
const category=key=>key.split('.').pop()
const meal=key=>key.split('.')[0]
const unique=a=>Array.from(new Set(a))
const compare=(a,b)=>a<b?-1:a>b?1:0
const proteins=['鸡蛋','大豆','鸡肉','猪肉','牛肉','鱼类','虾类']
const version='pilot-3.1'
function hash(str){
  let h=1
  for(const ch of str)h=Math.imul(31,h)+ch.charCodeAt(0)|0
  h=Math.imul(h^(h>>>16),0x45d9f3b)
  return (h^(h>>>16))>>>0
}
function epoch(date){
  if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
    new Date(date).toISOString().slice(0,10)!==date)throw Error('日期无效')
  return Date.parse(date)/86400000
}
function strings(value=[]){
  if(!Array.isArray(value)||!value.every(v=>typeof v==='string'&&v.trim()))throw Error('请提供有效的食材或记录列表')
  return value
}
function prepare(catalog){
  const rows=catalog.map(m=>{
    if(!m.id||!Object.prototype.hasOwnProperty.call(courseNames,m.course)||!Number.isFinite(m.minutes)||m.minutes<=0)throw Error('菜谱字段无效')
    return Object.assign({},m,describe(m))
  })
  if(new Set(rows.map(x=>x.id)).size!==rows.length)throw Error('菜谱编号重复')
  const known=new Set()
  for(const m of rows)for(const group of m.groups)known.add(group)
  // Fixed, interleaved rotations per course. A change of weather does not redraw
  // the calendar. These buckets are scheduling hints, never consumption history.
  const rotation=new Map()
  for(const c of Object.keys(courseNames)){
    const members=rows.filter(m=>m.course===c).sort((a,b)=>hash(version+a.id)-hash(version+b.id)||compare(a.id,b.id))
    members.forEach((m,i)=>rotation.set(m.id,i))
  }
  return {rows,known,rotation}
}
function context(base,p){
  const serial=epoch(p.date)
  if(!Number.isInteger(p.day)||p.day<0)throw Error('月子天数无效')
  const excluded=unique(strings(p.exclude).map(groupOf))
  if(excluded.some(t=>!base.known.has(t)))throw Error('存在未识别的忌口，请先核对食材字典')
  const recent=new Set()
  for(const entry of p.history||[]){
    const ago=serial-epoch(entry.date)
    if(entry.confirmed===true&&ago>=1&&ago<=3)strings(entry.ids).forEach(id=>recent.add(id))
  }
  return {serial,day:p.day,date:p.date,hint:weatherHint(p.weather),excluded,quick:p.quick===true,soyMain:p.soyMain===true,
    prefer:unique(strings(p.prefer).map(groupOf)).filter(t=>excluded.indexOf(t)===-1),
    pantry:new Set(strings(p.pantry).map(nameOf)),recent,withdrawn:new Set(strings(p.withdrawn))}
}
function filterReason(m,ctx){
  if(ctx.withdrawn.has(m.id))return '已撤回'
  const blocked=m.groups.filter(t=>ctx.excluded.indexOf(t)!==-1)
  if(blocked.length)return '排除'+blocked.join('、')
  if(m.course==='meat'&&m.group==='legume'&&!ctx.soyMain)return '未启用豆制品替代主菜'
  if(ctx.quick){
    if(m.minutes>20)return '单道估时超过 20 分钟'
    const missing=m.needs.filter(t=>!ctx.pantry.has(t))
    if(missing.length)return '未备好'+missing.join('、')
  }
  return ''
}
function assess(m,key,ctx,rotation,policy){
  const i=rotation.get(m.id)
  const terms=[]
  const add=(reason,points)=>terms.push({reason,points})
  // Each date de-prioritizes one third of each deck. Within the other two
  // thirds, vary the ordering by date and slot so entire sets do not cycle together.
  if(policy&&policy.rotate)policy.rotate(m,ctx.serial,add)
  else if((i+ctx.serial)%3===0)add('轮换降权',-64)
  const turn=hash([version,ctx.date,key,m.id].join('/'))
  add('日期轮换',turn%30)
  if(ctx.recent.has(m.id))add('近三天已确认过',-120)
  const method=ctx.priorMethods[key]
  if(method)add('前三天已选过多次'+method,m.method===method?-120:1)
  const pref=m.main.filter(v=>ctx.prefer.indexOf(v)!==-1)
  if(pref.length)add('偏好'+pref.join('、'),21)
  const stock=m.materials.filter(v=>ctx.pantry.has(v))
  if(stock.length)add('已有'+stock.join('、'),Math.round(24*stock.length/m.materials.length))
  if(ctx.day>=1&&ctx.day<=7&&m.soft)add('首周偏软烂',13)
  if(ctx.hint&&m.climate===ctx.hint)add(ctx.hint==='fresh'?'天热偏清爽':'天冷偏温热',6)
  const tie=(turn>>>8)%1000/1000
  return {key,m,terms,pref,score:terms.reduce((s,t)=>s+t.points,tie),stock,missing:m.materials.filter(x=>!ctx.pantry.has(x))}
}
function together(a,b){
  const overlap=a.m.main.filter(t=>b.m.main.indexOf(t)!==-1)
  const same=meal(a.key)===meal(b.key)
  let cost=0
  if(a.pref.some(v=>b.pref.indexOf(v)!==-1))cost+=24
  if(same)cost+=overlap.length*42
  else if(overlap.length){
    const sameProtein=overlap.some(t=>proteins.indexOf(t)!==-1)
    cost+=(sameProtein?(a.m.course==='meat'&&b.m.course==='meat'?48:21):6)+24*(overlap.length-1)
  }
  if(same&&a.m.method===b.m.method)cost+=4
  return cost
}
const marginal=(x,chosen)=>x.score-chosen.reduce((s,y)=>s+together(x,y),0)
function summary(x,others,locked){
  const {m,key,terms,stock,missing}=x
  const penalty=others.reduce((s,y)=>s+together(x,y),0)
  const reasons=locked?['保留手选']:terms.filter(t=>t.points>0&&t.reason!=='日期轮换').map(t=>t.reason).reverse()
  const rest=others.filter(y=>meal(y.key)===meal(key))
  const shared=m.main.filter(t=>rest.some(y=>y.m.main.indexOf(t)!==-1))
  if(!locked&&rest.length){
    const other=others.find(y=>y.m.course===m.course&&meal(y.key)!==meal(key))
    if(m.course==='meat'&&other&&!other.m.main.some(v=>proteins.indexOf(v)!==-1&&m.main.indexOf(v)!==-1))reasons.push('午晚荤菜主料不同')
    else if(m.course==='soup'&&rest.some(y=>y.m.course==='meat')&&!shared.length)reasons.push('与本餐荤菜错开用料')
    else if(!shared.length)reasons.push(m.main.slice(0,1).join('')+'在本餐只用一次')
  }
  if(!reasons.length)reasons.push('按日期与整餐搭配轮换')
  if(!locked&&terms.some(t=>t.reason==='近三天已确认过'))reasons.push('近三天已确认过')
  return {key,id:m.id,title:m.title,art:m.art,course:m.course,method:m.method,minutes:m.minutes,
    soft:m.soft,climate:m.climate,main:m.main,groups:m.groups,needs:m.needs,stock,missing,
    reasons,locked,shared,terms:locked?[]:terms.concat(penalty?[{reason:'同日食材或同餐做法重合',points:-penalty}]:[])}
}
function createSimulator(catalog,policyFactory=null){
  const base=prepare(catalog)
  return function simulate(params,held={}){
    const ctx=context(base,params)
    ctx.priorMethods=params.priorMethods||{}
    // Family policies use the whole tentative menu, including previously
    // reserved meals. The pilot keeps its original scoring without a policy.
    const policy=policyFactory?policyFactory(params):null
    const value=items=>policy?policy.value(items):0
    const variant=(candidate,rest)=>marginal(candidate,rest)+(policy?value(rest.concat(candidate)):0)
    const keys=positions.filter(k=>k!=='snack'||params.snack!==false)
    const locks=Object.assign({},held,params.locks)
    // Breakfast and snack can have additional explicit selections. Invalid
    // extras are dropped, never filled with an unsolicited second serving.
    const extras=policy&&policy.extraKeys||[]
    for(const key of extras)keys.push(key)
    const warnings=[],pools={},rejections={}
    const eligible=base.rows.filter(m=>!filterReason(m,ctx))
    // Rebalance the rotation when filters remove part of a deck. Otherwise
    // all remaining fast staples can land in the same low-priority bucket.
    const rotation=eligible.length===base.rows.length?base.rotation:prepare(eligible).rotation
    for(const key of keys){
      pools[key]=[]
      rejections[key]=[]
      for(const m of base.rows.filter(m=>m.course===category(key))){
        const reason=filterReason(m,ctx)
        if(reason)rejections[key].push({id:m.id,title:m.title,reason})
        else pools[key].push(assess(m,key,ctx,rotation,policy))
      }
      pools[key].sort((a,b)=>b.score-a.score||compare(a.m.id,b.m.id))
    }
    const fixed=[],reserved=new Set()
    for(const key of keys){
      if(!Object.prototype.hasOwnProperty.call(locks,key))continue
      const hit=pools[key].find(x=>x.m.id===locks[key])
      if(!hit||reserved.has(hit.m.id)){
        const removed=rejections[key].find(x=>x.id===locks[key])
        warnings.push({key,reason:removed?removed.title+' · '+removed.reason:'手选不适用或同日重复'})
      }else {fixed.push(hit);reserved.add(hit.m.id)}
    }
    const todo=keys.filter(k=>!extras.includes(k)&&!fixed.some(x=>x.key===k))
    // For this pilot each course has identical lunch and dinner pools. Different
    // courses are disjoint. Reserving locks first guarantees maximum slot coverage.
    todo.sort((a,b)=>pools[a].length-pools[b].length)
    let beam=[{total:0,items:fixed,bonus:value(fixed)}]
    for(const key of todo){
      const next=[]
      for(const state of beam){
        let expanded=false
        for(const candidate of pools[key]){
          if(state.items.some(x=>x.m.id===candidate.m.id))continue
          expanded=true
          const items=state.items.concat(candidate)
          next.push({items,total:state.total+marginal(candidate,state.items),bonus:value(items)})
        }
        if(!expanded)next.push(state)
      }
      next.sort((a,b)=>b.total+b.bonus-a.total-a.bonus)
      beam=next.slice(0,24)
    }
    const best=beam[0].items,choices={},gaps=[],picked={}
    // A candidate pruned early can become better once the other slots are known.
    // Re-evaluate single swaps without touching a fixed or temporarily held dish.
    for(let pass=0;pass<8;pass++){
      let improved=false
      for(let index=fixed.length;index<best.length;index++){
        const here=best[index],others=best.filter(x=>x!==here)
        let high=variant(here,others)
        for(const m of pools[here.key]){
          if(others.some(o=>o.m.id===m.m.id))continue
          const gain=variant(m,others)
          if(gain>high){best[index]=m;high=gain;improved=true}
        }
      }
      if(!improved)break
    }
    if(policy&&policy.repair){
      const score=items=>items.reduce((sum,item,i)=>sum+marginal(item,items.slice(0,i)),0)
      policy.repair(best,pools,fixed.length,score)
    }
    for(const key of keys){
      const x=best.find(y=>y.key===key)
      if(!x){
        const why=unique(rejections[key].map(r=>r.reason))
        const reason=pools[key].length?'仅剩同日已选菜，保留空位':(why.length?why.join('、'):'缺少该分类菜谱')
        gaps.push({key,reason});choices[key]=[];continue
      }
      const others=best.filter(y=>x!==y)
      picked[key]=summary(x,others,fixed.indexOf(x)!==-1&&!!params.locks&&params.locks[key]===x.m.id)
      choices[key]=extras.includes(key)?[]:pools[key].filter(y=>!best.some(v=>v.m.id===y.m.id))
        .map(y=>({y,score:variant(y,others)}))
        .sort((a,b)=>b.score-a.score||compare(a.y.m.id,b.y.m.id))
        .map(({y})=>summary(y,others,false))
    }
    const result={version,mode:'draft-preview',publishable:false,picked,choices,gaps,warnings,rejections,
      need:ctx.pantry.size?unique(Object.keys(picked).reduce((list,k)=>list.concat(picked[k].missing),[])):[]}
    return policy?policy.finish(result):result
  }
}
function replace(simulate,params,before,key,id){
  if(!before.choices[key]||!before.choices[key].some(m=>m.id===id))throw Error('该菜不在本次可换清单')
  const locks={}
  for(const k of Object.keys(before.picked))locks[k]=k===key?id:before.picked[k].id
  const updated=Object.assign({},params,{locks:Object.assign({},params.locks,{[key]:id})})
  const next=simulate(updated,locks)
  if(Object.keys(locks).some(k=>!next.picked[k]||next.picked[k].id!==locks[k]))throw Error('下发版本或筛选条件有变化，请重新选择')
  return {next,params:updated}
}
module.exports={createSimulator,replace,courseNames,courses,positions,category,version}
