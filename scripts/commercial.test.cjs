'use strict'
const assert=require('node:assert/strict')
const test=require('node:test')
const {foodSources,linkFoods,lineage,hasManifest,tables}=require('./commercial.cjs')
const {render}=require('./rights-view.cjs')
const {triage}=require('./review.cjs')
const {initial}=require('../staging/releases')
const {catalog}=require('../planner/season')
const {seed}=require('./ops-record.cjs')
const {createHash}=require('node:crypto')

test('核查页按图集分组，转义文本，不加载外部图片',()=>{
  const html=render([{sheet:'a',title:'<script>',image:'http://example.invalid/a.png'},
    {sheet:'a',ingredients:'"><script>',image:'iVBORw0KGgo\" onload="alert(1)'}])
  assert.equal(html.match(/<section>/g).length,1)
  assert(!/<script|onload=|http:/.test(html))
  assert.match(render([]),/暂无/)
})
test('两套补充源仅作对照，排除同名近似食材，源码缺包时不造值',()=>{
  const refs=foodSources()
  const data=triage({snapshot:initial(catalog),records:seed().recipes},
    {day:'2026-12-30',loadImage:()=>null,locate:()=>''})
  const foods=linkFoods(data,refs)
  assert.equal(foods.length,27)
  assert.equal(foods.reduce((n,f)=>n+f.amount,0),95)
  assert.deepEqual(foods.filter(f=>f.action==='排除').map(f=>f.name).sort(),['菜心','鲜米粉'])
  for(const f of foods){
    assert.equal(f.approvedForNutrition,false)
    assert.equal(f.values.length,8)
    assert(f.values.every(v=>v===null||Number.isFinite(v)&&v>0))
    if(!f.checked||f.action==='排除')assert(f.values.every(v=>v===null)&&!f.candidate)
    if(f.source==='T')assert(f.attribution.includes('data.gov.tw/license'))
    if(f.source==='S')assert(f.attribution.includes('CC0'))
  }
  if(refs.sources.T.checked&&refs.sources.S.checked){
    assert.equal(foods.filter(f=>f.candidate).length,25)
    assert.equal(foods.filter(f=>f.candidate).reduce((n,f)=>n+f.amount,0),86)
    assert.equal(foods.filter(f=>f.values.every(v=>v!==null)).length,20)
  }
  const sheet=tables({foods,pictures:[],sources:{}})['02-核对值.csv']
  assert(!sheet.includes('菜心')&&!sheet.includes('鲜米粉'))
})
test('裁图、发布内容和记录摘要必须同时一致，技术一致不代表权利核准',()=>{
  const b=Buffer.from('abc'),other=Buffer.from('changed')
  const r={imageHash:createHash('sha256').update(b).digest('hex')}
  const hit={b:{prompt:true}}
  const ok=lineage(hit,b,b,b,b,r)
  assert(ok.traced&&!ok.commercialApproval)
  for(const args of [[null,b,b,b,b,r],[hit,b,other,b,b,r],[hit,b,b,b,other,r],
    [hit,b,b,b,b,{imageHash:''}],[hit,null,null,null,null,r]]){
    assert(!lineage(...args).traced)
  }
})
test('只识别完整 PNG 块，不能将随机文本当作存在 C2PA 的证据',()=>{
  const header=Buffer.from('89504e470d0a1a0a','hex')
  const block=Buffer.from('00000001636142580100000000','hex')
  assert(!hasManifest(Buffer.from('caBX')))
  assert(!hasManifest(Buffer.concat([header,block.subarray(0,-1)])))
  assert(hasManifest(Buffer.concat([header,block])))
})
