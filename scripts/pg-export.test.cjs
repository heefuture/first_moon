'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {catalog}=require('../planner/season')
const {initial,next}=require('../staging/releases')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')
const {testPool}=require('./pg-test.cjs')
const {catalogSql,publicSnapshot}=require('./pg-export.cjs')

async function read(pool){
  const {rows}=await pool.query("SELECT id,snapshot FROM public.moon_catalog_test_v3")
  assert.equal(rows.length,1)
  assert.equal(rows[0].id,'active')
  return rows[0].snapshot
}

test('PG 导出的测试表只存下发字段，SQL 文字不可注入，重复执行幂等，RLS 限制前端',async t=>{
  const pool=await testPool(t)
  const start=initial(catalog)
  start.items[0].steps[0]="文字 ' ; $moon_json$ $moon_release$ $1 \\ -- 测试"
  const sql=catalogSql({...start,audit:{actor:'仅供内部识别'},notes:'审校凭据索引'})
  assert(!sql.includes('仅供内部识别')&&!sql.includes('审校凭据索引'))
  await pool.query(sql)
  await pool.query(sql)
  const snapshot=await read(pool)
  assert.deepEqual(snapshot,start)
  const head=dispatch({op:'head',clientSchema:3},snapshot,'database')
  assert.equal(head.total,150)
  const flags=await pool.query(`
    SELECT c.relrowsecurity, NOT EXISTS (
      SELECT FROM aclexplode(c.relacl) a WHERE a.grantee = 0
    ) AS restricted
    FROM pg_class c WHERE c.oid = 'public.moon_catalog_test_v3'::regclass`)
  assert.deepEqual(flags.rows,[{relrowsecurity:true,restricted:true}])
  // A plain PostgreSQL fixture has no CloudBase-specific roles.
  const grants=await pool.query(`
    SELECT r.rolname, a.privilege_type
    FROM pg_class c, aclexplode(c.relacl) a, pg_roles r
    WHERE c.oid='public.moon_catalog_test_v3'::regclass
      AND a.grantee=r.oid AND r.rolname IN ('anon','authenticated','service_role')`)
  assert(grants.rows.every(r=>r.rolname==='service_role'&&r.privilege_type==='SELECT'))
})

test('PG 发布只允许递增代次，拒绝同代替换和撤回清单回退，暂停与回滚均不暴露撤回正文',async t=>{
  const pool=await testPool(t)
  const start=initial(catalog),id=start.items[0].id
  const removed=next(start,'remove',{id})
  const paused=next(removed,'pause')
  const restored=next(paused,'rollback',{snapshot:start})
  const resumed=next(restored,'resume')
  await pool.query(catalogSql(removed))
  assert.deepEqual((await read(pool)).items,start.items.slice(1))
  await assert.rejects(pool.query(catalogSql(start)),/STALE_GENERATION/)
  await assert.rejects(pool.query(catalogSql(next(start,'pause'))),/GENERATION_CONFLICT/)
  await assert.rejects(pool.query(catalogSql(next(next(start,'pause'),'resume'))),/BLOCK_REGRESSION/)
  assert.deepEqual(await read(pool),publicSnapshot(removed))
  for(const snapshot of [paused,restored]){
    await pool.query(catalogSql(snapshot))
    const current=await read(pool)
    assert.deepEqual(current.items,[])
    assert.deepEqual(current.blocked,[id])
  }
  await pool.query(catalogSql(resumed))
  assert.deepEqual((await read(pool)).items,start.items.slice(1))
})

test('PG 并发发布只接受一个目标版本，遇到非本项目同名表中止',async t=>{
  const pool=await testPool(t)
  const start=initial(catalog)
  const client=await pool.connect()
  try{
    await client.query('BEGIN')
    await client.query('CREATE TABLE public.moon_catalog_test_v3 (external_id text)')
    await assert.rejects(client.query(catalogSql(start)),/UNRELATED_CATALOG_TABLE/)
  }finally{
    await client.query('ROLLBACK')
    client.release()
  }
  await pool.query(catalogSql(start))
  const results=await Promise.allSettled([
    pool.query(catalogSql(next(start,'pause'))),
    pool.query(catalogSql(next(start,'remove',{id:start.items[0].id})))
  ])
  const failures=results.filter(result=>result.status==='rejected')
  assert.equal(failures.length,1)
  assert.match(failures[0].reason.message,/GENERATION_CONFLICT/)
  assert.equal((await read(pool)).generation,2)
})
