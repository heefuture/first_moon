'use strict'

const {dispatch,validRequest}=require('./dispatch')
const target=require('./target.json')

async function readSnapshot(source,env){
  if(source!=='database')throw Error('WRONG_ENV')
  const cloud=require('@cloudbase/node-sdk')
  const db=cloud.init({env}).database()
  const {data}=await db.collection('moon_catalog_test_v3').doc('active').get()
  return Array.isArray(data)?(data.length===1?data[0]:null):data
}

// Local mode is available only by injecting a loader into the test harness.
// Neither a client payload nor a database field can select the source or environment.
function createHandler(load,settings,runtime=()=>process.env.TCB_ENV,clock=Date.now){
  const {source,env}=settings
  return async event=>{
    try{
      if(!event||typeof event!=='object'||Array.isArray(event))return {error:'INVALID_REQUEST'}
      const {userInfo,...input}=event
      if(!validRequest(input))return {error:'INVALID_REQUEST'}
      if(source==='database'){
        if(typeof env!=='string'||!/^[a-z0-9-]{3,80}$/i.test(env)||runtime()!==env)return {error:'WRONG_ENV'}
      }else if(source!=='local'||env!==''||runtime())return {error:'WRONG_ENV'}
      const snapshot=await load(source,env)
      return dispatch(input,snapshot,source,clock())
    }catch(_){return {error:'SOURCE_UNAVAILABLE'}}
  }
}

exports.main=createHandler(readSnapshot,{source:'database',env:target.env})
exports.createHandler=createHandler
