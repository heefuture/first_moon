'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const vm=require('node:vm')

// No live server or real credentials. Even a bad ownership check can only
// dispatch a mock pg_ctl, never a signal to a process on the developer's PC.
function fixture(t){
  const temp=fs.realpathSync(os.tmpdir())
  const root=fs.mkdtempSync(path.join(temp,'moon-pg-dev-'))
  t.after(()=>{
    assert(path.dirname(root)===temp&&path.basename(root).startsWith('moon-pg-dev-'))
    fs.rmSync(root,{recursive:true,force:true})
  })
  const base=path.join(root,'output','初月-P3.6-postgres')
  const data=path.join(base,'data')
  fs.mkdirSync(data,{recursive:true})
  const name='moon_'+'a'.repeat(32)
  const credentials=path.join(base,'credentials.local.json')
  fs.writeFileSync(credentials,JSON.stringify({name,app:'b'.repeat(64),owner:'c'.repeat(64)}))
  fs.writeFileSync(path.join(data,'PG_VERSION'),'17\n')
  fs.writeFileSync(path.join(data,'first-moon.cluster'),name)
  fs.writeFileSync(path.join(data,'postmaster.pid'),'23456\nignored\n1000\n55436\n')
  const row={name,bind:'127.0.0.1',port:55436,started:1000}
  const actions=[]
  const replacements={
    pg:{Client:class{
      async connect(){}
      async query(){return {rows:[row]}}
      async end(){}
    }},
    '@embedded-postgres/windows-x64':{pg_ctl:'mock'},
    'node:child_process':{spawnSync(bin,args,opts){
      assert.equal(bin,'mock')
      assert.equal(opts.cwd,base)
      assert.equal(opts.env.PGDATA,undefined)
      actions.push(args[0])
      return {status:0}
    }}
  }
  const source=fs.readFileSync(path.join(__dirname,'pg-dev.cjs'),'utf8')
  const load=vm.runInThisContext('(function(module,require,process,__dirname){'+source+'\nreturn {...module.exports,run}})')
  const fake={platform:'win32',arch:'x64',env:{PGDATA:'unrelated',PGHOST:'remote',PGPORT:'5432'}}
  const service=load({},k=>replacements[k]||require(k),fake,path.join(root,'scripts'))
  return {service,row,credentials,actions}
}

test('本机开发库与测试建库账号隔离，拒绝缺失或损坏的凭据',t=>{
  const {service,credentials}=fixture(t)
  const app=service.localConfig(),owner=service.testConfig()
  for(const config of [app,owner]){
    assert.equal(config.host,'127.0.0.1')
    assert.equal(config.port,55436)
  }
  assert.notEqual(app.user,owner.user)
  assert.notEqual(app.password,owner.password)
  fs.writeFileSync(credentials,'{}')
  assert.throws(()=>service.localConfig(),/配置异常/)
  fs.unlinkSync(credentials)
  assert.throws(()=>service.testConfig(),/尚未初始化/)
})

test('停止前核对项目、端口、地址和启动时间，拒绝给其他实例发送信号',async t=>{
  const {service,row,actions}=fixture(t)
  for(const change of [{name:'foreign'},{port:5432},{bind:'0.0.0.0'},{started:2000}]){
    const original={...row}
    Object.assign(row,change)
    await assert.rejects(service.run('stop'),/不属于此项目/)
    assert.equal(actions.includes('stop'),false)
    Object.assign(row,original)
  }
  assert.equal(await service.run('status'),true)
  assert.equal(await service.run('stop'),false)
  assert.equal(actions.filter(a=>a==='stop').length,1)
})
