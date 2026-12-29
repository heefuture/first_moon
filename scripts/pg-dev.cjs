'use strict'
// Project-only Windows cluster. Never use the machine's PGDATA, service or PATH.
const fs=require('node:fs')
const path=require('node:path')
const net=require('node:net')
const {randomBytes}=require('node:crypto')
const {spawnSync}=require('node:child_process')
const {Client}=require('pg')

const output=path.resolve(__dirname,'../output')
const root=path.join(output,'初月-P3.6-postgres')
const data=path.join(root,'data')
const credentials=path.join(root,'credentials.local.json')
const marker=path.join(data,'first-moon.cluster')
const pidfile=path.join(data,'postmaster.pid')
const host='127.0.0.1',port=55436
const admin='moon_local_owner',user='moon_local_app'
const check=(ok,msg)=>{if(!ok)throw new Error(msg)}
const secret=()=>randomBytes(32).toString('hex')
const exists=file=>!!fs.lstatSync(file,{throwIfNoEntry:false})
function directory(dir,create=false){
  if(create&&!exists(dir))fs.mkdirSync(dir,{mode:0o700})
  check(fs.lstatSync(dir).isDirectory()&&fs.realpathSync(dir)===dir,'本机 PostgreSQL 目录异常或使用了链接')
}
function read(file){
  const stat=fs.lstatSync(file)
  check(stat.isFile()&&stat.nlink===1&&stat.size<8192,'本机 PostgreSQL 文件异常')
  return fs.readFileSync(file,'utf8')
}
const write=(file,content)=>fs.writeFileSync(file,content,{flag:'wx',mode:0o600,flush:true})
function settings(){
  check(exists(root),'本机 PostgreSQL 尚未初始化，请先运行 npm run db:start')
  directory(output)
  directory(root)
  check(exists(credentials),'本机 PostgreSQL 尚未初始化，请先运行 npm run db:start')
  let s
  try{s=JSON.parse(read(credentials))}catch{throw Error('无法读取本机 PostgreSQL 配置，请检查备份')}
  const token=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
  check(s&&token(s.owner)&&token(s.app)&&typeof s.name==='string'&&/^moon_[a-f0-9]{32}$/.test(s.name),'本机 PostgreSQL 配置异常')
  return s
}
function owned(s){
  directory(data)
  check(exists(marker)&&read(marker)===s.name&&read(path.join(data,'PG_VERSION')).trim()==='17',
    '本机数据目录与项目标记或数据库主版本不匹配，请核对备份')
}
function options(s,owner=false){
  return {host,port,database:'postgres',user:owner?admin:user,password:owner?s.owner:s.app,
    ssl:false,connectionTimeoutMillis:5000,application_name:'first_moon_local'}
}
function localConfig(){
  const s=settings()
  owned(s)
  return options(s)
}
// Only test harnesses creating disposable databases need the cluster owner.
// Never read PG* or the operator server connection URL for this purpose.
function testConfig(){
  const s=settings()
  owned(s)
  return options(s,true)
}
function execute(name,args){
  check(process.platform==='win32'&&process.arch==='x64','此命令仅用于 Windows x64 本机开发库')
  const bin=require('@embedded-postgres/windows-x64')[name]
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^PG/i.test(key)))
  // Avoid a live postmaster inheriting a parent pipe and blocking startup.
  const result=spawnSync(bin,args,{cwd:root,windowsHide:true,env,stdio:'ignore',timeout:90000})
  if(name==='pg_ctl'&&args[0]==='status'&&result.status===3)return false
  if(result.status!==0){
    // Raw process output may include local paths. Do not print credentials.
    throw Error(name+' 执行失败，请检查本机数据目录和 server.log')
  }
  return true
}
function running(s){
  owned(s)
  if(!exists(pidfile))return false
  read(pidfile) // Reject links. PostgreSQL itself handles stale pidfiles after a reboot.
  return execute('pg_ctl',['status','-D','data'])
}
function init(){
  directory(output,true)
  directory(root,true)
  if(!exists(credentials)){
    check(!exists(data),'本机数据目录已存在但凭据缺失，请先恢复原凭据')
    write(credentials,JSON.stringify({name:'moon_'+randomBytes(16).toString('hex'),owner:secret(),app:secret()}))
  }
  const s=settings()
  if(!exists(data)){
    const pw=s.name+'.local.tmp'
    const file=path.join(root,pw)
    write(file,s.owner+'\n')
    try{
      execute('initdb',['-D','data','--username='+admin,'--auth=scram-sha-256','--encoding=UTF8','--locale=C','--pwfile='+pw])
    }finally{fs.unlinkSync(file)}
    directory(data)
    write(marker,s.name)
  }
  owned(s)
  return s
}
async function probe(s,bootstrap=false){
  owned(s)
  const pid=read(pidfile).split(/\r?\n/)
  check(/^[1-9]\d*$/.test(pid[0])&&Number(pid[3])===port,'无法确认本项目的 PostgreSQL 进程')
  const client=new Client(options(s,true))
  await client.connect()
  try{
    const {rows:[row]}=await client.query(`select current_setting('cluster_name') as name,
      current_setting('listen_addresses') as bind,inet_server_port() as port,
      floor(extract(epoch from pg_postmaster_start_time()))::bigint as started`)
    check(row.name===s.name&&row.bind===host&&row.port===port&&Math.abs(Number(row.started)-Number(pid[2]))<3,
      '服务不属于此项目，已停止操作')
    if(bootstrap){
      // The operator server only receives the non-superuser app login.
      const {rowCount}=await client.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[user])
      if(!rowCount){
        await client.query("SET log_min_error_statement='panic'")
        await client.query("CREATE ROLE "+user+" LOGIN PASSWORD '"+s.app+"'")
      }
      await client.query('GRANT CREATE, CONNECT ON DATABASE postgres TO '+user)
      await client.query('GRANT CREATE, USAGE ON SCHEMA public TO '+user)
    }
    check(read(pidfile).split(/\r?\n/)[0]===pid[0],'数据库进程已变更，请重试')
  }finally{await client.end()}
}
async function available(){
  await new Promise((resolve,reject)=>{
    const socket=net.createServer()
    socket.once('error',()=>reject(Error('本机 55436 端口不可用，请检查占用，未操作其他服务')))
    socket.listen({host,port,exclusive:true},()=>socket.close(resolve))
  })
}
async function run(action){
  check(['start','status','stop'].includes(action),'用法 node scripts/pg-dev.cjs start|status|stop')
  if(action==='start'){
    check(process.platform==='win32'&&process.arch==='x64','此命令仅用于 Windows x64 本机开发库')
    const s=init()
    if(!running(s)){
      await available()
      const log=path.join(root,'server.log')
      if(exists(log)){
        const stat=fs.lstatSync(log)
        check(stat.isFile()&&stat.nlink===1,'日志文件异常')
      }
      execute('pg_ctl',['start','-D','data','-w','-t','60','-l','server.log',
        '-o','-h '+host+' -p '+port+' -c cluster_name='+s.name])
    }
    await probe(s,true)
    const app=new Client(localConfig())
    await app.connect()
    await app.end()
    return true
  }
  if(!exists(pidfile))return false
  const s=settings()
  if(!running(s))return false
  await probe(s)
  if(action==='status')return true
  execute('pg_ctl',['stop','-D','data','-m','fast','-w','-t','60'])
  return false
}
if(require.main===module){
  run(process.argv[2]).then(up=>{
    console.log('初月本机 PostgreSQL 17 '+(up?'已就绪 '+host+':'+port:'未运行'))
  }).catch(e=>{
    console.error(e.constructor===Error&&!e.code?e.message:'本机 PostgreSQL 检查失败，请检查依赖、端口或项目凭据')
    process.exitCode=1
  })
}
module.exports={localConfig,testConfig}
