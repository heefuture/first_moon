'use strict'

// Uploads, rehearsal files and published assets have separate roots. Only
// normalized PNGs are kept. Input file names are never used as path segments.
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {createHash}=require('node:crypto')
const root=path.resolve(__dirname,'..')
const MAX_BYTES=8*1024*1024
const maxOutput=512*1024
const pixels=25000000
const pngHeader=Buffer.from('89504e470d0a1a0a','hex')
const upload=/^upload-[a-f0-9]{56}$/
const valid=key=>typeof key==='string'&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(key)&&
  !/^(?:con|prn|aux|nul|com\d|lpt\d)$/.test(key)
const identifier=(full,thumb)=>'upload-'+createHash('sha224').update(full).update(thumb).digest('hex')
function check(ok,message){if(!ok)throw Error(message)}

function loadSharp(){
  try{return require('sharp')}catch(_){
    const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules')
    try{return require(path.join(runtime,'sharp'))}catch(_){
      throw Error('本机缺少可用的 sharp，请在项目根目录运行 npm install --no-save --package-lock=false sharp 后重启后台')
    }
  }
}

function directory(dir,create=false){
  const parent=path.dirname(dir)
  if(parent!==dir&&!directory(parent,create))return false
  let entry=fs.lstatSync(dir,{throwIfNoEntry:false})
  if(!entry&&create){
    fs.mkdirSync(dir,{recursive:true,mode:0o700})
    entry=fs.lstatSync(dir)
  }
  if(!entry)return false
  check(entry.isDirectory()&&!entry.isSymbolicLink(),'图片目录无效或指向链接')
  return true
}
function read(file){
  if(!directory(path.dirname(file)))return null
  const stat=fs.lstatSync(file,{throwIfNoEntry:false})
  if(!stat)return null
  check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1,'图片路径无效或指向链接')
  check(stat.size>=32&&stat.size<=maxOutput,'图片文件大小异常')
  const data=fs.readFileSync(file)
  check(data.subarray(0,8).equals(pngHeader),'图片文件损坏')
  return data
}
function putOnce(file,data){
  directory(path.dirname(file),true)
  try{
    fs.writeFileSync(file,data,{flag:'wx',mode:0o600})
  }catch(e){
    if(e.code!=='EEXIST')throw e
    check(data.equals(read(file)),'图片版本已存在且内容不同，不能覆盖')
  }
}
function formatOf(buffer){
  const png=buffer.subarray(0,8).equals(pngHeader)
  const webp=buffer.toString('latin1',0,4)==='RIFF'&&buffer.toString('latin1',8,12)==='WEBP'
  if(!png&&!webp){
    check(buffer[0]===255&&buffer[1]===216&&buffer[2]===255,'仅接受单张 PNG、JPEG 或 WebP 图片')
    return 'jpeg'
  }
  // Some decoders expose just the first APNG frame, so check actual chunk
  // names as well as the number of pages reported by the decoder.
  let pos=png?8:12
  if(webp)check(buffer.readUInt32LE(4)+8===buffer.length,'WebP 文件长度异常')
  while(pos<buffer.length){
    check(pos+(png?12:8)<=buffer.length,'图片数据不完整')
    const len=png?buffer.readUInt32BE(pos):buffer.readUInt32LE(pos+4)
    const start=pos+(png?4:0)
    const name=buffer.toString('latin1',start,start+4)
    check(!['acTL','fcTL','fdAT','ANIM','ANMF'].includes(name),'仅支持静态菜图，请选择单帧图片')
    pos+=len+(png?12:8+(len%2))
    if(png&&name==='IEND')break
  }
  check(pos===buffer.length,'图片数据不完整')
  return png?'png':'webp'
}

async function normalize(buffer){
  check(Buffer.isBuffer(buffer)&&buffer.length>0&&buffer.length<=MAX_BYTES,'请选择不超过 8 MiB 的图片文件')
  const format=formatOf(buffer),sharp=loadSharp()
  const source=sharp(buffer,{failOn:'warning',limitInputPixels:pixels})
  const invalid='无法解析图片，请检查图片是否完整且未超过 2500 万像素'
  const meta=await source.metadata().catch(()=>{throw Error(invalid)})
  check(meta.format===format&&(!meta.pages||meta.pages===1),'请使用单张 PNG、JPEG 或 WebP 图片')
  check(meta.width*meta.height<=pixels&&Math.max(meta.width,meta.height)<=10000,'图片最长边不能超过 10000 像素，总计不超过 2500 万像素')
  // Apply EXIF orientation before stripping metadata. Decode and re-encode
  // rather than serving any part of the original container or its metadata.
  const {data,info}=await source.rotate().resize(400,400,{fit:'inside',withoutEnlargement:true})
    .toColourspace('srgb').png().toBuffer({resolveWithObject:true}).catch(()=>{throw Error(invalid)})
  const full=data.length<=maxOutput?data:await sharp(data).png({palette:true,compressionLevel:9}).toBuffer()
  const thumb=await sharp(full).resize(112,112,{fit:'contain',background:'#00000000'}).png().toBuffer()
  check(full.length<=maxOutput&&thumb.length<=maxOutput,'处理后的图片超过 512 KiB，请缩小后重试')
  check((await sharp(thumb).ensureAlpha().extractChannel('alpha').raw().toBuffer()).some(v=>v>0),'图片完全透明，请重新选择')
  return {full,thumb,width:info.width,height:info.height}
}

function createArt({dir}){
  check(typeof dir==='string'&&path.isAbsolute(dir),'请指定独立的本机图片目录')
  dir=path.resolve(dir)
  const file=(key,thumb=false)=>path.join(dir,key+(thumb?'.thumb.png':'.png'))
  function keys(){
    if(!directory(dir))return []
    const files=new Set(fs.readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile()).map(f=>f.name))
    return [...files].map(name=>name.slice(0,-4)).filter(key=>upload.test(key)&&files.has(key+'.png')&&files.has(key+'.thumb.png')).sort()
  }
  async function put(buffer){
    const {full,thumb,width,height}=await normalize(buffer)
    const key=identifier(full,thumb)
    putOnce(file(key,true),thumb)
    putOnce(file(key),full)
    return {key,width,height,bytes:full.length}
  }
  function get(key,thumb=false){
    if(!valid(key))return null
    if(key.startsWith('upload-')){
      if(!upload.test(key))return null
      const big=read(file(key)),small=read(file(key,true))
      if(!big&&!small)return null
      check(big&&small&&identifier(big,small)===key,'上传图片缺失或内容已改变，请重新核对')
      return thumb?small:big
    }
    const small=path.join(root,'miniprogram','plates',key+'.png')
    const big=path.join(root,'design','food','images',key+'.png')
    return read(thumb?small:big)||read(thumb?big:small)
  }
  function materialize(key,version,dest){
    check(valid(key)&&Number.isSafeInteger(version)&&version>0,'图片编号或版本无效')
    check(typeof dest==='string'&&path.isAbsolute(dest),'图片发布目录无效')
    // Existing v1 device plates must keep their original bytes across releases.
    const data=get(key,version===1&&!key.startsWith('upload-'))
    check(data,'找不到要发布的图片')
    const output=path.join(dest,key,'v'+version+'.png')
    putOnce(output,data)
    return output
  }
  function published(key,version,dest){
    check(valid(key)&&Number.isSafeInteger(version)&&version>0,'图片编号或版本无效')
    const data=read(path.join(dest,key,'v'+version+'.png'))
    if(data)return data
    if(version===1&&!key.startsWith('upload-'))return get(key,true)
    throw Error('缺少已发布的版本图')
  }
  return {put,keys,get,materialize,published}
}
module.exports={createArt,loadSharp,MAX_BYTES}
