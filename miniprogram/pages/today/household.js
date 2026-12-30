'use strict'
const {createSync}=require('../../household/sync')
const config=require('../../catalog/config')
const menu=require('./menu')
const {dateAt}=require('../../recipes/plan')
const {shiftDate,asIds}=require('../../recipes/selection')

const CACHE='firstMoon.meals.v1'
const available=config.mode==='database'&&config.household===true
const simulated=available&&config.simulated===true
const message=title=>wx.showToast({title,icon:'none',duration:2300})
const labels={off:'未开启',idle:'等待核对',pending:'待同步',syncing:'同步中',synced:'已同步',
  conflict:'需要选择',error:'需要重试',account:'账号已切换',deleted:'远端已清空'}
const hints={
  off:'开启后，同一账号可以在另一台设备恢复档案。',
  idle:'正在准备核对档案。',pending:'本机已保存，联网后会再次尝试。',
  syncing:'正在核对最新档案，请稍候。',synced:'档案已同步。离线时可以继续记录，联网后会再次核对。',
  conflict:'两份档案不同。请核对后选择保留哪一份，另一份会被整体替换。',
  error:'暂时无法同步。本机内容仍保留，请检查网络后重试。',
  account:'为保护原账号，已阻止同步。请先回到原账号，或关闭本机保存并清除旧档案。',
  deleted:'远端已清空，同步已关闭。本机记录仍保留。'
}
const errors={INVALID_REQUEST:'档案格式需要核对，请检查日期和食材设置。',STORAGE:'本机存储失败，请检查设备空间。',
  CONFLICT:'远端档案已变更。删除前，请先核对并重新确认。',APPLY:'暂时无法恢复，请退出编辑页并检查存储空间后重试。',
  UNAUTHORIZED:'暂时无法验证账号，请确认微信登录和测试环境权限。'}

// Old local caches contained only meal preferences. Never copy unrelated keys,
// photos or weather into the new archive, even when restoring a sync response.
function entriesOf(raw){
  if(raw===undefined)return {}
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length>366)throw Error('INVALID_ENTRIES')
  const result={}
  for(const [date,row] of Object.entries(raw)){
    if(!/^\d{4}-\d\d-\d\d$/.test(date)||shiftDate(date,0)!==date||!row||
       typeof row.note!=='string'||Array.from(row.note).length>200||!Number.isSafeInteger(row.createdAt)||
       row.createdAt<0||dateAt(row.createdAt)!==date||/[\u0000\ud800-\udfff]/u.test(row.note)||
       !Number.isSafeInteger(row.updatedAt)||row.updatedAt<row.createdAt)throw Error('INVALID_ENTRY')
    result[date]={note:row.note,createdAt:row.createdAt,updatedAt:row.updatedAt}
  }
  return result
}
function trimHistory(profile){
  const today=dateAt(),first=shiftDate(today,-41),last=shiftDate(today,7)
  for(const date of Object.keys(profile.choices))if(date<first||date>last)delete profile.choices[date]
}
function copy(obj){return JSON.parse(JSON.stringify(obj))}
function archive(page){
  trimHistory(page.profile)
  return copy({profile:page.profile,entries:page.entries})
}
function store(page,meta){
  const {profile,entries}=archive(page)
  wx.setStorageSync(CACHE,{...profile,entries,...(meta?{household:meta}:{})})
}
async function transport(data){
  if(!available)throw Error('UNAVAILABLE')
  let timer
  try{
    const task=wx.cloud.callFunction({name:'moonHousehold',config:{env:config.env},data})
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('UNAVAILABLE')),12000)})
    const result=await Promise.race([task,timeout])
    return result.result
  }finally{clearTimeout(timer)}
}
function describe(label,{profile:p,entries}){
  const days=Object.keys(entries).sort().reverse()
  const last=days.find(d=>entries[d].note)
  return {label,summary:p.people+' 人 · '+(p.burners===1?'单灶':'双灶')+' · 库存 '+p.inventory.length+' 项',
    exclude:p.exclude.length?p.exclude.join('、'):'无',
    counts:'选餐 '+Object.keys(p.choices).length+' 天 · 打卡 '+days.length+' 天',
    note:last?last.slice(5)+' '+Array.from(entries[last].note).slice(0,24).join(''):''}
}
function attach(page,meta){
  page.householdMeta=meta
  page.householdEpoch=(page.householdEpoch||0)+1
  const active=page.householdEpoch
  const isActive=()=>!page.unloaded&&page.householdEpoch===active
  const notify=(s,other)=>{
    if(!isActive())return
    const state=s.status
    const comparison=other?[describe('本机',page),describe('远端',other)]:[]
    const mineGroups=(page.data.mineGroups||[]).map(g=>({...g,rows:g.rows.map(row=>
      row.key==='household'?{...row,value:labels[state]}:row)}))
    page.setData({familyStatus:state,familyLabel:labels[state],familyHint:errors[s.error]||hints[state],comparison,mineGroups,
      familyRevision:s.revision,familyEnabled:s.enabled,hasFamily:s.bound&&state!=='deleted'})
  }
  const sync=createSync({
    load:()=>meta,transport,
    save(value){
      if(!isActive()||!page.data.saved)throw Error('STORAGE')
      store(page,value)
      page.householdMeta=value
    },
    apply(value){
      if(!isActive()||!page.data.saved||page.data.reviewRequired)throw Error('STORAGE')
      const entries=entriesOf(value.entries)
      const restored=menu.restore(value.profile,{defer:true})
      trimHistory(restored)
      const revision=restored.versions
      let removed=false
      if(page.canRead()){
        for(const day of Object.values(restored.choices)){
          for(const [slot,ids] of Object.entries(day)){
            const valid=asIds(ids).filter(id=>{
              const meal=page.menu.find(id)
              return meal&&meal.revision===(revision[id]||1)
            })
            if(valid.length!==ids.length)removed=true
            if(valid.length)day[slot]=valid
            else delete day[slot]
          }
        }
      }
      // Do not discard an unsaved editor or change the menu under an open recipe.
      const {sheet,panel}=page.data
      if(sheet&&!(sheet==='settings'&&(!panel||panel==='household')))throw Error('BUSY')
      wx.setStorageSync(CACHE,{...restored,entries,household:page.householdMeta})
      page.profile=restored
      page.entries=entries
      page.preserved={}
      page.setData({dayDone:!!entries[dateAt()]})
      page.applyingHousehold=true
      try{
        page.refresh()
        if(sheet==='settings')page.showMine(panel)
      }finally{page.applyingHousehold=false}
      if(removed)message('有菜谱已撤回或更新，请重新选择')
    },
    notify
  })
  page.household=sync
  notify(sync.status())
}
function confirm(page,title,content,confirmText,action){
  const epoch=page.householdEpoch
  wx.showModal({title,content,confirmText,success:r=>{
    if(r.confirm&&!page.unloaded&&page.householdEpoch===epoch&&page.data.panel==='household'&&
       page.data.sheet==='settings')action()
  }})
}
const methods={
  openHousehold(stored){
    try{this.entries=entriesOf(stored&&stored.entries!==undefined?stored.entries:undefined)}
    catch(_){this.entries={};this.setData({reviewRequired:true,archiveError:true})}
    this.setData({familyAvailable:available,familySimulated:simulated,dayDone:!!this.entries[dateAt()]})
    if(!available){this.householdMeta=stored&&stored.household;return}
    attach(this,stored&&stored.household)
    if(this.data.saved&&!this.data.reviewRequired){
      this.household.change(archive(this))
      this.queueHousehold(true)
    }
    this.onConnected=r=>{if(r.isConnected)this.queueHousehold(true)}
    if(wx.onNetworkStatusChange)wx.onNetworkStatusChange(this.onConnected)
  },
  closeHousehold(){
    clearTimeout(this.familyTimer)
    if(this.onConnected&&wx.offNetworkStatusChange)wx.offNetworkStatusChange(this.onConnected)
  },
  saveArchive(){
    if(!this.data.saved||this.data.reviewRequired||this.applyingHousehold)return
    try{
      store(this,this.householdMeta)
      if(this.household){
        this.household.change(archive(this))
        this.queueHousehold()
      }
    }catch(_){message('保存失败，请检查空间并核对忌口')}
  },
  queueHousehold(force=false){
    const sync=this.household
    if(!sync||this.unloaded||this.data.reviewRequired||!this.data.saved)return
    const {status,enabled}=sync.status()
    if(!enabled||['conflict','account','deleted','syncing'].includes(status)||(!force&&status!=='pending'))return
    clearTimeout(this.familyTimer)
    this.familyTimer=setTimeout(()=>this.syncFamily(),force?10:650)
  },
  async syncFamily(){
    const sync=this.household
    if(!sync||!this.data.saved||this.data.reviewRequired||this.unloaded)return
    sync.change(archive(this))
    await sync.sync()
    if(sync===this.household&&sync.status().status==='pending')this.queueHousehold()
  },
  enableFamily(){
    if(!this.household||this.data.reviewRequired)return
    const where=simulated?'本机演练数据库':'微信测试环境'
    confirm(this,'开启家庭档案同步？','将开启本机保存，并在'+where+'按当前账号保存开始日期、偏好、家庭与库存、已选餐单、换菜反馈、打卡和留言。不含照片、天气和位置。请仅使用虚构数据。','同意并开启',async()=>{
      if(!this.data.saved){
        try{store(this,null)}catch(_){message('无法开启本机保存');return}
        this.setData({saved:true,remember:true})
      }
      this.household.change(archive(this))
      await this.household.enable()
      this.queueHousehold()
    })
  },
  disableFamily(){
    confirm(this,'暂停家庭同步？','停止自动上传和拉取。本机与远端各自保留原有记录。','暂停同步',()=>{
      clearTimeout(this.familyTimer)
      this.household.disable()
    })
  },
  resolveFamily(e){
    const keep=e.currentTarget.dataset.keep
    if(!['remote','local'].includes(keep))return
    const local=keep==='local'
    confirm(this,local?'用本机档案替换远端？':'用远端档案替换本机？',
      '将替换整份档案，包括忌口、库存、已选餐单和打卡留言。请确认没有要保留的修改。',local?'保留本机':'使用远端',
      async()=>{await this.household.resolve(keep);this.queueHousehold()})
  },
  eraseFamily(){
    const sync=this.household
    confirm(this,'清空远端家庭档案？','会删除这个账号的家庭档案、选餐、反馈、打卡和全部留言。本机不会清除。','继续',
      ()=>confirm(this,'确认永久删除？','删除后停止同步。其他设备以前保存的本地副本仍需分别清除。','永久删除',()=>sync.erase()))
  },
  // Exercise deletion of both private services only in the loopback simulator.
  // Newer family revisions require another confirmation. Local copies remain.
  async eraseSimulation(){
    if(!simulated||this.data.purging||this.data.familyStatus==='syncing'||this.data.sheet!=='settings'||this.data.panel!=='privacy')return
    const ask=(title,content,confirmText)=>new Promise(resolve=>wx.showModal({
      title,content,confirmText,success:r=>resolve(r.confirm),fail:()=>resolve(false)
    }))
    const same=()=>!this.unloaded&&this.data.sheet==='settings'&&this.data.panel==='privacy'
    if(!await ask('清除模拟端全部个人记录？','将核对当前账号的家庭档案和相册。继续后还需确认一次。','继续')||!same())return
    let progress='正在核对两端记录…',done=false
    this.setData({purging:true,purgeStatus:progress})
    try{
      const head=await transport({op:'read'})
      const album=await this.albumAPI.call({op:'status'})
      if(!head.account||!album.account||!Number.isSafeInteger(head.revision))throw Error()
      if(this.householdMeta&&this.householdMeta.account!==head.account){
        progress='当前账号已变化，未执行清除。请先核对本机档案。'
        return
      }
      if(!same()||!await ask('确认永久清除？','将停止同步，删除模拟端的家庭档案、打卡、留言、照片（含 '+album.count+
        ' 张可见照片）、缩略图与未完成上传。保留各设备本机档案和公共菜谱。','永久清除')||!same()){
        progress='已取消清除'
        return
      }
      clearTimeout(this.familyTimer)
      if(this.household.disable().error)throw Error()
      this.setData({purgeStatus:'正在清空家庭档案…'})
      const wiped=await transport({op:'erase',revision:head.revision,account:head.account})
      if(wiped.error==='CONFLICT'){progress='档案已更新，未清空。请重新核对后再试。';return}
      if(wiped.account!==head.account||wiped.value!==null||wiped.revision!==head.revision+1)throw Error()
      done=true
      this.setData({purgeStatus:'档案已清空，正在清理相册…',albumDates:[]})
      const result=await this.albumAPI.call({op:'revoke',account:album.account})
      if(!result.ok)throw Error()
      progress='已清空模拟端个人记录。本机档案需在各自设备上单独清除。'
    }catch(_){
      progress=done?'档案已清空，相册清理未确认，请重试。':'清除未确认，请检查网络和账号后重试。'
    }finally{
      if(!this.unloaded)this.setData({purging:false,purgeStatus:progress})
    }
  },
  clearArchive(){
    if(this.data.familyStatus==='syncing'){message('正在同步，请稍后重试');return false}
    try{wx.removeStorageSync(CACHE)}catch(_){message('本机记录清除失败，请重试');return false}
    clearTimeout(this.familyTimer)
    if(available)attach(this,null)
    else this.householdMeta=null
    this.entries={}
    this.setData({dayDone:false})
    return true
  },
  discardBrokenArchive(){
    if(!this.data.archiveError)return
    wx.showModal({title:'清除损坏的本机档案？',content:'操作不可撤销。本机档案、打卡和留言将清除，远端副本保持不变。请先确认是否需要备份。',
      confirmText:'清除本机',success:r=>{
        if(!r.confirm||!this.data.archiveError||!this.clearArchive())return
        this.profile=menu.restore()
        this.setData({saved:false,archiveError:false,reviewRequired:true,sheet:''})
        this.reviewExclusions()
      }})
  }
}
module.exports={methods,CACHE,trimHistory,entriesOf}
