'use strict'
const {prepareHousehold}=require('./family')
const {courseNames,category}=require('./engine')
const {initial,scenarios,cupboard}=require('./households')
const {hot,cold}=require('./cases')
const {reasons}=require('./feedback')
const season=!!payload.comparison
const api=prepareHousehold(payload.catalog,season?require('./structure').structure(payload.catalog):null)
const slots={breakfast:'早餐',lunch:'午餐',dinner:'晚餐',snack:'加餐'}
const $=key=>document.getElementById(key)
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const btn=(action,label,key='',cls='')=>'<button data-click="'+action+'" data-key="'+esc(key)+'" class="'+cls+'">'+esc(label)+'</button>'
const opts=(values,selected)=>Object.entries(values).map(([k,label])=>'<option value="'+esc(k)+'" '+(String(selected)===k?'selected':'')+'>'+esc(label)+'</option>').join('')
const tick=(id,text,checked)=>'<label><input type="checkbox" id="'+id+'" '+(checked?'checked':'')+'>'+text+'</label>'
const image=m=>payload.images[m.art]?'<img alt="" src="'+payload.images[m.art]+'">':'<span class="placeholder">'+courseNames[m.course]+'</span>'
const title=id=>payload.catalog.find(m=>m.id===id)?.title||'未知菜品'
const describe=k=>slots[k.split('.')[0]]+(k.includes('.')?' · '+courseNames[category(k)]:'')
const key=season?'moon.p32.swap-feedback.v1':'moon.p31.swap-feedback.v1'
let feedback=[],persist=false,active=0,p,r,toastClock
const close=()=>$('popup').close()
function toast(message){
  clearTimeout(toastClock)
  $('toast').textContent=message;$('toast').hidden=false
  toastClock=setTimeout(()=>$('toast').hidden=true,3800)
}
try{
  const stored=localStorage.getItem(key)
  if(stored){
    const entries=JSON.parse(stored)
    if(!Array.isArray(entries))throw Error('invalid')
    feedback=entries.filter(e=>e&&e.confirmed===true&&Object.hasOwn(reasons,e.reason)&&typeof e.date==='string'&&typeof e.key==='string').slice(-100)
    persist=true
  }
}catch(e){toast('本机记录不可读，本次仅在页面内试算。')}
function write(){
  if(!persist)return
  try{localStorage.setItem(key,JSON.stringify(feedback))}
  catch(e){persist=false;toast('浏览器不允许保存，换菜反馈仅保留在本页。')}
}
function dialog(label,html){
  $('heading').textContent=label;$('body').innerHTML=html
  if(!$('popup').open)$('popup').showModal()
  $('popup').scrollTop=0
}
function calculate(params){
  const next={...params,feedback}
  const result=api.simulate(next)
  // Remove invalidated locks instead of reviving them on the next edit.
  next.locks=Object.fromEntries(Object.entries(next.locks||{}).filter(([k,id])=>result.picked[k]?.id===id))
  p=next;r=result;render()
}
function select(i){active=i;calculate({...scenarios[i].params})}
function dish(k){
  const m=r.picked[k]
  if(!m)return '<article class="missing"><b>'+courseNames[category(k)]+'空缺</b><small>'+esc(r.gaps.find(g=>g.key===k)?.reason)+'</small></article>'
  const need=m.details.filter(t=>m.missing.includes(t.name))
  const note=need.length?'缺 '+need[0].name+' '+need[0].missing+need[0].unit+(need.length>1?' 等 '+need.length+' 项':''):'主要食材足量'
  return '<article><span class="type">'+(m.soyMain?'豆类主菜':courseNames[m.course])+'</span><button data-click="details" data-key="'+k+'" class="dish">'+image(m)+
    '<b>'+m.title+(m.id.startsWith(season?'fast-':'extra-')?'<span class="tag">新</span>':'')+'</b><small>'+(m.locked?'已手选 · ':'')+m.method+' · '+p.people+' 人份</small></button>'+
    '<div class="reason '+(need.length?'short':'')+'">'+esc(note)+'</div><div class="opts">'+btn('details','用量与做法',k)+btn('choose','换一道',k)+'</div></article>'
}
const listFoods=()=>r.bill.filter(a=>!a.basic&&a.missing)
function render(){
  if(season)renderStructure()
  $('scenes').innerHTML=scenarios.map((s,i)=>'<button data-click="scene" data-key="'+i+'" aria-pressed="'+(active===i)+'">'+s.label+'</button>').join('')
  for(const k of ['people','burners','limit'])$(k).value=p[k]
  $('feedback').textContent='换菜记录'+(feedback.length?' · '+feedback.length:'')
  $('pantry').textContent='编辑库存 · '+p.inventory.filter(t=>t.qty>0).length+' 项'
  const temp=p.weather?p.weather.temp+'℃':'未设天气'
  $('context').innerHTML=esc(['模拟 '+p.date,p.day?'第 '+p.day+' 天':'未设天数',temp,
    p.exclude.length?'排除 '+p.exclude.join('、'):'无忌口',p.prefer?.length?'偏好 '+p.prefer.join('、'):'',
    p.snack?'':'不选加餐',Object.keys(p.locks||{}).length?'已固定 '+Object.keys(p.locks).length+' 道':''].filter(Boolean).join('　·　'))+btn('reroll','解除手选重算')
  const flags=r.warnings.map(w=>describe(w.key)+' 已取消手选，'+w.reason)
  if(r.gaps.length)flags.push('有 '+r.gaps.length+' 个位置没有符合条件的菜，已留空。用时只统计已选菜')
  if(season&&['lunch.meat','dinner.meat'].every(k=>r.picked[k]?.soyMain&&!r.choices[k].length)){
    flags.push('当前条件下只有两道豆制品主菜，每天都会重复。替代只调整菜单位置，营养成分仍需核对')
  }
  for(const slot of ['lunch','dinner']){
    const m=r.kitchen[slot]
    if(m?.over)flags.push(slots[slot]+'预计超出目标 '+m.over+' 分钟')
  }
  if(r.kitchen.lunch?.over||r.kitchen.dinner?.over)flags.push('可查看排程，核对熟食备料、灶眼和时间目标')
  $('alerts').innerHTML=flags.length?'<div class="warning">'+esc(flags.join('。'))+'。</div>':''
  $('meals').innerHTML=['lunch','dinner'].map((slot,i)=>{
    const m=r.kitchen[slot]
    const keys=['staple','meat','veg','soup'].map(t=>slot+'.'+t)
    const button=m?btn('time',(m.complete?'整餐':'已选')+'约 '+m.minutes+' 分钟　看排程 →',slot,'time '+(m.over?'late':'')):''
    return '<section class="meal"><div class="mealtitle"><h2><i>'+(i?'☾':'☼')+'</i>'+slots[slot]+'<small>'+p.people+' 人份 · '+p.burners+' 个灶眼</small></h2>'+button+'</div><div class="tiles">'+keys.map(dish).join('')+'</div></section>'
  }).join('')
  $('other').innerHTML=dish('breakfast')+(p.snack?dish('snack'):'<p>本次不选加餐</p>')
  const missing=listFoods()
  $('explanation').innerHTML='<div class="summarybar"><h2>还需准备 '+missing.length+' 项主要食材</h2>'+btn('bill','查看全天用量 →')+'</div><p>'+
    esc(missing.map(x=>x.name+' '+x.missing+x.unit).join('、')||'当前主要食材都已足量登记')+
    '</p><small>按早餐、午餐、晚餐、加餐的顺序分配同一份库存。熟食缺口按净重列出，预制时间计入对应餐。油、盐和水另列。</small>'
}
function settings(){
  const avoid=['鸡蛋','奶类','大豆','小麦','鱼类','虾类','猪肉','牛肉','鸡肉','大米','山药','蒜']
  if(season)avoid.push('荞麦面','燕麦片','玉米','鲜豌豆','红扁豆','芋头')
  dialog('日期、口味与忌口',
    '<label class="switchline">模拟日期<input type="date" id="date" required value="'+p.date+'"></label>'+
    '<label class="switchline">月子天数，0 表示未设置<input type="number" id="day" min="0" max="365" step="1" required value="'+p.day+'"></label>'+
    '<label class="switchline">天气<select id="weather">'+opts({none:'不使用',hot:'30℃ · 湿度 72%',cold:'9℃ · 湿度 56%'},p.weather===hot?'hot':p.weather===cold?'cold':'none')+'</select></label>'+
    '<label class="switchline">想吃的食材<select id="prefer">'+opts({'':'不限',...Object.fromEntries(['番茄','冬瓜','鱼类','虾类','鸡蛋','鸡肉','猪肉','牛肉','鲜香菇','大豆','玉米','南瓜'].map(n=>[n,n]))},p.prefer?.[0]||'')+'</select></label>'+
    (season?tick('soyMain','允许用豆制品替代荤菜位',!!p.soyMain):'')+
    '<h3>排除的食材组</h3><div class="checks">'+avoid.map(n=>tick('ex'+n,n,p.exclude.includes(n))).join('')+'</div>'+
    '<p>只检查已登记的食材。不能判断交叉接触或严格过敏风险。</p>'+tick('snack','保留可选加餐',p.snack)+btn('apply','应用条件','','solid'))
}
function inventory(){
  dialog('家里有多少食材？','<p>按可用净量登记，空白按 0 计算。生米不抵扣熟米饭，生鸡肉不抵扣熟鸡肉。试算不会实际扣减你的库存。</p>'+
    '<input id="find" type="search" placeholder="搜索食材，例如熟米饭" aria-label="搜索库存">'+
    '<div class="inventory">'+api.foods.slice().sort((a,b)=>Number(p.inventory.some(t=>t.name===b.name))-Number(p.inventory.some(t=>t.name===a.name))).map(f=>{
      const v=p.inventory.find(t=>t.name===f.name)?.qty||''
      return '<div class="stockrow"><label for="q'+f.name+'">'+f.name+'</label><input id="q'+f.name+'" data-name="'+f.name+'" data-unit="'+f.unit+'" type="number" min="0" max="10000000" step="1" placeholder="0" value="'+v+'"><span>'+f.unit+'</span></div>'
    }).join('')+'</div><div class="actions">'+btn('empty','全部置零','','plain')+btn('demo','示例库存','','plain')+btn('stock','更新菜单','','solid')+'</div>')
  $('find').oninput=e=>{
    for(const v of document.querySelectorAll('.stockrow'))v.hidden=!v.querySelector('input').dataset.name.includes(e.target.value.trim())
  }
}
function grid(rows,daily=false){
  return '<table><tr><th>食材</th><th>用量</th><th>可用抵扣</th><th>还缺</th></tr>'+rows.map(t=>'<tr><td>'+t.name+'</td><td>'+t.qty+t.unit+'</td><td>'+t.used+t.unit+'</td><td>'+(t.missing?t.missing+t.unit:'足量')+'</td></tr>').join('')+'</table>'+
    (daily?'<p>可用抵扣是本次实际用到的库存，剩余未使用的食材不计入缺口。</p>':'')
}
function bill(){
  const lines=r.bill.filter(m=>!m.basic).sort((a,b)=>Number(!a.missing)-Number(!b.missing))
  dialog('全天备料 · '+p.people+' 人份','<p>按每位一份原配方线性放大，未按个体营养需求调节。用量含早餐及已选加餐。</p>'+
    grid(lines,true)+'<details><summary>油、盐和水</summary>'+grid(r.bill.filter(m=>m.basic))+'</details>'+
    '<details><summary>按餐次核对分配</summary>'+lines.map(m=>'<p>'+m.name+'　'+Object.entries(m.bySlot).map(([s,n])=>slots[s]+n+m.unit).join(' · ')+'　余 '+m.left+m.unit+'</p>').join('')+'</details>'+
    btn('download','下载备料清单 TXT','','solid')+btn('inventory','调整库存','','link'))
}
function download(){
  const text=['初月 · 试做备料清单　'+p.date+'　'+p.people+' 人','',...Object.entries(slots).map(([s,t])=>t+'　'+Object.entries(r.picked).filter(([k])=>k.split('.')[0]===s).map(([,m])=>m.title).join('、')),
    ...r.gaps.map(m=>'空位　'+describe(m.key)),'','主要食材',...r.bill.filter(m=>!m.basic).map(line),'','油、盐和水',...r.bill.filter(m=>m.basic).map(line),'','均为试做估量。缺少的熟食按成品量登记。']
  function line(m){return m.name+'　需 '+m.qty+m.unit+'　库存抵扣 '+m.used+m.unit+'　缺 '+m.missing+m.unit}
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\uFEFF'+text.join('\r\n')],{type:'text/plain;charset=utf-8'}));a.download='初月-备料-'+p.date+'.txt'
  $('body').appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function timeline(slot){
  const m=r.kitchen[slot]
  dialog(slots[slot]+' · 约 '+m.minutes+' 分钟','<p>'+p.people+' 人份 · '+p.burners+' 个灶眼 · '+(p.limit?'目标 '+p.limit+' 分钟':'不设目标')+(m.over?' · 超出 '+m.over+' 分钟':'')+'</p>'+
    (m.complete?'':'<p>餐位未齐，仅列出已选菜。</p>')+
    m.timeline.map(x=>'<div class="schedule"><span>'+x.start+' – '+x.end+' 分</span><i>'+x.lane+'</i><b>'+esc(x.title)+'</b><small>'+(x.end-x.start)+' 分钟</small></div>').join('')+
    '<h3>估算口径</h3>'+m.assumptions.map(a=>'<p>'+esc(a)+'</p>').join('')+
    '<p>时间只作备餐计划，不能用来判断食物是否熟透。</p>')
}

function details(k){
  const m=r.picked[k]
  dialog(m.title,'<div class="panelhead">'+image(m)+'<p>'+describe(k)+' · '+p.people+' 人份<br>'+esc(m.reasons.join(' · '))+'</p></div>'+
    (season?'<p>本菜包含 '+esc(m.groupsUsed.join('、'))+(m.soyMain?' · 豆制品替代主菜':'')+'</p>':'')+
    '<h3>本菜用量与库存抵扣</h3>'+grid(m.details)+'<p>库存按先用先扣计算，调味料为试做估量。</p>'+
    '<h3>做法</h3><ol class="details">'+m.steps.map(t=>'<li>'+esc(t)+'</li>').join('')+'</ol>'+
    '<details><summary>查看推荐依据</summary><p>'+esc(m.reasons.join(' · '))+'。该餐总估时 '+m.mealMinutes+' 分钟。</p>'+
    '<p>库存匹配 '+m.stockPoints+' 分，换菜反馈 '+m.feedbackPoints+' 分。手选时优先保留，分数只供参考。</p>'+
    m.terms.map(t=>'<div class="score"><span>'+esc(t.reason)+'</span><b>'+t.points+'</b></div>').join('')+
    '<p>引擎还按整餐超时统一扣分，优先比较满足时间目标的组合。分值只用于排序。</p></details>'+
    btn('choose','只换这一道',k,'solid'))
}
function choose(k){
  const current=r.picked[k],items=r.choices[k]
  dialog('换一道'+courseNames[current.course],'<p>当前为「'+current.title+'」。其他菜保持不变，库存分配和整餐时间会重算。</p>'+
    items.map((m,i)=>'<button class="option" data-click="preview" data-key="'+k+'" data-i="'+i+'">'+image(m)+'<span><b>'+m.title+'</b><small>换后本餐约 '+m.mealMinutes+' 分钟'+
      (m.over?' · 超 '+m.over+' 分钟':'')+'<br>'+esc(m.missing.length?'仍缺 '+m.missing.join('、'):'主要食材齐备')+(m.feedbackPoints?' · 反馈 '+m.feedbackPoints+' 分':'')+'</small></span><em>预览</em></button>').join('')+
      (!items.length?'<p>没有其他可选项，原菜保留。</p>':''))
}
let pending=null
function preview(k,i){
  const m=r.choices[k][i],old=r.picked[k]
  pending={k,id:m.id}
  dialog('确认换菜','<div class="panelhead">'+image(m)+'<div><h3>'+old.title+' → '+m.title+'</h3><p>本餐 '+old.mealMinutes+' → '+m.mealMinutes+' 分钟</p></div></div>'+
    '<p>换后午餐约 '+m.mainMinutes.lunch+' 分钟，晚餐约 '+m.mainMinutes.dinner+' 分钟。其他菜保持不变。</p>'+
    grid(m.details)+'<label class="switchline">换菜原因<select id="reason">'+opts(reasons,'variety')+'</select></label>'+
    '<p>确认后才记录。「想换个花样」轻微降低原菜优先级，「不合口味」下调更多。缺料或赶时间不改变口味偏好。</p>'+
    '<div class="actions">'+btn('choose','返回比较',k,'plain')+btn('swap','确认替换',k,'solid')+'</div>')
}
function log(){
  dialog('换菜记录',tick('remember','只在本机保存换菜反馈',persist)+
    '<p>默认仅本页有效。记录使用模拟日期，口味影响逐日减弱，第 7 天后归零。不会自动变成忌口。关闭保存会清除浏览器内的副本。</p>'+
    (feedback.length?feedback.slice().reverse().map(e=>'<div class="markrow"><div><b>'+esc(title(e.from))+' → '+esc(title(e.to))+'</b><p>'+esc(e.date)+' · '+esc(reasons[e.reason])+'</p></div></div>').join(''):'<p>暂无记录。打开任意一道菜的「换一道」，确认后会显示在这里。</p>')+
    btn('reset','清空反馈并重算','','solid'))
  $('remember').onchange=e=>{
    persist=e.target.checked
    if(persist)write()
    else try{localStorage.removeItem(key)}catch(_){toast('未能清除浏览器中的副本')}
    e.target.checked=persist
  }
}
function handle(d){
  const k=d.key
  switch(d.click){
    case 'structure':showStructure();break
    case 'compare':showComparison();break
    case 'close':close();break
    case 'scene':select(Number(k));break
    case 'reroll':active=-1;calculate({...p,locks:{}});break
    case 'time':timeline(k);break
    case 'details':details(k);break
    case 'inventory':inventory();break
    case 'more':settings();break
    case 'apply':{
      if(!$('date').reportValidity()||!$('day').reportValidity())return
      const exclude=Array.from(document.querySelectorAll('.checks input:checked'),el=>el.id.slice(2))
      const prefer=$('prefer').value
      active=-1
      calculate({...p,day:+$('day').value,date:$('date').value,weather:({hot,cold})[$('weather').value]||null,
        prefer:prefer?[prefer]:[],exclude,soyMain:season&&$('soyMain').checked,snack:$('snack').checked,locks:p.date===$('date').value?p.locks:{}})
      close();break
    }
    case 'bill':bill();break
    case 'download':download();break
    case 'demo':case 'empty':
      for(const el of document.querySelectorAll('[data-name]'))el.value=d.click==='empty'?'':cupboard.find(a=>a.name===el.dataset.name)?.qty||''
      break
    case 'stock':{
      const list=[]
      for(const el of document.querySelectorAll('[data-name]')){
        if(!el.checkValidity()){
          $('find').value='';$('find').oninput({target:$('find')});el.reportValidity();return
        }
        if(+el.value)list.push({name:el.dataset.name,qty:+el.value,unit:el.dataset.unit})
      }
      active=-1;calculate({...p,inventory:list});close();break
    }
    case 'choose':choose(k);break
    case 'preview':preview(k,Number(d.i));break
    case 'swap':{
      const answer=api.swap(p,r,k,pending.id,$('reason').value)
      p=answer.params;r=answer.next;feedback=p.feedback
      pending=null;active=-1;close();render();write();toast('只替换了这一道，已更新备料和用时。');break
    }
    case 'log':log();break
    case 'reset':
      if(feedback.length&&!confirm('清空本机和本页的换菜反馈，并解除本次手选？'))return
      feedback=[];write();active=-1;calculate({...p,locks:{}});close();break
  }
}
document.addEventListener('click',e=>{
  const node=e.target.closest('[data-click]')
  if(node)try{handle(node.dataset)}catch(err){alert(err.message)}
})
$('people').innerHTML=opts(Object.fromEntries(Array.from({length:8},(_,i)=>[i+1,(i+1)+' 人'])),2)
$('limit').innerHTML=opts(Object.fromEntries([0,25,30,35,40,45,50,55,60,75,90,120].map(v=>[v,v?v+' 分钟':'不限'])),55)
for(const key of ['people','burners','limit'])$(key).onchange=e=>{
  active=-1;calculate({...p,[key]:+e.target.value})
}
select(0)
