const test=require('node:test')
const assert=require('node:assert/strict')
const {rank}=require('../miniprogram/recipes/rank')
const sets=require('../miniprogram/recipes/sets')
const {all,catalog,foods,copyText}=require('../miniprogram/recipes/generate')
const {plan,alternatives,dateAt,dayOf,swap}=require('../miniprogram/recipes/plan')
const weather=require('../miniprogram/recipes/weather')
const base={date:'2026-12-29',day:8}
const hot={temp:31,humidity:80},cold={temp:6,humidity:40}
const temp=(t,h=55)=>({temp:t,humidity:h})
const event=dataset=>({currentTarget:{dataset}})
function page(){
  let p
  global.Page=value=>{p=value}
  global.wx={getStorageSync:()=>'',showToast:()=>{}}
  const name=require.resolve('../miniprogram/pages/today/index')
  delete require.cache[name]
  require(name)
  p.setData=patch=>Object.assign(p.data,patch)
  p.onLoad()
  return p
}
const readings=now=>({current_units:{time:'unixtime',temperature_2m:'°C',relative_humidity_2m:'%'},
  current:{time:Math.floor(now/1000),temperature_2m:29,relative_humidity_2m:75}})
test('跨自然日、跨年、闰日、未设置和未来起点',()=>{
  assert.equal(dateAt(Date.parse('2026-12-31T16:00:00Z')),'2027-01-01')
  assert.equal(dayOf('2026-12-25','2027-01-01'),8)
  assert.equal(dayOf('2024-02-28','2024-03-01'),3)
  assert.equal(dayOf('',base.date),0)
  assert.throws(()=>dayOf('2026-12-30',base.date))
  assert.throws(()=>dayOf('2026-02-29',base.date))
})
test('生成步骤、食材和餐次完整，可复制内容不携带个人数据',()=>{
  assert.equal(all.length,new Set(all.map(m=>m.id)).size)
  assert.equal(all.length,178)
  assert.equal(catalog.length,134)
  for(const m of all.concat(catalog)){
    assert(m.steps.length>=2 && m.ingredients.length && m.slots.length)
    const text=copyText({...m,why:'用户北京',day:8,city:'上海'})
    for(const item of m.ingredients.concat(m.steps))assert(text.includes(item))
    assert.doesNotMatch(text,/undefined|月子|上海|北京|天气|https:/)
    if(text.includes('挂面'))assert(m.tags.includes('小麦'))
    if(text.includes('鸡蛋'))assert(m.tags.includes('鸡蛋'))
    if(text.includes('豆腐'))assert(m.tags.includes('大豆'))
    if(text.includes('酸奶'))assert(m.tags.includes('奶类'))
  }
})
test('42 天 × 3 种天气，输入相同可复现、天数参与轮换且全天不重复',()=>{
  for(const w of [null,hot,cold]){
    const results=new Set()
    for(let day=1;day<=42;day++){
      const options={...base,day,weather:w},rows=plan(options)
      assert.deepEqual(plan(options),rows)
      const ids=rows.flatMap(r=>r.meals.map(m=>m.id))
      assert.equal(new Set(ids).size,10)
      for(const row of rows.slice(1,3))assert.deepEqual(row.meals.map(m=>m.course),['staple','meat','veg','soup'])
      assert(new Set(rows.slice(0,3).map(r=>r.meal.method)).size>1)
      results.add(ids.join('/'))
    }
    assert(results.size>=39)
  }
})
test('首周软烂偏好、热冷切换和湿度阈值',()=>{
  assert(plan({...base,day:1}).every(r=>r.meal.soft))
  const menus=w=>plan({...base,weather:w}).map(r=>r.meal)
  assert(menus(hot).every(m=>m.climate==='fresh'))
  assert(menus(cold).every(m=>m.climate==='warm'))
  assert.deepEqual(menus(temp(25,75)),menus(hot))
  assert.deepEqual(menus(temp(25,74)),menus(null))
  assert(menus(null).every(m=>!m.why.includes('天热')&&!m.why.includes('天冷')))
})
test('连续闷热的早餐有多种做法，只依据本人同餐次的已选记录调整重复做法',()=>{
  const methods=new Set()
  for(let day=1;day<=42;day++){
    const date=dateAt(Date.parse('2026-12-21'),day)
    methods.add(plan({day,date,weather:hot})[0].meal.method)
  }
  assert(methods.size>=2)
  const p=page()
  const id='vermicelli-pork-carrot'
  const days=[dateAt(Date.now(),-1),dateAt(Date.now(),-2)]
  for(const d of days)p.profile.choices[d]={lunch:id}
  p.live=weather.parse('上海',readings(Date.now()))
  p.refresh()
  assert.deepEqual(p.ctx.bySlot.breakfast,[])
  assert.doesNotMatch(p.data.rows[0].meal.why,/前三天/)
  for(const d of days)p.profile.choices[d]={breakfast:id}
  p.refresh()
  assert.deepEqual(p.ctx.bySlot.breakfast,[id,id])
  assert.notEqual(p.data.rows[0].meal.method,'快煮')
  assert.match(p.data.rows[0].meal.why,/前三天.*快煮/)
  assert.doesNotMatch(p.data.rows[1].meal.why,/前三天/)
})
test('忌口过滤覆盖所有餐次和换餐备选，无解不放宽',()=>{
  for(const f of foods){
    const ctx={...base,weather:hot,exclude:[f],prefer:[f],quick:true}
    const rows=plan(ctx)
    for(const r of rows){
      const choices=[...r.meals,...alternatives(r.slot,ctx,rows)].filter(Boolean)
      for(const c of choices)assert(!c.tags.includes(f)&&c.minutes<=20)
    }
  }
  assert(plan({...base,exclude:foods}).every(r=>!r.meal))
})
test('排序不修改输入，已选历史和优先食材确实改变权重',()=>{
  const list=Object.freeze(all.slice(6,12).map(m=>Object.freeze({...m})))
  const c={...base,slot:'lunch'},first=rank(list,c)[0]
  const recent=rank(list,{...c,recent:[first.id]})
  assert.notEqual(first.id,recent[0].id)
  assert.equal(first.score-recent.find(m=>m.id===first.id).score,55)
  assert.equal(rank(list,{...c,prefer:[first.protein]})[0].score,first.score+22)
  assert(!list.some(m=>m.score!==undefined))
})
test('换餐只动一餐，锁定经受气候切换，新增忌口覆盖已锁定菜',()=>{
  const rows=plan(base),choice=alternatives('breakfast',base,rows)[0]
  const changed=swap(rows,'breakfast',choice)
  for(const i of [1,2,3])assert.equal(changed[i],rows[i])
  const ctx={...base,locks:{breakfast:choice.id},weather:cold}
  assert.equal(plan(ctx)[0].meal.id,choice.id)
  assert(!plan({...ctx,exclude:[choice.protein]})[0].locked)
})
test('设备经纬度仅本地匹配，拒绝非白名单城市与超范围坐标',()=>{
  assert.equal(weather.nearest(31.23345678,121.47123456),'上海')
  assert.equal(weather.nearest(0,0),'')
  assert.equal(weather.nearest(NaN,3),'')
  assert.throws(()=>weather.url('上海&evil=1'))
  const url=new URL(weather.url('上海'))
  assert.equal(url.hostname,'api.open-meteo.com')
  assert.equal(url.searchParams.get('latitude'),'31.23')
  assert.equal(url.searchParams.get('longitude'),'121.47')
})
test('天气时间、单位、异常值与过期判断',()=>{
  const now=Date.now(),w=weather.parse('上海',readings(now),now)
  assert.equal(w.temp,29)
  assert(!weather.validWeather(w,now+3600000))
  assert(!weather.validWeather({...w,humidity:101}))
  for(const value of [undefined,null,{},readings(now-3601000),readings(now+301000)])assert.throws(()=>weather.parse('上海',value,now))
  const data=readings(now)
  data.current_units.temperature_2m='°F'
  assert.throws(()=>weather.parse('上海',data,now))
})
test('发布清单只接收同版本已审组合，图片可缺失，拒绝任意来源和路径',async()=>{
  const {createCatalog,revision}=require('../miniprogram/recipes/publication')
  const catalog=createCatalog('https://cdn.example.org')
  assert(!catalog.allowed('a'))
  let data={revision:'old',items:[]}
  global.wx={request:o=>o.success({statusCode:200,data})}
  await assert.rejects(catalog.load())
  data={revision,items:[{id:'a',approved:true,image:'abc.jpg'},{id:'b',approved:true},
    {id:'c',approved:false},{id:'d',approved:true,image:'https://elsewhere.invalid/secret.jpg'}]}
  await catalog.load()
  assert.equal(catalog.cover('a'),'https://cdn.example.org/images/abc.jpg')
  assert(catalog.allowed('b') && !catalog.cover('b'))
  assert(!catalog.allowed('c') && !catalog.cover('d'))
  data={revision,items:[]}
  await catalog.load()
  assert(!catalog.allowed('a'))
})
test('拒绝定位和天气过期不保留失效气候',()=>{
  const p=page()
  let requests=0
  wx.getFuzzyLocation=o=>o.fail({})
  wx.request=()=>{requests++}
  p.locate()
  assert.equal(requests,0)
  p.live=weather.parse('上海',readings(Date.now()))
  p.refresh()
  p.live.time-=3600000
  p.checkTime()
  assert.equal(p.ctx.weather,null)
  assert(!p.data.weatherText.includes("℃"))
})
test('微信页首次不调用网络，主动确认天气、请求乱序、网络失败与取消',async()=>{
  const p=page()
  assert.equal(p.data.weatherText,'选择城市')
  let prompt
  const pending=[]
  wx.getFuzzyLocation=({success})=>success({latitude:31.23,longitude:121.48})
  wx.showModal=o=>{prompt=o}
  wx.request=o=>pending.push(o)
  p.locate()
  assert.equal(pending.length,0)
  assert.match(prompt.title,/上海/)
  prompt.success({confirm:true})
  assert.equal(pending.length,1)
  const second=p.fetchWeather('北京')
  pending[1].success({statusCode:200,data:readings(Date.now())})
  await second
  pending[0].fail({})
  await Promise.resolve()
  assert.equal(p.data.city,'北京')
  const third=p.fetchWeather('广州')
  pending[2].fail({})
  await third
  assert.equal(p.ctx.weather,null)
  assert.match(p.data.status,/暂不可用/)
  assert.equal(p.data.weatherText,'广州')
  p.noCity()
  assert.equal(p.data.weatherText,'选择城市')
  assert.equal(p.ctx.weather,null)
})
test('微信页食材排除不可被偏好覆盖，换餐、还原、缺图与隐私复制',()=>{
  const p=page()
  p.settings()
  p.pick(event({key:'小麦',kind:'exclude'}))
  p.pick(event({key:'小麦',kind:'prefer'}))
  p.save()
  assert.deepEqual(p.ctx.exclude,['小麦'])
  const click=event({slot:'breakfast'})
  p.swap(click)
  p.choose(event({index:0}))
  p.choose(event({index:1}))
  const choice=p.data.options[1]
  p.confirm()
  assert.equal(p.data.rows[0].meal.id,choice.id)
  p.data.rows[0].meal.cover='invalid'
  p.coverError(event({slot:'lunch',id:choice.id}))
  assert.equal(p.data.rows[0].meal.cover,'')
  p.detail(click)
  let result
  wx.showModal=o=>o.success({confirm:true})
  wx.setClipboardData=o=>{result=o.data}
  p.copy()
  assert.equal(result,copyText(choice))
  p.unlock(click)
  assert(!p.data.rows[0].locked)
})
test('微信页自愿记住选择，不持久化天气、位置，关闭后清除',()=>{
  const p=page()
  let saved
  wx.setStorageSync=(_,data)=>{saved=JSON.stringify(data)}
  wx.removeStorageSync=()=>{saved=null}
  p.live=weather.parse('上海',readings(Date.now()))
  p.refresh()
  p.settings()
  p.rememberChange({detail:{value:true}})
  p.save()
  assert.doesNotMatch(saved,/weather|city|humidity|temp|latitude|longitude/)
  p.settings()
  p.rememberChange({detail:{value:false}})
  p.save()
  assert.equal(saved,null)
})
test('周历跨月跨年，选中日和今天相互独立',()=>{
  const {weekOf,shiftDate}=require('../miniprogram/recipes/selection')
  assert.equal(shiftDate('2024-03-01',-1),'2024-02-29')
  const week=weekOf('2027-01-01','2026-12-31')
  assert.equal(week[0].date,'2026-12-28')
  assert.equal(week[6].date,'2027-01-03')
  assert(week[3].today && week[4].active)
})
test('多选适配旧数据、去重、清理已失效的菜，翻页保留选择',()=>{
  const {choices,toggleId,asIds}=require('../miniprogram/recipes/selection')
  assert.deepEqual(asIds('a'),['a'])
  const raw=Object.freeze(['a','b','b','c','','missing'])
  const after=toggleId(raw,'b')
  const result=choices(['a','b','c','d'].map(id=>({id})),after,1)
  assert.deepEqual(result.ids,['a','c'])
  assert(result.more&&result.items.length===2&&result.items.every(m=>m.checked))
})
test('午晚餐分组的顺序固定，失效项回退，跨分类选项、重复项被拒绝',()=>{
  const pool=Object.freeze(catalog.filter(m=>m.course).map(m=>Object.freeze({...m})))
  const chosen=sets.arrange(pool,['old','set-meat-chicken','set-meat-pepper'])
  assert.deepEqual(chosen.map(m=>m.course),['staple','meat','veg','soup'])
  assert.equal(chosen[1].id,'set-meat-chicken')
  assert.deepEqual(sets.replace(pool,chosen,'veg','set-meat-pepper'),chosen)
  assert.deepEqual(sets.replace(pool,chosen,'unknown','set-meat-pepper'),chosen)
  const options=sets.candidates([...pool,...pool],chosen,'meat')
  assert.equal(options.length,7)
  assert(options.every(m=>m.course==='meat'&&m.id!==chosen[1].id))
  const changed=sets.replace(pool,chosen,'meat',options[0].id)
  assert.deepEqual(sets.changes(chosen,changed),['meat'])
  for(const i of [0,2,3])assert.equal(changed[i],chosen[i])
})
const rowIds=rows=>rows.map(r=>r.meals.map(m=>m.id))
function replaceFirst(p,key){
  p.openCourse(event({key}))
  assert.equal(p.data.sheet,'course')
  const row=p.data.courseRows.find(c=>c.key===key)
  assert(p.data.replacements.length>0)
  const {catalog:family}=require('../miniprogram/engine/season')
  assert(p.data.replacements.every(m=>family.some(d=>d.id===m.id&&d.course===key)&&m.id!==row.meal.id))
  const id=p.data.replacements[0].id
  p.useDish(event({id}))
  assert.equal(p.data.sheet,'set')
  return id
}
for(const slot of ['lunch','dinner']){
  test(slot+' 各分类逐道替换，保留其他三道与其他餐，跨日返回及恢复推荐',()=>{
    for(const {key} of sets.categories){
      const p=page(),idx=slot==='lunch'?1:2
      const before=rowIds(p.data.rows)
      p.swap(event({slot}))
      assert.equal(p.data.sheet,'set')
      assert.deepEqual(p.data.courseRows.map(m=>m.label),['主食','荤菜','素菜','汤品'])
      const id=replaceFirst(p,key)
      assert.deepEqual(sets.changes(p.original,p.working),[key])
      assert.deepEqual(rowIds(p.data.rows),before)
      p.confirmSet()
      assert.equal(p.data.sheet,'')
      const after=rowIds(p.data.rows)
      const expected=before.map(r=>r.slice())
      expected[idx][sets.categories.findIndex(c=>c.key===key)]=id
      assert.deepEqual(after,expected)
      p.jump()
      p.jump()
      assert.deepEqual(rowIds(p.data.rows),expected)
      p.swap(event({slot}))
      p.resetSet()
      assert.deepEqual(rowIds(p.data.rows),expected)
      p.confirmSet()
      assert.deepEqual(rowIds(p.data.rows),before)
      assert(!p.data.rows[idx].locked)
    }
  })
}
test('选菜时先看候选做法再返回，连续换两道，撤销一道，关闭不写入',()=>{
  const p=page()
  const before=rowIds(p.data.rows)
  p.swap(event({slot:'lunch'}))
  replaceFirst(p,'soup')
  p.openCourse(event({key:'veg'}))
  const id=p.data.replacements[0].id
  p.courseDetail(event({id}))
  assert.equal(p.data.detailMeal.id,id)
  p.close()
  assert.equal(p.data.sheet,'course')
  p.useDish(event({id}))
  assert.equal(p.data.changedCount,2)
  p.undoCourse(event({key:'soup'}))
  assert.deepEqual(sets.changes(p.original,p.working),['veg'])
  p.courseDetail(event({key:'veg'}))
  assert.equal(p.data.detailMeal.id,id)
  p.close()
  assert.equal(p.data.sheet,'set')
  p.close()
  assert.deepEqual(rowIds(p.data.rows),before)
  assert.deepEqual(p.profile.choices,{})
})
test('排除所有荤菜时保留另三类，没有替代项时不提供换菜',()=>{
  const p=page()
  p.profile.exclude=['鸡蛋','牛肉','猪肉','鸡肉','鱼类','虾类']
  p.refresh()
  p.swap(event({slot:'lunch'}))
  assert.equal(p.data.courseCount,3)
  assert.equal(p.data.courseRows[1].meal,null)
  assert(!p.data.courseRows[1].canSwap)
  p.openCourse(event({key:'meat'}))
  assert.equal(p.data.sheet,'set')
  p.confirmSet()
  assert(p.data.rows[1].meals.every(m=>m.course!=='meat'))
})
test('已确认套餐复核新增忌口，只移除冲突项，复制包含各道食材与步骤',()=>{
  const p=page()
  const click=event({slot:'lunch'})
  p.swap(click)
  p.confirmSet()
  const rows=p.data.rows[1].meals
  const blocked=rows[1].protein
  p.profile.exclude=[blocked]
  p.refresh()
  const kept=p.data.rows[1].meals
  for(const m of rows.filter(m=>!m.tags.includes(blocked)))assert(kept.some(k=>k.id===m.id))
  assert(kept.every(m=>!m.tags.includes(blocked)))
  p.detail(click)
  let copied=''
  wx.showModal=o=>o.success({confirm:true})
  wx.setClipboardData=o=>{copied=o.data}
  p.copy()
  assert.equal(copied,kept.map(copyText).join('\n\n'))
})
test('早餐及加餐继续允许多选、取消和恢复',()=>{
  for(const slot of ['breakfast','snack']){
    const p=page(),click=event({slot})
    p.swap(click)
    assert.equal(p.data.sheet,'swap')
    p.choose(event({index:1}))
    p.more()
    assert.equal(p.data.selectedCount,2)
    p.optionDetail(event({index:1}))
    p.close()
    p.confirm()
    assert.equal(p.data.rows.find(m=>m.slot===slot).meals.length,2)
    p.swap(click)
    p.unlock()
    assert.equal(p.data.rows.find(m=>m.slot===slot).meals.length,1)
  }
})
test('搜索城市、拒绝定位、关闭后不采纳旧请求，不再有手填天气入口',async()=>{
  const p=page()
  p.openCity()
  p.search({detail:{value:'上海市'}})
  assert.deepEqual(p.data.cities,['上海'])
  assert.equal(p.applyManual,undefined)
  let request
  wx.request=o=>{request=o}
  wx.showModal=o=>o.success({confirm:true})
  p.pickCity(event({city:'上海'}))
  p.close()
  request.success({statusCode:200,data:readings(Date.now())})
  await Promise.resolve()
  assert.equal(p.data.weatherText,'选择城市')
})
const {pictureKey,resolvePicture}=require('../miniprogram/recipes/pictures')
test('每份配餐都有图，32 个午晚餐单菜独立配图，早餐按做法与蔬菜分组',()=>{
  const single=catalog.filter(m=>m.course)
  assert.equal(single.length,32)
  assert.equal(new Set(single.map(pictureKey)).size,32)
  assert.equal(new Set(catalog.map(pictureKey)).size,59)
  assert(catalog.every(m=>pictureKey(m)))
  assert.equal(pictureKey({id:'vermicelli-tofu-carrot'}),'vermicelli-carrot')
  assert.equal(pictureKey({id:'porridge-chicken-carrot'}),'porridge-carrot')
  assert.equal(pictureKey({id:'soup-pork-banana'}),'')
  assert.equal(pictureKey({id:'set-../other'}),'')
})
test('配图优先使用已发布图，失败回退缩略图，两张失败后不重试',()=>{
  const m={id:'set-meat-chicken',cover:'https://example.org/images/chicken.png'}
  const local={[m.id]:'/dishes/'+m.id+'.png'},bad=new Set()
  assert.equal(resolvePicture(m,local,bad),m.cover)
  bad.add(m.cover)
  assert.equal(resolvePicture(m,local,bad),local[m.id])
  assert.equal(resolvePicture(m,Object.create(local),bad),'')
  bad.add(local[m.id])
  assert.equal(resolvePicture(m,local,bad),'')
})
test('主菜替换、详情换菜和返回整餐时配图跟随当前菜，撤销恢复同一张图',()=>{
  const p=page(),target=event({slot:'lunch'})
  const first=p.data.rows[1].art
  p.swap(target)
  assert.equal(p.data.courseRows[1].art,first)
  p.openCourse(event({key:'meat'}))
  const next=p.data.replacements[0]
  assert.notEqual(next.art,first)
  p.courseDetail(event({id:next.id}))
  assert.equal(p.data.detailArt,next.art)
  p.close()
  p.useDish(event({id:next.id}))
  assert.equal(p.data.courseRows[1].art,next.art)
  p.undoCourse(event({key:'meat'}))
  assert.equal(p.data.courseRows[1].art,first)
  replaceFirst(p,'meat')
  p.confirmSet()
  assert.equal(p.data.rows[1].art,next.art)
  p.detail(target)
  assert.equal(p.data.detailArt,next.art)
  for(let index=0;index<4;index++){
    p.switchRecipe(event({index}))
    assert.equal(p.data.detailArt,p.data.detailTabs[index].art)
    assert.equal(p.data.detailArt,'/plates/'+p.data.detailMeal.id+'.png')
  }
})
test('当前菜图片加载失败后仍能看做法，其他菜保持原图',()=>{
  const p=page()
  p.detail(event({slot:'dinner'}))
  const keep=p.data.detailTabs[0].art
  const id=p.data.detailMeal.id
  p.coverError(event({id,src:p.data.detailArt}))
  assert.equal(p.data.detailArt,'')
  assert(p.data.detailMeal.steps.length)
  assert.equal(p.data.detailTabs[0].art,keep)
  assert.equal(p.data.rows[2].art,'')
})

test('我的 · 设置草稿与原始数据隔离，日期跨年、忌口与偏好摘要',()=>{
  const ui=require('../miniprogram/pages/today/profile')
  const start={start:'2025-12-30',exclude:['鸡蛋','鸡蛋'],prefer:['鸡蛋','猪肉'],choices:{today:[]}}
  const draft=ui.createDraft(start)
  assert.deepEqual(draft,{start:'2025-12-30',quick:false,exclude:['鸡蛋'],prefer:['猪肉']})
  assert.equal(ui.chooseIngredient(draft,'prefer','鸡蛋',foods),null)
  assert.equal(ui.chooseIngredient(draft,'exclude','其他',foods),null)
  const next=ui.chooseIngredient(draft,'exclude','猪肉',foods)
  assert.deepEqual(next.prefer,[])
  assert.deepEqual(draft.prefer,['猪肉'])
  assert.deepEqual(start.exclude,['鸡蛋','鸡蛋'])
  assert.deepEqual(ui.profileSummary(next,'2026-01-01'),{startLabel:'2025年12月30日',excludeLabel:'鸡蛋等 2 种',preferLabel:'不限'})
  assert.equal(ui.profileSummary(start,'2025-12-31').startLabel,'12月30日')
})
test('我的 · 进入设置按真实今天计算天数，二级返回丢弃草稿，首页保留查看的日期',()=>{
  const p=page()
  p.profile.start=dateAt(Date.now(),-7)
  p.jump()
  const tomorrow=p.data.date
  assert.equal(p.data.day,9)
  p.settings()
  assert.equal(p.data.mineDay,8)
  p.mineItem(event({key:'start'}))
  p.clearDate()
  p.mineBack()
  assert.equal(p.data.sheet,'settings')
  assert.equal(p.data.panel,'')
  assert.equal(p.data.mineDay,8)
  p.mineItem(event({key:'exclude'}))
  p.pick(event({key:'番茄',kind:'exclude'}))
  p.close()
  assert.deepEqual(p.profile.exclude,[])
  p.mineBack()
  assert.equal(p.data.sheet,'')
  assert.equal(p.data.date,tomorrow)
  assert.equal(p.data.day,9)
})
test('我的 · 保存后仍在个人页，食材分组完整，忌口覆盖偏好，快手菜和日期立即更新',()=>{
  const p=page()
  p.settings()
  p.mineItem(event({key:'prefer'}))
  const offered=p.data.filters.flatMap(g=>g.rows.map(r=>r.name)).sort()
  assert.deepEqual(offered,require('../miniprogram/pages/today/menu').foods.slice().sort())
  assert(foods.concat('鱼类','虾类','燕麦片').every(n=>offered.includes(n)))
  p.pick(event({key:'牛肉',kind:'prefer'}))
  p.confirmMine()
  assert.equal(p.data.panel,'')
  assert.equal(p.data.sheet,'settings')
  assert.deepEqual(p.ctx.prefer,['牛肉'])
  p.mineItem(event({key:'exclude'}))
  p.pick(event({key:'牛肉',kind:'exclude'}))
  p.confirmMine()
  assert.deepEqual(p.ctx.prefer,[])
  assert.deepEqual(p.ctx.exclude,['牛肉'])
  p.mineItem(event({key:'quick'}))
  assert.equal(p.ctx.quick,true)
  p.mineItem(event({key:'start'}))
  p.dateChange({detail:{value:dateAt(Date.now(),-11)}})
  p.confirmMine()
  assert.equal(p.data.mineDay,12)
  assert.equal(p.data.day,12)
  p.record()
  p.close()
  assert.equal(p.data.sheet,'settings')
  p.mineToday()
  assert.equal(p.data.sheet,'')
})
test('我的 · 本机保存失败不误报，取消和返回均不清除，明确确认后才清除',()=>{
  const p=page()
  let stored,ask
  wx.setStorageSync=()=>{throw Error('full')}
  wx.removeStorageSync=()=>{stored=null}
  wx.showModal=o=>{ask=o.success}
  p.settings()
  p.mineItem(event({key:'storage'}))
  p.rememberChange({detail:{value:true}})
  p.confirmMine()
  assert.equal(p.data.saved,false)
  assert.equal(p.data.panel,'storage')
  wx.setStorageSync=(_,data)=>{stored=JSON.stringify(data)}
  p.confirmMine()
  assert(stored)
  p.mineItem(event({key:'storage'}))
  p.rememberChange({detail:{value:false}})
  p.confirmMine()
  ask({confirm:false})
  assert(stored)
  p.mineBack()
  assert.equal(p.data.saved,true)
  p.mineItem(event({key:'storage'}))
  p.rememberChange({detail:{value:false}})
  p.confirmMine()
  ask({confirm:true})
  assert.equal(p.data.saved,false)
  assert.equal(stored,null)
})
