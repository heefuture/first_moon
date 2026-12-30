'use strict'
// Local project atlas export. Source art and Sharp are optional for pure-code builds.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const sharp=require('sharp')
const {additions}=require('../planner/season')
const root=path.resolve(__dirname,'../design/food')
async function grid(sheet,rows){
  const {width:w,height:h,hasAlpha}=await sheet.metadata()
  assert(hasAlpha&&Math.abs(w/4-h/rows)<1)
  // Locate the transparent gutter closest to the expected cell boundary.
  const alpha=await sheet.clone().extractChannel('alpha').raw().toBuffer()
  function cuts(size,columns,horizontal){
    const a=[0]
    for(let k=1;k<columns;k++){
      const expected=Math.round(k*size/columns)
      let best=Infinity,split=expected
      for(let q=expected-14;q<=expected+14;q++){
        let sum=Math.abs(q-expected)*20
        for(let j=0;j<(horizontal?w:h);j++)sum+=alpha[horizontal?q*w+j:j*w+q]
        if(sum<best){best=sum;split=q}
      }
      a.push(split)
    }
    return a.concat(size)
  }
  const xs=cuts(w,4,false),ys=cuts(h,rows,true)
  return {xs,ys}
}
module.exports={grid}
async function run(){
  const small=path.join(root,'season'),large=path.join(root,'images')
  for(const d of [small,large])fs.mkdirSync(d,{recursive:true})
  let index=0
  for(let i=1;i<=5;i++){
    const rows=i===5?5:4
    const sheet=sharp(path.join(root,'sources/fast-'+i+'.png'))
    const {xs,ys}=await grid(sheet,rows)
    for(let y=0;y<rows;y++)for(let x=0;x<4;x++){
      const {art}=additions[index++]
      assert.equal(art,'fast-'+String(index).padStart(2,'0'))
      const tile=sheet.clone().extract({left:xs[x],top:ys[y],width:xs[x+1]-xs[x],height:ys[y+1]-ys[y]})
      await tile.clone().png({palette:true,colours:256}).toFile(path.join(large,art+'.png'))
      await tile.resize(144,144,{fit:'contain',background:'#00000000'}).png({palette:true,colours:128}).toFile(path.join(small,art+'.png'))
    }
  }
  assert.equal(index,84)
  console.log(index,'full-size and preview tiles ready')
}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1})
