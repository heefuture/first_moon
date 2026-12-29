'use strict'

// Builds a separate WeChat project. Never deploys, logs in, or edits the real AppID.
const fs=require('node:fs')
const path=require('node:path')
const {compile}=require('./wxml.cjs')
const root=path.resolve(__dirname,'..')
const read=name=>fs.readFileSync(path.join(root,name),'utf8')
const json=data=>JSON.stringify(data,null,2)+'\n'
const functionPath='cloudfunctions/moonCatalogTest/'
const dest='miniprogram/pages/probe/'

function assemble(mode,config={}){
  if(!['local','fixture','database'].includes(mode))throw Error('选择 local、fixture 或 database')
  const local=mode==='local'
  if(!local && (!/^wx[a-f0-9]{16}$/i.test(config.appid||'') || !/^[a-z0-9-]{3,80}$/i.test(config.env||'')))
    throw Error('需要真实的测试 WX_TEST_APPID 与 WX_TEST_ENV。请勿填密钥。')
  const settings={local,source:mode==='database'?'database':'fixture',env:local?'':config.env}
  const files={
    'project.config.json':json({appid:local?'touristappid':config.appid,projectname:'first-moon-probe-'+mode,
      miniprogramRoot:'miniprogram/',cloudfunctionRoot:'cloudfunctions/',compileType:'miniprogram',
      setting:{urlCheck:true,es6:true,minified:false,postcss:true}}),
    'miniprogram/app.js':'App({})\n',
    'miniprogram/app.wxss':'page{min-height:100%}\n',
    'miniprogram/app.json':json({pages:['pages/probe/index'],window:{navigationBarTitleText:'初月 · 联调专用',navigationBarBackgroundColor:'#FFDBCA'},sitemapLocation:'sitemap.json'}),
    'miniprogram/sitemap.json':json({rules:[{action:'disallow',page:'*'}]}),
    [dest+'index.json']:json({}),
    [dest+'index.wxml']:read('staging/page.wxml'),
    [dest+'index.wxss']:read('staging/page.wxss'),
    [dest+'settings.js']:'module.exports='+json(settings),
    [dest+'client.js']:read('staging/client.js'),
    [dest+'rules/generate.js']:'module.exports={catalog:[]}\n',
    [dest+'rules/publication.js']:"module.exports={allowed:id=>/^sim-/.test(id),cover:()=>''}\n"
  }
  for(const file of ['selection','rank','sets','plan'])files[dest+'rules/'+file+'.js']=read('miniprogram/recipes/'+file+'.js')
  for(const file of ['index.js','dispatch.js','fixture.json','package.json'])files[functionPath+file]=read(functionPath+file)
  files[functionPath+'target.json']=json({source:settings.source,env:settings.env})
  if(!local){
    files['cloudbaserc.json']=json({envId:settings.env,functionRoot:'./cloudfunctions',functions:[{
      name:'moonCatalogTest',handler:'index.main',timeout:10,runtime:'Nodejs24.11',installDependency:mode==='database'
    }]})
  }
  if(local){
    files[dest+'dispatch.js']=files[functionPath+'dispatch.js']
    files[dest+'fixture.js']='module.exports='+files[functionPath+'fixture.json']
    files[dest+'revisions.js']=read('staging/revisions.js')
    files[dest+'local.js']=read('staging/local.js')
    files[dest+'connect.js']="module.exports=require('./local').createSimulation\n"
  }else{
    files[dest+'connect.js']="const {cloudTransport}=require('./client')\nmodule.exports=()=>({call:cloudTransport(wx.cloud,require('./settings').env)})\n"
  }
  if(mode==='database'){
    const pkg=JSON.parse(files[functionPath+'package.json'])
    pkg.dependencies={'@cloudbase/node-sdk':'4.3.0'}
    files[functionPath+'package.json']=json(pkg)
    const fixture=JSON.parse(files[functionPath+'fixture.json'])
    files['seed/active.jsonl']=JSON.stringify({_id:'active',...fixture,releaseId:'test-db-r1'})+'\n'
    delete files[functionPath+'fixture.json']
  }
  files[dest+'index.js']=read('staging/page.js')
  return files
}

// Use exactly the local mini-program controller, WXML and styles in an offline browser.
function html(files){
  const src=[]
  for(const [file,body] of Object.entries(files)){
    if(!file.startsWith(dest)||!file.endsWith('.js'))continue
    const key=file.slice(dest.length,-3)
    src.push('loaders['+JSON.stringify(key)+']=function(module,require){\n'+body+'\n}')
  }
  const css=files[dest+'index.wxss'].replace(/([\d.]+)rpx/g,(_,v)=>Number(v)/100+'rem')
  return read('staging/preview.html')
    .replace('/*WXSS*/',()=>css)
    .replace('/*WXML*/',()=>compile(files[dest+'index.wxml']))
    .replace('/*MODULES*/',()=>src.join('\n'))
}

function build(mode='local'){
  const files=assemble(mode,{appid:process.env.WX_TEST_APPID,env:process.env.WX_TEST_ENV})
  const suffix=process.env.MOON_BUILD_SUFFIX||''
  if(!/^[a-zA-Z0-9-]{0,30}$/.test(suffix))throw Error('无效输出后缀')
  const dir=path.join(root,'output','初月-云开发联调'+(mode==='local'?'':'-'+mode)+(suffix?'-'+suffix:''))
  if(fs.existsSync(dir)&&fs.lstatSync(dir).isSymbolicLink())throw Error('拒绝链接目录')
  for(const [file,body] of Object.entries(files)){
    const target=path.join(dir,file)
    if(fs.existsSync(target)&&fs.readFileSync(target,'utf8')!==body)
      throw Error('输出存在不同内容，请先保留原工程并使用新的输出目录 '+file)
  }
  for(const [file,body] of Object.entries(files)){
    const target=path.join(dir,file)
    fs.mkdirSync(path.dirname(target),{recursive:true})
    if(!fs.existsSync(target))fs.writeFileSync(target,body,{flag:'wx'})
  }
  if(mode==='local'){
    fs.mkdirSync(path.join(root,'design/demo'),{recursive:true})
    fs.writeFileSync(path.join(root,'design/demo/staging.html'),html(files))
  }
  console.log('Generated',path.relative(root,dir),mode,'- no cloud writes')
}

if(require.main===module)build(process.argv[2])
module.exports={assemble,html,build}
