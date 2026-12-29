'use strict'
function copyText(meal){
  return [meal.title+'（'+(meal.people||1)+' 人份）','食材','• '+meal.ingredients.join('\n• '),'做法',
    ...meal.steps.map((s,i)=>(i+1)+'. '+s)].join('\n')
}
module.exports={copyText}
