'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const {testPool}=require('./pg-test.cjs')
const {install,createAlbum}=require('./album-pg.cjs')
const {normalize}=require('./album-images.cjs')
const {loadSharp,MAX_BYTES}=require('./ops-art.cjs')
const sharp=loadSharp()

// All tests use synthetic pixels. No source images or local user accounts.
const pixels=(color='#b1704e',width=12,height=8)=>sharp({create:{width,height,channels:3,background:color}})
const png=pixels().png().toBuffer()
const now=Date.parse('2026-05-01T15:59:59Z')
async function user(album,owner){
  const status=()=>album.call(owner,{op:'status'})
  const {account}=await status()
  assert.match(account,/^[a-f0-9]{64}$/)
  const call=(op,extra={},bytes)=>album.call(owner,{op,account,...extra},bytes)
  const confirm=(id,bytes)=>call('confirm',{id},bytes)
  const upload=async()=>{
    const {id}=await call('prepare')
    const record=await confirm(id,await png)
    assert.equal(record.status,'pending')
    return id
  }
  return {status,account,call,confirm,upload,image:(id,thumb)=>album.image(owner,id,thumb)}
}
async function setup(t,options={}){
  const pool=await testPool(t)
  await install(pool)
  let time=now
  const album=createAlbum(pool,{clock:()=>time,...options})
  const a=await user(album,'work:demo-a')
  const b=await user(album,'work:demo-b')
  return {a,b,album,pool,tick:(ms=1000)=>{time+=ms}}
}
const err=error=>({error})

test('相册迁移幂等，默认不授权，拒绝冒名、存储路径、审核结果和未识别的输入',async t=>{
  const {a,b,album,pool}=await setup(t)
  await install(pool)
  const {rows}=await pool.query("SELECT relrowsecurity,NOT EXISTS(SELECT FROM aclexplode(relacl) WHERE grantee=0) AS restricted "+
    "FROM pg_class WHERE oid IN ('moon_album.media'::regclass,'moon_album.accounts'::regclass)")
  assert.equal(rows.length,2)
  assert.ok(rows.every(x=>x.relrowsecurity&&x.restricted))
  assert.deepEqual(await a.status(),{account:a.account,consent:false,count:0,dates:[],cleanup:0})
  for(const owner of [null,undefined,' ','',[],{}]){
    assert.deepEqual(await album.call(owner,{op:'status'}),err('UNAUTHORIZED'))
  }
  assert.deepEqual(await a.call('prepare'),err('CONSENT_REQUIRED'))
  assert.deepEqual(await a.call('list'),err('CONSENT_REQUIRED'))
  assert.deepEqual(await b.call('consent',{account:a.account}),err('ACCOUNT_CHANGED'))
  for(const event of [
    null,[],{op:'status',userId:'work:demo-b'},{op:'consent',account:a.account,owner:'work:demo-b'},
    {op:'prepare',account:a.account,path:'arbitrary'},{op:'prepare',account:a.account,status:'approved'},
    {op:'list',account:a.account,cursor:'bad'},{op:'list',account:a.account,date:'2026-02-30'},
    {op:'approve',account:a.account},{op:'confirm',id:'arbitrary',account:a.account},
    {op:'remove',account:a.account,id:'../private.jpg'},{op:'revoke',account:a.account,other:true}
  ])assert.deepEqual(await album.call('work:demo-a',event),err('INVALID_REQUEST'))
  assert.deepEqual(await a.call('consent',{},await png),err('INVALID_REQUEST'))
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM moon_album.accounts')).rows[0].n,0)
})

test('只接收静态可解码 PNG、JPEG、WebP，旋转后清除 EXIF，不保留上传容器',async()=>{
  for(const format of ['jpeg','png','webp']){
    const original=await pixels('#5472d4',2000,1000).withMetadata({orientation:6})[format]().toBuffer()
    assert.equal((await sharp(original).metadata()).orientation,6)
    const {photo,thumb}=await normalize(original)
    for(const [bytes,size] of [[photo,1600],[thumb,320]]){
      const m=await sharp(bytes).metadata()
      assert.equal(m.format,'jpeg')
      assert.equal(m.height,size)
      assert.equal(m.width,size/2)
      for(const key of ['orientation','exif','xmp','iptc','icc'])assert.equal(m[key],undefined)
    }
  }
  const image=await png
  const apng=Buffer.concat([image.subarray(0,8),Buffer.alloc(4),Buffer.from('acTL'),Buffer.alloc(4),image.subarray(8)])
  const gif=await pixels().gif().toBuffer()
  const animated=await sharp(Buffer.alloc(2*2*3),{raw:{width:2,height:2,channels:3,pageHeight:1}}).webp().toBuffer()
  const wide=await pixels('#353535',10001,1).png().toBuffer()
  const oversize=Buffer.alloc(MAX_BYTES+1)
  image.copy(oversize)
  for(const data of [null,'not bytes',Buffer.alloc(0),Buffer.from('<svg/>'),image.subarray(0,10),gif,apng,wide,oversize]){
    assert.equal(await normalize(data),null)
  }
  // Exercise an ANIM chunk independently of the installed encoder's ability
  // to collapse identical frames into a static file.
  const bad=Buffer.concat([animated,Buffer.from('ANIM'),Buffer.alloc(4)])
  bad.writeUInt32LE(bad.length-8,4)
  assert.equal(await normalize(bad),null)
})

test('上传单绑定账号与环境，按确认时北京时间归档，待审及他人不可读，确认不能覆盖已上传内容',async t=>{
  const {a,b,album,pool,tick}=await setup(t)
  const lab=await user(album,'lab:demo-a')
  for(const u of [a,b,lab])assert.deepEqual(await u.call('consent'),{ok:true})
  const {id}=await a.call('prepare')
  for(const other of [b,lab]){
    assert.deepEqual(await other.confirm(id,await png),err('NOT_FOUND'))
    assert.deepEqual(await other.call('remove',{id}),err('NOT_FOUND'))
  }
  assert.deepEqual(await a.confirm(id,Buffer.from('bad')),err('INVALID_IMAGE'))
  tick()
  assert.deepEqual(await a.confirm(id,await png),{id,status:'pending'})
  assert.equal(await a.image(id),null)
  assert.equal(await a.image(id,true),null)
  assert.deepEqual((await a.status()).dates,[])
  const duplicate=await a.confirm(id,await pixels('#233412').png().toBuffer())
  assert.equal(duplicate.status,'pending')
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM moon_album.media')).rows[0].n,1)
  tick()
  assert.deepEqual((await a.status()).dates,['2026-05-02'])
  assert.equal((await a.status()).count,1)
  assert.deepEqual((await a.call('list')).items,[{id,status:'approved',createdAt:now+1000,date:'2026-05-02'}])
  const expected=await normalize(await png)
  assert((await a.image(id)).equals(expected.photo))
  assert((await a.image(id,true)).equals(expected.thumb))
  assert.equal((await a.confirm(id,await png)).status,'approved')
  assert.equal(await album.image(null,id),null)
  assert.equal(await album.image('work:demo-a',id,'true'),null)
  for(const other of [b,lab]){
    assert.equal(await other.image(id),null)
    assert.equal(await other.image(id,true),null)
    assert.deepEqual(await other.call('list'),{items:[],next:''})
    assert.deepEqual(await other.call('remove',{id}),err('NOT_FOUND'))
  }
  assert.deepEqual(await a.call('remove',{id}),{ok:true})
  assert.equal(await a.image(id),null)
})

test('同时确认只生成一个审核任务，待审核不可取图，拒绝及迟到回调不保留文件',async t=>{
  const tasks=new Set()
  const {a,album,pool,tick}=await setup(t,{decide:task=>{tasks.add(task);return null}})
  await a.call('consent')
  const {id}=await a.call('prepare'),bytes=await png
  const calls=await Promise.all(Array.from({length:4},()=>a.confirm(id,bytes)))
  assert.ok(calls.every(row=>row.status==='pending'))
  tick()
  await a.status();await a.call('list')
  assert.equal(tasks.size,1)
  const [task]=tasks
  assert.equal(await album.complete('0'.repeat(32),'approved'),false)
  assert.equal(await album.complete(task,'invalid'),false)
  assert.equal(await album.complete(task,'rejected'),true)
  assert.equal(await album.complete(task,'approved'),false)
  assert.equal((await a.call('list')).items[0].status,'rejected')
  assert.equal(await a.image(id),null)
  const {rows}=await pool.query('SELECT photo,thumb,task FROM moon_album.media')
  assert.deepEqual(rows,[{photo:null,thumb:null,task:null}])
  const second=await a.upload()
  tick()
  await a.status()
  const later=[...tasks][1]
  assert.deepEqual(await a.call('remove',{id:second}),{ok:true})
  assert.equal(await album.complete(later,'approved'),false)
  assert.equal(await a.image(second),null)
})

test('同一毫秒多张照片按时间与 ID 双游标翻页，不重复、不漏项，可按日过滤',async t=>{
  const {a,tick}=await setup(t)
  await a.call('consent')
  const ids=[]
  for(let i=0;i<14;i++)ids.push(await a.upload())
  tick()
  const newest=await a.upload()
  tick()
  const first=await a.call('list')
  assert.equal(first.items.length,12)
  assert.ok(first.next)
  const last=await a.call('list',{cursor:first.next})
  assert.equal(last.next,'')
  assert.deepEqual([...first.items,...last.items].map(m=>m.id),[newest,...ids.sort().reverse()])
  assert.deepEqual((await a.call('list',{date:'2026-05-02'})).items.map(m=>m.id),[newest])
  assert.deepEqual((await a.status()).dates,['2026-05-02','2026-05-01'])
  assert.equal((await a.status()).count,15)
})

test('删除清理失败时先关闭预览，重试可恢复，整册撤回含未完成上传和迟到审核，其他账号不受影响',async t=>{
  let fail=true
  const {a,b,album,pool,tick}=await setup(t,{beforeCleanup:()=>{if(fail)throw Error('simulated')}})
  await a.call('consent');await b.call('consent')
  const first=await a.upload(),other=await b.upload()
  tick()
  await album.sweep()
  assert.ok(await a.image(first))
  assert.deepEqual(await a.call('remove',{id:first}),err('CLEANUP'))
  assert.deepEqual(await a.status(),{account:a.account,consent:true,count:0,dates:[],cleanup:0})
  assert.equal((await a.call('list')).items[0].status,'deleting')
  assert.equal(await a.image(first),null)
  assert.equal(await a.image(first,true),null)
  fail=false
  assert.deepEqual(await a.call('remove',{id:first}),{ok:true})
  const approved=await a.upload()
  tick()
  await a.status()
  const pending=await a.upload(),{id}=await a.call('prepare')
  const task=(await pool.query("SELECT task FROM moon_album.media WHERE status='pending'")).rows[0].task
  fail=true
  assert.deepEqual(await a.call('revoke'),err('CLEANUP'))
  assert.deepEqual(await a.status(),{account:a.account,consent:false,count:0,dates:[],cleanup:3})
  assert.deepEqual(await a.call('prepare'),err('CONSENT_REQUIRED'))
  assert.deepEqual(await a.confirm(id,await png),err('CONSENT_REQUIRED'))
  assert.deepEqual(await a.call('list'),err('CONSENT_REQUIRED'))
  assert.deepEqual(await a.call('consent'),err('CLEANUP'))
  assert.equal(await album.complete(task,'approved'),false)
  assert.equal(await a.image(pending),null)
  assert.equal(await a.image(approved),null)
  assert.equal((await album.sweep()).cleaned,0)
  fail=false
  assert.equal((await album.sweep()).cleaned,3)
  assert.equal((await a.status()).cleanup,0)
  assert.deepEqual(await a.call('revoke'),{ok:true})
  assert.deepEqual(await a.call('consent'),{ok:true})
  assert.deepEqual(await a.call('list'),{items:[],next:''})
  assert.deepEqual(await a.confirm(id,await png),err('NOT_FOUND'))
  assert.ok(await b.image(other))
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM moon_album.media')).rows[0].n,1)
})

test('10 分钟上传单到期后拒绝补传，批量过期清理，仅按本人统计配额',async t=>{
  const {a,b,album,tick}=await setup(t)
  await a.call('consent');await b.call('consent')
  const {id}=await a.call('prepare')
  tick(600000)
  assert.deepEqual(await a.confirm(id,await png),err('EXPIRED'))
  const rows=await Promise.all(Array.from({length:121},()=>a.call('prepare')))
  assert.equal(rows.filter(row=>row.error==='QUOTA').length,1)
  assert.equal(rows.filter(row=>row.id).length,120)
  assert.ok((await b.call('prepare')).id)
  tick(600000)
  assert.equal((await album.sweep()).expired,121)
  assert.ok((await a.call('prepare')).id)
})
