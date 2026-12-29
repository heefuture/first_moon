'use strict'
// Separate, explicitly invoked CloudBase test deployment. No HTTP/UI entry.
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {spawnSync}=require('node:child_process')
const {createHash}=require('node:crypto')
const {isDeepStrictEqual:equal}=require('node:util')
const {prepare}=require('./cloud-project.cjs')
const {makeBundle}=require('./deploy-assets.cjs')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')
const {version}=require('../miniprogram/catalog/contract')

const cliVersion='3.11.0'
const binDir=path.resolve(__dirname,'../output/cli-p37/node_modules/@cloudbase/cli')
const fn='moonCatalog',prefix='cloudfunctions/'+fn+'/'
const runtime='Nodejs24.11'
const codeFiles=['index.js','dispatch.js','contract.js','package.json','target.json']
const privateFn='moonHousehold'
const privateFiles=['index.js','contract.js','dictionary.json','package.json','target.json']
const offline={env:'moon-offline-preview',bucket:'preview-bucket',appid:'wx0000000000000000'}
const hash=v=>createHash('sha256').update(v).digest('hex')
class DeployError extends Error{}
const check=(ok,why)=>{if(!ok)throw new DeployError(why)}

function target(vars){
  const {WX_TEST_ENV:env,WX_TEST_BUCKET:bucket,WX_TEST_APPID:appid}=vars
  if(!env&&!bucket&&!appid)return offline
  check(/^[a-z0-9][a-z0-9-]{2,79}$/i.test(env||'')&&env!==offline.env&&
    /^[a-z0-9][a-z0-9-]{2,95}$/i.test(bucket||'')&&/^wx[0-9a-f]{16}$/i.test(appid||'')&&
    appid!==offline.appid,'请核对 WX_TEST_ENV、WX_TEST_APPID 和 WX_TEST_BUCKET，必须同时指定测试环境信息')
  check(!/(^|-)(prod|production)(-|$)/i.test(env),'拒绝操作生产环境')
  return {env,bucket,appid}
}

function plan(snapshot,files,settings){
  const bundle=makeBundle(snapshot,{readImage:(art,v)=>files['storage/moon-test/'+art+'/v'+v+'.png']})
  const {snapshot:release,sql}=bundle
  const config=JSON.parse(files['project.config.json'])
  const generated=JSON.parse(files[prefix+'target.json'])
  check(config.appid===settings.appid&&generated.env===settings.env,'构建配置与目标不一致')
  check(sql===files['data/active.sql'],'SQL 与当前目录不一致')
  const images=new Map(bundle.images.map(({key,sha256})=>[key,sha256]))
  check(equal([...images.keys()],JSON.parse(files['data/images.json'])),'图片清单与版本不一致')
  const source=codeFiles.map(k=>[k,hash(files[prefix+k])])
  const privateDir='cloudfunctions/'+privateFn+'/'
  const privateTarget=JSON.parse(files[privateDir+'target.json'])
  check(equal(privateTarget,{env:settings.env,appid:settings.appid}),'家庭档案构建目标不一致')
  const privateSource=privateFiles.map(k=>[k,hash(files[privateDir+k])])
  const summary={...settings,release:release.releaseId,visible:release.items.length,state:release.state,
    pictures:images.size,fn,privateFn,runtime,cliVersion,previewOnly:settings.env===offline.env}
  const fingerprint=hash(JSON.stringify([summary,hash(sql),source,[...images],privateSource,hash(files['data/household.sql'])]))
  return {summary:{...summary,fingerprint},release,files,images,sql}
}

// Supply long SQL via stdin to the pinned CLI's official Node entry point.
// This avoids shell expansion, process listings and Windows argv truncation.
const launcher=[
  "const {bin,args}=JSON.parse(require('node:fs').readFileSync(0,'utf8'))",
  "process.argv=[process.execPath,bin,...args]",
  "require(bin)"
].join('\n')
function cli(cwd,args,json=true){
  const metadata=path.join(binDir,'package.json')
  check(fs.existsSync(metadata)&&JSON.parse(fs.readFileSync(metadata,'utf8')).version===cliVersion,
    '请按部署说明安装指定版本的 CloudBase CLI')
  const bin=path.join(binDir,'bin/tcb')
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    !/^(TCB_|WX_|MOON_|CLOUDBASE_|TENCENTCLOUD_|NODE_OPTIONS|NODE_PATH|PG)/i.test(key)))
  const result=spawnSync(process.execPath,['-e',launcher],{
    cwd,env,shell:false,windowsHide:true,timeout:180000,maxBuffer:4*1024*1024,encoding:'utf8',
    input:JSON.stringify({bin,args:json?[...args,'--json']:args})
  })
  // Raw CLI output may contain tokens, signed URLs, query data or internal paths.
  check(result.status===0&&!result.error,'CLI 调用失败，请核对登录状态、目标和权限')
  if(!json)return
  let response
  try{response=JSON.parse(result.stdout)}catch{throw new DeployError('CLI 未返回可识别的 JSON')}
  check(response&&response.data&&!response.error,'CLI 返回异常')
  return response.data
}

async function execute(args,bundle,{run=cli,recheck}={}){
  const {summary,release,files,images,sql}=bundle
  const {env,bucket,fingerprint,previewOnly}=summary
  const [action='plan',flag,id,option,confirmation]=args
  if(action==='plan'){
    check(args.length<=1,'用法 node scripts/cloudbase-deploy.cjs plan')
    return {...summary,action,remote:false}
  }
  check(['check','function','publish','verify','family-db','family-function','family-check'].includes(action)&&!previewOnly&&args.length===5&&
    flag==='--test-env'&&env===id&&option==='--confirm'&&confirmation===fingerprint,
    '仅限指定的独立测试环境，请先执行 plan 并确认目标与最新指纹')
  check(typeof recheck==='function','缺少本地目录复核')
  const tmp=fs.realpathSync(os.tmpdir())
  const cwd=fs.mkdtempSync(path.join(tmp,'moon-cloud-test-'))
  let step='目标预检'
  const call=(argv,json=true)=>run(cwd,[...argv,'-e',env],json)
  const query=async text=>{
    const result=await call(['postgres','query','--sql',text])
    check(result&&Array.isArray(result.Rows||[])&&Array.isArray(result.Columns||[]),'SQL 返回异常')
    return (result.Rows||[]).map(line=>JSON.parse(line))
  }
  const functions=async()=>{
    const out=[]
    for(let index=0;index<100;index++){
      const page=await call(['function','list','--limit','20','--offset',String(out.length)])
      check(Array.isArray(page.Functions)&&page.Functions.every(f=>typeof f.FunctionName==='string'),'函数清单不可用')
      out.push(...page.Functions)
      if(page.Functions.length===0||out.length>=page.TotalCount||
        (page.TotalCount==null&&page.Functions.length<20))return out
    }
    throw new DeployError('无法核对完整函数清单')
  }
  async function current(){
    const latest=await recheck()
    check(latest===fingerprint,'本地发布内容已经变化，请重新生成计划')
  }
  async function verify(){
    // Verify the SQL round trip and every chunk returned by the actual function.
    const expected=JSON.stringify(release).replaceAll('$','\\u0024')
    const rows=await query("SELECT CASE WHEN snapshot = $moon$"+expected+"$moon$::jsonb THEN 'ok' END AS verified FROM public.moon_catalog_test_v3 WHERE id='active'")
    check(rows.length===1&&rows[0][0]==='ok','PG 目录与发布快照不一致')
    const invoke=async req=>{
      const out=await call(['function','invoke',fn,'-d',JSON.stringify(req)])
      check(out.functionType==='Event'&&out.InvokeResult===0,'事件函数调用失败')
      const response=JSON.parse(out.RetMsg)
      const expected=dispatch(req,release,'database',response?.serverTime)
      check(!response?.error&&equal(response,expected),'云函数返回的目录不匹配，请检查函数权限与目标代次')
      return response
    }
    const request={op:'head',clientSchema:3}
    const head=await invoke(request)
    for(let part=0;part<head.partCount;part++){
      await invoke({op:'part',clientSchema:3,...version(head),part})
    }
    await invoke(request)
  }
  try{
    const family=action.startsWith('family-')
    const name=family?privateFn:fn
    fs.writeFileSync(path.join(cwd,'cloudbaserc.json'),JSON.stringify({envId:env,functionRoot:'./cloudfunctions',
      functions:[{name,runtime,handler:'index.main',installDependency:true}]}))
    const state=await query("SELECT id, COALESCE(obj_description(to_regclass('public.moon_catalog_test_v3'),'pg_class'), CASE WHEN to_regclass('public.moon_catalog_test_v3') IS NULL THEN 'new' ELSE 'unknown' END) FROM storage.buckets WHERE id='"+bucket+"'")
    check(state.length===1&&state[0][0]===bucket,'未找到目标 PG 存储桶')
    check(['new','first-moon:test:catalog:v3'].includes(state[0][1]),'已有同名表不属于当前项目')
    const existing=(await functions()).find(item=>item.FunctionName===name)
    if(family){
      // Never read a household record in a deployment command. Only inspect
      // schema ownership markers. The private migration is separate from publish.
      const markers=async()=>{
        const result=await query("SELECT CASE WHEN to_regnamespace('moon_household') IS NULL AND "+
          "to_regprocedure('public.moon_household_v1(text,text,bigint,jsonb)') IS NULL THEN 'new' "+
          "WHEN obj_description(to_regnamespace('moon_household'),'pg_namespace')='first-moon:test:household:v1' AND "+
          "obj_description(to_regclass('moon_household.accounts'),'pg_class')='first-moon:test:household:v1' AND "+
          "obj_description(to_regprocedure('public.moon_household_v1(text,text,bigint,jsonb)'),'pg_proc')='first-moon:test:household:v1' "+
          "THEN 'owned' ELSE 'unknown' END")
        check(result.length===1&&['new','owned'].includes(result[0][0]),'家庭档案数据库存在同名资源或结构不完整')
        return result[0][0]==='owned'
      }
      const installed=await markers()
      if(action==='family-check')return {...summary,action,installed,functionExists:!!existing}
      if(action==='family-db'){
        step='新建家庭档案表与访问函数'
        check(!installed,'已存在家庭档案表，不重复安装')
        await current()
        await query(files['data/household.sql'])
        check(await markers(),'未确认档案表创建成功')
        return {...summary,action,installed:true}
      }
      check(installed,'请先安装家庭档案表')
    }
    const tableExists=state[0][1]!=='new'
    const latest=tableExists?await query("SELECT snapshot->>'generation' FROM public.moon_catalog_test_v3 WHERE id='active'"):[]
    const generation=latest.length?Number(latest[0][0]):0
    check(Number.isSafeInteger(generation)&&generation>=0,'目标代次异常')
    if(action==='check')return {...summary,action,functionExists:!!existing,tableExists,generation}
    if(action==='function'||action==='family-function'){
      step='新建事件云函数'
      check(!existing,'已存在同名函数，脚本不会覆盖')
      await current()
      const dir='cloudfunctions/'+name+'/'
      fs.mkdirSync(path.join(cwd,dir),{recursive:true})
      for(const file of family?privateFiles:codeFiles)fs.writeFileSync(path.join(cwd,dir,file),files[dir+file],{flag:'wx'})
      const result=await call(['function','deploy',name])
      check(result.success&&result.results?.length===1&&result.results[0].name===name&&result.results[0].action==='create'&&
        result.results[0].status==='success'&&(await functions()).some(item=>item.FunctionName===name),'未确认新函数部署成功')
      return {...summary,action,created:true,functionName:name}
    }
    check(existing&&(!existing.Type||existing.Type==='Event'),'缺少测试事件函数，请先单独部署函数')
    check(generation<=release.generation,'远端目录已更新，请核对代次')
    step='图片核对'
    const inventory=images.size?await query("SELECT name FROM storage.objects WHERE bucket_id='"+bucket+
      "' AND name IN ("+[...images.keys()].map(k=>"'"+k+"'").join(',')+")"):[]
    const present=new Set(inventory.map(r=>r[0]))
    let uploaded=0,verified=0
    for(const [key,digest] of images){
      step='核对图片 '+(verified+1)+'/'+images.size
      if(!present.has(key)&&action==='publish'){
        const file='image-'+verified+'.png'
        fs.writeFileSync(path.join(cwd,file),files['storage/'+key],{flag:'wx'})
        // Default POST is create-only. Never pass --upsert or --use-put.
        await call(['storage','objects','upload',file,key,'-b',bucket,'--content-type','image/png'])
        uploaded++
      }
      const name='verify-'+verified+'.png'
      await call(['storage','objects','download',key,name,'-b',bucket],false)
      check(hash(fs.readFileSync(path.join(cwd,name)))===digest,'云端图片内容不同，停止发布，禁止覆盖')
      verified++
    }
    if(action==='publish'){
      step='复核本地版本'
      await current()
      step='原子切换目录'
      await query(sql)
    }
    step='远端回读，如已切换请先运行 verify'
    await verify()
    return {...summary,action,uploaded,verified}
  }catch(e){
    throw new DeployError(step+'未完成。'+(e instanceof DeployError?e.message:'请核对云端状态及操作权限'))
  }finally{
    if(path.dirname(cwd)===tmp&&path.basename(cwd).startsWith('moon-cloud-test-')&&fs.lstatSync(cwd).isDirectory()){
      fs.rmSync(cwd,{recursive:true,force:true})
    }
  }
}

async function main(){
  const settings=target(process.env)
  const desk=await require('./ops-service.cjs').createDesk()
  try{
    const load=async()=>{
      const snapshot=await desk.forBuild()
      return plan(snapshot,await prepare('database',snapshot,settings),settings)
    }
    const result=await execute(process.argv.slice(2),await load(),{recheck:async()=>(await load()).summary.fingerprint})
    console.log(JSON.stringify(result,null,2))
  }finally{await desk.close()}
}
if(require.main===module)main().catch(e=>{
  console.error(e instanceof DeployError?e.message:'无法生成部署计划，请检查本机数据库、版本和素材。')
  process.exitCode=1
})
module.exports={plan,execute,target}
