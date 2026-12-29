'use strict'
const {createHash}=require('node:crypto')
const {validRequest,validValue,revision}=require('./contract')
const target=require('./target.json')
const digest=(purpose,owner)=>createHash('sha256').update('moon-household-v1:'+purpose+':'+owner).digest('hex')

function createHandler({identity,store,clock=Date.now}){
  return async event=>{
    try{
      const owner=await identity()
      if(typeof owner!=='string'||!owner.trim()||owner.length>256)return {error:'UNAUTHORIZED'}
      if(!validRequest(event,clock()))return {error:'INVALID_REQUEST'}
      // The account marker only detects a device changing accounts between
      // requests. The storage key always comes from a trusted server context.
      const account=digest('device',owner)
      if(event.op!=='read'&&event.account!==account)return {error:'ACCOUNT_CHANGED'}
      const result=await store(digest('principal',owner),event)
      if(result?.error==='CONFLICT')return {error:'CONFLICT'}
      if(!result||result.error||!revision(result.revision)||(result.value!==null&&(!result.revision||!validValue(result.value)))||
        (event.op!=='read'&&result.revision!==event.revision+1)||
        (event.op==='write'&&result.value===null)||(event.op==='erase'&&result.value!==null))
        return {error:'UNAVAILABLE'}
      return {account,revision:result.revision,value:result.value}
    }catch(_){
      return {error:'UNAVAILABLE'}
    }
  }
}

function cloudHandler(sdk,settings,runtime){
  return async(event,context)=>{
    try{
      const {env,appid}=settings
      if(!/^[a-z0-9-]{3,80}$/i.test(env)||!/^wx[0-9a-f]{16}$/i.test(appid)||env!==runtime.TCB_ENV)
        return {error:'UNAVAILABLE'}
      const wx=sdk.getCloudbaseContext(context)
      if(wx.TCB_ENV!==env||wx.WX_APPID!==appid||typeof wx.WX_OPENID!=='string'||
        !/^[A-Za-z0-9_-]{1,128}$/.test(wx.WX_OPENID))return {error:'UNAUTHORIZED'}
      // WeChat may append userInfo to an event. It never supplies identity.
      const input=event&&typeof event==='object'&&!Array.isArray(event)?{...event}:event
      if(input&&Object.hasOwn(input,'userInfo')){
        if(input.userInfo?.openId!==wx.WX_OPENID||
          (input.userInfo.appId!==undefined&&input.userInfo.appId!==appid))return {error:'INVALID_REQUEST'}
        delete input.userInfo
      }
      return createHandler({
        identity:()=>[env,appid,wx.WX_OPENID].join(':'),
        store:async(principal,request)=>{
          const temporary=runtime.TENCENTCLOUD_SECRETID&&runtime.TENCENTCLOUD_SECRETKEY&&runtime.TENCENTCLOUD_SESSIONTOKEN
          if(!temporary&&!runtime.CLOUDBASE_APIKEY?.trim())throw Error('NO_SERVICE_IDENTITY')
          const db=sdk.init({env}).rdb()
          const {data,error,status}=await db.rpc('moon_household_v1',{
            p_principal:principal,p_op:request.op,p_revision:request.revision??null,p_value:request.value??null
          })
          if(error||status!==200)throw Error('PG_RPC_FAILED')
          return data
        }
      })(input)
    }catch(_){
      return {error:'UNAVAILABLE'}
    }
  }
}

exports.main=async(event,context)=>{
  if(!target.env||!target.appid)return {error:'UNAVAILABLE'}
  return cloudHandler(require('@cloudbase/node-sdk'),target,process.env)(event,context)
}
exports.createHandler=createHandler
exports.cloudHandler=cloudHandler
