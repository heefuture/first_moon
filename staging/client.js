'use strict'

// This client accepts the synthetic P2 wire format only. The directory is memory-only.
function assert(test,code='INVALID_RESPONSE'){if(!test)throw Error(code)}
const id=value=>typeof value==='string' && /^sim-[a-z0-9-]{1,40}$/.test(value)
const text=value=>typeof value==='string' && value.trim() && value.length<=120
const list=value=>Array.isArray(value)&&value.length>0&&value.length<=10&&value.every(text)
function validateHead(h,source){
  assert(h && h.schemaVersion===2 && h.channel==='moon-staging' && h.source===source)
  assert(typeof h.releaseId==='string'&&/^test-[a-z0-9-]{1,40}$/.test(h.releaseId))
  assert(Number.isSafeInteger(h.generation)&&h.generation>0 && Number.isSafeInteger(h.blockRevision)&&h.blockRevision>=0)
  assert(Array.isArray(h.blocked)&&h.blocked.length<=80&&h.blocked.every(id))
  assert(Number.isSafeInteger(h.serverTime)&&Number.isSafeInteger(h.validUntil))
  assert(h.validUntil>h.serverTime&&h.validUntil-h.serverTime<=300000)
  assert(h.state==='active'||h.state==='paused')
  assert(Number.isInteger(h.total)&&h.total>=0&&h.total<=80&&h.partCount===Math.ceil(h.total/4))
  assert((h.state==='paused')===(h.total===0))
}
function version(h){return {releaseId:h.releaseId,generation:h.generation,blockRevision:h.blockRevision}}
function same(a,b){return Object.keys(version(a)).every(key=>a[key]===b[key])}
function validateItem(m){
  assert(m && id(m.id) && text(m.title) && Number.isInteger(m.minutes)&&m.minutes>0&&m.minutes<=120)
  assert(['staple','meat','veg','soup','breakfast','snack'].includes(m.course))
  assert(list(m.tags)&&list(m.steps)&&list(m.ingredients))
  assert(Object.keys(m).every(k=>['id','title','minutes','tags','steps','ingredients','course'].includes(k)))
}

function createClient(transport, source, clock=Date.now){
  let cache=null, highest=null, sequence=0
  function current(){
    const now=clock()
    return cache && now>=cache.started&&now<cache.until ? cache : null
  }
  function clear(){sequence++;cache=null}
  async function sync(){
    const ticket=++sequence,started=clock()
    let calls=0
    async function call(input){
      calls++
      const result=await transport({clientSchema:2,...input})
      assert(ticket===sequence,'SUPERSEDED')
      if(result && result.error)throw Error(result.error)
      return result
    }
    async function head(){
      const h=await call({op:'head'})
      validateHead(h,source)
      if(highest){
        assert(h.generation>=highest.generation&&h.blockRevision>=highest.blockRevision,'ROLLBACK')
        if(h.generation===highest.generation)assert(h.releaseId===highest.releaseId,'VERSION_CONFLICT')
        assert(highest.blocked.every(k=>h.blocked.includes(k)),'LOST_BLOCK')
        if(h.blockRevision===highest.blockRevision)assert(h.blocked.length===highest.blocked.length,'VERSION_CONFLICT')
        if(same(h,highest))assert(h.total===highest.total && h.state===highest.state,'VERSION_CONFLICT')
      }
      highest=h
      if(h.state==='paused')throw Error('PAUSED')
      return h
    }
    try{
      const start=await head()
      const cached=current()
      const hit=!!(cached&&same(start,cached.head))
      const items=hit?cached.items:[]
      if(!hit){
        cache=null
        const seen=new Set()
        for(let part=0;part<start.partCount;part++){
          const response=await call({op:'part',...version(start),part})
          assert(response && response.source===source && same(start,response)&&response.part===part,'MIXED_VERSION')
          assert(Array.isArray(response.items)&&response.items.length===Math.min(4,start.total-part*4))
          for(const m of response.items){
            validateItem(m)
            assert(!seen.has(m.id)&&!start.blocked.includes(m.id),'UNSAFE_ROW')
            seen.add(m.id)
            items.push(m)
          }
        }
        const end=await head()
        assert(same(start,end),'MIXED_VERSION')
      }
      const until=started+(start.validUntil-start.serverTime)
      assert(clock()>=started&&clock()<until,'EXPIRED')
      cache={items,head:start,started,until,calls,hit}
      return cache
    }catch(e){
      if(ticket!==sequence)throw Error('SUPERSEDED')
      cache=null
      throw e
    }
  }
  return {sync,current,clear}
}

function cloudTransport(wxCloud,env){
  assert(typeof env==='string'&&/^[a-zA-Z0-9-]{3,80}$/.test(env),'MISSING_ENV')
  wxCloud.init({env,traceUser:false})
  return async data=>{
    const response=await wxCloud.callFunction({name:'moonCatalogTest',config:{env},data})
    return response.result
  }
}
module.exports={createClient,cloudTransport}
