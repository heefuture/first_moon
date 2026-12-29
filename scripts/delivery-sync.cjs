'use strict'
// Simulate the test environment in a different schema and object directory.
// No CloudBase SDK initialization, login, deployment or network transport here.
const {isDeepStrictEqual:equal}=require('node:util')
const {createHash}=require('node:crypto')
const {makeBundle,createBucket,canonicalDigest}=require('./deploy-assets.cjs')
const {catalogSql}=require('./pg-export.cjs')
const {createHandler}=require('../cloudfunctions/moonCatalog')
const {createClient}=require('../miniprogram/catalog/client')
const {createMenu}=require('../miniprogram/pages/today/menu')

const reasons={
  review:'有菜谱已到复审日期或缺少有效凭据，请先处理。',
  assets:'版本图片缺失、损坏或内容冲突，请核对原始配图及模拟存储。',
  simulated:'已模拟切换前中断，故障开关已自动关闭。',
  activate:'模拟端拒绝切换，请核对目标目录代次、内容和撤回清单。',
  verify:'回读校验未通过，目录切换已回滚。请检查版本和图片。',
  unavailable:'同步服务暂时不可用，请刷新版本记录后重试。'
}
const check=(ok,message)=>{if(!ok)throw Error(message)}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const env='moon-local-pg'
const handler=load=>createHandler(load,{source:'database',env},()=>env)

// Use the same requests, parser and menu compiler as the mini program.
async function verifyClient(load,expected){
  const transport=handler(load)
  const head=await transport({op:'head',clientSchema:3})
  check(head.state===expected.state&&head.generation===expected.generation&&
    head.releaseId===expected.releaseId&&equal(head.blocked,expected.blocked)&&
    head.total===expected.items.length,'HEAD_MISMATCH')
  if(head.state==='paused'){
    const reply=await transport({clientSchema:3,op:'part',generation:head.generation,releaseId:head.releaseId,
      blockRevision:head.blockRevision,part:0})
    check(reply.error==='STALE_RELEASE','PAUSE_MISMATCH')
    return
  }
  const client=createClient({source:'database',transport,validate:createMenu})
  const active=await client.sync()
  check(equal(active.items,expected.items),'ITEM_MISMATCH')
}

function createDelivery({lab,dir,readImage,allowPlaceholder,run,read,review,today}){
  const space=lab?'lab':'work'
  const schema=lab?'moon_sim_lab':'moon_sim_work'
  const table=schema+'.moon_catalog_test_v3'
  const bucket=createBucket(dir)
  const bundleFor=snapshot=>makeBundle(snapshot,{readImage,allowPlaceholder})
  async function snapshot(db){
    const {rows}=await db.query("SELECT snapshot FROM "+table+" WHERE id='active'")
    return rows[0]?.snapshot
  }

  async function current(db){
    const {rows}=await db.query(
      'SELECT j.*,last.receipt AS deployed FROM moon_ops.delivery_jobs j '+
      'LEFT JOIN LATERAL (SELECT receipt FROM moon_ops.delivery_jobs WHERE space=j.space AND receipt IS NOT NULL '+
      'ORDER BY generation DESC LIMIT 1) last ON true WHERE j.space=$1 ORDER BY j.generation DESC LIMIT 1',[space])
    check(rows.length===1,'缺少同步任务，请检查运营库')
    const job=rows[0]
    if(job.deployed&&job.generation>job.deployed.generation){
      const {rows}=await db.query("SELECT entry->'snapshot'->>'state' AS state, entry->'snapshot'->>'blockRevision' AS blocks "+
        'FROM moon_ops.releases WHERE space=$1 AND generation=$2',[space,job.generation])
      job.hold=rows[0].state==='paused'||Number(rows[0].blocks)>job.deployed.blocks
    }
    return job
  }
  function describe(job){
    const dest=job.deployed
    return {simulated:true,held:!!dest&&!canServe(job),status:job.status,source:job.generation,target:dest?.generation||0,
      active:dest?.state==='active',total:dest?.total||0,images:dest?.images||0,
      placeholders:dest?.placeholders||0,releaseId:dest?.releaseId||'',digest:dest?.digest||'',
      attempts:job.attempts,at:job.attempted_at?.toISOString()||null,
      error:job.failure?(reasons[job.failure]||reasons.unavailable):''}
  }
  async function status(db){return describe(await current(db))}
  function canServe(job){
    const receipt=job.deployed
    if(!receipt||receipt.reviewBy&&receipt.reviewBy<=today())return false
    // A failed update must not serve a previously revoked dish or defeat a pause.
    return !(job.generation>receipt.generation&&job.hold)
  }
  async function served(db){
    const job=await current(db)
    if(!canServe(job))return null
    const live=await snapshot(db)
    if(!live||canonicalDigest(live)!==job.deployed.catalogDigest)return null
    return {live,receipt:job.deployed}
  }
  function verifyObject(image){
    const bytes=bucket.get(image.art,image.version)
    check(bytes&&sha(bytes)===image.sha256,'IMAGE_MISMATCH')
  }
  async function verifyBundle(db,bundle){
    const live=await snapshot(db)
    check(equal(live,bundle.snapshot),'SNAPSHOT_MISMATCH')
    await verifyClient(()=>snapshot(db),bundle.snapshot)
    for(const image of bundle.images)verifyObject(image)
  }
  function plan(){
    return run(false,true,(l,{versions})=>{
      const source=versions.latest()
      const reviewBy=review(l,versions)
      const bundle=bundleFor(source)
      return {simulated:true,space,generation:source.generation,state:source.state,reviewBy,
        total:bundle.snapshot.items.length,images:bundle.images.length,
        placeholders:bundle.images.filter(i=>i.placeholder).length,digest:bundle.digest,functionDigest:bundle.functionDigest}
    })
  }
  function verify(){
    return run(false,true,async(l,{db,versions})=>{
      const job=await current(db)
      check(job.deployed?.generation===versions.latest().generation,'新版本尚未同步，请先执行同步')
      review(l,versions)
      const bundle=bundleFor(versions.latest())
      check(bundle.digest===job.deployed.digest,'发布内容与同步记录不一致')
      await verifyBundle(db,bundle)
      return describe(job)
    })
  }

  function sync({expect,simulateFailure=false}={}){
    check(typeof simulateFailure==='boolean'&&(!simulateFailure||lab),'只可在演练区模拟故障')
    return run(true,true,async(l,{db,versions})=>{
      const source=versions.latest()
      const job=await current(db)
      check(Number.isSafeInteger(expect)&&expect===source.generation&&job.generation===expect,'目录已更新，请刷新后再同步')
      let step='review'
      // Local publish already committed. The job survives a failed target
      // transaction; an interrupted process leaves it retryable on reopening.
      await db.query('SAVEPOINT activation')
      try{
        const reviewBy=review(l,versions)
        step='assets'
        const bundle=bundleFor(source)
        let uploaded=0
        for(const image of bundle.images){
          if(bucket.put(image))uploaded++
          verifyObject(image)
        }
        if(simulateFailure){
          step='simulated'
          throw Error('SIMULATED_INTERRUPT')
        }
        step='activate'
        await db.query(catalogSql(bundle.snapshot,schema))
        step='verify'
        await verifyBundle(db,bundle)
        const receipt={generation:source.generation,releaseId:source.releaseId,state:source.state,
          blocks:source.blockRevision,reviewBy,total:bundle.snapshot.items.length,images:bundle.images.length,
          placeholders:bundle.images.filter(i=>i.placeholder).length,uploaded,
          digest:bundle.digest,functionDigest:bundle.functionDigest,catalogDigest:canonicalDigest(bundle.snapshot),
          files:Object.fromEntries(bundle.images.map(i=>[i.key,i.sha256]))}
        await db.query("UPDATE moon_ops.delivery_jobs SET status='synced',attempts=attempts+1,"+
          'attempted_at=clock_timestamp(),failure=NULL,receipt=$3 WHERE space=$1 AND generation=$2',[space,expect,receipt])
        await db.query('RELEASE SAVEPOINT activation')
      }catch{
        await db.query('ROLLBACK TO SAVEPOINT activation')
        await db.query("UPDATE moon_ops.delivery_jobs SET status='failed',attempts=attempts+1,"+
          'attempted_at=clock_timestamp(),failure=$3 WHERE space=$1 AND generation=$2',[space,expect,step])
      }
      return status(db)
    })
  }
  async function image(key,version){
    return read(async db=>{
      const dest=await served(db)
      const name='moon-test/'+key+'/v'+version+'.png'
      const hash=dest?.receipt.files[name]
      if(!hash)return null
      const bytes=bucket.get(key,version)
      return bytes&&sha(bytes)===hash?bytes:null
    })
  }
  const catalog=handler(()=>read(async db=>(await served(db))?.live))
  return {plan,verify,status:()=>read(status),describe:status,sync,catalog,image}
}
module.exports={createDelivery,verifyClient,reasons}
