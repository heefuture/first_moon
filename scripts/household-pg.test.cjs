'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {testPool}=require('./pg-test.cjs')
const {install,createStore}=require('./household-pg.cjs')
const {createHandler,cloudHandler,main}=require('../cloudfunctions/moonHousehold')
const menu=require('../miniprogram/pages/today/menu')
const dictionary=require('../cloudfunctions/moonHousehold/dictionary.json')

const now=Date.parse('2026-02-18T16:00:00Z')
const date='2026-02-19'
const read={op:'read'}
const identity='mock:isolated-user-a'
const accountOf=async call=>(await call(read)).account
const callFor=(pool,owner=identity)=>createHandler({identity:()=>owner,clock:()=>now,store:createStore(pool)})
const write=(account,revision=0,value=sample())=>({op:'write',account,revision,value})
const erase=(account,revision)=>({op:'erase',account,revision})
function sample(){
  const profile=menu.restore({
    people:4,burners:1,limit:35,start:'2026-02-15',exclude:['虾类','奶类'],prefer:['鸡肉'],
    inventory:[{name:'鸡蛋',qty:8,unit:'个'}],
    choices:{[date]:{lunch:['steam-apple']}},versions:{'steam-apple':2},
    feedback:[{from:'test1',to:'test2',confirmed:true,date,reason:'taste',key:'lunch.veg'}]
  },{defer:true})
  const note="今天试做 🌱 ' $1 $$ \n 🌜"
  return {profile,entries:{[date]:{note,createdAt:now,updatedAt:now}}}
}

test('档案的标准食材、忌口字典与端侧一致，默认档案和云版档案均可写入',async()=>{
  assert.deepEqual(dictionary.foods,menu.foods)
  assert.deepEqual(dictionary.units,Object.fromEntries(menu.items.map(r=>[r.name,r.unit])))
  const call=createHandler({identity:()=>identity,clock:()=>now,store:async(_,event)=>
    ({revision:event.op==='write'?1:0,value:event.value||null})})
  const account=await accountOf(call)
  const v=sample()
  v.entries[date].note='🌜'.repeat(200)
  for(const value of [v,{profile:menu.restore(),entries:{}}])
    assert.deepEqual(await call(write(account,0,value)),{account,revision:1,value})
})

test('先校验身份、代次、白名单字段、合法日期和原始忌口，拒绝越权及损坏内容',async()=>{
  let calls=0
  const store=async()=>{calls++;return {revision:0,value:null}}
  for(const owner of [null,'',{},undefined,' ']){
    const call=createHandler({store,identity:async()=>owner})
    assert.deepEqual(await call(read),{error:'UNAUTHORIZED'})
  }
  const call=createHandler({identity:()=>identity,store,clock:()=>now})
  const account=await accountOf(call)
  assert.equal(calls,1)
  for(const e of [null,[],{},'read',{op:'read',openid:'b'},{op:'read',userInfo:{}},{...read,account},
    {op:'erase',revision:0},write(account,-1),write(account,1.5),{...erase(account,2),owner:'b'},
    {...write(account),target:'work'},write(account,0,null),write(account,0,{})]){
    assert.deepEqual(await call(e),{error:'INVALID_REQUEST'})
  }
  const changes=[
    v=>v.photoUrl='local',v=>v.profile.weather={},v=>v.profile.city='某市',v=>v.profile.people=9,
    v=>v.profile.limit=41,v=>v.profile.burners=0,v=>v.profile.start='2026-02-20',
    v=>v.profile.start='2026-02-30',v=>v.profile.prefer=['虾类'],v=>v.profile.exclude=['未知旧忌口'],
    v=>v.profile.inventory[0].qty=0,v=>v.profile.inventory[0].unit='克',v=>v.profile.inventory[0].memo='extra',
    v=>v.profile.choices['2026-01-07']={lunch:['a']},v=>v.profile.choices['2026-02-27']={lunch:['a']},
    v=>v.profile.choices[date].dinner=['a','a'],v=>v.profile.choices[date].lunch=['../x'],
    v=>v.profile.feedback=Array(101).fill(v.profile.feedback[0]),v=>v.profile.feedback[0].confirmed=false,
    v=>v.profile.feedback[0].reason='other',v=>v.profile.versions={x:0},
    v=>v.entries[date].note='🌜'.repeat(201),v=>v.entries[date].note='\u0000',
    v=>v.entries[date].note='\ud800',v=>v.entries[date].photo='forbidden',
    v=>v.entries[date].createdAt=now-1,v=>v.entries[date].updatedAt=now-1,
    v=>v.entries=Object.fromEntries(Array.from({length:367},(_,i)=>{
      const time=now-i*86400000
      return [new Date(time+28800000).toISOString().slice(0,10),{createdAt:time,updatedAt:time,note:''}]
    }))
  ]
  for(const change of changes){
    const v=sample()
    change(v)
    assert.deepEqual(await call(write(account,0,v)),{error:'INVALID_REQUEST'},String(change))
  }
  assert.equal(calls,1)
})

test('临时 PG 原子迁移、重复安装、读写隔离、账号切换、清除和旧数据重放',async t=>{
  const pool=await testPool(t)
  await Promise.all([install(pool),install(pool)])
  const a=callFor(pool),b=callFor(pool,'mock:isolated-user-b')
  const account=await accountOf(a),other=await accountOf(b)
  assert.match(account,/^[0-9a-f]{64}$/)
  assert.notEqual(account,other)
  assert.deepEqual(await a(read),{account,revision:0,value:null})
  assert.deepEqual(await b(write(account)),{error:'ACCOUNT_CHANGED'})
  const v=sample()
  assert.deepEqual(await a(write(account,0,v)),{account,revision:1,value:v})
  assert.deepEqual(await b(read),{account:other,revision:0,value:null})
  assert.deepEqual(await b(erase(account,1)),{error:'ACCOUNT_CHANGED'})
  await install(pool)
  assert.deepEqual(await a(read),{account,revision:1,value:v})
  const longAfter=createHandler({identity:()=>identity,clock:()=>now+70*86400000,store:createStore(pool)})
  assert.deepEqual(await longAfter(read),{account,revision:1,value:v})
  assert.deepEqual(await a(erase(account,0)),{error:'CONFLICT'})
  assert.deepEqual(await a(erase(account,1)),{account,revision:2,value:null})
  assert.deepEqual(await a(read),{account,revision:2,value:null})
  assert.deepEqual(await a(write(account)),{error:'CONFLICT'})
  assert.deepEqual(await a(write(account,1)),{error:'CONFLICT'})
  assert.deepEqual(await a(write(account,3)),{error:'CONFLICT'})
  const {rows}=await pool.query('SELECT * FROM moon_household.accounts')
  assert.equal(rows.length,1)
  assert.equal(rows[0].payload,null)
  assert.notEqual(rows[0].principal,account)
  assert(!JSON.stringify(rows).includes(identity))
  assert.deepEqual(await b(erase(other,0)),{account:other,revision:1,value:null})
  assert.deepEqual(await b(write(other)),{error:'CONFLICT'})
  assert.deepEqual(await a(write(account,2)),{account,revision:3,value:v})
})

test('并发首写、留言编辑和并发删除每次仅成功一个，冲突不泄露内容',async t=>{
  const pool=await testPool(t)
  await install(pool)
  const a=callFor(pool)
  const account=await accountOf(a)
  for(const revision of [0,1,2]){
    const values=[sample(),sample()]
    values[1].entries[date].note='另一端'
    const responses=await Promise.all(values.map((v,i)=>a(
      i&&revision===2?erase(account,revision):write(account,revision,v))))
    const winner=responses.findIndex(v=>v.revision===revision+1)
    assert.notEqual(winner,-1)
    assert.deepEqual(responses[1-winner],{error:'CONFLICT'})
    assert.deepEqual(await a(read),responses[winner])
  }
})

test('档案表启用 RLS，匿名和普通角色无表或函数权限，遇到无关同名对象停止安装',async t=>{
  const pool=await testPool(t)
  const client=await pool.connect()
  try{
    await client.query('BEGIN')
    await client.query('CREATE SCHEMA moon_household')
    await assert.rejects(install(client),/UNRELATED_HOUSEHOLD_SCHEMA/)
  }finally{
    await client.query('ROLLBACK')
    client.release()
  }
  await install(pool)
  const {rows}=await pool.query(
    "SELECT relrowsecurity, NOT EXISTS(SELECT FROM aclexplode(relacl) WHERE grantee=0) AS locked "+
    "FROM pg_class WHERE oid='moon_household.accounts'::regclass")
  assert.deepEqual(rows,[{relrowsecurity:true,locked:true}])
  const result=await pool.query(
    "SELECT NOT EXISTS(SELECT FROM aclexplode(proacl) a WHERE a.grantee=0 OR a.grantee IN "+
    "(SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated'))) AS locked "+
    "FROM pg_proc WHERE oid='public.moon_household_v1(text,text,bigint,jsonb)'::regprocedure")
  assert.deepEqual(result.rows,[{locked:true}])
})

test('模拟 CloudBase RPC 使用相同临时 PG，仅从平台上下文获取身份，断连或异常数据返回可重试错误',async t=>{
  const pool=await testPool(t)
  await install(pool)
  const env='offline-test-env',appid='wx0000000000000000'
  const sdk={
    getCloudbaseContext:context=>context,
    init:settings=>{
      assert.deepEqual(settings,{env})
      return {rdb:()=>({rpc:async(name,p)=>{
        assert.equal(name,'moon_household_v1')
        const {rows}=await pool.query('SELECT public.moon_household_v1($1,$2,$3,$4) AS answer',
          [p.p_principal,p.p_op,p.p_revision,p.p_value])
        return {data:rows[0].answer,error:null,status:200}
      }})}
    }
  }
  const settings={env,appid}
  const context={TCB_ENV:env,WX_APPID:appid,WX_OPENID:'mock-a'}
  const cloud=cloudHandler(sdk,settings,{TCB_ENV:env,CLOUDBASE_APIKEY:'mock'})
  const event={op:'read',userInfo:{openId:context.WX_OPENID}}
  assert.deepEqual(await cloud({...read,userInfo:{openId:'mock-b'}},context),{error:'INVALID_REQUEST'})
  assert.deepEqual(await cloud(event,{}),{error:'UNAUTHORIZED'})
  assert.deepEqual(await cloud(event,{...context,WX_APPID:'wrong'}),{error:'UNAUTHORIZED'})
  assert.deepEqual(await cloud(event,{...context,TCB_ENV:'wrong'}),{error:'UNAUTHORIZED'})
  const row=await cloud(event,context)
  assert.equal(row.revision,0)
  const v={profile:menu.restore(),entries:{}}
  assert.deepEqual(await cloud(write(row.account,0,v),context),{account:row.account,revision:1,value:v})
  assert.equal((await cloud(read,{...context,WX_OPENID:'mock-b'})).value,null)
  assert.deepEqual(await main(event,context),{error:'UNAVAILABLE'})
  const failure={error:'UNAVAILABLE'}
  assert.deepEqual(await cloudHandler(sdk,settings,{TCB_ENV:env})(event,context),failure)
  for(const store of [()=>null,()=>({revision:4,value:{}}),()=>{throw Error(identity)}]){
    assert.deepEqual(await createHandler({identity:()=>identity,store})(read),failure)
  }
})
