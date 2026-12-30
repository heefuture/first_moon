'use strict'
const {dateAt,dayOf}=require('../../recipes/plan')

// Photos never enter the household document, the public catalog or wx storage
// through this controller. Every URL belongs to one page visit and one owner.
const label=d=>Number(d.slice(5,7))+' 月 '+Number(d.slice(8))+' 日'
const messages={
  ACCOUNT_CHANGED:'账号已变化，请重新打开相册。',UNAUTHORIZED:'暂时无法核对账号，请重试。',
  CONSENT_REQUIRED:'相册已停用，请重新确认使用范围。',INVALID_IMAGE:'请换一张可正常打开的静态测试图。',
  TOO_LARGE:'单张图片应在 8 MB 以内，请重新选择。',
  QUOTA:'图片太大或相册已满，请压缩图片或清理旧照片。',EXPIRED:'上传单已过期，请重试。',
  NOT_FOUND:'这张照片已不可用，请刷新相册。',CLEANUP:'照片已隐藏，清理还未完成，请重试。'
}
const hint=e=>messages[e.message]||'暂时无法连接本机相册，请稍后重试。'
const fail=code=>{throw Error(code)}
function check(result){
  if(!result||result.error)fail(result&&result.error||'UNAVAILABLE')
  return result
}
const open=p=>p.data.sheet==='album'&&!p.unloaded
const valid=(p,n)=>open(p)&&p.albumSeq===n&&!p.albumHidden
function patch(p,fields){
  p.setData({album:{...p.data.album,...fields}})
}
function ticket(p){
  clearTimeout(p.albumTimer)
  p.albumSeq=(p.albumSeq||0)+1
  return p.albumSeq
}
function release(p,url){
  if(url)p.albumAPI.release(url)
}
function discard(p){
  release(p,p.albumFile)
  p.albumFile=''
  p.albumUploadId=''
}
function drop(p){
  for(const r of p.albumRows||[])release(p,r.src)
  release(p,p.albumFull)
  p.albumRows=[]
  p.albumFull=''
  discard(p)
}
function clean(p){
  ticket(p)
  drop(p)
  p.albumAccount=''
  p.albumSelecting=false
  p.albumHidden=false
}
function fresh(p,date){
  return {view:'grid',loading:true,groups:[],date,filter:date?label(date):'',count:0,
    local:!!p.albumAPI.localOnly,sample:!!p.albumAPI.sample,dates:[],draft:'',error:'',busy:false}
}
function reset(p,date){
  clean(p)
  p.setData({album:fresh(p,date),albumDates:[]})
}
function problem(p,n,e,fields={}){
  if(!valid(p,n))return
  if(['UNAUTHORIZED','ACCOUNT_CHANGED','CONSENT_REQUIRED'].includes(e.message)){
    reset(p,'')
    patch(p,{loading:false,error:hint(e)})
  }else patch(p,{busy:false,loading:false,error:hint(e),...fields})
}
function call(p,op,fields={}){
  return p.albumAPI.call({op,account:p.albumAccount,...fields}).then(check)
}
async function identify(p){
  const info=check(await p.albumAPI.call({op:'status'}))
  if(!info.account||!Array.isArray(info.dates))fail('UNAVAILABLE')
  return info
}
function dateInfo(p,date){
  const start=p.profile&&p.profile.start
  const day=start&&date>=start?dayOf(start,date):0
  return {date,label:label(date),day:day&&day<=42?'月子第 '+day+' 天':''}
}
function groups(p){
  const list=[]
  let last
  for(const row of p.albumRows){
    if(!last||last.date!==row.date){
      const month=row.date.slice(0,7)
      last={...dateInfo(p,row.date),rows:[],
        month:!last||month!==last.date.slice(0,7)?month.slice(0,4)+' 年 '+Number(month.slice(5))+' 月':''}
      list.push(last)
    }
    last.rows.push(row)
  }
  return list
}
async function thumbs(p,n,rows){
  const missing=rows.filter(r=>r.status==='approved'&&!r.src)
  for(let i=0;i<missing.length&&valid(p,n);i+=4){
    await Promise.all(missing.slice(i,i+4).map(async row=>{
      try{
        const path=await p.albumAPI.image(p.albumAccount,row.id,true)
        if(!valid(p,n))return release(p,path)
        row.src=check(path)
      }catch(e){
        if(!valid(p,n))return
        if(['ACCOUNT_CHANGED','UNAUTHORIZED','CONSENT_REQUIRED'].includes(e.message))return problem(p,n,e)
        row.failed=true
      }
    }))
    if(valid(p,n))patch(p,{groups:groups(p)})
  }
}
async function load(p,date='',more=false,attempt=0){
  if(!open(p))return
  const n=ticket(p)
  if(!more)drop(p)
  patch(p,{view:'grid',date,filter:date?label(date):'',busy:false,loading:true,error:'',draft:'',photo:null,deleting:'',
    ...(more?{}:{groups:[],next:'',strip:[]})})
  try{
    const info=await identify(p)
    if(!valid(p,n))return
    if(p.albumAccount&&info.account!==p.albumAccount)fail('ACCOUNT_CHANGED')
    p.albumAccount=info.account
    p.setData({albumDates:info.consent?info.dates:[]})
    patch(p,{consent:info.consent,cleanup:!!info.cleanup,count:info.count||0,
      dates:info.consent?info.dates.map(d=>({date:d,label:d.replace(/-/g,' / ')})):[]})
    if(!info.consent||info.cleanup){
      drop(p)
      patch(p,{groups:[],loading:false,next:''})
      return
    }
    const params=date?{date}:{}
    if(more)params.cursor=p.data.album.next
    const list=await call(p,'list',params)
    if(!valid(p,n))return
    const seen=new Set(p.albumRows.map(r=>r.id))
    const rows=list.items.filter(r=>{
      if(seen.has(r.id))return false
      seen.add(r.id)
      return true
    }).map(({id,date,status})=>({id,date,status,src:'',failed:false}))
    p.albumRows.push(...rows)
    patch(p,{groups:groups(p),next:list.next||'',loading:false})
    await thumbs(p,n,rows)
    // Cap background polling. A manual refresh is always available.
    if(valid(p,n)&&attempt<5&&p.albumRows.some(r=>r.status==='pending')){
      p.albumTimer=setTimeout(()=>load(p,date,false,attempt+1),1500)
    }
  }catch(e){problem(p,n,e)}
}
function tell(p,view){
  ticket(p)
  patch(p,{view,error:'',busy:false})
}
function confirm(p,title,content,button,fn){
  const n=p.albumSeq
  wx.showModal({title,content,confirmText:button,success:r=>{
    if(r.confirm&&valid(p,n))fn()
  }})
}
function leave(p,destination){
  clean(p)
  const from=p.albumFrom
  p.setData({sheet:'',album:null})
  p.albumFrom=''
  if(destination==='home'){
    if(p.data.ready&&!p.data.reviewRequired)p.today()
  }else if(destination==='mine')p.settings()
  else if(from==='record'){
    p.setData({sheet:'record'})
    p.refreshJournal()
  }else if(destination==='journal')p.record()
  else if(from==='settings')p.settings()
}
async function resolvePick(p,n,file){
  const url=file&&file.tempFilePath
  if(!open(p)||n!==p.albumSeq)return release(p,url)
  // A system picker can finish before the next onShow. Never render the
  // selected file until its original album identity has been rechecked.
  if(p.albumHidden){
    p.albumPicked={file,n}
    return
  }
  try{
    if(!url)return
    if(file.size>8*1024*1024)fail('TOO_LARGE')
    const info=await identify(p)
    if(!valid(p,n)){
      if(open(p)&&p.albumHidden&&p.albumSeq===n)p.albumPicked={file,n}
      return
    }
    if(info.account!==p.albumAccount)fail('ACCOUNT_CHANGED')
    if(!info.consent)fail('CONSENT_REQUIRED')
    discard(p)
    p.albumFile=url
    patch(p,{draft:url,stamp:label(dateAt()),error:''})
  }catch(e){problem(p,n,e)}
  finally{
    if(p.albumFile!==url&&(!p.albumPicked||p.albumPicked.file!==file))release(p,url)
    if(valid(p,n)){
      p.albumSelecting=false
      patch(p,{busy:false})
    }
  }
}
function pick(p,sample){
  const a=p.data.album
  if(!open(p)||a.view!=='pick'||a.busy||!a.consent)return
  const n=ticket(p)
  p.albumSelecting=true
  patch(p,{busy:true,error:''})
  const failed=e=>{
    if(!open(p)||p.albumSeq!==n)return
    p.albumSelecting=false
    patch(p,{busy:false,error:/cancel/.test(e&&e.errMsg||'')?'':'没有选到照片，请检查相册权限或重试。'})
  }
  try{
    if(sample)return p.albumAPI.sample().then(url=>resolvePick(p,n,{tempFilePath:url}),failed)
    wx.chooseMedia({count:1,mediaType:['image'],sourceType:['album','camera'],sizeType:['compressed'],
      success:r=>resolvePick(p,n,r.tempFiles[0]),fail:failed})
  }catch(e){failed(e)}
}
async function remove(p,id){
  const n=ticket(p)
  drop(p)
  patch(p,{view:'grid',groups:[],strip:[],photo:null,busy:true,loading:false,error:'',deleting:id})
  try{
    await call(p,'remove',{id})
    if(valid(p,n)){
      patch(p,{deleting:''})
      return load(p,p.data.album.date)
    }
  }catch(e){
    if(e.message==='NOT_FOUND'&&valid(p,n)){
      patch(p,{deleting:''})
      return load(p,p.data.album.date)
    }
    problem(p,n,e)
  }
}
async function revoke(p){
  const n=ticket(p)
  drop(p)
  p.setData({albumDates:[]})
  patch(p,{view:'privacy',groups:[],consent:false,dates:[],busy:true,error:'',cleanup:true})
  try{
    await call(p,'revoke')
    if(valid(p,n)){
      reset(p,'')
      return load(p)
    }
  }catch(e){problem(p,n,e)}
}

const methods={
  photo(){return this.openAlbum()},
  openAlbum(date){
    if(this.unloaded||open(this)||this.noteEdit)return
    if(typeof date!=='string')date=date&&date.currentTarget&&date.currentTarget.dataset.date
    if(!/^\d{4}-\d\d-\d\d$/.test(date||''))date=''
    this.albumFrom=this.data.sheet
    reset(this,date)
    this.setData({sheet:'album'})
    return load(this,date)
  },
  disposeAlbum(){
    clean(this)
    if(this.albumPicked)release(this,this.albumPicked.file&&this.albumPicked.file.tempFilePath)
    this.albumPicked=null
  },
  hideAlbum(){
    if(!open(this))return
    if(this.albumSelecting){
      drop(this)
      this.setData({albumDates:[]})
      patch(this,{draft:'',groups:[],dates:[]})
    }else reset(this,'')
    this.albumHidden=true
  },
  resumeAlbum(){
    if(!open(this)||!this.albumHidden)return
    this.albumHidden=false
    if(this.albumSelecting){
      if(this.albumPicked){
        const {n,file}=this.albumPicked
        this.albumPicked=null
        return resolvePick(this,n,file)
      }
      return
    }
    return load(this)
  },
  albumBack(){
    if(!open(this))return
    const a=this.data.album
    if(a.view==='grid')return leave(this)
    if(a.view==='pick'&&a.draft&&!a.busy){
      confirm(this,'放弃这张照片？','尚未保存的选择会丢失。','放弃',()=>load(this,a.date))
      return
    }
    if(a.busy)return
    return load(this,a.date)
  },
  albumHome(){leave(this,'home')},
  albumMine(){leave(this,'mine')},
  albumJournal(){leave(this,'journal')},
  albumManage(){tell(this,'privacy')},
  albumAdd(){
    const a=this.data.album
    if(!a||a.loading||a.busy||a.cleanup||!this.albumAccount)return
    tell(this,a.consent?'pick':'privacy')
  },
  albumRefresh(){return load(this,this.data.album.date)},
  albumMore(){
    const a=this.data.album
    if(a.next&&!a.loading)return load(this,a.date,true)
  },
  albumDay(e){return load(this,e.currentTarget.dataset.date||'')},
  albumDatesOpen(){tell(this,'dates')},
  async albumConsent(){
    if(this.data.album.busy||!this.albumAccount)return
    const n=ticket(this)
    patch(this,{busy:true,error:''})
    try{
      await call(this,'consent')
      if(valid(this,n))patch(this,{view:'pick',consent:true,busy:false})
    }catch(e){problem(this,n,e)}
  },
  albumPick(){return pick(this,false)},
  albumSample(){return pick(this,true)},
  async albumUpload(){
    const a=this.data.album
    if(!a||a.view!=='pick'||!a.consent||a.busy||!this.albumFile)return
    const n=ticket(this)
    patch(this,{busy:true,error:''})
    try{
      if(!this.albumUploadId){
        const task=await call(this,'prepare')
        if(!valid(this,n))return
        if(!task.id)fail('UNAVAILABLE')
        this.albumUploadId=task.id
      }
      check(await this.albumAPI.upload(this.albumAccount,this.albumUploadId,this.albumFile))
      if(!valid(this,n))return
      return load(this)
    }catch(e){
      if(valid(this,n)&&['EXPIRED','NOT_FOUND','INVALID_IMAGE'].includes(e.message))this.albumUploadId=''
      problem(this,n,e)
    }
  },
  async albumView(e){
    const id=e.currentTarget.dataset.id
    const selected=this.albumRows.find(r=>r.id===id&&r.status==='approved')
    if(!selected)return
    const n=ticket(this)
    release(this,this.albumFull)
    this.albumFull=''
    const strip=this.albumRows.filter(r=>r.status==='approved'&&r.date===selected.date)
    const index=strip.indexOf(selected)
    patch(this,{view:'detail',groups:[],busy:false,loading:true,error:'',photo:{...dateInfo(this,selected.date),id,src:''},
      strip:strip.slice(Math.max(0,index-2),index+3),photoIndex:index+1,photoCount:strip.length,
      previous:index?strip[index-1].id:'',nextPhoto:strip[index+1]?strip[index+1].id:''})
    try{
      const url=await this.albumAPI.image(this.albumAccount,id,false)
      if(!valid(this,n))return release(this,url)
      this.albumFull=check(url)
      patch(this,{loading:false,photo:{...this.data.album.photo,src:url}})
    }catch(e){problem(this,n,e)}
  },
  albumRemove(e){
    const id=e.currentTarget.dataset.id
    if(this.data.album.busy||!this.albumRows.some(r=>r.id===id))return
    confirm(this,'删除照片？','处理后的照片和缩略图会一起删除。手机原图与打卡记录不受影响。','删除',()=>remove(this,id))
  },
  albumRetryDelete(){
    const a=this.data.album
    if(a.deleting&&!a.busy)return remove(this,a.deleting)
  },
  albumRevoke(){
    if(this.data.album.busy)return
    confirm(this,'撤回相册同意？','将停止上传并清空本机模拟相册，含未完成的上传。','继续',()=>{
      confirm(this,'确认清空全部照片？','此操作无法撤销。不会清除打卡、留言或手机相册中的原图。','确认清空',()=>revoke(this))
    })
  },
  albumRetryCleanup(){
    const a=this.data.album
    if(a.cleanup&&!a.busy)return revoke(this)
  }
}
module.exports={methods}
