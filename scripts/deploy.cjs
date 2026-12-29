'use strict'
// Deliberately separate from cloudbase-deploy.cjs. No target URL or cloud
// credentials are accepted by this command or the browser.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {createDesk}=require('./ops-service.cjs')
const {createClient}=require('../miniprogram/catalog/client')

function parse(args){
  const [action='status',...options]=args
  assert(['status','plan','sync','verify','demo'].includes(action),'用法 node scripts/deploy.cjs status|plan|sync|verify|demo')
  let lab=false,expect
  for(let i=0;i<options.length;i++){
    const arg=options[i]
    if(arg==='--lab'&&!lab&&action!=='demo')lab=true
    else if(arg==='--expect'&&action==='sync'&&expect===undefined&&/^[1-9]\d*$/.test(options[i+1])){
      expect=Number(options[++i])
    }else throw Error('本机模拟参数无效')
  }
  if(action==='sync')assert(Number.isSafeInteger(expect),'请用 --expect 指定当前工作区代次')
  return {action,lab,expect}
}

async function report(desk){
  const s=await desk.delivery.status()
  return {status:s.status,source:s.source,target:s.target,attempts:s.attempts,held:s.held,total:s.total,images:s.images}
}
async function demonstration(){
  const temp=fs.realpathSync(os.tmpdir())
  const base=fs.mkdtempSync(path.join(temp,'moon-delivery-demo-'))
  const db=await require('./pg-test.cjs').temporaryDatabase()
  try{
    const desk=await createDesk({base,pool:db.pool,lab:true})
    const result=[]
    const record=async step=>result.push({step,...await report(desk)})
    const commit=(action,expect,options={})=>desk.release({action,expect,actor:'演练运营',note:'本机模拟',...options},true)
    const client=createClient({source:'database',transport:desk.delivery.catalog})
    await record('初始状态')
    await desk.delivery.sync({expect:1})
    const original=await client.sync()
    assert.equal(original.items.length,150)
    await record('首次同步')
    await commit('remove',1,{id:original.items[0].id,simulateFailure:true})
    assert.equal((await desk.delivery.status()).held,true)
    await assert.rejects(client.sync())
    await record('撤回同步中断')
    await desk.delivery.sync({expect:2})
    assert.equal((await client.sync()).items.length,149)
    await record('重试成功')
    await commit('rollback',2,{target:1})
    assert.equal((await client.sync()).items.length,149)
    await record('回滚保留撤回')
    await commit('pause',3)
    await assert.rejects(client.sync(),/PAUSED/)
    await record('暂停')
    await commit('resume',4)
    assert.equal((await client.sync()).items.length,149)
    await desk.delivery.verify()
    await record('恢复并验证')
    assert.equal((await db.pool.query("SELECT to_regclass('public.moon_catalog_test_v3') AS target")).rows[0].target,null)
    return result
  }finally{
    await db.close()
    if(path.dirname(base)===temp&&path.basename(base).startsWith('moon-delivery-demo-')&&fs.lstatSync(base).isDirectory()){
      fs.rmSync(base,{recursive:true,force:true})
    }
  }
}
async function main(args){
  const {action,lab,expect}=parse(args)
  if(action==='demo'){
    const result=await demonstration()
    const dir=path.resolve(__dirname,'../output/P3.7')
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(path.join(dir,'delivery-demo.json'),JSON.stringify(result,null,2)+'\n')
    console.table(result)
    return
  }
  const desk=await createDesk({lab})
  try{
    const status=await desk.delivery[action]({expect})
    console.log(JSON.stringify({mode:'local-only',workspace:lab?'lab':'work',...status},null,2))
    if(status.status==='failed'&&action==='sync')process.exitCode=1
  }finally{await desk.close()}
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  const msg=error.message||''
  console.error(/^[\u4e00-\u9fff]/.test(msg)&&!msg.includes('\\')?msg:'本机模拟失败，请核对数据库、配图或同步状态')
  process.exitCode=1
})
module.exports={parse,demonstration}
