'use strict'

// The page owns the only persisted copy of the private document. Keep just a
// revision, account binding and change marker in the separate sync preference.
const account=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const revision=value=>Number.isSafeInteger(value)&&value>=0
const object=value=>value&&typeof value==='object'&&!Array.isArray(value)
const document=value=>object(value)&&object(value.profile)&&object(value.entries)&&Object.keys(value).length===2
const fail=code=>{throw Error(code)}
function pack(value){
  if(!document(value))fail('INVALID_REQUEST')
  // PG jsonb may reorder keys. Array order (including feedback) is significant.
  return JSON.stringify(value,(_,v)=>{
    if(!object(v))return v
    const sorted=Object.create(null)
    for(const key of Object.keys(v).sort())sorted[key]=v[key]
    return sorted
  })
}
// Local change detection after restart only. The server checks the actual
// account and revision before any mutation. This marker is never transmitted.
function marker(text){
  if(!text)return ''
  let a=2166136261,b=5381
  for(let i=0;i<text.length;i++){
    const code=text.charCodeAt(i)
    a=Math.imul(a^code,16777619)
    b=Math.imul(b,33)+code
  }
  return [text.length,a>>>0,b>>>0].join('-')
}

function createSync({transport,load,save,apply,notify=()=>{}}){
  let meta={account:'',revision:0,enabled:false,deleted:false,stamp:''}
  let broken=false,local='',conflict=null,active=null,sequence=0,other=null
  try{
    const m=load()
    if(m!=null&&m!==''){
      if(!account(m.account)||!revision(m.revision)||typeof m.enabled!=='boolean'||
        typeof m.deleted!=='boolean'||(m.deleted&&m.enabled)||typeof m.stamp!=='string'||
        (m.stamp!==''&&!/^\d+-\d+-\d+$/.test(m.stamp)))fail('STORAGE')
      meta={account:m.account,revision:m.revision,enabled:m.enabled,deleted:m.deleted,stamp:m.stamp}
    }
  }catch(_){broken=true}
  let phase=broken?'error':meta.deleted?'deleted':meta.enabled?'idle':'off'
  let error=broken?'STORAGE':''
  const status=()=>({status:phase,revision:conflict===null?meta.revision:conflict,
    enabled:meta.enabled,bound:!!meta.account,error})
  function show(next,code=''){
    phase=next
    error=code
    if(conflict===null||phase==='account')other=null
    notify(status(),phase==='conflict'?other:null)
    return status()
  }
  function remember(next){
    try{save({...next})}catch(_){fail('STORAGE')}
    meta=next
    conflict=null
  }
  function change(value){
    let text
    try{text=pack(value)}catch(_){
      sequence++
      active=null
      local=''
      return show('error','INVALID_REQUEST')
    }
    if(text===local)return status()
    local=text
    if(phase==='conflict')return show('conflict')
    if(!meta.enabled||active||conflict!==null||phase==='account')return status()
    return show(meta.stamp===marker(local)?'idle':'pending')
  }
  function disable(){
    sequence++
    active=null
    conflict=null
    if(broken)return show('error','STORAGE')
    if(meta.enabled){
      meta={...meta,enabled:false}
      try{remember(meta)}catch(_){return show('error','STORAGE')}
    }
    return show('off')
  }
  function deleted(row){
    remember({account:row.account,revision:row.revision,enabled:false,deleted:true,stamp:''})
    return show('deleted')
  }
  function collided(row){
    conflict=row.revision
    other=row.value
    return show('conflict')
  }
  function accept(row,text){
    const stamp=marker(text)
    if(meta.revision!==row.revision||meta.stamp!==stamp){
      remember({account:row.account,revision:row.revision,enabled:true,deleted:false,stamp})
    }else conflict=null
    return show(text===local?'synced':'pending')
  }
  async function transact(ticket,action){
    const check=()=>{if(ticket!==sequence)fail('CANCELLED')}
    check()
    async function request(event){
      check()
      let row
      try{row=await transport(event)}catch(_){fail('UNAVAILABLE')}
      check()
      if(row&&row.error){
        if(row.error==='CONFLICT'&&event.op!=='read')return null
        fail(['UNAUTHORIZED','ACCOUNT_CHANGED','INVALID_REQUEST'].includes(row.error)?row.error:'UNAVAILABLE')
      }
      if(!row||!account(row.account)||!revision(row.revision)||
        (row.value!==null&&(!document(row.value)||!row.revision)))fail('UNAVAILABLE')
      if(meta.account&&meta.account!==row.account)fail('ACCOUNT_CHANGED')
      if(row.revision<meta.revision)fail('UNAVAILABLE')
      return row
    }
    const read=()=>request({op:'read'})
    if(action==='erase'){
      // Stop automatic uploads even when the server committed but its reply
      // was lost. An explicit retry must compare against the confirmed version.
      const expected=conflict===null?meta.revision:conflict
      remember({...meta,enabled:false})
      const result=await request({op:'erase',account:meta.account,revision:expected})
      check()
      if(result){
        if(result.value!==null||result.revision!==expected+1)fail('UNAVAILABLE')
        return deleted(result)
      }
      const latest=await read()
      check()
      if(latest.value===null)return deleted(latest)
      remember({...meta,revision:latest.revision,stamp:''})
      return show('error','CONFLICT')
    }
    const deciding=action==='local'||action==='remote'
    const before=local
    const row=await read()
    check()
    // A tombstone must first be seen and acknowledged locally. Only a later
    // explicit enable may publish again at that same deleted revision.
    if(!row.value&&row.revision&&!(action==='enable'&&meta.deleted&&row.revision===meta.revision)){
      return deleted(row)
    }
    if(!meta.enabled){
      remember({account:row.account,revision:row.revision,enabled:true,deleted:false,stamp:''})
    }
    if(row.value){
      const remote=pack(row.value)
      if(remote===local)return accept(row,remote)
      if(deciding&&(row.revision!==conflict||before!==local))return collided(row)
      if(!deciding&&(!meta.stamp||conflict!==null))return collided(row)
      // A stored head is immutable. If its body changed without a revision
      // increment, never treat the local copy as an unopposed edit.
      if(!deciding&&row.revision===meta.revision&&marker(remote)!==meta.stamp)return collided(row)
      if(!deciding&&row.revision!==meta.revision&&marker(local)!==meta.stamp)return collided(row)
      if(action==='remote'||(!deciding&&row.revision!==meta.revision)){
        try{apply(JSON.parse(remote))}catch(_){fail('APPLY')}
        check()
        local=remote
        return accept(row,remote)
      }
    }
    const sent=local
    const result=await request({op:'write',account:meta.account,revision:row.revision,value:JSON.parse(sent)})
    check()
    if(result){
      if(result.revision!==row.revision+1||!result.value||pack(result.value)!==sent)fail('UNAVAILABLE')
      return accept(result,sent)
    }
    // Never replay a write on top of a racing editor. A previous request
    // might already have succeeded, so compare the full document first.
    const latest=await read()
    check()
    if(!latest.value)return deleted(latest)
    if(pack(latest.value)===local)return accept(latest,local)
    return collided(latest)
  }
  function begin(action){
    if(broken)return Promise.resolve(show('error','STORAGE'))
    if(active&&action!=='erase'){
      if(action==='sync')active.again=true
      return active.promise
    }
    if((action==='sync'&&!meta.enabled)||(action==='erase'&&!meta.account)||
      (['local','remote'].includes(action)&&conflict===null))return Promise.resolve(status())
    if(!local&&action!=='erase')return Promise.resolve(show('error','INVALID_REQUEST'))
    const ticket=++sequence
    const job={again:false}
    active=job
    job.promise=Promise.resolve().then(async()=>{
      let result=await transact(ticket,action)
      while(sequence===ticket&&job.again&&result.status==='pending'){
        job.again=false
        result=await transact(ticket,'sync')
      }
      return result
    }).catch(e=>{
      if(sequence!==ticket)return status()
      const code=e.message
      if(code==='ACCOUNT_CHANGED')return show('account',code)
      return show('error',['STORAGE','UNAUTHORIZED','INVALID_REQUEST','APPLY'].includes(code)?code:'UNAVAILABLE')
    }).finally(()=>{if(active===job)active=null})
    show('syncing')
    return job.promise
  }
  return {status,change,disable,enable:()=>begin('enable'),sync:()=>begin('sync'),erase:()=>begin('erase'),
    resolve:choice=>['local','remote'].includes(choice)?begin(choice):Promise.resolve(status())}
}
module.exports={createSync}
