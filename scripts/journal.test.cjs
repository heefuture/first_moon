'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {methods}=require('../miniprogram/pages/today/journal')
const menu=require('../miniprogram/pages/today/menu')
const {dateAt}=require('../miniprogram/recipes/plan')
const {shiftDate}=require('../miniprogram/recipes/selection')
const today='2028-02-29',tomorrow='2028-03-01'
const day=date=>({currentTarget:{dataset:{date}}})
const type=(p,value)=>p.noteInput({detail:{value}})
function entry(date,note=''){
  const createdAt=Date.parse(date+'T03:00:00Z')
  return {note,createdAt,updatedAt:createdAt}
}
function desk(t){
  const previous=global.wx
  t.after(()=>{global.wx=previous})
  const p={...methods,menu,entries:{},profile:menu.restore(),saves:[],messages:[],
    data:{today,date:today,ready:true,sheet:'',photoUrl:'local-image'},
    now:Date.parse(today+'T15:59:59Z'),
    setData(change){Object.assign(this.data,structuredClone(change))},
    persist(){this.saves.push(structuredClone(this.entries))},
    canRead(){return !!this.menu},
    close(){this.data.sheet=this.fromMine?'settings':''},
    settings(){this.data.sheet='settings'},
    today(){this.data.date=today}
  }
  t.mock.method(Date,'now',()=>p.now)
  global.wx={showToast:o=>p.messages.push(o.title),showModal:o=>{p.modal=o}}
  return p
}
test('打卡只记北京时间今天，明天的选餐预览与重复点击不会改变打卡',t=>{
  const p=desk(t)
  p.data.date=tomorrow
  p.record()
  assert.equal(p.data.journal.date,today)
  assert.equal(p.saves.length,0)
  p.checkin()
  const created=p.now
  assert.equal(p.data.dayDone,true)
  p.now+=10
  p.checkin()
  assert.deepEqual(p.entries,{[today]:{note:'',createdAt:created,updatedAt:created}})
  assert.equal(p.saves.length,1)
  p.writeNote()
  type(p,'今天睡得很好')
  p.saveNote()
  p.checkin()
  assert.deepEqual(p.entries[today],{note:'今天睡得很好',createdAt:created,updatedAt:p.now})
  assert.equal(p.saves.length,2)
})
test('可直接写留言打卡，支持 200 个 Unicode 字符，改写保留首次打卡时间，取消和删除独立确认',t=>{
  const p=desk(t)
  p.record()
  p.writeNote()
  type(p,'  ')
  p.saveNote()
  assert.equal(p.data.writing,true)
  const first='🌿'.repeat(200)
  assert.equal(type(p,'\u0000\udc00'+first+'甲'),first)
  assert.equal(p.data.noteCount,200)
  p.saveNote()
  const start=p.now
  p.now+=50
  p.writeNote()
  assert.equal(p.data.noteDraft,first)
  type(p,' 新的留言 ')
  p.saveNote()
  assert.deepEqual(p.entries[today],{createdAt:start,updatedAt:p.now,note:'新的留言'})
  p.removeNote()
  p.modal.success({confirm:false})
  assert.equal(p.entries[today].note,'新的留言')
  p.removeNote()
  p.modal.success({confirm:true})
  assert.equal(p.entries[today].note,'')
  assert.equal(p.data.dayDone,true)
  p.removeCheckin()
  p.modal.success({confirm:false})
  assert(p.entries[today])
  p.removeCheckin()
  p.modal.success({confirm:true})
  assert.equal(p.entries[today],undefined)
  assert.equal(p.data.dayDone,false)
  assert.equal(p.data.photoUrl,'local-image')
})
test('跨零点的轻打卡和首条留言均要求确认，输入不会在刷新时丢失',t=>{
  const p=desk(t)
  p.now+=2000
  assert.equal(dateAt(),tomorrow)
  p.checkin()
  assert.equal(p.saves.length,0)
  assert.match(p.modal.content,/3月1日/)
  p.modal.success({confirm:true})
  assert.deepEqual(Object.keys(p.entries),[tomorrow])
  p.entries={}
  p.now-=2000
  p.journalToday()
  p.writeNote()
  type(p,'跨日输入')
  p.now+=2000
  p.refreshJournal()
  p.saveNote()
  p.modal.success({confirm:false})
  assert.deepEqual(p.entries,{})
  assert.equal(p.data.noteDraft,'跨日输入')
  p.saveNote()
  p.modal.success({confirm:true})
  assert.equal(p.entries[tomorrow].note,'跨日输入')
  assert.equal(p.entries[today],undefined)
})
test('闰年周一开头的月历支持跨年与返回今天，不允许补签、未来日期或伪造日键',t=>{
  const p=desk(t)
  p.entries['2027-12-31']=entry('2027-12-31','跨年')
  p.record()
  const cal=()=>p.data.journal.calendar
  assert.deepEqual(cal().week,['一','二','三','四','五','六','日'])
  assert.equal(cal().cells.filter(d=>d.blank).length,1)
  assert.equal(cal().cells.at(-1).date,today)
  assert.equal(cal().next,'')
  p.journalDay(day(cal().previous))
  p.journalDay(day(cal().previous))
  assert.equal(cal().previous,'')
  assert.equal(p.data.journal.note,'跨年')
  p.journalDay(day(cal().next))
  assert.equal(p.data.journal.date,'2028-01-01')
  p.checkin()
  p.writeNote()
  assert.equal(p.saves.length,0)
  assert(!p.data.writing)
  for(const date of ['2028-01-32','2028-02-30',tomorrow,'2027-12-30','x'])p.journalDay(day(date))
  assert.equal(p.data.journal.date,'2028-01-01')
  p.journalToday()
  assert.equal(p.data.journal.date,today)
})
test('记录只展示近 42 天确认过的菜，已撤回、修订、忌口和未核对目录不泄漏菜名',t=>{
  const p=desk(t),old=shiftDate(today,-41),older=shiftDate(today,-42)
  p.entries[older]=entry(older)
  const lunch=['set-staple-rice','set-meat-tomato-egg','removed']
  p.profile.choices={[old]:{lunch},[older]:{lunch}}
  p.profile.exclude=['鸡蛋']
  p.record()
  assert.deepEqual(p.data.recordRows,[])
  p.journalDay(day(older))
  assert.deepEqual(p.data.recordRows,[])
  p.journalDay(day(old))
  assert.equal(p.data.recordRows[0].titles,'白米饭')
  assert.equal(p.data.recordRows[0].hint,'2 道暂不显示')
  p.data.remote=true
  p.profile.versions={'set-staple-rice':2}
  p.refreshJournal()
  assert.equal(p.data.recordRows[0].titles,'')
  p.data.remote=false
  p.data.reviewRequired=true
  p.refreshJournal()
  assert.equal(p.data.recordRows[0].titles,'')
  p.menu=null
  p.data.ready=false
  p.data.reviewRequired=false
  p.journalToday()
  p.checkin()
  assert(p.entries[today])
})
test('留言倒序分月加载，只读已保存记录，返回原入口前需确认放弃草稿',t=>{
  const p=desk(t)
  p.data.sheet='settings'
  for(let i=0;i<32;i++){
    const date=shiftDate(today,-i)
    p.entries[date]=entry(date,i?'留言'+i:'')
  }
  p.record()
  p.journalNotes()
  assert.equal(p.data.history.list.length,12)
  assert.equal(p.data.history.list[0].date,'2028-02-28')
  p.moreNotes()
  p.moreNotes()
  assert.equal(p.data.history.list.length,31)
  assert.equal(p.data.history.more,false)
  assert.deepEqual(p.data.history.list.map(x=>x.month).filter(Boolean),['2028年2月','2028年1月'])
  p.journalDay(day('2028-01-31'))
  p.writeNote()
  type(p,'草稿')
  p.journalBack()
  p.modal.success({confirm:false})
  assert.equal(p.data.noteDraft,'草稿')
  p.journalBack()
  p.modal.success({confirm:true})
  assert.equal(p.data.sheet,'settings')
  assert.equal(p.data.noteDraft,'')
  assert.equal(p.saves.length,0)
})
test('编辑和删除确认期间变更记录时禁止覆盖另一份留言',t=>{
  const p=desk(t)
  p.record()
  p.writeNote()
  type(p,'草稿')
  p.entries[today]=entry(today,'另一台设备')
  p.saveNote()
  assert(p.data.noteConflict)
  assert.equal(p.data.noteDraft,'草稿')
  assert.equal(p.entries[today].note,'另一台设备')
  p.cancelNote()
  p.modal.success({confirm:true})
  p.removeCheckin()
  p.entries[today]=entry(today,'又改了')
  p.modal.success({confirm:true})
  assert.equal(p.entries[today].note,'又改了')
  assert.equal(p.saves.length,0)
})
test('达到 366 天后拒绝静默覆盖，保留已存在的打卡',t=>{
  const p=desk(t)
  for(let i=1;i<=366;i++){
    const date=shiftDate(today,-i)
    p.entries[date]=entry(date)
  }
  p.checkin()
  assert.equal(Object.keys(p.entries).length,366)
  assert.equal(p.saves.length,0)
  assert.match(p.messages[0],/366/)
})
test('浏览器预览可渲染日历、编辑和历史，所有事件均能找到处理函数',t=>{
  const p=desk(t)
  const xml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/today/journal.wxml'),'utf8')
  for(const [,name] of xml.matchAll(/bind\w+="(\w+)"/g))assert(name==='openAlbum'||typeof p[name]==='function',name)
  const source=require('./wxml.cjs').compile(xml)
  const render=require('node:vm').runInNewContext(source+';render',{
    escapeText:String,element:(k,attrs,content)=>content
  })
  p.record()
  assert.match(render(p.data),/打卡日历/)
  p.writeNote()
  assert.match(render(p.data),/保存并打卡/)
  type(p,'第一条')
  p.saveNote()
  p.journalNotes()
  assert.match(render(p.data),/第一条/)
})
