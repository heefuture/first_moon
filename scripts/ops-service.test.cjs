'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const C=require('../workshop/core')
const {version,validateHead,validateItems}=require('../miniprogram/catalog/contract')
const {loadSharp}=require('./ops-art.cjs')
const {createDesk}=require('./ops-service.cjs')
let sharp
try{sharp=loadSharp()}catch(e){assert.match(e.message,/npm install/)}
const codec=sharp?{}:{skip:'需要 sharp 才能验证带上传图片的流程'}
const nutrition={actor:'N-01',note:'测试核算',ref:'测试单-001',recheckBy:'2030-01-03'}
const rights={actor:'R-01',note:'测试授权',ref:'测试单-002'}
const operator={actor:'O-01',note:'本机测试变更'}

async function setup(t){
  const pool=await require('./pg-test.cjs').testPool(t)
  const temp=fs.realpathSync(os.tmpdir())
  const base=fs.mkdtempSync(path.join(temp,'moon-ops-service-'))
  const desks=new Set()
  let day='2030-01-01'
  async function open(lab=false){
    const desk=await createDesk({base,pool,lab,clock:()=>new Date(day+'T12:00:00')})
    desks.add(desk)
    return desk
  }
  async function close(desk){await desk.close();desks.delete(desk)}
  t.after(async()=>{
    for(const desk of desks)await close(desk)
    assert.equal(path.dirname(base),temp)
    assert(path.basename(base).startsWith('moon-ops-service-')&&fs.lstatSync(base).isDirectory())
    fs.rmSync(base,{recursive:true,force:true})
  })
  return {base,open,close,setDay:value=>{day=value}}
}
async function upload(desk,background='#fa9150'){
  const png=await sharp({create:{width:160,height:100,channels:3,background}}).png().toBuffer()
  return (await desk.art.put(png)).key
}
// Synthetic form data. These tests do not rely on the private design assets.
async function enter(desk,artKey,id,title='测试苹果盅'){
  if(!id)id=(await desk.change('new')).id
  const {record,rev}=await desk.detail(id)
  const apple=C.chooseFood(C.line(1),'苹果',await desk.state())
  Object.assign(apple,{edibleG:100,amount:'100 克',spec:'测试规格',state:'测试状态',retention:'测试留存',
    mappingRef:'测试映射',compositionRef:'测试成分条目',rightsRef:'测试成分授权',allergen:'测试过敏原'})
  Object.assign(record,{title,artKey,course:'snack',method:'清蒸',texture:'软烂',climate:'warm',scope:'仅供测试',
    steps:['测试步骤'],ingredients:[apple],editor:'E-01',cook:'C-01',calculator:'A-01',
    licenseUntil:'2030-01-10',servings:1,measuredYieldG:90,prepMinutes:2,cookMinutes:8})
  for(const k of ['sourceRef','testCookRef','allergenRef','calculationRef','calcMethod','imageRights','textRights','rightsScope'])
    record[k]='测试资料-'+k
  for(const k of Object.keys(record.nutrition))record.nutrition[k]=1
  await desk.change('save',{id,rev,record})
  assert.deepEqual((await desk.detail(id)).issues,[])
  return id
}
async function act(desk,id,action,args){
  return desk.change(action,{id,rev:(await desk.detail(id)).rev,args})
}
async function approved(desk,id,expect){
  await act(desk,id,'提交')
  await act(desk,id,'营养复核',nutrition)
  const {rev}=await act(desk,id,'权益复核',rights)
  assert.equal((await desk.detail(id)).phase,'已审')
  return {action:'publish',id,rev,expect,...operator}
}
async function readHead(desk){
  return validateHead(await desk.catalog({op:'head',clientSchema:3}),'local')
}
async function readItems(desk){
  const h=await readHead(desk)
  const parts=[]
  for(let part=0;part<h.partCount;part++)parts.push((await desk.catalog({op:'part',clientSchema:3,...version(h),part})).items)
  return validateItems(parts.flat(),h)
}

test('工作台忽略伪造的状态和审校历史，拒绝未完成稿、外部图片与并发覆盖',async t=>{
  const {open}=await setup(t),desk=await open(),other=await open()
  const {rows}=await desk.state()
  assert.equal(rows.length,150)
  assert(rows.every(r=>r.phase==='草稿'&&!r.released))
  const {id}=await desk.change('new')
  const {record,rev}=await other.detail(id)
  const forged={...record,title:'测试草稿',status:'已审',recipeVersion:9,publishable:true,events:[nutrition,rights],history:[record]}
  await desk.change('save',{id,rev,record:forged})
  const latest=await other.detail(id)
  assert.deepEqual(latest.record,{...record,title:'测试草稿'})
  await assert.rejects(()=>other.change('save',{id,rev,record}),/刷新/)
  await assert.rejects(()=>act(desk,id,'提交'),/未完成/)
  await assert.rejects(()=>desk.change('save',{id,rev:latest.rev,record:{...record,artKey:'upload-'+'a'.repeat(56)}}),/上传/)
  await assert.rejects(()=>desk.release({action:'publish',id,rev:latest.rev,expect:1,...operator},true),/复核/)
  assert.deepEqual(await desk.detail(id),latest)
  assert.equal((await readHead(desk)).generation,1)
})

test('演练、工作分库，禁止导入演练材料，导入失败整批回滚',async t=>{
  const {open}=await setup(t),desk=await open(),lab=await open(true)
  await assert.rejects(()=>desk.change('example'),/演练/)
  const {id}=await lab.change('example')
  await assert.rejects(()=>desk.detail(id),/不存在/)
  const exported=JSON.parse(await lab.exchange())
  const example=exported.records.find(r=>r.recipeId===id)
  const text=C.exchange([C.draft('first-test'),example])
  await assert.rejects(()=>desk.change('import',{text}),/演练/)
  assert.equal((await desk.state()).rows.length,150)
  await lab.release({action:'pause',expect:1,...operator},true)
  assert.equal((await readHead(lab)).state,'paused')
  assert.equal((await readHead(desk)).state,'active')
  await assert.rejects(()=>desk.release({action:'rollback',target:1,expect:2,...operator},true),/刷新/)
})

test('换图、改步骤和用量均撤销原有凭据，工作区不能引用演练图',codec,async t=>{
  const {open}=await setup(t),desk=await open(),lab=await open(true)
  const first=await upload(desk),second=await upload(desk,'#ff0033')
  assert.equal(lab.art.get(first),null)
  const id=await enter(desk,first)
  const {record,rev}=await desk.detail(id)
  const foreign=await upload(lab,'#333333')
  await assert.rejects(()=>desk.change('save',{id,rev,record:{...record,artKey:foreign}}),/上传/)
  record.artKey=second
  record.steps=['修改步骤']
  record.ingredients[0].amount='110 克'
  const {cleared}=await desk.change('save',{id,rev,record})
  const updated=(await desk.detail(id)).record
  assert.equal(cleared.length,5)
  for(const k of ['imageRights','textRights','calculationRef','allergenRef'])assert.equal(updated[k],'')
  assert.deepEqual(updated.nutrition,C.draft('').nutrition)
  await assert.rejects(()=>act(desk,id,'提交'),/未完成/)
})

test('提交后锁定草稿，拦截自审、重复签核和单人双签，退回或新版保留旧记录并重置凭据',codec,async t=>{
  const {open}=await setup(t),desk=await open(),key=await upload(desk)
  const id=await enter(desk,key)
  await act(desk,id,'提交')
  const {record,rev}=await desk.detail(id)
  await assert.rejects(()=>desk.change('save',{id,record,rev}),/草稿/)
  for(const actor of ['ｅ-０１','C-01','a -01'])
    await assert.rejects(()=>act(desk,id,'营养复核',{...nutrition,actor}),/独立/)
  for(const recheckBy of ['2030-01-01','2030-01-11'])
    await assert.rejects(()=>act(desk,id,'营养复核',{...nutrition,recheckBy}),/复审日期/)
  const signed=await act(desk,id,'营养复核',nutrition)
  await assert.rejects(()=>act(desk,id,'营养复核',nutrition),/已经记录/)
  await assert.rejects(()=>act(desk,id,'权益复核',{...rights,actor:'Ｎ- 01'}),/独立/)
  await assert.rejects(()=>desk.release({action:'publish',expect:1,...signed,...operator},true),/复核/)
  await assert.rejects(()=>act(desk,id,'退回',{actor:'R-01'}),/理由/)
  await act(desk,id,'退回',operator)
  const returned=(await desk.detail(id)).record
  assert.equal(returned.recipeVersion,2)
  assert.deepEqual(returned.history[0].events.map(e=>e.action),['提交','营养复核','退回'])
  assert.equal(returned.status,'草稿')
  assert.equal(returned.ingredients[0].edibleG,null)
  assert.equal(returned.imageRights,'')
  await assert.rejects(()=>act(desk,id,'提交'),/未完成/)
  const publish=await approved(desk,await enter(desk,key,id),1)
  const copy=await desk.change('import',{text:C.exchange([(await desk.detail(id)).record])})
  const draft=(await desk.detail(copy.id)).record
  assert.notEqual(copy.id,id)
  assert.deepEqual([draft.status,draft.recipeVersion,draft.history.length],['草稿',1,0])
  assert.deepEqual(draft.events.map(e=>e.action),['导入副本'])
  await desk.release(publish)
  await act(desk,id,'新版',operator)
  await assert.rejects(()=>desk.release(publish,true),/刷新/)
  const fresh=(await desk.detail(id)).record
  assert.deepEqual(fresh.history.map(r=>r.status),['待复核','已审'])
  assert.deepEqual([fresh.status,fresh.recipeVersion,fresh.licenseUntil],['草稿',3,''])
  assert.equal((await readHead(desk)).generation,1)
})

test('预览不落库，发布后重启可查，换图新版可以回滚，撤回的菜不会被回滚恢复',codec,async t=>{
  const {open,close,base}=await setup(t)
  let desk=await open()
  const key=await upload(desk),id=await enter(desk,key)
  const publish=await approved(desk,id,1)
  const preview=await desk.release(publish)
  const output=path.join(base,'work','images',key,'v1.png')
  assert.equal(preview.generation,2)
  assert.deepEqual(preview.changes.map(c=>[c.id,c.kind]),[[id,'新增']])
  assert.equal(preview.incoming.art,key)
  await assert.rejects(()=>desk.release({...publish,note:' '},true),/操作人/)
  await assert.rejects(()=>desk.release({...publish,actor:'A'.repeat(301)},true),/操作人/)
  assert.equal(fs.existsSync(output),false)
  assert.equal((await readHead(desk)).generation,1)
  const {sync,...committed}=await desk.release(publish,true)
  assert.deepEqual(committed,{generation:2,releaseId:'menu-r2'})
  assert.equal(sync.status,'synced')
  await close(desk)
  desk=await open()
  assert.deepEqual(fs.readFileSync(output),desk.art.get(key))
  assert.deepEqual(desk.published(key,1),desk.art.get(key))
  assert.throws(()=>desk.published(key,2),/缺少/)
  const {rows,timeline}=await desk.state()
  assert.equal(rows.find(r=>r.id===id).status,'已发布')
  assert.equal(timeline[0].audit.actor,operator.actor)
  assert.equal(timeline[0].audit.recipeVersion,1)
  assert.deepEqual((await readItems(desk)).find(m=>m.id===id),preview.incoming)
  await assert.rejects(()=>desk.release(publish,true),/刷新/)
  await assert.rejects(()=>desk.release({...publish,expect:2},true),/已发布/)
  await act(desk,id,'新版',operator)
  const nextKey=await upload(desk,'#aa2244')
  const next=await approved(desk,await enter(desk,nextKey,id,'测试苹果新版'),2)
  const updated=await desk.release(next)
  assert.deepEqual(updated.before,preview.incoming)
  assert.deepEqual([updated.incoming.revision,updated.incoming.imageVersion],[2,2])
  await desk.release(next,true)
  assert.deepEqual((await readItems(desk)).find(m=>m.id===id),updated.incoming)
  await desk.release({action:'rollback',expect:3,target:2,...operator},true)
  assert.deepEqual((await readItems(desk)).find(m=>m.id===id),preview.incoming)
  assert.equal((await desk.state()).rows.find(r=>r.id===id).released,1)
  await desk.release({action:'remove',expect:4,id,...operator},true)
  await desk.release({action:'rollback',expect:5,target:3,...operator},true)
  assert.deepEqual((await readHead(desk)).blocked,[id])
  assert.equal((await readItems(desk)).some(m=>m.id===id),false)
  assert.equal((await desk.state()).rows.find(r=>r.id===id).withdrawn,true)
})

test('预览后图片缺失或发布路径已被其他内容占用时，拒绝发布且保留旧目录和文件',codec,async t=>{
  const {base,open}=await setup(t),desk=await open(),key=await upload(desk)
  const publish=await approved(desk,await enter(desk,key),1)
  const {incoming}=await desk.release(publish)
  const stage=path.join(base,'work','images',key)
  const dest=path.join(stage,'v'+incoming.imageVersion+'.png')
  const different=desk.art.get(await upload(desk,'#0000aa'))
  fs.mkdirSync(stage,{recursive:true})
  fs.writeFileSync(dest,different,{flag:'wx'})
  await assert.rejects(()=>desk.release(publish,true),/覆盖|不同/)
  assert.deepEqual(fs.readFileSync(dest),different)
  assert.equal((await readHead(desk)).generation,1)
  const thumb=path.join(base,'work','uploads',key+'.thumb.png')
  fs.unlinkSync(thumb)
  assert((await desk.detail(publish.id)).issues.some(issue=>issue.message.includes('配图文件')))
  await assert.rejects(()=>desk.release(publish,true),/图片|配方|授权|待补材料/)
  assert.equal((await desk.state()).timeline.length,1)
})

test('恢复和回滚均可用原稿补齐遗失的发布图，单独预览不会写图',codec,async t=>{
  const {base,open}=await setup(t),desk=await open(),key=await upload(desk)
  const publish=await approved(desk,await enter(desk,key),1)
  await desk.release({...publish,actor:'A'.repeat(300)},true)
  const image=path.join(base,'work','images',key,'v1.png')
  const expected=desk.art.get(key)
  await desk.release({action:'pause',expect:2,...operator},true)
  for(const input of [{action:'resume',expect:3},{action:'rollback',expect:4,target:2}]){
    assert.deepEqual(fs.readFileSync(image),expected)
    fs.unlinkSync(image)
    await desk.release(input)
    assert.equal(fs.existsSync(image),false)
    await desk.release({...input,...operator},true)
    assert.deepEqual(fs.readFileSync(image),expected)
    assert.equal((await readHead(desk)).state,'active')
  }
})

test('正在下发的版本到期时暂停本机响应，不改归档，撤回到期菜后恢复其他菜',codec,async t=>{
  const {open,setDay}=await setup(t),desk=await open(),key=await upload(desk)
  const id=await enter(desk,key)
  await desk.release(await approved(desk,id,1),true)
  const live=await readHead(desk)
  assert.equal(live.total,151)
  assert.equal((await desk.forBuild()).generation,2)
  const timeline=(await desk.state()).timeline
  await act(desk,id,'新版',operator)
  setDay(nutrition.recheckBy)
  await assert.rejects(()=>desk.forBuild(),/过期/)
  const paused=await readHead(desk)
  assert.deepEqual([paused.generation,paused.total,paused.state],[2,0,'paused'])
  assert.equal((await desk.catalog({op:'part',clientSchema:3,...version(live),part:0})).error,'STALE_RELEASE')
  const state=await desk.state()
  assert.deepEqual(state.timeline,timeline)
  assert.deepEqual(state.expired,['测试苹果盅'])
  await desk.release({action:'remove',expect:2,id,...operator},true)
  const next=await readHead(desk)
  assert.deepEqual([next.generation,next.total,next.state],[3,150,'active'])
  assert.deepEqual(next.blocked,[id])
  assert.deepEqual((await desk.state()).expired,[])
})

test('以操作当天重新校验复核日期，已过期的复核不能用于签字、发布、恢复或回滚',codec,async t=>{
  const {open,setDay}=await setup(t),desk=await open(),key=await upload(desk)
  const id=await enter(desk,key)
  await desk.release(await approved(desk,id,1),true)
  const second=await enter(desk,key,undefined,'测试新菜')
  const pending=await approved(desk,second,2)
  const third=await enter(desk,key,undefined,'测试单签')
  await act(desk,third,'提交')
  await act(desk,third,'营养复核',nutrition)
  await desk.release(pending)
  await desk.release({action:'pause',expect:2,...operator},true)
  await assert.rejects(()=>desk.release({...pending,expect:3},true),/暂停/)
  setDay(nutrition.recheckBy)
  assert.equal((await desk.detail(second)).phase,'到期复审')
  await assert.rejects(()=>act(desk,third,'权益复核',rights),/过期/)
  await assert.rejects(()=>desk.release({...pending,expect:3},true),/复核/)
  await assert.rejects(()=>desk.release({action:'resume',expect:3,...operator},true),/到期/)
  await assert.rejects(()=>desk.release({action:'rollback',expect:3,target:2,...operator},true),/到期/)
  assert.equal((await readHead(desk)).generation,3)
  assert.equal((await readHead(desk)).total,0)
})
