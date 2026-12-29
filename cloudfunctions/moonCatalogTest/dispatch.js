'use strict'

// Strictly synthetic channel. No production ID or editor-only fields leave the function.
const key = /^sim-[a-z0-9-]{1,40}$/
const slots = ['staple','meat','veg','soup','breakfast','snack']
const short = s => typeof s === 'string' && s.trim() && s.length <= 120
const list = a => Array.isArray(a) && a.length > 0 && a.length <= 10 && a.every(short)
const positive = n => Number.isSafeInteger(n) && n > 0
const record = x => !!x && typeof x === 'object' && !Array.isArray(x)
const allowed = (obj, fields) => Object.keys(obj).every(k => fields.includes(k))
const validId = id => typeof id === 'string' && key.test(id)
const partSize = 4

function validSnapshot(s){
  if(!record(s) || s.channel !== 'moon-staging' || !['active','paused'].includes(s.state) ||
     typeof s.releaseId !== 'string' || !/^test-[a-z0-9-]{1,40}$/.test(s.releaseId) ||
     !positive(s.generation) || !Number.isSafeInteger(s.blockRevision) || s.blockRevision < 0 ||
     !Array.isArray(s.blocked) || s.blocked.length > 80 || !s.blocked.every(validId)) return false
  if(s.state === 'paused') return true
  if(!Array.isArray(s.items) || !s.items.length || s.items.length > 80) return false
  const ids = new Set()
  for(const row of s.items){
    if(!record(row) || !validId(row.id) || ids.has(row.id) || !short(row.title) ||
       !slots.includes(row.course) || !positive(row.minutes) || row.minutes > 120 ||
       !list(row.tags) || !list(row.ingredients) || !list(row.steps)) return false
    ids.add(row.id)
  }
  return true
}

function dispatch(event, snapshot, now=Date.now()){
  const invalid = {error:'INVALID_REQUEST'}
  if(!record(event) || event.clientSchema !== 2 || !['head','part'].includes(event.op))return invalid
  const fields = ['op','clientSchema']
  if(event.op==='part')fields.push('releaseId','generation','blockRevision','part')
  if(!allowed(event,fields) || !fields.every(k=>Object.prototype.hasOwnProperty.call(event,k)))return invalid
  if(!validSnapshot(snapshot))return {error:'INVALID_SNAPSHOT'}
  const {channel,releaseId,generation,blockRevision,blocked}=snapshot
  const visible = snapshot.state==='paused'?[]:snapshot.items.filter(m=>!blocked.includes(m.id))
  const version = {releaseId,generation,blockRevision}
  const partCount = Math.ceil(visible.length/partSize)
  if(event.op==='head'){
    return {schemaVersion:2,channel,state:visible.length?'active':'paused',...version,
      blocked:blocked.slice(),serverTime:now,validUntil:now+300000,partCount,total:visible.length}
  }
  if(!visible.length || Object.keys(version).some(k=>event[k]!==version[k]))return {error:'STALE_RELEASE'}
  const part=event.part
  if(!Number.isInteger(part) || part<0 || part>=partCount)return invalid
  const items=visible.slice(part*partSize,(part+1)*partSize).map(m=>({
    id:m.id,title:m.title,course:m.course,minutes:m.minutes,
    tags:m.tags.slice(),ingredients:m.ingredients.slice(),steps:m.steps.slice()
  }))
  return {...version,part,items}
}

module.exports={dispatch}
