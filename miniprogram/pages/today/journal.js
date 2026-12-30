'use strict'

const {dateAt,dayOf,slots}=require('../../recipes/plan')
const {asIds,shiftDate,weekOf}=require('../../recipes/selection')
const toast=title=>wx.showToast({title,icon:'none',duration:2200})
const monthOf=date=>date.slice(0,7)
const label=date=>Number(date.slice(5,7))+'月'+Number(date.slice(8))+'日'
const isOpen=p=>!p.unloaded&&p.data.sheet==='record'
const stamp=entry=>entry?JSON.stringify([entry.createdAt,entry.updatedAt,entry.note]):''
const firstOf=date=>monthOf(date)+'-01'

function calendar(entries,choices,date,today,photos=[]){
  const first=firstOf(date)
  const start=shiftDate(today,-41)
  const oldest=Object.keys(entries).concat(photos).reduce((a,b)=>a<b?a:b,start)
  const last=shiftDate(firstOf(shiftDate(first,31)),-1)
  const cells=[],week=weekOf(first,today)
  for(let d=week[0].date;d<=last;d=shiftDate(d,1)){
    const blank=d<first,done=!!entries[d],photo=photos.includes(d)
    const meal=d>=start&&d<=today&&choices[d]&&Object.values(choices[d]).some(x=>asIds(x).length)
    cells.push({date:d,blank,disabled:blank||d>today||d<oldest,num:Number(d.slice(8)),
      current:d===today,selected:d===date,done,meal:!!meal,photo,
      aria:label(d)+(done?'，已打卡':'')+(meal?'，已选餐':'')+(photo?'，有照片':'')})
  }
  const previous=shiftDate(first,-1),next=shiftDate(last,1)
  return {cells,week:week.map(d=>d.label),month:first.slice(0,4)+'年'+Number(first.slice(5,7))+'月',
    previous:previous<oldest?'':previous,next:next>today?'':next,oldest}
}

// Recheck the current release and exclusions. History never stores a second
// copy of titles, images or recipes that could outlive their approval.
function selectedRows(p,date,today){
  const picked=p.profile.choices[date]
  if(!picked||date<shiftDate(today,-41)||date>today)return []
  const viewable=p.data.ready&&!p.data.reviewRequired&&p.menu&&p.canRead()
  const rows=[]
  for(const [slot,name,icon] of slots){
    const ids=asIds(picked[slot])
    if(!ids.length)continue
    const visible=[]
    if(viewable)for(const id of ids){
      const m=p.menu.find(id)
      if(!m||!p.menu.eligible(m,p.profile))continue
      const rev=p.profile.versions&&p.profile.versions[id]
      if(p.data.remote&&m.revision!==(rev||1))continue
      visible.push(m.title)
    }
    const hidden=ids.length-visible.length
    rows.push({slot,label:name.split(' ')[0],icon:'/assets/icons/'+icon+'.png',
      titles:visible.join('、'),hint:hidden?hidden+' 道暂不显示':''})
  }
  return rows
}

function noteList(entries,limit){
  const dates=Object.keys(entries).filter(d=>entries[d].note).sort().reverse()
  const list=dates.slice(0,limit).map((date,i)=>({
    date,label:label(date),note:entries[date].note,
    month:!i||monthOf(date)!==monthOf(dates[i-1])?date.slice(0,4)+'年'+Number(date.slice(5,7))+'月':''
  }))
  return {list,more:list.length<dates.length}
}

function render(p,date,notes=false){
  const today=dateAt(),entry=p.entries[date]
  const day=p.profile.start&&p.profile.start<=date?dayOf(p.profile.start,date):0
  const text=(date===today?'今天 · ':'')+label(date)+(day&&day<=42?' · 月子第 '+day+' 天':'')
  const journal={date,text,today:date===today,done:!!entry,note:entry?entry.note:'',
    hasHistory:date>=shiftDate(today,-41),notes,photo:(p.data.albumDates||[]).includes(date),calendar:calendar(p.entries,p.profile.choices,date,today,p.data.albumDates)}
  const history=notes?noteList(p.entries,p.noteLimit):{list:[],more:false}
  p.setData({journal,history,dayDone:!!p.entries[today],recordRows:selectedRows(p,date,today),
    noteConflict:!!p.noteEdit&&p.noteEdit.stamp!==stamp(entry)})
}

function resetEditor(p){
  p.noteEdit=null
  p.setData({writing:false,noteDraft:'',noteCount:0,noteConflict:false})
}

function chooseDay(p,d){
  resetEditor(p)
  render(p,d)
}

function leave(p,fn){
  const edit=p.noteEdit
  function proceed(){
    if(!isOpen(p)||p.noteEdit!==edit)return
    resetEditor(p)
    fn()
  }
  if(!edit||edit.start===p.data.noteDraft)return proceed()
  wx.showModal({title:'放弃未保存的文字？',content:'离开后，刚写的内容不会保留。',confirmText:'放弃',
    success:r=>{if(r.confirm)proceed()}})
}

function open(p,date){
  p.fromMine=p.data.sheet==='settings'
  if(p.fromMine&&wx.setNavigationBarTitle)wx.setNavigationBarTitle({title:'初月 · 今天吃什么'})
  p.noteLimit=12
  p.setData({sheet:'record'})
  chooseDay(p,date)
  if(p.albumAPI)p.loadPhotoDates()
}

function change(p,date,note){
  const current=p.entries[date],now=Date.now()
  if(!current&&date!==dateAt(now)){toast('日期已变，请重新确认');return}
  if(!current&&Object.keys(p.entries).length>=366){toast('已记满 366 天，请先删除旧记录');return}
  if(note===null)delete p.entries[date]
  else p.entries[date]={note,createdAt:current?current.createdAt:now,updatedAt:Math.max(now,current?current.updatedAt:0)}
  if(isOpen(p))chooseDay(p,date)
  else open(p,date)
  // Persist the same household snapshot as the meal planner. No photo, city
  // or in-progress note goes through the persistence layer.
  p.persist()
}

function confirmDate(p,date,action){
  const {journal,sheet}=p.data,edit=p.noteEdit
  wx.showModal({title:'已经是新的一天',content:'按北京时间记在 '+label(date)+'，原来的记录不变。',confirmText:'记在今天',
    success:r=>{
      if(!r.confirm||p.unloaded||sheet!==p.data.sheet||p.noteEdit!==edit||
         (isOpen(p)&&journal.date!==p.data.journal.date))return
      if(date!==dateAt())return toast('日期已变，请重新确认')
      if(p.entries[date])return toast('今天已有记录，请先查看')
      action()
    }})
}

function remove(p,whole){
  if(!isOpen(p)||p.noteEdit)return
  const {date}=p.data.journal,entry=stamp(p.entries[date])
  if(!entry||(!whole&&!p.entries[date].note))return
  wx.showModal({title:whole?'取消这天的打卡？':'删除这条留言？',
    content:label(date)+(whole?'的打卡和留言会一起删除，选餐和照片不受影响。':'的打卡会保留，只删除留言。'),
    confirmText:whole?'取消打卡':'删除留言',cancelText:'保留',
    success:r=>{
      if(!r.confirm||!isOpen(p)||p.noteEdit||p.data.journal.date!==date)return
      if(stamp(p.entries[date])!==entry)return toast('记录已变化，请重新查看')
      change(p,date,whole?null:'')
    }})
}

const methods={
  async loadPhotoDates(){
    const pass=this.datePass=(this.datePass||0)+1
    this.setData({albumDates:[]})
    this.refreshJournal()
    try{
      const row=await this.albumAPI.call({op:'status'})
      if(!isOpen(this)||this.hidden||pass!==this.datePass||!row.consent||!Array.isArray(row.dates))return
      this.setData({albumDates:row.dates})
      this.refreshJournal()
    }catch(_){/* The journal works independently from private photo storage. */}
  },
  record(){
    if(isOpen(this))return
    const today=dateAt(),date=this.data.date
    open(this,date&&date<=today&&date>=shiftDate(today,-41)?date:today)
  },
  refreshJournal(reset=false){
    if(!isOpen(this))return
    if(reset===true)return chooseDay(this,dateAt())
    const {date,notes}=this.data.journal
    render(this,date,notes)
  },
  checkin(){
    if(this.noteEdit)return
    const today=dateAt()
    const ref=isOpen(this)?this.data.journal.date:this.data.today
    if(isOpen(this)&&!this.data.journal.today)return
    if(this.entries[today]){
      if(isOpen(this))chooseDay(this,today)
      else open(this,today)
      return
    }
    const mark=()=>change(this,today,'')
    if(ref&&ref!==today)return confirmDate(this,today,mark)
    mark()
  },
  journalBack(){leave(this,()=>{this.setData({journal:null,history:null,recordRows:[]});this.close()})},
  journalHome(){leave(this,()=>{
    this.fromMine=false
    this.setData({sheet:'',journal:null,history:null,recordRows:[]})
    if(this.data.ready&&!this.data.reviewRequired)this.today()
  })},
  journalMine(){leave(this,()=>{
    this.fromMine=false
    this.setData({journal:null,history:null,recordRows:[]})
    this.settings()
  })},
  journalDay(e){
    if(!isOpen(this))return
    const d=e.currentTarget.dataset.date
    if(typeof d!=='string'||d<this.data.journal.calendar.oldest||d>dateAt()||
      !/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(Date.parse(d))||shiftDate(d,0)!==d)return
    leave(this,()=>render(this,d))
  },
  journalToday(){leave(this,()=>render(this,dateAt()))},
  journalNotes(){
    leave(this,()=>{
      this.noteLimit=12
      const {date,notes}=this.data.journal
      render(this,date,!notes)
    })
  },
  moreNotes(){
    if(!isOpen(this)||!this.data.journal.notes)return
    this.noteLimit+=12
    this.refreshJournal()
  },
  writeNote(){
    if(!isOpen(this)||this.noteEdit)return
    const {date}=this.data.journal,entry=this.entries[date]
    if(!entry&&date!==dateAt())return this.refreshJournal()
    const start=entry?entry.note:''
    this.noteEdit={date,stamp:stamp(entry),start}
    this.setData({writing:true,noteDraft:start,noteCount:Array.from(start).length})
  },
  noteInput(e){
    if(!this.noteEdit||!isOpen(this))return
    const chars=Array.from(e.detail.value).filter(c=>!/[\u0000\ud800-\udfff]/u.test(c))
    const noteDraft=chars.slice(0,200).join('')
    this.setData({noteDraft,noteCount:Math.min(200,chars.length)})
    if(noteDraft!==e.detail.value)return noteDraft
  },
  saveNote(){
    const edit=this.noteEdit,note=(this.data.noteDraft||'').trim()
    if(!edit||!isOpen(this)||this.data.journal.date!==edit.date)return
    if(!note)return toast('请先写一句话')
    const {date}=edit,today=dateAt()
    if(stamp(this.entries[date])!==edit.stamp){
      this.refreshJournal()
      return toast('记录已变化，请先核对')
    }
    if(!edit.stamp&&date!==today)return confirmDate(this,today,()=>change(this,today,note))
    change(this,date,note)
  },
  cancelNote(){leave(this,()=>this.refreshJournal())},
  removeNote(){remove(this,false)},
  removeCheckin(){remove(this,true)}
}
module.exports={methods}
