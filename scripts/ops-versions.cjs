'use strict'

// The caller owns P1 approvals and image preparation. This adapter accepts
// only a projected recipe and keeps the P3.4 archive as the source of truth.
const path=require('node:path')
const {isDeepStrictEqual:equal}=require('node:util')
const {validateItem}=require('../miniprogram/catalog/contract')
const archive=require('./versions.cjs')

const labels={init:'初始化试做库',publish:'发布菜谱',update:'更新目录',remove:'撤回菜谱',
  pause:'暂停下发',resume:'恢复下发',rollback:'回滚版本'}
const fields={title:'菜名',course:'分类',method:'做法类型',minutes:'耗时',ingredients:'食材与用量',
  steps:'做法步骤',tags:'食材标签',group:'食材分组',climate:'气候偏好',soft:'口感'}
function check(ok,reason){if(!ok)throw Error(reason)}
const index=s=>new Map(s.items.map(row=>[row.id,row]))
function differences(before,after){
  const a=index(before),b=index(after)
  const prior=new Set(before.blocked),blocked=new Set(after.blocked)
  const changes=[]
  for(const id of new Set([...a.keys(),...b.keys()])){
    const old=a.get(id),row=b.get(id)
    const add=(kind,fields)=>changes.push({id,title:(row||old).title,kind,fields})
    if(blocked.has(id)){
      if(!prior.has(id))add('撤回',['从推荐和候选中移除'])
    }else if(!old)add('新增',['完整配方','配图'])
    else if(!row)add('移除',['从本版目录移除'])
    else{
      const items=Object.keys(fields).filter(k=>!equal(old[k],row[k])).map(k=>fields[k])
      if(old.art!==row.art||old.imageVersion!==row.imageVersion)items.push('配图')
      if(old.revision!==row.revision)items.push('配方版本')
      if(items.length)add('修改',items)
    }
  }
  if(before.state!==after.state||!changes.length){
    const text=before.state===after.state?'切换代次，保留当前撤回记录':
      after.state==='paused'?labels.pause:labels.resume
    changes.push({id:'',title:'菜谱目录',kind:'修改',fields:[text]})
  }
  return changes
}

function publish(current,maxima,item){
  validateItem(item)
  const {id,art}=item
  check(!current.blocked.includes(id),'RECIPE_BLOCKED')
  const old=current.items.find(m=>m.id===id)
  // A rollback can place both clocks behind versions seen by other devices.
  const max=maxima(id,art)
  const shared=current.items.find(m=>m.id!==id&&m.art===art)
  let imageVersion
  if(old&&old.art===art)imageVersion=old.imageVersion
  else if(shared){
    // Sharing an existing image must not silently change another dish.
    check(shared.imageVersion>max.image,'IMAGE_CONFLICT')
    imageVersion=shared.imageVersion
  }else imageVersion=Math.max(max.image,max.art)+1
  const row={...item,revision:max.revision+1,imageVersion}
  const items=old?current.items.map(m=>m.id===id?row:m):current.items.concat(row)
  return {action:'update',items}
}

function createVersions(dir){
  check(typeof dir==='string'&&dir.trim(),'INVALID_DIRECTORY')
  dir=path.resolve(dir)
  if(!archive.entries(dir).length)archive.run(['init'],dir)
  return fromArchive(()=>archive.entries(dir),(expect,prepare,preview)=>archive.change(dir,expect,prepare,preview))
}

// Within a PostgreSQL transaction, a preview cannot append to the journal.
// The store inserts a pending entry only after the caller has finished its checks.
function forRecords(records){
  const book=archive.replay(records)
  const current=book.snapshots.at(-1)
  check(current,'NOT_INITIALIZED')
  let pending
  const versions=fromArchive(()=>records,(expect,prepare,preview)=>{
    check(current.generation===expect&&!pending,'STALE_GENERATION')
    const entry=archive.prepareEntry(book,prepare(structuredClone(current),book.history.maxima))
    if(!preview)pending=entry
    return entry.snapshot
  })
  return {versions,pending:()=>pending}
}

function fromArchive(read,change){
  function list(){
    const records=read()
    return records.map(({snapshot,action,arg,audit},i)=>{
      const {generation,releaseId,state,items,blocked}=snapshot
      const denied=new Set(blocked)
      const total=state==='paused'?0:items.filter(m=>!denied.has(m.id)).length
      const released=audit?.recipeId&&items.find(m=>m.id===audit.recipeId)
      if(released)action='publish'
      else if(action==='update'){
        const diff=differences(records[i-1].snapshot,snapshot)
        if(diff.length===1&&['新增','修改'].includes(diff[0].kind)&&diff[0].id)action='publish'
      }
      return {generation,releaseId,action,label:labels[action],state,total,blockedCount:blocked.length,arg,
        ...(audit?{audit}:{}),...(released?{revision:released.revision}:{})}
    }).reverse()
  }
  function at(n){
    check(Number.isSafeInteger(n)&&n>0,'INVALID_GENERATION')
    const record=read()[n-1]
    check(record,'INVALID_GENERATION')
    return record.snapshot
  }
  function apply(action,options={},preview){
    const {expect,item,id,target,audit}=options
    let before
    const snapshot=change(expect,(current,maxima)=>{
      before=current
      if(action==='publish'){
        if(audit!==undefined)check(audit?.recipeId===item?.id,'INVALID_AUDIT')
        return {...publish(current,maxima,item),audit}
      }
      if(action==='remove')return {action,arg:id,audit}
      if(action==='rollback')return {action,arg:target,audit}
      check(action==='pause'||action==='resume','INVALID_ACTION')
      return {action,audit}
    },preview)
    return preview?{snapshot,changes:differences(before,snapshot)}:snapshot
  }
  return {list,at,latest:()=>read().at(-1).snapshot,
    preview:(action,options)=>apply(action,options,true),
    commit:(action,options)=>apply(action,options,false)}
}

module.exports={createVersions,forRecords}
