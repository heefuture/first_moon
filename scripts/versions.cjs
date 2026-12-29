'use strict'

// Append-only, local test releases. This script never opens a cloud connection.
const fs=require('node:fs')
const path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {isDeepStrictEqual:equal}=require('node:util')
const {initial,next}=require('../staging/releases')
const {catalog}=require('../planner/season')
const {createMenu}=require('../miniprogram/pages/today/menu')
const DIR=path.resolve(__dirname,'../output/初月-P3.4版本库')
const usage='node scripts/versions.cjs init | status | export <新文件> | update <完整数组文件> | remove <菜谱ID> | pause | resume | rollback <历史代次> [--expect <当前代次>]'
const check=(ok,why)=>{if(!ok)throw Error(why)}
const checksum=body=>createHash('sha256').update(JSON.stringify(body)).digest('hex')
const filename=n=>'menu-r'+n+'.json'
function generation(s){
  check(typeof s==='string'&&/^[1-9]\d*$/.test(s)&&Number.isSafeInteger(Number(s)),'INVALID_GENERATION')
  return Number(s)
}

function directory(dir,create=false){
  const parent=path.dirname(dir)
  if(parent!==dir)directory(parent,create)
  let entry=fs.lstatSync(dir,{throwIfNoEntry:false})
  if(!entry&&create){
    fs.mkdirSync(dir,{recursive:true})
    entry=fs.lstatSync(dir)
  }
  if(entry)check(entry.isDirectory()&&!entry.isSymbolicLink(),'UNSAFE_DIRECTORY')
  return !!entry
}
function read(file){
  const stat=fs.lstatSync(file)
  check(stat.isFile()&&!stat.isSymbolicLink()&&stat.size>0&&stat.size<=8*1024*1024,'INVALID_FILE')
  try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))}
  catch(_){throw Error('INVALID_JSON')}
}
function append(file,data){
  // Hard-link an already flushed sibling. A concurrent writer can win this
  // generation, but no platform's rename-over-existing semantics can replace it.
  const pending=path.join(path.dirname(file),'.pending-'+randomUUID())
  const fd=fs.openSync(pending,'wx',0o600)
  try{
    try{
      fs.writeFileSync(fd,JSON.stringify(data,null,2)+'\n')
      fs.fsyncSync(fd)
    }finally{fs.closeSync(fd)}
    try{fs.linkSync(pending,file)}
    catch(e){
      // Some filesystems disallow hard links. Use an exclusive copy there.
      // A reader that races an unfinished copy fails validation and can retry.
      if(!['EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS'].includes(e.code))throw e
      fs.copyFileSync(pending,file,fs.constants.COPYFILE_EXCL)
    }
  }finally{fs.unlinkSync(pending)}
}

// A rollback may point to earlier, immutable versions, but an ordinary update
// must allocate new numbers above *all* prior uses, including omitted rows.
function history(){
  const revisions=new Map(),byRecipe=new Map(),byArt=new Map()
  const remember=(table,key,value)=>table.set(key,Math.max(table.get(key)||0,value))
  return {
    add(items){
      for(const m of items){
        remember(revisions,m.id,m.revision)
        remember(byRecipe,m.id,m.imageVersion)
        remember(byArt,m.art,m.imageVersion)
      }
    },
    maxima(id,art){
      return {revision:revisions.get(id)||0,image:byRecipe.get(id)||0,art:byArt.get(art)||0}
    },
    checkUpdate(before,after){
      const current=new Map(before.map(m=>[m.id,m]))
      const images=new Map(before.map(m=>[m.art,m.imageVersion]))
      for(const m of after){
        const old=current.get(m.id)
        if(!old||m.revision!==old.revision)
          check(m.revision>(revisions.get(m.id)||0),'REUSED_REVISION '+m.id)
        if(!old||old.art!==m.art||old.imageVersion!==m.imageVersion){
          check(m.imageVersion>(byRecipe.get(m.id)||0),'REUSED_IMAGE '+m.id)
          if(images.get(m.art)!==m.imageVersion)
            check(m.imageVersion>(byArt.get(m.art)||0),'REUSED_ART '+m.art)
        }
      }
    }
  }
}

function transition(book,action,arg,items){
  const old=book.snapshots.at(-1)
  let result
  if(!old){
    check(action==='init'&&arg===null,'NOT_INITIALIZED')
    result=initial(items)
  }else{
    check(action!=='init','ALREADY_INITIALIZED')
    const options={}
    if(action==='remove')options.id=arg
    else if(action==='rollback'){
      check(Number.isSafeInteger(arg)&&arg>=1&&arg<old.generation,'INVALID_ROLLBACK')
      options.snapshot=book.snapshots[arg-1]
    }else{
      check(arg===null,'INVALID_ARGUMENT')
      if(action==='update')options.items=items
    }
    result=next(old,action,options)
    if(action==='update'){
      check(!equal(old.items,result.items),'NO_CHANGE')
      book.history.checkUpdate(old.items,result.items)
    }
    if(action==='resume'||action==='pause')check(result.state!==old.state,'NO_CHANGE')
  }
  createMenu(result.items)
  return result
}

// Optional operator notes are local archive metadata, never fields in the
// public snapshot. Leave the body and hash of older CLI releases untouched.
function validateAudit(a,action,snapshot){
  const text=(s,n)=>typeof s==='string'&&s.trim().length>0&&s.length<=n
  check(a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===5&&
    text(a.actor,300)&&text(a.note,2000)&&text(a.at,64)&&Number.isFinite(Date.parse(a.at))&&
    (action==='update'
      ?Number.isSafeInteger(a.recipeVersion)&&a.recipeVersion>0&&snapshot.items.some(m=>m.id===a.recipeId)
      :a.recipeId===''&&a.recipeVersion===0),'INVALID_AUDIT')
  return {actor:a.actor,note:a.note,at:a.at,recipeId:a.recipeId,recipeVersion:a.recipeVersion}
}

function open(dir){
  if(!directory(dir))return replay([])
  const files=fs.readdirSync(dir).filter(name=>!/^\.pending-[0-9a-f-]{36}$/.test(name))
  const names=new Set(files)
  return replay(files.map((_,index)=>{
    const file=filename(index+1)
    check(names.has(file),'ARCHIVE_GAP_OR_UNKNOWN_FILE')
    return read(path.join(dir,file))
  }))
}

// The legacy files and PostgreSQL rows represent the same ordered journal.
function replay(records){
  const book={snapshots:[],entries:[],history:history(),last:null}
  for(const record of records){
    const n=book.entries.length+1
    const {action,arg,previous,snapshot,hash}=record
    const body={action,arg,previous,snapshot}
    if(Object.hasOwn(record,'audit'))body.audit=validateAudit(record.audit,action,snapshot)
    check(equal(record,{...body,hash})&&previous===book.last&&hash===checksum(body),'ARCHIVE_DAMAGED')
    check(snapshot&&snapshot.generation===n&&snapshot.releaseId==='menu-r'+n,'INVALID_GENERATION')
    // Replaying each transition also checks blocked IDs, paused state and the
    // rollback target. Never trust an edited snapshot as an update base.
    const expected=transition(book,action,arg,snapshot.items)
    check(equal(expected,snapshot),'INVALID_HISTORY')
    book.history.add(snapshot.items)
    book.snapshots.push(snapshot)
    book.entries.push(record)
    book.last=hash
  }
  return book
}

function latest(dir=DIR){
  const result=open(path.resolve(dir)).snapshots.at(-1)
  check(result,'NOT_INITIALIZED')
  return result
}

function entries(dir){
  return open(path.resolve(dir)).entries
}

function prepareEntry(book,{action,arg=null,items,audit}){
  const snapshot=transition(book,action,arg,items)
  const body={action,arg,previous:book.last,snapshot}
  if(audit!==undefined)body.audit=validateAudit(audit,action,snapshot)
  return {...body,hash:checksum(body)}
}

function save(dir,book,options,preview=false){
  const entry=prepareEntry(book,options)
  if(!preview){
    directory(dir,true)
    append(path.join(dir,filename(entry.snapshot.generation)),entry)
  }
  return entry.snapshot
}

// Compute against one verified generation. The same checks and exclusive
// append apply to the CLI and to a local workbench commit.
function change(dir,expect,prepare,preview=false){
  dir=path.resolve(dir)
  const book=open(dir)
  const current=book.snapshots.at(-1)
  check(current&&current.generation===expect,'STALE_GENERATION')
  return save(dir,book,prepare(structuredClone(current),book.history.maxima),preview)
}

function run(args,dir=DIR){
  dir=path.resolve(dir)
  const [action,...params]=args
  const write=['update','remove','pause','resume','rollback'].includes(action)
  check(write||['init','status','export'].includes(action),usage)
  let expect
  if(write&&params.at(-2)==='--expect'){
    expect=generation(params.pop())
    params.pop()
  }
  check(params.length===(['export','update','remove','rollback'].includes(action)?1:0),usage)
  const book=open(dir),old=book.snapshots.at(-1)
  if(action!=='init')check(old,'NOT_INITIALIZED')
  if(expect!==undefined)check(old.generation===expect,'STALE_GENERATION')
  if(action==='status')return old
  if(action==='export'){
    const dest=path.resolve(params[0])
    const rel=path.relative(dir,dest)
    check(path.extname(dest)==='.json'&&(rel.startsWith('..'+path.sep)||path.isAbsolute(rel)),'EXPORT_OUTSIDE_ARCHIVE')
    check(directory(path.dirname(dest)),'INVALID_DIRECTORY')
    append(dest,old.items)
    return old
  }
  const arg=action==='rollback'?generation(params[0]):action==='remove'?params[0]:null
  const items=action==='update'?read(path.resolve(params[0])):catalog
  return save(dir,book,{action,arg,items})
}

if(require.main===module){
  try{
    const s=run(process.argv.slice(2))
    const total=s.state==='paused'?0:s.items.filter(m=>!s.blocked.includes(m.id)).length
    console.log('本机试做库 · '+s.releaseId+' · '+s.state+' · 可见 '+total+' 份 · 撤回 '+s.blocked.length+' 份 · 未上传')
    if(process.argv[2]==='export')console.log('已导出 '+process.argv[3])
  }catch(e){console.error(e.message);process.exitCode=1}
}
module.exports={DIR,latest,run,entries,change,replay,prepareEntry}
