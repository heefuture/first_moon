'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {createImages}=require('../miniprogram/catalog/images')
const target={namespace:'sandbox',base:'cloud://test.bucket/moon-test'}
const apple={id:'apple',art:'apple',imageVersion:1,revision:1}
const pear={id:'pear',art:'pear',imageVersion:1,revision:1}
const tick=()=>new Promise(resolve=>setImmediate(resolve))

// Simulate both API-managed temporary files and persistent user storage.
function device(size=4000){
  const files=new Map(),calls=[]
  const fs={
    mkdirSync(){},
    readdirSync:dir=>Array.from(files.keys()).filter(path=>path.startsWith(dir)).map(path=>path.slice(dir.length)),
    statSync(path){return {size:files.get(path)}},
    copyFileSync(from,to){assert(files.has(from));files.set(to,files.get(from))},
    unlinkSync(path){assert(path.startsWith('wxfile://usr/moon-images-'));files.delete(path)}
  }
  const wx={getFileSystemManager:()=>fs,env:{USER_DATA_PATH:'wxfile://usr'},
    cloud:{async downloadFile(args){
      calls.push(args)
      const tempFilePath='wxfile://tmp_'+calls.length
      files.set(tempFilePath,size)
      return {tempFilePath}
    }}}
  return {wx,fs,calls,files,persisted:()=>Array.from(files.keys()).filter(p=>p.startsWith('wxfile://usr/moon-images-'))}
}

test('按需请求、合并重绘，重启和无关菜谱更新复用同版图片',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {wx,calls,files}=device()
  let changes=0
  const images=createImages({...target,wx,onChange:()=>changes++})
  images.setCatalog([apple,pear])
  assert.equal(calls.length,0)
  for(const m of [apple,apple,pear])assert.equal(images.resolve(m),'')
  assert.deepEqual(calls,[{fileID:target.base+'/apple/v1.png'},{fileID:target.base+'/pear/v1.png'}])
  await tick()
  t.mock.timers.tick(20)
  assert.equal(changes,1)
  const path=images.resolve(apple)
  assert.match(path,/\/apple\.v1\.png$/)
  images.dispose()
  const reboot=createImages({...target,wx})
  const edited={...apple,revision:2}
  reboot.setCatalog([edited])
  assert.equal(reboot.resolve(apple),'')
  assert.equal(reboot.resolve(edited),path)
  assert.equal(calls.length,2)
  const fresh={...edited,imageVersion:2}
  reboot.setCatalog([fresh])
  assert(!files.has(path))
  assert.equal(reboot.resolve(edited),'')
  assert.equal(reboot.resolve(fresh),'')
  await tick()
  assert.equal(calls.length,3)
  assert.match(reboot.resolve(fresh),/\/apple\.v2\.png$/)
})

test('限并发并取消旧队列，撤回后重发同名文件也拒绝迟到旧响应',async()=>{
  const waiting=[]
  const images=createImages({...target,download:()=>new Promise(resolve=>waiting.push(resolve))})
  const items=Array.from({length:24},(_,i)=>({...apple,id:'id-'+i,art:'fruit-'+i}))
  images.setCatalog(items)
  for(const item of items)images.resolve(item)
  assert.equal(waiting.length,4)
  images.setCatalog([])
  images.setCatalog([items[0]])
  images.resolve(items[0])
  waiting[0]('/stale.png')
  await tick()
  assert.equal(waiting.length,5)
  assert.equal(images.resolve(items[0]),'')
  waiting[4]('/new.png')
  await tick()
  assert.equal(images.resolve(items[0]),'/new.png')
  images.dispose()
  for(const finish of waiting.slice(1,4))finish('/stale.png')
  await tick()
  assert.equal(waiting.length,5)
  assert.equal(images.resolve(items[0]),'')
})

test('图片解码失败移除本机副本并避免死循环，刷新可重试，暂停清理图片',async()=>{
  const {wx,files,calls,persisted}=device()
  const images=createImages({...target,wx})
  images.setCatalog([apple,pear])
  images.resolve(apple);images.resolve(pear)
  await tick()
  const path=images.resolve(apple)
  images.fail('wxfile://usr/other.png')
  assert(files.has(path))
  images.fail(path)
  assert(!files.has(path))
  assert.equal(images.resolve(apple),'')
  assert.equal(calls.length,2)
  assert.equal(persisted().length,1)
  images.setCatalog([apple]);images.resolve(apple)
  await tick()
  assert.equal(calls.length,3)
  assert.equal(persisted().length,1)
  images.setCatalog([])
  assert.equal(images.resolve(apple),'')
  assert.equal(persisted().length,0)
})

test('目录以外的菜图、错误版号、非法地址不得下载或显示',async()=>{
  const bad=[{...apple,id:'x',art:'../a'},{...apple,id:'y',imageVersion:-1},{...apple,id:'z',art:'a/b'}]
  const {wx,calls}=device()
  const images=createImages({...target,wx})
  images.setCatalog([apple,...bad])
  for(const m of [...bad,pear,{...apple,art:'pear'},{...apple,imageVersion:2},null])assert.equal(images.resolve(m),'')
  for(const base of ['https://host/moon-test','cloud://test.bucket/other','cloud://test.bucket/moon-test/..']){
    const other=createImages({...target,wx,base})
    other.setCatalog([apple])
    assert.equal(other.resolve(apple),'')
  }
  assert.equal(calls.length,0)
  const remote=createImages({...target,download:async()=>'https://host/private.png'})
  remote.setCatalog([apple]);remote.resolve(apple)
  await tick()
  assert.equal(remote.resolve(apple),'')
})

test('网断、文件过大或本机空间不足均可降级，缓存按环境和渠道隔离',async()=>{
  const {wx,fs,calls,persisted}=device()
  const first=createImages({...target,wx})
  first.setCatalog([apple]);first.resolve(apple)
  await tick()
  assert.equal(persisted().length,1)
  fs.copyFileSync=()=>{throw Error('DISK_FULL')}
  const second=createImages({...target,namespace:'another',wx})
  second.setCatalog([apple])
  assert.equal(second.resolve(apple),'')
  await tick()
  assert.equal(second.resolve(apple),'wxfile://tmp_2')
  assert.equal(calls.length,2)
  const offline=createImages({...target,base:'cloud://other.bucket/moon-test',wx,download:async()=>{throw Error('OFFLINE')}})
  offline.setCatalog([apple]);offline.resolve(apple)
  await tick()
  assert.equal(offline.resolve(apple),'')
  assert.equal(persisted().length,1)
  const oversized=device(512*1024+1)
  const large=createImages({...target,wx:oversized.wx})
  large.setCatalog([apple]);large.resolve(apple)
  await tick()
  assert.equal(large.resolve(apple),'')
  assert.equal(oversized.persisted().length,0)
})

test('磁盘文件数和总容量有限，淘汰时本次会话不重复下载',async()=>{
  for(const [count,size,limit] of [[165,200,160],[12,512*1024,8]]){
    const {wx,calls,persisted}=device(size)
    const images=createImages({...target,wx})
    const items=Array.from({length:count},(_,i)=>({...apple,id:'food-'+i,art:'food-'+i}))
    images.setCatalog(items)
    for(const item of items)images.resolve(item)
    await tick()
    assert.equal(persisted().length,limit)
    assert(items.every(item=>images.resolve(item)))
    assert.equal(calls.length,count)
  }
})
