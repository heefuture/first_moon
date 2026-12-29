'use strict'
const {createSimulator,replace,courseNames,category,courses}=require('./engine')
const {makeCases,hot,cold,base,supplies}=require('./cases')
const sim=createSimulator(payload.pilot),scenes=makeCases(sim),$=id=>document.getElementById(id)
const baseline=sim(base)
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const image=m=>payload.images[m.art]?'<img alt="" src="'+payload.images[m.art]+'">':'<span class="placeholder">'+courseNames[m.course]+'</span>'
const title=id=>payload.pilot.find(m=>m.id===id)?.title||id
let current=0,params,result,edits=[]
function openPanel(name,body){
  $('heading').textContent=name;$('body').innerHTML=body
  if(!$('popup').open)$('popup').showModal()
  $('popup').scrollTop=0
}
function begin(i){
  current=i;params=scenes[i].params;result=sim(params);edits=[];paint()
}
function tile(key){
  const m=result.picked[key],old=baseline.picked[key]
  if(!m)return '<article class="missing"><span>'+courseNames[category(key)]+'</span><b>暂时空缺</b><small>'+esc(result.gaps.find(g=>g.key===key)?.reason)+'</small></article>'
  const changed=old&&old.id!==m.id
  const detail=changed?'原选 · '+old.title:m.reasons[0]
  return '<article class="'+(changed?'changed':'')+'"><span class="type">'+courseNames[m.course]+'</span>'+
    '<button class="dish" data-show="'+key+'">'+image(m)+'<b>'+esc(m.title)+'</b><small>'+esc(m.method)+' · 约 '+m.minutes+' 分钟</small></button>'+
    '<div class="reason">'+esc(detail)+'</div><div class="opts"><button data-show="'+key+'">看依据</button><button data-swap="'+key+'">换一道</button></div></article>'
}
function paint(){
  const s=scenes[current],p=params,w=p.weather
  $('scenes').innerHTML=scenes.map((c,i)=>'<button data-scene="'+i+'" aria-pressed="'+(i===current)+'">'+c.label+'</button>').join('')
  const all=Object.values(result.picked),soft=all.filter(m=>m.soft).length,fresh=all.filter(m=>m.climate==='fresh').length
  const delta=all.filter(m=>baseline.picked[m.key]?.id!==m.id).length
  const facts=['模拟 '+p.date,p.day?'第 '+p.day+' 天':'未设置天数',w?w.temp+'℃ · 湿度 '+w.humidity+'%':'无天气输入']
  const note=[p.quick?'单道估时 ≤ 20 分钟，已检查预备食材':'',p.exclude?.length?'排除 '+p.exclude.join('、'):'',
    p.prefer?.length?'偏好 '+p.prefer.join('、'):'',p.pantry?.length?'已有 '+p.pantry.join('、'):'',
    p.history?'近期模拟确认 '+p.history.flatMap(t=>t.ids.map(title)).join('、'):'',...result.warnings.map(x=>x.reason),...edits].filter(Boolean)
  $('intro').innerHTML='<div class="introline"><div><div class="meta">'+esc(facts.join('　·　'))+'</div><h2>'+esc(current<0?'自选条件':s.label)+'</h2><p>'+esc(s?.note||'按当前条件重新计算当天菜单。')+'</p></div>'+
    '<div class="metrics"><div><b>'+soft+'</b>软烂</div><div><b>'+fresh+'</b>清爽</div><div><b>'+(all.length-fresh)+'</b>温热</div></div></div>'+
    (note.length?'<p class="notes">'+esc(note.join('　/　'))+'</p>':'')+
    (current!==0||edits.length?'<div class="diff">与日常轮换相比，换了 '+delta+' 道'+(result.gaps.length?'，空缺 '+result.gaps.length+' 道':'')+(p.snack===false?'，未选加餐':'')+'。<button data-reset>恢复场景</button></div>':'')
  $('menu').innerHTML=['lunch','dinner'].map((slot,i)=>'<section class="meal"><h2><i>'+(i?'☾':'☼')+'</i>'+(i?'晚餐':'午餐')+'<small>主食、荤菜、素菜、汤品各一道</small></h2><div class="tiles">'+courses.map(c=>tile(slot+'.'+c)).join('')+'</div></section>').join('')+
    '<section class="ends">'+tile('breakfast')+(p.snack===false?'<p>本次未选加餐</p>':tile('snack'))+'</section>'
  const ready=[...new Set(all.flatMap(m=>m.needs))]
  $('notice').innerHTML=(p.pantry?.length?'<p><b>还需核对或准备　</b>'+esc(result.need.join('、')||'主要食材均有登记')+'。库存按名称匹配，未核数量及油盐。</p>':'')+
    '<p><b>备料说明　</b>'+(ready.length?'菜单中使用'+esc(ready.join('、'))+'。':'')+'时间为单道原估值，不含预先煮熟食材的时间，不能代表整桌用时。软烂和口味均为试用标签。</p>'
}
function explain(k){
  const m=result.picked[k]
  const alt=result.choices[k][0]
  const terms=entry=>entry.terms.map(t=>'<div class="score"><span>'+esc(t.reason)+'</span><b>'+(t.points>0?'+':'')+t.points+'</b></div>').join('')
  const net=entry=>entry.terms.reduce((s,t)=>s+t.points,0)
  const blocked=result.rejections[k]
  openPanel(m.title,'<div class="panelhead">'+image(m)+'<p>'+esc([courseNames[m.course],m.method,m.soft?'偏软烂':'常规口感',m.climate==='warm'?'温热':'清爽'].join(' · '))+'<br>'+esc(m.main.join('、'))+'</p></div>'+
    '<h3>为什么选它</h3>'+(m.locked?'<p>用户已手选这道菜，仍通过当前筛选。</p>':'<p>'+esc(m.reasons.join(' · '))+'</p>'+terms(m)+
      (alt?'<h3>如果只换成「'+esc(alt.title)+'」</h3>'+terms(alt)+'<p>其余菜不动，当前菜与此备选的搭配分分别为 '+net(m)+' 和 '+net(alt)+'。</p>':'')+
      '<p>分数只用于轮换和搭配。食材与做法重合按每对菜扣一次，另有不到 1 分的稳定排序项。分数不代表营养价值。</p>')+
    (m.shared.length?'<p>本餐还有其他菜用到 '+esc(m.shared.join('、'))+'。</p>':'')+
    (params.pantry?.length&&m.missing.length?'<p>库存中还未勾选 '+esc(m.missing.join('、'))+'。</p>':'')+
    (m.needs.length?'<p>需要事先准备 '+esc(m.needs.join('、'))+'</p>':'')+
    (params.quick?'<p>满足当前单道估时条件。</p>':'')+
    '<h3>同类筛选</h3><p>另有 '+result.choices[k].length+' 道可换。同日已用菜不重复列出。</p>'+
    blocked.map(x=>'<p>'+esc(x.title)+' · '+esc(x.reason)+'</p>').join('')+'<button class="solid" data-swap="'+k+'">只换这一道</button>')
}
function choose(k){
  const items=result.choices[k]
  openPanel('换一道'+courseNames[category(k)],'<p>只换「'+esc(result.picked[k].title)+'」，当天其他菜保持不变。</p>'+
    (items.map((m,i)=>'<button class="option" data-select="'+k+'" data-n="'+i+'">'+image(m)+'<span><b>'+esc(m.title)+'</b><small>'+esc(m.reasons.join(' · '))+' · 约 '+m.minutes+' 分钟</small></span><em>选这道</em></button>').join('')||'<p>当前条件没有剩余候选，已保留原菜。</p>'))
}
function custom(){
  const p=params,weather=p.weather?.temp
  const check=(id,text,yes)=>'<label><input type="checkbox" id="'+id+'" '+(yes?'checked':'')+'>'+text+'</label>'
  openPanel('试试其他条件','<p>重新试算将清除手选和模拟历史。所有条件只在本页使用。</p>'+
    '<label>月子天数　<input type="number" id="day" min="0" max="365" value="'+p.day+'">　0 为未设置</label>'+
    '<label>口味对照　<select id="weather"><option>不使用天气</option><option '+(weather===30?'selected':'')+'>炎热 · 30℃</option><option '+(weather===9?'selected':'')+'>寒冷 · 9℃</option></select></label>'+
    '<h3>排除这些食材组</h3><div class="checks">'+['鸡蛋','牛肉','鸡肉','猪肉','大豆','奶类','小麦','大米'].map(x=>check('ex'+x,x,p.exclude?.includes(x)||x==='鸡蛋'&&p.exclude?.includes('蛋类'))).join('')+'</div>'+
    '<h3>其他条件</h3>'+check('quick','单道估时 20 分钟以内',p.quick)+check('tomato','偏好番茄',p.prefer?.includes('番茄'))+
    check('stock','使用模拟库存',p.pantry?.length)+'<p>'+supplies.join('、')+'</p>'+check('snack','保留可选加餐',p.snack!==false)+
    '<button class="solid" data-apply>重新试算</button>')
}
document.addEventListener('click',e=>{
  const t=e.target.closest('button')
  if(!t)return
  const d=t.dataset
  if('scene'in d)begin(+d.scene)
  if('reset'in d)begin(Math.max(0,current))
  if(d.show)explain(d.show)
  if(d.swap)choose(d.swap)
  if('close'in d)$('popup').close()
  if(d.select){
    const key=d.select,target=result.choices[key][+d.n]
    const fresh=replace(sim,params,result,key,target.id)
    edits.push(result.picked[key].title+' → '+target.title)
    result=fresh.next;params=fresh.params;$('popup').close();paint()
  }
  if('apply'in d){
    if(!$('day').reportValidity())return
    current=-1;edits=[]
    params={...base,day:+$('day').value,weather:[null,hot,cold][$('weather').selectedIndex],
      exclude:Array.from(document.querySelectorAll('.checks input:checked'),t=>t.id.slice(2)),
      pantry:$('stock').checked?supplies:[],prefer:$('tomato').checked?['番茄']:[],quick:$('quick').checked,snack:$('snack').checked}
    result=sim(params);$('popup').close();paint()
  }
})
$('custom').onclick=custom
const stats=payload.stats.map(({title,legacy:l,current:c})=>'<tr><td>'+title+'</td><td>'+l.distinct+' → '+c.distinct+'</td><td>'+l.count+' → '+c.count+'</td><td>'+l.streak+' → '+c.streak+'</td><td>'+c.full+'/84</td></tr>').join('')
$('table').innerHTML='<div class="scroll"><table><tr><th>旧版 → P3</th><th>不同套餐数</th><th>单菜最高次数</th><th>最长连续天数</th><th>四类齐全</th></tr>'+stats+'</table></div><p>连续天数按同一菜品在午、晚餐任一出现计算。各组 336 个午晚餐位置都有备选。未采用确认历史，天气为模拟值。</p>'+
  '<details><summary>查看快手菜、忌口和无解场景</summary>'+payload.limits.map(({title,current:c})=>'<p>'+title+'　'+c.full+' / 84 餐完整，'+c.filled+' / 336 个位置有菜，'+c.alternatives+' 个位置可换。</p>').join('')+'</details>'
begin(0)
