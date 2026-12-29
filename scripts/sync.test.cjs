'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const {createClient}=require('../miniprogram/catalog/client')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')
const {initial,next}=require('../staging/releases')
const {catalog}=require('../planner/season')
const seed=initial(catalog)
const id=seed.items[0].id
const key='menu-test-client'

// All cases call the same cloud dispatcher as the deployed function, with a
// controllable clock, transport and persistent storage. No live SDK or data.
function setup(){
  const s={now:10000,release:seed,log:[],invalidations:[]}
  s.storage={
    getStorageSync(k){assert.equal(k,key);return structuredClone(s.saved)},
    setStorageSync(k,v){assert.equal(k,key);s.saved=structuredClone(v)}
  }
  s.transport=async request=>{
    s.log.push(request)
    if(s.offline)throw Error('network')
    const reply=dispatch(request,s.release,'local',s.now)
    return s.intercept?s.intercept(reply,request):reply
  }
  s.open=(options={})=>createClient({source:'local',transport:s.transport,storage:s.storage,key,
    clock:()=>s.now,onInvalidate:head=>s.invalidations.push(head),...options})
  s.client=s.open()
  return s
}

test('150 份分六块，末尾复核，缓存复用只需一次头检查且不外传偏好',async()=>{
  const s=setup()
  const first=await s.client.sync()
  assert.equal(first,s.client.current())
  assert.deepEqual(first.items,seed.items)
  assert.throws(()=>first.items[0].tags.push('牛奶'),TypeError)
  assert.throws(()=>first.head.blocked.push(id),TypeError)
  const head={op:'head',clientSchema:3}
  const parts=Array.from({length:6},(_,part)=>({clientSchema:3,op:'part',part,releaseId:'menu-r1',generation:1,blockRevision:0}))
  assert.deepEqual(s.log,[head,...parts,head])
  s.now+=20000
  const hit=await s.client.sync()
  assert.equal(hit.items,first.items)
  assert.equal(hit.until,first.until+20000)
  assert.equal(s.log.length,9)
  assert.deepEqual(s.log[8],head)
  assert.deepEqual(s.invalidations,[])
})

test('会话断网只保留有效快照，冷启动必须重验，重验同版不重下',async()=>{
  const s=setup()
  const active=await s.client.sync()
  s.now=active.until-1
  s.offline=true
  await assert.rejects(s.client.sync(),/OFFLINE/)
  assert.equal(s.client.current(),active)
  const restarted=s.open()
  await assert.rejects(restarted.sync(),/OFFLINE/)
  assert.equal(restarted.current(),null)
  s.now++
  assert.equal(s.client.current(),null)
  assert.deepEqual(s.invalidations,[null])
  s.offline=false;s.log=[]
  assert.equal((await restarted.sync()).items.length,150)
  assert.equal((await s.client.sync()).items.length,150)
  assert.deepEqual(s.log.map(r=>r.op),['head','head'])
  s.saved.items[0].title='被改动的缓存'
  const repaired=await s.open().sync()
  assert.equal(repaired.items[0].title,seed.items[0].title)
  assert.equal(s.log.length,10)
})

test('新版头一到就停止旧版，分块失败与重启均保留禁用屏障',async()=>{
  const s=setup()
  await s.client.sync()
  s.release=next(seed,'remove',{id})
  s.intercept=(reply,event)=>{
    if(event.op==='part'){
      assert.equal(s.client.current(),null)
      assert.deepEqual(s.invalidations[0].blocked,[id])
      assert.equal(s.saved.items,null)
      assert.equal(s.saved.head.generation,2)
      throw Error('disconnected')
    }
    return reply
  }
  await assert.rejects(s.client.sync(),/OFFLINE/)
  assert.equal(s.client.current(),null)
  s.intercept=null
  const withdrawn=s.release
  s.release=seed
  await assert.rejects(s.open().sync(),/ROLLBACK/)
  s.release={...withdrawn,generation:3,releaseId:'menu-r3',blockRevision:2,blocked:[]}
  await assert.rejects(s.open().sync(),/LOST_BLOCK/)
  s.release=next(withdrawn,'rollback',{snapshot:seed})
  const fresh=await s.open().sync()
  assert.equal(fresh.items.length,149)
  assert(!fresh.items.some(row=>row.id===id))
})

test('暂停立即失效，旧代次不能重新启用，恢复后才能返回完整目录',async()=>{
  const s=setup()
  await s.client.sync()
  s.release=next(seed,'pause')
  await assert.rejects(s.client.sync(),/PAUSED/)
  assert.equal(s.invalidations[0].state,'paused')
  assert.equal(s.client.current(),null)
  assert.equal(s.saved.items,null)
  const restart=s.open()
  s.release=seed
  await assert.rejects(restart.sync(),/ROLLBACK/)
  s.release=next(next(seed,'pause'),'resume')
  assert.equal((await restart.sync()).items.length,150)
})

test('拒绝跨来源、错序、短块、重复项、私有字段、内容摘要不符和业务校验失败',async()=>{
  for(const patch of [
    r=>r.source='database',r=>r.generation++,r=>r.part++,r=>r.items.pop(),
    r=>r.items[1]=r.items[0],r=>r.items[0].memo='internal',r=>r.items[0].title='另一个标题'
  ]){
    const s=setup()
    s.intercept=r=>{if(r.part===0)patch(r);return r}
    await assert.rejects(s.client.sync())
    assert.equal(s.client.current(),null)
    assert.equal(s.saved.items,null)
  }
  const s=setup()
  const c=s.open({validate(){throw Error('UNRECOGNIZED_FOOD')}})
  await assert.rejects(c.sync(),/UNRECOGNIZED_FOOD/)
  assert.equal(c.current(),null)
  assert.equal(s.saved.items,null)
})

test('最后一次复核前切换或暂停，不安装临时分块，保存最新屏障',async()=>{
  for(const action of ['remove','pause']){
    const s=setup()
    s.intercept=reply=>{
      if(reply.part===5)s.release=next(seed,action,{id})
      return reply
    }
    await assert.rejects(s.client.sync(),/MIXED_VERSION|PAUSED/)
    assert.equal(s.client.current(),null)
    assert.equal(s.saved.head.generation,2)
    assert.equal(s.saved.items,null)
  }
})

test('协议、来源、同版本冲突或明确拒绝均关闭旧内容',async()=>{
  for(const patch of [
    h=>({...h,schemaVersion:4}),h=>({...h,source:'database'}),h=>({...h,releaseId:'other'}),
    h=>({...h,digest:'00000000'}),h=>({...h,validUntil:h.validUntil+1}),()=>({error:'WRONG_ENV'})
  ]){
    const s=setup()
    await s.client.sync()
    s.intercept=patch
    await assert.rejects(s.client.sync())
    assert.equal(s.client.current(),null)
  }
})

test('乱序到达的旧成功、旧失败都不影响新目录，取消不会破坏当前有效快照',async()=>{
  for(const fail of [false,true]){
    const s=setup()
    let finish
    s.intercept=r=>new Promise((ok,no)=>{finish=()=>fail?no(Error('old')):ok(r)})
    const pending=s.client.sync()
    s.intercept=null
    s.release=next(seed,'remove',{id})
    const actual=await s.client.sync()
    finish()
    await assert.rejects(pending,/SUPERSEDED/)
    assert.equal(s.client.current(),actual)
    const late=s.client.sync()
    s.client.cancel()
    await assert.rejects(late,/SUPERSEDED/)
    assert.equal(s.client.current(),actual)
    assert.deepEqual(s.saved.head.blocked,[id])
  }
})

test('时钟回拨和下载过期都停止展示，回拨后不能靠等待复活',async()=>{
  const s=setup()
  await s.client.sync()
  s.now--
  assert.equal(s.client.current(),null)
  s.now+=2
  assert.equal(s.client.current(),null)
  const slow=setup()
  slow.intercept=reply=>{if(reply.part===1)slow.now+=300001;return reply}
  await assert.rejects(slow.client.sync(),/EXPIRED/)
  assert.equal(slow.saved.items,null)
})

test('重复同一份头响应不能续期，断网重启不把磁盘记录交给推荐引擎',async()=>{
  const s=setup()
  const first=await s.client.sync()
  s.intercept=()=>first.head
  s.now=first.until
  await assert.rejects(s.client.sync(),/EXPIRED/)
  assert.equal(s.client.current(),null)
  let calls=0
  const restarted=s.open({validate(){calls++}})
  s.offline=true
  await assert.rejects(restarted.sync(),/OFFLINE/)
  assert.equal(calls,0)
  s.offline=false;s.intercept=null
  await restarted.sync()
  assert.equal(calls,1)
})

test('读写失败时不放行，完整正文写入失败仍保留高水位，可重试',async()=>{
  for(const action of ['read','head','body']){
    const s=setup()
    const broken=()=>{throw Error('storage error')}
    const storage={
      getStorageSync:action==='read'?broken:s.storage.getStorageSync,
      setStorageSync(k,value){
        if(action==='head'||value.items)broken()
        s.storage.setStorageSync(k,value)
      }
    }
    const c=s.open({storage})
    await assert.rejects(c.sync(),/STORAGE/)
    assert.equal(c.current(),null)
    if(action==='body')assert.equal(s.saved.items,null)
    Object.assign(storage,s.storage)
    assert.equal((await c.sync()).items.length,150)
  }
})
