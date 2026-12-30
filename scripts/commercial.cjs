'use strict'
// Local, read-only verification of the lineage of catalog artwork, never an approval.
const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const {createHash}=require('node:crypto')
const sharp=require('sharp')
const {layouts}=require('./food-art.cjs')
const {cols,rows}=require('./family-art.cjs')
const {grid}=require('./season-art.cjs')
const {render:plate}=require('./mini-art.cjs')
const {render}=require('./rights-view.cjs')
const {localWork,readImage}=require('./readiness.cjs')
const {triage,csv}=require('./review.cjs')
const {initial}=require('../staging/releases')
const {catalog,additions}=require('../planner/season')
const {extra}=require('../planner/extra')
const {seed}=require('./ops-record.cjs')
const root=path.resolve(__dirname,'..')
const digest=b=>b?createHash('sha256').update(b).digest('hex'):''
const attribution='衛生福利部食品藥物管理署 2026 食品營養成分資料集 8543（2026-10-05 快照） · 依政府資料開放授權條款第1版提供，使用須遵守 https://data.gov.tw/license · 已篩選並整理'
const usda='USDA FoodData Central · SR Legacy 2018-04 · CC0 · https://fdc.nal.usda.gov/api-guide/'
function bytes(name){
  const file=path.join(root,'design/food',name)
  const st=fs.lstatSync(file,{throwIfNoEntry:false})
  if(st?.isFile()&&st.size<=16*1024*1024&&fs.realpathSync(file)===file)return fs.readFileSync(file)
  return null
}
function hasManifest(b){
  if(!b||b.toString('hex',0,8)!=='89504e470d0a1a0a')return false
  for(let i=8;i+12<=b.length;){
    const n=b.readUInt32BE(i)
    if(i+n+12>b.length)return false
    if(b.toString('ascii',i+4,i+8)==='caBX'&&n>0)return true
    i+=12+n
  }
  return false
}
function foodSources(){
  return JSON.parse(execFileSync(process.platform==='win32'?'python':'python3',
    ['-I','-B','-X','utf8',path.join(__dirname,'food-sources.py')],
    {encoding:'utf8',windowsHide:true,timeout:60000}))
}
function linkFoods(data,refs){
  return Object.entries(refs.foods).map(([name,f])=>{
    const use=data.foods.find(x=>x.name===name)
    return {name,...f,amount:use?.count||0,recipes:use?.recipes||[],attribution:f.source==='T'?attribution:usda}
  })
}
async function sources(){
  const batches=[
    ...layouts.map(([sheet,xs,ys,ids])=>({sheet,xs,ys,ids,original:true,notes:'sources/prompts.json'})),
    {sheet:'family',xs:cols,ys:rows,ids:extra.map(m=>m.art),notes:'family-prompt.md'}]
  for(let i=0;i<5;i++)batches.push({sheet:'fast-'+(i+1),height:i===4?5:4,
    ids:additions.slice(i*16,i===4?84:(i+1)*16).map(m=>m.art),notes:'fast-prompts.md'})
  const ref=bytes('../pages/D-01-菜谱详情.png')
  const mapping=new Map()
  const hashes={'D-01-菜谱详情.png':digest(ref)}
  for(const b of batches){
    const file=b.sheet+'.png'
    b.raw=bytes('sources/'+file)
    hashes[file]=digest(b.raw)
    const note=bytes(b.notes)
    b.noteHash=digest(note)
    const text=note?.toString('utf8')||''
    if(b.original){
      const p=JSON.parse(text||'{}')
      b.prompt=!!(p.tool==='image_gen'&&p.prompts?.[b.sheet]&&p.reference==='../../pages/D-01-菜谱详情.png'&&ref)
    }else b.prompt=text.includes('sources/'+file)&&text.includes('imagegen')
    if(b.raw&&b.height){
      const result=await grid(sharp(b.raw),b.height)
      Object.assign(b,result)
    }
    b.ids.forEach((id,i)=>{if(id)mapping.set(id,{b,i})})
  }
  return {mapping,hashes}
}
async function original({b,i}){
  if(!b.raw)return null
  const x=i%4,y=Math.floor(i/4)
  const left=b.xs[x],top=b.ys[y]
  const rect={left,top,width:b.xs[x+1]-left,height:b.ys[y+1]-top}
  return sharp(b.raw).extract(rect).png({palette:true,colours:256,...(b.original?{dither:0.5,effort:5}:{})}).toBuffer()
}
function lineage(hit,full,generated,published,rebuilt,r){
  const crop=!!full&&!!generated&&full.equals(generated)
  const thumb=!!published&&!!rebuilt&&rebuilt.equals(published)&&digest(published)===r.imageHash
  const traced=!!hit?.b.prompt&&crop&&thumb
  return {crop,thumb,traced,embedded:hasManifest(published),commercialApproval:false}
}
async function art(r,mapping){
  const [key,v]=r.art.split('/')
  const hit=v==='v1'&&catalog.some(m=>m.id===r.id&&m.art===key)?mapping.get(key):null
  const full=hit&&bytes('images/'+key+'.png')
  const generated=hit&&await original(hit)
  const published=r.imageHash?readImage(key,Number(v.slice(1))):null
  const rebuilt=full&&(await plate(key,full)).png
  const checks=lineage(hit,full,generated,published,rebuilt,r)
  const b=hit?.b
  const note=!checks.traced?'补对应的原图和生成或采购资料':b.original?
    '核对 D-01 参考稿、生成账号及商用主体':'核对生成账号、输入素材及商用主体'
  return {id:r.id,title:r.title,art:r.art,ingredients:r.ingredients.join('、'),
    sheet:b?b.sheet+'.png':'未定位',cell:hit?String(hit.i+1):'',note,
    status:checks.traced?'已复现，权益待核':'来源待补，权益待核',
    ...checks,reference:b?.original?'D-01-菜谱详情.png':'未在说明中发现明确引用',
    sourceManifest:hasManifest(b?.raw),prompt:b?.notes||'',promptHash:b?.noteHash||'',
    originalHash:digest(full),publishedHash:r.imageHash,image:r.image}
}
function tables(report){
  const {foods,pictures}=report
  const batches=[...new Set(pictures.map(p=>p.sheet))]
  return {
    '01-补充食材.csv':csv([['食材','用料行','结果','审核任务','依据库','核对编号','原条目','取证要求','相关菜谱','来源和许可','可直接核算'],
      ...foods.map(f=>[f.name,f.amount,!f.checked?'缺数据包':f.candidate?'候选待核':'不可替代',f.action,
        f.source==='T'?'TFDA 8543':'USDA SR',f.key,f.label,f.note,f.recipes.join(' '),f.attribution,'否'])]),
    '02-核对值.csv':csv([['食材','条目','能量kcal','蛋白质g','脂肪g','碳水g','纤维g','钠mg','钙mg','铁mg','仅候选','来源和许可'],
      ...foods.filter(f=>f.candidate).map(f=>[f.name,f.key,...f.values,'每100克样品，空白需核原表，禁止直接回填',f.attribution])]),
    '03-图片逐项.csv':csv([['菜名','编号','图版本','图集','格号','参考稿','图集摘要','单图摘要','发布摘要','生成说明','说明文件摘要',
      '裁图复现','缩略图复现','发布图含caBX','当前状态','待核事项','菜图一致性','例外及凭据编号'],
      ...pictures.map(p=>[p.title,p.id,p.art,p.sheet,p.cell,p.reference,report.sources[p.sheet],p.originalHash,p.publishedHash,
        p.prompt,p.promptHash,p.crop,p.thumb,p.embedded,p.status,p.note,'',''])]),
    '04-图集取证.csv':csv([['原件','关联图片数','原件摘要','标识核查','输入或参考来源','生成账号归属','生成时条款版本','使用主体与授权依据','商业使用范围','地域与有效期','审核人及记录号'],
      ...[...batches,'D-01-菜谱详情.png'].map(s=>[s,pictures.filter(p=>p.sheet===s||p.reference===s).length,report.sources[s],
        '见原件和独立 C2PA 记录，另核发布标识','','','','','','',''])])
  }
}
async function audit(source,day,sample=false){
  const refs=foodSources()
  const data=triage(source,{day,sample})
  const foods=linkFoods(data,refs)
  const {mapping,hashes}=await sources()
  const pictures=[]
  for(const row of data.rows)pictures.push(await art(row,mapping))
  pictures.sort((a,b)=>a.sheet.localeCompare(b.sheet)||Number(a.cell)-Number(b.cell))
  const gallery=render(pictures)
  return {gallery,report:{release:data.release,day,sample,
    databases:refs.sources,foods,sources:hashes,pictures:pictures.map(({image,...p})=>p)}}
}
function save({gallery,report}){
  const parent=path.join(root,'output','商用核查')
  fs.mkdirSync(parent,{recursive:true})
  if(fs.realpathSync(parent)!==parent)throw Error('Unexpected output root')
  const dir=fs.mkdtempSync(path.join(parent,report.day+'-'+report.release+(report.sample?'-sample-':'-work-')))
  for(const [k,v] of Object.entries({...tables(report),'report.json':JSON.stringify(report,null,2),'index.html':gallery})){
    fs.writeFileSync(path.join(dir,k),v,{flag:'wx',mode:0o600})
  }
  return dir
}
async function main(args){
  if(args.length>1||args.some(a=>a!=='--source-only'))throw Error('Invalid arguments')
  const sample=args.includes('--source-only')
  if(process.env.MOON_DATABASE_URL&&!sample)throw Error('Local project only')
  const result=await audit(sample?{snapshot:initial(catalog),records:seed().recipes}:await localWork(),
    new Date(Date.now()+28800000).toISOString().slice(0,10),sample)
  const {pictures,foods}=result.report
  console.log(save(result))
  console.log(sample?'仅内置样例':'本机只读', '食材核对',foods.filter(f=>f.checked).length,'候选',foods.filter(f=>f.candidate).length,
    '图片复现',pictures.filter(p=>p.traced).length,'/',pictures.length,'发布图含 caBX',pictures.filter(p=>p.embedded).length,'未执行签核')
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error('核查未完成，请核对本机证据版次、依赖及数据库',e.code||'AUDIT_ERROR');process.exitCode=1})
module.exports={audit,foodSources,linkFoods,lineage,hasManifest,tables}
