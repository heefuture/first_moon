'use strict'

const {dispatch}=require('./dispatch')
const settings=require('./target.json')

// The deployment package adds the pinned SDK only for the explicit database variant.
async function readSnapshot(source, envId){
  if(source==='fixture')return require('./fixture.json')
  if(source!=='database' || !/^[a-zA-Z0-9-]{3,80}$/.test(envId||''))throw Error('STAGING_CONFIG')
  const cloud=require('@cloudbase/node-sdk')
  const db=cloud.init({env:envId}).database()
  const result=await db.collection('moon_catalog_staging_v2').doc('active').get()
  return Array.isArray(result.data)?result.data[0]:result.data
}

function createHandler(load,target=settings,runtime=()=>process.env.TCB_ENV){
  return async event=>{
    try{
      // Some WeChat environments append userInfo. Never forward, persist or log it.
      if(!event || typeof event!=='object' || Array.isArray(event))return {error:'INVALID_REQUEST'}
      const {userInfo,...request}=event
      const {source,env}=target
      if((runtime()||'')!==env || (!env&&source!=='fixture'))return {error:'WRONG_ENV'}
      const data=await load(source,env)
      const reply=dispatch(request,data)
      return reply.error?reply:{...reply,source}
    }catch(_){return {error:'SOURCE_UNAVAILABLE'}}
  }
}

exports.main=createHandler(readSnapshot)
exports.createHandler=createHandler
