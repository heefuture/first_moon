'use strict'

// Cache only public artwork. Never store a temporary URL, a user-supplied
// path, or a copy of the user's meal selection in the storage index.
const maxFiles=160,maxBytes=4*1024*1024,maxImage=512*1024
const filename=/^[a-z0-9-]{1,64}\.v[1-9]\d{0,15}\.png$/
function nameOf(item){
  if(!item||typeof item.art!=='string'||!/^[a-z0-9-]{1,64}$/.test(item.art)||
    !Number.isSafeInteger(item.imageVersion)||item.imageVersion<1)return ''
  return item.art+'.v'+item.imageVersion+'.png'
}

// Files are addressed deterministically under our own directory. Reconcile
// on cold start as well, so a crash cannot leave an unbounded orphan cache.
function openDisk(wx,namespace,host,evict){
  if(!wx||!wx.env||!wx.env.USER_DATA_PATH||typeof wx.getFileSystemManager!=='function')return null
  const dir=wx.env.USER_DATA_PATH+'/moon-images-'+namespace+'_'+host+'/'
  const files=new Map()
  let fs,bytes=0
  const remove=name=>{
    const entry=files.get(name)
    if(!entry)return
    try{fs.unlinkSync(dir+name)}catch(_){ /* An OS eviction may already have removed it. */ }
    bytes-=entry.size
    files.delete(name)
  }
  const trim=(count,size)=>{
    while(files.size&&(files.size+count>maxFiles||bytes+size>maxBytes)){
      const name=files.keys().next().value
      remove(name)
      evict(name)
    }
  }
  try{
    fs=wx.getFileSystemManager()
    try{fs.mkdirSync(dir,true)}catch(_){ /* Directory may already exist. */ }
    for(const name of fs.readdirSync(dir)){
      if(!filename.test(name))continue
      const {size}=fs.statSync(dir+name,false)
      if(!Number.isSafeInteger(size)||size<=0||size>maxImage){
        fs.unlinkSync(dir+name)
        continue
      }
      files.set(name,{size})
      bytes+=size
    }
  }catch(_){return null}
  return {
    retain(valid){
      for(const name of files.keys())if(!valid.has(name))remove(name)
      trim(0,0)
    },
    get(name){
      const entry=files.get(name)
      if(!entry)return ''
      files.delete(name)
      files.set(name,entry)
      return dir+name
    },
    put(name,path){
      try{
        const {size}=fs.statSync(path,false)
        if(!Number.isSafeInteger(size)||size<=0||size>maxImage)return ''
        trim(1,size)
        fs.copyFileSync(path,dir+name)
        files.set(name,{size})
        bytes+=size
        return dir+name
      }catch(_){
        // A full or read-only filesystem needn't stop this session's preview.
        return path
      }
    },
    remove
  }
}

function createImages({wx,base,namespace,download,onChange}){
  const source=typeof base==='string'&&/^cloud:\/\/([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)?)\/moon-test$/.exec(base)
  const configured=!!source&&typeof namespace==='string'&&/^[a-zA-Z0-9-]{1,96}$/.test(namespace)
  const allowed=new Map(),loaded=new Map(),pending=new Map(),failed=new Set()
  const disk=configured&&openDisk(wx,namespace,source[1],name=>{
    // A long list can exceed the disk budget. Keep its temporary paths in
    // this session instead of repeatedly re-downloading evicted images.
    const entry=loaded.get(name)
    if(entry&&entry.temp)entry.path=entry.temp
    else loaded.delete(name)
  })
  const fetch=download|| (async fileID=>{
    const result=await wx.cloud.downloadFile({fileID})
    return result.tempFilePath
  })
  const queue=[]
  let active=0,disposed=false,timer=null
  function notify(){
    if(timer!==null||disposed||!onChange)return
    timer=setTimeout(()=>{timer=null;if(!disposed)onChange()},16)
  }
  function setCatalog(items){
    if(disposed)return
    allowed.clear()
    const valid=new Set()
    for(const item of Array.isArray(items)?items:[]){
      const name=nameOf(item)
      if(!configured||!name||typeof item.id!=='string'||!item.id)continue
      allowed.set(item.id,{name,revision:item.revision})
      valid.add(name)
    }
    for(const map of [loaded,pending]){
      for(const name of map.keys())if(!valid.has(name))map.delete(name)
    }
    failed.clear()
    if(disk)disk.retain(valid)
  }
  async function run(job){
    const {name,fileID}=job
    active++
    try{
      const path=await fetch(fileID)
      // A late result must not repopulate a withdrawn or reissued asset.
      if(pending.get(name)!==job)return
      if(typeof path!=='string'||!/^(?:wxfile:\/\/|https?:\/\/tmp\/|blob:|\/(?!\/))\S+/.test(path)){
        throw Error('INVALID_IMAGE_PATH')
      }
      const saved=disk?disk.put(name,path):path
      if(!saved)throw Error('INVALID_IMAGE_FILE')
      loaded.set(name,{path:saved,temp:path})
      notify()
    }catch(_){
      if(pending.get(name)===job)failed.add(name)
    }finally{
      if(pending.get(name)===job)pending.delete(name)
      active--
      pump()
    }
  }
  function pump(){
    while(!disposed&&active<4&&queue.length){
      const job=queue.shift()
      if(pending.get(job.name)===job)run(job)
    }
  }
  function resolve(item){
    const record=item&&allowed.get(item.id)
    if(!record||record.revision!==item.revision||record.name!==nameOf(item))return ''
    const {name}=record
    if(failed.has(name)||pending.has(name))return ''
    const cached=disk&&disk.get(name)
    if(cached||loaded.has(name)){
      if(!loaded.has(name))loaded.set(name,{path:cached})
      return loaded.get(name).path
    }
    const job={name,fileID:base+'/'+item.art+'/v'+item.imageVersion+'.png'}
    pending.set(name,job)
    queue.push(job)
    pump()
    return ''
  }
  function fail(path){
    for(const [name,value] of loaded){
      if(value.path!==path)continue
      loaded.delete(name)
      failed.add(name)
      if(disk)disk.remove(name)
      notify()
    }
  }
  function dispose(){
    disposed=true
    if(timer!==null)clearTimeout(timer)
    allowed.clear()
    pending.clear()
    loaded.clear()
    failed.clear()
    queue.length=0
  }
  return {setCatalog,resolve,fail,dispose}
}

module.exports={createImages}
