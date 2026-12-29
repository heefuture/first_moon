'use strict'
// Replicate the P1 pilot by stable ids. No private sheets or approval fields enter the simulator.
const {catalog}=require('../miniprogram/recipes/generate')
const {pictureKey}=require('../miniprogram/recipes/pictures')
const breakfast=new Set([
  'soup-egg-tomato','soup-tofu-cabbage','soup-beef-mushroom',
  'porridge-egg-carrot','porridge-chicken-pumpkin','porridge-pork-spinach',
  'steam-chicken-zucchini','steam-tofu-carrot','steam-tofu-broccoli',
  'vermicelli-beef-zucchini','vermicelli-pork-cabbage','vermicelli-tofu-spinach'
])
const pilot=catalog.filter(m=>m.course||m.slots.includes('snack')||breakfast.has(m.id)).map(m=>{
  const course=m.course||(breakfast.has(m.id)?'breakfast':'snack')
  const {id,title,method,minutes,tags,ingredients,climate,soft,steps}=m
  return {id,title,course,method,minutes,tags,ingredients,climate,soft,steps,art:pictureKey(m)}
})
if(pilot.length!==50||new Set(pilot.map(m=>m.id)).size!==50)throw Error('首批目录改变，请复核后再试算')
module.exports={pilot}
