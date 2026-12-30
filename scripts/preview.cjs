// Convert the subset of WXML used by the Today page to a standalone local preview.
// Only the repository template is compiled. All dynamic text is HTML escaped.
const fs=require('node:fs')
const path=require('node:path')
process.chdir(path.join(__dirname,'..'))
const read=f=>fs.readFileSync(f,'utf8')
const page=f=>read('miniprogram/pages/today/'+f)
// Resolve the page's real local dependencies, including the shared planner.
function render({optionalArt=false,mock=''}={}){
  const graph=new Map()
  function sourceOf(id){
    if(id.startsWith('..')||path.isAbsolute(id))throw Error('Invalid package path '+id)
    if(mock&&id==='catalog/config')return mock
    return read('miniprogram/'+id+'.js').replace(/require\(['"](\.[^'"]+)['"]\)/g,(_,ref)=>{
      const dep=path.posix.normalize(path.posix.join(path.posix.dirname(id),ref))
      if(!graph.has(dep))graph.set(dep,sourceOf(dep))
      return 'require('+JSON.stringify(dep)+')'
    })
  }
  const controller=sourceOf('pages/today/index')
  const source=Array.from(graph,([id,js])=>
    'modules['+JSON.stringify(id)+']=((module)=>{\n'+js+'\nreturn module.exports\n})({exports:{}})'
  ).join(';\n')
  const sheet=page('index.wxml').replace(/<include src="\.\/(cards|mine|journal|album)\.wxml"\/>/g,(_,name)=>page(name+'.wxml'))
  const {compile}=require('./wxml.cjs')
  const css=[read('miniprogram/styles/d.wxss'),page('cards.wxss'),page('mine.wxss'),page('journal.wxss'),page('album.wxss'),page('index.wxss')].join('\n')
    .replace(/@import[^;]+;/g,'').replace(/^page\s*\{/gm,'body{').replace(/([\d.]+)rpx/g,(_,v)=>Number(v)/100+'rem')
  const assets={}
  // The rehearsal uses a sharper copy of a project illustration when available.
  if(fs.existsSync('design/food/images/steam-apple.png')){
    assets.sampleApple='data:image/png;base64,'+fs.readFileSync('design/food/images/steam-apple.png').toString('base64')
  }
  for(const id of ['portraits/home','portraits/reading',...'logo today today-on records records-on mine mine-on forward sun sunrise swap moon back copy-white clock plus-white back-white lock lock-white calendar trash-white upload-white'.split(' ').map(i=>'icons/'+i),
    ...'calendar camera tea tomato pan bowl branch flowers moon diary lock'.split(' ').map(i=>'spot/'+i)]){
    const url='/assets/'+id+'.png'
    if(optionalArt&&!fs.existsSync('miniprogram'+url))continue
    assets[url]='data:image/png;base64,'+fs.readFileSync('miniprogram'+url).toString('base64')
  }
  for(const file of optionalArt&&!fs.existsSync('miniprogram/plates')?[]:fs.readdirSync('miniprogram/plates')){
    if(file.endsWith('.png'))assets['/plates/'+file]='data:image/png;base64,'+fs.readFileSync('miniprogram/plates/'+file).toString('base64')
  }
  const result=read('design/demo/template.html').replace('/*STYLES*/',()=>css)
    .replace('/*MODULES*/',()=>source).replace('/*ART*/',()=>JSON.stringify(assets))
    .replace('/*RENDER*/',()=>compile(sheet)).replace('/*PAGE*/',()=>controller)
  return result
}
if(require.main===module){
  fs.writeFileSync('design/demo/index.html',render())
  console.log('Built design/demo/index.html')
}
module.exports={render}
