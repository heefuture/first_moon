'use strict'
const {createClient}=require('./client')
const {createImages}=require('./images')
const {createMenu}=require('../pages/today/menu')

// Only a generated, explicitly configured test project may speak to CloudBase.
// The local harness supplies its own in-process transport, never a remote URL.
function connect(wx,config,onInvalidate,onChange){
  const {mode,env,bucket}=config
  const local=mode==='local'
  if(!local){
    if(mode!=='database'||!/^[a-z0-9-]{3,80}$/i.test(env||'')||!/^[a-z0-9-]{3,96}$/i.test(bucket||''))
      throw Error('INVALID_CONFIG')
    wx.cloud.init({env,traceUser:false})
  }
  const transport=local?config.transport:async data=>{
    const r=await wx.cloud.callFunction({name:'moonCatalog',config:{env},data})
    return r.result
  }
  const base=local?'cloud://local/moon-test':'cloud://'+env+'.'+bucket+'/moon-test'
  const images=createImages({wx,base,namespace:'test3',download:local?config.download:null,onChange})
  const menus=new WeakMap()
  const client=createClient({source:mode,transport,storage:local?config.storage:wx,
    clock:local?config.clock:Date.now,key:'firstMoon.catalog.v3.'+base,onInvalidate,
    validate(rows){menus.set(rows,createMenu(rows))}
  })
  return {client,images,menuFor:rows=>menus.get(rows)}
}
module.exports={connect}
