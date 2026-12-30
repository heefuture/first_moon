// Export the approved transparent sprite sheets using the same sharp workflow as export.cjs.
// npm dependency only needed to repeat the asset export. No network access.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const sharp=require('sharp')
const {catalog}=require('../miniprogram/recipes/generate')
const {pictureKey}=require('../miniprogram/recipes/pictures')
const {revision}=require('../miniprogram/recipes/publication')
if(require.main===module)process.chdir(path.join(__dirname,'..'))
const root='design/food'
const pack='miniprogram/dishes'
const group=(prefix,names)=>names.split(' ').map(name=>prefix+'-'+name)
const layouts=[
  ['bowls',[4,318,626,933,1251],[28,330,630,926,1223],[
    ...group('set-staple','rice pumpkin carrot sweet potato sweet-steam millet bun'),
    ...group('set-soup','egg spinach gourd chicken pumpkin tofu carrot zucchini')]],
  ['plates',[0,314,627,941,1254],[41,331,646,961,1247],[
    ...group('set-meat','tomato-beef chicken pepper zucchini tomato-egg carrot beef pork'),
    ...group('set-veg','broccoli cabbage carrot zucchini pumpkin spinach mushroom gourd')]],
  ['morning',[0,314,627,940,1254],[29,326,637,944,1241],[
    ...group('steam','apple pear banana'),...group('yogurt','apple pear banana'),
    ...group('porridge','tomato cabbage carrot pumpkin spinach mushroom'),
    ...group('steam','zucchini carrot broccoli'),null]],
  ['noodles',[0,364,723,1082,1448],[23,366,702,1052],[
    ...group('soup','tomato zucchini cabbage carrot spinach mushroom'),
    ...group('vermicelli','tomato zucchini cabbage carrot spinach mushroom')]]
]
async function run(){
  for(const dir of [root+'/images',pack])fs.mkdirSync(dir,{recursive:true})
  const manifest=[]
  const keys=new Set(catalog.map(pictureKey))
  for(const [sheet,xs,ys,ids] of layouts){
    const input=fs.readFileSync(root+'/sources/'+sheet+'.png')
    const meta=await sharp(input).metadata()
    assert(meta.hasAlpha&&meta.width>=xs.at(-1)&&meta.height>=ys.at(-1))
    for(const [i,key] of ids.entries()){
      if(!key)continue
      assert(keys.delete(key),'Unexpected picture '+key)
      const x=i%4,y=Math.floor(i/4),left=xs[x],top=ys[y]
      const rect={left,top,width:xs[x+1]-left,height:ys[y+1]-top}
      const source=sharp(input).extract(rect)
      const full=await source.clone().png({palette:true,colours:256,dither:0.5,effort:5}).toFile(root+'/images/'+key+'.png')
      const thumb=await source.clone().resize({width:112}).png({palette:true,colours:64,dither:0.5,effort:6}).toFile(pack+'/'+key+'.png')
      const dishes=catalog.filter(m=>pictureKey(m)===key)
      manifest.push({key,sheet,cell:i+1,recipes:dishes.map(m=>m.title),width:full.width,height:full.height,bytes:full.size,thumbnail:thumb.size})
    }
  }
  assert.equal(keys.size,0)
  const sample={revision,items:catalog.map(m=>({id:m.id,approved:false,image:pictureKey(m)+'.png'}))}
  fs.writeFileSync(root+'/manifest.json',JSON.stringify(manifest,null,2)+'\n')
  fs.writeFileSync(root+'/published.sample.json',JSON.stringify(sample,null,2)+'\n')
  console.log(manifest.length+' pictures, '+catalog.length+' recipes, thumbnail bytes '+manifest.reduce((sum,m)=>sum+m.thumbnail,0))
}
module.exports={layouts}
if(require.main===module)run().catch(err=>{console.error(err);process.exitCode=1})
