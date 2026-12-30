// Offline only. Run from any working directory. No CLI launch, network or credentials.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const require = createRequire(import.meta.url)
const read = p => fs.readFileSync(p,'utf8')
const json = p => JSON.parse(read(p))
const files = root => fs.readdirSync(root,{withFileTypes:true}).flatMap(dirent=>{
  const name=root+'/'+dirent.name
  assert(!dirent.isSymbolicLink(),'Link in code package: '+name)
  return dirent.isDirectory()?files(name):[name]
})
const report = msg => console.log('PASS  '+msg)
const config=json('project.config.json')
assert.equal(config.compileType,'miniprogram')
assert.equal(config.miniprogramRoot,'miniprogram/')
assert.equal(config.setting.urlCheck,true)
const root='miniprogram'
const app=json(root+'/app.json')
const all=files(root)
const size=p=>fs.statSync(p).size
const kib=n=>(n/1024).toFixed(1)+' KiB'
// This project uses only exact paths and folder exclusions relative to miniprogramRoot.
// Reject other rules rather than claiming an inaccurate budget after a config change.
const ignore=config.packOptions?.ignore||[]
assert(!config.packOptions?.include?.length,'Check include rules before estimating the package')
for(const {type,value} of ignore){
  assert(['file','folder'].includes(type)&&typeof value==='string'&&value&&!value.startsWith('/')&&
    !value.includes('\\')&&!value.split('/').some(x=>!x||x==='.'||x==='..'),'Unsupported packOptions.ignore rule')
}
const packed=new Set(all.filter(file=>!ignore.some(({type,value})=>type==='folder'
  ?file.startsWith(root+'/'+value+'/'):file===root+'/'+value)))
function dependency(file,url,module=false){
  const dest=url.startsWith('/')?path.posix.join(root,url):path.posix.join(path.posix.dirname(file),url)
  const candidates=module?[dest,dest+'.js',dest+'.json',dest+'/index.js']:[dest]
  assert(candidates.some(f=>packed.has(f)),'Missing or ignored dependency '+url+' in '+file)
}
assert(app.pages.length>0)
for(const file of ['app.js','app.json','app.wxss',app.sitemapLocation,...app.pages.flatMap(p=>['.wxml','.wxss','.js','.json'].map(s=>p+s))]){
  assert(packed.has(root+'/'+file),'Missing or ignored file '+file)
}
for(const file of all){
  assert(!/(\.pem$|\.key$|\.p12$|\.env|private\.config|samples\/|\.zip$|\/sources\/|node_modules\/)/i.test(file),'Unexpected package file '+file)
  if(file.endsWith('.json'))json(file)
  if(file.endsWith('.js'))new Script(read(file),{filename:file})
  if(packed.has(file)&&/\.(js|wxml|json|wxss)$/.test(file)){
    const source=read(file)
    assert(!source.includes('/dishes/'),'Reference to excluded old thumbnails in '+file)
    for(const [,url] of source.matchAll(/["'](\/(?:assets|plates)\/[\w/-]+\.(?:png|jpg))["']/g))dependency(file,url)
    if(file.endsWith('.js')){
      for(const [,url] of source.matchAll(/\brequire\s*\(\s*["']([./][^"']*)["']\s*\)/g))dependency(file,url,true)
    }
    if(file.endsWith('.wxml')){
      for(const [,url] of source.matchAll(/\bsrc=["']([^"'{}]+)["']/g)){
        if(!url.startsWith('https://'))dependency(file,url)
      }
    }
  }
  if(file.endsWith('.wxss')){
    const css=read(file)
    assert.equal(css.split('{').length,css.split('}').length,file)
    for(const [,s] of css.matchAll(/@import\s+["']([^"']+)["']/g)){
      if(packed.has(file))dependency(file,s)
      else assert(all.includes(path.posix.join(path.posix.dirname(file),s)),s)
    }
  }
  if(file.endsWith('.wxml')){
    const src=read(file)
    const stack=[]
    for(const [,end,tag,attrs] of src.matchAll(/<(\/?)([\w-]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)){
      if(end)assert.equal(stack.pop(),tag,file)
      else if(!attrs.endsWith('/'))stack.push(tag)
    }
    assert.deepEqual(stack,[],file)
    for(const [,url] of src.matchAll(/src="(\/assets\/[^"{]+)"/g))assert(all.includes(root+url),url)
  }
}
report('工程根、页面文件、JS/JSON 语法、模板标签及样式导入')
const assets=json('design/kit/manifest.json')
const runtime=assets.filter(r=>r.group!=='samples')
const paths=runtime.map(r=>r.file)
assert.deepEqual(all.filter(f=>f.startsWith(root+'/assets/')).sort(),[...paths].sort(),'Unlisted assets')
assert.deepEqual(require('../miniprogram/assets.js'),runtime.map(r=>[r.group,r.label,r.file.slice(root.length)]))
for(const r of assets){
  const file=r.file
  assert.equal(size(file),r.bytes,file)
  const buf=fs.readFileSync(file)
  if(r.group==='samples') assert(file.startsWith('design/kit/samples/'))
  if(file.endsWith('.png')){
    assert.equal(buf.toString('hex',0,8),'89504e470d0a1a0a',file)
    assert.equal(buf.readUInt32BE(16),r.width,file)
    assert.equal(buf.readUInt32BE(20),r.height,file)
    assert(buf.includes(Buffer.from('tRNS'))||[4,6].includes(buf[25]),'Missing alpha '+file)
  }else{
    assert.equal(buf.readUInt16BE(0),0xffd8)
    assert.equal(buf.readUInt16BE(buf.length-2),0xffd9)
  }
}
for (const icon of ['today','records','mine'])for(const state of ['','-on']){
  const name='miniprogram/assets/icons/'+icon+state+'.png'
  assert(runtime.some(r=>r.file===name && r.width===81 && r.height===81),name)
}
const {catalog}=require('../miniprogram/recipes/generate')
const {pictureKey}=require('../miniprogram/recipes/pictures')
const art=json('design/food/manifest.json')
const keys=art.map(item=>item.key)
assert.deepEqual([...keys].sort(),[...new Set(catalog.map(pictureKey))].sort(),'Recipe art coverage')
assert.deepEqual(all.filter(file=>file.startsWith(root+'/dishes/')).sort(),keys.map(k=>root+'/dishes/'+k+'.png').sort())
for(const item of art){
  for(const [folder,expected] of [[root+'/dishes',item.thumbnail],['design/food/images',item.bytes]]){
    const file=folder+'/'+item.key+'.png'
    const buf=fs.readFileSync(file)
    assert.equal(buf.length,expected,file)
    assert.equal(buf.toString('hex',0,8),'89504e470d0a1a0a',file)
    assert(buf.includes(Buffer.from('tRNS'))||[4,6].includes(buf[25]),file+' alpha')
  }
}
report('原稿校验通过，旧版 '+keys.length+' 张菜图覆盖 '+catalog.length+' 项，旧缩略图保留在本机')
// Unlike the kit samples, the spot and icon families include data-bound paths.
for(const p of paths.filter(f=>/\/assets\/(spot|icons)\//.test(f)))assert(packed.has(p),'Dynamic asset omitted '+p)
assert(![...packed].some(f=>f.startsWith(root+'/dishes/')),'Old thumbnails must remain outside the package')
const season=require('../planner/season').catalog
const plates=[...new Set(season.map(m=>m.art))].sort()
assert(plates.every(k=>typeof k==='string'&&/^[a-z0-9-]+$/.test(k)),'Invalid plate key')
assert.deepEqual(require('../miniprogram/engine/season').catalog.map(m=>[m.id,m.art]),season.map(m=>[m.id,m.art]),'Client catalog and plate assignments differ')
const platePaths=plates.map(k=>root+'/plates/'+k+'.png').sort()
assert.deepEqual([...packed].filter(f=>f.startsWith(root+'/plates/')).sort(),platePaths,'Missing or unused plates')
for(const key of plates){
  const p=root+'/plates/'+key+'.png'
  assert(fs.existsSync('design/food/images/'+key+'.png'),'No source for '+key)
  const buf=fs.readFileSync(p)
  assert.equal(buf.toString('hex',0,8),'89504e470d0a1a0a',p)
  assert.equal(buf.readUInt32BE(16),112,p)
  assert.equal(buf.readUInt32BE(20),112,p)
  assert(buf.includes(Buffer.from('tRNS'))||[4,6].includes(buf[25]),'Missing plate alpha '+p)
}
const plateBytes=platePaths.reduce((s,p)=>s+size(p),0)
assert(plateBytes<=760*1024,'Plate thumbnails exceed 760 KiB')
report(plates.length+' 张透明菜图覆盖 '+season.length+' 份试做稿，合计 '+kib(plateBytes))
const bytes=[...packed].reduce((s,f)=>s+size(f),0)
const budget=1536*1024
assert(bytes<=budget,'Exceeded local project budget of 1.5 MiB')
report('按 packOptions.ignore 估算 '+packed.size+' 个文件共 '+kib(bytes)+'，本地预算 1536 KiB，余 '+kib(budget-bytes)+'。实际包体以开发者工具为准')
const css=read('miniprogram/styles/d.wxss')
for(const name of 'page hero sheet title heading meta accent card note row rule btn btn-alt pressed bottom mask modal chip selected grid tile tile-img'.split(' '))
  assert(new RegExp('\\.d-'+name+'(?=[\\s,:\\[])').test(css),name)
for(const s of ['#C44426','#FFF9F5','#43281D','env(safe-area-inset-bottom)','[disabled]'])assert(css.includes(s),s)
report('共用 WXSS 类、状态、底部安全区和色值')
if(app.pages.includes('pages/today/index')){
  const mine=read(root+'/pages/today/mine.wxml')
  const cards=read(root+'/pages/today/cards.wxml')
  const page=read(root+'/pages/today/index.wxml')
  const journal=read(root+'/pages/today/journal.wxml')
  const album=read(root+'/pages/today/album.wxml')
  const code=['index','delivery','household','journal','album'].map(f=>read(root+'/pages/today/'+f+'.js')).join('\n')
  // Settings renders the food groups with a bound path, not a literal src.
  if(mine.includes('/plates/{{item.icon}}.png')){
    for(const [,icon] of code.matchAll(/\bicon\s*:\s*["']([\w-]+)["']\s*,\s*(?:names|rows)\s*:/g)){
      assert(plates.includes(icon),'Missing setting group plate '+icon)
    }
  }
  for(const [,fn] of (cards+mine+page+journal+album).matchAll(/(?:bind|catch)\w+="(\w+)"/g)){
    assert(code.includes(fn+'('),'Missing handler '+fn)
  }
  assert(page.includes('./cards.wxml'))
  assert(page.includes('./mine.wxml')&&mine.includes('bindtap="mineBack"')&&mine.includes('bindtap="confirmMine"'))
  assert(cards.includes('bindtap="swap"')&&page.includes('selectedCount')&&page.includes('bindtap="openCity"'))
  for(const name of ['openCourse','useDish','confirmSet','undoCourse','resetSet']){
    assert(page.includes('bindtap="'+name+'"'),'Missing meal selection control '+name)
  }
  assert(!/applyManual|manualTemp|inputHumidity|模拟天气/.test(page+code))
  assert(!/assets\/food\//.test(page+cards+code))
  assert(app.requiredPrivateInfos.includes('getFuzzyLocation') && app.permission['scope.userFuzzyLocation'])
  assert(page.includes('heroFood')&&page.includes('switchRecipe'))
  report('动态菜单入口、事件处理器、定位声明、菜图映射与详情切换')
}
if(app.pages.includes('pages/kit/index')){
  let page
  globalThis.Page=spec=>{page=spec}
  try {require('../miniprogram/pages/kit/index.js')}finally{delete globalThis.Page}
  page.setData=update=>Object.assign(page.data,update)
  for (const [,fn] of read('miniprogram/pages/kit/index.wxml').matchAll(/bind\w+="(\w+)"/g))assert.equal(typeof page[fn],'function',fn)
  const event=dataset=>({currentTarget:{dataset}})
  for (const m of page.data.meals)assert(paths.includes(root+m.src),m.src)
  for(const p of paths)page.loaded(event({path:p}))
  page.loaded(event({path:paths[0]}))
  assert.equal(page.data.loaded,runtime.length)
  page.openMenu()
  page.choose(event({index:2}))
  page.closeMenu()
  assert.equal(page.data.meal.id,'beef')
  page.openMenu()
  page.choose(event({index:3}))
  page.confirm()
  assert.equal(page.data.meal.id,'zucchini')
  page.reset()
  assert.equal(page.data.meal.id,'beef')
  report('预览页事件绑定、加载计数去重、换餐取消/确认/恢复（模拟 Page）')
}
if(process.argv.includes('--deploy')){
  const blockers=[]
  const env=process.env
  const roots=[env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA && path.join(env.LOCALAPPDATA,'Programs'),'D:/Program Files'].filter(Boolean)
  const cli=[env.WX_DEVTOOLS_CLI,...roots.flatMap(r=>['微信web开发者工具','微信开发者工具','Tencent/微信开发者工具','Tencent/微信web开发者工具'].map(d=>path.join(r,d,'cli.bat')))].find(p=>p&&fs.existsSync(p)&&fs.statSync(p).isFile())
  if(!cli)blockers.push('常见路径没有 cli.bat。可用 WX_DEVTOOLS_CLI 指定微信开发者工具 CLI 的实际路径')
  else report('开发者工具 CLI 文件存在（未启动、未验证登录）')
  if(!/^wx[a-fA-F0-9]{16}$/.test(config.appid??''))blockers.push('当前没有正式 AppID，仅能按本地样例处理')
  if(app.pages.includes('pages/kit/index'))blockers.push('工程仍含离线预览页，需替换为业务页面并移除示例入口')
  if(app.pages.includes('pages/today/index')){
    if(require('../miniprogram/recipes/publication.js').trial)blockers.push('菜谱为试做稿，尚无正式审校发布名单')
    if(require('../miniprogram/catalog/config.js').mode!=='database')blockers.push('当前为离线工程，需在指定环境另建 P3 云开发测试工程')
    blockers.push('家庭档案仍需核对微信身份、私有表权限、告知同意、删除与双设备真机联调')
    blockers.push('私密相册仅供本地测试，未验证真实私有存储、内容审核、隔离与删除')
    if(env.WX_WEATHER_READY!=='1')blockers.push('需核验天气使用授权、合法域名、位置权限与隐私说明，并做真机验证')
  }
  if(!env.WX_CLOUD_ENV)blockers.push('未提供 WX_CLOUD_ENV，未验证环境与 AppID 绑定')
  if(!config.cloudfunctionRoot||!fs.existsSync(config.cloudfunctionRoot))blockers.push('主工程未配置云函数目录。可单独生成测试包，尚未验证真实云端')
  blockers.forEach(s=>console.error('待办  '+s))
  if(blockers.length)process.exitCode=2
  console.log('仅检查文件与配置形态，无法确认平台权限、真实包体、云端和审核状态。未上传。')
}
