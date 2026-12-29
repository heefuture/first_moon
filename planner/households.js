'use strict'
const {base,lunch}=require('./cases')
const cupboard=[
  ['熟米饭',240],['南瓜',130],['番茄',180],['鸡蛋',3,'个'],['小白菜',200],
  ['猪肉',120],['冬瓜',180],['北豆腐',160],['虾仁',170],['鲜香菇',120],['苹果',240]
].map(([name,qty,unit='克'])=>({name,qty,unit}))
const without=['鸡蛋','猪肉','鸡肉','牛肉']
const initial={...base,people:2,burners:2,limit:55,inventory:cupboard,snack:true,exclude:[]}
const fixed={breakfast:'soup-tofu-cabbage',...lunch}
const scenarios=[
  ['两人有备料',{}],
  ['四人同库存',{people:4}],
  ['四人单灶',{people:4,burners:1}],
  ['40 分钟开饭',{limit:40}],
  ['不吃蛋和禽畜肉',{exclude:without}],
  ['再排除鱼虾',{exclude:[...without,'鱼类','虾类']}],
  ['固定午餐看份量',{locks:fixed}]
].map(([label,patch])=>({label,params:{...initial,...patch}}))
module.exports={scenarios,initial,fixed,cupboard}
