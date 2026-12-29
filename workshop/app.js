'use strict'
;(()=>{
// A previous manual import assigned a new local ID. Keep its edits by matching
// the source locator as well. Never replace a user's existing recipe.
function missingDrafts(records,batch){
  const ids=new Set(records.map(r=>r.recipeId))
  const refs=new Set(records.map(r=>r.sourceRef).filter(Boolean))
  return batch.filter(row=>{
    if(ids.has(row.recipeId)||(row.sourceRef&&refs.has(row.sourceRef)))return false
    ids.add(row.recipeId)
    if(row.sourceRef)refs.add(row.sourceRef)
    return true
  })
}
function importedRows(C,text,uid,records,additions){
  const copies=C.importDrafts(text,uid)
  // Skip pristine bundled entries already present. Preserve hand-edited
  // entries as independent, unsigned copies even within a mixed file.
  const originals=JSON.parse(text.replace(/^\uFEFF/,'')).records
  const bundled=new Map(additions.map(r=>[r.recipeId,r]))
  const pristine=new Set(originals.filter(r=>JSON.stringify(bundled.get(r.recipeId))===JSON.stringify(r)))
  const pending=new Set(missingDrafts(records,[...pristine]))
  return copies.filter((_,i)=>!pristine.has(originals[i])||pending.has(originals[i]))
}
if(typeof module!=='undefined'&&module.exports){module.exports={missingDrafts,importedRows};return}
const C=window.Workshop,seed=window.MOON_SEED
const additions=missingDrafts(seed.recipes,[...(window.FAMILY_DRAFTS||[]),...(window.SEASON_DRAFTS||[])])
for(const item of additions)seed.art.push({key:item.artKey,label:item.title})
function pendingDrafts(){
  return missingDrafts(db.records,additions)
}
const $=id=>document.getElementById(id)
const esc=v=>String(v??'').replace(/[&"'<>]/g,c=>({'&':'&amp;','"':'&quot;',"'":'&#39;','<':'&lt;','>':'&gt;'}[c]))
const names={base:'基本信息',foods:'食材明细',proof:'试做与核算',review:'审校记录'}
const phases=['草稿','待复核','已审','到期复审']
const slots={breakfast:'早餐',snack:'加餐',lunch:'午餐',dinner:'晚餐'}
const date=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)
const uid=()=> 'local-'+crypto.randomUUID()
const btn=(key,label,cls='',val='')=>'<button class="'+cls+'" data-act="'+key+'" data-val="'+esc(val)+'">'+esc(label)+'</button>'
const options=(dict,selected)=>Object.entries(dict).map(([k,v])=>'<option value="'+esc(k)+'"'+(String(selected)===k?' selected':'')+'>'+esc(v)+'</option>').join('')
const art=r=>seed.art.some(v=>v.key===r.artKey)?'<img alt="" src="../design/food/images/'+r.artKey+'.png">':'<span class="emptyart">初</span>'
const phase=r=>C.stage(r,date())
const badge=r=>'<span class="badge st'+phases.indexOf(phase(r))+'">'+esc(phase(r))+'</span>'
const tabs=Object.keys(names)
const shelfKey='first-moon.workshop.v1'
let shelf,db,r,tab='base',dirty=false,timer,toastTimer,blocked=false,temporary=false,sign={}
const warning=msg=>{$('warning').hidden=false;$('warning').textContent=msg}
function toast(msg){
  clearTimeout(toastTimer)
  $('toast').textContent=msg;$('toast').hidden=false
  toastTimer=setTimeout(()=>$('toast').hidden=true,3600)
}
function modal(title,html){
  $('heading').textContent=title;$('dialog').innerHTML=html
  if(!$('modal').open)$('modal').showModal()
}
function download(name,text,type='application/json'){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name
  const parent=$('modal').open?$('dialog'):document.body
  parent.appendChild(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function mark(){
  dirty=true;$('saved').textContent='编辑中'
  clearTimeout(timer);timer=setTimeout(()=>save(),450)
}
function save(force=false){
  clearTimeout(timer)
  if(!dirty&&!force)return true
  try{
    if(temporary)throw Error('当前为临时会话，请导出 JSON 留存')
    C.restore(db,seed)
    shelf.save(db)
    dirty=false;$('saved').textContent='已保存到本机';$('warning').hidden=true
    return true
  }catch(e){
    $('saved').textContent='未保存';warning(e.message+'。本页内容仍在，请先导出内审 JSON。')
    return false
  }
}
function focusRecord(next){
  r=next;tab='base';sign={}
  render()
  $('work').scrollIntoView({block:'start'})
}
function clearFilters(){
  $('search').value=$('course').value=$('status').value=''
  library()
}
function library(){
  const count=pendingDrafts().length
  $('expand').hidden=!count
  $('expand').textContent='加入 '+count+' 份新试做稿'
  const query=$('search').value.toLowerCase().trim(),kind=$('course').value,status=$('status').value
  const arr=db.records.filter(x=>(!kind||kind===x.course)&&(!status||status===phase(x))&&
    [x.recipeId,x.title,...x.ingredients.flatMap(i=>[i.name,i.foodId,i.original,i.compositionRef,i.rightsRef])].some(k=>k.toLowerCase().includes(query)))
  $('count').textContent=arr.length+' / '+db.records.length
  $('list').innerHTML=arr.map(x=>'<button class="entry '+(r===x?'active':'')+'" data-act="pick" data-val="'+x.recipeId+'">'+art(x)+
    '<span><b>'+esc(x.title||'未命名菜谱')+'</b><small>'+C.courses[x.course]+' · '+x.ingredients.length+' 项食材</small></span>'+badge(x)+'</button>').join('')||
    '<p class="pad">没有找到匹配项。</p>'
}
function hero(){
  const clock=r.prepMinutes!=null&&r.cookMinutes!=null?'实测 '+(r.prepMinutes+r.cookMinutes)+' 分钟':r.declaredMinutes?'原估 '+r.declaredMinutes+' 分钟':'时长待测'
  $('hero').innerHTML='<div class="plate">'+art(r)+'</div><div class="intro"><div class="over">'+esc(r.recipeId)+'　/　V'+r.recipeVersion+'</div>'+
    '<div class="title"><h1>'+esc(r.title||'未命名菜谱')+'</h1>'+badge(r)+'</div><div class="facts">'+
    [C.courses[r.course],r.slots.map(s=>slots[s]).join(' / '),r.method,clock].filter(Boolean).map(esc).join('<i></i>')+
    '</div></div><div class="heroactions">'+(r.status==='草稿'?btn('save','保存草稿','solid'):'')+btn('print','试做单','outline')+'</div>'
}
function field(key,label,value,tip='',type='text',wide=false,attrs=''){
  const data=' data-key="'+esc(key)+'" '+attrs+' placeholder="'+esc(tip)+'"'
  const html=type==='area'?'<textarea rows="2" maxlength="1500"'+data+'>'+esc(value)+'</textarea>':
    '<input type="'+type+'" '+(type==='number'?'step="any" min="0"':'maxlength="400"')+data+' value="'+esc(value)+'">'
  return '<label class="'+(wide?'wide':'')+'">'+esc(label)+html+'</label>'
}
const input=(k,label,tip='',type='text',wide=false)=>field(k,label,r[k],tip,type,wide)
function select(key,label,values,current,wide=false){
  return '<label class="'+(wide?'wide':'')+'">'+esc(label)+'<select data-key="'+key+'">'+options(values,current)+'</select></label>'
}
const title=(s,tail='')=>'<div class="row section"><h3>'+esc(s)+'</h3>'+tail+'</div>'
const grid=(...items)=>'<div class="grid">'+items.join('')+'</div>'
function basic(){
  const locked=r.status!=='草稿'
  const slotList=['breakfast','snack'].includes(r.course)?[r.course]:['lunch','dinner']
  return title('菜谱信息','<small>编辑及试做请用内部编号</small>')+
    grid(input('title','菜名','给菜谱起个名字'),select('course','分类',C.courses,r.course),
      '<div class="slot">适用餐次<div>'+slotList.map(s=>'<label><input type="checkbox" data-slot="'+s+'" '+(r.slots.includes(s)?'checked':'')+'>'+slots[s]+'</label>').join('')+'</div></div>',
      input('method','做法类型','例如焖煮、清蒸'),input('editor','编辑编号','填写内部编号'),input('texture','口感','填写试做观察'),
      input('scope','适用范围与限制','记录适用范围和需要进一步核实的情况','area',true))+
    title('制作步骤',locked?'':btn('addstep','＋ 添加步骤','link'))+
    r.steps.map((s,i)=>'<div class="step"><b>'+(i+1)+'</b><textarea aria-label="第 '+(i+1)+' 步" data-key="steps.'+i+'" maxlength="1500" rows="2" placeholder="说明操作与完成标准">'+esc(s)+'</textarea>'+
    (locked?'':btn('delstep','移除','link dim',i))+'</div>').join('')+
    title('图稿与标签')+grid(select('artKey','配图 · 选择后核对主料',{'':'尚未选图',...Object.fromEntries(seed.art.map(a=>[a.key,a.label]))},r.artKey,true),
      input('declaredTags','原料标签 · 仅供检索','用顿号分隔'),select('climate','口味偏向',{'':'待核','warm':'温热','fresh':'清爽','neutral':'常规'},r.climate))+
    '<p>同一张图可能对应多道菜。图文匹配和使用权限需分别核对。</p>'
}
function foods(){
  const locked=r.status!=='草稿'
  const content=r.ingredients.map((i,index)=>{
    const f=C.dictionary(seed,i.name),key='ingredients.'+index+'.'
    const item=(k,label,tip='',type='text',wide=false)=>field(key+k,label,i[k],tip,type,wide)
    const parent={'':'独立用料'}
    r.ingredients.filter(m=>m!==i).forEach(m=>parent[m.line]='属于第 '+m.line+' 行 · '+m.name)
    return '<div class="food">'+title('用料 '+i.line+'　'+(i.name||'新增食材'),locked?'':btn('delfood','移除','link dim',index))+
      (i.original?'<div class="sub">原配方　'+esc(i.original)+'</div>':'')+
      grid(field(key+'name','食材名称',i.name,'选标准名或新建','text',false,'list="foods"'),item('amount','配方用量','含单位'),
        item('edibleG','实测可食克重（克）','待称量','number'),item('state','生熟与可食部','记录称量口径'),
        item('spec','品牌或规格','原料规格、批次'),item('retention','分摊与留存说明','说明余油、汤水等去向'),
        item('allergen','复合配料、过敏原和交叉接触','需逐项核对，未知留空','area',true))+
      '<details '+(index===0?'open':'')+'><summary>标准食材与来源　'+esc(f?f.status:'自建待核')+'</summary>'+
      (f?'<p class="hint">'+esc(f.hint)+(f.candidate?'<br>FDC '+f.candidate+' · '+esc(f.description)+'<br>仅供比对，未获准用于核算。':'')+'</p>':'<p>请填 local- 开头的自建食材编号，补齐对应依据。</p>')+
      grid(item('foodId','食材编号','local-…'),item('foodVersion','食材版次','','number'),
        select(key+'parentLine','复合配料上级',parent,i.parentLine??''),item('mappingRef','适配核验凭据','食材核对记录号'),
        item('compositionRef','成分库版次及条目','注明计量基准及条目定位'),item('rightsRef','成分授权凭据','具体凭据编号'))+'</details></div>'
  }).join('')
  return title('试做用料',locked?'':btn('addfood','＋ 添加食材','link'))+
    '<p>保留原始用量，另填实测净重。个、毫升不能直接换成克。改换食材后需重新核验。</p><datalist id="foods">'+
    seed.foodTable.map(f=>'<option value="'+esc(f.name)+'"></option>').join('')+'</datalist>'+content+(locked?'':btn('addfood','＋ 添加食材','widebtn'))
}
function proof(){
  return title('来源与授权')+grid(input('sourceRef','文字来源及定位','记录出处或创作底稿', 'text',true),
    input('textRights','文字权益凭据','登记编号'),input('imageRights','图片版次和权益凭据','登记编号'),
    input('rightsScope','文字、图片及成分数据各自的许可范围与期限','记录渠道、用途、期限、商用范围及长期依据','area',true),
    '<label>授权最早到期日<input data-key="licenseUntil" type="date" value="'+(r.licenseUntil==='permanent'?'':esc(r.licenseUntil))+'" '+(r.licenseUntil==='permanent'?'disabled':'')+'></label>',
    '<label class="tick"><input type="checkbox" id="permanent" '+(r.licenseUntil==='permanent'?'checked':'')+'>全部长期有效且有凭据</label>')+
    title('厨房实测')+grid(input('testCookRef','试做批次','批次编号'),input('cook','试做人编号'),
      input('measuredYieldG','成品可食净重（克）','整批实测','number'),input('servings','实测份数','正整数','number'),
      input('prepMinutes','备料时间（分钟）','','number'),input('cookMinutes','烹调时间（分钟）','','number'),
      input('notes','步骤差异与试做备注','记录修订内容或需再次确认的问题','area',true))+
    title('每份营养核算')+'<p>按带版本的核算单录入，未测请留空。此处不自动推算，也不判断膳食是否达标。</p>'+
    grid(input('calculator','核算人编号'),input('calcMethod','核算方法与版次'),input('allergenRef','过敏原复核单号'),input('calculationRef','营养核算单号'),
      ...Object.entries(C.nutrients).map(([k,v])=>field('nutrition.'+k,v,r.nutrition[k],'待核算','number')))
}

function log(row){
  return row.events.map(e=>'<div class="log"><b>'+esc(e.action)+'　'+esc(e.actor)+'</b><small>'+esc(e.day)+'</small><p>'+esc([e.note,e.ref,e.recheckBy?'复审 '+e.recheckBy:''].filter(Boolean).join(' · '))+'</p></div>').join('')
}
function review(){
  const gap=C.issues(r,seed,date(),db.records),pending=r.status==='待复核'
  let html=title('审校清单',badge(r))
  if(r.status==='草稿'){
    html+='<p>提交后将锁定本版配方。退回时保留原版和理由，另建草稿重新核验。</p>'
    for(const k of tabs.slice(0,3)){
      const rows=gap.filter(i=>i.tab===k)
      html+='<details '+(k==='base'&&rows.length?'open':'')+'><summary>'+names[k]+' · '+(rows.length?rows.length+' 项待补':'齐备')+'</summary>'+
        rows.map(i=>'<div class="gap">'+esc(i.message)+'</div>').join('')+btn('tab','前往填写 →','link',k)+'</details>'
    }
    html+='<button class="solid widebtn" data-act="flow" data-val="提交" '+(gap.length?'disabled':'')+'>提交独立复核</button>'
  }else{
    html+='<p>当前版本已锁定。以内部编号记录操作，离线登记无法认证身份，不会发布到小程序。</p>'
    if(pending)html+='<p>营养复核人需独立复算，核对适用范围、食材、过敏原与组合。权益复核人检查图文和数据的凭据、渠道与期限。两位复核人都须独立于编辑、试做与核算。</p>'
    if(phase(r)==='到期复审')html+='<p class="hint">已到复审日期或许可已到期，请另起新版。</p>'
    html+=grid(field('@actor','操作人编号',sign.actor),pending?field('@ref','复核凭据编号',sign.ref):'',
      pending&&!r.events.some(e=>e.action==='营养复核')?field('@recheckBy','营养复审日期',sign.recheckBy,'','date',true):'',
      field('@note',pending?'复核意见或退回原因':'新版修订原因',sign.note,'说明核对结果、差异及后续安排','area',true))+
      '<div class="actions">'+(pending?['营养复核','权益复核'].map(k=>r.events.some(e=>e.action===k)?'<span>✓ '+k+'</span>':btn('flow',k+'通过','solid',k)).join('')+btn('flow','退回修订','','退回'):btn('flow','另起新版','solid','新版'))+'</div>'
  }
  html+=title('版本记录')+(log(r)||'<p>第 1 版草稿尚未送审。</p>')+
    r.history.slice().reverse().map(h=>'<details><summary>第 '+h.recipeVersion+' 版 · '+esc(h.title)+'</summary>'+log(h)+btn('view','查看版本明细','link',h.recipeVersion-1)+'</details>').join('')
  return html
}
function summary(){
  const gaps=C.issues(r,seed,date(),db.records)
  const checklists=tabs.slice(0,3).map(k=>{
    const n=gaps.filter(g=>g.tab===k).length
    return '<button class="checkline" data-act="tab" data-val="'+k+'"><span>'+names[k]+'</span><b>'+(n?n+' 项待补':'✓ 齐备')+'</b></button>'
  }).join('')
  const status=r.status==='草稿'?(gaps.length?'待补资料':'可以送审'):phase(r)
  $('summary').innerHTML='<div class="sheet box">'+title('审校进度')+'<div class="progress">'+
    ['录入','复核','已审'].map((v,i)=>'<span class="'+(phases.indexOf(phase(r))>=i?'done':'')+'"><b>'+(i+1)+'</b>'+v+'</span>').join('')+'</div>'+
    '<strong>'+status+'</strong>'+checklists+btn('tab',r.status==='草稿'?'查看审校清单 →':'查看复核记录 →','widebtn','review')+'</div>'+
    '<div class="sheet box tips">'+title('试做提醒')+'<p>'+esc(r.priority||'逐项称量并记录实际出成。未测数据请留空。')+'</p><div class="line"></div><p>成分候选需要逐项核验。仅供内部试做，已审记录也不会自动发布。</p></div>'
}
function render(){
  library();hero();summary()
  $('tabs').innerHTML=tabs.map(k=>btn('tab',names[k],tab===k?'selected':'',k)).join('')
  const content=({base:basic,foods,proof,review})[tab]()
  $('content').innerHTML=tab==='review'?content:'<fieldset '+(r.status!=='草稿'?'disabled':'')+'>'+content+'</fieldset>'
  const i=tabs.indexOf(tab)
  $('pager').innerHTML=(i?btn('tab','← 上一步','link',tabs[i-1]):'<span></span>')+(i<3?btn('tab','下一步 · '+names[tabs[i+1]]+' →','',tabs[i+1]):'')
}
function dictionary(){
  const foods=seed.foodTable.slice()
  for(const row of db.records)for(const item of row.ingredients){
    if(item.name&&item.foodId&&!foods.some(f=>f.foodId===item.foodId)){
      foods.push({name:item.name,foodId:item.foodId,status:'自建待核',hint:'请在对应菜谱中逐项登记来源和适配依据。'})
    }
  }
  modal('食材字典 · '+foods.length+' 项','<p>仅显示核对线索。选择食材可在菜谱库中查看当前使用它的配方。</p>'+
    '<input type="search" id="foodSearch" placeholder="查找食材名称、编号或 FDC 编码" aria-label="查找食材">'+
    '<div id="matches">'+foods.map(f=>{
      const uses=db.records.filter(m=>m.ingredients.some(i=>i.foodId===f.foodId)).length
      return '<article class="mapping"><div class="row"><b>'+esc(f.name)+'　<small>'+esc(f.foodId)+'</small></b>'+
        btn('related',uses+' 份菜谱 →','link',f.foodId)+'</div><p>'+esc(f.status)+(f.candidate?' · FDC '+esc(f.candidate):'')+'<br>'+esc(f.hint)+'</p></article>'
    }).join('')+'</div>')
  $('foodSearch').oninput=e=>{
    const query=e.target.value.toLowerCase().trim().replace(/\s+/g,'')
    for(const el of $('matches').children)el.hidden=!el.textContent.toLowerCase().replace(/\s+/g,'').includes(query)
  }
}
function files(){
  modal('导入与导出','<p>浏览器只在本机保存。换浏览器、移动目录或清理数据前，请先导出。内审文件含内部编号和凭据索引，请妥善保管。</p>'+
    '<div class="fileactions">'+btn('one','导出当前菜谱 JSON')+btn('all','导出全部内审 JSON')+btn('csv','导出审校清单 CSV')+
    btn('import','导入为草稿副本')+'</div><p>JSON 保留历次版本和记录。导入时仅复制各菜的当前配方与待核材料，重新编号，不继承审批及历史，不覆盖现有菜谱。</p>')
}
function printForm(){
  modal('厨房试做单','<h3>'+esc(r.title)+'　V'+r.recipeVersion+'</h3><small>'+esc(r.recipeId)+'</small>'+
    '<p>批次 __________　日期 __________　试做人 __________</p><table><thead><tr><th>配方用量</th><th>规格、生熟及可食克重</th><th>配料、过敏原与分摊</th></tr></thead><tbody>'+
    r.ingredients.map(i=>'<tr><td>'+i.line+'　'+esc(i.name)+' '+esc(i.amount)+'</td><td></td><td></td></tr>').join('')+'</tbody></table>'+
    r.steps.map((s,i)=>'<p>'+(i+1)+'　'+esc(s)+'</p>').join('')+'<p>备料 ______ 分钟　烹调 ______ 分钟　成品 ______ 克　份数 ______</p><p>步骤差异与交叉接触 ____________________________________</p><p>每项单独称量。未测留空，不直接将个或毫升当作克。</p>'+btn('goPrint','打印试做单','solid'))
}
function goTab(k){
  save()
  tab=k;render()
  if($('hero').getBoundingClientRect().top<0)$('work').scrollIntoView()
}
function changeFlow(action){
  const next=C.transition(r,action,sign,seed,date(),undefined,db.records)
  const pos=db.records.indexOf(r)
  db.records[pos]=next
  const prior=dirty
  if(!save(true)){
    db.records[pos]=r;dirty=prior
    throw Error('未能保存，本次审校操作未生效')
  }
  r=next;sign={};tab=r.status==='草稿'?'base':'review';render()
  toast(action+'已记录 · '+r.status)
}
function invalidate(key){
  const effects=[]
  if(key==='artKey'&&r.imageRights){r.imageRights='';effects.push('图片授权')}
  if(/^(title|steps|method|sourceRef)/.test(key)&&r.textRights){r.textRights='';effects.push('文字授权')}
  if(/^(ingredients|steps|method|scope|course|slots|servings|measuredYieldG|calcMethod)/.test(key)){
    if(r.calculationRef||Object.values(r.nutrition).some(v=>v!=null)){
      r.calculationRef='';r.nutrition=C.draft('').nutrition;effects.push('核算单及每份结果')
    }
    if(key.startsWith('ingredients')&&r.allergenRef){r.allergenRef='';effects.push('过敏原复核')}
  }
  if(effects.length){
    for(const k of ['calculationRef','allergenRef','textRights','imageRights',...Object.keys(C.nutrients).map(n=>'nutrition.'+n)]){
      const element=document.querySelector('[data-key="'+k+'"]')
      if(element&&(k.includes('.')?r.nutrition[k.split('.')[1]]===null:!r[k]))element.value=''
    }
    toast('需重新填写'+effects.join('、'))
  }
}
function edit(t){
  const k=t.dataset.key
  if(k?.startsWith('@')){sign[k.slice(1)]=t.value;return}
  if(r.status!=='草稿')return
  let rerender=false
  if(t.id==='permanent'){
    r.licenseUntil=t.checked?'permanent':'';rerender=true
  }else if(t.dataset.slot){
    r.slots=Array.from(document.querySelectorAll('[data-slot]:checked'),x=>x.dataset.slot)
    invalidate('slots')
  }else if(k){
    const parts=k.split('.'),prop=parts.at(-1)
    const o=parts.slice(0,-1).reduce((a,b)=>a[b],r)
    let v=t.value
    if(t.type==='number'||prop==='parentLine')v=v===''?null:Number(v)
    if(prop==='foodVersion'&&v==null)v=0
    if(o[prop]===v)return
    if(prop==='name'){
      r.ingredients[parts[1]]=C.chooseFood(o,v,seed);rerender=true
    }else{
      o[prop]=v
      if(prop==='course'){
        r.slots=['breakfast','snack'].includes(v)?[v]:['lunch','dinner'];rerender=true
      }
      if(k.startsWith('ingredients.')&&['spec','state','foodId','foodVersion','compositionRef'].includes(prop)){
        o.mappingRef=''
        const el=document.querySelector('[data-key="ingredients.'+parts[1]+'.mappingRef"]')
        if(el)el.value=''
      }
    }
    invalidate(k)
  }else return
  mark()
  if(rerender)render()
  else {summary();if(['title','method','artKey','slots','prepMinutes','cookMinutes'].includes(k)||t.dataset.slot){hero();library()}}
}
function addRows(arr){
  const next={...db,records:[...arr,...db.records]}
  C.restore(next,seed)
  db=next;mark();save();clearFilters();focusRecord(arr[0]);$('list').scrollTop=0
}
function handle(action,v){
  if(action==='close'){$('modal').close();return}
  if(action==='raw'){download('本机原始记录.json',shelf.raw());return}
  if(blocked)return
  if(action==='files')return files()
  if(action==='dictionary')return dictionary()
  if(action==='related'){
    $('modal').close();clearFilters();$('search').value=v;library()
    $('list').scrollTop=0;$('library').scrollIntoView({block:'nearest'});return
  }
  if(action==='print')return printForm()
  if(action==='goPrint')return window.print()
  if(action==='import'){$('file').click();return}
  if(action==='one'||action==='all')return download('初月-'+(action==='one'?r.recipeId:'全部内审')+'-'+date()+'.json',C.exchange(action==='one'?[r]:db.records))
  if(action==='csv')return download('初月-审校清单-'+date()+'.csv',C.csv(db.records,seed,date()),'text/csv;charset=utf-8')
  if(action==='pick'){save();return focusRecord(db.records.find(m=>m.recipeId===v))}
  if(action==='new'){addRows([C.draft(uid())]);document.querySelector('[data-key="title"]').focus();return}
  if(action==='expand'){
    const rows=pendingDrafts()
    if(rows.length)addRows(structuredClone(rows))
    return
  }
  if(action==='reset')return clearFilters()
  if(action==='tab')return goTab(v)
  if(action==='save'){if(save(true))toast('草稿已保存到本机');return}
  if(action==='view')return modal('历史版本 · 只读','<pre>'+esc(JSON.stringify(r.history[Number(v)],null,2))+'</pre>')
  if(action==='flow'){
    if(['退回','新版'].includes(v)&&!confirm('将归档当前版本，另起草稿。实测、核算及相关凭据需重新填写，继续吗？'))return
    changeFlow(v);return
  }
  if(r.status!=='草稿')return
  const food=action.endsWith('food')
  const arr=food?r.ingredients:r.steps
  if(action==='addfood'||action==='addstep'){
    if(arr.length>=100)throw Error('每份最多 100 行')
    arr.push(food?C.line(Math.max(0,...arr.map(i=>i.line))+1):'')
  }else if(action==='delstep'||action==='delfood'){
    if(food&&arr.some(i=>i.parentLine===arr[+v].line))throw Error('请先调整该行的下级配料')
    if(!confirm('确认移除这一行？'))return
    arr.splice(+v,1)
  }else return
  invalidate(food?'ingredients':'steps');mark();render()
  if(action.startsWith('add'))document.querySelector('[data-key="'+(food?'ingredients.'+(arr.length-1)+'.name':'steps.'+(arr.length-1))+'"]')?.focus()
}
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-act]')
  if(!button)return
  try{handle(button.dataset.act,button.dataset.val)}catch(err){toast(err.message)}
})
$('content').addEventListener('input',e=>{
  const t=e.target
  if(t.list||t.tagName==='SELECT'||t.type==='checkbox')return
  edit(t)
})
$('content').addEventListener('change',e=>{
  const t=e.target
  if(t.list||t.tagName==='SELECT'||t.type==='checkbox')edit(t)
})
$('file').onchange=async e=>{
  const file=e.target.files[0]
  if(!file)return
  try{
    if(file.size>12*1024*1024)throw Error('文件超过 12 MB，请分批导入')
    const rows=importedRows(C,await file.text(),uid,db.records,additions)
    if(!rows.length){alert('这些预置试做稿均已在库，已保留当前版本。');return}
    if(!confirm('将新增 '+rows.length+' 份未审草稿副本，继续吗？'))return
    addRows(rows);$('modal').close();toast('已新增 '+rows.length+' 份草稿')
  }catch(err){alert('导入失败，原数据保留。'+err.message)}
  finally{e.target.value=''}
}
window.addEventListener('pagehide',()=>{if(dirty)save()})
window.addEventListener('beforeunload',e=>{if(dirty&&!save()){e.preventDefault();e.returnValue=''}})
window.addEventListener('storage',e=>{if(e.key===shelfKey||e.key===null)warning('其他页面已修改本机资料。若本页还有修改，请先导出，再刷新。')})
try{
  shelf=window.openShelf(window.localStorage,shelfKey)
  const loaded=shelf.load()
  db=loaded?C.restore(loaded,seed):C.initial(seed)
  if(!loaded)db.records.push(...structuredClone(pendingDrafts()))
  $('saved').textContent=loaded?'已保存到本机':'本机自动保存'
}catch(e){
  let raw=null
  try{raw=shelf?.raw()}catch(_){}
  if(raw!==null){
    blocked=true;warning('本机资料无法验证，已停止写入。')
    modal('请保留本机记录','<p>'+esc(e.message)+'</p>'+btn('raw','下载原始记录','solid'));return
  }
  temporary=true;db=C.initial(seed);db.records.push(...structuredClone(pendingDrafts()));warning('浏览器不允许保存，请先导出 JSON 再离开。')
}
const favorites=['set-meat-tomato-egg','set-staple-pumpkin','set-veg-cabbage','set-soup-gourd','set-meat-chicken']
if(!db.records.some(x=>x.recipeId.startsWith('local-')))db.records.sort((a,b)=>(favorites.indexOf(a.recipeId)+1||100)-(favorites.indexOf(b.recipeId)+1||100))
r=db.records[0]
$('course').innerHTML=options({'':'全部分类',...C.courses},'')
$('status').innerHTML=options({'':'全部状态',...Object.fromEntries(phases.map(k=>[k,k]))},'')
$('search').oninput=$('course').onchange=$('status').onchange=library
render()
})()
