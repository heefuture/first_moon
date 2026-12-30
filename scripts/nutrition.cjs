'use strict'
// Work-copy triage only. Candidate warnings never assert the contents of a real product.
const C=require('../workshop/core')
const {inspect,seed}=require('./ops-record.cjs')
const {csv}=require('./review.cjs')
const {createHash}=require('node:crypto')
const version='nutrition-2'
const categories={conflict:'候选冲突',source:'原料待查',measure:'计量和出成',allergen:'配料与忌口',recipe:'配方一致性',proof:'复核材料'}
const present=x=>typeof x==='string'&&x.trim()&&!/^(未知|待|未核|演练专用|无$)/.test(x.trim())
const unique=arr=>[...new Set(arr)]
const targets={
  甜椒:['2258590',/(?:红黄|黄色?|混色)甜椒/,'候选仅为生红甜椒。分色称净重，分别匹配成分条目，不能把混合用量全按红椒计算。'],
  荞麦面:['R2001501',/纯荞麦|仅含荞麦和水/,'样本含小麦粉、盐等，与纯荞麦要求不符。核验实物配料和交叉接触，不能按此样本计算。'],
  小麦挂面:['R2000101',/仅含小麦粉和水/,'样本含盐和淀粉，无法代表仅含小麦粉和水的挂面。按实际包装核钠。'],
  燕麦片:['2346396',/(?:速煮|快熟)[^。；]*燕麦|燕麦[^。；]*(?:速煮|快熟)/,'旧式压片候选与快熟要求有差异，重新核对压片规格与烹煮时间。']
}
const skins={苹果:'1750340',梨:'2710836',黄瓜:'2346406',西葫芦:'2685568'}
const excluded={鲜米粉:'R1100301 含玉米淀粉，鲜湿状态未确认。补实际产品的含水量和标签。',菜心:'E3201001 是油菜心，先确认采购品种，不能直接套用。'}
const sourceName=id=>(/^R/.test(id)?'TFDA ':'FDC ')+id
const mapped=(line,id)=>present(line.mappingRef)&&present(line.compositionRef)&&
  (!id||!line.compositionRef.includes(id))
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex')
function check(r,dict,day){
  const issues=[],lines=r.ingredients,steps=r.steps
  const names=lines.map(i=>i.name)
  const add=(group,code,title,evidence,action,tab='foods')=>issues.push({group,code,title,evidence,action,tab})
  const labels=list=>unique(list.map(i=>i.name)).join('、')
  const project=inspect(r,dict)
  if(project.errors.length)add('recipe','format','配方与下发要求不一致',project.errors.join(' / '),'核对用料、数量、单位和份数。')
  for(const i of lines){
    const name=i.name
    const rule=Object.hasOwn(targets,name)&&targets[name]
    if(rule&&!mapped(i,rule[0])){
      const step=steps.find(s=>rule[1].test(s))
      if(step)add('conflict','product',name+' · 候选规格有差异',sourceName(rule[0])+' · '+step,rule[2])
    }
    if(Object.hasOwn(skins,name)&&!mapped(i,skins[name])){
      // Anchor peeling to this ingredient, not to another ingredient in a later clause.
      const step=steps.find(s=>s.split(/[。；]/).some(t=>{
        const offset=t.indexOf(name)
        return offset>=0&&/^(?:和(?:苹果|梨))?(?:洗净|清洗干净)?[，,]?(?:去皮|削皮)/.test(t.slice(offset+name.length))
      }))
      if(step)add('conflict','peel',name+' · 候选带皮，用料去皮',sourceName(skins[name])+' · '+step,
        '核对去皮后净重，改用相同可食部的条目或提供换算依据。')
    }
    if(Object.hasOwn(excluded,name)&&!mapped(i,excluded[name].split(' ')[0]))
      add('source','excluded',name+' · 已排除近似样本',i.name+' '+i.amount,excluded[name])
  }
  for(const [pattern,name] of [[/加盐|放盐|撒盐/,'盐'],[/刷油|倒入油|放油|锅中加油|热锅加油/,'菜籽油'],[/打入鸡蛋|蛋液|蛋黄/,'鸡蛋'],[/倒入牛奶/,'牛奶']]){
    const step=steps.find(s=>pattern.test(s))
    if(step&&!names.includes(name))add('recipe','missing','步骤与用料表需对照',step,'核实是否漏列'+name+'或实际使用的替代品。')
  }
  const missingG=lines.filter(i=>!(i.edibleG>0))
  const pieces=missingG.filter(i=>/个$/.test(i.amount))
  const volume=missingG.filter(i=>/毫升$/.test(i.amount)&&!i.name.endsWith('水'))
  const water=lines.filter(i=>i.name.endsWith('水')&&!present(i.retention))
  const cooked=lines.filter(i=>i.name.startsWith('熟')&&(!present(i.state)||!present(i.mappingRef)))
  if(pieces.length)add('measure','piece','按个计量，缺可食净重',labels(pieces),'去壳或去除不可食部分后称重，不按固定克数换算。')
  if(volume.length)add('measure','volume','毫升与克需换算',labels(volume),'实称投入量或提供密度依据，油脂另核余油和留存。')
  if(water.length)add('measure','water','用水去向待记录',labels(water),'区分蒸煮用水与食用汤汁，记录弃汤、蒸发及成品重量。')
  if(cooked.length)add('measure','cooked','熟制原料需对应熟重',labels(cooked),'核对烹煮方式、出成及成分表口径，避免重复扣损。')
  if(project.allergens.length&&(!present(r.allergenRef)||lines.some(i=>!present(i.allergen))))
    add('allergen','labels','忌口标签需要实物确认',project.allergens.join('、'),'核对配料表及交叉接触。现有标签不能证明含有或不含其他过敏原。')
  const trial=!present(r.testCookRef)||!(r.measuredYieldG>0)||!(r.servings>0)
  const macros=['protein','fat','carbs'].map(k=>r.nutrition[k])
  if(r.measuredYieldG>0&&r.servings>0&&macros.every(n=>Number.isFinite(n)&&n>=0)&&
    macros.reduce((a,b)=>a+b,0)*r.servings>r.measuredYieldG+1){
    add('recipe','mass','每份营养值与成品重量不一致',
      '每份蛋白质、脂肪和碳水合计 '+macros.reduce((a,b)=>a+b,0).toFixed(2)+' 克 · '+r.servings+' 份 · 成品 '+r.measuredYieldG+' 克',
      '核查是否混填每百克、整批和每份数据，核对单位与出成。','proof')
  }
  const nutrients=Object.entries(C.nutrients).filter(([k])=>!Number.isFinite(r.nutrition[k])||r.nutrition[k]<0).map(([,v])=>v)
  const unmapped=lines.filter(i=>!present(i.mappingRef)||!present(i.compositionRef)||!present(i.rightsRef))
  if(unmapped.length)add('proof','references','食材证据未齐',labels(unmapped),'补充适配依据、成分来源和对应使用许可。')
  if(missingG.length||trial)add('proof','trial','试做和称量待补',
    [trial?'试做批次、出成或份数待核':'',missingG.length?'缺净重 '+missingG.length+' 行':''].filter(Boolean).join(' · '),
    '核对同批次实测数据后再核算。','proof')
  if(nutrients.length||!present(r.calculationRef))add('proof','values','每份营养核算待补',nutrients.join('、')||'缺核算单','未测留空。按实测配方复算，保存计算依据。','proof')
  if(!present(r.allergenRef))add('proof','allergenProof','缺过敏原复核单','尚未登记有效材料','即使未命中标签也要核对包装与交叉接触。','proof')
  const payload={title:r.title,course:C.courses[r.course]||'未分类',method:r.method,
    ingredients:lines.map(i=>({name:i.name,amount:i.amount})),steps:steps.slice()}
  return {id:r.recipeId,art:r.artKey,revision:r.recipeVersion,phase:C.stage(r,day),payload,
    issues,token:hash([version,r.recipeId,r.recipeVersion,payload,issues]),
    highlights:issues.filter(i=>['conflict','source','recipe'].includes(i.group)).length}
}
function scan(records,dict,day,lab=false){
  const rows=records.map(r=>check(r,dict,day)).sort((a,b)=>b.highlights-a.highlights||b.issues.length-a.issues.length||a.id.localeCompare(b.id))
  const count=fn=>rows.filter(r=>r.issues.some(fn)).length
  const byGroup=Object.fromEntries(Object.keys(categories).map(k=>[k,count(i=>i.group===k)]))
  const codes=unique(rows.flatMap(r=>r.issues.map(i=>i.code)))
  const byCode=Object.fromEntries(codes.map(k=>[k,count(i=>i.code===k)]))
  return {version,day,lab,categories,rows,summary:{total:rows.length,priority:rows.filter(r=>r.highlights).length,byGroup,byCode}}
}
function exportCsv(data){
  return csv([['工作区','检查日','规则版本','菜谱编号','稿件版本','菜名','范围','问题编号','提示','证据','建议核对','内容指纹'],
    ...data.rows.flatMap(r=>r.issues.map(i=>[data.lab?'演练':'工作',data.day,data.version,r.id,r.revision,
      r.payload.title,categories[i.group],i.code,i.title,i.evidence,i.action,r.token]))])
}
function priorityCsv(data){
  return csv([['检查日','编号','菜名','用料','待核对问题','涉及步骤或样本','建议补充','处理记录'],
    ...data.rows.filter(r=>r.highlights).map(r=>{
      const focus=r.issues.filter(i=>['conflict','source','recipe'].includes(i.group))
      return [data.day,r.id,r.payload.title,r.payload.ingredients.map(i=>i.name+' '+i.amount).join('、'),
        focus.map(i=>i.title).join(' / '),focus.map(i=>i.evidence).join(' / '),focus.map(i=>i.action).join(' / '),'']
    })])
}
async function main(){
  if(process.env.MOON_DATABASE_URL)throw Error('仅支持本机工作区')
  const source=await require('./readiness.cjs').localWork()
  const day=new Date(Date.now()+28800000).toISOString().slice(0,10)
  const data=scan(source.records,seed(),day)
  const fs=require('node:fs'),path=require('node:path')
  const base=path.resolve(__dirname,'../output/营养辅助审校')
  fs.mkdirSync(base,{recursive:true})
  if(fs.realpathSync(base)!==base)throw Error('输出目录异常')
  const dir=fs.mkdtempSync(path.join(base,day+'-'))
  fs.writeFileSync(path.join(dir,'离线待办.csv'),exportCsv(data),{flag:'wx'})
  fs.writeFileSync(path.join(dir,'优先核对.csv'),priorityCsv(data),{flag:'wx'})
  fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(data,null,2),{flag:'wx'})
  console.log(dir,data.summary)
}
if(require.main===module)main().catch(()=>{console.error('请检查本机工作库与输出目录');process.exitCode=1})
module.exports={scan,check,exportCsv,priorityCsv}
