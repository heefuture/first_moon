// 午晚餐的单道试做菜。菜名、用料和食材排除标签一起生成。
// 原料中的熟饭、熟鸡肉按已备好计时。没有审校的组合只用于试用。
const courses=[]
function add(course,key,title,method,minutes,climate,soft,foods,steps,extra={}){
  const tags=Object.keys(foods)
  const ingredients=tags.map(name=>(name==='大米'?'熟米饭':name==='鸡肉'?'熟鸡肉':name==='大豆'?'北豆腐':name)+' '+foods[name])
  if(extra.oil){tags.push('菜籽油');ingredients.push('菜籽油 3 毫升')}
  if(extra.water)ingredients.push('水 '+extra.water+' 毫升')
  const names=Object.keys(foods).map(n=>n==='大豆'?'豆腐':n==='大米'?'米饭':n)
  courses.push({id:'set-'+course+'-'+key,course,title,method,minutes,climate,soft,
    slots:['lunch','dinner'],tags,ingredients,steps,summary:names.join('、'),
    veg:extra.veg||'',protein:extra.protein||''})
}

add('staple','rice','白米饭','蒸热',8,'fresh',true,{'大米':'120 克'},[
  '把新鲜煮好的米饭盛入耐热小碗，轻轻拨松。','放入蒸锅，蒸至中心热透。'])
for(const [key,name,cut] of [['pumpkin','南瓜','去皮去籽，切小丁'],['carrot','胡萝卜','去皮，切小丁'],['sweet','红薯','去皮，切小丁']]){
  add('staple',key,name+'焖饭','焖煮',18,'warm',true,{'大米':'90 克',[name]:'50 克'},[
    name+'洗净'+cut+'，放入锅中加水，加盖焖软。','铺上刚煮熟的米饭，焖至热透，拌匀盛出。'
  ],{water:60,veg:name})
}
add('staple','potato','土豆泥','蒸制',18,'fresh',true,{'土豆':'170 克'},[
  '土豆洗净去皮，切成薄片。','放入蒸锅蒸至软烂，趁热压成细泥。'],{veg:'土豆'})
add('staple','sweet-steam','清蒸红薯','清蒸',20,'fresh',true,{'红薯':'150 克'},[
  '红薯洗净去皮，切成均匀小块。','水开后上锅，蒸到中心松软熟透。'],{veg:'红薯'})
add('staple','millet','小米南瓜粥','慢煮',30,'warm',true,{'小米':'35 克','南瓜':'60 克'},[
  '南瓜洗净去皮去籽切丁，小米淘洗干净。','小米加水煮开后转小火，加入南瓜，煮至米粒开花、南瓜软烂。'],{veg:'南瓜',water:350})
add('staple','bun','小麦馒头','蒸热',12,'warm',true,{'小麦':'馒头 1 个'},[
  '将熟馒头放入蒸屉，锅底加足水。','水开后蒸至馒头中心热透，取出装盘。'])

const meat=[
  ['tomato-beef','番茄牛肉末','番茄','牛肉','末','切小丁','焖煮',18,'warm'],
  ['chicken','香菇鸡片','鲜香菇','鸡肉','片','去蒂切薄片','快炒',15,'fresh'],
  ['pepper','甜椒炒肉丝','甜椒','猪肉','丝','去蒂去籽切丝','快炒',16,'fresh'],
  ['zucchini','西葫芦炒蛋','西葫芦','鸡蛋','','切薄片','快炒',12,'fresh'],
  ['tomato-egg','番茄炒蛋','番茄','鸡蛋','','切小块','快炒',12,'fresh'],
  ['carrot','胡萝卜焖鸡块','胡萝卜','鸡肉','块','去皮切小丁','焖煮',20,'warm'],
  ['beef','土豆炖牛肉','土豆','牛肉','小块','去皮切小块','炖煮',55,'warm'],
  ['pork','南瓜蒸肉末','南瓜','猪肉','末','去皮去籽切薄片','清蒸',20,'fresh']
]
for(const [key,title,veg,protein,part,cut,method,minutes,climate] of meat){
  const egg=protein==='鸡蛋',steam=method==='清蒸',stew=method==='炖煮'
  const prepare=egg?'鸡蛋磕入碗中打匀，洗净双手。':protein==='鸡肉'?'用干净刀板将刚煮熟的鸡肉切'+part+'。':
    '另用生食砧板将瘦'+protein+(part==='末'?'剁成末':'切成'+part)+'，洗净双手。'
  const cook=egg?'倒入蛋液，炒至完全凝固':protein==='鸡肉'?'放入熟鸡肉炒至热透':'放入'+protein+part+'炒散至完全熟透'
  const steps=[veg+'洗净，'+cut+'。'+prepare]
  if(steam)steps.push('将南瓜片平铺在浅盘，肉末薄薄铺在上面。','水开后上锅蒸至肉末完全熟透、南瓜软烂。')
  else if(stew)steps.push('锅中放牛肉，加水烧开撇去浮沫，转小火炖至牛肉熟软。','加入土豆继续炖至软烂，如需补水，另记添入的热水量。')
  else steps.push('热锅加油，'+cook+'，盛入净盘。','锅内加入'+veg+'和水，焖至熟软，倒回'+protein+'拌匀，再次加热至热透。')
  add('meat',key,title,method,minutes,climate,egg||steam||stew||part==='末',
    {[protein]:egg?'1 个':'65 克',[veg]:'60 克'},steps,{veg,protein,oil:!steam&&!stew,water:steam?0:stew?400:45})
}

for(const [key,veg,cut,method] of [
  ['broccoli','西兰花','分成小朵','清炒'],['cabbage','小白菜','菜梗、菜叶分别切段','清炒'],
  ['carrot','胡萝卜','去皮切薄片','清蒸'],['zucchini','西葫芦','切薄片','清炒'],
  ['pumpkin','南瓜','去皮去籽切片','清蒸'],['spinach','菠菜','另用沸水焯烫，沥干后切段','清炒'],
  ['mushroom','鲜香菇','去蒂切片','焖煮'],['gourd','冬瓜','去皮去瓤切薄片','焖煮']
]){
  const fried=method==='清炒',steam=method==='清蒸'
  const cook=steam?'铺入浅盘，水开后上锅蒸至软熟。':fried?
    '锅中加油，放入'+veg+'翻炒，加水焖至蔬菜熟软。':
    '加水煮开，放入'+veg+'小火焖至软熟入味，收汁盛出。'
  add('veg',key,method+veg,method,fried?10:15,fried?'fresh':'warm',!fried||veg==='菠菜',
    {[veg]:'100 克'},[veg+'洗净，'+cut+'。',cook],{veg,oil:fried,water:steam?0:fried?35:120})
}

for(const [key,title,veg,cut,second,climate] of [
  ['egg','番茄蛋花汤','番茄','切小块','鸡蛋','fresh'],
  ['spinach','菠菜豆腐汤','菠菜','另用沸水焯烫，沥干后切段','大豆','fresh'],
  ['gourd','冬瓜肉片汤','冬瓜','去皮去瓤切薄片','猪肉','warm'],
  ['chicken','香菇鸡丝汤','鲜香菇','去蒂切片','鸡肉','warm'],
  ['pumpkin','南瓜浓汤','南瓜','去皮去籽切小丁','','warm'],
  ['tofu','小白菜豆腐汤','小白菜','切小段','大豆','fresh'],
  ['carrot','胡萝卜玉米汤','胡萝卜','去皮切丁','玉米','warm'],
  ['zucchini','西葫芦蛋花汤','西葫芦','切薄片','鸡蛋','fresh']
]){
  const foods={[veg]:'70 克'}
  const extras={
    '鸡蛋':['1 个','鸡蛋打匀，洗净双手。','缓缓淋入蛋液，煮至蛋花完全凝固。'],
    '大豆':['50 克','豆腐切小丁。','放入豆腐丁，再煮至中心热透。'],
    '猪肉':['40 克','另用生食砧板把瘦猪肉切薄片，洗净双手。','将肉片逐片下锅，煮至完全熟透。'],
    '鸡肉':['40 克','用干净餐具将刚煮熟的鸡肉拆成细丝。','放入鸡丝，再次煮至热透。'],
    '玉米':['粒 40 克','玉米粒洗净。','加入玉米粒，继续煮至完全熟软。']
  }
  if(second)foods[second]=extras[second][0]
  add('soup',key,title,'煮汤',climate==='warm'?20:12,climate,true,foods,[
    veg+'洗净，'+cut+'。'+(second?extras[second][1]:''),
    '锅内加水煮沸，放入'+veg+'煮软。',second?extras[second][2]:'用勺将南瓜压成细泥，搅匀后重新煮开。'
  ],{veg,protein:second==='玉米'?'':second,water:280})
}
module.exports={courses}
