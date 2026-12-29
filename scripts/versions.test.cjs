'use strict'

const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {run,latest}=require('./versions.cjs')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')

function setup(t){
  const base=path.resolve(os.tmpdir())
  const root=fs.mkdtempSync(path.join(base,'moon-versions-'))
  t.after(()=>{
    assert.equal(path.dirname(root),base)
    assert(path.basename(root).startsWith('moon-versions-')&&!fs.lstatSync(root).isSymbolicLink())
    fs.rmSync(root,{recursive:true,force:true})
  })
  const dir=path.join(root,'versions')
  const file=path.join(root,'edited.json')
  const command=(...argv)=>run(argv,dir)
  const update=rows=>{
    fs.writeFileSync(file,JSON.stringify(rows))
    return command('update',file)
  }
  return {dir,file,command,update}
}

test('本地版本库只追加，导出工作副本不覆盖文件，按预期代次提交',t=>{
  const {dir,file,command}=setup(t)
  assert.throws(()=>latest(dir),/NOT_INITIALIZED/)
  assert.throws(()=>command('status'),/NOT_INITIALIZED/)
  assert(!fs.existsSync(dir))
  const first=command('init')
  const source=path.join(dir,'menu-r1.json')
  const bytes=fs.readFileSync(source)
  assert.equal(first.items.length,150)
  assert.deepEqual(latest(dir),first)
  assert.throws(()=>command('init'),/ALREADY_INITIALIZED/)
  assert.throws(()=>command('export',source),/EXPORT_OUTSIDE_ARCHIVE/)
  command('export',file)
  const items=JSON.parse(fs.readFileSync(file,'utf8'))
  assert.deepEqual(items,first.items)
  items[0].title='蒸苹果块'
  items[0].revision++
  fs.writeFileSync(file,'\uFEFF'+JSON.stringify(items))
  assert.throws(()=>command('export',file),/EEXIST/)
  const edited=command('update',file,'--expect','1')
  assert.equal(edited.releaseId,'menu-r2')
  assert.equal(edited.items[0].title,'蒸苹果块')
  assert.throws(()=>command('update',file),/NO_CHANGE/)
  assert.throws(()=>command('pause','--expect','1'),/STALE_GENERATION/)
  assert.deepEqual(command('status'),edited)
  assert.deepEqual(fs.readFileSync(source),bytes)
  assert.deepEqual(fs.readdirSync(dir).sort(),['menu-r1.json','menu-r2.json'])
})

test('暂停后回滚仍暂停，恢复保留全部撤回，回滚只允许已有的历史代次',t=>{
  const {dir,command}=setup(t)
  const first=command('init')
  const id=first.items[0].id
  const removed=command('remove',id,'--expect','1')
  assert.deepEqual(removed.blocked,[id])
  assert.throws(()=>command('remove',id),/NOT_AVAILABLE/)
  command('pause')
  assert.throws(()=>command('pause'),/NO_CHANGE/)
  for(const n of ['0','-1','2.1','01','3','4','1e2'])assert.throws(()=>command('rollback',n))
  const back=command('rollback','1')
  assert.equal(back.state,'paused')
  assert.equal(back.generation,4)
  const active=command('resume')
  assert.deepEqual(latest(dir),active)
  assert.deepEqual(active.blocked,[id])
  const head=dispatch({op:'head',clientSchema:3},active)
  assert.equal(head.total,149)
  assert.equal(head.blockRevision,1)
})

test('回滚后改菜或换图必须超过所有历史修订号，未修改项可保留旧版本',t=>{
  const {command,update}=setup(t)
  const {items}=command('init')
  items[0].title='蒸苹果块'
  items[0].revision=3
  items[0].imageVersion=5
  update(items)
  const restored=command('rollback','1').items
  const row=restored[0]
  row.title='蒸苹果片'
  assert.throws(()=>update(restored),/REVISION_CONFLICT/)
  for(const n of [2,3]){
    row.revision=n
    assert.throws(()=>update(restored),/REUSED_REVISION/)
  }
  row.revision=4
  row.imageVersion=5
  assert.throws(()=>update(restored),/REUSED_IMAGE/)
  row.art='changed-key'
  assert.throws(()=>update(restored),/REUSED_IMAGE/)
  row.imageVersion=6
  assert.equal(update(restored).generation,4)
  assert.equal(command('status').items[1].revision,1)
})

test('整版移除后重加不复用菜谱或图片版本，同图换菜号也要核查图片历史',t=>{
  const {command,update}=setup(t)
  const {items}=command('init')
  update(items.slice(1))
  assert.throws(()=>update(items),/REUSED_REVISION/)
  items[0].revision++
  assert.throws(()=>update(items),/REUSED_IMAGE/)
  items[0].id='another-apple'
  assert.throws(()=>update(items),/REUSED_ART/)
  items[0].imageVersion++
  assert.equal(update(items).items[0].imageVersion,2)
})

test('拒绝格式错误、未登记食材、非数组更新、缺失代次与被修改的档案',t=>{
  const {dir,file,command,update}=setup(t)
  const first=command('init')
  assert.throws(()=>command('rollback'),/versions.cjs/)
  assert.throws(()=>command('publish'),/versions.cjs/)
  assert.throws(()=>update(first),/INVALID_UPDATE/)
  fs.writeFileSync(file,'{')
  assert.throws(()=>command('update',file),/INVALID_JSON/)
  const changed=structuredClone(first.items)
  changed[0].revision++
  changed[0].ingredients.push('未知配料 2 克')
  assert.throws(()=>update(changed),/INCOMPATIBLE_INGREDIENT/)
  assert.deepEqual(latest(dir),first)
  command('pause')
  const source=path.join(dir,'menu-r1.json')
  const record=JSON.parse(fs.readFileSync(source,'utf8'))
  record.snapshot.items[0].title='篡改历史'
  fs.writeFileSync(source,JSON.stringify(record))
  assert.throws(()=>command('resume'),/ARCHIVE_DAMAGED/)
  fs.unlinkSync(source)
  assert.throws(()=>latest(dir),/ARCHIVE_GAP_OR_UNKNOWN_FILE/)
})

test('同一代次有并发写入时失败退出且不覆盖对方，不留半成品',t=>{
  const {dir,command}=setup(t)
  command('init')
  const link=fs.linkSync
  const name=path.join(dir,'menu-r2.json')
  t.mock.method(fs,'linkSync',(src,dst)=>{
    assert.equal(dst,name)
    fs.writeFileSync(dst,'并发写入的内容',{flag:'wx'})
    link(src,dst)
  })
  assert.throws(()=>command('pause'),/EEXIST/)
  assert.equal(fs.readFileSync(name,'utf8'),'并发写入的内容')
  assert.deepEqual(fs.readdirSync(dir).sort(),['menu-r1.json','menu-r2.json'])
})

test('不支持硬链接时仍只能新建，无法覆盖已有工作副本',t=>{
  const {dir,file,command}=setup(t)
  t.mock.method(fs,'linkSync',()=>{throw Object.assign(Error('unsupported'),{code:'ENOTSUP'})})
  const first=command('init')
  assert.deepEqual(latest(dir),first)
  fs.writeFileSync(file,'已经编辑的内容')
  assert.throws(()=>command('export',file),/EEXIST/)
  assert.equal(fs.readFileSync(file,'utf8'),'已经编辑的内容')
})
