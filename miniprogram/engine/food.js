'use strict'

// A household exclusion can cover a whole group. A cupboard match must refer to
// the actual ingredient, not another product from the same group.
const groups=[
  ['鱼类','鱼','鲈鱼','鲈鱼肉','鳕鱼','鳕鱼肉'],['虾类','虾','虾仁'],
  ['奶类','牛奶','原味酸奶','酸奶','乳制品'],
  ['鸡蛋','蛋','蛋类','全蛋'],
  ['大豆','北豆腐','豆腐','豆制品','大豆制品','毛豆'],
  ['鸡肉','鸡胸肉','熟鸡肉','熟鸡胸肉'],
  ['猪肉','猪肉末','瘦猪肉末'],['牛肉','牛肉末','瘦牛肉末'],
  ['小麦','小麦挂面','小麦馒头','小麦馒头片','全麦粉','挂面','馒头'],['大米','熟米饭','米饭','米粉','鲜米粉'],
  ['玉米','玉米粒','玉米面'],['鲜香菇','香菇'],['番茄','西红柿'],['水','汤底用水']
]
const aliases=new Map()
for(const group of groups)for(const name of group)aliases.set(name,group[0])
function nameOf(s){
  if(typeof s!=='string')return ''
  const raw=s.replace(/\s/g,'').replace(/\d+(?:\.\d+)?(毫升|克|个)$/,'')
  return raw==='西红柿'?'番茄':raw==='香菇'?'鲜香菇':raw
}
function groupOf(s){
  const name=nameOf(s)
  return aliases.get(name)||name
}
function describe(m){
  if(!Array.isArray(m.ingredients)||!m.ingredients.length||!Array.isArray(m.tags))throw Error('缺少配料记录')
  const names=m.ingredients.map(nameOf)
  if(names.some(n=>!n))throw Error('存在未知用料')
  const groups=Array.from(new Set(names.concat(m.tags).map(groupOf)))
  return {
    groups,
    main:groups.filter(x=>['水','盐','菜籽油'].indexOf(x)===-1),
    needs:names.filter(x=>['熟鸡肉','熟鸡胸肉','熟米饭'].indexOf(x)!==-1),
    materials:names.filter(x=>['水','盐','菜籽油'].indexOf(groupOf(x))===-1)
  }
}
function weatherHint(weather){
  if(!weather)return ''
  const {temp,humidity}=weather
  if(!Number.isFinite(temp)||!Number.isFinite(humidity)||temp>60||temp< -60||humidity<0||humidity>100)return ''
  if(temp>=28||(temp>=25&&humidity>=75))return 'fresh'
  return temp<=12?'warm':''
}
module.exports={nameOf,groupOf,describe,weatherHint}
