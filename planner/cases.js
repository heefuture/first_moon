'use strict'
const hot={temp:30,humidity:72}
const cold={temp:9,humidity:56}
const base={date:'2026-01-18',day:18,weather:null}
const supplies=['熟米饭','北豆腐','番茄','鸡蛋','小白菜','冬瓜','猪肉','西兰花','熟鸡肉','鲜香菇','苹果']
const lunch={'lunch.staple':'set-staple-pumpkin','lunch.meat':'set-meat-tomato-egg',
  'lunch.veg':'set-veg-cabbage','lunch.soup':'set-soup-gourd'}
const scenarios=[
  ['日常轮换','固定日期，不填天气、库存或历史。',{}],
  ['炎热天气','只改变模拟天气，清爽做法得到少量加分。',{weather:hot}],
  ['寒冷天气','只改变模拟天气，温热做法得到少量加分。',{weather:cold}],
  ['首周口感','同一日期改成第 4 天，比较软烂做法的数量。',{day:4}],
  ['家有备料','优先用现有食材，另列还需准备的原料。',{pantry:supplies,prefer:['番茄']}],
  ['忌蛋快手','偏好和库存中都有鸡蛋，排除项优先。单道估时最多 20 分钟。',{exclude:['鸡蛋'],prefer:['鸡蛋','番茄'],pantry:supplies,quick:true}],
  ['近三天已选','模拟三天内的确认记录，自动推荐本身不会成为历史。',{history:[]}],
  ['手选后忌蛋','手选午餐后排除蛋类。保留同餐其余三道，只补荤菜。',{locks:lunch,exclude:['蛋类']}],
  ['荤菜不足','同时排除蛋、鸡、猪、牛，检查空位提示。',{exclude:['鸡蛋','鸡肉','猪肉','牛肉'],snack:false}]
]
function makeCases(simulate){
  const origin=simulate(base)
  return scenarios.map(([label,note,patch])=>{
    const params={...base,...patch}
    if(patch.history)params.history=[
      {confirmed:true,date:'2026-01-17',ids:[origin.picked.breakfast.id,origin.picked['lunch.meat'].id]},
      {confirmed:true,date:'2026-01-16',ids:[origin.picked['lunch.veg'].id]},
      {confirmed:true,date:'2026-01-15',ids:[origin.picked['dinner.soup'].id]}
    ]
    return {label,note,params}
  })
}
module.exports={makeCases,hot,cold,base,lunch,supplies}
