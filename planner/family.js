'use strict'
const {createSimulator,replace,positions}=require('./engine')
const {indexFoods,inventoryTable,basic,readyFoods}=require('./stock')
const {estimate,duration}=require('./timing')
const {signals,reasons}=require('./feedback')
const slots=['breakfast','lunch','dinner','snack']
const part=key=>key.split('.')[0]
const primary=s=>s==='lunch'||s==='dinner'
function prepareHousehold(catalog,balance=null){
  const index=indexFoods(catalog)
  const byId=new Map(catalog.map(m=>[m.id,m]))
  function familyPolicy(params){
    const {people=2,burners=2,limit=55,inventory=[],feedback=[]}=params
    if(!Number.isInteger(people)||people<1||people>8)throw Error('人数限 1 至 8 人')
    if(![1,2].includes(burners))throw Error('请选择 1 或 2 个灶眼')
    if(!Number.isInteger(limit)||limit<0||limit>240)throw Error('时间目标应在 0 到 240 分钟之间')
    const stock=inventoryTable(index.names,inventory)
    const prefs=signals(feedback,params.date,catalog)
    const scaled=new Map()
    for(const [id,rows] of index.lines){
      const count=rows.filter(r=>!basic.has(r.name)).length
      scaled.set(id,rows.map(r=>({...r,qty:r.qty*people,weight:basic.has(r.name)?0:36/count})))
    }
    // During the search the same small combination can occur in many branches.
    // Cache durations only within one invocation, keyed by dishes and pre-cook status.
    const durationCache=new Map()
    function ledger(entries,full,objective=false){
      const planned=Object.create(null)
      for(const item of entries)planned[item.key]=item.m
      const remaining=new Map(stock)
      const bills=new Map(),plates={},kitchen={}
      let coverage=0,opinion=0,penalty=0,late=0
      for(const slot of slots){
        const dishes=[],short=new Set(),requested=new Set()
        const keys=primary(slot)?positions.filter(k=>k.startsWith(slot+'.')):[slot]
        for(const key of keys){
          const m=planned[key]
          if(!m)continue
          dishes.push(m)
          const bias=prefs.get(m.id)||0
          opinion+=bias
          let points=0
          const details=[]
          for(const row of scaled.get(m.id)){
            const {name,qty,unit}=row
            const used=Math.min(qty,remaining.get(name)||0)
            const missing=qty-used
            remaining.set(name,(remaining.get(name)||0)-used)
            points+=row.weight*used/qty
            if(readyFoods.has(name)){
              requested.add(name)
              if(missing)short.add(name)
            }
            if(!full)continue
            const allocation={name,unit,qty,used,missing}
            details.push(allocation)
            if(!bills.has(name))bills.set(name,{name,unit,available:stock.get(name)||0,qty:0,used:0,missing:0,basic:basic.has(name),bySlot:{}})
            const line=bills.get(name)
            line.qty+=qty;line.used+=used;line.missing+=missing
            line.bySlot[slot]=(line.bySlot[slot]||0)+qty
          }
          coverage+=points
          if(full)plates[key]={details,points:Math.round(points),bias}
        }
        if(!dishes.length)continue
        const ready=[...requested].filter(name=>!short.has(name))
        const options={people,burners,ready}
        let minutes
        if(full){
          const row=estimate(dishes,options)
          minutes=row.minutes
          kitchen[slot]={...row,over:primary(slot)&&limit?Math.max(0,minutes-limit):0,
            complete:dishes.length===(primary(slot)?4:1)}
        }else if(!primary(slot)||!limit)continue
        else{
          const cacheKey=dishes.map(m=>m.id).join('/')+'#'+ready.join('/')
          if(!durationCache.has(cacheKey))durationCache.set(cacheKey,duration(dishes,options))
          minutes=durationCache.get(cacheKey)
        }
        if(primary(slot)&&limit&&minutes>limit){
          penalty+=(minutes-limit)*6+(dishes.length===4?80:0)
          if(dishes.length===4)late|=slot==='lunch'?1:2
        }
      }
      const value=coverage+opinion-penalty+(balance?balance.score(entries):0)
      if(objective)return {value,late}
      if(!full)return value
      return {value,kitchen,plates,bill:[...bills.values()].map(b=>({...b,left:b.available-b.used})),penalty}
    }
    return {
      rotate:balance?.rotate,
      value:entries=>ledger(entries,false),
      // A long dish may need a different companion to fit the second burner.
      // Search pairs only on late meals. Never trade a newly late dinner for lunch.
      repair(best,pools,fixed,baseScore){
        if(!limit)return
        for(const [slot,flag] of [['lunch',1],['dinner',2]]){
          const mask=ledger(best,false,true).late
          if(!(mask&flag))continue
          // No parallel work is possible on one burner. Ignore pre-cooking
          // and reservations here to get a safe lower bound before enumerating.
          if(burners===1){
            const optimistic={people,burners,ready:[...readyFoods]}
            const minimum=best.reduce((sum,x,i)=>{
              if(part(x.key)!==slot)return sum
              const options=i<fixed?[x]:pools[x.key]
              return sum+Math.min(...options.map(y=>duration([y.m],optimistic)))
            },0)
            if(minimum>limit)continue
          }
          const vars=[]
          for(let i=fixed;i<best.length;i++){
            if(part(best[i].key)!==slot)continue
            const pool=pools[best[i].key].filter(x=>!best.some(other=>other.m.id===x.m.id))
            vars.push({i,pool})
          }
          let high=-Infinity,winning
          const check=items=>{
            const alt=ledger(items,false,true)
            if((alt.late&flag)||(alt.late&~mask))return
            const score=baseScore(items)+alt.value
            if(score>high){high=score;winning=items}
          }
          for(let a=0;a<vars.length;a++){
            for(const first of vars[a].pool){
              const single=best.slice();single[vars[a].i]=first
              check(single)
              for(const second of vars.slice(a+1)){
                for(const other of second.pool){
                  const pair=single.slice();pair[second.i]=other;check(pair)
                }
              }
            }
          }
          // If two edits are insufficient, try all remaining combinations in
          // this one meal. Screen with an optimistic supply of prepared foods;
          // every survivor still has to pass the chronological daily ledger.
          if(!winning&&vars.length>=3){
            const items=best.slice()
            const options={people,burners,ready:[...readyFoods].filter(name=>stock.get(name)>0)}
            const indices=items.map((x,i)=>part(x.key)===slot?i:-1).filter(i=>i>=0)
            function visit(n,changes){
              if(n===vars.length){
                if(changes<3)return
                if(duration(indices.map(i=>items[i].m),options)<=limit)check(items.slice())
                return
              }
              const {i,pool}=vars[n]
              items[i]=best[i];visit(n+1,changes)
              for(const choice of pool){
                items[i]=choice
                visit(n+1,changes+1)
              }
              items[i]=best[i]
            }
            visit(0,0)
          }
          if(winning)best.splice(0,best.length,...winning)
        }
      },
      finish(result){
        const entries=Object.entries(result.picked).map(([key,x])=>({key,m:byId.get(x.id)}))
        const info=ledger(entries,true)
        function annotate(m,calc){
          const plate=calc.plates[m.key],meal=calc.kitchen[part(m.key)]
          m.details=plate.details
          m.stock=m.details.filter(l=>!basic.has(l.name)&&l.used>0).map(l=>l.name)
          m.missing=m.details.filter(l=>!basic.has(l.name)&&l.missing>0).map(l=>l.name)
          m.stockPoints=plate.points;m.feedbackPoints=plate.bias
          m.mealMinutes=meal.minutes;m.over=meal.over
          m.mainMinutes={lunch:calc.kitchen.lunch?.minutes||0,dinner:calc.kitchen.dinner?.minutes||0}
          if(plate.bias)m.reasons.unshift(plate.bias>0?'近期主动选过':'近期曾换掉')
          if(plate.points>0)m.reasons.unshift(m.missing.length?'利用部分库存':'主要食材足量')
          m.steps=byId.get(m.id).steps
        }
        for(const [key,m] of Object.entries(result.picked)){
          annotate(m,info)
          for(const alt of result.choices[key]){
            annotate(alt,ledger(entries.map(item=>item.key===key?{key,m:byId.get(alt.id)}:item),true))
          }
        }
        if(balance){
          result.structure=balance.report(entries)
          for(const m of Object.values(result.picked).concat(...Object.values(result.choices))){
            m.groupsUsed=balance.profile(m.id).labels
            m.soyMain=byId.get(m.id).course==='meat'&&byId.get(m.id).group==='legume'
          }
        }
        return {...result,version:balance?'family-3.2':'family-3.1',people,burners,limit,kitchen:info.kitchen,bill:info.bill,
          need:info.bill.filter(b=>!b.basic&&b.missing>0).map(b=>b.name)}
      }
    }
  }
  const plan=createSimulator(catalog,familyPolicy)
  // Family planning has a separate whole-meal target. Never count a name-only
  // pantry as evidence that the quantity suffices, even if a legacy field leaks in.
  function simulate(params,held){
    if(params.quick)throw Error('家庭试算请使用整餐用时目标')
    return plan({...params,pantry:[]},held)
  }
  function swap(params,before,key,id,reason='variety'){
    if(!Object.hasOwn(reasons,reason))throw Error('无效的换菜原因')
    if(!before.picked[key])throw Error('当前餐位空缺')
    const event={date:params.date,key,from:before.picked[key].id,to:id,reason,confirmed:true}
    const feedback=[...(params.feedback||[]),event].slice(-100)
    const result=replace(simulate,{...params,feedback},before,key,id)
    return {...result,event}
  }
  return {simulate,swap,foods:[...index.names].map(([name,unit])=>({name,unit,basic:basic.has(name)}))}
}
module.exports={prepareHousehold,slots}
