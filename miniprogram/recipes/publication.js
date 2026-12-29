// 填写自有 HTTPS 静态站的根地址后，读取同域的复核名单和可选图片。
// 留空仅供个人试用，禁止正式发布。站点不接收饮食设置和推荐请求。
const origin=''
const revision='recipe-v1'
function createCatalog(base){
  if(base && !/^https:\/\/[a-z0-9.-]+$/i.test(base))throw Error('需要 HTTPS 站点根地址')
  const trial=!base
  let reviewed=null
  function install(data){
    if(!data || data.revision!==revision || !Array.isArray(data.items) || data.items.length>1000){
      throw Error('内容版本不匹配')
    }
    const next=new Map()
    for(const item of data.items){
      if(!item || item.approved!==true || typeof item.id!=='string' || !/^[a-z0-9-]+$/.test(item.id))continue
      // 只用受控文件名，避免按设备偏好拼接地址或接受任意第三方 URL。
      const image=typeof item.image==='string' && /^[a-z0-9_-]+\.(jpg|png)$/i.test(item.image)
      next.set(item.id,image ? base+'/images/'+item.image : '')
    }
    reviewed=next
  }
  return {
    trial,
    allowed:id=>trial || !!(reviewed && reviewed.has(id)),
    cover:id=>reviewed && reviewed.get(id) || '',
    load(){
      if(trial)return Promise.resolve()
      return new Promise((resolve,reject)=>wx.request({
        url:base+'/published.json',timeout:6000,
        success(res){
          try{
            if(res.statusCode!==200)throw Error('名单请求失败')
            install(res.data)
            resolve()
          }catch(err){reject(err)}
        },
        fail:reject
      }))
    }
  }
}
module.exports=Object.assign(createCatalog(origin),{createCatalog,revision})
