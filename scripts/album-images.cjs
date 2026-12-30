'use strict'

const {loadSharp,MAX_BYTES}=require('./ops-art.cjs')

// Reject multi-frame containers before decoding. Some PNG decoders expose
// just the first frame of APNG, so metadata.pages alone is insufficient.
function format(data){
  if(data[0]===255&&data[1]===216&&data[2]===255)return 'jpeg'
  const png=data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))
  const webp=data.toString('latin1',0,4)==='RIFF'&&data.toString('latin1',8,12)==='WEBP'
  if(!png&&!webp)return null
  if(webp&&data.readUInt32LE(4)+8!==data.length)return null
  let pos=png?8:12
  while(pos<data.length){
    if(pos+(png?12:8)>data.length)return null
    const size=png?data.readUInt32BE(pos):data.readUInt32LE(pos+4)
    const start=pos+(png?4:0)
    const tag=data.toString('latin1',start,start+4)
    if(['acTL','fcTL','fdAT','ANIM','ANMF'].includes(tag))return null
    pos+=size+(png?12:8+size%2)
    if(png&&tag==='IEND')break
  }
  if(pos!==data.length)return null
  return png?'png':'webp'
}

async function normalize(data){
  if(!Buffer.isBuffer(data)||!data.length||data.length>MAX_BYTES)return null
  const expected=format(data)
  if(!expected)return null
  const sharp=loadSharp()
  const limitInputPixels=25000000
  const options={fit:'inside',withoutEnlargement:true}
  try{
    const image=sharp(data,{failOn:'warning',limitInputPixels})
    const m=await image.metadata()
    if(m.format!==expected||(m.pages||1)!==1||Math.max(m.width,m.height)>10000||
       m.width*m.height>limitInputPixels)return null
    // Apply EXIF orientation before stripping all metadata. Re-encode both
    // variants from pixels, never from the caller's container or filename.
    const photo=await image.rotate().resize(1600,1600,options).toColourspace('srgb')
      .flatten({background:'#fff'}).jpeg({quality:82}).toBuffer()
    if(photo.length>4*1024*1024)return null
    const thumb=await sharp(photo).resize(320,320,options).jpeg({quality:74}).toBuffer()
    return thumb.length<=256*1024?{photo,thumb}:null
  }catch(_){return null}
}
module.exports={normalize}
