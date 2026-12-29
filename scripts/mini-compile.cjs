'use strict'
// Optional offline check using the Windows compilers distributed with DevTools.
// Does not enable the service port or make any requests to an IDE or to WeChat.
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const {env}=process
const root=path.resolve(__dirname,'..','miniprogram')
const dirs=[env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Programs'),'D:/Program Files'].filter(Boolean)
const cli=[env.WX_DEVTOOLS_CLI,...dirs.flatMap(dir=>['微信web开发者工具','微信开发者工具','Tencent/微信开发者工具','Tencent/微信web开发者工具'].map(name=>path.join(dir,name,'cli.bat')))]
  .find(p=>p&&fs.existsSync(p))
assert(cli,'请指定本机微信开发者工具的 WX_DEVTOOLS_CLI')
const bin=path.join(path.dirname(cli),'resources/app.asar.unpacked/node_modules/wcc-exec')
function compile(name,args){
  const tool=path.join(bin,name+'.exe')
  assert(fs.existsSync(tool),'本机开发者工具未附带 '+name+'.exe')
  const r=spawnSync(tool,args,{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024})
  if(r.error)throw r.error
  assert.equal(r.status,0,r.stderr)
  assert(r.stdout&&r.stdout.length)
  console.log('PASS',name,Buffer.byteLength(r.stdout),'bytes')
  return r.stdout
}
const pages=['index','cards','mine'].map(f=>'./pages/today/'+f)
const wxml=compile('wcc',pages.map(p=>p+'.wxml'))
const wxss=compile('wcsc',['-pc','2','./app.wxss',...pages.map(p=>p+'.wxss'),'./styles/d.wxss'])
for(const k of ['heroTitle','dishArt','stockGroup','prepTask','d-modal'])assert(wxss.includes(k),k)
const context={window:{},console:{log:msg=>{throw Error(String(msg))}},
  __WXML_GLOBAL__:{entrys:{},defines:{},modules:{},ops:[],wxs_nf_init:{},total_ops:0}}
vm.runInNewContext(wxml,context,{timeout:3000})
const render=context.$gwx('./pages/today/index.wxml')
let p
global.Page=page=>{p=page}
global.wx={getStorageSync:()=>'',showToast:()=>{}}
require('../miniprogram/pages/today/index')
p.setData=patch=>Object.assign(p.data,patch)
const event=dataset=>({currentTarget:{dataset}})
function check(...texts){
  const tree=JSON.stringify(render(p.data))
  for(const s of texts)assert(tree.includes(s),'模板缺少 '+s)
  console.log('PASS',p.data.panel||p.data.sheet||'home')
}
p.onLoad()
check(p.data.rows[1].heading,'/plates/','选择城市')
p.settings()
check('家庭与厨房','家里有什么','饮食忌口')
p.mineItem(event({key:'kitchen'}))
p.kitchenChange(event({key:'people',value:4}))
p.kitchenChange(event({key:'burners',value:1}))
check('用餐人数','单灶','保存设置')
p.confirmMine()
p.mineItem(event({key:'inventory'}))
p.stockInput({...event({key:'鸡蛋'}),detail:{value:'2'}})
check('鸡蛋','保存库存')
p.confirmMine()
p.mineItem(event({key:'exclude'}))
p.pick(event({key:'虾类',kind:'exclude'}))
check('虾类','保存选择')
p.confirmMine()
p.mineToday()
p.swap(event({slot:'lunch'}))
check('备餐清单','确认午餐',p.working[1].title)
p.kitchenNotes()
check('全天还缺的食材','灶 1','午餐备餐')
p.close()
p.openCourse(event({key:'meat'}))
const dish=p.substitutes[0]
check('换这道',dish.title,'这道不合口味')
p.courseDetail(event({id:dish.id}))
check(dish.title,'准备食材','做法步骤','4 人份')
p.close()
p.useDish(event({id:dish.id}))
p.confirmSet()
assert.equal(p.data.rows[1].heading,dish.title)
p.record()
check(dish.title,'我的记录')
// Exercise delivery-specific states without opening the IDE or connecting to a backend.
p.close()
p.setData({remote:true,offline:true,versionLabel:'menu-r1 · 150 道'})
check('离线只读')
p.showMine('catalog')
check('检查更新','menu-r1')
p.setData({sheet:'',ready:false,catalogError:true,catalogNote:'菜谱已暂停供应'})
check('菜谱已暂停供应','重新获取菜谱','查看我的设置')
