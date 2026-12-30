'use strict'
// Small, device-only rehearsal. Never mapped to the real CloudBase environment.
// Keep one atomic record so a failed write cannot orphan a thumbnail or photo.
const {dateAt}=require('../recipes/plan')
const key='firstMoon.album.device.v1'
const quota=820*1024
const limit=20
const validPhoto=url=>typeof url==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(url)
const fail=error=>({error})
const empty=()=>({consent:false,photos:[]})
function draw(wx,path){
  if(wx.albumRaster)return wx.albumRaster(path)
  return new Promise((resolve,reject)=>{
    const bad=()=>reject(Error('INVALID_IMAGE'))
    wx.getImageInfo({src:path,fail:bad,success:info=>{
      if(!['png','jpeg','jpg','webp'].includes(String(info.type||'').toLowerCase())||
         !(info.width>0&&info.height>0)||Math.max(info.width,info.height)>10000||info.width*info.height>25000000)return bad()
      try{
        const canvas=wx.createOffscreenCanvas({type:'2d',width:1,height:1})
        const img=canvas.createImage()
        img.onerror=bad
        img.onload=()=>{
          try{
            const render=(max,q)=>{
              const scale=Math.min(max/Math.max(img.width,img.height),1)
              canvas.width=Math.max(Math.round(img.width*scale),1)
              canvas.height=Math.max(Math.round(img.height*scale),1)
              const ctx=canvas.getContext('2d')
              ctx.fillStyle='#fffaf3'
              ctx.fillRect(0,0,canvas.width,canvas.height)
              ctx.drawImage(img,0,0,canvas.width,canvas.height)
              return canvas.toDataURL('image/jpeg',q)
            }
            resolve({full:render(900,0.77),thumb:render(216,0.66)})
          }catch(_){bad()}
        }
        img.src=path
      }catch(_){bad()}
    }})
  })
}
function createDevice(wx,clock=Date.now){
  const account='device'
  const drafts=new Map()
  let seq=0
  const read=()=>{
    const row=wx.getStorageSync(key)
    if(!row)return empty()
    if(row.consent!==true||!Array.isArray(row.photos)||row.photos.some(p=>!p||!validPhoto(p.thumb)||!validPhoto(p.full)))
      throw Error('STORAGE')
    return row
  }
  function save(row){
    if(JSON.stringify(row).length>quota)throw Error('QUOTA')
    wx.setStorageSync(key,row)
  }
  function expire(){
    for(const [id,date] of drafts)if(clock()-date>=600000)drafts.delete(id)
  }
  async function call(event){
    try{
      const {op,id,date,cursor}=event
      if(op!=='status'&&event.account!==account)return fail('ACCOUNT_CHANGED')
      if(op==='revoke'){
        drafts.clear()
        wx.removeStorageSync(key)
        return {ok:true}
      }
      const row=read()
      const visible=p=>clock()>=p.createdAt+900
      if(op==='status'){
        const photos=row.photos.filter(visible)
        return {account,consent:row.consent,count:photos.length,dates:Array.from(new Set(photos.map(p=>p.date))),cleanup:0}
      }
      if(op==='consent'){
        if(!row.consent)save({...row,consent:true,at:clock(),version:1})
        return {ok:true}
      }
      if(!row.consent)return fail('CONSENT_REQUIRED')
      expire()
      if(op==='prepare'){
        if(row.photos.length+drafts.size>=limit)return fail('QUOTA')
        const id=clock().toString(36)+'-'+(++seq).toString(36)+'-'+Math.random().toString(36).slice(2,10)
        drafts.set(id,clock())
        return {id}
      }
      if(op==='list'){
        const photos=row.photos.filter(p=>!date||p.date===date)
        const offset=cursor?photos.findIndex(p=>p.id===cursor)+1:0
        if(cursor&&!offset)return fail('INVALID_REQUEST')
        const items=photos.slice(offset,offset+12).map(p=>({id:p.id,date:p.date,createdAt:p.createdAt,
          status:visible(p)?'approved':'pending'}))
        return {items,next:offset+12<photos.length?items[items.length-1].id:''}
      }
      if(op==='remove'){
        drafts.delete(id)
        save({...row,photos:row.photos.filter(p=>p.id!==id)})
        return {ok:true}
      }
      return fail('INVALID_REQUEST')
    }catch(e){return fail(event.op==='remove'||event.op==='revoke'?'CLEANUP':'UNAVAILABLE')}
  }
  async function upload(who,id,path){
    try{
      if(who!==account)return fail('ACCOUNT_CHANGED')
      const initial=read()
      if(!initial.consent)return fail('CONSENT_REQUIRED')
      if(initial.photos.some(p=>p.id===id))return {id,status:'pending'}
      expire()
      if(!drafts.has(id))return fail('EXPIRED')
      let images
      try{images=await draw(wx,path)}catch(_){return fail('INVALID_IMAGE')}
      if(!validPhoto(images.full)||!validPhoto(images.thumb))return fail('INVALID_IMAGE')
      expire()
      const row=read()
      if(!row.consent||!drafts.has(id))return fail('EXPIRED')
      if(row.photos.length>=limit)return fail('QUOTA')
      const createdAt=clock()
      save({...row,photos:[{id,createdAt,date:dateAt(createdAt),full:images.full,thumb:images.thumb},...row.photos]})
      drafts.delete(id)
      return {id,status:'pending'}
    }catch(e){return fail(e.message==='QUOTA'?'QUOTA':'UNAVAILABLE')}
  }
  async function image(who,id,thumb){
    const row=read()
    const p=row.photos.find(photo=>photo.id===id)
    if(!row.consent||who!==account||!p||clock()<p.createdAt+900)throw Error('NOT_FOUND')
    return thumb?p.thumb:p.full
  }
  return {localOnly:true,call,image,upload,
    release:path=>{if(wx.releaseAlbumImage)wx.releaseAlbumImage(path)},
    sample:async()=>wx.sampleAlbumImage?wx.sampleAlbumImage():'/plates/steam-apple.png'}
}
module.exports={createDevice}
