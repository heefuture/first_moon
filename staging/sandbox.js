'use strict'
const {initial,next}=require('./releases')
const {createHandler}=require('../cloudfunctions/moonCatalog/index')

// Shared by the offline preview and Node exercises. No client requests can
// perform a release operation on the test function.
function sandbox(catalog,{clock=Date.now,notify=()=>{}}={}){
  const first=initial(catalog)
  let snapshot=first,offline=false,delay=0,heads=0,parts=0,images=0,disrupt=false
  const now=()=>clock()+delay
  const serve=createHandler(()=>snapshot,{source:'local',env:''},() => '',now)
  const stats=()=>({releaseId:snapshot.releaseId,generation:snapshot.generation,blocked:snapshot.blocked.slice(),
    state:snapshot.state,offline,heads,parts,images,now:now()})
  const transport=async request=>{
    if(offline)throw Error('OFFLINE')
    if(request.op==='head')heads++
    else parts++
    notify(stats())
    if(disrupt&&request.op==='part'&&request.part===1){
      disrupt=false
      throw Error('DISCONNECTED')
    }
    return serve(request)
  }
  async function download(fileID){
    if(offline)throw Error('OFFLINE')
    const item=snapshot.items.find(m=>!snapshot.blocked.includes(m.id)&&
      fileID==='cloud://local/moon-test/'+m.art+'/v'+m.imageVersion+'.png')
    if(snapshot.state!=='active'||!item)throw Error('UNAVAILABLE')
    images++
    notify(stats())
    return '/plates/'+item.art+'.png'
  }
  function act(action,id){
    const row=snapshot.items.find(m=>m.id===id)
    if(action==='offline')offline=!offline
    else if(action==='expire')delay+=301000
    else if(action==='rollback')snapshot=next(snapshot,action,{snapshot:first})
    else if(action==='remove')snapshot=next(snapshot,action,{id})
    else if(action==='update'||action==='interrupted'){
      if(!row)throw Error('NO_DISH')
      const revision=snapshot.generation+1
      const items=snapshot.items.map(m=>m===row?{...m,title:m.title.split(' · ')[0]+' · 新版'+revision,
        steps:m.steps.concat('装盘前核对本次用量。').slice(0,12),revision,imageVersion:revision}:m)
      snapshot=next(snapshot,'update',{items})
      disrupt=action==='interrupted'
    }else if(action==='pause'||action==='resume')snapshot=next(snapshot,action)
    else if(action!=='check')throw Error('BAD_ACTION')
    notify(stats())
    return stats()
  }
  return {transport,download,act,stats,now}
}
module.exports={sandbox}
