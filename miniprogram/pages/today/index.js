const {createDraft,chooseIngredient,ingredientRows,profileSummary,kitchenData,setKitchen,inventoryData,setStock}=require('./profile')
const {pictureKey,resolvePicture}=require('../../recipes/pictures')
const {copyText}=require('../../recipes/generate')
const {catalog}=require('../../engine/season')
const menu=require('./menu')
const {remote,methods}=require('./delivery')
const {foods,items,reasonRows}=menu
const {asIds,toggleId,choices,weekOf,shiftDate}=require('../../recipes/selection')
const sets=require('../../recipes/sets')
const {dateAt,dayOf,stage}=require('../../recipes/plan')
const weather=require('../../recipes/weather')
const publication=require('../../recipes/publication')
const trial=publication.trial&&!remote
const thumbnails=Object.create(null)
for(const meal of catalog){
  const key=pictureKey(meal)
  if(key)thumbnails[key]='/plates/'+key+'.png'
}
const {methods:family,CACHE,trimHistory}=require('./household')
const {methods:journal}=require('./journal')
const {methods:album}=require('./album')
const {createDevice}=require('../../album/device')
// Keep new ingredients visible even when they have not been grouped yet.
const foodGroups=[
  {title:'肉蛋鱼与奶豆',icon:'set-meat-tomato-egg',names:['鸡蛋','鸡肉','牛肉','猪肉','奶类','大豆','鱼类','虾类','鲜豌豆','红扁豆']},
  {title:'蔬菜菌菇',icon:'set-veg-broccoli',names:['番茄','小白菜','西葫芦','西兰花','菠菜','胡萝卜','南瓜','冬瓜','甜椒','鲜香菇','平菇','口蘑','杏鲍菇','丝瓜','黄瓜','蒜','生菜','娃娃菜','空心菜','包菜','白萝卜','莲藕','油麦菜','菜心']},
  {title:'水果',icon:'steam-apple',names:['苹果','梨','香蕉']}
]
function groupIngredients(draft){
  const groups=foodGroups.map(g=>({...g,rows:[]}))
  const other={title:'主食与其他',icon:'set-staple-rice',rows:[]}
  for(const row of ingredientRows(draft,foods)){
    const group=groups.find(g=>g.names.includes(row.name))||other
    group.rows.push(row)
  }
  return groups.concat(other).filter(g=>g.rows.length)
}
function message(title){wx.showToast({title,icon:'none',duration:2500})}
function timeSlot(now){
  const h=new Date(now+28800000).getUTCHours()
  return h<10?'breakfast':h<15?'lunch':'dinner'
}
Page({
  ...methods,...family,...journal,...album,
  data:{
    remote,checking:false,offline:false,versionLabel:remote?'待核对':'本机试用版',catalogNote:'正在核对菜谱版本…',
    today:'',day:0,stage:'',trial,ready:trial,catalogError:false,rows:[],sheet:'',quick:false,start:'',saved:false,
    weatherText:'选择城市',city:'',cities:weather.names,status:'',busy:false,reviewRequired:false,
    filters:[],options:[],detailMeals:[],remember:false,week:[],albumDates:[],album:null
  },
  onLoad(){
    this.entries={}
    this.albumAPI=wx.albumSimulator||createDevice(wx)
    this.setData({localAlbum:this.albumAPI.localOnly,fixtureWeather:!!wx.previewScope})
    let stored
    this.directorySeq=0
    this.menu=remote?null:menu
    this.broken=new Set()
    this.seq=0
    this.profile=menu.restore()
    this.preserved={}
    this.active=timeSlot(Date.now())
    try{
      stored=wx.getStorageSync(CACHE)
      if(stored && Array.isArray(stored.exclude) && Array.isArray(stored.prefer) && stored.choices){
        const missing=new Set()
        const onMissing=d=>{if(d>=dateAt()&&d<=shiftDate(dateAt(),7))missing.add(d.slice(5))}
        try{this.profile=menu.restore(stored,{onMissing,defer:remote})}
        catch(_){
          this.profile=menu.restore(stored,{review:true,onMissing,defer:remote})
          this.setData({reviewRequired:true})
        }
        if(missing.size)message(Array.from(missing).join('、')+' 有旧菜谱已下架，请重新选菜')
        this.setData({saved:true})
      }else if(stored)this.setData({reviewRequired:true})
    }catch(_){this.setData({reviewRequired:true})}
    this.openHousehold(stored)
    if(trial)this.refresh()
    else return this.loadCatalog()
  },
  async loadCatalog(){
    if(remote)return this.syncDirectory()
    this.setData({catalogError:false})
    try{
      await publication.load()
      this.setData({ready:true})
      this.refresh()
    }catch(_){this.setData({catalogError:true})}
  },
  onShow(){
    if(!this.profile)return
    if(this.hidden&&remote&&!this.data.checking)this.syncDirectory()
    if(this.hidden){
      this.resumeAlbum()
      this.queueHousehold(true)
      if(this.data.sheet==='record')this.loadPhotoDates()
    }
    this.hidden=false
    this.checkTime()
    if(!this.timer)this.timer=setInterval(()=>{
      this.checkTime()
      if(remote&&!this.data.checking)this.syncDirectory()
    },60000)
  },
  onHide(){this.hideAlbum();this.hidden=true;clearInterval(this.timer);this.timer=null},
  onUnload(){
    this.onHide()
    this.seq++
    this.directorySeq++
    this.unloaded=true
    this.disposeAlbum()
    this.closeHousehold()
    clearTimeout(this.leaseTimer)
    if(this.directory){this.directory.client.cancel();this.directory.images.dispose()}
  },
  checkTime(){
    if(remote&&!this.canRead())return true
    if(!this.data.ready||this.data.reviewRequired)return false
    const expired=this.live && !weather.validWeather(this.live)
    if(this.data.today!==dateAt() || expired){
      const rollover=this.data.today!==dateAt()
      this.seq++
      if(expired || rollover)this.live=null
      if(rollover){this.date=null; this.active=timeSlot(Date.now())}
      const editing=this.data.sheet==='settings'
      const journal=this.data.sheet==='record'
      this.setData({sheet:editing||journal||this.data.sheet==='album'?this.data.sheet:'',busy:false,status:''})
      this.refresh()
      if(journal)this.refreshJournal()
      if(editing&&rollover){
        const start=this.profile.start
        this.setData({mineDay:start&&start<=dateAt()?dayOf(start,dateAt()):0})
      }
      if(this.city)this.refreshCity()
      return true
    }
    return false
  },
  persist(){
    if(remote&&this.menu){
      const versions={}
      for(const day of Object.values(this.profile.choices)){
        for(const ids of Object.values(day))for(const id of asIds(ids)){
          const m=this.menu.find(id)
          if(m)versions[id]=m.revision
        }
      }
      this.profile.versions=versions
    }
    this.saveArchive()
  },
  refresh(){
    if(this.data.reviewRequired)return
    if(!this.canRead()){this.persist();return}
    const today=dateAt()
    const date=this.date||today,p=this.profile
    let day=0
    try{day=p.start>date?0:dayOf(p.start,date)}catch(_){p.start='';message('请重新选择月子开始日')}
    trimHistory(p)
    if(!weather.validWeather(this.live))this.live=null
    this.ctx=this.menu.context(p,date,day,date===today?this.live:null)
    const kept=this.preserved[date]
    const stamp=JSON.stringify(this.ctx)
    this.plan=this.menu.calculate(this.ctx,kept&&kept.stamp===stamp?kept.ids:{})
    const {rows}=this.plan
    let dropped=false
    for(const row of rows){
      const old=asIds(this.ctx.locks[row.slot])
      if(!old.length)continue
      if(row.locked)this.ctx.locks[row.slot]=row.meals.filter(m=>old.includes(m.id)).map(m=>m.id)
      else delete this.ctx.locks[row.slot]
      if(!row.locked||old.some(id=>!row.meals.some(m=>m.id===id)))dropped=true
    }
    if(dropped)message('已移除不符合条件的选择')
    if(!Object.keys(this.ctx.locks).length)delete p.choices[date]
    const city=this.live?this.live.city:this.city||''
    const next=shiftDate(today,1)
    const week=weekOf(date,today).map(d=>({...d,disabled:d.date<shiftDate(today,-3)||d.date>shiftDate(today,7)}))
    this.setData({today,date,day,stage:stage(day),start:p.start,month:Number(date.slice(5,7)),week,city,
      weatherText:this.live?city+'  '+Math.round(this.live.temp)+'℃'+(wx.previewScope?' · 示例':''):city||'选择城市',
      cityInfo:this.live?'当前城市 · '+city+(wx.previewScope?' · 本地示例天气':'　天气数据来自 Open-Meteo'):city?'天气暂不可用，已按其他条件推荐':'',
      dateLabel:date===today?'今天':date===next?'明天':Number(date.slice(5,7))+'月'+Number(date.slice(8))+'日',
      canChange:date>=today,dayDone:!!this.entries[today]})
    this.render(rows)
    this.persist()
  },
  render(rows){
    this.setData({rows:rows.map(r=>{
      const set=sets.isSet(r.slot)
      const hero=set?r.meals.find(m=>m.course==='meat')||r.meal:r.meal
      const titles=r.meals.map(m=>m.title).join('、')
      const rest=r.meals.filter(m=>m.id!==hero.id).map(m=>m.title)
      return {...r,expanded:this.active===r.slot,set,titles,art:this.art(hero),artId:hero?hero.id:'',
        heading:set&&hero?hero.title:titles,caption:!set&&r.meal?r.meal.summary:'',sides:set?rest:[],
        meta:set?(r.locked?'已选 '+r.confirmed.length:'推荐 '+r.meals.length)+' 道 · 约 '+r.minutes+' 分钟':r.meals.length>1?'已选 '+r.meals.length+' 道':r.meal?r.meal.minutes+' 分钟 · '+this.ctx.people+' 人份':''}
    })})
  },
  art(m){
    if(remote){
      if(!m||!this.menu||!this.directory)return ''
      return this.directory.images.resolve(this.menu.find(m.id))||'/assets/spot/bowl.png'
    }
    return resolvePicture(m,thumbnails,this.broken)
  },
  selectDate(e){
    const date=e.currentTarget.dataset.date
    if(date<shiftDate(dateAt(),-3)||date>shiftDate(dateAt(),7))return
    this.date=date
    this.active=date===dateAt()?timeSlot(Date.now()):'lunch'
    this.refresh()
  },
  jump(){this.selectDate({currentTarget:{dataset:{date:this.data.date===dateAt()?dateAt(Date.now(),1):dateAt()}}})},
  today(){this.selectDate({currentTarget:{dataset:{date:dateAt()}}})},
  settings(){
    this.showMine()
    if(wx.setNavigationBarTitle)wx.setNavigationBarTitle({title:'初月 · 我的'})
  },
  reviewExclusions(){this.showMine('exclude')},
  showMine(panel=''){
    const p=this.profile,today=dateAt()
    this.draft=createDraft(p,items)
    const labels=profileSummary(p,today)
    const groups=[
      {title:'月子设置',rows:[
        {key:'start',name:'月子开始日期',icon:'calendar',value:labels.startLabel},
        {key:'kitchen',name:'家庭与厨房',icon:'pan',value:p.people+' 人 · '+(p.burners===1?'单灶':'双灶')+(p.limit?' · '+p.limit+' 分钟':'')},
        {key:'inventory',name:'家里有什么',icon:'bowl',value:p.inventory.length?'已填 '+p.inventory.length+' 项':'填写库存'},
        {key:'quick',name:'单份做法 20 分钟内',icon:'bowl'}
      ]},
      {title:'饮食偏好',rows:[
        {key:'exclude',name:'饮食忌口',icon:'tomato',value:labels.excludeLabel},
        {key:'prefer',name:'想吃的食材',icon:'pan',value:labels.preferLabel}
      ]},
      {title:'隐私与数据',rows:[
        {key:'album',name:'私密相册',icon:'camera',value:'本地模拟'},
        {key:'storage',name:'本机保存',icon:'diary',value:this.data.saved?'已开启':'未开启'},
        {key:'privacy',name:'隐私说明',icon:'lock'},
        {key:'about',name:'关于初月',icon:'moon'}
      ]}
    ]
    if(this.data.familyAvailable)groups[2].rows.splice(1,0,{key:'household',name:'家庭档案同步',icon:'branch',value:this.data.familyLabel})
    if(remote)groups[2].rows.unshift({key:'catalog',name:'菜谱版本',icon:'bowl',value:this.data.versionLabel})
    const selected=groups.reduce((all,g)=>all.concat(g.rows),[]).find(v=>v.key===panel)
    const mineDay=p.start&&p.start<=today?dayOf(p.start,today):0
    this.setData({sheet:'settings',mineGroups:groups,mineDay,panel,
      mineTitle:selected?selected.name:'',panelIcon:selected?selected.icon:'',
      ...kitchenData(this.draft),...(panel==='inventory'?inventoryData(this.draft,items):{}),
      draftStart:p.start,filters:panel==='exclude'||panel==='prefer'?groupIngredients(this.draft):[],draftQuick:p.quick,
      pickCount:panel==='exclude'||panel==='prefer'?this.draft[panel].length:0,remember:this.data.saved})
  },
  mineItem(e){
    const key=e.currentTarget.dataset.key
    if(this.data.sheet!=='settings'||this.data.panel)return
    if(key==='album')return this.photo()
    if(key==='quick'){
      this.draft.quick=!this.draft.quick
      this.save()
    }else if(['start','kitchen','inventory','exclude','prefer','storage','household','privacy','about','catalog'].includes(key)){
      this.showMine(key)
    }
  },
  mineBack(){
    if(this.data.purging)return
    if(this.data.reviewRequired&&this.data.ready){this.setData({sheet:''});return}
    if(this.data.panel){this.showMine();return}
    this.draft=null
    this.setData({sheet:''})
    if(wx.setNavigationBarTitle)wx.setNavigationBarTitle({title:'初月 · 今天吃什么'})
  },
  mineToday(){
    this.mineBack()
    this.today()
  },
  dateChange(e){this.draft.start=e.detail.value;this.setData({draftStart:this.draft.start})},
  clearDate(){this.dateChange({detail:{value:''}})},
  kitchenChange(e){
    const {key,value}=e.currentTarget.dataset
    const next=setKitchen(this.draft,key,value)
    if(next){this.draft=next;this.setData(kitchenData(next))}
  },
  soyChange(e){
    this.kitchenChange({currentTarget:{dataset:{key:'soyMain',value:e.detail.value}}})
  },
  stockCategory(e){
    this.setData(inventoryData(this.draft,items,e.currentTarget.dataset.key))
  },
  stockInput(e){
    const name=e.currentTarget.dataset.key
    const next=setStock(this.draft,items,name,e.detail.value)
    if(!next){
      message('请填写 0 到 10000000 之间的整数')
      const old=this.draft.inventory.find(x=>x.name===name)
      return old?String(old.qty):''
    }
    this.draft=next
    this.setData(inventoryData(next,items,this.data.stockGroup,name))
  },
  clearStock(){
    const draft=this.draft
    wx.showModal({title:'清空库存？',content:'保存设置后生效，返回可放弃修改。',confirmText:'清空',success:r=>{
      if(!r.confirm||draft!==this.draft||this.data.panel!=='inventory')return
      this.draft.inventory=[]
      this.setData(inventoryData(this.draft,items,this.data.stockGroup))
    }})
  },
  rememberChange(e){this.setData({remember:e.detail.value})},
  pick(e){
    const {key,kind}=e.currentTarget.dataset
    const draft=chooseIngredient(this.draft,kind,key,foods)
    if(!draft){
      if(kind==='prefer'&&this.draft.exclude.includes(key))message('已排除该食材，请先取消忌口')
      return
    }
    this.draft=draft
    this.setData({filters:groupIngredients(draft),pickCount:draft[kind].length})
  },
  confirmMine(){
    if(this.data.panel==='storage'&&this.data.saved&&!this.data.remember){
      const draft=this.draft
      wx.showModal({title:'关闭本机保存？',content:this.householdMeta?'将停止同步并清除本机全部档案、打卡和留言，保留远端记录。':'将清除本机保存的档案、打卡和留言。本次使用仍保留日期与饮食偏好。',confirmText:'关闭并清除',
        success:r=>{if(r.confirm&&this.data.sheet==='settings'&&this.draft===draft)this.save()}})
      return
    }
    this.save()
  },
  save(){
    if(this.data.archiveError){message('请先核对损坏的本机档案');return}
    try{dayOf(this.draft.start,dateAt())}catch(e){message(e.message);return}
    if(!this.data.remember && this.data.saved){
      const linked=!!this.householdMeta
      if(!this.clearArchive())return
      if(linked){
        this.profile=menu.restore()
        this.draft=createDraft(this.profile,items)
        this.setData({journal:null,history:null,noteDraft:'',recordRows:[]})
      }
      this.profile.choices={}
      this.profile.feedback=[]
      this.preserved={}
    }
    if(this.data.remember && !this.data.saved){
      try{wx.setStorageSync(CACHE,{...this.profile,...this.draft,entries:this.entries})}
      catch(_){message('无法开启本机保存，请重试');return}
    }
    Object.assign(this.profile,this.draft)
    this.setData({saved:this.data.remember,reviewRequired:false})
    this.refresh()
    this.showMine()
  },
  openCity(){
    this.setData({sheet:'city',query:'',cities:weather.names,status:''})
  },
  search(e){
    const query=e.detail.value.trim().replace(/市$/,'')
    this.setData({query,cities:weather.names.filter(name=>name.includes(query))})
  },
  pickCity(e){
    const name=e.currentTarget.dataset.city
    if(weather.names.includes(name)&&!this.data.busy)this.confirmWeather(name)
  },
  locate(){
    if(typeof wx.getFuzzyLocation!=='function'){message('当前无法定位，请手动选城');return}
    const ticket=++this.seq
    wx.getFuzzyLocation({
      type:'wgs84',
      success:pos=>{
        if(ticket!==this.seq)return
        const name=weather.nearest(pos.latitude,pos.longitude)
        if(name)this.confirmWeather(name)
        else message('暂未覆盖附近城市，请手动选择')
      },
      fail:()=>{if(ticket===this.seq)message('未能定位，请搜索城市')}
    })
  },
  confirmWeather(city){
    const ticket=++this.seq
    wx.showModal({
      title:'选择'+city+'？',
      content:wx.previewScope?'本机演练使用示例天气，仅演示当天的推荐变化，不获取真实位置或访问天气服务。':'本次使用期间按城市自动更新天气。Open-Meteo 会收到城市中心的公共坐标和网络地址，不会收到设备位置、月子日期或饮食偏好。',
      confirmText:'确认城市',
      success:res=>{if(res.confirm&&ticket===this.seq)this.fetchWeather(city)}
    })
  },
  async refreshCity(){
    const ticket=++this.seq,city=this.city
    try{
      const reading=await weather.request(city)
      if(ticket!==this.seq||this.data.sheet||city!==this.city)return
      this.live=reading
      this.fetched=Date.now()
      this.refresh()
    }catch(_){ /* 无天气仍按其他条件推荐 */ }
  },
  async fetchWeather(city){
    if(this.live && city===this.live.city && weather.validWeather(this.live) && Date.now()-this.fetched<600000){
      this.setData({status:'已使用 10 分钟内查询的天气',sheet:''})
      return
    }
    const ticket=++this.seq
    this.setData({busy:true,status:'正在查询'+city+'天气…'})
    let status=''
    try{
      const current=await weather.request(city)
      if(ticket!==this.seq)return
      this.live=current
      this.fetched=Date.now()
    }catch(_){
      if(ticket!==this.seq)return
      this.live=null
      status=city+'天气暂不可用，已按其他条件推荐'
    }
    this.city=city
    this.setData({busy:false,status,sheet:''})
    if(status)message(status)
    this.refresh()
  },
  noCity(){
    this.seq++
    this.city=''
    this.live=null
    this.setData({sheet:'',busy:false,status:''})
    this.refresh()
  },
  detail(e){
    if(!this.canRead())return
    const row=this.data.rows.find(r=>r.slot===e.currentTarget.dataset.slot)
    if(row&&row.meal)this.showRecipes(row.meals,'')
  },
  optionDetail(e){
    const item=this.data.options[e.currentTarget.dataset.index]
    if(item)this.showRecipes([item],'swap')
  },
  showRecipes(meals,back){
    this.recipes=meals.slice()
    const featured=meals.findIndex(m=>m.course==='meat')
    this.setData({sheet:'detail',back,detailMeals:this.recipes})
    this.focusRecipe(Math.max(0,featured))
  },
  focusRecipe(index){
    const meal=this.recipes[index]
    if(!meal)return
    const pairs=meal.ingredients.map(line=>{
      const match=line.match(/^(.*?)(?: +)([0-9].*)$/)
      return match?{name:match[1],amount:match[2]}:{name:line,amount:''}
    })
    const tabs=this.recipes.map(m=>{
      const course=sets.categories.find(c=>c.key===m.course)
      return {id:m.id,label:course?course.label:m.title,art:this.art(m)}
    })
    this.setData({detailIndex:index,detailMeal:meal,detailArt:this.art(meal),
      detailTabs:tabs,pairs,detailTop:0})
  },
  switchRecipe(e){
    if(this.data.sheet==='detail')this.focusRecipe(Number(e.currentTarget.dataset.index))
  },
  copy(){
    if(!this.canRead()||!this.data.detailMeals.length)return
    const start=this.visibleItems,view=this.recipes
    const content=this.data.detailMeals.map(copyText).join('\n\n')
    wx.showModal({title:'复制所选做法',content:remote?'联网核对当前菜谱后，将做法和食材用量复制到剪贴板。':content,confirmText:'复制',success:res=>{
      if(res.confirm&&(!remote||start===this.visibleItems&&view===this.recipes&&this.data.sheet==='detail'))
        return this.verifyChoice(()=>wx.setClipboardData({data:content,fail:()=>message('未能复制，可长按选择文字')}))
    }})
  },
  swap(e){
    if(this.checkTime())return
    const slot=e.currentTarget.dataset.slot
    const row=this.data.rows.find(r=>r.slot===slot)
    if(!row)return
    if(!this.data.canChange){if(row.meal)this.detail(e);else message('当天没有符合的菜谱');return}
    if(!row.meal){this.settings();return}
    this.active=slot
    this.render(this.data.rows)
    if(sets.isSet(slot)){this.startSet(row);return}
    this.pool=row.meals.concat(this.menu.candidates(this.plan,this.ctx,slot))
    this.selected=row.meals.map(m=>m.id)
    this.count=Math.max(4,this.selected.length)
    this.setData({sheet:'swap',changing:slot,swapTitle:row.label,hadChoice:row.locked})
    this.paintChoices()
  },
  // 午晚餐始终在草稿中换菜。只有确认才写入本机选择或更新首页。
  startSet(row){
    this.original=row.meals.slice()
    this.working=this.original.slice()
    this.changeReasons={}
    this.autoDraft=false
    this.setData({changing:row.slot,swapTitle:row.label,hadChoice:row.locked,partial:row.partial,confirmedCount:row.confirmed.length})
    this.paintSet()
  },
  paintSet(){
    const changed=sets.changes(this.original,this.working)
    const slot=this.data.changing
    const locks={...this.ctx.locks,[slot]:this.working.map(m=>m.id)}
    this.previewPlan=changed.length||this.autoDraft?this.menu.calculate({...this.ctx,locks},this.menu.snapshot(this.data.rows,slot)):this.plan
    const row=this.previewPlan.rows.find(r=>r.slot===slot)
    this.working=row.meals.slice()
    const courseRows=sets.categories.map(({key,label})=>{
      const meal=this.working.find(m=>m.course===key)
      return {key,label:meal&&meal.soyMain?'豆类主菜':label,meal:meal||null,changed:changed.includes(key),
        art:this.art(meal),canSwap:!!meal&&this.previewPlan.result.choices[slot+'.'+key].length>0}
    })
    this.setData({sheet:'set',courseRows,changedCount:changed.length,restoring:this.autoDraft,
      courseCount:this.working.length,mealMinutes:row.minutes,mealOver:row.over,people:this.ctx.people})
  },
  openCourse(e){
    if(this.data.sheet!=='set'||this.checkTime())return
    const key=e.currentTarget.dataset.key
    const course=this.data.courseRows.find(c=>c.key===key)
    if(!course||!course.canSwap)return
    this.substitutes=this.menu.candidates(this.previewPlan,this.ctx,this.data.changing+'.'+key)
    this.setData({sheet:'course',courseKey:key,courseLabel:key==='meat'&&this.ctx.soyMain?'主菜':course.label,currentDish:course.meal.title,
      reasonRows,reason:this.changeReasons[key]||'',
      replacements:this.substitutes.map(m=>({id:m.id,title:m.title,method:m.method,minutes:m.minutes,
        summary:m.summary,art:this.art(m),mealMinutes:m.mealMinutes,over:m.over,soyMain:m.soyMain}))})
  },
  pickReason(e){
    const key=e.currentTarget.dataset.key
    if(reasonRows.some(r=>r.key===key))this.setData({reason:this.data.reason===key?'':key})
  },
  useDish(e){
    if(this.data.sheet!=='course'||this.checkTime())return
    const id=e.currentTarget.dataset.id
    if(!this.substitutes.some(m=>m.id===id))return
    this.working=sets.replace(this.substitutes,this.working,this.data.courseKey,id)
    this.changeReasons[this.data.courseKey]=this.data.reason
    this.autoDraft=false
    this.paintSet()
  },
  undoCourse(e){
    if(this.data.sheet!=='set'||this.checkTime())return
    const key=e.currentTarget.dataset.key
    const old=this.original.find(m=>m.course===key)
    if(!old)return
    this.working=sets.replace(this.original,this.working,key,old.id)
    delete this.changeReasons[key]
    this.autoDraft=false
    this.paintSet()
  },
  courseDetail(e){
    const {key,id}=e.currentTarget.dataset
    const source=this.data.sheet==='course'?this.substitutes:this.working
    const meal=source.find(m=>id?m.id===id:m.course===key)
    if(meal)this.showRecipes([meal],this.data.sheet)
  },
  recommended(){
    const slot=this.data.changing,locks={...this.ctx.locks}
    delete locks[slot]
    const ctx={...this.ctx,locks}
    const row=this.menu.calculate(ctx).rows.find(r=>r.slot===slot)
    const other=this.menu.snapshot(this.data.rows,slot)
    const used=Object.keys(other).reduce((all,k)=>all.concat(other[k]),[])
    return row.meals.some(m=>used.includes(m.id))?this.menu.calculate(ctx,other).rows.find(r=>r.slot===slot):row
  },
  resetSet(){
    if(this.data.sheet!=='set'||this.checkTime())return
    this.working=this.recommended().meals
    this.changeReasons={}
    this.autoDraft=true
    this.paintSet()
  },
  confirmSet(){return this.verifyChoice(()=>this.applySet())},
  applySet(){
    if(this.data.sheet!=='set'||this.checkTime()||!this.working.length)return
    const slot=this.data.changing
    const meals=this.working
    if(meals.some(m=>!this.menu.eligible(m,this.ctx))){
      this.close();this.refresh();message('菜谱已变化，请重新选菜');return
    }
    if(this.autoDraft){this.applyUnlock();return}
    this.profile.feedback=this.menu.recordChanges(this.ctx,slot,this.original,meals,this.changeReasons)
    this.saveMeals(slot,meals)
    message(this.data.swapTitle+'已确认')
  },
  saveMeals(slot,meals){
    this.ctx.locks[slot]=meals.map(m=>m.id)
    this.profile.choices[this.ctx.date]=this.ctx.locks
    this.keepOtherMeals(slot)
    this.close()
  },
  keepOtherMeals(slot,restored){
    const {date,day,weather}=this.ctx
    const ids=this.menu.snapshot(this.data.rows,slot)
    if(restored)ids[slot]=restored.meals.map(m=>m.id)
    const stamp=JSON.stringify(this.menu.context(this.profile,date,day,weather))
    this.preserved[date]={stamp,ids}
    this.refresh()
  },
  paintChoices(){
    const {items,ids,more}=choices(this.pool,this.selected,this.count)
    this.selected=ids
    this.setData({options:items.map(m=>({...m,art:this.art(m)})),selectedCount:ids.length,more})
  },
  more(){this.count+=4;this.paintChoices()},
  choose(e){
    const item=this.data.options[e.currentTarget.dataset.index]
    if(!item)return
    this.selected=toggleId(this.selected,item.id)
    this.paintChoices()
  },
  confirm(){return this.verifyChoice(()=>this.applyChoices())},
  applyChoices(){
    if(this.checkTime()||!this.selected.length)return
    const slot=this.data.changing
    const pool=this.pool.filter(m=>this.menu.eligible(m,this.ctx))
    const meals=this.selected.map(id=>pool.find(m=>m.id===id)).filter(Boolean)
    if(meals.length!==this.selected.length){this.close();this.refresh();message('菜谱已变化，请重新选择');return}
    this.saveMeals(slot,meals)
  },
  unlock(){return this.verifyChoice(()=>this.applyUnlock())},
  applyUnlock(){
    if(this.checkTime())return
    const slot=this.data.changing
    delete this.ctx.locks[slot]
    const replacement=this.recommended()
    this.keepOtherMeals(slot,replacement)
    this.close()
  },
  kitchenNotes(){
    const slot=this.data.changing
    const {kitchen,bill,structure}=this.previewPlan.result
    const task=kitchen[slot]
    const needs=bill.filter(x=>!x.basic&&x.missing>0).map(x=>({name:x.name,amount:x.missing+' '+x.unit}))
    const q=structure.portions
    this.setData({sheet:'prep',tasks:task.timeline.map((t,i)=>({...t,index:i})),needs,
      timingNotes:task.assumptions,inventoryFilled:!!this.ctx.inventory.length,
      structureText:structure.groups.join('、'),perPerson:'蔬菜菌菇 '+q.vegetablesG+' 克 · 水果 '+q.fruitG+' 克 · 大豆及制品 '+q.soyG+' 克 · 牛奶 '+q.milkMl+' 毫升 · 酸奶 '+q.yogurtG+' 克'})
  },
  coverError(e){
    const {id,src}=e.currentTarget.dataset
    if(remote){
      if(this.directory&&src)this.directory.images.fail(src)
      return
    }
    const row=this.data.rows.find(r=>r.meal&&r.meal.id===id)
    const url=src||(row&&row.meal.cover)
    if(!id||!url||this.broken.has(url))return
    this.broken.add(url)
    this.render(this.data.rows.map(r=>r.meal&&r.meal.id===id&&r.meal.cover===url?
      {...r,meal:{...r.meal,cover:''}}:r))
    const sheet=this.data.sheet
    if(sheet==='detail')this.focusRecipe(this.data.detailIndex)
    if(sheet==='swap'||(sheet==='detail'&&this.data.back==='swap'))this.paintChoices()
    if(this.working&&this.data.courseRows){
      this.setData({courseRows:this.data.courseRows.map(c=>({...c,art:this.art(c.meal)}))})
    }
    if(this.substitutes&&this.data.replacements){
      this.setData({replacements:this.data.replacements.map((r,i)=>({...r,art:this.art(this.substitutes[i])}))})
    }
  },
  close(){
    if(this.data.sheet==='album')return this.albumBack()
    if(this.data.sheet==='settings'){this.mineBack();return}
    if(this.data.sheet==='record'&&this.fromMine){this.fromMine=false;this.settings();return}
    if(this.data.sheet==='detail'&&this.data.back){this.setData({sheet:this.data.back});return}
    if(this.data.sheet==='course'||this.data.sheet==='prep'){this.paintSet();return}
    this.seq++
    this.setData({sheet:'',busy:false,status:''})
  }
})
