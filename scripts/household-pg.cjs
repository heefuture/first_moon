'use strict'
const path=require('node:path')
const fs=require('node:fs')
const sql=fs.readFileSync(path.resolve(__dirname,'../database/003-household.sql'),'utf8')

async function install(db){
  await db.query(sql)
}

function createStore(db){
  return async(principal,input)=>{
    const {rows}=await db.query(
      'SELECT public.moon_household_v1($1::text,$2::text,$3::bigint,$4::jsonb) AS result',
      [principal,input.op,input.revision??null,input.value??null])
    return rows[0].result
  }
}
module.exports={install,createStore}
