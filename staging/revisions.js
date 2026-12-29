'use strict'

function next(current,action){
  const s=JSON.parse(JSON.stringify(current))
  if(action==='remove'){
    if(!s.blocked.includes('sim-meat-1')){
      s.blocked.push('sim-meat-1')
      s.blockRevision++
    }
  }else if(action==='pause'){
    s.state='paused'
  }else if(action==='resume'){
    s.state='active'
  }else if(action==='update'){
    if(!s.items.some(x=>x.id==='sim-meat-4')){
      s.items.push({id:'sim-meat-4',course:'meat',title:'新增样本 · 清蒸肉饼',minutes:18,
        tags:['猪肉'],ingredients:['测试配料'],steps:['测试菜谱，仅用于确认更新。']})
    }
  }else throw Error('INVALID_ACTION')
  s.generation++
  s.releaseId='test-r'+s.generation
  return s
}
module.exports={next}
