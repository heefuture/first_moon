'use strict'
// Static local report. No DB connection, credential fields, network or edits.
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const list=arr=>arr.map(s=>'<li>'+esc(s)+'</li>').join('')
function render({rows,foods,day,release,priority,results,reference,sample}){
  const lookup=new Map(foods.map(f=>[f.name,f]))
  const chips=foods.map(f=>'<button class="chip" data-food="'+esc(f.name)+'">'+esc(f.name)+' <b>'+esc(f.count)+'</b></button>').join('')
  const cards=rows.map(r=>{
    const priorityTag=priority.includes(r.id)
    const risks=r.foodNames.filter(n=>!lookup.get(n).id&&!n.endsWith('水'))
    const pic=r.image&&/^[a-zA-Z0-9+/]+=*$/.test(r.image)?'<img src="data:image/png;base64,'+r.image+'" alt="">':'<span class="pic">图</span>'
    return `<details data-title="${esc([r.title,r.id,r.course,...r.foodNames].join(' '))}" data-foods="${esc(JSON.stringify(r.foodNames))}"
      data-filter="${[priorityTag?'pilot':'',r.nutrition.length?'nutrition':'',r.rights.length?'rights':'',risks.length?'spec':'',r.allergens.length?'allergen':''].join(' ')}">
      <summary>${pic}<span><small>${esc(r.course)} · ${esc(r.id)}${priorityTag?'　<b>首轮试做</b>':''}</small>
        <strong>${esc(r.title)}</strong><span class="muted">${esc(r.ingredients.join('　'))}</span></span>
        <span class="state">${esc(r.proof)}<small>营养待办 ${r.nutrition.length}　权益待办 ${r.rights.length}</small></span><i>＋</i></summary>
      <article>
        <p>发布修订 ${esc(r.revision)}　工作稿 ${esc(r.draft||'待核对')} · ${esc(r.stage)}　预计 ${esc(r.minutes)} 分钟</p>
        <ol>${list(r.steps)}</ol>
        <h3>食材与称量</h3>
        ${r.foodNames.map(n=>{const f=lookup.get(n);return '<p><b>'+esc(n)+'</b>　'+esc(f.id?'待核对 FDC '+f.id+' · '+f.description:f.status)+'<br>'+esc(f.action)+'</p>'}).join('')}
        <p class="note">忌口标签提示　${esc(r.allergens.join('、')||'未命中现有标签')}。仍需核实完整配料与交叉接触。</p>
        <ul>${list(r.checks)}</ul>
        <div class="pair"><section><h3>营养待办</h3><ul>${list(r.nutrition)}</ul></section>
        <section><h3>权益待办</h3><ul>${list(r.rights)}</ul>
        <p>文字线索　${esc(r.source)}</p><p>配图版本　${esc(r.art)}</p><p>图集线索　${esc(r.sheet||'待核实')}</p>
        <small>发布图 SHA-256　${esc(r.imageHash||'未校验')}</small></section></div>
      </article></details>`
  }).join('')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>初月 · 菜谱双复核</title><style>
*{box-sizing:border-box}body{margin:0;background:#fbf8f4;color:#402f27;font:15px/1.6 system-ui,'Microsoft YaHei',sans-serif;overflow-wrap:anywhere}
main{max-width:1070px;margin:36px auto;padding:0 20px 60px}header{border-radius:24px;background:#4a3026;color:#fff4e6;padding:28px 32px}
header b{color:#ffbe8d;letter-spacing:2px}h1{margin:6px 0;font-size:30px;letter-spacing:1px}header p{margin:0}h3{margin:10px 0 4px}p{margin:7px 0}
.stats,.pair{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:16px 0}section,.stats div,details,.bar{background:white;border:1px solid #f1e5dc;border-radius:15px}
.stats div,section{padding:14px 19px}.stats strong{font-size:28px;color:#ba4a20;display:block}.stats span,.muted,small{font-size:13px;color:#80675b}
.note{color:#8f441f;background:#fff0df;border-radius:10px;padding:9px 14px}
.bar{margin:18px 0 14px;padding:16px}.controls{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px}
input,select,button{font:inherit;border-radius:10px;background:#fff;border:1px solid #e7dad0;padding:9px 12px;color:inherit;max-width:100%;min-width:0}input{flex:1;min-width:160px}
button,summary{cursor:pointer}button:hover,button[aria-pressed=true]{background:#a43d1c;color:#fff}button[aria-pressed=true] b,button:hover b{color:white}
.chip{padding:4px 10px;font-size:14px;border-radius:20px;margin:4px 4px 0 0}b{color:#b5421c}#chips:not(.all) button:nth-child(n+10){display:none}
#more{font-size:14px;padding:4px 8px;border:none;color:#944420;background:#fff2e4}
details{margin:9px 0}summary{display:grid;grid-template-columns:66px 1fr 210px 30px;gap:16px;align-items:center;padding:14px 18px;list-style:none}
summary::-webkit-details-marker{display:none}small,summary strong{display:block}summary strong{font-size:18px}
img,.pic{width:66px;height:66px;background:#fff7ed;object-fit:contain;border-radius:14px;text-align:center;line-height:66px}
i{font-size:22px;color:#ae4417;font-style:normal}details[open] i{transform:rotate(45deg)}details[open]{border-color:#dfaa8d}
article{border-top:1px solid #f4ece3;padding:16px 24px}ul,ol{padding-left:21px;margin:6px 0}.pair{grid-template-columns:1fr 1fr}section{background:#fffcf8}
@media(max-width:700px){main{margin:14px auto;padding:0 12px 36px}header{padding:20px}h1{font-size:25px}.stats{grid-template-columns:1fr 1fr;gap:7px}.stats div{padding:9px 14px}
summary{grid-template-columns:46px 1fr 20px;padding:12px;gap:9px}.state{grid-area:2/2/3/4;font-size:13px}img,.pic{width:46px;height:46px}article{padding:12px}.pair{grid-template-columns:1fr}input{flex-basis:100%}.controls{gap:6px}}
</style></head><body><main>
<header><b>初月　/　内容运营</b><h1>菜谱双复核</h1>
<p>${sample?'内置样例 · 不代表工作区':'本机工作区'}　${esc(release)}　·　${esc(day)}　·　仅供内部核对</p></header>
<div class="stats"><div><span>当前菜谱</span><strong>${rows.length}</strong></div>
<div><span>食材种类</span><strong>${foods.length}</strong></div>
<div><span>可校验版本图</span><strong>${results.images} / ${results.requiredImages}</strong></div>
<div><span>有效双复核记录</span><strong>${results.reviewed} / ${rows.length}</strong></div></div>
<p class="note">只读快照。工作稿待办与下发记录分开核对。自动检查不能代替试做、独立双人复核和授权原件查验。</p>
<div class="bar"><div class="controls">
<input type="search" aria-label="搜索菜谱" placeholder="搜索菜名、编号、类别或食材">
<select aria-label="查看范围"><option value="">全部菜谱</option><option value="pilot">首轮试做</option><option value="nutrition">有营养待办</option><option value="rights">有权益待办</option><option value="spec">需补食材依据</option><option value="allergen">含忌口标签提示</option></select><button id="reset">重置</button></div>
<small>按食材筛选 · 数字为涉及菜数</small><span id="chips">${chips}</span><button id="more">展开全部食材</button></div>
<div id="count" role="status"></div>${cards}
<p class="muted">${reference?'候选线索来自 USDA FoodData Central · Foundation Foods。成分与授权仍需逐项核实。':'未载入固定版本成分包。'} 同目录 01–07 表供试做和复核记录。请在运营后台完成正式录入。</p>
</main><script>
const input=document.querySelector('input'),select=document.querySelector('select'),chips=document.querySelector('#chips')
let food=''
function update(){
 let n=0
 for(const d of document.querySelectorAll('details')){
   d.hidden=!(d.dataset.title.toLowerCase().includes(input.value.trim().toLowerCase())&&
      (!select.value||d.dataset.filter.split(' ').includes(select.value))&&(!food||JSON.parse(d.dataset.foods).includes(food)))
   if(!d.hidden)n++
 }
 for(const b of chips.children)b.setAttribute('aria-pressed',String(food===b.dataset.food))
 document.querySelector('#count').textContent=(food?food+' · ':'')+(n?'显示 '+n+' 份，展开查看复核材料':'没有匹配项，请调整筛选条件')
}
chips.onclick=e=>{const b=e.target.closest('button');if(b){food=food===b.dataset.food?'':b.dataset.food;update()}}
document.querySelector('#more').onclick=e=>{e.target.textContent=chips.classList.toggle('all')?'收起':'展开全部食材'}
document.querySelector('#reset').onclick=()=>{food=input.value=select.value='';update()}
input.oninput=select.onchange=update
update()
</script></body></html>`
}
module.exports={render}
