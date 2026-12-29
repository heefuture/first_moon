'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {duration,estimate}=require('../planner/timing')
const {pilot}=require('../planner/catalog')
const meal=(...names)=>names.map(name=>pilot.find(m=>m.title===name))
const dinner=meal('南瓜焖饭','香菇鸡片','清炒西葫芦','香菇鸡丝汤')
const ready=['熟米饭','熟鸡肉','熟鸡胸肉']

test('预备食材足够时，一人单菜复现原估时，拌菜不用灶',()=>{
  for(const dish of pilot){
    const {minutes,timeline}=estimate([dish],{ready})
    assert.equal(minutes,dish.minutes)
    if(dish.method==='即拌')assert.deepEqual(timeline.map(t=>t.lane),['备料'])
  }
  assert.equal(duration(dinner,{ready,burners:1}),dinner.reduce((t,m)=>t+m.minutes,0))
})

test('预制按品种合并，生米与生肉不能抵扣熟制时间',()=>{
  const base=duration(dinner,{ready})
  const r=estimate(dinner,{ready:['大米','鸡肉','熟鸡胸肉']})
  assert.equal(r.minutes-base,30+25)
  assert.equal(r.timeline.filter(t=>t.id==='pre-chicken'&&t.lane==='灶 1').length,1)
  assert.equal(duration(dinner,{ready:['熟鸡肉']})-base,30)
  const chicken=meal('南瓜鸡丝粥')
  assert.equal(duration(chicken,{ready:['熟米饭','熟鸡肉']})-chicken[0].minutes,25)
  assert.equal(duration(chicken,{ready}),chicken[0].minutes)
})

test('同灶不重叠，预制先完成，备料串行，双灶可并行',()=>{
  const r=estimate(dinner,{people:3,burners:2})
  const end=new Map()
  for(const step of r.timeline){
    assert(step.end>step.start)
    assert((end.get(step.lane)||0)<=step.start)
    end.set(step.lane,step.end)
  }
  const phaseEnd=Math.max(...r.timeline.filter(s=>s.id.startsWith('pre-')).map(s=>s.end))
  const next=r.timeline.filter(s=>!s.id.startsWith('pre-'))
  assert(next.every(t=>t.start>=phaseEnd))
  const prepped=Math.max(...next.filter(t=>t.lane==='备料').map(t=>t.end))
  assert(next.filter(t=>t.lane!=='备料').every(t=>t.start>=prepped))
  assert.equal(Math.max(...end.values()),r.minutes)
  assert(end.has('灶 2'))
  assert(r.minutes<duration(dinner,{people:3,burners:1}))
  const fried=meal('香菇鸡片','清炒菠菜')
  assert.equal(duration(fried,{burners:2,ready}),duration(fried,{burners:1,ready}))
})

test('排序与展示估时一致，人数增加和分锅开销不抹掉，双灶不更慢',()=>{
  const before=structuredClone(dinner)
  for(const prep of [[],ready,['熟米饭']]){
    let last=0
    for(let people=1;people<=8;people++){
      const options={people,burners:2,ready:prep}
      const min=duration(dinner,options)
      assert.equal(min,estimate(dinner,options).minutes)
      assert(min>=last)
      if(people===5)assert(min-last>10)
      assert(min<=duration(dinner,{...options,burners:1}))
      last=min
    }
  }
  assert.deepEqual(before,dinner)
})

test('空餐为零；非法份数、灶眼、资料缺失不被当作零耗时',()=>{
  assert.deepEqual(estimate([]),{minutes:0,timeline:[],assumptions:[]})
  for(const p of [{people:0},{people:9},{people:1.5},{people:'2'},{burners:3},{burners:0},{ready:'熟米饭'}]){
    assert.throws(()=>duration(dinner,p))
  }
  assert.throws(()=>estimate([...dinner,...dinner]))
  for(const row of [null,{minutes:0},{minutes:NaN},{method:''},{ingredients:[null]},{ingredients:[]}]){
    assert.throws(()=>duration([row&&{...dinner[0],...row}]))
  }
})
