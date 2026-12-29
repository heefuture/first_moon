'use strict'
function renderStructure(){
  const info=r.structure,card=$('structure')
  card.hidden=false
  const label=info.missing.length?'未出现 '+info.missing.join('、'):'六类食物均有安排'
  card.innerHTML='<div><strong>全天搭配</strong><span>'+info.kinds.length+' 种食材 · '+esc(label)+'</span></div>'+
    '<div>'+btn('structure','看每人用量 ›','','link')+btn('compare','42 天版本对照','','review')+'</div>'
}
function showStructure(){
  const info=r.structure,q=info.portions
  const lines=[['蔬菜与菌菇',q.vegetablesG+' 克'],['水果',q.fruitG+' 克'],['大豆及制品',q.soyG+' 克'],
    ['奶类','牛奶 '+q.milkMl+' 毫升 · 酸奶 '+q.yogurtG+' 克']]
  dialog('全天搭配 · 每人一份','<p>含早餐、午餐、晚餐'+(p.snack?'和加餐':'')+'。仅汇总当前已选菜谱标注的原料量。</p>'+
    '<div class="foodgroups">'+info.groups.map(g=>'<span>'+esc(g)+'</span>').join('')+'</div>'+
    (info.missing.length?'<p>本次没有安排 '+esc(info.missing.join('、'))+'。</p>':'')+
    '<h3>部分食材的配方用量</h3>'+lines.map(([k,n])=>'<div class="score"><span>'+k+'</span><b>'+n+'</b></div>').join('')+
    '<p>含量按原配方汇总。牛奶和酸奶分别列出，豆腐与毛豆按各自原重相加。没有换算成统一营养当量。</p>'+
    '<h3>当天食材 · '+info.kinds.length+' 种</h3><p>'+esc(info.kinds.join('、'))+'</p>'+
    '<p>同类来源合并，例如米饭与米粉都计为大米。油、盐、水和蒜不计入种数。</p>'+
    '<p>规则会优先补充缺少的食物类别，兼顾全谷杂豆、绿叶蔬菜和午晚主菜变化。食材种类只反映搭配，无法据此判断能量、蛋白质、铁或钙是否足够。</p>'+
    btn('bill','查看全家备料清单','','solid'))
}
function showComparison(){
  const pairs=payload.comparison
  const choices=Object.fromEntries(pairs.map((x,i)=>[i,x.label]))
  const days=Object.fromEntries(Array.from({length:42},(_,i)=>[i,'第 '+(i+1)+' 天']))
  dialog('42 天版本对照','<div id="pair"><label>固定场景<select id="casePick">'+opts(choices,active>=0&&active<6?active:0)+'</select></label>'+
    '<label>逐日查看<select id="dayPick">'+opts(days,p.day>0&&p.day<=42?p.day-1:0)+'</select></label></div>'+
    '<div id="results"></div><p>每天用相同的示例库存独立试算，不读取本页的修改和口味记录。每组 84 餐，只有四道配齐才计入时间和整餐组合。与前一天重复的菜按出现次数统计。六类指谷薯杂豆、蔬菜菌菇、水果、鱼禽肉蛋、大豆及制品、奶类，出现不代表份量充足。</p>')
  function update(){
    const {before,after,note}=pairs[+$('casePick').value],index=+$('dayPick').value
    const rows=[['配齐并在目标内','within',' 餐'],['每餐平均估时','minutes',' 分'],['不同整餐','distinct',' 套'],
      ['与前一天重复','adjacent',' 次'],['与前天重复','twoDays',' 次'],['最长连续出现','streak',' 天'],['日均食材','kinds',' 种'],['全天涵盖六类','six',' 天']]
    function mealCard(label,stats){
      const d=stats.daily[index]
      return '<div class="comparecard"><b>'+label+'</b><small>全天 '+d.kinds+' 种食材</small>'+
        ['lunch','dinner'].map(slot=>'<div><strong>'+slots[slot]+' · '+d[slot].minutes+' 分钟'+(d[slot].complete?'':' · 缺菜')+'</strong>'+
          '<p>'+esc(d[slot].menu.join('、'))+'</p></div>').join('')+'</div>'
    }
    const val=(row,k,u)=>row[k]==null?'—':row[k]+u
    $('results').innerHTML='<table><thead><tr><th>42 天合计或均值</th><th>P3.1</th><th>P3.2</th></tr></thead><tbody>'+
      rows.map(([label,k,u])=>'<tr><td>'+label+'</td><td>'+val(before,k,u)+'</td><td>'+val(after,k,u)+'</td></tr>').join('')+
      '</tbody></table>'+(note?'<p class="buffer">'+esc(note)+'</p>':'')+
      '<h3>第 '+(index+1)+' 天的午晚餐</h3><div class="versus">'+mealCard('P3.1',before)+mealCard('P3.2',after)+'</div>'
  }
  $('casePick').onchange=update
  $('dayPick').onchange=update
  update()
}
