'use strict'
const $=id=>document.getElementById(id)
const lab=new URLSearchParams(location.search).get('lab')==='1'
const url=path=>path+(lab?(path.includes('?')?'&':'?')+'lab=1':'')
const e=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const opt=(k,t)=>'<option value="'+e(k)+'">'+e(t)+'</option>'
const list=items=>items.map(s=>'<li>'+e(s)+'</li>').join('')
let data,visible=[],current=location.hash.slice(1),busy=false
const answers=new Map()
$('back').href=url('/')
function edit(row,tab){
  return url('/?recipe='+encodeURIComponent(row.id)+'&section='+tab)
}
async function api(suffix='',input){
  const res=await fetch(url('/api/nutrition'+suffix),!input?{}:{
    method:'POST',headers:{'Content-Type':'application/json','X-Moon-Desk':'1'},body:JSON.stringify(input)})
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
    <h3>AI 辅助提问</h3><div id="assistant"></div>
    <details class="routine" ${!high.length||routine.some(i=>i.group===$('filter').value)?'open':''}>
      <summary>称量、忌口和复核材料 · ${routine.length} 项</summary>${routine.map(card).join('')}</details>`
  assistant(r)
}
function assistant(r){
  const local=data.ai==='local'
  const result=answers.get(r.token)
  $('assistant').innerHTML=`<div class="note">${local?'已配置本机接口，确认后向本机推理服务发送下列内容。请核对模型服务的数据处理设置。':'未启用真实模型。演示仅用第一步做接口回显示例，不作 AI 判断。'}
    <details><summary>请求预览 · 仅本份配方</summary><pre>${e(JSON.stringify(r.payload,null,2))}</pre></details></div>
    <div class="actions"><button id="demo" ${busy?'disabled':''}>接口演示</button>
    ${local?'<button class="primary" id="local" '+(busy?'disabled':'')+'>请求本机模型</button>':''}</div>
    <div role="status">${result?.error?'<div class="alert">'+e(result.error)+'</div>':
    result?`<b>${result.mode==='demo'?'模拟回包 · 非模型结论':'本机模型提出的核对问题'}</b>
    ${result.issues.map(i=>`<div class="note">第 ${i.step} 步 · ${e(i.quote)}<br>${e(i.question)}</div>`).join('')||'<p>模型未提出问题，仍需人工核对。</p>'}`:
    busy?'正在核对工作稿，请稍候…':''}</div>`
  $('demo').onclick=()=>ask(r,'demo')
  if(local)$('local').onclick=()=>{
    if(confirm('请先确认本机模型不会转发数据，配方内不含私人资料。现在发送预览中的配方？'))ask(r,'local')
  }
}
async function ask(r,mode){
  if(busy)return
  busy=true
  $('refresh').disabled=true
  answers.delete(r.token)
  assistant(r)
  try{
    const result=await api('/assist',{id:r.id,token:r.token,mode})
    if(result.token!==r.token||result.id!==r.id||result.mode!==mode)throw Error('版本不一致，请刷新')
    answers.set(r.token,result)
  }catch(err){answers.set(r.token,{error:err.message})}
  finally{
    busy=false
    $('refresh').disabled=false
    const selected=visible.find(row=>row.id===current)
    if(selected)assistant(selected)
  }
}
async function refresh(){
  if(busy)return
  $('refresh').disabled=$('export').disabled=true
  $('status').textContent='正在检查工作稿…'
  answers.clear()
  data=null
  $('detail').textContent='正在载入…'
  $('list').textContent=$('stats').textContent=$('count').textContent=''
  try{
    const course=$('course').value,filter=$('filter').value
    data=await api()
    const {total,priority,byGroup:g}=data.summary
    $('status').textContent=(lab?'演练区':'工作区')+' · '+data.day+' · '+(data.ai==='local'?'本机模型已配置':'仅离线规则')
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
  const file={day:data.day,lab,version:data.version,scope:'当前筛选的工作稿及离线提示，未含 AI 意见或签核',rows:visible}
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
