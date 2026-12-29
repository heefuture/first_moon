'use strict'
const {foods,units}=require('./dictionary.json')

function object(v){
  return !!v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype
}
function keys(v,fields){
  return object(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k))
}
function date(v){
  return typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&
    new Date(v).toISOString().slice(0,10)===v
}
function dayAt(now,offset=0){
  return new Date(now+28800000+offset*86400000).toISOString().slice(0,10)
}
const id=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(v)
const revision=v=>Number.isSafeInteger(v)&&v>=0
const unique=list=>new Set(list).size===list.length
const names=list=>Array.isArray(list)&&list.length<=foods.length&&unique(list)&&list.every(n=>foods.includes(n))
function stock(list){
  return Array.isArray(list)&&list.length<=Object.keys(units).length&&list.every(row=>
    keys(row,['name','qty','unit'])&&typeof row.name==='string'&&Object.hasOwn(units,row.name)&&
    row.unit===units[row.name]&&Number.isInteger(row.qty)&&row.qty>=1&&row.qty<=10000000
  )&&unique(list.map(r=>r.name))
}

function selections(rows,now){
  if(!object(rows)||Object.keys(rows).length>49)return false
  return Object.entries(rows).every(([d,slots])=>{
    if(!date(d)||!object(slots)||now!=null&&(d<dayAt(now,-41)||d>dayAt(now,7)))return false
    return Object.entries(slots).every(([key,ids])=>
      ['breakfast','lunch','dinner','snack'].includes(key)&&Array.isArray(ids)&&
      ids.length>0&&ids.length<=(key==='breakfast'||key==='snack'?300:4)&&unique(ids)&&ids.every(id))
  })
}

function feedback(list){
  return Array.isArray(list)&&list.length<=100&&list.every(e=>
    keys(e,['key','date','from','to','reason','confirmed'])&&e.confirmed===true&&
    typeof e.key==='string'&&/^(lunch|dinner)\.(staple|meat|veg|soup)$/.test(e.key)&&
    ['taste','variety','time','stock'].includes(e.reason)&&id(e.from)&&id(e.to)&&e.from!==e.to&&date(e.date))
}

function profile(p,now){
  const fields=['start','quick','exclude','prefer','people','burners','limit','soyMain','inventory','choices','feedback']
  if(!keys(p,fields)&&!keys(p,[...fields,'versions']))return false
  if(Object.hasOwn(p,'versions')&&(!object(p.versions)||!Object.entries(p.versions)
    .every(([key,v])=>id(key)&&revision(v)&&v>0)))return false
  return (p.start===''||date(p.start)&&(now==null||p.start<=dayAt(now)))&&
    typeof p.quick==='boolean'&&typeof p.soyMain==='boolean'&&
    Number.isInteger(p.people)&&p.people>=1&&p.people<=8&&[1,2].includes(p.burners)&&
    [0,25,30,35,40,45,50,55,60,75,90,120].includes(p.limit)&&
    names(p.exclude)&&names(p.prefer)&&!p.exclude.some(n=>p.prefer.includes(n))&&
    stock(p.inventory)&&selections(p.choices,now)&&feedback(p.feedback)
}

function journal(entries,now){
  return object(entries)&&Object.keys(entries).length<=366&&Object.entries(entries).every(([d,e])=>
    date(d)&&(now==null||d<=dayAt(now))&&keys(e,['note','createdAt','updatedAt'])&&
    typeof e.note==='string'&&!/[\u0000\ud800-\udfff]/u.test(e.note)&&Array.from(e.note).length<=200&&
    Number.isSafeInteger(e.createdAt)&&e.createdAt>=0&&e.createdAt<253402272000000&&
    dayAt(e.createdAt)===d&&Number.isSafeInteger(e.updatedAt)&&e.updatedAt>=e.createdAt&&e.updatedAt<253402272000000)
}

// A saved record may legitimately outlive the rolling menu window. Enforce
// that window on writes only. Never silently normalize away an unknown exclusion.
function validValue(v,now){
  return keys(v,['profile','entries'])&&profile(v.profile,now)&&journal(v.entries,now)&&
    Buffer.byteLength(JSON.stringify(v))<=768*1024
}
function validRequest(input,now){
  if(!object(input))return false
  if(input.op==='read')return keys(input,['op'])
  if(!revision(input.revision)||input.revision>=Number.MAX_SAFE_INTEGER||
     typeof input.account!=='string'||!/^[a-f0-9]{64}$/.test(input.account))return false
  if(input.op==='erase')return keys(input,['op','revision','account'])
  return input.op==='write'&&keys(input,['op','revision','account','value'])&&validValue(input.value,now)
}
module.exports={validRequest,validValue,revision}
