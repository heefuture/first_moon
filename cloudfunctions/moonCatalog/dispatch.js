'use strict'

const {PART_SIZE,validateHead,validateItems,digest,version}=require('./contract')
const record=o=>!!o&&typeof o==='object'&&!Array.isArray(o)
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)
const headKeys=['clientSchema','op']
const partKeys=headKeys.concat('releaseId','generation','blockRevision','part')

function validRequest(event){
  if(!record(event)||event.clientSchema!==3||!['head','part'].includes(event.op))return false
  const keys=event.op==='head'?headKeys:partKeys
  if(keys.length!==Object.keys(event).length||!keys.every(k=>own(event,k)))return false
  return event.op==='head'||(Number.isSafeInteger(event.part)&&event.part>=0&&
    typeof event.releaseId==='string'&&Number.isSafeInteger(event.generation)&&Number.isSafeInteger(event.blockRevision))
}

// One database document pins every field to the same read, including revocations.
// Do not expose document metadata, hidden recipes or a suspended release's payload.
function inspect(snapshot,source,now){
  if(!record(snapshot)||!Array.isArray(snapshot.blocked)||!Array.isArray(snapshot.items)||
    snapshot.items.length>300||snapshot.blocked.length>600)throw Error('INVALID_SNAPSHOT')
  const {channel,state,releaseId,generation,blockRevision,blocked}=snapshot
  const denied=new Set(blocked)
  const visible=state==='paused'?[]:snapshot.items.filter(m=>!denied.has(m.id))
  const total=visible.length
  const head={schemaVersion:3,channel,source,state,releaseId,generation,blockRevision,blocked:blocked.slice(),
    serverTime:now,validUntil:now+300000,total,partCount:Math.ceil(total/PART_SIZE),digest:digest(visible)}
  validateHead(head,source)
  if(state==='active')validateItems(visible,head)
  return {head,visible}
}

function dispatch(event,snapshot,source='local',now=Date.now()){
  if(!validRequest(event))return {error:'INVALID_REQUEST'}
  if(!['local','database'].includes(source))return {error:'INVALID_SOURCE'}
  try{
    const {head,visible}=inspect(snapshot,source,now)
    if(event.op==='head')return head
    const stamp=version(head)
    if(head.state!=='active'||Object.keys(stamp).some(k=>stamp[k]!==event[k]))return {error:'STALE_RELEASE'}
    const {part}=event
    if(part>=head.partCount)return {error:'INVALID_REQUEST'}
    const items=visible.slice(part*PART_SIZE,(part+1)*PART_SIZE)
    // A simulated transport must not let a caller mutate the next simulated read.
    return {source,...stamp,part,items:JSON.parse(JSON.stringify(items))}
  }catch(_){return {error:'INVALID_SNAPSHOT'}}
}

module.exports={dispatch,validRequest}
