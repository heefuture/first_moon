'use strict'

// Kitchen planning estimates only. These reserves are not doneness instructions.
const precook=[
  {id:'pre-rice',name:'熟米饭',title:'预制米饭',prep:4,heat:26},
  {id:'pre-chicken',name:'熟鸡肉',title:'预制鸡肉',prep:5,heat:20},
  {id:'pre-breast',name:'熟鸡胸肉',title:'预制鸡胸肉',prep:5,heat:20}
]
const active=/炒|煎|炸/
const cold=/即拌|凉拌|冷拌/
const text=s=>typeof s==='string'&&s.trim().length>0

// One cook prepares the ingredients in sequence. Up to four dishes means at
// most 16 partitions. Keep hands-on frying on one lane, with steaming or soup
// allowed on the other. A single-lane schedule remains a valid two-lane option.
function phase(jobs,people,burners,time,timeline){
  const batches=Math.ceil(people/4)
  let total=0,handsOn=0
  for(let i=0;i<jobs.length;i++){
    const job=jobs[i]
    const prep=Math.ceil(job.prep*(100+18*(people-1))/100)
    if(timeline&&prep)timeline.push({id:job.id,title:job.title,start:time,end:time+prep,lane:'备料'})
    time+=prep
    job.work=job.heat*batches
    total+=job.work
    if(job.active)handsOn|=1<<i
  }
  let best=total,split=0
  if(burners===2&&jobs.length>1){
    for(let mask=1;mask<(1<<jobs.length);mask++){
      if(mask&handsOn)continue
      let second=0
      for(let i=0;i<jobs.length;i++)if(mask&(1<<i))second+=jobs[i].work
      const finish=Math.max(second,total-second)
      if(finish<best){best=finish;split=mask}
    }
  }
  if(timeline){
    const ends=[time,time]
    jobs.forEach((job,i)=>{
      if(!job.work)return
      const n=split&(1<<i)?1:0
      const start=ends[n]
      ends[n]+=job.work
      timeline.push({id:job.id,title:job.title,start,end:ends[n],lane:'灶 '+(n+1)})
    })
  }
  return time+best
}

function schedule(meals,{people=1,burners=1,ready=[]}={},timeline,notes){
  if(!Array.isArray(meals)||meals.length>4)throw Error('每餐最多排 4 道菜')
  if(!Number.isInteger(people)||people<1||people>8)throw Error('人数应为 1 至 8 的整数')
  if(burners!==1&&burners!==2)throw Error('灶眼数应为 1 或 2')
  if(!Array.isArray(ready)||!ready.every(text))throw Error('请提供已足量备好的熟食名称列表')
  if(!meals.length)return 0
  let needed=0
  const jobs=[]
  for(const m of meals){
    if(!m||!text(m.id)||!text(m.title)||!text(m.method)||!Number.isSafeInteger(m.minutes)||m.minutes<1||
      !Array.isArray(m.ingredients)||!m.ingredients.length)throw Error('缺少有效菜谱、用料或整分钟估时')
    for(const line of m.ingredients){
      if(!text(line))throw Error('用料格式错误')
      if(!line.includes('熟'))continue
      const name=line.replace(/\s/g,'').replace(/\d+(?:\.\d+)?(毫升|克|个)$/,'')
      for(let i=0;i<precook.length;i++)if(name===precook[i].name&&ready.indexOf(name)===-1)needed|=1<<i
    }
    const prep=cold.test(m.method)?m.minutes:Math.ceil(m.minutes*0.3)
    jobs.push({id:m.id,title:m.title,prep,heat:m.minutes-prep,active:active.test(m.method)})
  }
  let time=0
  if(needed){
    // Copy the shared definitions before assigning per-run heat durations.
    const pre=[]
    for(let i=0;i<precook.length;i++)if(needed&(1<<i))pre.push(Object.assign({},precook[i]))
    time=phase(pre,people,burners,0,timeline)
    if(notes)notes.push('未足量备好'+pre.map(p=>p.name).join('、')+'，本餐合并预制，另计约 '+time+' 分钟。')
  }
  if(notes){
    notes.push('按 1 人依次备料、'+burners+' 个灶眼估算，炒煎类不同时操作。')
    notes.push('热菜约三成时间用于备料，拌菜全部计入备料。每多 1 人备料增加约 18%，每锅最多估 4 份。')
    if(people>4)notes.push('按 '+people+' 人分两锅顺序加热，实际锅具容量可能不同。')
    notes.push('仅供安排时间，不含采购、解冻及清洗锅具。请按实际情况确认食物熟透。')
  }
  return phase(jobs,people,burners,time,timeline)
}

function duration(meals,options){return schedule(meals,options)}
function estimate(meals,options){
  const timeline=[],assumptions=[]
  const minutes=schedule(meals,options,timeline,assumptions)
  timeline.sort((a,b)=>a.start-b.start)
  return {minutes,timeline,assumptions}
}
module.exports={duration,estimate}
