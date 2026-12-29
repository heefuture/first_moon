'use strict'
// Strict fake of the CLI's JSON and filesystem boundary. No real CLI calls.
const assert=require('node:assert/strict')
const test=require('node:test')
const fs=require('node:fs')
const path=require('node:path')
const {catalog}=require('../planner/season')
const {initial}=require('../staging/releases')
const {project}=require('./cloud-project.cjs')
const {target,plan,execute}=require('./cloudbase-deploy.cjs')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')

const settings=target({WX_TEST_APPID:'wx'+'1'.repeat(16),WX_TEST_ENV:'first-moon-dev',WX_TEST_BUCKET:'food-dev'})
function build(config=settings,size=2,paused=false){
  const snapshot=initial(catalog)
  snapshot.items=snapshot.items.slice(0,size)
  if(paused)snapshot.state='paused'
  const files=project('database',snapshot,config)
  const keys=paused?[]:snapshot.items.map(m=>'moon-test/'+m.art+'/v1.png')
  files['data/images.json']=JSON.stringify(keys)
  for(const key of keys)files['storage/'+key]=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC','base64')
  return plan(snapshot,files,config)
}
const args=(action,b)=>[action,'--test-env',b.summary.env,'--confirm',b.summary.fingerprint]
function fake(b){
  const {bucket,env,fn}=b.summary
  const state={deployed:true,images:new Map(),owner:'new',generation:0,writes:0,calls:[],invocations:[]}
  const rows=values=>({Rows:values.map(v=>JSON.stringify(v))})
  function run(cwd,argv,json=true){
    state.cwd=cwd
    state.calls.push(argv)
    assert.deepEqual(argv.slice(-2),['-e',env])
    assert(!argv.some(x=>['--force','--yes','--upsert','--use-put','--all','--httpFn'].includes(x)))
    const [service,command,a,c,d]=argv
    if(service==='postgres'){
      assert.equal(command,'query')
      assert.equal(a,'--sql')
      if(c.includes('FROM storage.buckets'))return rows([[bucket,state.owner]])
      if(c.startsWith('SELECT snapshot'))return rows([[String(state.generation)]])
      if(c.startsWith('SELECT name FROM storage.objects'))return rows([...state.images.keys()].map(k=>[k]))
      if(c===b.sql){
        assert.equal(state.images.size,b.images.size)
        assert.equal(state.calls.filter(call=>call[2]==='download').length,b.images.size)
        state.writes++
        state.owner='first-moon:test:catalog:v3'
        state.generation=b.release.generation
        return rows([])
      }
      if(c.includes('SELECT CASE WHEN snapshot'))return rows([['ok']])
    }
    if(service==='function'){
      if(command==='list')return {Functions:state.deployed?[{FunctionName:fn,Type:'Event'}]:[]}
      assert.equal(a,fn)
      if(command==='deploy'){
        assert(!state.deployed)
        const config=JSON.parse(fs.readFileSync(path.join(cwd,'cloudbaserc.json'),'utf8'))
        assert.equal(config.envId,env)
        assert.equal(config.functions.length,1)
        assert.equal(config.functions[0].runtime,'Nodejs24.11')
        const code=path.join(cwd,'cloudfunctions',fn)
        assert.deepEqual(fs.readdirSync(code).sort(),['contract.js','dispatch.js','index.js','package.json','target.json'])
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(code,'target.json'),'utf8')),{env})
        state.deployed=true
        return {success:true,results:[{name:fn,status:'success',action:'create'}]}
      }
      if(command==='invoke'){
        const req=JSON.parse(d)
        state.invocations.push(req.op)
        const response=state.badFunction?{error:'WRONG_ENV'}:dispatch(req,b.release,'database')
        return {InvokeResult:0,functionType:'Event',RetMsg:JSON.stringify(response)}
      }
    }
    if(service==='storage'){
      assert.equal(command,'objects')
      assert.equal(argv[6],bucket)
      if(a==='upload'){
        assert(!state.images.has(d))
        if(state.offline)throw Error('mock private diagnostics')
        state.images.set(d,fs.readFileSync(path.join(cwd,c)))
        return {Key:d}
      }
      if(a==='download'){
        assert(!json)
        fs.writeFileSync(path.join(cwd,d),state.images.get(c))
        return
      }
    }
    assert.fail('unexpected command')
  }
  const recheck=async()=>state.stale?'stale':b.summary.fingerprint
  return {state,run,recheck}
}

test('默认预览离线可执行。真实步骤必须显式核对环境、内容和指纹',async()=>{
  const dry=build(target({}))
  const b=build(),f=fake(b)
  assert.equal((await execute([],dry,f)).previewOnly,true)
  assert.equal((await execute(['plan'],b,f)).remote,false)
  await assert.rejects(execute(args('publish',dry),dry,f),/指定/)
  for(const bad of [['publish'],['verify','--test-env','other','--confirm',b.summary.fingerprint],
    ['function','--test-env',b.summary.env,'--confirm','stale'],args('other',b)]){
    await assert.rejects(execute(bad,b,f),/指定/)
  }
  assert.equal(f.state.calls.length,0)
  assert.throws(()=>target({WX_TEST_ENV:'sandbox'}),/核对/)
  assert.throws(()=>target({WX_TEST_ENV:'prod',WX_TEST_BUCKET:'test',WX_TEST_APPID:settings.appid}),/生产/)
  assert.throws(()=>plan(b.release,{...b.files,'data/active.sql':'tampered'},settings),/SQL/)
  assert.throws(()=>plan(b.release,{...b.files,'data/images.json':'[]'},settings),/图片清单/)
  assert.throws(()=>plan(b.release,{...b.files,'cloudfunctions/moonHousehold/target.json':'{}'},settings),/目标/)
  assert.notEqual(plan(b.release,{...b.files,'data/household.sql':'changed'},settings).summary.fingerprint,b.summary.fingerprint)
})

test('独立核对档案表、初始化与函数白名单。仅查结构，不读取用户内容',async()=>{
  const b=build(),fixture=fake(b)
  const privateFn=b.summary.privateFn
  let marker='new',deployed=false,writes=0
  const options={
    recheck:fixture.recheck,
    run(cwd,argv,json){
      const [kind,action,name,sql]=argv
      if(kind==='postgres'&&sql===b.files['data/household.sql']){
        assert.equal(marker,'new')
        marker='owned'
        writes++
        return {Rows:[]}
      }
      if(kind==='postgres'&&sql.startsWith('SELECT CASE WHEN to_regnamespace')){
        assert.doesNotMatch(sql,/FROM moon_household|payload|principal/i)
        return {Rows:[JSON.stringify([marker])]}
      }
      if(kind==='function'&&action==='list')return {Functions:deployed?[{FunctionName:privateFn}]:[]}
      if(kind==='function'&&action==='deploy'){
        assert.equal(name,'moonHousehold')
        const folder=path.join(cwd,'cloudfunctions',name)
        assert.deepEqual(fs.readdirSync(folder).sort(),['contract.js','dictionary.json','index.js','package.json','target.json'])
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder,'target.json'),'utf8')),{env:settings.env,appid:settings.appid})
        deployed=true
        return {success:true,results:[{name,status:'success',action:'create'}]}
      }
      return fixture.run(cwd,argv,json)
    }
  }
  const act=action=>execute(args(action,b),b,options)
  assert.equal((await act('family-check')).installed,false)
  await assert.rejects(act('family-function'),/先安装/)
  marker='unknown'
  await assert.rejects(act('family-db'),/同名/)
  marker='new'
  assert.equal((await act('family-db')).installed,true)
  await assert.rejects(act('family-db'),/已存在/)
  assert.equal((await act('family-function')).functionName,privateFn)
  await assert.rejects(act('family-function'),/已存在/)
  assert.equal((await act('family-check')).functionExists,true)
  assert.equal(writes,1)
  assert.equal(fixture.state.writes,0)
  assert.equal(fixture.state.images.size,0)
})

test('真实脚本模拟云端预检与首次新建 V2 事件函数，不覆盖同名资源',async()=>{
  const b=build(),f=fake(b)
  f.state.deployed=false
  const status=await execute(args('check',b),b,f)
  assert.equal(status.functionExists,false)
  assert.equal(f.state.writes,0)
  await assert.rejects(execute(args('publish',b),b,f),/缺少测试事件函数/)
  assert((await execute(args('function',b),b,f)).created)
  assert(!fs.existsSync(f.state.cwd))
  await assert.rejects(execute(args('function',b),b,f),/不会覆盖/)
  f.state.owner='unknown'
  await assert.rejects(execute(args('publish',b),b,f),/同名表/)
  f.state.owner='first-moon:test:catalog:v3'
  f.state.generation=9
  await assert.rejects(execute(args('publish',b),b,f),/已更新/)
  assert.equal(f.state.images.size,0)
})

test('图片创建后逐张对比字节，PG 原子发布，再次只验图不覆盖，核对所有分块',async()=>{
  const b=build(settings,26),f=fake(b)
  const done=await execute(args('publish',b),b,f)
  assert.equal(done.uploaded,b.images.size)
  assert.equal(f.state.writes,1)
  assert.deepEqual(f.state.invocations,['head','part','part','head'])
  f.state.calls=[]
  assert.equal((await execute(args('publish',b),b,f)).uploaded,0)
  assert.equal((await execute(args('verify',b),b,f)).verified,b.images.size)
  assert.equal(f.state.writes,2)
  assert(!fs.existsSync(f.state.cwd))
})

test('图片冲突、上传中断、工作区变更均阻断切版，隐藏原始 CLI 诊断',async()=>{
  const b=build(),f=fake(b)
  const key=[...b.images.keys()][0]
  f.state.images.set(key,Buffer.from('other'))
  await assert.rejects(execute(args('publish',b),b,f),/图片内容不同/)
  assert.equal(f.state.images.get(key).toString(),'other')
  f.state.images.clear()
  f.state.offline=true
  await assert.rejects(execute(args('publish',b),b,f),e=>e.message.includes('核对图片')&&!e.message.includes('private'))
  f.state.offline=false
  f.state.stale=true
  await assert.rejects(execute(args('publish',b),b,f),/已经变化/)
  assert.equal(f.state.writes,0)
  assert(!fs.existsSync(f.state.cwd))
})

test('暂停只下发版本头，已切版后云函数核对失败可执行独立回读',async()=>{
  const b=build(settings,2,true),f=fake(b)
  f.state.badFunction=true
  await assert.rejects(execute(args('publish',b),b,f),/verify/)
  f.state.badFunction=false
  f.state.invocations=[]
  const result=await execute(args('verify',b),b,f)
  assert.equal(result.verified,0)
  assert.deepEqual(f.state.invocations,['head','head'])
  assert.equal(f.state.writes,1)
})
