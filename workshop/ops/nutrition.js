'use strict'
const $=id=>document.getElementById(id)
const lab=new URLSearchParams(location.search).get('lab')==='1'
const url=path=>path+(lab?(path.includes('?')?'&':'?')+'lab=1':'')
const e=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const opt=(k,t)=>'<option value="'+e(k)+'">'+e(t)+'</option>'
const list=items=>items.map(s=>'<li>'+e(s)+'</li>').join('')
let data,visible=[],current=location.hash.slice(1)
$('back').href=url('/')
function edit(row,tab){
  return url('/?recipe='+encodeURIComponent(row.id)+'&section='+tab)
}
async function api(){
  const res=await fetch(url('/api/nutrition'))
  const result=await res.json()
  if(!res.ok)throw Error(result.error||'服务不可用')
  return result
}
function matches(r){
  const q=$('q').value.trim().toLowerCase(),filter=$('filter').value
  return (!$('course').value||r.payload.course===$('course').value)&&
    (!filter||(filter==='priority'?r.highlights:r.issues.some(i=>i.group===filter)))&&
    (!q||[r.id,r.payload.title,...r.payload.ingredients.map(i=>i.name),...r.payload.steps,
      ...r.issues.flatMap(i=>[i.title,i.evidence,i.action])].join(' ').toLowerCase().includes(q))
}
function renderList(){
  if(!data)return
  visible=data.rows.filter(matches)
  if(!visible.some(r=>r.id===current))current=visible[0]?.id
  $('count').textContent=visible.length+' / '+data.rows.length+' 份'
  $('export').disabled=!visible.length
  $('list').innerHTML=visible.map(r=>`<button data-id="${e(r.id)}" class="row${r.id===current?' active':''}" aria-pressed="${r.id===current}">
    <img loading="lazy" alt="" src="${url('/art/'+encodeURIComponent(r.art)+'?sm=1')}">
    <div><strong>${e(r.payload.title)}</strong><small>${e(r.payload.course)} · ${e(r.issues[0]?.title||'未发现规则提示')}</small></div>
    </button>`).join('')
  $('list').scrollTop=0
  show()
}
function show(){
  const r=visible.find(r=>r.id===current)
  if(!r){$('detail').innerHTML='<p>没有匹配的菜谱，请调整筛选条件。</p>';return}
  const p=r.payload
  const high=r.issues.filter(i=>['source','conflict','recipe'].includes(i.group))
  const routine=r.issues.filter(i=>!high.includes(i))
  const card=i=>`<div class="issue"><strong>${e(i.title)}</strong>
    <small>${e(data.categories[i.group])} · ${e(i.evidence)}</small><p>${e(i.action)}</p></div>`
  $('detail').innerHTML=`<span class="tag">${e(p.course)}</span><span class="tag">工作稿 v${r.revision} · ${e(r.phase)}</span>
    <h2>${e(p.title)}</h2><small>${e(r.id)} · ${e(p.method)}</small>
    <p>${p.ingredients.map(i=>e(i.name)+' '+e(i.amount)).join('　')}</p>
    <details><summary>查看做法 · ${p.steps.length} 步</summary><ol>${list(p.steps)}</ol></details>
    <h3>离线规则 · 优先核对</h3>
    ${high.map(card).join('')||'<div class="note">未命中优先规则，仍需核对材料。</div>'}
    <div class="actions"><a class="primary" href="${edit(r,'foods')}">核对食材用料 →</a>
    <a class="back" href="${edit(r,'proof')}">试做与授权 →</a></div>
    <details class="routine" ${!high.length||routine.some(i=>i.group===$('filter').value)?'open':''}>
      <summary>称量、忌口和复核材料 · ${routine.length} 项</summary>${routine.map(card).join('')}</details>`
}
async function refresh(){
  if($('refresh').disabled)return
  $('refresh').disabled=$('export').disabled=true
  $('status').textContent='正在检查工作稿…'
  data=null
  $('detail').textContent='正在载入…'
  $('list').textContent=$('stats').textContent=$('count').textContent=''
  try{
    const course=$('course').value,filter=$('filter').value
    data=await api()
    const {total,priority,byGroup:g}=data.summary
    $('status').textContent=(lab?'演练区':'工作区')+' · '+data.day+' · 仅离线规则'
    $('stats').innerHTML=[['工作稿',total],['优先核对',priority],['候选规格差异',g.conflict],['原料来源待查',g.source]].map(([k,n])=>'<div><small>'+k+'</small><strong>'+n+' 份</strong></div>').join('')
    $('course').innerHTML=opt('','全部类别')+[...new Set(data.rows.map(r=>r.payload.course))].map(k=>opt(k,k)).join('')
    $('filter').innerHTML=opt('','全部检查项')+opt('priority','优先核对 · '+priority)+Object.entries(data.categories).map(([k,t])=>opt(k,t+' · '+g[k])).join('')
    if([...$('course').options].some(o=>o.value===course))$('course').value=course
    $('filter').value=filter
    renderList()
    $('list').querySelector('.active')?.scrollIntoView({block:'nearest'})
  }catch(err){$('status').textContent='载入失败';$('detail').textContent=err.message+'，请刷新重试。'}
  finally{$('refresh').disabled=false}
}
$('export').onclick=()=>{
  if(!data||!visible.length)return
  const file={day:data.day,lab,version:data.version,scope:'当前筛选的工作稿及离线提示，不含签核',rows:visible}
  const href=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:'application/json'}))
  const a=document.createElement('a')
  a.href=href;a.download=(lab?'演练区':'工作区')+'-离线审校-'+data.day+'.json'
  a.click();setTimeout(()=>URL.revokeObjectURL(href),3000)
}
$('list').onclick=event=>{
  const row=event.target.closest('[data-id]')
  if(!row)return
  current=row.dataset.id
  for(const b of $('list').children){
    b.classList.toggle('active',b===row)
    b.setAttribute('aria-pressed',String(b===row))
  }
  history.replaceState(null,'','#'+encodeURIComponent(current))
  show()
  if(innerWidth<=820)$('detail').scrollIntoView({block:'start'})
}
$('q').oninput=$('filter').onchange=$('course').onchange=renderList
$('refresh').onclick=refresh
refresh()
