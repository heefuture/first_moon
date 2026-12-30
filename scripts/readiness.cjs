'use strict'
// Local evidence only. No platform login, remote DB, CLI, migration, or publication.
const fs=require('node:fs')
const path=require('node:path')
const {isDeepStrictEqual:equal}=require('node:util')
const {randomUUID}=require('node:crypto')
const {initial}=require('../staging/releases')
const {catalog}=require('../planner/season')
const {forRecords}=require('./ops-versions.cjs')
const {seed,toItem}=require('./ops-record.cjs')
const {publicSnapshot}=require('./pg-export.cjs')
const {makeBundle,createBucket}=require('./deploy-assets.cjs')
const {prepare}=require('./cloud-project.cjs')
const {target,plan}=require('./cloudbase-deploy.cjs')
const C=require('../workshop/core')
const root=path.resolve(__dirname,'..')
const sections={offline:'本机联调',test:'微信云测试',production:'上线前'}
const reasons={
  unsigned:'当前版本未关联双重复核',
  expired:'营养复核或授权到期',
  mismatch:'审校记录、发布内容或权益凭据需核对',
  image:'发布图片缺失或无法校验'
}
const budget=1536*1024
const exists=name=>{
  const file=path.resolve(root,name)
  return fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()&&fs.realpathSync(file)===file
}

// createDesk() also initializes a new database. The check must never do so.
// Query only work releases, recipes, delivery receipts and the schema catalog.
// Never fetch family documents, check-ins, photo metadata or private objects.
async function readWork(client){
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try{
    await client.query("SET LOCAL statement_timeout='5s'")
    const query=async sql=>(await client.query(sql)).rows
    const [schema]=await query(
      "SELECT (SELECT version FROM moon_ops.schema_version) AS version, "+
      "to_regclass('moon_household.accounts') IS NOT NULL AND "+
      "to_regprocedure('public.moon_household_v1(text,text,bigint,jsonb)') IS NOT NULL AS household, "+
      "to_regclass('moon_album.accounts') IS NOT NULL AND to_regclass('moon_album.media') IS NOT NULL AS album, "+
      "to_regclass('moon_sim_work.moon_catalog_test_v3') IS NOT NULL AS simulated")
    // Check RLS and direct public/anonymous grants from PostgreSQL metadata.
    // This does not certify inherited permissions or a real CloudBase gateway.
    const [access]=await query(`
      WITH clients AS (
        SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')
        UNION ALL SELECT 0::oid
      )
      SELECT count(*)=3 AND bool_and(c.relrowsecurity AND NOT EXISTS (
        SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
        JOIN clients ON a.grantee=clients.oid
      )) AND EXISTS (
        SELECT FROM pg_proc p
        WHERE p.oid=to_regprocedure('public.moon_household_v1(text,text,bigint,jsonb)')
          AND NOT EXISTS (
            SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
            JOIN clients ON a.grantee=clients.oid
          )
      ) AS restricted
      FROM pg_class c WHERE c.oid IN (to_regclass('moon_album.accounts'),
        to_regclass('moon_album.media'),to_regclass('moon_household.accounts'))`)
    schema.restricted=access.restricted
    const entries=await query("SELECT entry FROM moon_ops.releases WHERE space='work' ORDER BY generation")
    const records=await query("SELECT body FROM moon_ops.recipes WHERE space='work'")
    const {versions}=forRecords(entries.map(r=>r.entry))
    const source={schema,snapshot:versions.latest(),timeline:versions.list(),records:records.map(r=>r.body)}
    if(schema.version===2&&schema.simulated){
      const [row]=await query("SELECT j.status,j.generation,j.receipt->>'digest' AS digest,s.snapshot "+
        "FROM moon_ops.delivery_jobs j LEFT JOIN moon_sim_work.moon_catalog_test_v3 s ON s.id='active' "+
        "WHERE j.space='work' ORDER BY j.generation DESC LIMIT 1")
      source.delivery=row
    }
    return source
  }finally{await client.query('ROLLBACK')}
}

async function localWork(){
  const config=require('./pg-dev.cjs').localConfig()
  const db=new (require('pg').Client)({...config,application_name:'moon_readiness'})
  db.on('error',()=>{})
  try{await db.connect();return await readWork(db)}
  finally{await db.end()}
}

function review(meal,record,audit,dictionary,day){
  if(!audit)return 'unsigned'
  if(!record||!dictionary)return 'mismatch'
  try{
    // A newer draft may exist. Replay the history, then compare the exact
    // approved revision against every public field on the currently served dish.
    const art=dictionary.art.concat([...record.history,record].map(r=>({key:r.artKey})))
    const lookup={...dictionary,recipes:[],art}
    const [canonical]=C.restore({format:C.format,batch:lookup.batch,records:[record]},lookup).records
    const proof=canonical.history.concat(canonical).find(r=>r.recipeVersion===audit.recipeVersion)
    if(!proof||proof.status!=='已审'||JSON.stringify(proof).includes('演练专用-')||
      proof.events.some(e=>e.day>day))return 'mismatch'
    if(C.stage(proof,day)!=='已审')return 'expired'
    const projected={...toItem(proof,lookup),revision:meal.revision,imageVersion:meal.imageVersion}
    if(C.issues(proof,lookup,day).length||!equal(projected,meal))return 'mismatch'
    return null
  }catch{return 'mismatch'}
}

function readImage(art,version){
  const published='design/food/versions/'+art+'/v'+version+'.png'
  const fallback='miniprogram/plates/'+art+'.png'
  const file=version===1&&!art.startsWith('upload-')&&!fs.existsSync(path.join(root,published))?fallback:published
  if(!exists(file)||fs.statSync(path.join(root,file)).size>512*1024)return null
  return fs.readFileSync(path.join(root,file))
}

function coverage(source,day,loadImage=readImage){
  const {snapshot,timeline=[],records=[]}=source
  const visible=publicSnapshot(snapshot)
  const byId=new Map(records.map(r=>[r.recipeId,r]))
  const images=new Map(),gaps=[]
  let dictionary,reviewed=0
  try{dictionary=seed()}catch{/* Any affected approval stays unresolved. */}
  for(const meal of visible.items){
    const proof=timeline.find(v=>v.audit?.recipeId===meal.id&&v.revision===meal.revision)
    const issue=review(meal,byId.get(meal.id),proof?.audit,dictionary,day)
    const missing=issue?[issue]:[]
    if(!issue)reviewed++
    const key=meal.art+'/'+meal.imageVersion
    if(!images.has(key)){
      // Reuse deployment's pixel, size, checksum and static-PNG checks.
      try{
        makeBundle({...visible,items:[meal]},{readImage:loadImage})
        images.set(key,true)
      }catch{images.set(key,false)}
    }
    if(!images.get(key))missing.push('image')
    if(missing.length)gaps.push({id:meal.id,reasons:missing})
  }
  return {release:visible.releaseId,state:visible.state,visible:visible.items.length,
    reviewed,requiredImages:images.size,images:[...images.values()].filter(Boolean).length,gaps}
}

function matchesSimulation(source){
  const r=source.delivery
  if(r?.status!=='synced'||r.generation!==source.snapshot.generation)return false
  try{
    const b=makeBundle(source.snapshot,{readImage,allowPlaceholder:!fs.existsSync(path.join(root,'miniprogram/plates'))})
    if(b.digest!==r.digest||!equal(r.snapshot,b.snapshot))return false
    const bucket=createBucket(path.join(root,'output/初月-P3.5运营后台/work/sim-bucket'))
    return b.images.every(img=>img.bytes.equals(bucket.get(img.art,img.version)))
  }catch{return false}
}

async function packageBytes(mode,snapshot){
  try{
    const placeholder=target({})
    const files=await prepare(mode,snapshot,placeholder)
    if(mode==='database')plan(snapshot,files,placeholder)
    const expected=['album.js','album.wxml','album.wxss','journal.js','household.js']
    const mini=Object.keys(files).filter(k=>k.startsWith('miniprogram/'))
    if(expected.some(name=>!mini.includes('miniprogram/pages/today/'+name)))return null
    // Resolve static relative JS imports and WXML/WXSS includes against the
    // generated project, rather than accepting files present only in the repo.
    for(const key of mini){
      if(!/\.(js|wxml|wxss)$/.test(key))continue
      const pattern=key.endsWith('.js')?/require\(\s*["'](\.[^"']+)["']\s*\)/g:/(?:<include\s+src=|@import\s+)["'](\.[^"']+)["']/g
      for(const [,ref] of files[key].toString().matchAll(pattern)){
        const file=path.posix.join(path.posix.dirname(key),ref)
        if(!file.startsWith('miniprogram/')||![file,file+'.js',file+'.json',file+'/index.js'].some(k=>Object.hasOwn(files,k)))return null
      }
    }
    return mini.reduce((n,k)=>n+Buffer.byteLength(files[k]),0)
  }catch{return null}
}

async function inspect({sourceOnly=false,env=process.env,load=localWork,now=Date.now()}={}){
  const day=new Date(now+28800000).toISOString().slice(0,10)
  const checks=[]
  function check(section,id,title,ok,next){
    checks.push({section,id,title,ok:!!ok,next:ok?'':next})
  }
  let work,configured=false
  const external=!!env.MOON_DATABASE_URL
  if(!sourceOnly&&!external)try{work=await load()}catch{/* Report only a generic next step. */}
  try{configured=!!env.WX_TEST_ENV&&target(env).env===env.WX_TEST_ENV}catch{/* Never log input. */}
  const source=work||{snapshot:initial(catalog)}
  const results=coverage(source,day)
  const {visible,reviewed,images,requiredImages}=results
  const code=['database/001-operations.sql','database/002-delivery.sql','database/003-household.sql','database/004-album.sql',
    'cloudfunctions/moonCatalog/index.js','cloudfunctions/moonHousehold/index.js','scripts/album-pg.cjs',
    'scripts/pg-migrate.cjs','scripts/cloud-project.cjs','scripts/cloudbase-deploy.cjs','miniprogram/pages/today/album.js']
  check('offline','source','迁移、函数与相册文件齐全',code.every(exists),'检查仓库和当前分支，恢复缺失的源文件。')
  check('offline','work','读取本机工作区发布链',work,sourceOnly?'去掉 --source-only 后复查。':
    external?'当前有自定义数据库配置，已跳过连接。仅支持内置项目实例。':'先启动项目数据库并迁移。已有库若读取失败，请核对版本链与备份。')
  check('offline','tables','运营库结构版本 2、家庭与相册表已安装',
    work?.schema.version===2&&work.schema.household&&work.schema.album,'检查迁移结果，运行 npm run db:migrate 后再查。')
  check('offline','permissions','三张私有表启用行级安全，表与档案函数无公开或客户端直接授权',
    work?.schema.restricted,'暂停私人数据联调，检查私有表的行级安全、PUBLIC、anon 和 authenticated 的直接权限。')
  check('offline','directory','工作区处于下发状态',work&&visible>0,'先核对暂停和撤回原因，确认有可用的试用目录。')
  check('offline','simulation','工作区、模拟端目录、任务与图像摘要一致',work&&matchesSimulation(work),
    '在后台版本记录中核对状态，按提示首次同步或重试。')
  const sizes={}
  for(const mode of ['local','database']){
    sizes[mode]=await packageBytes(mode,source.snapshot)
    const label=mode==='local'?'本机':'云测试'
    const size=sizes[mode]===null?'无法估算':(sizes[mode]/1024).toFixed(1)+' KiB'
    check(mode==='local'?'offline':'test',mode+'-build',label+'工程包 · '+size,
      sizes[mode]>0&&sizes[mode]<=budget,'检查配套图稿、依赖白名单和 1536 KiB 项目预算。')
  }
  check('test','pictures','可校验的版本图 '+images+' / '+requiredImages,work&&images>0&&images===requiredImages,
    '按下方清单补齐版本图片。模拟占位图不能用于云测试。')
  check('test','target','三项测试目标配置格式',configured,'单独配置 WX_TEST_APPID、WX_TEST_ENV 和 WX_TEST_BUCKET，检查测试环境归属。')
  check('test','account','真实环境与账号隔离',false,'按部署手册核实关联、网关、函数身份、私有表、双账号隔离和图片读取。')
  check('test','device','双平台真机',false,'验证实际包体、断网、切后台、恢复、跨日、撤回、删除、清理重试。')
  check('production','proof','与当前发布版本匹配的有效双复核记录 '+reviewed+' / '+visible,
    work&&visible>0&&reviewed===visible,'按公开编号补齐试做、核算、成分授权、图文权益与复核。复核后发布对应版本。')
  check('production','rights','内容与图片正式使用范围',false,'逐项核实凭据真实性、专业复核资质、用途及有效期。内审记录不能替代授权。')
  check('production','weather','天气和定位',false,'核实天气许可、署名、合法域名、用户确认、拒绝定位和超时降级。')
  check('production','album','相册与隐私',false,'相册只完成本机模拟。核实用途告知、授权撤回、访问隔离、真实审核、删除与清理。')
  check('production','release','正式发布',false,'隔离生产资源，移除试用内容和模拟入口。另行取得发布授权并完成平台审核。')
  return {schema:1,day,source:work?'work':'sample',catalog:results,sizes,checks}
}

function markdown(report){
  const c=report.catalog
  const lines=['# P4 上线检查','',report.day+' · 北京时间 · 仅本机检查，未连接微信或发布。',
    '',report.source==='work'?'工作区 '+c.release+'，当前可见 '+c.visible+' 份。':'未读取工作区，以下为内置样例，不能代表真实审校或部署状态。']
  for(const [section,title] of Object.entries(sections)){
    lines.push('','## '+title,'')
    for(const row of report.checks.filter(v=>v.section===section)){
      lines.push('- ['+(row.ok?'x':' ')+'] '+row.title+(row.ok?'':'。'+row.next))
    }
  }
  lines.push('','## 菜谱缺口','','只列可见的公开菜谱编号。同一配图按图片与版本去重。')
  for(const gap of c.gaps)lines.push('- `'+gap.id+'` · '+gap.reasons.map(k=>reasons[k]).join('、'))
  return lines.join('\n')+'\n'
}

function save(report,base=root){
  const dir=path.join(base,'output/P4')
  for(const folder of [path.dirname(dir),dir]){
    if(!fs.existsSync(folder))fs.mkdirSync(folder)
    if(!fs.lstatSync(folder).isDirectory()||fs.realpathSync(folder)!==folder)throw Error('Unsafe output')
  }
  for(const [file,data] of [['readiness.json',JSON.stringify(report,null,2)+'\n'],['readiness.md',markdown(report)]]){
    const dest=path.join(dir,file)
    const tmp=dest+'.'+randomUUID()+'.tmp'
    fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600})
    try{fs.renameSync(tmp,dest)}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
  }
}

async function main(args){
  if(args.some(a=>!['--source-only','--strict','--strict=offline'].includes(a))){
    throw Error('Bad arguments')
  }
  const report=await inspect({sourceOnly:args.includes('--source-only')})
  save(report)
  console.log(markdown(report).split('## 菜谱缺口')[0].trim())
  console.log('完整结果见 output/P4/readiness.md 和 readiness.json')
  if(report.checks.some(c=>!c.ok&&(args.includes('--strict')||args.includes('--strict=offline')&&c.section==='offline')))process.exitCode=2
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{
  console.error('无法生成检查清单，请核对参数、项目文件与输出目录。')
  process.exitCode=1
})
module.exports={readWork,localWork,readImage,review,coverage,inspect,markdown,save}
