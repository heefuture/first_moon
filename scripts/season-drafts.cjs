'use strict'
// Generate only P3.2's 84 additional drafts. Existing seed and browser edits stay separate.
const fs=require('node:fs')
const path=require('node:path')
const C=require('../workshop/core')
const {rowsFor}=require('./family-drafts.cjs')
const {additions}=require('../planner/season')
const output=path.resolve(__dirname,'../output/初月-P3.2新增84份草稿.json')
const preload=path.resolve(__dirname,'../workshop/season-data.js')
function buildDrafts(){
  const rows=rowsFor(additions)
  if(rows.length!==84||new Set(rows.map(r=>r.sourceRef)).size!==84||
    rows.some((r,i)=>r.recipeId!=='fast-'+String(i+1).padStart(2,'0')||r.artKey!==r.recipeId||
      !r.sourceRef||!r.steps.length||!r.steps.every(s=>s.trim())||!r.ingredients.length)){
    throw Error('请核对新增菜谱的编号、图稿、出处、步骤及用料')
  }
  return rows
}
function buildPacket(rows=buildDrafts()){return C.exchange(rows)+'\n'}
function buildPreload(rows=buildDrafts()){
  return 'window.SEASON_DRAFTS='+JSON.stringify(rows).replace(/</g,'\\u003c')+'\n'
}
if(require.main===module){
  const rows=buildDrafts()
  for(const [file,text] of [[output,buildPacket(rows)],[preload,buildPreload(rows)]]){
    if(process.argv.includes('--check')){
      if(fs.readFileSync(file,'utf8')!==text)throw Error('请重新生成 '+path.basename(file))
    }else{
      fs.mkdirSync(path.dirname(file),{recursive:true})
      fs.writeFileSync(file,text,'utf8')
    }
  }
  console.log(rows.length+' 份未审草稿 · 0 份可发布 · '+path.basename(output))
}
module.exports={buildDrafts,buildPacket,buildPreload}
