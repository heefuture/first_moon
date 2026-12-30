'use strict'
// Local-only atlas export, following scripts/food-art.cjs. Keep the mini program package unchanged.
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const sharp=require('sharp')
const {extra}=require('../planner/extra')
const root=path.join(__dirname,'../design/food')
const cols=[0,315,627,940,1254],rows=[0,329,632,948,1254]
module.exports={cols,rows}
async function run(){
  const source=fs.readFileSync(path.join(root,'sources/family.png'))
  const info=await sharp(source).metadata()
  assert(info.hasAlpha&&info.width===1254&&info.height===1254)
  const icons=path.join(root,'family')
  fs.mkdirSync(icons,{recursive:true})
  for(const [index,{art}] of extra.entries()){
    const x=index%4,y=Math.floor(index/4)
    const tile=sharp(source).extract({left:cols[x],top:rows[y],width:cols[x+1]-cols[x],height:rows[y+1]-rows[y]})
    const file=art+'.png'
    await tile.clone().png({palette:true,colours:256}).toFile(path.join(root,'images',file))
    await tile.clone().resize(144).png({palette:true,colours:128}).toFile(path.join(icons,file))
  }
  console.log(extra.length+' atlas icons ready')
}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1})
