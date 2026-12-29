'use strict'
// Presence and variety only. No conversion of recipes into nutrient intakes.
const {groupOf,nameOf}=require('./food')
const {duration}=require('./timing')
const {basic,ingredient}=require('./stock')
const classes=[
  ['谷薯杂豆','大米 小麦 燕麦片 小米 玉米 荞麦面 红扁豆 土豆 红薯 山药 紫薯 芋头'],
  ['蔬菜菌菇','番茄 小白菜 鲜香菇 胡萝卜 南瓜 菠菜 西葫芦 西兰花 甜椒 冬瓜 油麦菜 菜心 鲜豌豆 生菜 娃娃菜 空心菜 包菜 白萝卜 莲藕 口蘑 平菇 杏鲍菇 丝瓜 黄瓜'],
  ['水果','苹果 梨 香蕉'],
  ['鱼禽肉蛋','鸡肉 猪肉 牛肉 鱼类 虾类 鸡蛋'],
  ['大豆及制品','大豆'],
  ['奶类','奶类']
]
const whole=new Set(['燕麦片','小米','全麦粉','红扁豆'])
const greens=new Set(['菠菜','菜心','空心菜','油麦菜','西兰花','小白菜'])
const type=new Map()
classes.forEach(([,words],i)=>words.split(' ').forEach(name=>type.set(name,1<<i)))
const labels=mask=>classes.filter((v,i)=>mask&(1<<i)).map(([name])=>name)
// Products from the same source count once. Fresh and cooked chicken,
// for example, share one identity here but remain separate in stock.
function profileFor(m){
  const raw=m.ingredients.map(nameOf).filter(n=>!basic.has(n)&&n!=='蒜')
  const foods=Array.from(new Set(raw.map(groupOf)))
  let mask=0
  for(const n of foods){
    if(!type.has(n))throw Error('食材分类待核对 '+n)
    mask|=type.get(n)
  }
  const portions={vegetablesG:0,fruitG:0,soyG:0,milkMl:0,yogurtG:0}
  for(const s of m.ingredients){
    const {name,qty,unit}=ingredient(s)
    const kind=type.get(groupOf(name))
    const field=({2:'vegetablesG',4:'fruitG',16:'soyG'})[kind]||(name==='牛奶'?'milkMl':name==='原味酸奶'?'yogurtG':null)
    if(!field)continue
    if(unit!==(field==='milkMl'?'毫升':'克'))throw Error('请核对配方单位 '+name)
    portions[field]+=qty
  }
  const proteins=foods.filter(n=>type.get(n)===8||n==='大豆')
  const staple=foods.find(n=>type.get(n)===1)||foods[0]
  const liquid=m.course==='staple'&&/粥|糊|牛奶麦片|小白菜细面|番茄米粉/.test(m.title)
  return {foods,mask,labels:labels(mask),proteins,portions,staple,liquid,
    whole:raw.some(n=>whole.has(n))||m.steps.some(s=>s.includes('全粒玉米面')),greens:foods.some(n=>greens.has(n))}
}
function structure(catalog){
  const profiles=new Map(),decks=new Map()
  for(const m of catalog){
    const p=profileFor(m)
    profiles.set(m.id,p)
    if(!decks.has(m.course))decks.set(m.course,[])
    decks.get(m.course).push({id:m.id,minutes:duration([m],{people:4,burners:1})})
  }
  // Interleave by kitchen time to keep fast dishes available on each date.
  for(const rows of decks.values()){
    rows.sort((a,b)=>a.minutes-b.minutes|| (a.id<b.id?-1:1))
    rows.forEach((r,i)=>{profiles.get(r.id).offset=i%2})
  }
  function rotate(m,serial,add){
    if((profiles.get(m.id).offset+serial)%2)add('与相邻日错开',-100)
    else {
      // Offset the last draw from this deck. This is deterministic spacing,
      // not a claim that any previously suggested dish was actually eaten.
      function draw(day){
        let h=Math.imul(day,2654435761)
        for(const c of m.id)h=Math.imul(h^c.charCodeAt(0),16777619)
        h=Math.imul(h^(h>>>16),2246822507)
        return (h>>>0)%44
      }
      add('本日轮换',20+draw(serial)-draw(serial-2))
    }
  }
  function evaluate(entries,details){
    const kinds=new Set(),sources=new Set()
    let fruit=0,vegetables=0,liquids=0,breakfast='',sharedGrain=false
    let mask=0,hasWhole=false,hasGreens=false,staple='',same=0,protein='',repeat=0,overlap=0,mains=0,staples=0
    for(const {m} of entries){
      const p=profiles.get(m.id)
      fruit+=p.portions.fruitG
      vegetables+=p.portions.vegetablesG
      if(p.liquid)liquids++
      if(m.course==='breakfast')breakfast=p.staple
      for(const n of p.foods){
        if(kinds.has(n))overlap++
        kinds.add(n)
      }
      for(const n of p.proteins)sources.add(n)
      mask|=p.mask
      hasWhole=hasWhole||p.whole
      hasGreens=hasGreens||p.greens
      if(m.course==='staple'){
        staples++
        if(p.staple===staple)same=1
        staple=p.staple
      }
      if(m.course==='meat'){
        mains++
        if(p.proteins[0]===protein)repeat=1
        protein=p.proteins[0]
      }
    }
    if(breakfast)sharedGrain=entries.some(({m})=>m.course==='staple'&&profiles.get(m.id).staple===breakfast)
    // Saturating household sorting bonuses, not individual dietary targets.
    const amount=Math.min(180,fruit)/4+Math.min(300,vegetables)/25
    const value=amount+3*Math.min(15,kinds.size)+7*Math.min(3,sources.size)
      +((mask&1)?12:0)+((mask&2)?12:0)+((mask&4)?42:0)+((mask&8)?10:0)
      +((mask&16)?35:0)+((mask&32)?44:0)+(hasWhole?33:0)+(hasGreens?19:0)
      -same*32-repeat*40-overlap*8-(sharedGrain?22:0)-(liquids>1?42:0)
    if(!details)return value
    const portions={vegetablesG:0,fruitG:0,soyG:0,milkMl:0,yogurtG:0}
    for(const {m} of entries)for(const key in portions)portions[key]+=profiles.get(m.id).portions[key]
    return {groups:labels(mask),missing:labels(~mask),kinds:Array.from(kinds).sort(),sources:Array.from(sources).sort(),portions,
      hasWhole,hasGreens,differentStaples:staples===2&&!same,differentMains:mains===2&&!repeat,points:value}
  }
  return {rotate,profile:id=>profiles.get(id),score:items=>evaluate(items,false),report:items=>evaluate(items,true)}
}
module.exports={structure,profileFor}
