'use strict'
// Build a self-contained, offline operator preview. The actual dispatch, release
// operations and mini program page execute in separate scopes in the browser.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {catalog}=require('../planner/season')
const {sandbox}=require('../staging/sandbox')
const {initial}=require('../staging/releases')
const {createClient}=require('../miniprogram/catalog/client')
const {render}=require('./preview.cjs')
const root=path.resolve(__dirname,'..')
const read=p=>fs.readFileSync(path.join(root,p),'utf8')
const safe=data=>JSON.stringify(data).replace(/</g,'\\u003c')
function preview(){
  const mock=`module.exports={mode:'local',transport:parent.lab.transport,download:parent.lab.download,clock:parent.lab.now}`
  const child=render({optionalArt:true,mock})
    .replace('controller.onLoad()',`parent.lab.attach(controller)
const memory=new Map()
wx.getStorageSync=k=>memory.get(k)||''
wx.setStorageSync=(k,v)=>memory.set(k,JSON.parse(JSON.stringify(v)))
wx.removeStorageSync=k=>memory.delete(k)
wx.request=o=>o.fail({})
controller.onLoad()`)
  assert(child.includes("mode:'local',transport:parent.lab.transport"))
  const files=[
    ['contract','miniprogram/catalog/contract.js'],
    ['dispatch','cloudfunctions/moonCatalog/dispatch.js'],
    ['index','cloudfunctions/moonCatalog/index.js'],
    ['releases','staging/releases.js'],
    ['sandbox','staging/sandbox.js']
  ]
  const server=['const api={"target.json":{env:""}}',
    'function require(key){return api[key.split("/").pop()]}',
    ...files.map(([name,file])=>'api.'+name+'=(function(module){const exports=module.exports;\n'+read(file)+'\nreturn module.exports})({exports:{}})'),
    'const {sandbox}=api.sandbox']
  const modules=server.join(';\n')
  return read('staging/delivery-panel.html').replace('/*SERVER*/',()=>modules)
    .replace('/*ITEMS*/',()=>safe(initial(catalog).items)).replace('/*PREVIEW*/',()=>safe(child))
}
async function run(){
  const lab=sandbox(catalog)
  const client=createClient({transport:lab.transport,clock:lab.now,source:'local'})
  const report=[]
  async function check(action,id,expect){
    const previous=lab.stats()
    lab.act(action,id)
    let status='OK'
    try{await client.sync()}catch(e){status=e.message}
    const data=client.current(),s=lab.stats()
    assert.equal(status,expect||'OK')
    report.push({action,release:s.releaseId,status,visible:data?data.items.length:0,
      calls:s.heads-previous.heads+s.parts-previous.parts,blocked:s.blocked})
    return data
  }
  const id='set-meat-tomato-egg'
  await check('check')
  await check('check')
  assert.equal(report[0].calls,8)
  assert.equal(report[1].calls,1)
  const update=await check('update',id)
  assert.equal(update.items.find(m=>m.id===id).revision,2)
  await check('remove',id)
  const rolled=await check('rollback')
  assert(!rolled.items.some(m=>m.id===id))
  assert.equal(await check('pause',null,'PAUSED'),null)
  await check('resume')
  assert(await check('offline',null,'OFFLINE'))
  assert.equal(await check('expire',null,'OFFLINE'),null)
  await check('offline')
  assert.equal(await check('interrupted','fast-01','OFFLINE'),null)
  await check('check')
  return report
}
async function build(){
  const report=await run()
  const dir=path.join(root,'output')
  fs.mkdirSync(dir,{recursive:true})
  fs.mkdirSync(path.join(root,'design/demo'),{recursive:true})
  fs.writeFileSync(path.join(root,'design/demo/delivery.html'),preview())
  fs.writeFileSync(path.join(dir,'初月-P3.4下发模拟.json'),JSON.stringify(report,null,2)+'\n')
  console.table(report.map(({action,release,status,visible,calls})=>({action,release,status,visible,calls})))
  console.log('Local only · design/demo/delivery.html')
}
if(require.main===module)build().catch(e=>{console.error(e);process.exitCode=1})
module.exports={preview,run}
