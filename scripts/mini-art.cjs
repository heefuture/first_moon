'use strict'

// Offline-only. Export the distinct season catalog art, not every design draft.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const sharp=require('sharp')
const {catalog}=require('../planner/season')
const root=path.resolve(__dirname,'..')
const source=path.join(root,'design/food/images')
const output=path.join(root,'miniprogram/plates')
const size=112
const budget=760*1024

async function render(key,input){
  assert(typeof key==='string'&&/^[a-z0-9-]+$/.test(key),'Invalid plate key')
  const image=sharp(input||path.join(source,key+'.png'))
  assert((await image.metadata()).hasAlpha,'Missing source transparency '+key)
  const png=await image.resize(size,size,{fit:'contain',background:'#00000000'})
    .png({palette:true,quality:34,compressionLevel:9,dither:0,effort:8}).toBuffer()
  const alpha=await sharp(png).extractChannel('alpha').raw().toBuffer()
  // Palette quantisation sometimes maps the transparent background to alpha 1.
  assert(alpha.some(a=>a<=1)&&alpha.some(a=>a>240),'Empty or opaque thumbnail '+key)
  return {file:path.join(output,key+'.png'),png}
}

async function run(check){
  const keys=[...new Set(catalog.map(m=>m.art))].sort()
  const tiles=[]
  for(let i=0;i<keys.length;i+=8)tiles.push(...await Promise.all(keys.slice(i,i+8).map(k=>render(k))))
  const bytes=tiles.reduce((n,t)=>n+t.png.length,0)
  assert(bytes<=budget,'Plate thumbnails exceed 760 KiB')
  if(!check)fs.mkdirSync(output,{recursive:true})
  assert(!fs.lstatSync(output).isSymbolicLink(),'Linked output directory')
  for(const {file,png} of tiles){
    if(fs.existsSync(file)){
      assert(fs.lstatSync(file).isFile(),'Unexpected target '+file)
      if(fs.readFileSync(file).equals(png))continue
    }
    assert(!check,'Regenerate '+file)
    fs.writeFileSync(file,png)
  }
  console.log(keys.length+' 张 '+size+' × '+size+' 透明菜图，共 '+(bytes/1024).toFixed(1)+' KiB')
}
module.exports={render}
if(require.main===module)run(process.argv.includes('--check')).catch(e=>{console.error(e);process.exitCode=1})
