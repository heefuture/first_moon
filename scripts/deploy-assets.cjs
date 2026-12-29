'use strict'

const fs=require('node:fs')
const path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {crc32,inflateSync}=require('node:zlib')
const {publicSnapshot,catalogSql}=require('./pg-export.cjs')
const {catalog}=require('../planner/season')
const builtin=new Set(catalog.map(m=>m.art))
const maxSize=512*1024
const signature=Buffer.from('89504e470d0a1a0a','hex')
// Generic bowl icon, used only for missing built-in v1 art in local simulations.
const bowl=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAACVBMVEUAAADvvY3HhVu9uIZjAAAAA3RSTlMA//9EUNYh'+
  'AAAAP0lEQVR4nGNgGFmAiQkLRYI8FRRQQwVhI2gKmHAAJCWMWACKGUNCARYVDCQqwFCBGZyE5FFCHKs0whSc0uQBAC/gAVnGhwjhAAAAAElFTkSuQmCC','base64')
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex')
function check(ok,message){if(!ok)throw Error(message)}

// JSONB reorders object keys. Recipe and step order, however, must be retained.
function canonicalDigest(value){
  return sha256(JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v))
}

function functionHash(){
  const files={}
  // Same contract substitution as cloud-project.cjs. target.json is per environment.
  for(const name of ['index.js','dispatch.js','package.json','contract.js']){
    const file=path.resolve(__dirname,'..',name==='contract.js'?'miniprogram/catalog':'cloudfunctions/moonCatalog',name)
    try{
      check(fs.lstatSync(file).isFile()&&fs.realpathSync(file)===file,'文件无效')
      files[name]=sha256(fs.readFileSync(file))
    }catch{throw Error('无法读取待部署的云函数代码')}
  }
  return canonicalDigest(files)
}

function objectKey(art,version){
  check(typeof art==='string'&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(art)&&
    !/^(con|aux|nul|prn|com\d|lpt\d)$/.test(art)&&Number.isSafeInteger(version)&&version>0,'图片标识或版本无效')
  return 'moon-test/'+art+'/v'+version+'.png'
}

// The local uploader emits static, non-interlaced PNGs. Verify chunk CRCs and
// the bounded scanline stream before publishing, including after disk reads.
function verifyPng(bytes){
  const invalid='版本图损坏或格式不受支持'
  check(Buffer.isBuffer(bytes)&&bytes.length<=maxSize&&bytes.subarray(0,8).equals(signature),invalid)
  let stride,height,indexed,palette=false,end=false
  const data=[]
  for(let pos=8;pos<bytes.length;){
    check(!end&&pos+12<=bytes.length,invalid)
    const len=bytes.readUInt32BE(pos),next=pos+len+12
    check(next<=bytes.length&&crc32(bytes.subarray(pos+4,next-4))===bytes.readUInt32BE(next-4),invalid)
    const type=bytes.toString('latin1',pos+4,pos+8)
    const body=bytes.subarray(pos+8,next-4)
    if(pos===8){
      check(type==='IHDR'&&len===13,invalid)
      const width=body.readUInt32BE(0),depth=body[8],color=body[9]
      height=body.readUInt32BE(4)
      const channels={0:1,2:3,3:1,4:2,6:4}[color]
      indexed=color===3
      check(width&&height&&width<=10000&&height<=10000&&width*height<=25000000&&channels&&
        ((channels===1&&[1,2,4].includes(depth))||depth===8||(!indexed&&depth===16))&&
        !body[10]&&!body[11]&&!body[12],invalid)
      stride=Math.ceil(width*depth*channels/8)+1
    }else if(type==='PLTE'){
      check(!palette&&!data.length&&len>0&&len<=768&&len%3===0,invalid)
      palette=true
    }else if(type==='IDAT')data.push(body)
    else if(type==='IEND'){check(!len,invalid);end=true}
    else check(/^[a-z][a-zA-Z]{3}$/.test(type)&&!['acTL','fcTL','fdAT'].includes(type),invalid)
    pos=next
  }
  check(end&&data.length&&(!indexed||palette),invalid)
  const compressed=Buffer.concat(data)
  const size=height*stride
  let decoded
  try{decoded=inflateSync(compressed,{maxOutputLength:size,info:true})}
  catch{throw Error(invalid)}
  check(decoded.buffer.length===size&&decoded.engine.bytesWritten===compressed.length,invalid)
  for(let i=0;i<size;i+=stride)check(decoded.buffer[i]<=4,invalid)
}

function makeBundle(input,{readImage,allowPlaceholder=false}={}){
  const snapshot=structuredClone(publicSnapshot(input))
  const seen=new Set(),images=[]
  for(const {art,imageVersion:version} of snapshot.items){
    const key=objectKey(art,version)
    if(seen.has(key))continue
    seen.add(key)
    let bytes
    try{bytes=readImage(art,version)}catch{throw Error('无法读取发布图片，请检查原图与版本')}
    const placeholder=bytes===null&&allowPlaceholder===true&&version===1&&builtin.has(art)&&!art.startsWith('upload-')
    if(placeholder)bytes=bowl
    check(bytes,'缺少发布版本图，请恢复对应图片')
    verifyPng(bytes)
    images.push({art,version,key,bytes:Buffer.from(bytes),sha256:sha256(bytes),placeholder})
  }
  const functionDigest=functionHash()
  const digest=canonicalDigest({snapshot,images:images.map(({key,sha256})=>({key,sha256})),functionDigest})
  return {snapshot,sql:catalogSql(snapshot),images,digest,functionDigest}
}

function directory(dir,create){
  const parent=path.dirname(dir)
  if(parent!==dir&&!directory(parent,create))return false
  let stat=fs.lstatSync(dir,{throwIfNoEntry:false})
  if(!stat&&create){
    try{fs.mkdirSync(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
    stat=fs.lstatSync(dir)
  }
  if(!stat)return false
  check(stat.isDirectory()&&!stat.isSymbolicLink(),'模拟存储目录无效或指向链接')
  return true
}
function storage(fn){
  try{return fn()}catch(e){
    if(e.code)throw Error('无法访问模拟存储，请检查目录和权限')
    throw e
  }
}
function read(file){
  if(!directory(path.dirname(file),false))return null
  const stat=fs.lstatSync(file,{throwIfNoEntry:false})
  if(!stat)return null
  check(stat.isFile()&&stat.nlink===1&&stat.size<=maxSize,'模拟图片无效或指向链接')
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  try{
    const current=fs.fstatSync(fd)
    check(current.dev===stat.dev&&current.ino===stat.ino&&current.nlink===1,'模拟图片已被替换')
    const bytes=fs.readFileSync(fd)
    verifyPng(bytes)
    return bytes
  }finally{fs.closeSync(fd)}
}
function createBucket(dir){
  check(typeof dir==='string'&&path.isAbsolute(dir)&&!dir.split(/[\\/]/).includes('..'),'请指定独立的模拟存储目录')
  dir=path.resolve(dir)
  check(dir!==path.parse(dir).root,'请指定独立的模拟存储目录')
  function put({art,version,key,bytes,sha256:sum}){
    check(key===objectKey(art,version),'版本图片路径与标识不符')
    verifyPng(bytes)
    check(sha256(bytes)===sum,'图片校验失败')
    const file=path.join(dir,key)
    const existing=read(file)
    const conflict='同版本图片内容不同，禁止覆盖'
    if(existing){check(bytes.equals(existing),conflict);return false}
    const parent=path.dirname(file)
    directory(parent,true)
    // Do not leave a half-written version object on interruption.
    const temp=path.join(parent,'.pending-'+randomUUID())
    const fd=fs.openSync(temp,'wx',0o600)
    let created=true
    try{
      try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
      try{
        try{fs.linkSync(temp,file)}catch(e){
          if(!['EPERM','EACCES','ENOTSUP','EOPNOTSUPP','ENOSYS'].includes(e.code))throw e
          // Some development filesystems deny hard links. Preserve the same
          // no-overwrite guarantee and verify the copy before using it.
          fs.copyFileSync(temp,file,fs.constants.COPYFILE_EXCL)
        }
      }catch(e){
        if(e.code!=='EEXIST')throw e
        created=false
      }
    }finally{fs.unlinkSync(temp)}
    check(bytes.equals(read(file)),conflict)
    return created
  }
  return {
    put:image=>storage(()=>put(image)),
    get:(art,version)=>storage(()=>read(path.join(dir,objectKey(art,version))))
  }
}

module.exports={makeBundle,canonicalDigest,createBucket}
