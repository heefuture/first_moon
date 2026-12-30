'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {methods}=require('../miniprogram/pages/today/album')
const {createDevice}=require('../miniprogram/album/device')
const event=(id,date)=>({currentTarget:{dataset:{id,date}}})
const flush=()=>new Promise(resolve=>setImmediate(resolve))
const first='2026-04-03'
const row=(id,status='approved',date=first)=>({id,status,date,createdAt:Date.parse(date)})
function setup(t,{consent=true,rows=[]}={}){
  const previous=global.wx
  const env={rows,consent,dialogs:[],releases:[],calls:[],images:[],owner:'sim-a'}
  global.wx={
    chooseMedia:opts=>{env.picker=opts},
    showModal:opts=>env.dialogs.push(opts),
  }
  const p={...methods,profile:{start:'2026-04-01'},data:{sheet:''},
    setData(data){Object.assign(this.data,structuredClone(data))},
    record(){this.setData({sheet:'record'})},
    settings(){this.setData({sheet:'settings'})},
    refreshJournal(){env.journalRefresh=true},
    albumAPI:{
      release:url=>env.releases.push(url),
      sample:async()=>'blob:sample',
      image:async(owner,id,thumb)=>{
        assert.equal(owner,env.owner)
        env.images.push([id,thumb])
        return 'blob:'+id+(thumb?'-thumb':'-full')
      },
      call:async input=>{
        env.calls.push(input)
        const {op,account,id,date,cursor}=input
        if(op==='status')return {consent:env.consent,account:env.owner,
          count:env.rows.length,dates:[...new Set(env.rows.filter(r=>r.status==='approved').map(r=>r.date))]}
        if(account!==env.owner)return {error:'ACCOUNT_CHANGED'}
        if(op==='consent'){env.consent=true;return {ok:true}}
        if(op==='list'){
          const filtered=env.rows.filter(r=>!date||r.date===date)
          const offset=Number(cursor)||0
          return {items:filtered.slice(offset,offset+3),next:filtered.length>offset+3?String(offset+3):''}
        }
        if(op==='prepare')return {id:'pending-photo'}
        if(op==='remove'){
          if(env.removeError)return {error:'CLEANUP'}
          env.rows=env.rows.filter(r=>r.id!==id)
          return {ok:true}
        }
        if(op==='revoke'){
          env.consent=false
          if(env.removeError)return {error:'CLEANUP'}
          env.rows=[]
          return {ok:true}
        }
        throw Error('Unknown album operation')
      }
    }
  }
  t.after(()=>{p.disposeAlbum();global.wx=previous})
  env.confirm=async(yes=true)=>{
    env.dialogs.shift().success({confirm:yes})
    await flush()
  }
  return {p,env}
}

test('初次添加先征得同意，取消不选图，授权后才能拍摄并预览',async t=>{
  const {p,env}=setup(t,{consent:false})
  await p.photo()
  p.albumAdd()
  assert.equal(p.data.album.view,'privacy')
  p.albumPick()
  assert.equal(env.picker,undefined)
  assert.deepEqual(env.calls,[{op:'status'}])
  await p.albumBack()
  assert.equal(env.consent,false)
  p.albumAdd()
  await p.albumConsent()
  p.albumPick()
  assert.equal(env.picker.count,1)
  assert.deepEqual(env.picker.mediaType,['image'])
  env.picker.fail({errMsg:'chooseMedia:fail cancel'})
  assert.equal(p.data.album.busy,false)
  p.albumPick()
  await env.picker.success({tempFiles:[{tempFilePath:'blob:test'}]})
  assert.equal(p.data.album.draft,'blob:test')
  p.albumBack()
  await env.confirm(false)
  assert.equal(p.data.album.draft,'blob:test')
  p.albumBack()
  await env.confirm()
  assert.deepEqual(env.releases,['blob:test'])
  assert.equal(p.data.album.view,'grid')
})

test('同一上传单可重试，未审核照片不取图，审核通过后按日展示',async t=>{
  const {p,env}=setup(t)
  let attempts=0
  p.albumAPI.upload=async(who,id,url)=>{
    assert.equal(who,env.owner)
    assert.equal(id,'pending-photo')
    assert.equal(url,'blob:sample')
    if(!attempts++)throw Error('OFFLINE')
    env.rows=[row(id,'pending')]
    return {id,status:'pending'}
  }
  await p.photo()
  p.albumAdd()
  await p.albumSample()
  await p.albumUpload()
  assert.ok(p.data.album.error)
  assert.equal(p.data.album.draft,'blob:sample')
  await p.albumUpload()
  assert.equal(env.calls.filter(r=>r.op==='prepare').length,1)
  assert.equal(p.data.album.groups[0].rows[0].status,'pending')
  assert.deepEqual(env.images,[])
  assert.deepEqual(p.data.albumDates,[])
  assert.ok(p.albumTimer)
  env.rows[0].status='approved'
  await p.albumRefresh()
  assert.deepEqual(env.images,[['pending-photo',true]])
  assert.deepEqual(p.data.albumDates,[first])
  assert.equal(p.data.album.groups[0].day,'月子第 3 天')
})

test('同日分组、翻页、按日筛选与大图切换，不取拒绝或清理中的照片',async t=>{
  const older='2026-03-29'
  const {p,env}=setup(t,{rows:[row('a'),row('b'),row('c','rejected'),row('d','deleting'),row('e','approved',older)]})
  await p.photo()
  await p.albumMore()
  assert.equal(p.data.album.groups.length,2)
  assert.deepEqual(p.data.album.groups.map(g=>g.rows.length),[4,1])
  assert.equal(p.data.album.groups[1].day,'')
  await p.albumView(event('c'))
  assert.equal(p.data.album.view,'grid')
  assert.deepEqual(env.images,[['a',true],['b',true],['e',true]])
  await p.albumView(event('a'))
  assert.equal(p.data.album.nextPhoto,'b')
  await p.albumView(event('b'))
  assert.equal(p.data.album.photoIndex,2)
  assert.equal(p.data.album.photoCount,2)
  assert.equal(p.data.album.photo.src,'blob:b-full')
  assert.ok(env.releases.includes('blob:a-full'))
  await p.albumBack()
  p.albumDatesOpen()
  await p.albumDay(event('',older))
  assert.equal(p.data.album.groups[0].rows[0].id,'e')
  assert.equal(p.data.album.next,'')
  assert.ok(env.releases.includes('blob:b-full'))
})

test('删除先确认、立即隐藏，失败可重试，撤回需二次确认',async t=>{
  const {p,env}=setup(t,{rows:[row('a'),row('b')]})
  await p.photo()
  await p.albumView(event('b'))
  p.albumRemove(event('b'))
  await env.confirm(false)
  assert.equal(env.rows.length,2)
  env.removeError=true
  p.albumRemove(event('b'))
  await env.confirm()
  assert.equal(p.data.album.groups.length,0)
  assert.equal(p.data.album.photo,null)
  assert.ok(env.releases.includes('blob:b-full'))
  assert.match(p.data.album.error,/清理/)
  env.removeError=false
  await p.albumRetryDelete()
  assert.equal(env.rows.length,1)
  assert.equal(env.calls.filter(e=>e.op==='revoke').length,0)
  p.albumManage()
  p.albumRevoke()
  await env.confirm()
  await env.confirm(false)
  assert.equal(env.rows.length,1)
  p.albumRevoke()
  await env.confirm()
  env.removeError=true
  await env.confirm()
  assert.deepEqual(p.data.albumDates,[])
  assert.equal(p.data.album.cleanup,true)
  env.removeError=false
  await p.albumRetryCleanup()
  assert.equal(env.rows.length,0)
  assert.equal(p.data.album.consent,false)
})

test('从记录、我的返回原页面，页面关闭后迟到的图立即释放',async t=>{
  const {p,env}=setup(t,{rows:[row('a')]})
  p.record()
  await p.openAlbum(first)
  assert.equal(p.data.album.date,first)
  let resolve
  p.albumAPI.image=()=>new Promise(r=>{resolve=r})
  const task=p.albumView(event('a'))
  p.hideAlbum()
  resolve('blob:late')
  await task
  assert.deepEqual(env.releases,['blob:a-thumb','blob:late'])
  assert.equal(p.data.album.photo,undefined)
  env.owner='sim-b'
  env.rows=[]
  await p.resumeAlbum()
  assert.equal(p.data.album.groups.length,0)
  p.albumBack()
  assert.equal(p.data.sheet,'record')
  assert.equal(env.journalRefresh,true)
  p.settings()
  await p.photo()
  p.albumBack()
  assert.equal(p.data.sheet,'settings')
})

test('相册选择器触发后台切换，只在同一账号恢复后使用所选照片',async t=>{
  const {p,env}=setup(t)
  await p.photo()
  p.albumAdd()
  p.albumPick()
  p.hideAlbum()
  await env.picker.success({tempFiles:[{tempFilePath:'blob:a'}]})
  assert.equal(p.data.album.draft,'')
  await p.resumeAlbum()
  assert.equal(p.data.album.draft,'blob:a')
  p.albumPick()
  p.hideAlbum()
  env.owner='sim-b'
  await p.resumeAlbum()
  await env.picker.success({tempFiles:[{tempFilePath:'blob:b'}]})
  assert.deepEqual(env.releases,['blob:a','blob:b'])
  assert.equal(p.data.album.draft,'')
  assert.match(p.data.album.error,/账号/)
  assert.equal(p.albumAccount,'')
})

test('设备模式使用实际适配器与模拟画布，待审不会展示，审核后可从新会话查看和清除',async t=>{
  const {p,env}=setup(t)
  let now=Date.parse('2026-04-02T16:01:00Z')
  const store=new Map()
  const fake={
    getStorageSync:key=>structuredClone(store.get(key)),
    setStorageSync:(key,value)=>store.set(key,structuredClone(value)),
    removeStorageSync:key=>store.delete(key),
    albumRaster:async()=>({full:'data:image/jpeg;base64,YQ==',thumb:'data:image/jpeg;base64,Yg=='})
  }
  p.albumAPI=createDevice(fake,()=>now)
  await p.photo()
  p.albumAdd()
  await p.albumConsent()
  await p.albumSample()
  await p.albumUpload()
  assert.equal(p.data.album.groups[0].rows[0].status,'pending')
  p.albumBack()
  now+=2000
  p.albumAPI=createDevice(fake,()=>now)
  await p.photo()
  assert.deepEqual(p.data.albumDates,[first])
  assert.match(p.data.album.groups[0].rows[0].src,/^data:image\/jpeg/)
  p.albumManage()
  p.albumRevoke()
  await env.confirm()
  await env.confirm()
  assert.equal(store.size,0)
})
