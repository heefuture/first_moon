'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const C=require('../workshop/core')
const {seed,inspect,toItem}=require('./ops-record.cjs')
const {createArt}=require('./ops-art.cjs')
const {createVersions}=require('./ops-versions.cjs')
const {DIR}=require('./versions.cjs')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')
const {isDeepStrictEqual:equal}=require('node:util')
const root=path.resolve(__dirname,'..')
const workspace=path.join(root,'output','初月-P3.5运营后台')
const check=(ok,why)=>{if(!ok)throw Error(why)}
const id=()=> 'local-'+randomUUID()
const date=now=>new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
const complete=v=>typeof v==='string'&&v.trim()&&v.length<=300
const courseSlots=key=>['breakfast','snack'].includes(key)?[key]:['lunch','dinner']
function guardDraft(old,r){
  const changed=(...keys)=>keys.some(k=>!equal(old[k],r[k]))
  const cleared=[]
  const clear=(key,title)=>{
    if(old[key]&&r[key]===old[key]){r[key]='';cleared.push(title)}
  }
  if(changed('artKey'))clear('imageRights','图片授权')
  if(changed('title','steps','method','sourceRef'))clear('textRights','文字授权')
  if(changed('ingredients'))clear('allergenRef','过敏原复核单')
  if(changed('ingredients','steps','method','scope','course','slots','measuredYieldG','servings','calcMethod')){
    clear('calculationRef','核算单')
    if(Object.values(old.nutrition).some(x=>x!=null)&&equal(old.nutrition,r.nutrition)){
      r.nutrition=C.draft('').nutrition
      cleared.push('营养核算结果')
    }
  }
  return cleared
}
// Simulated evidence is created only in the physically separate rehearsal desk.
function example(dictionary){
  const r=C.draft(id())
  Object.assign(r,{title:'演练 · 苹果小盅',editor:'演练编辑',cook:'演练试做',calculator:'演练核算',
    course:'snack',slots:['snack'],method:'清蒸',texture:'软烂',climate:'warm',scope:'仅供流程演练，不供食用',
    artKey:'steam-apple',declaredMinutes:12,servings:1,measuredYieldG:90,prepMinutes:3,cookMinutes:9,
    licenseUntil:'permanent',steps:['演练步骤一，核对模拟用量。','演练步骤二，核对试做记录。'],
    notes:'全部数据均为虚构，仅验证软件流程。'})
  for(const key of ['sourceRef','textRights','imageRights','rightsScope','testCookRef','calcMethod','calculationRef','allergenRef'])r[key]='演练专用-'+key
  for(const key of Object.keys(r.nutrition))r.nutrition[key]=1
  const food=C.chooseFood(C.line(1),'苹果',dictionary)
  Object.assign(food,{amount:'100 克',edibleG:100})
  for(const key of ['state','spec','retention','mappingRef','compositionRef','rightsRef','allergen'])food[key]='演练专用-'+key
  r.ingredients=[food]
  return r
}
function createDesk({base=workspace,lab=false,clock=()=>new Date(),versionDir,imageDir}={}){
  const dir=path.join(base,lab?'lab':'work')
  fs.mkdirSync(dir,{recursive:true})
  check(fs.realpathSync(dir)===dir,'工作目录不能是链接')
  const versions=createVersions(versionDir||(lab||base!==workspace?path.join(dir,'versions'):DIR))
  const publicImages=imageDir||(lab||base!==workspace?path.join(dir,'images'):path.join(root,'design/food/versions'))
  const art=createArt({dir:path.join(dir,'uploads')})
  const original=seed()
  function dictionary(){
    const uploads=art.keys().map((key,index)=>({key,label:'上传图片 '+(index+1)}))
    return {...original,art:[...uploads,...original.art]}
  }
  const filename=path.join(dir,'recipes.sqlite')
  if(fs.existsSync(filename))check(fs.lstatSync(filename).isFile(),'工作台数据文件异常')
  const db=new DatabaseSync(filename)
  db.exec('PRAGMA busy_timeout=2500; CREATE TABLE IF NOT EXISTS recipes (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL, changed TEXT NOT NULL)')
  const all=db.prepare('SELECT * FROM recipes ORDER BY changed DESC,rowid DESC')
  const insert=db.prepare('INSERT INTO recipes VALUES(?,1,?,?)')
  const update=db.prepare('UPDATE recipes SET rev=rev+1,body=?,changed=? WHERE id=? AND rev=?')
  function transaction(action){
    db.exec('BEGIN IMMEDIATE')
    try{const value=action();db.exec('COMMIT');return value}
    catch(e){db.exec('ROLLBACK');throw e}
  }
  transaction(()=>{
    if(!db.prepare('SELECT id FROM recipes LIMIT 1').get()){
      const rows=C.initial(original).records
      for(const r of rows.slice().reverse())insert.run(r.recipeId,JSON.stringify(r),'')
    }
  })
  function load(){
    const rows=all.all()
    return {records:rows.map(x=>JSON.parse(x.body)),revs:new Map(rows.map(x=>[x.id,x.rev])),seed:dictionary(),today:date(clock())}
  }
  const find=(l,key)=>{const r=l.records.find(x=>x.recipeId===key);check(r,'菜谱不存在');return r}
  function checkRow(l,key,rev){
    const r=find(l,key)
    check(l.revs.get(key)===rev,'菜谱已在别处修改，请刷新后核对')
    return r
  }
  function canonical(r,l){
    // Missing uploads must not prevent reading an old approval or starting a repair.
    // Submission and publication separately verify the current file and its key.
    const art=l.seed.art.concat([...r.history,r].map(v=>({key:v.artKey})))
    return C.restore({format:C.format,batch:l.seed.batch,records:[r]},{...l.seed,art,recipes:[]}).records[0]
  }
  function details(r,l){
    const inspection=inspect(r,l.seed)
    const issues=C.issues(r,l.seed,l.today,l.records)
    for(const message of inspection.errors)issues.push({tab:'compat',message})
    if(r.artKey){
      let present=false
      try{present=!!art.get(r.artKey,true)}catch{/* Keep the record accessible for repair. */}
      if(!present)issues.push({tab:'base',message:'配图文件缺失或损坏，请恢复原图或更换图片'})
    }
    return {record:r,rev:l.revs.get(r.recipeId),issues,allergens:inspection.allergens,tags:inspection.tags,phase:C.stage(r,l.today)}
  }
  // A working draft may be newer than the revision currently visible on a device.
  function signedRows(l,snapshot,timeline){
    const items=new Map(snapshot.items.map(m=>[m.id,m]))
    const signed=new Map(),expired=[]
    for(const {audit,revision} of timeline){
      const key=audit?.recipeId
      if(!key||snapshot.blocked.includes(key)||!items.has(key)||items.get(key).revision!==revision)continue
      const r=l.records.find(v=>v.recipeId===key)
      const proof=r&&r.history.concat(r).find(v=>v.recipeVersion===audit.recipeVersion)
      if(!proof||C.stage(proof,l.today)!=='已审')expired.push(items.get(key).title)
      signed.set(key,audit.recipeVersion)
    }
    return {signed,expired,visible:items}
  }
  function state(){
    const l=load(),live=versions.latest(),timeline=versions.list()
    const {signed,expired,visible}=signedRows(l,live,timeline)
    const rows=l.records.map(r=>{
      const item=visible.get(r.recipeId)
      const withdrawn=live.blocked.includes(r.recipeId)
      const released=withdrawn?0:(signed.get(r.recipeId)||0)
      const phase=C.stage(r,l.today)
      const archived=timeline.some(v=>v.audit?.recipeId===r.recipeId&&v.audit.recipeVersion===r.recipeVersion)
      let status=phase
      if(phase==='已审'){
        if(withdrawn)status='已撤回'
        else if(released===r.recipeVersion)status='已发布'
        else if(archived)status='已回滚'
      }
      return {id:r.recipeId,title:r.title,course:r.course,artKey:r.artKey,version:r.recipeVersion,phase,rev:l.revs.get(r.recipeId),
        status,withdrawn,released,listed:!!item&&!withdrawn,
        minutes:r.prepMinutes!=null&&r.cookMinutes!=null?r.prepMinutes+r.cookMinutes:r.declaredMinutes,
        ingredients:r.ingredients.map(i=>i.name),editor:r.editor,method:r.method,checks:r.events.filter(e=>e.action.endsWith('复核')).length}
    })
    return {lab,rows,timeline,expired,today:l.today,active:live.state==='active',generation:live.generation,channel:live.channel,
      blocked:live.blocked,foodTable:l.seed.foodTable.map(({name,foodId,foodVersion,unit})=>({name,foodId,foodVersion,unit})),
      art:l.seed.art.map(({key,label})=>({key,label}))}
  }
  function change(action,input){
    return transaction(()=>{
      const l=load(),at=clock().toISOString()
      if(action==='import'||action==='new'||action==='example'){
        check(action!=='example'||lab,'只可在演练区创建模拟材料')
        const drafts=action==='import'?C.importDrafts(input.text,id):[action==='new'?C.draft(id()):example(l.seed)]
        check(drafts.length>0&&l.records.length+drafts.length<=1000,'本机最多保留 1000 份记录')
        for(const r of drafts){
          check(lab||!JSON.stringify(r).includes('演练专用-'),'演练材料不能导入工作区')
          insert.run(r.recipeId,JSON.stringify(canonical(r,l)),at)
        }
        return {id:drafts[0].recipeId,count:drafts.length}
      }
      const r=checkRow(l,input.id,input.rev)
      let next,cleared=[]
      if(action==='save'){
        check(r.status==='草稿'&&input.record?.recipeId===r.recipeId,'只有当前草稿可以编辑')
        next=canonical({...input.record,recipeVersion:r.recipeVersion,status:'草稿',publishable:false,events:r.events,history:r.history},l)
        next.slots=courseSlots(next.course)
        check(!next.artKey||l.seed.art.some(a=>a.key===next.artKey),'请先在本工作区上传图片')
        check(lab||!JSON.stringify(next).includes('演练专用-'),'演练材料不能写入工作区')
        cleared=guardDraft(r,next)
      }else{
        check(['提交','营养复核','权益复核','退回','新版'].includes(action),'不支持的审校操作')
        if(!['退回','新版'].includes(action)){
          const detail=details(r,l)
          check(!detail.issues.length,'请先处理未完成项。'+(detail.issues[0]?.message||''))
          toItem(r,l.seed)
        }
        const a=input.args||{}
        check(['note','ref','actor','recheckBy'].every(k=>a[k]===undefined||typeof a[k]==='string'&&a[k].length<=300),'审校输入无效')
        next=canonical(C.transition(r,action,a,l.seed,l.today,at,l.records),l)
      }
      check(update.run(JSON.stringify(next),at,r.recipeId,input.rev).changes===1,'记录已变更')
      return {id:r.recipeId,rev:input.rev+1,cleared}
    })
  }
  function release(input,commit=false){
    return transaction(()=>{
      const l=load(),{action,expect}=input
      const latest=versions.latest()
      check(Number.isSafeInteger(expect)&&latest.generation===expect,'目录已更新，请刷新并重新核对')
      check(['publish','remove','rollback','pause','resume'].includes(action),'不支持的目录操作')
      const options={expect}
      let r
      if(action==='publish'){
        r=checkRow(l,input.id,input.rev)
        check(C.stage(r,l.today)==='已审'&&canonical(r,l).status==='已审','须完成有效的营养和权益双重复核')
        check(!details(r,l).issues.length,'配方或授权需要重新核对')
        check(latest.state==='active','目录已暂停，请先恢复')
        check(!versions.list().some(v=>v.audit?.recipeId===r.recipeId&&v.audit.recipeVersion===r.recipeVersion),'本版已发布，请另起新版或通过版本记录回滚')
        options.item=toItem(r,l.seed)
      }
      if(action==='remove')options.id=input.id
      if(action==='rollback')options.target=input.target
      const {snapshot,changes}=versions.preview(action,options)
      const incoming=snapshot.items.find(m=>m.id===input.id)
      const before=latest.items.find(m=>m.id===input.id)
      const restore=[]
      if(action==='rollback'||action==='resume'||action==='publish'){
        const {signed,expired,visible}=signedRows(l,snapshot,versions.list())
        check(!expired.length,'存在到期或缺少审校记录的菜谱，请先处理 '+expired.join('、'))
        if(action!=='publish')for(const key of signed.keys()){
          const target=visible.get(key)
          check(art.get(target.art,true),'缺少配图，请先处理 '+target.title)
          restore.push(target)
        }
      }
      if(!commit)return {generation:snapshot.generation,changes,blocked:snapshot.blocked,active:snapshot.state==='active',before,incoming}
      check(complete(input.actor)&&complete(input.note),'请填写操作人编号与变更说明')
      options.audit={actor:input.actor.trim(),note:input.note.trim(),at:clock().toISOString(),recipeId:r?.recipeId||'',recipeVersion:r?.recipeVersion||0}
      if(r)restore.push(incoming)
      for(const target of restore)art.materialize(target.art,target.imageVersion,publicImages)
      const result=versions.commit(action,options)
      return {releaseId:result.releaseId,generation:result.generation}
    })
  }
  return {
    state,change,release,art,
    detail(key){const l=load();return details(find(l,key),l)},
    exchange(){return C.exchange(load().records)},
    published(key,version){return art.published(key,version,publicImages)},
    forBuild(){
      const snapshot=versions.latest()
      const {expired}=signedRows(load(),snapshot,versions.list())
      check(snapshot.state==='paused'||!expired.length,'停止打包，请在运营台处理已过期或缺少审校记录的菜谱')
      return snapshot
    },
    catalog(request){
      const live=versions.latest()
      if(live.state==='active'&&signedRows(load(),live,versions.list()).expired.length)live.state='paused'
      return dispatch(request,live)
    },
    close(){db.close()}
  }
}
module.exports={createDesk}
