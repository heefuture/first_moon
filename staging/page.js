'use strict'

const settings=require('./settings')
const {catalog}=require('./rules/generate')
const {plan}=require('./rules/plan')
const {createClient}=require('./client')
const connect=require('./connect')
const labels={staple:'主食',meat:'荤菜',veg:'素菜',soup:'汤品'}
const errors={PAUSED:'该版本已暂停，内容已隐藏',OFFLINE:'模拟断网，已停止显示旧内容',STALE_RELEASE:'发布版本已切换，请刷新',
  ROLLBACK:'拒绝已过期的版本',MIXED_VERSION:'数据版本不一致，请重试',LOST_BLOCK:'禁用名单异常',INVALID_RESPONSE:'响应与预期来源或格式不符',
  SOURCE_UNAVAILABLE:'云端数据源不可用',EXPIRED:'已到有效期，请重新拉取'}
function asMeal(m){
  const single=m.course==='breakfast'||m.course==='snack'
  return {...m,course:single?null:m.course,slots:single?[m.course]:['lunch','dinner'],method:'测试',climate:'neutral'}
}
Page({
  data:{local:settings.local,mode:settings.local?'本地模拟':settings.source==='database'?'测试云数据库':'测试云函数样本',
    busy:false,status:'准备请求',ready:false,rows:[],list:[],selected:null,exclude:false,revision:'',info:''},
  onLoad(){
    try{
      this.transport=connect()
      this.client=createClient(this.transport.call,settings.source)
      return this.refresh()
    }catch(_){this.setData({status:'连接未初始化，请检查测试配置'})}
  },
  onShow(){
    if(this.hidden){this.hidden=false;return this.refresh()}
  },
  onHide(){this.hidden=true;this.invalidate('回到前台时重新核对版本')},
  onUnload(){this.invalidate('已关闭')},
  invalidate(status){
    clearTimeout(this.timer)
    if(this.client)this.client.clear()
    catalog.length=0
    this.setData({busy:false,ready:false,rows:[],list:[],selected:null,revision:'',info:'',status})
  },
  async refresh(){
    if(this.data.busy||!this.client)return
    clearTimeout(this.timer)
    this.setData({busy:true,status:'正在核对版本与分块…',ready:false,rows:[],list:[],selected:null,revision:'',info:''})
    try{
      const saved=await this.client.sync()
      const h=saved.head
      catalog.splice(0,catalog.length,...saved.items.map(asMeal))
      this.setData({busy:false,ready:true,status:saved.hit?'目录未变，已复核禁用名单':'已校验完整目录',
        revision:h.releaseId+' · 禁用版 '+h.blockRevision,
        info:h.total+' 项 / '+h.partCount+' 块 / 本次 '+saved.calls+' 次请求'})
      this.showMenu()
      this.timer=setTimeout(()=>this.invalidate(errors.EXPIRED),Math.max(0,saved.until-Date.now()))
    }catch(e){
      if(e.message!=='SUPERSEDED')this.invalidate(errors[e.message]||'拉取失败，请检查环境和函数配置后重试')
    }
  },
  showMenu(){
    if(!this.client.current())return this.invalidate(errors.EXPIRED)
    const exclude=this.data.exclude?['鸡蛋']:[]
    const rows=plan({date:'2026-01-08',day:8,weather:null,quick:false,prefer:[],exclude})
      .map(row=>({slot:row.slot,label:row.label,names:row.meals.map(m=>m.title).join('、')||'无可用样本'}))
    const list=catalog.filter(m=>!m.tags.some(k=>exclude.includes(k))).map(m=>({id:m.id,title:m.title,
      label:labels[m.course]||(m.slots[0]==='snack'?'加餐':'早餐')}))
    this.setData({rows,list,selected:null})
  },
  filterEgg(){
    if(!this.data.ready)return
    this.setData({exclude:!this.data.exclude})
    this.showMenu()
  },
  inspect(e){
    if(!this.client.current())return this.invalidate(errors.EXPIRED)
    const id=e.currentTarget.dataset.id
    if(!this.data.list.some(m=>m.id===id))return
    const m=catalog.find(v=>v.id===id)
    if(m)this.setData({selected:{title:m.title,ingredients:m.ingredients.join('、'),step:m.steps[0]}})
  },
  simulate(e){
    if(!this.data.local||this.data.busy)return
    this.transport.change(e.currentTarget.dataset.action)
    return this.refresh()
  }
})
