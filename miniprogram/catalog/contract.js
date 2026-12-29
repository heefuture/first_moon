'use strict'
// Wire schema shared by the read-only cloud function and the device. No SDK dependencies.
const PART_SIZE=25
const fields=['id','title','course','method','minutes','tags','ingredients','climate','soft','steps','art','group','revision','imageVersion']
const heads=['schemaVersion','channel','source','state','releaseId','generation','blockRevision','blocked','serverTime','validUntil','total','partCount','digest']
const name=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(s)
const natural=n=>Number.isSafeInteger(n)&&n>0
const text=(s,n)=>typeof s==='string'&&s.trim().length>0&&s.length<=n&&!/[\x00-\x1f<>]/.test(s)
const list=(x,n,len)=>Array.isArray(x)&&x.length>0&&x.length<=n&&x.every(s=>text(s,len))
const only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k))
function expect(value){if(!value)throw Error('INVALID_CATALOG')}
function version(h){return {releaseId:h.releaseId,generation:h.generation,blockRevision:h.blockRevision}}
// Stable corruption check across serialization/key order, not a signature.
// The environment-bound cloud function remains the authority for the release.
function digest(items){
  let sum=2166136261
  for(const item of items){
    const row=JSON.stringify(fields.map(k=>item[k]))
    for(let i=0;i<row.length;i++)sum=Math.imul(sum^row.charCodeAt(i),16777619)
  }
  return ('00000000'+(sum>>>0).toString(16)).slice(-8)
}
function validateHead(h,source){
  expect(only(h,heads)&&h.schemaVersion===3&&h.channel==='moon-test'&&h.source===source&&['local','database'].includes(source))
  expect(name(h.releaseId)&&natural(h.generation)&&Number.isSafeInteger(h.blockRevision)&&h.blockRevision>=0)
  expect(Array.isArray(h.blocked)&&h.blocked.length<=600&&h.blocked.every(name)&&new Set(h.blocked).size===h.blocked.length)
  expect(Number.isSafeInteger(h.serverTime)&&Number.isSafeInteger(h.validUntil)&&h.validUntil>h.serverTime&&h.validUntil-h.serverTime<=300000)
  expect(Number.isInteger(h.total)&&h.total>=0&&h.total<=300&&h.partCount===Math.ceil(h.total/PART_SIZE))
  expect(h.state===(h.total?'active':'paused')&&typeof h.digest==='string'&&/^[0-9a-f]{8}$/.test(h.digest))
  if(!h.total)expect(h.digest===digest([]))
  return h
}
function validateItem(m){
  expect(only(m,fields)&&name(m.id)&&name(m.art)&&natural(m.revision)&&natural(m.imageVersion))
  expect(text(m.title,32)&&text(m.method,12)&&['warm','fresh'].includes(m.climate)&&typeof m.soft==='boolean')
  expect(['staple','meat','veg','soup','breakfast','snack'].includes(m.course)&&natural(m.minutes)&&m.minutes<=180)
  expect(m.group===undefined||name(m.group))
  expect(list(m.tags,20,18)&&list(m.steps,12,160)&&list(m.ingredients,14,36))
  expect(m.ingredients.every(s=>/^[\u4e00-\u9fff][\u4e00-\u9fff ]{0,15} [1-9]\d{0,4} (克|毫升|个)$/.test(s)))
  return m
}
function validateItems(items,h){
  expect(Array.isArray(items)&&items.length===h.total)
  const seen=new Set(h.blocked),art=new Map()
  for(const m of items){
    validateItem(m)
    expect(!seen.has(m.id)&&(!art.has(m.art)||art.get(m.art)===m.imageVersion))
    seen.add(m.id)
    art.set(m.art,m.imageVersion)
  }
  expect(digest(items)===h.digest)
  return items
}
module.exports={PART_SIZE,digest,version,validateHead,validateItem,validateItems}
