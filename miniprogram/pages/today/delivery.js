'use strict'
const config=require('../../catalog/config')
const {connect}=require('../../catalog/runtime')
const {asIds}=require('../../recipes/selection')
const remote=config.mode!=='bundled'
const toast=title=>wx.showToast({title,icon:'none',duration:2500})
const clock=()=>config.mode==='local'&&config.clock?config.clock():Date.now()
const methods={
  async syncDirectory(){
    if(this.unloaded)return false
    const ticket=++this.directorySeq
    this.setData({checking:true,catalogError:false})
    try{
      if(!this.directory){
        this.directory=connect(wx,config,h=>this.dropDirectory(h),()=>this.redrawArt())
      }
      const {client,images,menuFor}=this.directory
      const snapshot=await client.sync()
      if(this.unloaded||ticket!==this.directorySeq)return false
      if(!client.current())throw Error('EXPIRED')
      const {items,head,until}=snapshot
      const wasOffline=this.data.offline
      const changed=items!==this.visibleItems
      if(changed){
        const engine=menuFor(items)
        const versions=this.profile.versions||{}
        let removed=false
        for(const day of Object.values(this.profile.choices)){
          for(const slot of Object.keys(day)){
            const before=asIds(day[slot])
            const after=before.filter(id=>{
              const dish=engine.find(id)
              return dish&&dish.revision===(versions[id]||1)
            })
            if(before.length!==after.length)removed=true
            if(after.length)day[slot]=after
            else delete day[slot]
          }
        }
        this.profile=engine.restore(this.profile,{review:true})
        this.menu=engine
        this.visibleItems=items
        this.preserved={}
        this.broken.clear()
        if(removed)toast('有菜谱已更新或撤回，请重新确认')
      }
      if(changed||wasOffline)images.setCatalog(items)
      this.setData({ready:true,offline:false,catalogError:false,checking:false,
        versionLabel:head.releaseId+' · '+head.total+' 道',catalogNote:'已核对最新版本'})
      if(changed){
        this.refresh()
        if(this.data.sheet==='record')this.refreshJournal()
      }
      else if(wasOffline)this.redrawArt()
      clearTimeout(this.leaseTimer)
      this.leaseTimer=setTimeout(()=>{
        if(!this.unloaded&&!client.current()&&!this.hidden)this.syncDirectory()
      },Math.max(1,until-clock()+1))
      return true
    }catch(e){
      if(this.unloaded||ticket!==this.directorySeq)return false
      const offline=e.message==='OFFLINE'&&this.directory&&this.directory.client.current()
      if(!offline)this.dropDirectory(e.message==='PAUSED'?{state:'paused'}:null)
      const catalogNote=offline?'连接中断，暂时只能查看':e.message==='PAUSED'?'菜谱已暂停供应':e.message==='STORAGE'?'请检查本机存储空间':'暂时无法核对菜谱版本'
      this.setData({checking:false,catalogError:!offline,offline:!!offline,catalogNote})
      if(offline)toast(catalogNote)
      return false
    }
  },
  dropDirectory(head){
    if(this.unloaded)return
    clearTimeout(this.leaseTimer)
    if(this.directory&&head){
      const keep=head.state==='active'?(this.visibleItems||[]).filter(m=>!head.blocked.includes(m.id)):[]
      this.directory.images.setCatalog(keep)
    }
    this.visibleItems=null
    this.menu=null
    this.plan=this.previewPlan=this.working=this.original=this.substitutes=this.recipes=this.pool=null
    this.selected=[]
    this.seq++
    this.setData({ready:false,offline:false,sheet:['settings','record','album'].includes(this.data.sheet)?this.data.sheet:'',busy:false,
      versionLabel:'待核对',rows:[],detailMeals:[],detailMeal:null,detailTabs:[],detailArt:'',pairs:[],
      courseRows:[],options:[],replacements:[],recordRows:[],currentDish:'',tasks:[],needs:[],timingNotes:[],
      structureText:'',perPerson:'',catalogError:!this.data.checking,
      catalogNote:this.data.checking?'正在核对菜谱版本…':'菜谱已到期，请联网核对'})
    if(this.data.sheet==='record')this.refreshJournal()
  },
  canRead(){
    return !remote||!!(this.directory&&this.directory.client.current()&&this.data.ready&&this.visibleItems)
  },
  // Only the same user action on the same validated menu may finish after an async check.
  verifyChoice(run){
    if(!remote)return run()
    if(!this.canRead())return
    const {sheet,changing,date}=this.data
    const items=this.visibleItems,working=this.working,recipes=this.recipes,pool=this.pool
    const selection=JSON.stringify([this.working,this.selected,this.autoDraft,this.recipes])
    return this.syncDirectory().then(ok=>{
      if(!ok||this.hidden||!this.canRead())return
      if(this.visibleItems!==items){toast('菜谱已更新，请重新选择');return}
      if(this.data.sheet!==sheet||this.data.date!==date||this.data.changing!==changing||
         this.working!==working||this.recipes!==recipes||this.pool!==pool||
         selection!==JSON.stringify([this.working,this.selected,this.autoDraft,this.recipes]))return
      return run()
    })
  },
  redrawArt(){
    if(this.unloaded||!this.canRead()||!this.data.rows.length)return
    const sheet=this.data.sheet
    this.render(this.data.rows)
    if(sheet==='detail')this.focusRecipe(this.data.detailIndex)
    if(sheet==='swap'||(sheet==='detail'&&this.data.back==='swap'))this.paintChoices()
    if(this.working&&this.data.courseRows){
      this.setData({courseRows:this.data.courseRows.map(c=>({...c,art:this.art(c.meal)}))})
    }
    if(this.substitutes&&this.data.replacements){
      this.setData({replacements:this.data.replacements.map((r,i)=>({...r,art:this.art(this.substitutes[i])}))})
    }
  },
  async directoryStatus(){
    if(!remote||this.data.checking)return
    if(await this.syncDirectory()){
      this.directory.images.setCatalog(this.visibleItems)
      this.redrawArt()
      toast('已核对最新版本')
    }
  }
}
module.exports={remote,methods}
