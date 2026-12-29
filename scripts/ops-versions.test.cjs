'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {run}=require('./versions.cjs')
const {createVersions}=require('./ops-versions.cjs')

function setup(t){
  const base=path.resolve(os.tmpdir())
  const root=fs.mkdtempSync(path.join(base,'moon-ops-versions-'))
  t.after(()=>{
    assert.equal(path.dirname(root),base)
    assert(path.basename(root).startsWith('moon-ops-versions-')&&!fs.lstatSync(root).isSymbolicLink())
    fs.rmSync(root,{recursive:true,force:true})
  })
  const dir=path.join(root,'archive')
  return {dir,cli:(...argv)=>run(argv,dir)}
}
const audit={actor:'本地测试员',note:'审校通过',at:'2026-12-01T12:00:00.000Z',recipeId:'',recipeVersion:0}

test('只初始化空目录，沿用既有 CLI 历史，针对同一代次的过期操作不落库',t=>{
  const {dir,cli}=setup(t)
  const first=cli('init')
  const source=path.join(dir,'menu-r1.json')
  const bytes=fs.readFileSync(source)
  const ops=createVersions(dir)
  assert.equal(first.items.length,150)
  assert.deepEqual(ops.at(1),first)
  assert.deepEqual(ops.latest(),first)
  assert.deepEqual(ops.list(),[{generation:1,releaseId:'menu-r1',action:'init',label:'初始化试做库',
    state:'active',total:150,blockedCount:0,arg:null}])
  for(const n of [0,1.5,2,'1'])assert.throws(()=>ops.at(n),/INVALID_GENERATION/)
  ops.preview('pause',{expect:1})
  const paused=cli('pause')
  for(const expect of [1,undefined,'2'])assert.throws(()=>ops.commit('pause',{expect}),/STALE_GENERATION/)
  assert.throws(()=>ops.preview('rollback',{expect:1,target:1}),/STALE_GENERATION/)
  assert.deepEqual(ops.latest(),paused)
  assert.deepEqual(fs.readFileSync(source),bytes)
  assert.deepEqual(fs.readdirSync(dir).sort(),['menu-r1.json','menu-r2.json'])
  fs.writeFileSync(path.join(dir,'unknown.txt'),'不属于归档')
  assert.throws(()=>createVersions(dir),/ARCHIVE_GAP_OR_UNKNOWN_FILE/)
})

test('单菜预览命中真实图片与修订号，提交只改这一道，审校记录不下发且可校验',t=>{
  const {dir,cli}=setup(t)
  const ops=createVersions(dir)
  const first=ops.latest()
  const item={...first.items[0],title:'蒸苹果块',art:'apple-photo'}
  const options={expect:1,item,audit:{...audit,recipeId:item.id,recipeVersion:4}}
  const {changes,snapshot}=ops.preview('publish',options)
  assert.deepEqual(changes,[{id:item.id,title:item.title,kind:'修改',fields:['菜名','配图','配方版本']}])
  assert.deepEqual(snapshot.items[0],{...item,revision:2,imageVersion:2})
  assert.deepEqual(snapshot.items.slice(1),first.items.slice(1))
  assert.deepEqual(fs.readdirSync(dir),['menu-r1.json'])
  assert.deepEqual(ops.commit('publish',options),snapshot)
  assert.deepEqual(cli('status'),snapshot)
  assert(!Object.hasOwn(snapshot,'audit'))
  const latest=ops.list()[0]
  assert.equal(latest.action,'publish')
  assert.equal(latest.revision,2)
  assert.deepEqual(latest.audit,options.audit)
  assert.equal(cli('pause').generation,3)
  const recordPath=path.join(dir,'menu-r2.json')
  const record=JSON.parse(fs.readFileSync(recordPath,'utf8'))
  record.audit.note='被修改的说明'
  fs.writeFileSync(recordPath,JSON.stringify(record))
  assert.throws(()=>ops.list(),/ARCHIVE_DAMAGED/)
  assert.throws(()=>cli('status'),/ARCHIVE_DAMAGED/)
})

test('回滚后再次编辑、再添相同菜号或换图均超过历史最高号，同图只升菜谱版本',t=>{
  const ops=createVersions(setup(t).dir)
  const original=ops.latest().items[0]
  const item={...original,art:'apple-new',title:'苹果蒸片'}
  ops.commit('publish',{expect:1,item})
  const v3=ops.commit('publish',{expect:2,item:{...item,minutes:15}})
  assert.equal(v3.items[0].revision,3)
  assert.equal(v3.items[0].imageVersion,2)
  const added={...original,id:'apple-slices',title:'蒸苹果片',art:'apple-slices'}
  const plan=ops.preview('publish',{expect:3,item:added})
  assert.equal(plan.changes[0].kind,'新增')
  assert.deepEqual(plan.snapshot.items.at(-1),added)
  ops.commit('publish',{expect:3,item:added})
  const back=ops.preview('rollback',{expect:4,target:1})
  assert.deepEqual(back.changes.map(c=>[c.id,c.kind]),[[original.id,'修改'],[added.id,'移除']])
  assert.deepEqual(ops.commit('rollback',{expect:4,target:1}),back.snapshot)
  const again=ops.commit('publish',{expect:5,item})
  assert.deepEqual(again.items[0],{...item,revision:4,imageVersion:3})
  const more=ops.commit('publish',{expect:6,item:added})
  assert.deepEqual(more.items.at(-1),{...added,revision:2,imageVersion:2})
})

test('暂停中回滚不恢复下发，恢复与再次回滚都保留撤回清单',t=>{
  const ops=createVersions(setup(t).dir)
  const item=ops.latest().items[0]
  const options={expect:1,id:item.id,audit}
  const plan=ops.preview('remove',options)
  assert.equal(plan.changes[0].kind,'撤回')
  assert.deepEqual(ops.commit('remove',options),plan.snapshot)
  assert.throws(()=>ops.commit('publish',{expect:2,item}),/RECIPE_BLOCKED/)
  assert.throws(()=>ops.commit('remove',{expect:2,id:item.id}),/NOT_AVAILABLE/)
  assert.equal(ops.preview('pause',{expect:2}).changes[0].fields[0],'暂停下发')
  ops.commit('pause',{expect:2})
  assert.throws(()=>ops.commit('pause',{expect:3}),/NO_CHANGE/)
  assert.throws(()=>ops.commit('rollback',{expect:3,target:3}),/INVALID_ROLLBACK/)
  const paused=ops.commit('rollback',{expect:3,target:1,audit})
  assert.equal(paused.state,'paused')
  assert.deepEqual(paused.blocked,[item.id])
  const active=ops.commit('resume',{expect:4})
  assert.equal(active.state,'active')
  assert.deepEqual(active.blocked,[item.id])
  const restored=ops.commit('rollback',{expect:5,target:1})
  assert.equal(restored.blockRevision,1)
  assert.deepEqual(restored.blocked,[item.id])
  assert.deepEqual(ops.list().map(m=>[m.action,m.total,m.blockedCount,m.arg]),[
    ['rollback',149,1,1],['resume',149,1,null],['rollback',0,1,1],['pause',0,1,null],
    ['remove',149,1,item.id],['init',150,0,null]
  ])
})

test('拒绝整库覆盖、擅改共享配图、无效食材、混入内部字段或错误审校记录',t=>{
  const ops=createVersions(setup(t).dir)
  const first=ops.latest()
  const [item,other]=first.items
  const publish=(candidate,extra={})=>ops.commit('publish',{expect:1,item:candidate,...extra})
  assert.throws(()=>ops.commit('update',{expect:1,items:[item]}),/INVALID_ACTION/)
  assert.throws(()=>publish({...item,art:other.art}),/IMAGE_CONFLICT/)
  assert.throws(()=>publish({...item,ingredients:['未知配料 2 克']}),/INCOMPATIBLE_INGREDIENT/)
  assert.throws(()=>publish({...item,reviewer:'内部'}),/INVALID_CATALOG/)
  assert.throws(()=>publish(item,{audit:{...audit,recipeId:other.id,recipeVersion:1}}),/INVALID_AUDIT/)
  assert.throws(()=>ops.commit('pause',{expect:1,audit:{...audit,actor:''}}),/INVALID_AUDIT/)
  assert.deepEqual(ops.latest(),first)
})
