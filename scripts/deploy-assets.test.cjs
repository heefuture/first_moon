'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const os=require('node:os')
const fs=require('node:fs')
const {createHash}=require('node:crypto')
const {crc32}=require('node:zlib')
const {catalog}=require('../planner/season')
const {initial,next}=require('../staging/releases')
const {project}=require('./cloud-project.cjs')
const {makeBundle,canonicalDigest,createBucket}=require('./deploy-assets.cjs')

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
// Single-pixel test fixtures with no dependency on private artwork.
const red=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC','base64')
const blue=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgYPgPAAEDAQBdlO9aAAAAAElFTkSuQmCC','base64')
const start=initial(catalog)
const sample={...start,items:start.items.slice(0,1)}
const mock={readImage:()=>red}
const image=makeBundle(sample,mock).images[0]

function setup(t){
  const tmp=fs.realpathSync(os.tmpdir())
  const root=fs.mkdtempSync(path.join(tmp,'moon-deploy-images-'))
  t.after(()=>{
    assert(path.dirname(root)===tmp&&path.basename(root).startsWith('moon-deploy-images-')&&!fs.lstatSync(root).isSymbolicLink())
    fs.rmSync(root,{recursive:true,force:true})
  })
  const dir=path.join(root,'bucket')
  return {root,dir,bucket:createBucket(dir)}
}

test('发布包只含公开字段，按图片版本去重，撤回与暂停不读取已隐藏的配图',()=>{
  const source=structuredClone(start)
  source.items[2].art=source.items[1].art
  const removed=next(source,'remove',{id:source.items[0].id})
  const reads=[]
  const bundle=makeBundle({...removed,audit:{note:'内部备注'}},{readImage:(key,version)=>{
    reads.push([key,version])
    return red
  }})
  assert.equal(bundle.snapshot.items.length,149)
  assert.equal(bundle.images.length,148)
  assert.equal(reads.length,148)
  assert(reads.every(([k,v])=>k!==source.items[0].art&&v===1))
  assert(!bundle.sql.includes('内部备注'))
  assert.equal(bundle.snapshot.audit,undefined)
  assert.equal(bundle.images[0].sha256,hash(red))
  assert.equal(bundle.images[0].key,'moon-test/'+source.items[1].art+'/v1.png')
  assert.equal(bundle.images[0].placeholder,false)
  const pause=makeBundle(next(removed,'pause'))
  assert.deepEqual(pause.images,[])
  assert.deepEqual(pause.snapshot.items,[])
  const pkg=project('database',removed,{appid:'wx0000000000000000',env:'sandbox',bucket:'test-files'})
  const files=Object.fromEntries(['index.js','package.json','dispatch.js','contract.js']
    .map(key=>[key,hash(pkg['cloudfunctions/moonCatalog/'+key])]))
  assert.equal(bundle.functionDigest,canonicalDigest(files))
  assert.equal(bundle.sql,pkg['data/active.sql'])
})

test('JSONB 对象键顺序不改变摘要，内容、图片或步骤顺序有变更则摘要变化',()=>{
  const reverse=object=>Object.fromEntries(Object.entries(object).reverse())
  const sorted=reverse({...start,items:start.items.map(reverse)})
  const result=makeBundle(start,mock)
  assert.equal(result.digest,makeBundle(sorted,mock).digest)
  assert.notEqual(result.digest,makeBundle(start,{readImage:()=>blue}).digest)
  const changed=structuredClone(sorted)
  changed.items[0].steps.reverse()
  assert.notEqual(result.digest,makeBundle(changed,mock).digest)
  assert.notEqual(result.digest,makeBundle({...sorted,generation:2,releaseId:'menu-r2'},mock).digest)
  sorted.items[0].title='其他标题'
  assert.notEqual(result.digest,makeBundle(sorted,mock).digest)
})

test('纯源码模拟只允许内置 v1 图缺失时使用占位图，不能替代上传图和新版本',()=>{
  const opt={readImage:()=>null,allowPlaceholder:true}
  assert.throws(()=>makeBundle(sample,{readImage:()=>null}),/缺少/)
  const full=makeBundle(start,opt)
  assert.equal(full.images.length,150)
  assert(full.images.every(i=>i.placeholder&&i.sha256===hash(i.bytes)))
  for(const data of [{art:'upload-'+'a'.repeat(56)},{art:'new-local-art'},{imageVersion:2}]){
    assert.throws(()=>makeBundle({...sample,items:[{...sample.items[0],...data}]},opt),/缺少/)
  }
  assert.throws(()=>makeBundle(sample,{...opt,readImage:()=>{throw Error('/private/input.png')}}),e=>!e.message.includes('/private'))
})

test('拒绝伪装、超限、截断、CRC 错误或像素流不完整的 PNG',()=>{
  const corrupt=Buffer.from(red)
  corrupt[18]^=1
  const wider=Buffer.from(red)
  wider.writeUInt32BE(2,16)
  wider.writeUInt32BE(crc32(wider.subarray(12,29)),29)
  for(const bytes of ['PNG',Buffer.alloc(10),Buffer.alloc(512*1024+1),red.subarray(0,-1),
    Buffer.concat([red,blue]),corrupt,wider]){
    assert.throws(()=>makeBundle(sample,{allowPlaceholder:true,readImage:()=>bytes}),/损坏/)
  }
})

test('模拟图片桶可重试、可重启，不覆盖旧内容，不接受路径或摘要伪造',t=>{
  const {dir,bucket}=setup(t)
  assert.equal(bucket.get(image.art,image.version),null)
  assert(!fs.existsSync(dir))
  assert.equal(bucket.put(image),true)
  assert.equal(bucket.put(image),false)
  assert.deepEqual(createBucket(dir).get(image.art,image.version),red)
  assert.throws(()=>bucket.put({...image,bytes:blue}),/校验/)
  assert.throws(()=>bucket.put({...image,bytes:blue,sha256:hash(blue)}),/覆盖/)
  assert.throws(()=>bucket.put({...image,key:'../outside'}),/路径/)
  for(const art of ['a/b','a\\b','..','con','nul','name:stream','name.','a'.repeat(65)]){
    assert.throws(()=>bucket.get(art,1),/标识/)
  }
  for(const version of [0,-1,'../file',1.2,Number.MAX_VALUE]){
    assert.throws(()=>bucket.get(image.art,version),/版本/)
  }
  assert.deepEqual(bucket.get(image.art,1),red)
  const dest=path.join(dir,image.key)
  fs.writeFileSync(dest,red.subarray(0,-1))
  assert.throws(()=>bucket.get(image.art,1),/损坏/)
  assert.throws(()=>bucket.put(image),/损坏/)
})

test('不支持硬链接的目录仍可独占写入，冲突时保留原图',t=>{
  const {bucket}=setup(t)
  t.mock.method(fs,'linkSync',()=>{throw Object.assign(Error('disabled'),{code:'EPERM'})})
  assert.equal(bucket.put(image),true)
  assert.throws(()=>bucket.put({...image,bytes:blue,sha256:hash(blue)}),/覆盖/)
  assert.deepEqual(bucket.get(image.art,1),red)
})

test('模拟桶拒绝目录链接和多重硬链接，即使已有文件内容完全相同',t=>{
  const {dir,bucket,root}=setup(t)
  bucket.put(image)
  const linked=path.join(root,'other')
  try{fs.symlinkSync(dir,linked,'junction')}catch(e){
    if(['EPERM','EACCES','ENOTSUP'].includes(e.code))return t.skip('系统不支持创建测试目录链接')
    throw e
  }
  const bad=createBucket(linked)
  assert.throws(()=>bad.get(image.art,1),/链接/)
  assert.throws(()=>bad.put(image),/链接/)
  try{fs.linkSync(path.join(dir,image.key),path.join(root,'other.png'))}catch(e){
    if(['EPERM','EACCES','ENOTSUP'].includes(e.code))return t.skip('文件系统不支持测试硬链接')
    throw e
  }
  assert.throws(()=>bucket.put(image),/链接/)
  assert.throws(()=>bucket.get(image.art,1),/链接/)
})
