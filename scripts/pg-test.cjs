'use strict'
// Tests use a fresh database, never the work connection or a shared schema.
const {randomUUID}=require('node:crypto')
const {Pool,Client}=require('pg')

async function temporaryDatabase(){
  const name='moon_test_'+randomUUID().replaceAll('-','')
  const url=process.env.MOON_TEST_DATABASE_URL
  const config=url?{connectionString:url}:require('./pg-dev.cjs').localConfig()
  const admin=new Client({...(url?config:require('./pg-dev.cjs').testConfig()),connectionTimeoutMillis:5000})
  await admin.connect()
  try{
    await admin.query('CREATE DATABASE '+name+(url?'':' OWNER moon_local_app')+' TEMPLATE template0 ENCODING \'UTF8\'')
  }catch(e){await admin.end();throw e}
  let target={...config,database:name}
  if(url){
    const uri=new URL(url)
    uri.searchParams.delete('database')
    uri.searchParams.delete('dbname')
    uri.pathname='/'+name
    target={connectionString:uri.href}
  }
  const pool=new Pool({...target,max:5,connectionTimeoutMillis:5000})
  let ended=false
  async function close(){
    if(ended)return
    ended=true
    try{
      await pool.end()
      if(!/^moon_test_[0-9a-f]{32}$/.test(name))throw Error('Unexpected test database')
      await admin.query('DROP DATABASE '+name)
    }finally{await admin.end()}
  }
  try{
    const result=await pool.query('SELECT current_database() AS db')
    if(result.rows[0].db!==name)throw Error('验证临时数据库失败')
    return {pool,close}
  }catch(e){await close();throw e}
}
async function testPool(t){
  const {pool,close}=await temporaryDatabase()
  t.after(close)
  return pool
}
module.exports={temporaryDatabase,testPool}
