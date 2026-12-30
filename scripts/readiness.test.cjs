'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {seed,toItem}=require('./ops-record.cjs')
const C=require('../workshop/core')
const {catalog}=require('../planner/season')
const {initial,next}=require('../staging/releases')
const {readWork,review,coverage,inspect,markdown,save}=require('./readiness.cjs')

const day='2030-01-01'
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC','base64')
function proof(){
  const dict=seed(),id='steam-apple'
  const r=C.draft(id)
  const line=C.chooseFood(C.line(1),'苹果',dict)
  Object.assign(line,{edibleG:100,amount:'100 克',spec:'测试规格',state:'测试状态',retention:'测试留存',
    mappingRef:'测试映射',compositionRef:'测试成分条目',rightsRef:'测试成分授权',allergen:'测试过敏原'})
  Object.assign(r,{title:'测试苹果盅',artKey:id,course:'snack',method:'清蒸',texture:'软烂',climate:'warm',scope:'仅供测试',
    slots:['snack'],steps:['测试步骤'],ingredients:[line],editor:'E-01',cook:'C-01',calculator:'A-01',
    licenseUntil:'2030-01-10',servings:1,measuredYieldG:90,prepMinutes:2,cookMinutes:8})
  for(const k of ['sourceRef','testCookRef','allergenRef','calculationRef','calcMethod','imageRights','textRights','rightsScope'])
    r[k]='内部单据-'+k
  for(const k of Object.keys(r.nutrition))r.nutrition[k]=1
  const submitted=C.transition(r,'提交',{},dict,day)
  const signed=C.transition(submitted,'营养复核',{actor:'N-01',note:'测试核算',ref:'测试单-001',recheckBy:'2030-01-10'},dict,day)
  const record=C.transition(signed,'权益复核',{actor:'R-01',note:'测试授权',ref:'测试单-002'},dict,day)
  const meal=toItem(record,dict)
  return {dict,record,meal,audit:{recipeId:id,recipeVersion:1}}
}

test('双复核覆盖按发布版本核对，另起草稿不覆盖旧凭据，过期或被篡改均告警',()=>{
  const {dict,record,meal,audit}=proof()
  const draft=C.transition(record,'新版',{actor:'E-01',note:'新增草稿'},dict,day)
  assert.equal(review(meal,draft,audit,dict,day),null)
  assert.equal(review(meal,draft,audit,dict,'2030-01-10'),'expired')
  assert.equal(review({...meal,title:'另一道菜'},draft,audit,dict,day),'mismatch')
  assert.equal(review(meal,draft,undefined,dict,day),'unsigned')
  draft.history[0].imageRights=''
  assert.equal(review(meal,draft,audit,dict,day),'mismatch')
})

test('版本图片缺失与未审记录按公开编号输出，跳过撤回、暂停的条目',()=>{
  const snapshot=initial(catalog.slice(0,3))
  const one=snapshot.items[0]
  const current=next(snapshot,'remove',{id:one.id})
  const data=coverage({snapshot:current},day,key=>key===current.items[1].art?png:null)
  assert.equal(data.visible,2)
  assert.equal(data.images,1)
  assert.equal(data.requiredImages,2)
  assert.equal(data.reviewed,0)
  assert.deepEqual(data.gaps,[{id:current.items[1].id,reasons:['unsigned']},{id:current.items[2].id,reasons:['unsigned','image']}])
  assert.equal(coverage({snapshot:next(current,'pause')},day,()=>png).visible,0)
})

test('只读事务只查工作区和表结构，临时 PG 原有数据不改变，报告不泄露原文和账号',async t=>{
  const pool=await require('./pg-test.cjs').testPool(t)
  for(const name of ['001-operations','002-delivery','003-household','004-album']){
    await pool.query(fs.readFileSync(path.join(__dirname,'../database',name+'.sql'),'utf8'))
  }
  const {prepareEntry,replay}=require('./versions.cjs')
  const init=prepareEntry(replay([]),{action:'init',items:catalog.slice(0,2)})
  const {record}=proof()
  const recipe={...record,title:'未发布测试标题',notes:'不公开测试记录'}
  await pool.query("INSERT INTO moon_ops.workspaces(space,origin,initial_count,initial_generation) VALUES ('work','seed',2,1),('lab','seed',2,1)")
  await pool.query("INSERT INTO moon_ops.recipes(space,id,rev,body) VALUES ('work',$1,1,$2)",[recipe.recipeId,recipe])
  await pool.query("INSERT INTO moon_ops.releases(space,generation,entry) VALUES ('work',1,$1),('lab',1,$1)",[JSON.stringify(init)])
  const client=await pool.connect()
  let source
  try{
    const calls=[]
    source=await readWork({query:sql=>{calls.push(sql);return client.query(sql)}})
    assert.equal(calls.at(-1),'ROLLBACK')
    assert.match(calls[0],/READ ONLY/)
    for(const row of calls.slice(1,-1)){
      assert.match(row.trim(),/^(SET LOCAL|SELECT|WITH clients)/)
      assert.doesNotMatch(row,/\b(FROM|JOIN) moon_(album|household|sim_lab)\b/)
    }
  }finally{client.release()}
  assert.deepEqual(source.schema,{version:2,album:true,household:true,simulated:false,restricted:true})
  assert.equal(source.records.length,1)
  assert.equal(source.timeline.length,1)
  const env={WX_TEST_ENV:'hidden-development',WX_TEST_APPID:'wx'+'9'.repeat(16),WX_TEST_BUCKET:'private-bucket-id'}
  const report=await inspect({load:async()=>source,env})
  assert.equal(report.source,'work')
  assert.equal(report.catalog.reviewed,0)
  assert.equal(report.catalog.visible,2)
  assert.ok(report.checks.find(c=>c.id==='target').ok)
  for(const key of ['account','album','device','proof','rights','release'])assert.ok(!report.checks.find(c=>c.id===key).ok)
  const text=JSON.stringify(report)+markdown(report)
  for(const value of [...Object.values(env),'不公开测试记录','内部单据','未发布测试标题','测试核算'])assert.ok(!text.includes(value))
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM moon_ops.delivery_jobs')).rows[0].n,2)
  // The disposable database is empty of any household or album data.
  await pool.query('ALTER TABLE moon_album.media DISABLE ROW LEVEL SECURITY')
  const altered=await pool.connect()
  try{assert.equal((await readWork(altered)).schema.restricted,false)}
  finally{altered.release()}
})

test('跳过外部库与纯源码模式均不连接。只写固定的两份清单，缺配置保留待办',async t=>{
  const root=fs.realpathSync(os.tmpdir())
  const base=fs.mkdtempSync(path.join(root,'moon-readiness-'))
  t.after(()=>{
    assert.equal(path.dirname(base),root)
    assert(path.basename(base).startsWith('moon-readiness-'))
    fs.rmSync(base,{recursive:true,force:true})
  })
  let connections=0
  const load=async()=>{connections++;throw Error('DO-NOT-LOG')}
  for(const options of [{env:{MOON_DATABASE_URL:'external'}},{env:{},sourceOnly:true}]){
    const report=await inspect({load,...options})
    assert.equal(report.source,'sample')
    assert.equal(report.catalog.reviewed,0)
    assert.ok(report.checks.some(row=>row.id==='work'&&!row.ok))
    assert.ok(report.checks.some(row=>row.id==='target'&&!row.ok))
    save(report,base)
  }
  assert.equal(connections,0)
  const dir=path.join(base,'output/P4')
  assert.deepEqual(fs.readdirSync(dir).sort(),['readiness.json','readiness.md'])
  const report=JSON.parse(fs.readFileSync(path.join(dir,'readiness.json'),'utf8'))
  assert.equal(fs.readFileSync(path.join(dir,'readiness.md'),'utf8'),markdown(report))
  assert.doesNotMatch(markdown(await inspect({load,env:{}})),/DO-NOT-LOG/)
  assert.equal(connections,1)
})
