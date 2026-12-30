'use strict'
// Local-only operator desk. The optional model adapter talks to loopback only.
const fs=require('node:fs')
const http=require('node:http')
const {randomBytes}=require('node:crypto')
const {createHandler}=require('../cloudfunctions/moonHousehold')
const {install,createStore}=require('./household-pg.cjs')
const path=require('node:path')
const {once}=require('node:events')
const {createDesk}=require('./ops-service.cjs')
const {MAX_BYTES}=require('./ops-art.cjs')
const {render}=require('./preview.cjs')
const {previewAlbum}=require('./preview-album.cjs')
const albumStore=require('./album-pg.cjs')
const albumRoot='/api/household/album'

const address='127.0.0.1'
const root=path.resolve(__dirname,'..')
const files=new Map([
  ['/',['index.html','text/html']],
  ['/nutrition',['nutrition.html','text/html']],
  ['/nutrition.js',['nutrition.js','text/javascript']],
  ['/nutrition.css',['nutrition.css','text/css']],
  ['/style.css',['style.css','text/css']],
  ['/app.js',['app.js','text/javascript']]
])
const endpoints=['/api/edit','/api/preview','/api/commit','/api/sync','/api/upload','/api/catalog','/api/household',
  '/api/nutrition/assist',albumRoot,albumRoot+'/confirm',albumRoot+'/view']
const images=['image/png','image/jpeg','image/webp','application/octet-stream']
const placeholder='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">'+
  '<rect width="120" height="120" rx="24" fill="#fff1e6"/><circle cx="60" cy="60" r="43" fill="#fffaf5"/>'+
  '<path d="M29 58h62a31 26 0 0 1-62 0M48 86h24" fill="#f6b18a" stroke="#df8864" stroke-width="4" stroke-linecap="round"/>'+
  '<path d="M48 47q-5-5 0-12M60 47q5-6 0-15M72 47q-5-5 0-12" fill="none" stroke="#edaa89" stroke-width="4" stroke-linecap="round"/></svg>'

// Included only in the D home page preview. Preserve explicit server refusals as
// refusal objects, so the device client cannot treat them as a network outage.
function localCatalog(){
  const suffix=location.search
  return {
    mode:'local',
    async transport(request){
      const response=await fetch('/api/catalog'+suffix,{method:'POST',headers:{'Content-Type':'application/json','X-Moon-Desk':'1'},body:JSON.stringify(request)})
      return response.json()
    },
    async download(fileID){
      const match=/^cloud:\/\/local\/moon-test\/([a-z0-9-]{1,64})\/v([1-9]\d*)\.png$/.exec(fileID)
      if(!match)throw Error('图片标识无效')
      const response=await fetch('/art/'+match[1]+suffix+(suffix?'&':'?')+'v='+match[2])
      if(!response.ok)throw Error('加载图片失败')
      return URL.createObjectURL(await response.blob())
    }
  }
}
function mockCloud(){
  const local=localCatalog()
  return {
    init(){},
    async callFunction({name,data}){
      if(name==='moonHousehold'){
        const response=await fetch('/api/household'+location.search,{method:'POST',
          headers:{'Content-Type':'application/json','X-Moon-Desk':'1'},body:JSON.stringify(data)})
        if(!response.ok)throw Error('UNAVAILABLE')
        return {result:await response.json()}
      }
      if(name!=='moonCatalog')throw Error('INVALID_FUNCTION')
      return {result:await local.transport(data)}
    },
    async downloadFile({fileID}){
      if(!fileID.startsWith('cloud://moon-sim.bucket/moon-test/'))throw Error('INVALID_OBJECT')
      return {tempFilePath:await local.download(fileID.replace('cloud://moon-sim.bucket/','cloud://local/'))}
    }
  }
}
function simulatedStorage(){
  const params=new URLSearchParams(location.search)
  // The second view shares the browser's simulated account but has no access
  // to device one's settings via the WeChat storage adapter.
  const prefix=['moon-preview',params.get('lab')==='1'?'lab':'work',params.get('device')==='2'?2:1,''].join('.')
  const memory=new Map()
  const personal=k=>k==='firstMoon.meals.v1'
  wx.getStorageSync=k=>personal(k)?JSON.parse(localStorage.getItem(prefix+k)||'null'):memory.get(k)
  wx.setStorageSync=(k,v)=>personal(k)?localStorage.setItem(prefix+k,JSON.stringify(v)):memory.set(k,JSON.parse(JSON.stringify(v)))
  wx.removeStorageSync=k=>personal(k)?localStorage.removeItem(prefix+k):memory.delete(k)
  wx.onNetworkStatusChange=fn=>window.addEventListener('online',()=>fn({isConnected:true}))
}
function today(lab,sim,deviceTwo=false){
  const mock=sim?"module.exports={mode:'database',env:'moon-sim',bucket:'bucket',household:true,simulated:true}":'module.exports=('+localCatalog.toString()+')()'
  const other=deviceTwo?'1':'2'
  const device=sim?'<a class="deskBack" target="_blank" rel="noopener" href="/today?target=sim&lab='+
    (lab?'1':'0')+'&device='+other+'#family">打开模拟设备 '+other+' ↗</a>':''
  const link='<nav class="deskLinks"><a class="deskBack" href="/'+(lab?'?lab=1':'')+'">← 返回'+(lab?'演练区':'运营后台')+
    (sim?' · 设备 '+(deviceTwo?'2':'1'):' · 临时预览')+'</a>'+device+'</nav>'
  const style='.deskLinks{display:flex;justify-content:center;background:#fff3e9}'+
    '.deskBack{display:block;color:#91462d;text-align:center;padding:7px 8px;font:13px/1.5 sans-serif;text-decoration:none}'+
    '@media(min-width:820px){.deskLinks{position:fixed;left:16px;top:20px;flex-direction:column;border-radius:20px}}'
  return render({optionalArt:true,mock})
    .replace('</style>',style+'</style>').replace('<body>','<body>'+link)
    .replace('controller.onLoad()',[
      'const memory=new Map()',
      'wx.getStorageSync=k=>memory.get(k)||""',
      'wx.setStorageSync=(k,v)=>memory.set(k,JSON.parse(JSON.stringify(v)))',
      'wx.removeStorageSync=k=>memory.delete(k)',
      'wx.previewScope=true',
      sim?localCatalog.toString()+'\nwx.cloud=('+mockCloud.toString()+')()\n;('+simulatedStorage.toString()+')()':'',
      sim?'wx.albumSimulator=('+previewAlbum.toString()+')()':'',
      'controller.onLoad()'
    ].join('\n'))
}

function reject(status,message){throw Object.assign(Error(message),{status})}
function headers(res,preview){
  const inline=preview?" 'unsafe-inline'":''
  res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; "+
    "connect-src 'self' blob:; img-src 'self' data: blob:; font-src 'self'; script-src 'self'"+inline+"; style-src 'self'"+inline)
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('X-Frame-Options','DENY')
  res.setHeader('Referrer-Policy','same-origin')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('Permissions-Policy','geolocation=(), camera=(), microphone=()')
}
function send(res,type,data,status=200){
  res.writeHead(status,{'Content-Type':type})
  res.end(data)
}
function json(res,value,status){
  send(res,'application/json; charset=utf-8',JSON.stringify(value),status)
}
function image(res,bytes){
  if(bytes)return send(res,'image/png',bytes)
  send(res,'image/svg+xml; charset=utf-8',placeholder)
}
function failure(res,error){
  const known={
    INVALID_REQUEST:'下发请求无效',STALE_RELEASE:'目录已更新，请重新加载',INVALID_SNAPSHOT:'目录数据异常，请核对版本库',
    RECIPE_BLOCKED:'已撤回菜谱不能直接恢复',NOT_AVAILABLE:'菜谱不存在或已撤回',IMAGE_CONFLICT:'配图版本冲突，请更换图稿',
    NO_CHANGE:'此次操作未产生变更',INVALID_ROLLBACK:'回滚目标无效',INVALID_GENERATION:'请选择有效的历史版本',
    ARCHIVE_DAMAGED:'版本记录损坏，请检查本机备份',ARCHIVE_GAP_OR_UNKNOWN_FILE:'版本记录缺失或存在未知文件'
  }
  if(['ECONNREFUSED','ETIMEDOUT','28P01','3D000'].includes(error.code)){
    return json(res,{error:'无法连接 PostgreSQL，请检查服务状态和连接配置'},503)
  }
  const msg=error.message||''
  // Do not forward Node filesystem/SQLite diagnostics, JSON excerpts or stacks.
  const safe=error.constructor===Error&&!error.code&&/^[\u4e00-\u9fff]/.test(msg)&&!/[\\/\r\n]/.test(msg)
  const text=Object.hasOwn(known,msg)?known[msg]:safe?msg:'操作失败，请检查输入与本机数据'
  json(res,{error:text},error.status||400)
}
async function body(req,upload){
  const mime=(req.headers['content-type']||'').split(';')[0].trim().toLowerCase()
  if(upload?!images.includes(mime):mime!=='application/json')reject(415,upload?'仅支持 PNG、JPEG 或 WebP 图片':'请提交 JSON 数据')
  if(req.headers['content-encoding'])reject(415,'请提交未压缩的数据')
  const sizeError='单次提交不能超过 8 MiB'
  if(Number(req.headers['content-length'])>MAX_BYTES)reject(413,sizeError)
  let size=0
  const chunks=[]
  for await(const data of req.iterator({destroyOnReturn:false})){
    size+=data.length
    if(size>MAX_BYTES)reject(413,sizeError)
    chunks.push(data)
  }
  const buffer=Buffer.concat(chunks)
  if(upload)return buffer
  let value
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer))}
  catch{reject(400,'无法解析提交的 JSON 数据')}
  if(!value||typeof value!=='object'||Array.isArray(value))reject(400,'请提交 JSON 对象')
  return value
}

async function listen({port=38635,base,pool,albumOptions,aiEnv={}}={}){
  const ai=require('./nutrition-ai.cjs').assistant(aiEnv)
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('请指定有效的本机端口')
  const desks=new Map()
  let familyDb=pool,installed,albumReady,sweep
  async function privateAlbum(){
    if(!albumReady)albumReady=albumStore.install(familyDb).then(()=>{
      const store=albumStore.createAlbum(familyDb,albumOptions)
      sweep=setInterval(()=>store.sweep().catch(()=>{}),60000)
      sweep.unref()
      return store
    }).catch(e=>{albumReady=null;throw e})
    return albumReady
  }
  let host
  const server=http.createServer(async(req,res)=>{
    const sep=req.url.indexOf('?')
    const route=sep<0?req.url:req.url.slice(0,sep)
    headers(res,route==='/today')
    try{
      const {origin,'sec-fetch-site':site}=req.headers
      if(req.headers.host!==host||req.headersDistinct.host?.length!==1)reject(403,'仅允许本机地址访问')
      if((origin!==undefined&&origin!=='http://'+host)||(site&&!['same-origin','none'].includes(site)))reject(403,'不允许跨站访问')
      if(!['GET','POST'].includes(req.method))reject(405,'请求方法不支持')
      const params=new URLSearchParams(sep<0?'':req.url.slice(sep+1))
      if(params.getAll('lab').length>1||!['0','1',null].includes(params.get('lab')))reject(400,'工作区参数无效')
      const lab=params.get('lab')==='1'
      if(params.getAll('target').length>1||params.has('target')&&params.get('target')!=='sim')reject(400,'仅支持本地模拟')
      const sim=params.get('target')==='sim'
      async function desk(){
        if(!desks.has(lab))desks.set(lab,createDesk({base,lab,pool}))
        const pending=desks.get(lab)
        try{return await pending}
        catch(error){
          if(desks.get(lab)===pending)desks.delete(lab)
          throw error
        }
      }
      if(req.method==='GET'){
        if(files.has(route)){
          const [file,type]=files.get(route)
          return send(res,type+'; charset=utf-8',fs.readFileSync(path.join(root,'workshop','ops',file)))
        }
        if(route==='/today')return send(res,'text/html; charset=utf-8',today(lab,sim,params.get('device')==='2'))
        const asset=/^\/(spot|art)\/([a-z0-9][a-z0-9-]{0,63})$/.exec(route)
        if(asset){
          const key=asset[2]
          if(asset[1]==='art'){
            if(sim){
              const data=await (await desk()).delivery.image(key,Number(params.get('v')))
              if(!data)reject(404,'模拟端不存在此版本图')
              return image(res,data)
            }
            if(params.has('v'))return image(res,(await desk()).published(key,Number(params.get('v'))))
            return image(res,(await desk()).art.get(key,params.get('sm')==='1'))
          }
          const file=path.join(root,'miniprogram','assets','spot',key+'.png')
          return image(res,fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()?fs.readFileSync(file):null)
        }
        if(route==='/api/nutrition'){
          const report=await (await desk()).nutrition()
          return json(res,{...report,ai:lab?'disabled':ai.mode})
        }
        if(route==='/api/state')return json(res,await (await desk()).state())
        if(route==='/api/recipe')return json(res,await (await desk()).detail(params.get('id')))
        if(route==='/api/export'){
          const archive=await (await desk()).exchange()
          res.setHeader('Content-Disposition','attachment; filename="moon-'+(lab?'lab':'work')+'-drafts.json"')
          return send(res,'application/json; charset=utf-8',archive)
        }
        reject(404,'资源不存在')
      }
      if(!origin||req.headers['x-moon-desk']!=='1')reject(403,'仅允许本机后台提交')
      if(!endpoints.includes(route))reject(404,'接口不存在')
      const album=route.startsWith(albumRoot)
      const input=await body(req,route==='/api/upload'||route===albumRoot+'/confirm')
      if(route==='/api/nutrition/assist')return json(res,await ai.review(await desk(),input,lab))
      if(route==='/api/household'||album){
        if(!sim)reject(404,'家庭同步只在模拟端启用')
        // A random HttpOnly session stands in for WeChat identity. The simulated
        // device number, query string and request data never select an owner.
        const name='moon_sim_'+port
        let session=(req.headers.cookie||'').split(/;\s*/).find(v=>v.startsWith(name+'='))?.slice(name.length+1)
        if(!/^[a-f0-9]{64}$/.test(session||'')){
          if(!(album?route===albumRoot&&input.op==='status':input.op==='read'))return json(res,{error:'UNAUTHORIZED'})
          session=randomBytes(32).toString('hex')
          res.setHeader('Set-Cookie',name+'='+session+'; Path=/api/household; HttpOnly; SameSite=Strict; Max-Age=2592000')
        }
        if(!familyDb)familyDb=require('./pg-store.cjs').developmentPool()
        const owner=['sim',lab?'lab':'work',session].join(':')
        if(album){
          const store=await privateAlbum()
          if(route===albumRoot+'/view'){
            const {account,id,thumb}=input
            if(Object.keys(input).length!==3||typeof thumb!=='boolean'||typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))
              return json(res,{error:'INVALID_REQUEST'})
            const status=await store.call(owner,{op:'status'})
            if(!status.account||status.account!==account)return json(res,{error:'ACCOUNT_CHANGED'})
            const photo=await store.image(owner,id,thumb)
            if(!photo)return json(res,{error:'NOT_FOUND'})
            return send(res,'image/jpeg',photo)
          }
          if(route===albumRoot+'/confirm'){
            const event={op:'confirm',account:req.headers['x-moon-album'],id:req.headers['x-moon-photo']}
            return json(res,await store.call(owner,event,input))
          }
          if(!['status','consent','prepare','list','remove','revoke'].includes(input.op))
            return json(res,{error:'INVALID_REQUEST'})
          return json(res,await store.call(owner,input))
        }
        if(!installed)installed=install(familyDb).catch(e=>{installed=null;throw e})
        await installed
        const handler=createHandler({identity:()=>owner,store:createStore(familyDb)})
        return json(res,await handler(input))
      }
      if(route==='/api/upload')return json(res,await (await desk()).art.put(input))
      if(route==='/api/catalog'){
        const source=await desk()
        const result=await (sim?source.delivery:source).catalog(input)
        if(result.error)reject(result.error==='STALE_RELEASE'?409:400,result.error)
        return json(res,result)
      }
      if(route==='/api/sync'){
        if(Object.keys(input).some(k=>!['expect','simulateFailure'].includes(k)))reject(400,'同步参数无效')
        return json(res,await (await desk()).delivery.sync(input))
      }
      if(route==='/api/edit')return json(res,await (await desk()).change(input.action,input))
      return json(res,await (await desk()).release(input,route==='/api/commit'))
    }catch(error){
      req.resume()
      if(!res.headersSent&&!res.destroyed)failure(res,error)
    }
  })
  server.once('close',()=>{
    clearInterval(sweep)
    if(familyDb&&!pool)familyDb.end().catch(()=>{})
    for(const pending of desks.values())pending.then(d=>d.close()).catch(()=>{})
  })
  server.listen(port,address)
  await once(server,'listening')
  host=address+':'+server.address().port
  return server
}
if(require.main===module){
  listen({aiEnv:process.env}).then(server=>{
    console.log('初月 · 菜谱运营后台  http://'+address+':'+server.address().port+'/')
    console.log('按 Ctrl+C 停止本机服务')
    process.once('SIGINT',()=>server.close())
  }).catch(error=>{
    console.error(error.code==='EADDRINUSE'?'端口 38635 已被占用，请检查后台是否已启动':'本机服务启动失败')
    process.exitCode=1
  })
}
module.exports={listen}
