'use strict'
// Pure export for an isolated WeChat test project. No SDK or CLI and no remote writes.
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {entries,DIR}=require('./versions.cjs')
const {items,foods,createMenu}=require('../miniprogram/pages/today/menu')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')
const base=require('./mini-project.json')
const root=path.resolve(__dirname,'..')
const fn='cloudfunctions/moonCatalog/'
const mini='miniprogram/'
const limit=1536*1024
const json=value=>JSON.stringify(value)+'\n'
const moduleText=value=>"'use strict'\nmodule.exports="+json(value)
const read=(name,sourceRoot=root)=>{
  const p=path.join(sourceRoot,name)
  assert(fs.lstatSync(p).isFile()&&fs.realpathSync(p)===p,'Unexpected source '+name)
  return fs.readFileSync(p)
}
const files=[
  'app.js','app.json','app.wxss','sitemap.json','styles/d.wxss',
  ...['index.js','index.wxml','index.wxss','index.json','mine.wxml','mine.wxss','cards.wxml','cards.wxss','profile.js','menu.js','delivery.js'].map(f=>'pages/today/'+f),
  ...['engine','family','feedback','food','stock','structure','timing'].map(f=>'engine/'+f+'.js'),
  ...['copy','pictures','plan','publication','rank','selection','sets','weather'].map(f=>'recipes/'+f+'.js'),
  ...['client','contract','images','runtime'].map(f=>'catalog/'+f+'.js')
]
function project(mode,snapshot,settings={}){
  assert(['local','database'].includes(mode),'Only local and database test builds are supported')
  const local=mode==='local'
  const {appid,env,bucket}=settings
  if(!local){
    assert(/^wx[0-9a-f]{16}$/i.test(appid||'')&&/^[a-z0-9-]{3,80}$/i.test(env||'')&&
      /^[a-z0-9-]{3,96}$/i.test(bucket||''),'Supply WX_TEST_APPID, WX_TEST_ENV and WX_TEST_BUCKET for a separate test environment')
  }
  const head=dispatch({op:'head',clientSchema:3},snapshot)
  assert(!head.error,'Invalid release')
  createMenu(snapshot.items)
  // Keep operator metadata and withdrawn recipes outside both test packages.
  const {channel,state,releaseId,generation,blockRevision,blocked}=snapshot
  const visible=state==='paused'?[]:snapshot.items.filter(m=>!blocked.includes(m.id))
  const release={channel,state,releaseId,generation,blockRevision,blocked,items:visible}
  const out={}
  out['project.config.json']=json({...base,appid:local?base.appid:appid,projectname:'first-moon-'+mode+'-test',
    cloudfunctionRoot:'cloudfunctions/',packOptions:{ignore:[]}})
  for(const f of files)out[mini+f]=read(mini+f)
  // Keep the supported ingredients on device even if a release no longer uses some of them.
  out[mini+'engine/season.js']=moduleText({catalog:[],dictionary:{items,foods}})
  out[mini+'recipes/generate.js']="module.exports={catalog:[],copyText:require('./copy').copyText}\n"
  out[fn+'contract.js']=out[mini+'catalog/contract.js']
  for(const name of ['index.js','dispatch.js','package.json'])out[fn+name]=read(fn+name)
  out[fn+'target.json']=json({env:local?'':env})
  if(local){
    out[mini+'catalog/dispatch.js']=out[fn+'dispatch.js']
    out[mini+'catalog/sample.js']=moduleText(release)
    out[mini+'catalog/config.js']=[
      "'use strict'","const {dispatch}=require('./dispatch')","const snapshot=require('./sample')",
      "module.exports={mode:'local',transport:async request=>dispatch(request,snapshot),",
      "  download:async fileID=>'/plates/'+fileID.split('/').slice(-2,-1)[0]+'.png'}",''
    ].join('\n')
  }else{
    out[mini+'catalog/config.js']=moduleText({mode,env,bucket})
  }
  // This file belongs outside both code directories. It is not a deployment command.
  out['data/active.json']=json({_id:'active',...release})
  return out
}
function withArt(out,mode,snapshot,assetRoot=root){
  for(const group of ['icons','portraits','spot']){
    const dir=mini+'assets/'+group+'/'
    for(const name of fs.readdirSync(path.join(assetRoot,dir))){
      if(!/^[a-z0-9-]+\.png$/.test(name)||(group==='portraits'&&name==='tea.png'))continue
      out[dir+name]=read(dir+name,assetRoot)
    }
  }
  for(const id of ['set-meat-tomato-egg','set-veg-broccoli','steam-apple','set-staple-rice']){
    const k=mini+'plates/'+id+'.png'
    out[k]=read(k,assetRoot)
  }
  const assets=new Map()
  for(const m of snapshot.items){
    if(snapshot.state==='paused'||snapshot.blocked.includes(m.id))continue
    if(assets.has(m.art))continue
    const key=m.art+'/v'+m.imageVersion+'.png'
    const plate=mini+'plates/'+m.art+'.png'
    const published='design/food/versions/'+key
    // Uploaded keys and every replacement must come from the exact release.
    // Only the original, unversioned P3.4 illustrations have a plate fallback.
    const legacy=m.imageVersion===1&&!m.art.startsWith('upload-')&&!fs.existsSync(path.join(assetRoot,published))
    const image=read(legacy?plate:published,assetRoot)
    assert(image.length<=512*1024&&image.subarray(0,8).toString('hex')==='89504e470d0a1a0a','Bad image '+key)
    assets.set(m.art,key)
    if(mode==='local')out[plate]=image
    out['storage/moon-test/'+key]=image
  }
  out['data/images.json']=json(Array.from(assets.values(),key=>'moon-test/'+key))
  return out
}
const packageSize=out=>Object.keys(out).filter(p=>p.startsWith(mini)).reduce((n,p)=>n+Buffer.byteLength(out[p]),0)
async function prepare(mode,snapshot,settings,assetRoot=root){
  const out=withArt(project(mode,snapshot,settings),mode,snapshot,assetRoot)
  let size=packageSize(out)
  // One normalized upload can be 512 KiB. Reduce only offline preview copies
  // when needed. The versioned storage bytes must stay identical in both modes.
  if(mode==='local'&&size>limit){
    const sharp=require('./ops-art.cjs').loadSharp()
    const plates=Object.keys(out).filter(f=>f.startsWith(mini+'plates/')).sort((a,b)=>out[b].length-out[a].length)
    for(const file of plates){
      if(size<=limit)break
      const image=out[file]
      const thumb=await sharp(image,{limitInputPixels:25000000}).resize(112,112,{fit:'inside',withoutEnlargement:true})
        .png({palette:true,compressionLevel:9}).toBuffer()
      if(thumb.length>=image.length)continue
      out[file]=thumb
      size-=image.length-thumb.length
    }
  }
  assert(size<=limit,'Test build exceeds the local 1536 KiB target')
  return out
}
function writeNew(dir,out){
  const parent=path.dirname(dir)
  fs.mkdirSync(parent,{recursive:true})
  assert(fs.realpathSync(parent)===parent,'Linked output root')
  if(fs.existsSync(dir)){
    assert(fs.lstatSync(dir).isDirectory()&&!fs.lstatSync(dir).isSymbolicLink())
    for(const [file,data] of Object.entries(out)){
      const dest=path.join(dir,file)
      assert(fs.existsSync(dest)&&fs.realpathSync(dest)===dest&&fs.readFileSync(dest).equals(Buffer.from(data)),
        'Existing build differs. Use a fresh MOON_BUILD_SUFFIX before exporting again.')
    }
    return
  }
  fs.mkdirSync(dir)
  for(const [file,data] of Object.entries(out)){
    const dest=path.join(dir,file)
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    fs.writeFileSync(dest,data,{flag:'wx'})
  }
}
async function build(mode){
  const suffix=process.env.MOON_BUILD_SUFFIX||''
  assert(/^[a-z0-9-]{0,36}$/i.test(suffix))
  const records=entries(DIR)
  assert(records.length,'Initialize the test archive first')
  let snapshot=records.at(-1).snapshot
  if(records.some(r=>r.audit?.recipeId)){
    const desk=require('./ops-service.cjs').createDesk()
    try{snapshot=desk.forBuild()}finally{desk.close()}
  }
  const out=await prepare(mode,snapshot,{appid:process.env.WX_TEST_APPID,env:process.env.WX_TEST_ENV,bucket:process.env.WX_TEST_BUCKET})
  const size=packageSize(out)
  const dir=path.join(root,'output','初月-P3.4-'+mode+'-'+snapshot.releaseId+(suffix?'-'+suffix:''))
  writeNew(dir,out)
  console.log('Prepared only',path.basename(dir),Math.ceil(size/1024)+' KiB',Object.keys(out).length+' files')
}
if(require.main===module)build(process.argv[2]||'local').catch(e=>{console.error(e.message);process.exitCode=1})
module.exports={project,withArt,prepare,writeNew,build}
