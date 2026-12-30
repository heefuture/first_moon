'use strict'
const $=q=>document.querySelector(q)
const lab=new URLSearchParams(location.search).get('lab')==='1'
const url=u=>u+(lab?(u.includes('?')?'&':'?')+'lab=1':'')
const courses={breakfast:'早餐',staple:'主食',meat:'荤菜',veg:'素菜',soup:'汤品',snack:'加餐'}
const nutrients={kcal:'能量 kcal',protein:'蛋白质 g',fat:'脂肪 g',carbs:'碳水化合物 g',fiber:'膳食纤维 g',sodium:'钠 mg',calcium:'钙 mg',iron:'铁 mg'}
const icons={
 book:'M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20',
 check:'M8 5H5V21H19V5H16M9 3H15V7H9ZM8 14L11 17L16 11',
 image:'M3 4H21V20H3ZM3 16L9 10L14 15L17 12L21 16M15 8h.2',
 history:'M4 5V10H9M4 10A8.5 8.5 0 1 1 4 16M12 8V13L15 15',
 plus:'M5 12H19M12 5V19',back:'M20 12H4M11 5L4 12L11 19',arrow:'M6 18L18 6M7 6H18V17',
 search:'M16 16L21 21M18 10.5A7.5 7.5 0 1 1 3 10.5A7.5 7.5 0 1 1 18 10.5',
 edit:'M15 6L18 9M4 20L5 15L17 3Q18 2 21 6L9 18Z',
 close:'M5 5L19 19M19 5L5 19',up:'M12 17V3M6 9L12 3L18 9M4 15V21H20V15',
 down:'M12 3V17M6 11L12 17L18 11M4 15V21H20V15',
 lab:'M8 3H16M10 3V10L4 19Q3 21 6 21H18Q21 21 20 19L14 10V3M8 14H16',
 fold:'M9 5L16 12L9 19',prev:'M15 5L8 12L15 19',clock:'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12M12 7V12L15 14'
}
const svg=k=>k?`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[k]}"/></svg>`:''
const esc=v=>String(v??'').replace(/[<>&"']/g,c=>'&#'+c.charCodeAt(0)+';')
const img=(key,small=true)=>key?`<img loading="lazy" alt="" src="${url('/art/'+encodeURIComponent(key)+'?sm='+Number(small))}">`:svg('image')
const btn=(text,action,cls='',icon='',args='')=>`<button type="button" class="${cls}" data-do="${esc(action)}" ${args}>${svg(icon)}${esc(text)}</button>`
const options=(dict,choice)=>Object.entries(dict).map(([k,v])=>`<option value="${esc(k)}" ${k===choice?'selected':''}>${esc(v)}</option>`).join('')
const when=iso=>new Date(iso).toLocaleString('zh-CN',{hour12:false})
const badge=phase=>`<span class="pill ${({已发布:'green',已审:'blue',待复核:'gold',已撤回:'red',到期复审:'red'})[phase]||''}">${esc(phase)}</span>`
const empty=(title,sub='')=>`<div class="empty"><img src="/spot/branch" alt=""><h3>${title}</h3>${sub}</div>`
const titles={list:'菜谱库',review:'审校队列',versions:'版本记录',gallery:'图片库'}
const operations={publish:'发布菜谱',remove:'撤回菜谱',rollback:'回滚版本',pause:'暂停下发',resume:'恢复下发'}
let db,view=location.hash==='#versions'?'versions':'list',page=1,filter='',category='',query='',detail,tab,dirty=false,pending=false,popAction,timeout
let simulateFailure=false
const modal=$('#modal')
const rec=()=>detail.record
const row=()=>db.rows.find(r=>r.id===rec().recipeId)
const writable=()=>detail?.phase==='草稿'
const waiting=r=>['待复核','到期复审'].includes(r.phase)
function toast(text,error=false){
  clearTimeout(timeout)
  const t=$('#toast')
  if(modal.open)modal.append(t)
  else document.body.append(t)
  t.hidden=false
  t.className=error?'error':''
  t.textContent=text
  timeout=setTimeout(()=>{t.hidden=true},error?6000:3500)
}
async function api(path,body){
  const file=body instanceof File
  const response=await fetch(url('/api/'+path),body===undefined?{}:{
    method:'POST',headers:{'X-Moon-Desk':'1','Content-Type':file?(body.type||'application/octet-stream'):'application/json'},
    body:file?body:JSON.stringify(body)})
  const result=await response.json()
  if(!response.ok)throw Error(result.error||'操作未完成')
  return result
}
async function run(fn){
  if(pending)return
  pending=true
  document.body.setAttribute('aria-busy','true')
  try{await fn()}catch(e){
    const errors={STALE_GENERATION:'目录已更新，请刷新并重新预览',RECIPE_BLOCKED:'撤回记录受到保护，不能重新发布此编号',IMAGE_CONFLICT:'图片版本冲突，请使用新图',NOT_AVAILABLE:'该菜谱已不在当前目录',INVALID_ROLLBACK:'无法回滚到所选代次'}
    toast(errors[e.message]||e.message,true)
  }finally{pending=false;document.body.removeAttribute('aria-busy')}
}
function popup(title,content,label,handler,style='primary'){
  closeModal()
  popAction=handler
  modal.innerHTML=`<form><header><h2 id="modal-title">${esc(title)}</h2>${btn('','close','plain','close','aria-label="关闭"')}</header>
    <div class="body">${content}</div>${label?`<footer>${btn('取消','close')}<button class="${style}" type="submit">${label}</button></footer>`:''}</form>`
  modal.showModal()
}
function closeModal(){
  if(modal.open)modal.close()
  document.body.append($('#toast'))
  $('#toast').hidden=true
  popAction=null
}
modal.addEventListener('submit',e=>{
  e.preventDefault()
  if(popAction)run(()=>popAction(Object.fromEntries(new FormData(e.target))))
})
function shell(){
  const current=db.timeline[0]
  const review=db.rows.filter(waiting).length
  const link=lab?'/':'/?lab=1'
  const icon={list:'book',review:'check',versions:'history',gallery:'image'}
  $('#desk').innerHTML=`<aside>
    <div class="brand"><img src="/spot/moon" alt=""><div><strong>初月</strong><small>菜谱运营台</small></div></div>
    <nav>${Object.entries(titles).map(([k,title])=>`<button data-do="nav:${k}" class="${view===k?'active':''}">${svg(icon[k])}${title}${k==='review'?`<b>${review}</b>`:''}</button>`).join('')}
      <button data-do="nutrition">${svg('check')}AI 营养审校</button></nav>
    <div class="data"><small>工作台数据</small>${btn('导入草稿','import','plain','up')}
      <a href="${url('/api/export')}" download>${svg('down')}导出内审稿</a></div>
    <a class="mobile-lab" href="${link}">${lab?'返回工作区':'进入演练区'}</a>
    <div class="side-foot"><img src="/spot/tea" alt=""><strong>${lab?'独立演练区':'本机工作区'}</strong>
      <small>${lab?'使用模拟审校材料':'PostgreSQL · 本机开发'}</small><a href="${link}">${svg(lab?'back':'lab')}${lab?'返回工作区':'进入演练区'}</a></div></aside>
    <main><div class="frame">
      <div class="top"><span class="local ${lab?'sandbox':''}">${lab?'演练区':'本机工作区'}</span>
        <span class="separate">/</span><button class="plain" data-do="nav:versions">目录 R${db.generation} · ${!db.active||db.expired.length?'已暂停':'本地试用'}</button>
        <a href="${url('/today')}" target="_blank" rel="noopener">预览小程序 ${svg('arrow')}</a></div>
      ${lab?'<div class="notice">独立演练区 · 这里的图片、审校和发布记录与工作区隔离。模拟材料仅供试用。</div>':''}
      ${db.expired.length?`<div class="notice warn">本机预览已暂停，请撤回或更新过期菜谱「${esc(db.expired.join('、'))}」。</div>`:''}
      <section id="page"></section>
    </div></main>`
  if(detail)return editor()
  const subs={list:`共 ${db.rows.length} 份菜谱，试做稿须经营养与权益双重复核。`,review:'待复核和到期复审的菜谱，按最近修改时间排列。',gallery:'上传图仅保存在当前区，可在编辑菜谱时选用。',versions:`当前目录 ${esc(current.releaseId)} · ${db.expired.length?0:current.total} 份可见 · 累计撤回 ${current.blockedCount} 份`}
  const action=view==='list'?(lab?btn('生成演练稿','example','','lab'):'')+btn('新建菜谱','new','primary','plus'):
    view==='versions'?(db.active?btn('暂停下发','release:pause'):btn('恢复下发','release:resume','primary')):
    view==='gallery'?btn('上传图片','upload','primary','up'):''
  $('#page').innerHTML=`<div class="heading"><div><h1>${titles[view]}</h1><p>${subs[view]}</p></div><div class="actions">${action}</div></div><div id="content"></div>`
  if(view==='versions')return versions()
  if(view==='gallery')return gallery()
  const metrics=[['','全部菜谱','bowl'],['草稿','编辑中','pencil'],['待复核','待复核','diary'],['已发布','已发布','branch']]
  $('#content').innerHTML=`${view==='list'?`<div class="metrics">${metrics.map(([key,name,art])=>`<button data-do="filter:${key}" class="${key===filter?'picked':''}"><div>${name}<strong>${db.rows.filter(r=>!key||r.status===key).length}</strong></div><img alt="" src="/spot/${art}"></button>`).join('')}</div>`:''}
    <div class="panel table"><div class="tools"><label class="search">${svg('search')}<input type="search" id="query" value="${esc(query)}" placeholder="搜索菜名、食材或编辑编号"></label>
      <select aria-label="分类" id="category">${options({'':'全部分类',...courses},category)}</select>
      <select aria-label="状态" id="filter">${options({'':'全部状态',...(view==='list'?{草稿:'草稿',已审:'已审待发',已发布:'已发布',已回滚:'已回滚',已撤回:'已撤回'}:{}),待复核:'待复核',到期复审:'到期复审'},filter)}</select>
    </div><div id="list"></div></div>`
  table()
}
function table(){
  const data=db.rows.filter(r=>(view==='list'||waiting(r))&&(!category||category===r.course)
    &&(!filter||(filter==='已撤回'?r.withdrawn:r.status===filter))
    &&[r.title,...r.ingredients,r.editor,r.id].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const size=7,last=Math.max(1,Math.ceil(data.length/size))
  page=Math.min(last,Math.max(1,page))
  $('#list').innerHTML=data.length?`<div class="scroll"><table><thead><tr><th>菜谱名称</th><th>分类</th><th>制作耗时</th><th>工作版本</th><th>当前状态</th><th>操作</th></tr></thead>
    <tbody>${data.slice((page-1)*size,page*size).map(r=>`<tr data-do="open:${r.id}"><td><div class="dish"><div class="plate">${img(r.artKey)}</div><div><strong>${esc(r.title||'未命名菜谱')}</strong><small>${esc(r.ingredients.filter(Boolean).join(' · ')||'尚未添加用料')}</small></div></div></td>
      <td>${courses[r.course]}</td><td><span class="time">${svg('clock')}${r.minutes!=null?r.minutes+' 分钟':'待试做'}</span></td>
      <td>v${r.version}${r.withdrawn?'<small>已撤回</small>':r.released&&r.released!==r.version?`<small>在用 v${r.released}</small>`:''}</td>
      <td>${badge(r.status)}${r.phase==='待复核'?`<small>已复核 ${r.checks}/2</small>`:''}</td>
      <td>${btn(r.status==='草稿'?'编辑':r.phase==='待复核'?'审校':'查看','open:'+r.id,'plain link',r.status==='草稿'?'edit':'')}</td></tr>`).join('')}</tbody></table></div>
    <div class="pager"><span>共 ${data.length} 份</span>${btn('','prev','','prev','aria-label="上一页" '+(page===1?'disabled':''))}
      <strong>${page}</strong> / ${last} ${btn('','next','','fold','aria-label="下一页" '+(page===last?'disabled':''))}</div>`:
    empty(view==='review'?'暂无待审菜谱':'未找到菜谱',view==='review'?'提交的草稿会进入这里。':'请调整搜索条件。')
}
function failureSwitch(id){
  return lab?`<label class="failure-switch"><input id="${id}" type="checkbox" data-fault ${simulateFailure?'checked':''}>模拟同步失败 <span>仅下一次</span></label>`:''
}
function consumeFailure(){
  if(!lab||!simulateFailure)return {}
  simulateFailure=false
  document.querySelectorAll('[data-fault]').forEach(el=>{el.checked=false})
  return {simulateFailure:true}
}
function syncCard(){
  const s=db.sync
  if(!s?.simulated)return '<div class="notice">未获得本机同步状态，请刷新版本记录。</div>'
  const failed=s.status==='failed',busy=s.status==='syncing',done=s.status==='synced'
  const expired=db.active&&db.expired.length>0
  const held=s.held||expired
  const label=failed?'同步失败':busy?'同步中':held?'保护暂停':done?'已同步':'待同步'
  const action=busy?'同步中…':failed?'重试同步':done?'重新核验':s.target?'同步当前版本':'首次同步'
  const preview=s.target&&!held?`<a href="${url('/today?target=sim')}" target="_blank" rel="noopener">预览下发 ${svg('arrow')}</a>`:''
  const reason=failed?`本地目录 R${db.generation} 已保存。${esc(s.error)}${expired?'':'请重试同步，无需重新发布。'}`:''
  const holdTip=held?'模拟端已暂停下发，旧版预览已关闭。':''
  const placeholders=s.placeholders>0?`<small class="placeholder-count">含 ${esc(s.placeholders)} 张占位图，仅用于本机模拟</small>`:''
  return `<section id="sync-status" class="panel sync-card" data-state="${esc(s.status)}" data-held="${!!held}" aria-labelledby="sync-title">
    <div class="between">
      <div class="sync-title"><img src="/spot/cloud" alt="">
        <div><h3 id="sync-title">发布同步 <span role="status" class="pill ${failed||held?'red':done?'green':'gold'}">${label}</span></h3>
        <small>${lab?'演练区':'工作区'} · 本机模拟，未连接微信云端</small></div></div>
      <div class="actions">${preview}${btn(action,'sync',done?'':'primary','',busy||expired?'disabled':'')}</div>
    </div>
    <dl class="sync-flow">
      <div><dt>本地目录</dt><dd>R${esc(s.source)} ${db.active&&!expired?'':'<span>已暂停</span>'}</dd></div>
      <div><dt>模拟端目录</dt><dd>${s.target?'R'+esc(s.target):'<span>未初始化</span>'} ${held?'<span>保护暂停</span>':s.target&&!s.active?'<span>已暂停</span>':''}</dd></div>
      <div><dt>已校验菜谱</dt><dd>${s.target?esc(s.total):'—'} <span>份</span></dd></div>
      <div><dt>已校验图片</dt><dd>${s.target?esc(s.images):'—'} <span>张</span></dd></div>
    </dl>
    ${placeholders}
    ${reason||holdTip?`<p class="sync-alert" role="alert">${holdTip}${reason}</p>`:''}
    <div class="between sync-meta"><small>${svg('clock')}${s.at?'最近尝试 '+when(s.at)+' · 本版 '+esc(s.attempts)+' 次':'当前版本尚未同步'}</small>
      ${busy?btn('刷新状态','nav:versions','plain link'):failureSwitch('simulate-failure')}</div>
  </section>`
}
function syncNotice(s,committed){
  const prefix=committed?'本地已提交 R'+committed+'，':''
  if(s?.status==='failed')toast(prefix+'模拟同步失败，请在版本记录中重试同步',true)
  else if(s?.held)toast(prefix+'模拟端已暂停下发，请检查版本记录',true)
  else if(s?.status==='synced')toast(prefix+'模拟端已同步至 R'+s.target)
  else toast(prefix+'请在版本记录中检查同步状态。')
}
async function synchronize(){
  const button=$('[data-do="sync"]')
  button.disabled=true
  button.textContent='同步中…'
  try{
    db.sync=await api('sync',{expect:db.generation,...consumeFailure()})
    syncNotice(db.sync)
  }finally{
    versions()
  }
}
function versions(){
  const targetBadge=db.sync?.held||db.expired.length?'<span class="pill red">模拟端保护暂停</span>':'<span class="pill green">模拟端当前版</span>'
  $('#content').innerHTML=`${syncCard()}<div class="notice">包含未审的初始试做库，仅供本机联调。回滚会生成新代次，并保留撤回清单与暂停状态。</div>
    <div class="panel timeline">${db.timeline.map((v,i)=>`<article><div><span class="stamp">R${v.generation}</span></div>
      <div><strong>${esc(v.label)}${v.action==='rollback'?'至 R'+Number(v.arg):''}</strong> ${!i?badge('本地当前版'):''} ${db.sync?.target===v.generation?targetBadge:''}
      <p>${esc(v.audit?.note||'本地试用目录')} · ${v.total} 份可见</p>
      <small>${esc(v.releaseId)} ${v.audit?' · '+esc(v.audit.actor)+' · '+when(v.audit.at):''}</small></div>
      <div class="actions">${v.audit?.recipeId?btn('关联菜谱','open:'+v.audit.recipeId,'plain link'):''}
      ${i?btn('回滚至 R'+v.generation,'release:rollback:'+v.generation):''}</div></article>`).join('')}</div>`
}
function pictureGrid(choose){
  return `<div class="pictures">${db.art.map(a=>`<button data-do="${choose?'choose':'zoom'}:${esc(a.key)}">${img(a.key)}<small>${esc(a.label)}</small></button>`).join('')}</div>`
}
function gallery(){
  $('#content').innerHTML=`<div class="panel pad"><p>共 ${db.art.length} 张 · PNG、JPEG 或 WebP，单张不超过 8 MiB</p>${pictureGrid(false)}</div>`
}

const tabs={base:'基本信息',foods:'食材用料',proof:'试做与授权',history:'审校记录'}
const get=(obj,key)=>key.split('.').reduce((v,k)=>v[k],obj)
function field(key,label,type='text',placeholder=''){
  const value=get(rec(),key)
  const attr=`data-field="${key}" placeholder="${esc(placeholder)}"`
  let field
  if(typeof type==='object')field=`<select ${attr}>${options(type,value)}</select>`
  else if(type==='area')field=`<textarea ${attr} rows="3">${esc(value)}</textarea>`
  else if(type==='steps')field=`<textarea ${attr} rows="6">${esc(value.join('\n'))}</textarea>`
  else field=`<input type="${type}" ${attr} value="${esc(value)}" step="any">`
  return `<label class="${['area','steps'].includes(type)?'full':''}">${label}${field}</label>`
}
const fields=(pairs,prefix='')=>Object.entries(pairs).map(([k,label])=>field(prefix+k,label)).join('')
const numbers=(pairs,prefix='')=>Object.entries(pairs).map(([k,label])=>field(prefix+k,label,'number')).join('')
function basic(){
  return `<h3>菜谱信息</h3><div class="grid">
    ${field('title','菜谱名称','text','建议 32 字以内')+field('course','餐食分类',courses)}
    ${field('method','做法类型','text','如清蒸')+field('editor','编辑编号')}
    ${field('texture','口感',{'':'普通（默认）',普通:'普通',软烂:'软烂'})+field('climate','气候偏好',{'':'请选择',fresh:'清爽',warm:'温热'})}
    ${field('scope','适用范围与限制','area')}
    ${field('steps','做法步骤 · 每行一步','steps','请填写 1 至 12 步，每步不超过 160 字')}
    ${field('notes','编辑备注 · 仅内部可见','area')}</div>`
}
function foods(){
  const choices=Object.fromEntries(db.foodTable.map(f=>[f.name,f.name+' · '+f.unit]))
  return `<h3>单份食材</h3><p>用量请带单位，如 100 克。更换食材后需要重新核验该行资料。</p>
    ${rec().ingredients.map((food,i)=>{
      const pre='ingredients.'+i+'.'
      return `<div class="food"><div class="between"><strong>用料 ${i+1}</strong>${writable()?btn('移除','drop:'+i,'plain danger'):''}</div>
        <div class="grid">${field(pre+'name','标准食材',{'':food.name&&!choices[food.name]?food.name+'（请重选）':'请选择',...choices})}
        ${field(pre+'amount','配方用量','text','数量和单位')+field(pre+'edibleG','实测可食重 g','number')+field(pre+'state','生熟与可食部')}
        ${fields({spec:'品牌或规格',retention:'分摊与留存',compositionRef:'成分库版次及条目',rightsRef:'成分授权凭据',mappingRef:'食材适配核验凭据',allergen:'配料与过敏原'},pre)}
        ${food.parentLine!=null?field(pre+'parentLine','上级行号 · 请拆分复合食材并清空','number'):''}</div>
        <small>${esc(food.foodId||'尚未关联食材')} · v${food.foodVersion} ${food.original?' · 原用量 '+esc(food.original):''}</small></div>`
    }).join('')}
    ${writable()?btn('添加食材','add','','plus',rec().ingredients.length>=14?'disabled':''):''}`
}
function proof(){
  return `<h3>试做记录</h3><p>按一人份录入实测数据。备料与烹调合计需在 1 至 180 分钟内。</p>
    <div class="grid">${fields({testCookRef:'试做批次',cook:'试做人编号'})}
    ${numbers({servings:'实测份数',measuredYieldG:'成品可食重 g',prepMinutes:'备料分钟',cookMinutes:'烹调分钟'})}</div>
    <h3>营养核算</h3><p>请根据核算单逐项填写每份数值，未测项目留空。</p>
    <div class="grid">${fields({calculator:'核算人编号',calcMethod:'核算方法与版次',calculationRef:'营养核算单',allergenRef:'过敏原复核单'})}
    ${numbers(nutrients,'nutrition.')}</div>
    <h3>图文与数据权益</h3><div class="grid">
    ${fields({sourceRef:'文字来源',textRights:'文字授权凭据',imageRights:'图片授权凭据'})}
    ${field('licenseUntil','最早到期日','text','YYYY-MM-DD 或 permanent')}
    ${field('rightsScope','授权范围与期限','area','分别记录文字、图片和成分数据的使用范围')}</div>`
}
function reviewHistory(){
  const groups=[...rec().history,rec()].reverse()
  return `<h3>审校记录</h3><p>操作人编号为本地登记。两位复核人须彼此独立，且不能是编辑、试做或核算人员。</p>
    ${groups.map(r=>`<section class="food"><strong>工作稿 v${r.recipeVersion} · ${esc(r.title)}</strong>
      ${r.events.map(e=>`<div class="log"><strong>${esc(e.action)}</strong> · ${esc(e.actor)}<small>${when(e.at)}</small>
      <p>${esc(e.note)} ${esc(e.ref)}</p>${e.recheckBy?'复审日期 '+esc(e.recheckBy):''}</div>`).join('')||'<p>尚未提交复核</p>'}
    </section>`).join('')}`
}
function editorActions(){
  const r=rec(),live=row()
  const disabled=live.withdrawn||!db.active||db.timeline.some(v=>v.audit?.recipeId===live.id&&v.audit.recipeVersion===live.version)
  if(writable())return btn('保存草稿','save')+btn('提交复核','submit','primary')
  if(detail.phase==='待复核')return btn('退回修改','sign:退回')+['营养复核','权益复核'].filter(action=>!r.events.some(e=>e.action===action)).map(k=>btn(k,'sign:'+k,'primary')).join('')
  return btn('另起新版','sign:新版')+(!disabled&&detail.phase==='已审'?btn('发布菜谱','release:publish','primary'):'')
}
function editor(){
  const r=rec(),live=row()
  const status=live.status==='已回滚'?'当前稿已被回滚，可在版本记录恢复或另起新版':live.withdrawn?'该编号已撤回，无法重新下发':live.released?'当前目录使用工作稿 v'+live.released:live.listed?'当前目录使用未审试做稿':'当前目录未收录'
  const issues=[...new Set(detail.issues.map(x=>x.message))]
  const artName=db.art.find(a=>a.key===r.artKey)?.label
  $('#page').innerHTML=`<div class="heading edit-title"><div>${btn('返回'+titles[view],'back','plain','back')}
      <h2>${esc(r.title||'新建菜谱')} ${badge(live.status)}</h2></div><div class="actions">${editorActions()}</div></div>
    <div class="editor"><div class="panel form">
      <div class="tabs">${Object.entries(tabs).map(([k,v])=>btn(v,'tab:'+k,'plain '+(tab===k?'on':''))).join('')}</div>
      <fieldset ${writable()?'':'disabled'}>${({base:basic,foods,proof,history:reviewHistory})[tab]()}</fieldset></div>
      <div class="rail">
        <div class="panel cover"><div class="between"><h3>菜谱配图</h3><small>v${r.recipeVersion}</small></div>
          <div class="hero">${img(r.artKey,false)}</div>
          <small>${esc(artName||'请选择图稿或上传图片')}</small>
          ${writable()?`<div class="actions">${btn('图片库','pick','','image')+btn('上传图片','upload','','up')}</div>
          <small>PNG、JPEG、WebP · 不超过 8 MiB</small>`:''}</div>
        <div class="panel checklist"><h3>审校清单</h3>
          <p id="save-state">${dirty?'修改未保存，清单基于上次保存':issues.length?issues.length+' 项待完善':'材料齐全，请人工核对'}</p>
          <div class="issues">${issues.map(m=>{
            const target=detail.issues.find(x=>x.message===m).tab
            return btn(m,'tab:'+(tabs[target]?target:'base'),'plain')
          }).join('')}</div>
          <small>需留意的食材组 · ${esc(detail.allergens.join('、')||'请人工核对过敏原')}</small>
          <small>${status}</small>
          ${live.listed?btn('撤回当前目录中的菜谱','release:remove','plain danger'):''}</div>
      </div></div>`
}
async function refresh(){db=await api('state')}
async function openRecipe(id,section='base'){
  const data=await api('recipe?id='+encodeURIComponent(id))
  if(!db.rows.some(r=>r.id===id&&r.rev===data.rev))await refresh()
  detail=data
  tab=section
  dirty=false
  shell()
}
async function save(){
  const id=rec().recipeId
  const {cleared}=await api('edit',{action:'save',record:rec(),id,rev:detail.rev})
  await openRecipe(id,tab)
  const message=cleared.length?'草稿已保存，请重新填写'+cleared.join('、'):'草稿已保存'
  toast(message,!!cleared.length)
}
function sign(action){
  const review=action.endsWith('复核'),nutrition=action==='营养复核'
  const text=action==='提交'?'提交后将锁定本版内容，等待两位独立复核人分别确认。':
    review?'请核对完整资料，登记复核人和对应凭据。编号仅供本机记录。':'将保留旧版，创建新草稿并清空原有试做、核算及授权凭据。'
  const extra=review?entry('ref','复核凭据','演练专用-'+action)+(nutrition?entry('recheckBy','下次复审日','2099-12-31','date'):''):''
  popup(action+'确认',`<p>${text}</p>${action==='提交'?'':entry('actor','操作人编号','演练-'+action)+extra+entry('note',review?'复核意见':'修改原因','演练专用-'+action)}`,
    '确认'+action,async args=>{
      const id=rec().recipeId
      await api('edit',{action,id,rev:detail.rev,args})
      closeModal()
      await openRecipe(id,['退回','新版'].includes(action)?'base':'history')
      toast(action+'已记录')
    })
}
function entry(name,label,sample,type='text'){
  return `<label>${label}<input name="${name}" type="${type}" value="${lab?esc(sample):''}" maxlength="300" required></label>`
}
async function release(action,number){
  const title=operations[action]
  const payload={action,expect:db.generation}
  if(detail)Object.assign(payload,{id:rec().recipeId,rev:detail.rev})
  if(number)payload.target=Number(number)
  const preview=await api('preview',payload)
  const brief=(label,m)=>m?`<div class="dish"><div class="plate">${img(m.art)}</div>
    <div><strong>${label} · ${esc(m.title)}</strong><p>${esc(m.ingredients.join('、'))} · ${m.minutes} 分钟</p><small>配方 v${m.revision} · 图片 v${m.imageVersion}</small></div></div>`:''
  const tip={remove:'撤回对此编号持续生效，回滚也不会恢复。',rollback:'恢复 R'+number+' 的菜谱，保留撤回清单和当前暂停状态。',pause:'本机预览将停止下发菜谱。',resume:'本机预览将恢复下发。',publish:'将更新本机试用目录。'}
  popup(title+' · 变更预览',`<div class="notice">R${db.generation} → R${preview.generation}　${tip[action]}</div>
    ${brief('当前',preview.before)+brief('新版',preview.incoming)}
    <div class="diff">${preview.changes.map(c=>`<p>${badge(c.kind)} <b>${esc(c.title)}</b>　${esc(c.fields.join('、'))}</p>`).join('')}</div>
    ${entry('actor','操作人编号','演练运营')+entry('note','变更说明','演练专用-'+title)}
    <p class="sync-tip">确认后自动同步至${lab?'演练区':'工作区'}的本地模拟端，未连接微信云端。同步失败可单独重试。</p>
    ${failureSwitch('simulate-commit-failure')}`,
    '确认'+title,async form=>{
      const button=modal.querySelector('button[type="submit"]')
      button.disabled=true
      button.textContent='提交并同步中…'
      let data
      try{data=await api('commit',{...payload,...form,...consumeFailure()})}
      finally{button.disabled=false;button.textContent='确认'+title}
      closeModal()
      dirty=false
      detail=null
      view='versions'
      await refresh()
      shell()
      window.scrollTo(0,0)
      syncNotice(data.sync,data.generation)
    },['remove','rollback','pause'].includes(action)?'risk':'primary')
}

function mark(){
  dirty=true
  $('#save-state').textContent='修改未保存，清单基于上次保存'
}
function selectArt(key){
  const r=rec()
  if(key!==r.artKey){
    r.artKey=key
    r.imageRights=''
    mark()
    editor()
    toast('已选新图，请补充图片授权凭据并保存')
  }
}
function line(n){
  return {line:n,original:'',name:'',amount:'',foodId:'',foodVersion:1,parentLine:null,spec:'',state:'',edibleG:null,
    retention:'',compositionRef:'',rightsRef:'',allergen:'',mappingRef:''}
}
document.addEventListener('input',e=>{
  const input=e.target,key=input.dataset.field
  if(lab&&input.hasAttribute('data-fault')){
    simulateFailure=input.checked
    document.querySelectorAll('[data-fault]').forEach(el=>{el.checked=simulateFailure})
    return
  }
  if(['query','category','filter'].includes(input.id)){
    if(input.id==='query')query=input.value
    if(input.id==='category')category=input.value
    if(input.id==='filter')filter=input.value
    page=1
    document.querySelectorAll('.metrics button').forEach(b=>b.classList.toggle('picked',b.dataset.do==='filter:'+filter))
    table()
    return
  }
  if(!key||!writable())return
  const keys=key.split('.'),name=keys.pop()
  const target=keys.length?get(rec(),keys.join('.')):rec()
  const value=input.value
  mark()
  if(name==='name'){
    const f=db.foodTable.find(item=>item.name===value)
    Object.assign(target,line(target.line))
    if(f)Object.assign(target,{name:value,foodId:f.foodId,foodVersion:f.foodVersion})
    editor()
    return
  }
  target[name]=key==='steps'?value.split('\n'):input.type==='number'?value===''?null:Number(value):value
})
function canLeave(){
  return !dirty||confirm('草稿有未保存的修改，确定放弃修改吗？')
}
async function handle(raw){
  const [action,key,arg]=raw.split(':')
  if(action==='nutrition'){
    if(canLeave())location.assign(url('/nutrition')+(detail?'#'+encodeURIComponent(rec().recipeId):''))
    return
  }
  if(action==='close')return closeModal()
  if(action==='sync')return synchronize()
  if(action==='nav'||action==='back'){
    if(!canLeave())return
    await refresh()
    detail=null
    dirty=false
    if(key){view=key;query=filter=category='';page=1}
    shell()
    window.scrollTo(0,0)
  }else if(action==='prev'||action==='next'){
    page+=action==='next'?1:-1
    table()
  }else if(action==='filter'){
    filter=key
    query=category=''
    page=1
    shell()
  }else if(action==='open'){
    await openRecipe(key)
    window.scrollTo(0,0)
  }else if(action==='new'||action==='example'){
    const {id}=await api('edit',{action})
    page=1
    filter=category=query=''
    await openRecipe(id)
    if(action==='example'&&detail.issues.length)toast('请先选择一张可用的图片，补充演练图片凭据。')
  }else if(action==='tab'){
    tab=key
    editor()
    window.scrollTo(0,0)
  }else if(action==='add'||action==='drop'){
    const items=rec().ingredients
    if(action==='add')items.push(line(Math.max(0,...items.map(x=>x.line))+1))
    else items.splice(Number(key),1)
    mark()
    editor()
    if(action==='add')$('.food:last-of-type')?.scrollIntoView({block:'center'})
  }else if(action==='save')await save()
  else if(action==='submit'){
    if(dirty)await save()
    if(detail.issues.length)throw Error('请先完成审校清单。'+detail.issues[0].message)
    sign('提交')
  }else if(action==='sign')sign(key)
  else if(action==='release'){
    if(dirty)throw Error('请先保存草稿，再操作当前目录。')
    await release(key,arg)
  }else if(action==='pick')popup('选择菜谱配图',pictureGrid(true))
  else if(action==='choose'){closeModal();selectArt(key)}
  else if(action==='zoom')popup(db.art.find(a=>a.key===key).label,`<div class="large">${img(key,false)}</div>`)
  else if(action==='upload')$('#upload').click()
  else if(action==='import'){
    if(!canLeave())return
    $('#exchange').click()
  }
}
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-do]')
  if(button)run(()=>handle(button.dataset.do))
})
$('#upload').onchange=e=>run(async()=>{
  const file=e.target.files[0]
  if(!file)return
  e.target.value=''
  if(file.size>8*1024*1024)throw Error('请选择不超过 8 MiB 的图片')
  const {key}=await api('upload',file)
  await refresh()
  if(detail)selectArt(key)
  else{gallery();toast('图片已存入本机图片库')}
})
$('#exchange').onchange=e=>run(async()=>{
  const file=e.target.files[0]
  if(!file)return
  e.target.value=''
  if(file.size>8*1024*1024)throw Error('请分批导入，每批不超过 8 MiB')
  const text=await file.text()
  popup('导入旧工作台草稿','<p>每份菜谱将另存为新草稿，不继承审校记录。图片文件需在本机单独准备。</p>','确认导入',async()=>{
    const result=await api('edit',{action:'import',text})
    closeModal()
    await refresh()
    detail=null
    dirty=false
    view='list'
    page=1
    filter=category=query=''
    shell()
    toast('已导入 '+result.count+' 份新草稿')
  })
})
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true}})
run(async()=>{
  try{
    await refresh()
    const target=new URLSearchParams(location.search)
    const id=target.get('recipe')
    if(id&&db.rows.some(r=>r.id===id)){
      window.history.replaceState(null,'',url('/'))
      await openRecipe(id,target.get('section')==='proof'?'proof':'foods')
    }else shell()
  }
  catch(e){
    $('#desk').innerHTML='<div class="loading">无法打开本机工作台<p>'+esc(e.message)+'</p><a href="'+url('/')+'">重新加载</a></div>'
  }
})
