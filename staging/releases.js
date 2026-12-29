'use strict'

// All mutations operate on local copies of unreviewed test data. No database
// writes or publishing commands are part of the cloud function.
const {validateItem}=require('../miniprogram/catalog/contract')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')
const payload=['title','course','method','minutes','tags','ingredients','climate','soft','steps','group']
const copy=value=>JSON.parse(JSON.stringify(value))
function check(ok,reason){if(!ok)throw Error(reason)}

function validate(snapshot){
  // Check the stored rows too, even when paused or hidden by a block.
  check(snapshot&&Array.isArray(snapshot.items)&&snapshot.items.length>0&&snapshot.items.length<=300,'INVALID_SNAPSHOT')
  const ids=new Set(),images=new Map()
  for(const row of snapshot.items){
    validateItem(row)
    check(!ids.has(row.id),'DUPLICATE_ID')
    check(!images.has(row.art)||images.get(row.art)===row.imageVersion,'IMAGE_CONFLICT')
    ids.add(row.id)
    images.set(row.art,row.imageVersion)
  }
  const head=dispatch({op:'head',clientSchema:3},snapshot)
  check(!head.error,'INVALID_SNAPSHOT')
  return snapshot
}

function initial(catalog){
  const items=catalog.map(row=>{
    const {id,art,revision=1,imageVersion=1}=row
    const item={id,art,revision,imageVersion}
    for(const key of payload)if(row[key]!==undefined)item[key]=row[key]
    return copy(item)
  })
  return validate({channel:'moon-test',state:'active',releaseId:'menu-r1',generation:1,blockRevision:0,blocked:[],items})
}

function update(old,rows){
  check(Array.isArray(rows)&&rows.length>0&&rows.length<=300,'INVALID_UPDATE')
  const previous=new Map(old.map(row=>[row.id,row]))
  const images=new Map(old.map(row=>[row.art,row.imageVersion]))
  for(const row of rows){
    validateItem(row)
    const before=previous.get(row.id)
    if(images.has(row.art))check(row.imageVersion>=images.get(row.art),'IMAGE_REGRESSION')
    if(!before)continue
    const changed=payload.some(k=>JSON.stringify(row[k])!==JSON.stringify(before[k]))
    check(row.revision>=before.revision+(changed?1:0),'REVISION_CONFLICT')
    check(row.imageVersion>=before.imageVersion+(before.art!==row.art?1:0),'IMAGE_CONFLICT')
  }
  return copy(rows)
}

function next(snapshot,action,options={}){
  validate(snapshot)
  const {state,generation,blockRevision}=snapshot
  const out={channel:'moon-test',state,generation:generation+1,releaseId:'menu-r'+(generation+1),
    blockRevision,blocked:snapshot.blocked.slice(),items:copy(snapshot.items)}
  if(action==='update'){
    out.items=update(snapshot.items,options.items)
  }else if(action==='remove'){
    const {id}=options
    check(out.items.some(m=>m.id===id)&&!out.blocked.includes(id),'NOT_AVAILABLE')
    out.blocked.push(id)
    out.blockRevision++
  }else if(action==='pause'||action==='resume'){
    out.state=action==='pause'?'paused':'active'
  }else if(action==='rollback'){
    const previous=validate(options.snapshot)
    check(previous.generation<generation&&previous.blockRevision<=blockRevision&&
      previous.blocked.every(id=>out.blocked.includes(id)),'INVALID_ROLLBACK')
    // Restore the data only. A paused channel stays paused. The withdrawal
    // ledger and sequence counter always come from the current release.
    out.items=copy(previous.items)
  }else throw Error('INVALID_ACTION')
  if(out.items.every(m=>out.blocked.includes(m.id)))out.state='paused'
  return validate(out)
}

module.exports={initial,next}
