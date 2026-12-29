'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {Pool}=require('pg')
const {isDeepStrictEqual:equal}=require('node:util')
const C=require('../workshop/core')
const archive=require('./versions.cjs')
const {forRecords}=require('./ops-versions.cjs')
const check=(ok,msg)=>{if(!ok)throw Error(msg)}

function developmentPool(){
  const url=process.env.MOON_DATABASE_URL
  const params=url?{connectionString:url}:require('./pg-dev.cjs').localConfig()
  const pool=new Pool({...params,max:6,connectionTimeoutMillis:5000,application_name:'first-moon-ops'})
  pool.on('error',()=>console.error('运营库连接已断开，请检查本机 PostgreSQL 服务'))
  return pool
}

async function transaction(pool,write,fn){
  const db=await pool.connect()
  let discard=false
  try{
    await db.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await db.query("SET LOCAL lock_timeout='8s'")
    const result=await fn(db)
    await db.query('COMMIT')
    return result
  }catch(error){
    try{await db.query('ROLLBACK')}catch{discard=true}
    throw error
  }finally{db.release(discard)}
}

async function install(db){
  // Serialize simultaneous first opens without requiring any extension.
  await db.query('SELECT pg_advisory_xact_lock(110307, 36)')
  const {rows}=await db.query("SELECT to_regnamespace('moon_ops') AS existing")
  if(!rows[0].existing){
    const sql=fs.readFileSync(path.resolve(__dirname,'../database/001-operations.sql'),'utf8')
    await db.query(sql)
  }
  const version=await db.query('SELECT version FROM moon_ops.schema_version')
  check(version.rowCount===1&&[1,2].includes(version.rows[0].version),'运营库结构版本不匹配，未写入数据')
  if(version.rows[0].version===1){
    await db.query(fs.readFileSync(path.resolve(__dirname,'../database/002-delivery.sql'),'utf8'))
  }
}

// P3.5 is read only, once. The PostgreSQL initialization marker is committed
// together with all recipes and the entire ordered release history.
function source({space,dir,versionDir,dictionary}){
  const seed=dictionary()
  const file=path.join(dir,'recipes.sqlite')
  const stat=fs.lstatSync(file,{throwIfNoEntry:false})
  const history=archive.entries(versionDir)
  if(!history.length)history.push(archive.prepareEntry(archive.replay([]),{action:'init',items:require('../planner/season').catalog}))
  let rows
  if(stat){
    check(stat.isFile()&&stat.nlink===1,'旧工作库文件异常')
    const {DatabaseSync}=require('node:sqlite')
    const legacy=new DatabaseSync(file,{readOnly:true})
    try{
      check(legacy.prepare('PRAGMA quick_check').get().quick_check==='ok','旧工作库完整性检查失败')
      rows=legacy.prepare('SELECT id,rev,body,changed FROM recipes ORDER BY rowid').all().map(v=>({
        id:v.id,rev:v.rev,body:JSON.parse(v.body),changed:v.changed||null}))
    }finally{legacy.close()}
  }else{
    rows=C.initial(seed).records.reverse().map(body=>({id:body.recipeId,rev:1,body,changed:null}))
  }
  check(rows.length>0&&rows.every(v=>v.id===v.body.recipeId&&Number.isSafeInteger(v.rev)&&v.rev>0),'旧工作库记录异常')
  const records=rows.map(v=>v.body)
  const refs=records.flatMap(r=>[...r.history,r].map(v=>({key:v.artKey})))
  const valid=C.restore({format:C.format,batch:seed.batch,records},{...seed,art:seed.art.concat(refs)})
  check(equal(valid.records,records),'旧工作稿无法无损迁移')
  if(space==='work')check(!JSON.stringify(records).includes('演练专用-'),'工作库存在模拟材料，请先核对')
  for(const entry of history){
    const a=entry.audit
    if(!a?.recipeId)continue
    const r=records.find(x=>x.recipeId===a.recipeId)
    check(r&&[...r.history,r].some(x=>x.recipeVersion===a.recipeVersion&&x.status==='已审'),'缺少发布对应的已审记录，请恢复完整备份')
  }
  return {rows,history,origin:stat?'sqlite':'seed'}
}

async function insertRows(db,space,rows){
  if(!rows.length)return
  await db.query(
    'INSERT INTO moon_ops.recipes(space,id,rev,body,changed_at) '+
    'SELECT $1,id,rev,body,changed FROM jsonb_to_recordset($2::jsonb) AS src(id text,rev integer,body jsonb,changed timestamptz)',
    [space,JSON.stringify(rows)])
}
async function append(db,space,entry){
  await db.query('INSERT INTO moon_ops.releases(space,generation,entry) VALUES ($1,$2,$3::json)',
    [space,entry.snapshot.generation,JSON.stringify(entry)])
}
async function journal(db,space){
  const {rows}=await db.query('SELECT entry FROM moon_ops.releases WHERE space=$1 ORDER BY generation',[space])
  return rows.map(r=>r.entry)
}

async function initialize(db,options){
  const {space}=options
  await install(db)
  const marker=await db.query('SELECT * FROM moon_ops.workspaces WHERE space=$1 FOR UPDATE',[space])
  if(marker.rowCount){
    const found=marker.rows[0]
    const current=await db.query('SELECT count(*)::integer AS total FROM moon_ops.recipes WHERE space=$1',[space])
    const entries=await journal(db,space)
    check(current.rows[0].total>=found.initial_count&&entries.length>=found.initial_generation,'运营库不完整，请从备份恢复')
    archive.replay(entries)
    return {space,created:false,origin:found.origin,count:current.rows[0].total,generation:entries.length}
  }
  const {rows,history,origin}=source(options)
  await db.query('INSERT INTO moon_ops.workspaces(space,origin,initial_count,initial_generation) VALUES ($1,$2,$3,$4)',
    [space,origin,rows.length,history.length])
  await insertRows(db,space,rows)
  for(const entry of history)await append(db,space,entry)
  const saved=await db.query('SELECT id,rev,body,changed_at FROM moon_ops.recipes WHERE space=$1 ORDER BY sequence_id',[space])
  const restored=saved.rows.map(r=>({id:r.id,rev:r.rev,body:r.body,changed:r.changed_at?.toISOString()||null}))
  check(equal(restored,rows)&&equal(await journal(db,space),history),'工作稿或发布记录校验不一致，迁移已回滚')
  return {space,created:true,origin,count:rows.length,generation:history.length}
}

async function openStore(options){
  const {space}=options
  const pool=options.pool||developmentPool()
  const close=async()=>{if(!options.pool)await pool.end()}
  let migration
  try{migration=await transaction(pool,true,db=>initialize(db,options))}
  catch(error){await close();throw error}
  // One writer per workspace. Reads see one MVCC snapshot across all tables.
  // Duplicate browser submissions still have to match rev and generation.
  async function run(write,withHistory,fn){
    return transaction(pool,write,async db=>{
      if(write){
        const locked=await db.query('SELECT space FROM moon_ops.workspaces WHERE space=$1 FOR UPDATE',[space])
        check(locked.rowCount===1,'工作区未初始化')
      }
      const result=await db.query('SELECT id,rev,body FROM moon_ops.recipes WHERE space=$1 ORDER BY changed_at DESC NULLS LAST,sequence_id DESC',[space])
      const journalState=withHistory?forRecords(await journal(db,space)):null
      const changes=[],updates=[]
      const value=await fn({
        db,rows:result.rows,versions:journalState?.versions,
        insert(body,changed){changes.push({id:body.recipeId,rev:1,body,changed})},
        update(body,rev,changed){updates.push({body,rev,changed})}
      })
      await insertRows(db,space,changes)
      for(const {body,rev,changed} of updates){
        const update=await db.query('UPDATE moon_ops.recipes SET body=$1,changed_at=$2,rev=rev+1 WHERE space=$3 AND id=$4 AND rev=$5',
          [body,changed,space,body.recipeId,rev])
        check(update.rowCount===1,'记录已变更，请刷新')
      }
      const entry=journalState?.pending()
      if(entry)await append(db,space,entry)
      return value
    })
  }
  return {migration,run,close,read:fn=>transaction(pool,false,fn)}
}
module.exports={openStore,developmentPool}
