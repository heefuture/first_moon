// Node + sharp. Only needed to repeat the sprite export from the approved sources.
const sharp = require('sharp')
const fs = require('node:fs')
const path = require('node:path')
process.chdir(path.join(__dirname, '..'))
const records = []
const kit = 'design/kit'
const box = (l,t,r,b) => ({left:l, top:t, width:r-l, height:b-t})
async function emit(image, group, name, label, side, pages, jpg=false) {
  const sample = group==='samples'
  const folder = sample ? kit+'/samples' : 'miniprogram/assets/'+group
  fs.mkdirSync(folder,{recursive:true})
  const file = folder+'/'+name+(jpg?'.jpg':'.png')
  image.resize({width:side,withoutEnlargement:true})
  const info = await (jpg ? image.jpeg({quality:88,mozjpeg:true}) :
    image.png({palette:true,colours:256,effort:7,dither:0.55})).toFile(file)
  records.push({group,name,label,file,pages,width:info.width,height:info.height,bytes:info.size})
}
async function slice(atlas, group, names, xs, ys, side, ids) {
  const data=fs.readFileSync(kit+'/sources/'+atlas+'.png')
  const {width,height}=await sharp(data).metadata()
  if(xs.at(-1)!==width || ys.at(-1)>height) throw Error('Review grid '+atlas)
  let i=0
  for(let row=0;row<ys.length-1;row++)for(let col=0;col<xs.length-1;col++){
    const [name,label]=names[i].split(' ')
    const rect=box(xs[col],ys[row],xs[col+1],ys[row+1])
    await emit(sharp(data).extract(rect),group,name,label,Array.isArray(side)?side[i]:side,ids[i],group==='samples')
    i++
  }
}
// Native line icon geometry. Same 24-unit grid for both navigation states.
const paths = {
  today:['今天','<path d="M2 11h20c-.6 5-4.5 8-10 8S2.6 16 2 11Z" fill="F"/><path d="M8 22h8M8 8c2-2-2-3 0-5m4 5c2-2-2-3 0-6m4 6c2-2-2-3 0-5"/>'],
  records:['记录','<rect x="4" y="2.8" width="16" height="18.4" rx="3" fill="F"/><path d="M8 8h8m-8 4h8m-8 4h5" stroke="L"/>'],
  mine:['我的','<circle cx="12" cy="6.7" r="4.2" fill="F"/><path d="M3.5 21v-1a8.5 6.5 0 0 1 17 0v1Z" fill="F"/>'],
  back:['返回','<path d="M15 4l-8 8 8 8"/>'],
  forward:['进入','<path d="M9 4l8 8-8 8"/>'],
  down:['展开','<path d="M4 9l8 7 8-7"/>'],
  close:['关闭','<path d="M5 5l14 14M19 5L5 19"/>'],
  plus:['添加','<path d="M4 12h16M12 4v16"/>'],
  clock:['时长','<circle cx="12" cy="12" r="9"/><path d="M12 6v6h5"/>'],
  lock:['私密','<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3m-5 5v2"/>'],
  swap:['换餐','<path d="M21 10a9 9 0 0 0-17-2l-1 2m0-5v5h5m-5 4a9 9 0 0 0 17 2l1-2m0 5v-5h-5"/>'],
  check:['已选','<path d="M4 12l5 5L20 6"/>'],
  copy:['复制','<rect x="3" y="8" width="13" height="14" rx="2"/><path d="M8 8V4q0-2 2-2h9q2 0 2 2v11q0 2-2 2h-3"/>'],
  calendar:['日期','<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 2v6m10-6v6M3 11h18"/>'],
  upload:['上传','<path d="M7 18a5 5 0 1 1-1-10 6 6 0 0 1 12 1 4.5 4.5 0 0 1 0 9M12 21V11m-4 4 4-4 4 4"/>'],
  trash:['删除','<path d="M3 6h18M6 6l1 15h10l1-15m-9 0V3h6v3m-5 4v7m4-7v7"/>'],
  sunrise:['早餐','<path d="M2 17h20M6 21h12M6 14a6 6 0 0 1 12 0M12 2v3M3 6l2 2m16-2-2 2"/>'],
  sun:['午餐','<circle cx="12" cy="12" r="5"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>'],
  moon:['晚餐','<path d="M10 3a9 9 0 1 0 11 11A8 8 0 0 1 10 3Z"/>'],
  logo:['初月标志','<path d="M14 2A10 10 0 1 0 22 16 10 10 0 0 1 14 2Z" fill="#E75E39" stroke="none"/>']
}
async function run(){
  await slice('portraits','portraits',['home 母婴','tea 独处','reading 阅读'],[0,512,1010,1536],[78,905],320,['00 05 06','02','04'])
  await slice('dishes','food',['pumpkin 小米南瓜粥','beef 番茄牛肉末烩饭','congee 香菇鸡肉粥','apple 蒸苹果','egg 番茄鸡蛋盖饭','chicken 香菇焖饭','zucchini 西葫芦鸡蛋盖饭','broccoli 西兰花','pepper 青椒肉丝饭'],[0,410,815,1254],[0,423,813,1254],[208,320,208,208,208,208,208,208,208],['00','00','00','00','06','06','06','01','06'])
  await slice('objects','spot',['calendar 日历','camera 相机','lock 锁','diary 日记','shield 授权','cloud 云端','mail 反馈','message 每日一句','moon 月牙','tea 热茶','flowers 雏菊','pencil 铅笔','bowl 餐食','tomato 番茄','pan 平底锅','branch 金枝'],[0,326,627,921,1254],[0,320,600,900,1254],[224,224,168,216,112,112,112,112,128,144,192,120,120,120,120,220],['00 02 05 09','00 03','04 07','10','04','04','04','04','04 10','10','02 09 10','02','04','01','01','00 01 02 03 04 05 09 10'])
  const src=filename=>sharp(kit+'/sources/'+filename+'.png')
  const {width:w,height:h}=await src('empty').metadata()
  await slice('empty','empty',['album 暂无照片','notes 暂无留言','menu 暂无菜单'],[0,Math.round(w/3),Math.round(w*2/3),w],[0,h],276,['03','09 10','00 01'])
  await emit(src('recipe'),'food','beef-hero','午餐详情',940,'01',true)
  await slice('memories','samples',['lunch 午餐','booties 毛线鞋','daisies 雏菊','rabbit 玩偶','pumpkin 南瓜粥','journal 日记','sunset 落日','towels 毛巾','cup 花茶'],[0,418,836,1254],[0,418,836,1254],418,Array(9).fill('03 07 08'))
  for(const [name,[label,shape]] of Object.entries(paths)){
    const tab=['today','records','mine'].includes(name)
    const options=tab?['','-on']:['','-white'].slice(0,['back','trash','lock','upload','copy','plus','check','sun'].includes(name)?2:1)
    for(const suffix of options){
      const active=suffix==='-on', white=suffix==='-white'
      const color=active?'#C44426':white?'#FFFFFF':tab?'#78594A':'#713E2A'
      const edge=name==='logo'?144:tab?81:72
      const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+edge+'" height="'+edge+'" viewBox="0 0 24 24" fill="none" stroke="'+color+'" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+shape.replaceAll('"F"','"'+(active?color:'none')+'"').replaceAll('"L"','"'+(active?'#FFFFFF':color)+'"')+'</svg>'
      fs.mkdirSync(kit+'/vectors',{recursive:true})
      fs.writeFileSync(kit+'/vectors/'+name+suffix+'.svg',svg+'\n')
      await emit(sharp(Buffer.from(svg)),'icons',name+suffix,label+(active?'选中':white?'反白':''),edge,tab?'00 03 04 09':'通用')
    }
  }
  fs.writeFileSync(kit+'/manifest.json',JSON.stringify(records,null,2)+'\n')
  fs.writeFileSync(kit+'/catalog.js','const items='+JSON.stringify(records)+'\n')
  const shipped=records.filter(r=>r.group!=='samples')
  const output=shipped.map(({group,label,file})=>[group,label,file.slice('miniprogram'.length)])
  fs.writeFileSync('miniprogram/assets.js','// Generated by scripts/export.cjs\nmodule.exports = '+JSON.stringify(output)+'\n')
  console.log(shipped.length+' production assets, '+shipped.reduce((s,r)=>s+r.bytes,0)+' bytes, '+(records.length-shipped.length)+' samples')
}
run().catch(err=>{console.error(err);process.exitCode=1})
