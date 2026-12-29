'use strict'

const {PART_SIZE,validateHead,validateItems,version}=require('./contract')

function check(condition,code){
  if(!condition)throw Error(code)
}
function same(a,b){
  return a&&b&&a.releaseId===b.releaseId&&a.generation===b.generation&&a.blockRevision===b.blockRevision
}
function immutable(value){
  if(value&&typeof value==='object'){
    Object.keys(value).forEach(k=>immutable(value[k]))
    Object.freeze(value)
  }
  return value
}
function copy(data){return JSON.parse(JSON.stringify(data))}

// Keep the highest accepted control record even on a paused channel, an
// interrupted download or a page reload. A saved body is never a valid lease.
function createClient({transport,source,clock=Date.now,storage,key,validate,onInvalidate}){
  check(typeof transport==='function'&&['local','database'].includes(source),'INVALID_CONFIG')
  if(storage)check(typeof key==='string'&&key.length>0,'INVALID_CONFIG')
  let loaded=false,highest=null,body=null,durable=false,active=null,diskRows=null
  let sequence=0,lastTime=-1,issuedAt=null,requestedAt=0

  function invalidate(next){
    if(!active)return
    active=null
    if(onInvalidate)onInvalidate(next||null)
  }
  function time(){
    const now=clock()
    check(Number.isSafeInteger(now)&&now>=0,'INVALID_TIME')
    const previous=lastTime
    lastTime=now
    check(now>=previous,'INVALID_TIME')
    return now
  }
  function current(){
    if(!active)return null
    let valid=false
    try{valid=time()<active.until}catch(_){ /* recheck online after a clock change */ }
    if(!valid)invalidate()
    return active
  }
  // The same cached/replayed reply must not grant a fresh five minutes.
  function deadline(head,sent){
    if(head.serverTime!==issuedAt){issuedAt=head.serverTime;requestedAt=sent}
    return requestedAt+(head.validUntil-head.serverTime)
  }
  function checkedBody(rows,head){
    validateItems(rows,head)
    if(validate)validate(rows)
    return immutable(rows)
  }
  function read(){
    if(!storage||loaded)return
    let saved
    try{
      saved=storage.getStorageSync(key)
      if(saved!==''&&saved!=null){
        validateHead(saved.head,source)
        highest=immutable(copy(saved.head))
        durable=true
      }
    }catch(_){throw Error('STORAGE')}
    if(highest&&highest.state==='active')diskRows=saved.items
    loaded=true
  }
  function write(items){
    if(!storage)return
    try{storage.setStorageSync(key,{head:highest,items})}
    catch(_){throw Error('STORAGE')}
  }
  function acceptHead(next){
    validateHead(next,source)
    check(next.serverTime>=0,'INVALID_TIME')
    const old=highest
    if(old){
      check(next.generation>=old.generation&&next.blockRevision>=old.blockRevision,'ROLLBACK')
      if(next.generation===old.generation)check(next.releaseId===old.releaseId,'VERSION_CONFLICT')
      check(old.blocked.every(id=>next.blocked.includes(id)),'LOST_BLOCK')
      if(next.blockRevision===old.blockRevision)check(next.blocked.length===old.blocked.length,'VERSION_CONFLICT')
      if(same(next,old))check(next.total===old.total&&next.digest===old.digest&&next.state===old.state,'VERSION_CONFLICT')
      check(next.serverTime>=old.serverTime,'INVALID_TIME')
    }
    highest=immutable(copy(next))
    if(!same(old,highest)){
      body=null
      diskRows=null
      durable=false
      invalidate(highest)
    }
    // Replace any older persisted body with the new barrier first. Only
    // install the body in a single write after checking every part and head.
    if(!durable){write(null);durable=true}
    check(highest.state==='active','PAUSED')
    return highest
  }

  function cancel(){sequence++}
  async function sync(){
    const ticket=++sequence
    const live=()=>check(ticket===sequence,'SUPERSEDED')
    let disconnected=false
    async function call(request){
      live()
      let reply
      try{reply=await transport({clientSchema:3,...request})}
      catch(_){disconnected=true;throw Error('OFFLINE')}
      live()
      if(reply&&reply.error)throw Error(reply.error)
      return reply
    }
    try{
      read()
      const started=time()
      const first=await call({op:'head'})
      live()
      const head=acceptHead(first)
      let until=deadline(head,started)
      if(diskRows){
        try{body=checkedBody(copy(diskRows),head)}catch(_){ /* refetch a damaged body */ }
        diskRows=null
      }
      let items=body
      if(!items){
        const rows=[]
        for(let part=0;part<head.partCount;part++){
          check(time()<until,'EXPIRED')
          const reply=await call({op:'part',...version(head),part})
          live()
          check(same(reply,head)&&reply.source===source&&reply.part===part,'MIXED_VERSION')
          check(Array.isArray(reply.items)&&reply.items.length===Math.min(PART_SIZE,head.total-rows.length),'INVALID_PART')
          rows.push(...copy(reply.items))
        }
        items=checkedBody(rows,head)
        const before=time()
        check(before<until,'EXPIRED')
        const last=await call({op:'head'})
        live()
        const verified=acceptHead(last)
        check(same(verified,head),'MIXED_VERSION')
        until=Math.min(until,deadline(verified,before))
        write(items)
        body=items
      }
      live()
      const finished=time()
      check(finished>=started&&finished>=requestedAt,'INVALID_TIME')
      check(finished<until,'EXPIRED')
      active=Object.freeze({head:highest,items,until})
      return active
    }catch(e){
      live()
      // A transport failure permits a previously verified, still valid
      // session to stay readable. An explicit server refusal never does.
      if(disconnected)current()
      else invalidate()
      throw e
    }
  }
  return {sync,current,cancel}
}
module.exports={createClient}
