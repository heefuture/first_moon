'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {randomBytes}=require('node:crypto')
const {prepare,writeNew}=require('./cloud-project.cjs')
const {createVersions}=require('./ops-versions.cjs')
const {loadSharp}=require('./ops-art.cjs')
const settings={env:'sandbox',bucket:'test-files',appid:'wx0000000000000000'}
// One-pixel fixtures; neither the source-only checkout nor the test needs real artwork.
const plate=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC','base64')
const photo=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgYPgPAAEDAQBdlO9aAAAAAElFTkSuQmCC','base64')
const artKey=n=>'upload-'+String(n).padStart(56,'0')
function exportedSnapshot(files,mode){
  if(mode==='local')return JSON.parse(files['data/active.json'])
  assert(!Object.hasOwn(files,'data/active.json'))
  const parts=files['data/active.sql'].split('$moon_json$')
  assert.equal(parts.length,3)
  return JSON.parse(parts[1])
}
function setup(t){
  const tmp=path.resolve(os.tmpdir())
  const root=fs.mkdtempSync(path.join(tmp,'moon-cloud-export-'))
  t.after(()=>{
    assert.equal(path.dirname(root),tmp)
    assert(path.basename(root).startsWith('moon-cloud-export-')&&!fs.lstatSync(root).isSymbolicLink())
    fs.rmSync(root,{recursive:true,force:true})
  })
  const ops=createVersions(path.join(root,'archive'))
  const first=ops.latest()
  function put(name,data){
    const file=path.join(root,name)
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,data)
  }
  for(const group of ['icons','portraits','spot'])fs.mkdirSync(path.join(root,'miniprogram/assets',group),{recursive:true})
  for(const m of first.items)put('miniprogram/plates/'+m.art+'.png',plate)
  const version=(key,v,bytes)=>put('design/food/versions/'+key+'/v'+v+'.png',bytes)
  const exportFiles=(mode,snapshot)=>prepare(mode,snapshot,settings,root)
  return {first,ops,root,version,put,exportFiles}
}

test('已发布 v1 覆盖旧图，缺省图仍可用，换图后离线与云端运行时均读到准确版本',async t=>{
  const {ops,root,first,version,exportFiles}=setup(t)
  const old=first.items[1]
  version(old.art,1,photo)
  const fresh={...old,id:'new-dish',art:artKey(1)}
  const audit={actor:'审核人',note:'仅在工作台查看',at:'2026-12-01T12:00:00Z',recipeId:fresh.id,recipeVersion:1}
  version(fresh.art,1,photo)
  const v2=ops.commit('publish',{expect:1,item:fresh,audit})
  const changed={...fresh,art:artKey(2)}
  version(changed.art,2,photo)
  const v3=ops.commit('publish',{expect:2,item:changed,audit:{...audit,recipeVersion:2}})
  const entry=v3.items.at(-1)
  const key='moon-test/'+changed.art+'/v2.png'
  for(const mode of ['local','database']){
    const files=await exportFiles(mode,{...v3,audit})
    assert.deepEqual(files['storage/moon-test/'+old.art+'/v1.png'],photo)
    assert.deepEqual(files['storage/moon-test/steam-apple/v1.png'],plate)
    assert.deepEqual(files['storage/'+key],photo)
    assert(JSON.parse(files['data/images.json']).includes(key))
    assert(!Object.keys(files).some(f=>f.includes(fresh.art)))
    const release=exportedSnapshot(files,mode)
    assert.deepEqual(release,v3)
    assert(!JSON.stringify(release).includes(audit.note))
    const dest=path.join(root,mode)
    writeNew(dest,files)
    const config=require(path.join(dest,'miniprogram/catalog/config.js'))
    const {connect}=require(path.join(dest,'miniprogram/catalog/runtime.js'))
    const requested=[]
    const wx={cloud:{init(){},async downloadFile({fileID}){
      requested.push(fileID)
      return {tempFilePath:'wxfile://tmp/image.png'}
    }}}
    const {images}=connect(wx,config)
    images.setCatalog([entry])
    images.resolve(entry)
    await new Promise(resolve=>setImmediate(resolve))
    if(mode==='local'){
      const relative=images.resolve(entry)
      assert.equal(relative,'/plates/'+changed.art+'.png')
      assert.deepEqual(fs.readFileSync(path.join(dest,'miniprogram',relative)),photo)
      assert(!files['miniprogram/catalog/sample.js'].includes(audit.note))
      assert.deepEqual(requested,[])
    }else{
      assert.deepEqual(requested,['cloud://sandbox.test-files/'+key])
      assert(!files['miniprogram/plates/'+changed.art+'.png'])
    }
    images.dispose()
  }
  const rolled=ops.commit('rollback',{expect:3,target:v2.generation})
  const local=await exportFiles('local',rolled)
  assert.deepEqual(local['storage/moon-test/'+fresh.art+'/v1.png'],photo)
  assert(!local['storage/'+key])
  const removed=ops.commit('remove',{expect:4,id:fresh.id})
  const paused=ops.commit('pause',{expect:5})
  for(const mode of ['local','database']){
    const files=await exportFiles(mode,removed)
    assert(!Object.keys(files).some(f=>f.includes(fresh.art)))
    const release=exportedSnapshot(files,mode)
    assert(!JSON.stringify(release).includes(fresh.art))
    assert.deepEqual(release.blocked,[fresh.id])
    const empty=await exportFiles(mode,paused)
    assert.deepEqual(JSON.parse(empty['data/images.json']),[])
    assert.deepEqual(exportedSnapshot(empty,mode).items,[])
    assert(!Object.keys(empty).some(f=>f.startsWith('storage/')))
  }
})

test('上传图和换图缺少准确版本时不能借用其他版本或同名旧图',async t=>{
  const {first,exportFiles,put,version}=setup(t)
  const row=first.items[1]
  row.art=artKey(1)
  put('miniprogram/plates/'+row.art+'.png',plate)
  version(row.art,3,photo)
  for(const v of [1,2]){
    row.imageVersion=v
    for(const mode of ['local','database'])await assert.rejects(exportFiles(mode,first),/ENOENT/)
  }
})

test('离线包超过预算时只压缩本地预览图，两个存储包保留原始版本字节',async t=>{
  let sharp
  try{sharp=loadSharp()}catch(e){
    assert.match(e.message,/npm install/)
    return t.skip('需要 sharp 才能验证压缩')
  }
  const {first,version,exportFiles}=setup(t)
  const image=await sharp(randomBytes(400*400*3),{raw:{width:400,height:400,channels:3}}).png().toBuffer()
  for(const m of first.items.slice(0,4)){
    m.imageVersion=2
    version(m.art,2,image)
  }
  const files=await exportFiles('local',first)
  const size=Object.entries(files).filter(([k])=>k.startsWith('miniprogram/')).reduce((n,[,v])=>n+Buffer.byteLength(v),0)
  assert(size<=1536*1024)
  const key=first.items[0].art
  const thumb=files['miniprogram/plates/'+key+'.png']
  assert.equal((await sharp(thumb).metadata()).width,112)
  const file='storage/moon-test/'+key+'/v2.png'
  assert.deepEqual(files[file],image)
  assert.deepEqual((await exportFiles('database',first))[file],image)
})
