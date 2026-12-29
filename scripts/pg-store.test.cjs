'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {DatabaseSync}=require('node:sqlite')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {testPool}=require('./pg-test.cjs')
const {createDesk}=require('./ops-service.cjs')
const {seed}=require('./ops-record.cjs')
const archive=require('./versions.cjs')

async function fixture(t){
  const pool=await testPool(t)
  const root=fs.realpathSync(os.tmpdir())
  const base=fs.mkdtempSync(path.join(root,'moon-pg-migration-'))
  t.after(()=>{
    assert(path.dirname(base)===root&&path.basename(base).startsWith('moon-pg-migration-'))
    fs.rmSync(base,{recursive:true,force:true})
  })
  const work=path.join(base,'work')
  fs.mkdirSync(work)
  const file=path.join(work,'recipes.sqlite')
  const versions=path.join(work,'versions')
  function legacy(){
    const db=new DatabaseSync(file)
    try{
      db.exec('CREATE TABLE recipes(id TEXT PRIMARY KEY,rev INTEGER NOT NULL,body TEXT NOT NULL,changed TEXT NOT NULL); BEGIN')
      const insert=db.prepare('INSERT INTO recipes VALUES(?,?,?,?)')
      const {recipes}=seed()
      recipes[0].title='保留的编辑记录'
      recipes[0].notes='工作区私密备注'
      for(const r of recipes.slice().reverse())insert.run(r.recipeId,7,JSON.stringify(r),'2026-12-21T00:00:00.000Z')
      db.exec('COMMIT')
    }finally{db.close()}
    archive.run(['init'],versions)
    archive.run(['pause','--expect','1'],versions)
  }
  return {pool,file,versions,legacy,open:(lab=false)=>createDesk({base,pool,lab})}
}

test('SQLite 与旧版本链只读迁入 PostgreSQL，保留排序、修订及暂停状态，重新打开不覆盖',async t=>{
  const {open,pool,file,versions,legacy}=await fixture(t)
  legacy()
  const bytes=fs.readFileSync(file)
  const [first,other]=await Promise.all([open(),open()])
  assert.notEqual(first.migration.created,other.migration.created)
  assert.equal(first.migration.origin,'sqlite')
  const {active,generation,rows}=await first.state()
  assert.equal(rows[0].title,'保留的编辑记录')
  assert.equal(rows.length,150)
  assert.equal(generation,2)
  assert(!active)
  const id=rows[0].id
  const {record,rev}=await first.detail(id)
  assert.equal(rev,7)
  assert.equal(record.notes,'工作区私密备注')
  await first.change('save',{record:{...record,title:'迁移后的稿件'},rev,id})
  await first.release({action:'resume',expect:2,actor:'测试运营',note:'恢复下发'},true)
  assert.deepEqual(fs.readFileSync(file),bytes)
  assert.equal(archive.latest(versions).generation,2)
  // Subsequent starts must not reopen either legacy input.
  fs.writeFileSync(file,'invalid sqlite')
  fs.writeFileSync(path.join(versions,'menu-r1.json'),'corrupt legacy')
  const reopened=await open()
  assert.equal((await reopened.detail(id)).record.title,'迁移后的稿件')
  assert.equal((await reopened.state()).generation,3)
  const signed=await pool.query("SELECT title,rev FROM moon_ops.recipes WHERE space='work' AND id=$1",[id])
  assert.deepEqual(signed.rows,[{title:'迁移后的稿件',rev:8}])
  await assert.rejects(pool.query('DELETE FROM moon_ops.releases WHERE generation=1'),/IMMUTABLE_RELEASE/)
  const lab=await open(true)
  assert.equal(lab.migration.origin,'seed')
  assert.equal(lab.migration.generation,1)
  assert.notEqual((await lab.detail(id)).record.title,'迁移后的稿件')
})

test('迁移检测到损坏的历史记录时整区回滚，修复原始记录后可安全重试',async t=>{
  const {open,pool,legacy,versions}=await fixture(t)
  legacy()
  const journal=path.join(versions,'menu-r2.json')
  const original=fs.readFileSync(journal)
  fs.writeFileSync(journal,'{}')
  await assert.rejects(open(),/ARCHIVE_DAMAGED/)
  assert.equal((await pool.query("SELECT to_regclass('moon_ops.recipes') AS present")).rows[0].present,null)
  fs.writeFileSync(journal,original)
  const desk=await open()
  assert.equal(desk.migration.generation,2)
})

test('并发编辑和发布仅一个写入成功，另一个必须刷新，读取不混用代次',async t=>{
  const {open,pool}=await fixture(t)
  const a=await open(),b=await open()
  const {id}=await a.change('new')
  const {record,rev}=await b.detail(id)
  async function race(fn){
    const result=await Promise.allSettled([fn(a,'甲'),fn(b,'乙')])
    assert.equal(result.filter(x=>x.status==='fulfilled').length,1)
    assert.match(result.find(x=>x.status==='rejected').reason.message,/刷新/)
  }
  await race((desk,title)=>desk.change('save',{id,rev,record:{...record,title}}))
  assert.equal((await a.detail(id)).rev,rev+1)
  await race((desk,actor)=>desk.release({action:'pause',expect:1,actor,note:'临时操作'},true))
  assert.equal((await b.state()).generation,2)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM moon_ops.releases')).rows[0].n,2)
  const head=await a.catalog({clientSchema:3,op:'head'})
  assert.equal(head.total,0)
  assert.equal(head.generation,2)
})
