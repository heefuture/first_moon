'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {createSync}=require('../miniprogram/household/sync')

const a='a'.repeat(64),b='b'.repeat(64)
const sample=people=>({profile:{people,exclude:['鸡蛋']},entries:{'2026-01-01':{
  note:'周末一起做饭',createdAt:1,updatedAt:1
}}})
function fixture(){
  const s={account:a,revision:0,value:null,requests:[],saved:null,saves:0,applied:[],states:[]}
  const server=event=>{
    const {op,account,revision,value}=event
    if(op!=='read'){
      if(account!==s.account)return {error:'ACCOUNT_CHANGED'}
      if(revision!==s.revision)return {error:'CONFLICT'}
      s.value=op==='erase'?null:structuredClone(value)
      s.revision++
    }
    return {value:structuredClone(s.value),revision:s.revision,account:s.account}
  }
  s.open=()=>createSync({
    async transport(event){
      s.requests.push(structuredClone(event))
      if(s.offline)throw Error('internal transport details')
      return s.intercept?s.intercept(event,()=>server(event)):server(event)
    },
    load:()=>s.saved,
    save:data=>{
      if(s.full)throw Error('storage full')
      s.saved=data
      s.saves++
    },
    notify:state=>s.states.push(state),
    apply:value=>{
      if(s.failApply)throw Error('cannot restore')
      s.applied.push(value)
    }
  })
  // Hold one response after the server has processed the request.
  s.hold=op=>{
    const started=Promise.withResolvers(),gate=Promise.withResolvers()
    s.intercept=async(event,run)=>{
      const result=run()
      if(event.op===op){
        s.intercept=null
        started.resolve()
        await gate.promise
      }
      return result
    }
    return {started:started.promise,release:gate.resolve}
  }
  s.client=s.open()
  s.client.change(sample(2))
  return s
}

test('默认不保存同步偏好、不联网，首次授权绑定账号后才允许同步',async()=>{
  const s=fixture(),c=s.client
  assert.equal((await c.sync()).status,'off')
  await c.erase()
  await c.resolve('local')
  assert.deepEqual(s.requests,[])
  assert.equal(s.saved,null)
  s.offline=true
  assert.equal((await c.enable()).error,'UNAVAILABLE')
  assert.equal(c.status().enabled,false)
  assert.equal(s.saved,null)
  s.offline=false
  await c.sync()
  assert.equal(s.requests.length,1)
  assert.equal((await c.enable()).status,'synced')
  assert.deepEqual(s.requests,[{op:'read'},{op:'read'},{op:'write',revision:0,account:a,value:sample(2)}])
  assert.equal(s.saved.revision,1)
  assert.equal(s.saved.account,a)
  assert.doesNotMatch(JSON.stringify([s.saved,s.states]),/做饭|鸡蛋|profile|entries/)
  assert.ok(s.states.every(row=>!('account' in row)))
  assert.equal(c.disable().enabled,false)
  c.change(sample(3))
  await c.sync()
  assert.equal(s.requests.length,3)
  assert.equal(s.open().status().enabled,false)
})

test('键顺序变化不标脏，离线改动重启后自动识别，重试只交最新值',async()=>{
  const s=fixture(),c=s.client
  await c.enable()
  const {entries}=sample(2)
  assert.equal(c.change({entries,profile:{exclude:['鸡蛋'],people:2}}).status,'synced')
  assert.equal(s.saves,2)
  s.offline=true
  const copy=sample(3)
  assert.equal(c.change(copy).status,'pending')
  copy.profile.people=7
  assert.equal((await c.sync()).error,'UNAVAILABLE')
  s.offline=false
  const restart=s.open()
  assert.equal(restart.change(sample(3)).status,'pending')
  assert.equal((await restart.sync()).revision,2)
  assert.deepEqual(s.value,sample(3))
  await restart.sync()
  assert.equal(s.revision,2)
  assert.deepEqual(s.applied,[])
})

test('首次连接有其他设备档案需选择，确认前再次变更须重选',async()=>{
  const s=fixture(),c=s.client
  s.revision=1
  s.value=sample(3)
  assert.equal((await c.enable()).status,'conflict')
  s.value=sample(4)
  s.revision++
  assert.equal((await c.resolve('local')).status,'conflict')
  assert.equal(c.status().revision,2)
  assert.equal(s.requests.length,2)
  assert.deepEqual(s.applied,[])
  assert.equal((await c.resolve('remote')).status,'synced')
  assert.deepEqual(s.applied,[sample(4)])
  assert.equal((await c.sync()).revision,2)
  c.change(sample(5))
  s.value=sample(6)
  s.revision++
  assert.equal((await c.sync()).status,'conflict')
  assert.equal((await c.resolve('local')).revision,4)
  assert.deepEqual(s.value,sample(5))
})

test('冲突未处理时重开或确认过程中发生编辑，都保留本机内容',async()=>{
  const s=fixture()
  s.revision=2
  s.value=sample(3)
  await s.client.enable()
  const c=s.open()
  c.change(sample(2))
  assert.equal((await c.sync()).status,'conflict')
  const hold=s.hold('read'),pending=c.resolve('remote')
  await hold.started
  c.change(sample(5))
  hold.release()
  assert.equal((await pending).status,'conflict')
  assert.deepEqual(s.applied,[])
  await c.resolve('local')
  assert.deepEqual(s.value,sample(5))
})

test('只有远端发生变化自动恢复，恢复保存失败不提前确认',async()=>{
  const s=fixture()
  await s.client.enable()
  const c=s.open()
  c.change(sample(2))
  s.value=sample(4)
  s.revision++
  s.failApply=true
  assert.equal((await c.sync()).error,'APPLY')
  assert.equal(s.saved.revision,1)
  s.failApply=false
  assert.equal((await c.sync()).status,'synced')
  assert.deepEqual(s.applied,[sample(4)])
  assert.equal(s.saved.revision,2)
  assert.equal(s.requests.filter(r=>r.op==='write').length,1)
})

test('提交后应答丢失，重启读取同一内容直接确认，不生成第二版',async()=>{
  const s=fixture()
  s.intercept=(event,run)=>{
    const result=run()
    if(event.op==='write')throw Error('connection interrupted')
    return result
  }
  assert.equal((await s.client.enable()).error,'UNAVAILABLE')
  assert.equal(s.revision,1)
  s.intercept=null
  const c=s.open()
  c.change(sample(2))
  assert.equal((await c.sync()).status,'synced')
  assert.equal(s.revision,1)
  assert.deepEqual(s.applied,[])
})

test('读写之间被其他设备抢先提交，禁止自动覆盖',async()=>{
  const s=fixture(),c=s.client
  await c.enable()
  c.change(sample(3))
  s.intercept=(event,run)=>{
    if(event.op==='write'){
      s.value=sample(4)
      s.revision++
    }
    return run()
  }
  assert.equal((await c.sync()).status,'conflict')
  assert.deepEqual(s.value,sample(4))
  assert.deepEqual(s.applied,[])
})

test('重复读不写本机，远端版本倒退或同版数据异常时不覆盖任意一端',async()=>{
  const s=fixture(),c=s.client
  await c.enable()
  const saves=s.saves
  await c.sync()
  assert.equal(s.saves,saves)
  s.intercept=()=>({account:a,revision:0,value:null})
  assert.equal((await c.sync()).error,'UNAVAILABLE')
  s.intercept=null
  s.value=sample(6)
  assert.equal((await c.sync()).status,'conflict')
  assert.deepEqual(s.value,sample(6))
  assert.equal(s.revision,1)
  assert.deepEqual(s.applied,[])
})

test('在途写入仅确认送出的快照，后续编辑与重复同步无并发覆盖',async()=>{
  const s=fixture(),c=s.client
  const hold=s.hold('write'),sending=c.enable()
  await hold.started
  c.change(sample(4))
  hold.release()
  assert.equal((await sending).status,'pending')
  assert.deepEqual(s.value,sample(2))
  const second=s.hold('write'),queued=c.sync()
  await second.started
  c.change(sample(5))
  const other=c.sync()
  assert.equal(other,queued)
  second.release()
  assert.equal((await queued).status,'synced')
  assert.equal(s.revision,3)
  assert.deepEqual(s.value,sample(5))
})

test('账号切换、读写间切换均阻止串户，停用后保留绑定',async()=>{
  const s=fixture(),c=s.client
  await c.enable()
  c.change(sample(4))
  s.intercept=(event,run)=>{
    if(event.op==='write')s.account=b
    return run()
  }
  assert.equal((await c.sync()).status,'account')
  assert.equal(s.revision,1)
  c.disable()
  const other=s.open()
  other.change(sample(4))
  assert.equal((await other.enable()).status,'account')
  assert.equal(s.requests.at(-1).op,'read')
  assert.equal((await other.erase()).status,'account')
  assert.equal(s.requests.at(-1).account,a)
  assert.equal(s.saved.account,a)
  assert.equal(s.revision,1)
  assert.deepEqual(s.applied,[])
})

test('关闭同步使旧响应失效，即使新会话已再次开启',async()=>{
  const s=fixture(),c=s.client
  const hold=s.hold('read'),stale=c.enable()
  await hold.started
  c.disable()
  c.change(sample(6))
  assert.equal((await c.enable()).status,'synced')
  hold.release()
  assert.equal((await stale).status,'synced')
  assert.equal(s.revision,1)
  assert.deepEqual(s.value,sample(6))
  const second=s.hold('read')
  s.value=sample(7)
  s.revision++
  const reading=c.sync()
  await second.started
  c.disable()
  second.release()
  assert.equal((await reading).status,'off')
  assert.equal(s.saved.enabled,false)
  assert.deepEqual(s.applied,[])
})

test('清除云端不清本机，删除后旧设备和重启都不自动复活',async()=>{
  const s=fixture(),c=s.client
  await c.enable()
  const old=s.open()
  old.change(sample(4))
  assert.equal((await c.erase()).status,'deleted')
  assert.equal(s.value,null)
  assert.equal(s.revision,2)
  assert.equal((await old.sync()).status,'deleted')
  const restart=s.open()
  restart.change(sample(2))
  assert.equal((await restart.sync()).status,'deleted')
  assert.equal(s.revision,2)
  assert.deepEqual(s.applied,[])
  assert.equal((await restart.enable()).status,'synced')
  assert.deepEqual(s.value,sample(2))
  assert.equal(s.revision,3)
})

test('删除应答丢失禁止背景重传，手动重试以记录已删为准',async()=>{
  const s=fixture(),c=s.client
  await c.enable()
  s.intercept=(event,run)=>{
    const result=run()
    if(event.op==='erase')throw Error('connection interrupted')
    return result
  }
  assert.equal((await c.erase()).error,'UNAVAILABLE')
  assert.equal(s.saved.enabled,false)
  const restart=s.open()
  restart.change(sample(4))
  await restart.sync()
  assert.equal(s.value,null)
  s.intercept=null
  assert.equal((await restart.erase()).status,'deleted')
  assert.equal(s.revision,2)
})

test('删除前代次变化需再次确认，不直接删除另一设备的新内容',async()=>{
  const s=fixture(),c=s.client
  await c.enable()
  s.revision++
  s.value=sample(7)
  assert.equal((await c.erase()).error,'CONFLICT')
  assert.equal(c.status().enabled,false)
  assert.deepEqual(s.value,sample(7))
  assert.equal((await c.erase()).status,'deleted')
  assert.equal(s.value,null)
})

test('档案、元数据、身份、存储或服务端出错时不静默重置',async()=>{
  const s=fixture(),c=s.client
  s.saved={enabled:true}
  const broken=s.open()
  broken.change(sample(2))
  assert.equal((await broken.enable()).error,'STORAGE')
  assert.equal(s.requests.length,0)
  s.saved=null
  s.full=true
  assert.equal((await c.enable()).error,'STORAGE')
  assert.equal(s.revision,0)
  s.full=false
  s.intercept=()=>({error:'UNAUTHORIZED'})
  assert.equal((await c.enable()).error,'UNAUTHORIZED')
  s.intercept=()=>({account:a,revision:2})
  assert.equal((await c.enable()).error,'UNAVAILABLE')
  s.intercept=()=>({error:'arbitrary content'})
  assert.equal((await c.enable()).error,'UNAVAILABLE')
  assert.equal(c.change({...sample(3),weather:'晴'}).error,'INVALID_REQUEST')
  assert.equal((await c.enable()).error,'INVALID_REQUEST')
  assert.equal(s.revision,0)
  assert.deepEqual(s.applied,[])
})
