// Convert the subset of WXML used by the Today page to a standalone local preview.
// Only the repository template is compiled. All dynamic text is HTML escaped.
const fs=require('node:fs')
const path=require('node:path')
process.chdir(path.join(__dirname,'..'))
const read=f=>fs.readFileSync(f,'utf8')
const page=f=>read('miniprogram/pages/today/'+f)
const source=['profile','pictures','courses','sets','generate','rank','selection','publication','weather','plan'].map(name=>
  "modules['./"+name+"']=((module)=>{\n"+(name==='profile'?page('profile.js'):read('miniprogram/recipes/'+name+'.js'))+"\nreturn module.exports\n})({exports:{}})"
).join(';\n')
const sheet=page('index.wxml').replace('<include src="./cards.wxml"/>',page('cards.wxml')).replace('<include src="./mine.wxml"/>',page('mine.wxml'))
const {compile}=require('./wxml.cjs')
const css=[read('miniprogram/styles/d.wxss'),page('cards.wxss'),page('mine.wxss'),page('index.wxss')].join('\n')
  .replace(/@import[^;]+;/g,'').replace(/^page\s*\{/gm,'body{').replace(/([\d.]+)rpx/g,(_,v)=>Number(v)/100+'rem')
const assets={}
for(const id of ['portraits/home','portraits/reading',...'logo today today-on records mine mine-on forward sun sunrise swap moon back copy-white clock'.split(' ').map(i=>'icons/'+i),
  ...'calendar camera tea tomato pan bowl branch flowers moon diary lock'.split(' ').map(i=>'spot/'+i),'empty/menu']){
  const url='/assets/'+id+'.png'
  assets[url]='data:image/png;base64,'+fs.readFileSync('miniprogram'+url).toString('base64')
}
// Preview the matching large illustrations without embedding their URLs in the page state.
for(const file of fs.readdirSync('design/food/images')){
  if(file.endsWith('.png'))assets['/dishes/'+file]='data:image/png;base64,'+fs.readFileSync('design/food/images/'+file).toString('base64')
}
const result=read('design/demo/template.html').replace('/*STYLES*/',()=>css)
  .replace('/*MODULES*/',()=>source).replace('/*ART*/',()=>JSON.stringify(assets))
  .replace('/*RENDER*/',()=>compile(sheet)).replace('/*PAGE*/',()=>page('index.js'))
fs.writeFileSync('design/demo/index.html',result)
console.log('Built design/demo/index.html')
