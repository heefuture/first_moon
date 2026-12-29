// 一份家常菜的试做量，不以月子天数推算个人营养需求。食材和步骤来自同一份结构数据。
const mains = [
  {key:'egg',label:'鸡蛋',portion:'鸡蛋 1 个',tag:'鸡蛋',
    prepare:'鸡蛋打入干净的碗中搅匀', cook:'淋入蛋液，煮至蛋液完全凝固', fast:'先炒熟蛋液，盛入净盘备用'},
  {key:'tofu',label:'豆腐',portion:'北豆腐 100 克',tag:'大豆',
    prepare:'豆腐切小丁',cook:'放入豆腐丁煮至中心热透',fast:'放入豆腐丁，煎至两面微黄并热透，用净盘盛出'},
  {key:'chicken',label:'鸡丝',portion:'熟鸡胸肉 75 克',tag:'鸡肉',
    prepare:'将刚煮熟的鸡胸肉撕成细丝',cook:'加入鸡丝煮至热透',fast:'把熟鸡丝略炒至热透，盛入净盘'},
  {key:'beef',label:'牛肉末',portion:'瘦牛肉末 75 克',tag:'牛肉',
    prepare:'另用生食砧板和容器备好牛肉末，洗净双手',cook:'将牛肉末分散放入，搅开后煮至完全熟透',fast:'放入牛肉末炒散并彻底炒熟，用净盘盛出'},
  {key:'pork',label:'瘦肉末',portion:'瘦猪肉末 75 克',tag:'猪肉',
    prepare:'另用生食砧板和容器备好瘦猪肉末，洗净双手',cook:'将瘦猪肉末分散放入，搅开后煮至完全熟透',fast:'将瘦猪肉末炒散并彻底炒熟，用净盘盛出'}
]
// 只组合适合该做法的蔬菜，蔬菜按可食部分计重。
const vegs = [
  ['tomato','番茄','切小丁','bowl soup porridge braise stew'],
  ['zucchini','西葫芦','切薄片','bowl soup braise steam'],
  ['cabbage','小白菜','菜梗切小粒，菜叶切细','bowl soup porridge braise stew'],
  ['carrot','胡萝卜','去皮切细丝','bowl soup porridge braise steam stew'],
  ['pumpkin','南瓜','去皮去籽切小丁','porridge braise'],
  ['broccoli','西兰花','切成小朵','bowl braise steam'],
  ['spinach','菠菜','焯水后切段','soup porridge'],
  ['mushroom','鲜香菇','去蒂切细丁','soup porridge braise stew']
]
const methods = [
  // key, 名称, 菜名后缀, 主食, 估时, 做法口味, 软质, 餐次
  ['bowl','快炒','盖饭','熟米饭 150 克',15,'fresh',false,'lunch dinner'],
  ['soup','汤煮','汤面','小麦挂面 65 克',18,'warm',true,'breakfast lunch dinner'],
  ['porridge','慢煮','粥','熟米饭 130 克',25,'warm',true,'breakfast dinner'],
  ['braise','焖煮','烩饭','熟米饭 150 克',20,'neutral',true,'lunch dinner'],
  ['stew','炖煮','炖土豆','土豆 180 克',30,'warm',true,'lunch dinner'],
  ['steam','清蒸','配米饭','熟米饭 150 克',18,'fresh',true,'breakfast lunch dinner'],
  ['vermicelli','快煮','米粉','鲜米粉 150 克',15,'fresh',true,'breakfast lunch dinner']
]
function buildMain(p,[v,veg,cut],[m,method,suffix,grain,minutes,climate,soft,slots]){
  const ingredients=[grain,p.portion,veg+' 100 克','盐 1 克']
  const steps=[veg+'洗净，'+cut+'。'+p.prepare+'。']
  const tags=[p.tag,veg,m==='soup'?'小麦':m==='stew'?'土豆':'大米']
  if(m==='stew'){
    ingredients.push('水 300 毫升')
    steps.push('土豆洗净去皮，切小块，加水煮至能用筷子穿透。',
      '加入'+veg+'炖至熟软。'+p.cook+'。','加盐调味，连土豆和配菜一起盛入碗中。')
  }else if(m==='steam'){
    steps.push('将'+veg+'和'+p.label+'平铺在浅盘中，撒盐拌匀。',
      '水开后入锅，蒸至蔬菜熟软、中心完全热透，配热米饭食用。')
  }else if(m==='bowl'){
    ingredients.push('菜籽油 5 毫升','水 30 毫升')
    tags.push('菜籽油')
    steps.push('热锅加油，'+p.fast+'。','锅中放入'+veg+'，加水焖至熟软，再把'+p.label+'回锅。','加盐炒匀，浇到热米饭上。')
  }else if(m==='soup'||m==='vermicelli'){
    const noodle=m==='soup'?'挂面':'鲜米粉'
    ingredients.push('汤底用水 400 毫升')
    steps.push('另锅用足量沸水按包装说明煮熟'+noodle+'，捞入碗中。',
      '煮沸汤底用水，下'+veg+'煮熟。'+p.cook+'。','加盐搅匀，连汤浇到'+noodle+'上。')
  }else{
    const water=m==='porridge'?380:100
    ingredients.push('水 '+water+' 毫升')
    steps.push('将'+veg+'和水放入锅中，煮开后转小火焖至熟软。',p.cook+'。',
      '加入热米饭，边搅拌边小火煮至'+(m==='porridge'?'米粒开花':'汤汁浓稠')+'，加盐拌匀。')
  }
  return {
    id:[m,p.key,v].join('-'),title:veg+p.label+suffix,method,minutes,climate,soft,
    protein:p.tag,veg,tags,slots:slots.split(' '),ingredients,steps,
    summary:[veg,p.label,grain.split(' ')[0]].join('、')
  }
}
function snacks(){
  const fruits=[['apple','苹果'],['pear','梨'],['banana','香蕉']]
  return [].concat(...fruits.map(([id,fruit])=>[
    {id:'steam-'+id,title:'蒸'+fruit,method:'清蒸',climate:'warm',minutes:12,soft:true,
      tags:[fruit],summary:fruit,ingredients:[fruit+' 100 克'],
      steps:[fruit+'洗净去皮，去掉不可食部分，切成小块。','放入耐热碗，水开后上锅蒸至软透。']},
    {id:'yogurt-'+id,title:fruit+'拌酸奶',method:'即拌',climate:'fresh',minutes:5,soft:false,
      tags:[fruit,'奶类'],summary:fruit+'、原味酸奶',ingredients:[fruit+' 80 克','原味酸奶 100 克'],
      steps:[fruit+'洗净去皮，去掉不可食部分，切小块。','用干净餐具加入原味酸奶拌匀，现做现吃。']}
  ].map(s=>Object.assign({slots:['snack'],veg:fruit,protein:s.tags.includes('奶类')?'奶类':''},s))))
}
function generate(){
  const list=snacks()
  for(const method of methods){
    const key=method[0]==='vermicelli'?'soup':method[0]
    for(const veg of vegs){
      if(!veg[3].split(' ').includes(key))continue
      for(const p of mains){
        if(method[0]==='steam' && !['chicken','tofu'].includes(p.key))continue
        if(method[0]==='stew' && p.key==='egg')continue
        list.push(buildMain(p,veg,method))
      }
    }
  }
  return list
}
const all=generate()
const {courses}=require('./courses')
// 原有主食组合保留给早餐；午晚餐只使用有独立分类和做法的菜。
const catalog=all.filter(m=>m.slots.includes('snack')||m.slots.includes('breakfast')).concat(courses)
const foods=Array.from(new Set(catalog.reduce((tags,r)=>tags.concat(r.tags),[])))
function copyText(meal){
  return [meal.title+'（'+(meal.people||1)+' 人份）','食材','• '+meal.ingredients.join('\n• '),'做法',
    ...meal.steps.map((s,i)=>(i+1)+'. '+s)].join('\n')
}
module.exports={all,catalog,foods,copyText}
