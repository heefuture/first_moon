'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {createDevice}=require('../miniprogram/album/device')
const make=()=>{
  let store,now=Date.parse('2026-12-30T15:59:59.000Z')
  const image='data:image/jpeg;base64,QQ=='
  const wx={
    getStorageSync:()=>structuredClone(store),
    setStorageSync:(k,v)=>{assert.equal(k,'firstMoon.album.device.v1');store=structuredClone(v)},
    removeStorageSync:()=>{store=undefined},
    getImageInfo:o=>o.success({type:'jpeg',width:800,height:600}),
    createOffscreenCanvas:()=>({
      createImage(){return {width:800,height:600,set src(s){this.onload()}}},
      getContext(){return {fillRect(){},drawImage(){}}},
      toDataURL(){return image}
    })
  }
  const api=createDevice(wx,()=>now)
  const call=(op,input)=>api.call({op,account:'device',...input})
  return {api,call,wx,advance:ms=>{now+=ms},raw:()=>store,image}
}

test('设备模拟只持久化重新编码的两种尺寸，按确认时北京时间归档，未审与删除后不可预览',async()=>{
  const {call,api,advance,raw,image}=make()
  assert.equal((await call('prepare')).error,'CONSENT_REQUIRED')
  await call('consent')
  const {id}=await call('prepare')
  advance(2000)
  assert.equal((await api.upload('different',id,'local-private-file')).error,'ACCOUNT_CHANGED')
  assert.equal((await api.upload('device',id,'local-private-file')).status,'pending')
  await assert.rejects(api.image('device',id))
  assert.equal((await call('status')).count,0)
  assert.doesNotMatch(JSON.stringify(raw()),/local-private-file/)
  advance(1000)
  assert.deepEqual((await call('status')).dates,['2026-12-31'])
  assert.equal(await api.image('device',id,true),image)
  await call('remove',{id})
  await assert.rejects(api.image('device',id))
  assert.equal(raw().photos.length,0)
})

test('设备模式超时、损坏图、空间不足、撤回后到达的异步处理都不会新增照片',async()=>{
  const {call,api,advance,wx,raw}=make()
  await call('consent')
  const {id}=await call('prepare')
  advance(600001)
  assert.equal((await api.upload('device',id,'path')).error,'EXPIRED')
  const task=await call('prepare')
  wx.albumRaster=async()=>({full:'https://invalid',thumb:'path'})
  assert.equal((await api.upload('device',task.id,'path')).error,'INVALID_IMAGE')
  const full='data:image/jpeg;base64,'+'A'.repeat(850000)
  wx.albumRaster=async()=>({full,thumb:full})
  assert.equal((await api.upload('device',task.id,'path')).error,'QUOTA')
  assert.equal(raw().photos.length,0)
  wx.albumRaster=async()=>{
    await call('revoke')
    return {full,thumb:full}
  }
  assert.equal((await api.upload('device',task.id,'path')).error,'EXPIRED')
  assert.equal(raw(),undefined)
})
