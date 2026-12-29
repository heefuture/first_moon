'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {createArt,loadSharp,MAX_BYTES}=require('./ops-art.cjs')
let sharp
try{sharp=loadSharp()}catch(e){assert.match(e.message,/npm install/)}
const codec=sharp?{}:{skip:'需要 sharp 才能验证图片编码'}
const image=(background='#f7ab63',width=800,height=480)=>sharp({create:{width,height,channels:4,background}})
function setup(t){
  const tmp=path.resolve(os.tmpdir())
  const root=fs.mkdtempSync(path.join(tmp,'moon-art-'))
  t.after(()=>{
    assert.equal(path.dirname(root),tmp)
    assert(path.basename(root).startsWith('moon-art-')&&fs.lstatSync(root).isDirectory())
    fs.rmSync(root,{recursive:true,force:true})
  })
  const dir=path.join(root,'uploads')
  return {dir,root,dest:path.join(root,'publish'),art:createArt({dir})}
}

test('上传不保留 EXIF 与源文件，按方向旋转，同时生成 400 像素详情图和方形缩略图',codec,async t=>{
  const {art,dir}=setup(t)
  const photo=await image().withMetadata({orientation:6}).jpeg().toBuffer()
  assert.equal((await sharp(photo).metadata()).orientation,6)
  const r=await art.put(photo)
  assert.match(r.key,/^upload-[a-f0-9]{56}$/)
  assert.deepEqual([r.width,r.height],[240,400])
  const big=art.get(r.key),small=art.get(r.key,true)
  const meta=await sharp(big).metadata(),thumb=await sharp(small).metadata()
  assert.deepEqual([meta.width,meta.height,meta.format],[240,400,'png'])
  assert.deepEqual([thumb.width,thumb.height,thumb.format],[112,112,'png'])
  assert(!meta.exif&&!meta.icc&&!meta.xmp&&!meta.orientation&&!thumb.exif)
  assert.equal(r.bytes,big.length)
  assert(big.length<=512*1024)
  assert.equal(fs.readdirSync(dir).length,2)
  assert.deepEqual(await art.put(photo),r)
  assert.deepEqual(art.keys(),[r.key])
})

test('不同工作目录的图稿互不可见，PNG 和 WebP 均可使用，透明区域可保留',codec,async t=>{
  const {art,root}=setup(t)
  const demo=createArt({dir:path.join(root,'demo')})
  const png=await image('#ff996699').png().toBuffer()
  const webp=await image('#551122').webp().toBuffer()
  const [{key:a},{key:b}]=await Promise.all([art.put(png),demo.put(webp)])
  assert.notEqual(a,b)
  assert.deepEqual(art.keys(),[a])
  assert.deepEqual(demo.keys(),[b])
  assert.equal(art.get(b),null)
  assert.equal(demo.get(a,true),null)
  assert.equal((await sharp(art.get(a)).metadata()).hasAlpha,true)
  assert.equal((await sharp(demo.get(b)).metadata()).format,'png')
  await assert.rejects(art.put(await image('#00000000').png().toBuffer()),/透明/)
})

test('回绝伪装的格式、空文件、超限、损坏数据、动画与超长边',codec,async t=>{
  const {art,dir}=setup(t)
  const png=await image().png().toBuffer()
  const apng=Buffer.concat([png.subarray(0,33),Buffer.from('000000006163544c00000000','hex'),png.subarray(33)])
  for(const bad of [Buffer.alloc(0),Buffer.from('<svg></svg>'),Buffer.from('GIF89a'),Buffer.from('ffd8ff','hex'),
    Buffer.alloc(MAX_BYTES+1),png.subarray(0,png.length-10),apng,await image('#ff7744',10001,1).png().toBuffer()]){
    await assert.rejects(art.put(bad))
  }
  assert.deepEqual(art.keys(),[])
  assert(!fs.existsSync(dir))
})

test('图片版本只允许重放同一内容，不可覆盖，源图被改动会阻断发布',codec,async t=>{
  const {art,dir,dest}=setup(t)
  const a=await art.put(await image().png().toBuffer())
  const b=await art.put(await image('#123456').png().toBuffer())
  const file=art.materialize(a.key,2,dest)
  assert.equal(file,path.join(dest,a.key,'v2.png'))
  assert.deepEqual(fs.readFileSync(file),art.get(a.key))
  assert.equal(art.materialize(a.key,2,dest),file)
  fs.writeFileSync(file,art.get(b.key))
  assert.throws(()=>art.materialize(a.key,2,dest),/不能覆盖/)
  assert.deepEqual(fs.readFileSync(file),art.get(b.key))
  fs.writeFileSync(path.join(dir,a.key+'.png'),art.get(b.key))
  assert.throws(()=>art.materialize(a.key,3,dest),/改变/)
  assert.throws(()=>art.get(a.key,true),/改变/)
  assert(!fs.existsSync(path.join(dest,a.key,'v3.png')))
})

test('静态菜图保留本机回退，非法名称和版本不会访问额外目录',t=>{
  const {art,dest}=setup(t)
  const file=path.resolve(__dirname,'../design/food/images/steam-apple.png')
  if(fs.existsSync(file))assert.deepEqual(art.get('steam-apple'),fs.readFileSync(file))
  for(const key of ['..','../apple','bad.png','x\\f','%2f','C:\\file','nul','a'.repeat(65),null,{}]){
    assert.equal(art.get(key),null)
    assert.throws(()=>art.materialize(key,1,dest))
  }
  for(const n of [0,-1,'12','../outside',1.1,Number.MAX_VALUE]){
    assert.throws(()=>art.materialize('steam-apple',n,dest))
  }
  assert(!fs.existsSync(dest))
})

test('忽略目录链接指向的文件，拒绝向链接目标发布图片',codec,async t=>{
  const {art,dir,root,dest}=setup(t)
  const {key}=await art.put(await image().png().toBuffer())
  const linked=path.join(root,'linked')
  try{fs.symlinkSync(dir,linked,'junction')}catch(e){
    if(['EPERM','EACCES','ENOTSUP'].includes(e.code))return t.skip('文件系统不支持创建测试目录链接')
    throw e
  }
  const other=createArt({dir:linked})
  assert.throws(()=>other.keys(),/链接/)
  assert.throws(()=>other.get(key),/链接/)
  fs.mkdirSync(dest)
  fs.symlinkSync(dir,path.join(dest,key),'junction')
  assert.throws(()=>art.materialize(key,1,dest),/链接/)
  assert(!fs.existsSync(path.join(dir,'v1.png')))
})
