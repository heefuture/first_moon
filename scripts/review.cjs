'use strict'
// Read-only triage. No decision, personal signature or nutrition total is generated.
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {execFileSync}=require('node:child_process')
const {isDeepStrictEqual:equal}=require('node:util')
const C=require('../workshop/core')
const {seed,toItem,inspect}=require('./ops-record.cjs')
const {localWork,readImage,coverage}=require('./readiness.cjs')
const {publicSnapshot}=require('./pg-export.cjs')
const {initial}=require('../staging/releases')
const {catalog}=require('../planner/season')
const {nameOf}=require('../planner/food')
const root=path.resolve(__dirname,'..')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const unique=xs=>[...new Set(xs)]
const exists=file=>fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()&&fs.realpathSync(file)===file
const emptyRefs={foods:{}}
const names={unsigned:'未关联双复核',expired:'复核或授权到期',mismatch:'复核记录不匹配',image:'配图缺失或校验失败'}
const keys=[2047,1003,1004,1005,1079,1093,1087,1089]
const mainFood=n=>!['水','汤底用水','盐','菜籽油'].includes(n)

function references(){
  const zip=path.join(root,'docs/evidence/FoodData_Central_foundation_food_json_2026-10-29.zip')
  if(!exists(zip))return emptyRefs
  const cmd=process.platform==='win32'?'python':'python3'
  return JSON.parse(execFileSync(cmd,['-I','-B','-X','utf8',path.join(__dirname,'audit-food.py'),'--references',zip],
    {encoding:'utf8',windowsHide:true,timeout:30000}))
}
function atlas(){
  const folder=path.join(root,'design/food')
  const manifest=path.join(folder,'manifest.json')
  const map=new Map()
  if(exists(manifest)){
    for(const {key,sheet,cell} of JSON.parse(fs.readFileSync(manifest,'utf8'))){
      if(/^(bowls|morning|plates|noodles)$/.test(sheet))map.set(key,[sheet,cell,'sources/prompts.json'])
    }
  }
  for(let i=1;i<=16;i++)map.set('extra-'+String(i).padStart(2,'0'),['family',i,'family-prompt.md'])
  for(let i=1;i<=84;i++){
    const offset=Math.min(4,Math.floor((i-1)/16))
    map.set('fast-'+String(i).padStart(2,'0'),['fast-'+(offset+1),i-offset*16,'fast-prompts.md'])
  }
  return m=>{
    const source=map.get(m.art)
    if(!source||m.imageVersion!==1||!catalog.some(v=>v.art===m.art&&v.id===m.id))return ''
    const [sheet,cell,notes]=source
    if(!['images/'+m.art+'.png','sources/'+sheet+'.png',notes].every(k=>exists(path.join(folder,k))))return ''
    return sheet+'.png 第 '+cell+' 格 · '+notes
  }
}
function foodInfo(name,refs){
  const entry=Object.hasOwn(refs.foods,name)?refs.foods[name]:null
  const status=entry?.id?'候选待核':!entry?'未核对':name.endsWith('水')?'计量与分摊':'补规格或本地依据'
  const missing=keys.filter(k=>!Number.isFinite(entry?.per100g?.[k])).length
  const action=entry?.action||'补齐品种、规格和有使用依据的成分条目'
  return {name,count:0,status,action,id:entry?.id||'',description:entry?.description||'',
    per100g:entry?.per100g||{},missing,recipes:[]}
}
function match(m,r,dict){
  if(!r)return false
  try{return equal({...toItem(r,dict),revision:m.revision,imageVersion:m.imageVersion},m)}
  catch{return false}
}
function triage(source,{day,dict=seed(),refs=emptyRefs,loadImage=readImage,locate=atlas(),sample=false}){
  const visible=publicSnapshot(source.snapshot)
  const files=new Map()
  const results=coverage(source,day,(art,v)=>{
    const file=loadImage(art,v)
    if(file)files.set(art+'/'+v,file)
    return file
  })
  const issues=new Map(results.gaps.map(g=>[g.id,g.reasons]))
  const byId=new Map(source.records.map(r=>[r.recipeId,r]))
  const foodMap=new Map()
  const rows=visible.items.map(m=>{
    const gaps=issues.get(m.id)||[]
    const latest=byId.get(m.id)
    const r=match(m,latest,dict)?latest:null
    const nutrition=[],rights=[]
    // Report the current work copy separately from the release proof, even
    // when a subsequent work copy happens to project to identical public fields.
    if(!r){
      nutrition.push('当前稿与发布配方不一致或缺失，先找回对应版本')
      rights.push('核对下发版本对应的稿件及来源')
    }else{
      const checks=C.issues(r,dict,day,source.records)
      for(const {message} of checks){
        const text=message.replace(/^(第 \d+ 行|用料 \d+) · /,'')
        if(/权益|授权|文字来源|图文|图稿/.test(text))rights.push(text)
        else nutrition.push(text)
      }
      const stage=C.stage(r,day)
      for(const [list,action] of [[nutrition,'营养复核'],[rights,'权益复核']]){
        if(stage==='到期复审')list.push('已到复审期限，核实并重审')
        else if(!r.events.some(e=>e.action===action))list.push('待独立人员'+action)
      }
    }
    const foodNames=unique(m.ingredients.map(nameOf))
    for(const name of foodNames){
      if(!foodMap.has(name))foodMap.set(name,foodInfo(name,refs))
      const f=foodMap.get(name)
      f.count++
      f.recipes.push(m.id)
    }
    const checks=[]
    const steps=m.steps.join(' ')
    if(/去皮/.test(steps)&&foodNames.some(n=>['苹果','梨','黄瓜','西葫芦'].includes(n)))checks.push('做法有去皮操作，核对带皮候选是否适用')
    if(/加油|放油|热油|倒入油|淋油/.test(steps)&&!foodNames.includes('菜籽油'))checks.push('做法提及用油，核实配方是否遗漏')
    if(/加盐|放盐|撒盐/.test(steps)&&!foodNames.includes('盐'))checks.push('做法提及用盐，核实配方是否遗漏')
    if(m.ingredients.some(s=>/\d+\s*个$/.test(s)))checks.push('按个称可食净重')
    if(foodNames.includes('菜籽油')||foodNames.includes('牛奶'))checks.push('毫升需实称或提供密度依据')
    if(foodNames.some(n=>n.endsWith('水')))checks.push('记录成品含水量与汤汁实际分摊')
    if(foodNames.includes('熟米饭'))checks.push('记录熟饭批次、米水比与出成')
    const allergens=r?inspect(r,dict).allergens:[]
    if(allergens.length)checks.push('核对配料、过敏原及交叉接触')
    const image=gaps.includes('image')?null:files.get(m.art+'/'+m.imageVersion)
    if(!image)rights.push(names.image)
    const sheet=locate(m)
    if(!sheet)rights.push('核实当前图片原始素材及生成或授权记录')
    if(gaps.includes('mismatch')||gaps.includes('expired')){
      nutrition.push('核查发布版本的营养记录')
      rights.push('核查发布版本的权益记录')
    }
    const lines=m.ingredients.map((amount,i)=>({amount,name:nameOf(amount),foodId:r?.ingredients[i]?.foodId||'',
      version:r?.ingredients[i]?.foodVersion||'',line:i+1}))
    return {id:m.id,title:m.title,course:C.courses[m.course],revision:m.revision,
      draft:r?.recipeVersion||'',stage:r?C.stage(r,day):'待比对',source:sourceHint(r),
      ingredients:m.ingredients,steps:m.steps,minutes:m.minutes,foodNames,allergens,lines,
      art:m.art+'/v'+m.imageVersion,sheet,imageHash:image?hash(image):'',
      image:image&&image.length<=64000?image.toString('base64'):'',
      proof:gaps.map(x=>names[x]).join('、')||'已关联记录，仍需核实原件',
      checks,nutrition:unique(nutrition),rights:unique(rights)}
  })
  const foods=[...foodMap.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'zh-CN'))
  const selected=new Set()
  const priority=['早餐','主食','荤菜','素菜','汤品','加餐'].flatMap(course=>{
    const score=r=>r.foodNames.filter(n=>mainFood(n)&&!selected.has(n)).reduce((n,name)=>n+foodMap.get(name).count,0)
    const first=rows.filter(r=>r.course===course&&r.draft&&r.nutrition.some(v=>v.includes('试做批次')))
      .sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id))[0]
    if(first)first.foodNames.forEach(name=>selected.add(name))
    return first?[first.id]:[]
  })
  return {day,sample,release:visible.releaseId,rows,foods,priority,results,
    reference:refs.source?{digest:refs.digest,source:refs.source,total:refs.total}:null}
}

function sourceHint(r){
  if(!r?.sourceRef)return '缺来源'
  // Never copy arbitrary internal evidence references or paths into the dashboard.
  const file=r.sourceRef.split('#')[0]
  if(!/^(planner\/(quick-(mains|light|sides)|extra)|miniprogram\/recipes\/(generate|courses))\.js$/.test(file)||
    r.sourceRef!==file+'#'+r.recipeId||!exists(path.join(root,file)))return '需在工作区核对来源'
  return r.sourceRef
}

function csv(rows){
  function escape(value){
    let cell=String(value??'').replace(/[\x00-\x1f]+/g,' ')
    if(/^[\s\u200b]*[=+@\-＝＋－＠]/u.test(cell))cell="'"+cell
    return '"'+cell.replace(/"/g,'""')+'"'
  }
  return '\ufeff'+rows.map(row=>row.map(escape).join(',')).join('\r\n')+'\r\n'
}
function sheets(data){
  const {rows,foods,priority}=data
  const lookup=new Map(foods.map(f=>[f.name,f]))
  const common=['目录','编号','菜名','下发修订','对应工作稿版次']
  const id=r=>[data.release,r.id,r.title,r.revision,r.draft]
  const groups=new Map()
  for(const r of rows){
    for(const key of ['图集 / '+(r.sheet.split(' ')[0]||'待定位'), '文字 / '+r.source.split('#')[0]]){
      if(!groups.has(key))groups.set(key,[])
      groups.get(key).push(r.id)
    }
  }
  const fields=Object.values(C.nutrients)
  return {
    '06-来源批次.csv':csv([['目录','线索（非授权）','涉及菜数','逐项核对编号','权利主体','原件或生成记录号','允许用途与期限','需单独处理的编号'],
      ...Array.from(groups,([key,ids])=>[data.release,key,ids.length,ids.join(' '),'','','',''])]),
    '07-核算输入.csv':csv([[...common,'行','食材','试做批次','计量口径','分摊比例','系数依据','均分确认',
      ...fields.map(k=>'每100克'+k),...fields.map(k=>'保留系数'+k)],
      ...rows.flatMap(r=>r.lines.map(l=>[...id(r),l.line,l.name,...Array(21).fill('')]))]),
    '01-首轮试做.csv':csv([[...common,'类别','原配方','原步骤','试做批次','试做人编号','备料分钟','烹调分钟','成品可食克重','实测份数','偏差与重试'],
      ...priority.map(k=>rows.find(r=>r.id===k)).map(r=>[...id(r),r.course,r.ingredients.join('、'),r.steps.join(' '),'','','','','','',''])]),
    '02-用料实测.csv':csv([[...common,'行','食材编号','食材版次','食材','原量','核对提示','试做批次','品牌或规格','生熟与去皮去骨','实测可食克重','分摊及留存','配料与过敏原','核准成分版本和条目','适配凭据号','成分授权凭据号'],
      ...rows.flatMap(r=>r.lines.map(l=>[...id(r),l.line,l.foodId,l.version,l.name,l.amount,lookup.get(l.name).action,...Array(9).fill('')]))]),
    '03-成分候选.csv':csv([['食材','涉及菜数','状态','核对提示','候选FDC ID','候选描述','通用能量kcal','蛋白质g','总脂肪g','碳水g','膳食纤维g','钠mg','钙mg','铁mg','数据来源','每100克候选值可直接用于成品吗','关联编号'],
      ...foods.map(f=>[f.name,f.count,f.status,f.action,f.id,f.description,...keys.map(k=>f.per100g[k]),
        f.id?'USDA FoodData Central · Foundation Foods · 2026-10-29':'','否',f.recipes.join(' ')])]),
    '04-营养复核.csv':csv([[...common,'状态','用料','排除标签提示（非完整过敏原）','试做提醒','待补项','试做批次','份数','成品净重g','核算方法与版次','核算人编号','核算单','过敏原复核单',...Object.values(C.nutrients),'营养复核人编号','复核意见','复核凭据号','复审日期'],
      ...rows.map(r=>[...id(r),r.stage,r.ingredients.join('、'),r.allergens.join('、'),r.checks.join(' / '),r.nutrition.join(' / '),...Array(19).fill('')])]),
    '05-权益复核.csv':csv([[...common,'下发凭据','文字来源线索','配图版本','发布图SHA256','图集线索（待核实）','待补项','文字依据号','图片依据号','成分依据号','主体与用途','地域和期限','商用及衍生展示','缓存与再分发','署名要求','最早到期','权益复核人编号','复核意见','复核凭据号'],
      ...rows.map(r=>[...id(r),r.proof,r.source,r.art,r.imageHash,r.sheet,r.rights.join(' / '),...Array(12).fill('')])])
  }
}
function summary(data){
  const {rows,foods,results,priority}=data
  const grouped={}
  for(const f of foods){
    const group=grouped[f.status]??={foods:0,lines:0}
    group.foods++
    group.lines+=f.count
  }
  const pilot=rows.filter(r=>priority.includes(r.id))
  const selected=unique(pilot.flatMap(r=>r.foodNames)).filter(mainFood)
  return {release:data.release,source:data.sample?'内置样例':'本机工作库',day:data.day,
    recipes:rows.length,matched:rows.filter(r=>r.draft).length,reviewed:results.reviewed,
    pictures:results.images,distinctImages:new Set(rows.map(r=>r.imageHash).filter(Boolean)).size,
    atlas:rows.filter(r=>r.sheet).length,ingredients:rows.reduce((n,r)=>n+r.lines.length,0),
    foods:foods.length,grouped,reference:data.reference,
    pilot:pilot.map(r=>r.title),pilotFoods:selected.length,
    pilotOverlap:rows.filter(r=>r.foodNames.some(n=>selected.includes(n))).length,
    pilotLines:rows.filter(r=>priority.includes(r.id)).reduce((n,r)=>n+r.lines.length,0),
    allergenHints:rows.filter(r=>r.allergens.length).length}
}
function save(data,base=root){
  const render=require('./review-panel.cjs').render
  const files={...sheets(data),'index.html':render(data),'report.json':JSON.stringify({...data,rows:data.rows.map(({image,...r})=>r)},null,2)}
  const parent=path.join(base,'output','双复核')
  fs.mkdirSync(parent,{recursive:true})
  if(fs.realpathSync(parent)!==parent)throw Error('输出目录异常')
  const dir=fs.mkdtempSync(path.join(parent,data.day+'-'+data.release+(data.sample?'-sample-':'-work-')))
  for(const [key,value] of Object.entries(files))fs.writeFileSync(path.join(dir,key),value,{flag:'wx',mode:0o600})
  return dir
}
async function main(args){
  if(args.length>1||args.some(v=>v!=='--source-only'))throw Error('参数错误')
  const sample=args.includes('--source-only')
  if(!sample&&process.env.MOON_DATABASE_URL)throw Error('仅限本机项目库')
  const source=sample?{snapshot:initial(catalog),records:seed().recipes}:await localWork()
  const day=new Date(Date.now()+28800000).toISOString().slice(0,10)
  const data=triage(source,{day,sample,refs:references()})
  console.log(summary(data))
  console.log(path.join(save(data),'index.html'))
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{
  console.error('未完成。请检查本机 PostgreSQL、固定版本证据包与输出目录。仅看样例可加 --source-only。',e.code||'REVIEW_FAILED')
  process.exitCode=1
})
module.exports={references,foodInfo,triage,summary,save,sheets,csv}
