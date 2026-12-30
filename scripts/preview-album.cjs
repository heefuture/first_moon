'use strict'
// Serialized only into the loopback simulator, never into a WeChat project.
function previewAlbum(){
  const endpoint='/api/household/album'
  const headers={'Content-Type':'application/json','X-Moon-Desk':'1'}
  async function request(suffix,data,extra){
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),18000)
    try{
      const response=await fetch(endpoint+suffix+location.search,{
        method:'POST',headers:{...headers,...extra},body:extra?data:JSON.stringify(data),
        cache:'no-store',signal:controller.signal
      })
      if(response.status===413||response.status===415)return {error:'INVALID_IMAGE'}
      if(!response.ok)throw Error('UNAVAILABLE')
      if(suffix==='/view'&&response.headers.get('content-type')==='image/jpeg'){
        return URL.createObjectURL(await response.blob())
      }
      return await response.json()
    }finally{clearTimeout(timer)}
  }
  return {
    localOnly:false,
    call:event=>request('',event),
    async upload(account,id,path){
      if(!path.startsWith('blob:'))return {error:'INVALID_IMAGE'}
      const file=await (await fetch(path)).blob()
      if(file.size>8388608)return {error:'INVALID_IMAGE'}
      return request('/confirm',file,{'Content-Type':'application/octet-stream','X-Moon-Album':account,'X-Moon-Photo':id})
    },
    async image(account,id,thumb=false){
      const response=await request('/view',{account,id,thumb})
      if(typeof response!=='string')throw Error(response.error||'UNAVAILABLE')
      return response
    },
    release:path=>wx.releaseAlbumImage(path),
    sample:()=>wx.sampleAlbumImage()
  }
}
module.exports={previewAlbum}
