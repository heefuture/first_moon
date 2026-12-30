'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const {once}=require('node:events')
const {check,scan,exportCsv,priorityCsv}=require('./nutrition.cjs')
const {assistant,validate}=require('./nutrition-ai.cjs')
const dict=require('./ops-record.cjs').seed()
const day='2026-12-30'
const recipe=id=>structuredClone(dict.recipes.find(r=>r.recipeId===id))
const row=id=>check(recipe(id),dict,day)

test('工作稿逐份计数，优先项与缺材料分开，导出仅含提示',()=>{
  const report=scan(dict.recipes,dict,day)
  const {summary:s}=report
  assert.deepEqual([s.total,s.priority,s.byGroup.conflict,s.byGroup.source,s.byGroup.recipe],[150,23,15,8,0])
  assert.deepEqual([s.byCode.peel,s.byCode.product,s.byCode.labels,s.byCode.trial],[8,8,68,150])
  assert(report.rows.every(r=>r.issues.some(i=>i.code==='references')))
  assert.equal(report.rows.find(r=>r.payload.title==='苹果燕麦粥').highlights,2)
  assert.equal(report.rows.find(r=>r.payload.title==='西葫芦鳕鱼汤').highlights,0)
  assert(exportCsv(report).includes('R2001501'))
  assert.equal(priorityCsv(report).trim().split('\r\n').length,24)
  assert(!exportCsv(report).includes('approvedForNutrition'))
})
test('已确认的替代条目清除原候选提示，同一候选仍报警',()=>{
  const r=recipe('fast-10')
  const l=r.ingredients.find(i=>i.name==='荞麦面')
  l.mappingRef='映射核对记录'
  l.compositionRef='TFDA R2001501'
  const a=check(r,dict,day)
  assert(a.issues.some(i=>i.code==='product'))
  l.compositionRef='本地纯荞麦面检测单-052'
  const b=check(r,dict,day)
  assert(!b.issues.some(i=>i.code==='product'))
  assert.notEqual(a.token,b.token)
})
test('遗漏配料、重量异常、缺值和空白草稿可区分',()=>{
  const r=recipe('steam-apple')
  r.steps.push('加盐后淋入蛋液。')
  r.measuredYieldG=90;r.servings=1
  Object.assign(r.nutrition,{fat:3,protein:10,carbs:99})
  const codes=check(r,dict,day).issues.map(i=>i.code)
  assert.equal(codes.filter(v=>v==='missing').length,2)
  assert(codes.includes('mass')&&codes.includes('values'))
  r.nutrition.carbs=null
  assert(!check(r,dict,day).issues.some(i=>i.code==='mass'))
  assert(check(require('../workshop/core').draft('blank'),dict,day).issues.length)
})
test('只能引用真实步骤，拒绝捏造原文、额外签核字段、重复、越界和超量',()=>{
  const p=row('steam-apple').payload
  const good={type:'weight',step:1,quote:'苹果洗净'}
  for(const result of [null,{issues:[],approval:true},{issues:[good,good]},{issues:Array(7).fill(good)},
    ...[{type:'constructor'},{step:0},{step:99},{quote:'虚假原文'},{diagnosis:'不允许'}].map(v=>({issues:[{...good,...v}]}))])
    assert.throws(()=>validate(result,p))
  assert.deepEqual(validate({issues:[]},p),[])
})
async function mock(t,fn){
  const server=http.createServer(async(req,res)=>{
    let bytes=''
    for await(const chunk of req)bytes+=chunk
    fn(req,res,JSON.parse(bytes))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  return {MOON_AI_MODEL:'test-local',MOON_AI_PORT:String(server.address().port)}
}
const request=r=>({id:r.id,token:r.token,mode:'local'})
const respond=(res,issues)=>{
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({issues})}}]}))
}
test('真实 HTTP 适配器只发送五项白名单字段，模型停用与演练区不发送',async t=>{
  const r=recipe('steam-apple')
  for(const k of ['editor','notes','sourceRef','testCookRef','calculator'])r[k]='DO_NOT_SEND'
  r.ingredients[0].spec='DO_NOT_SEND'
  const current=check(r,dict,day)
  const desk={nutrition:async()=>current}
  let count=0
  const env=await mock(t,(req,res,body)=>{
    count++
    assert.equal(req.url,'/v1/chat/completions')
    assert.equal(req.method,'POST')
    assert.equal(body.response_format.type,'json_schema')
    assert.deepEqual(Object.keys(JSON.parse(body.messages[1].content)).sort(),['course','ingredients','method','steps','title'])
    assert(!JSON.stringify(body).includes('DO_NOT_SEND'))
    respond(res,[{type:'weight',step:1,quote:'苹果洗净'}])
  })
  const ai=assistant(env)
  assert.equal(assistant().mode,'disabled')
  await assert.rejects(assistant().review(desk,request(current),false))
  await assert.rejects(ai.review(desk,request(current),true))
  await assert.rejects(ai.review(desk,{...request(current),url:'custom'},false))
  await assert.rejects(ai.review(desk,{...request(current),token:'stale'},false))
  assert.equal(count,0)
  const result=await ai.review(desk,request(current),false)
  assert.equal(count,1)
  assert.equal(result.issues[0].quote,'苹果洗净')
  assert(!JSON.stringify(result).includes('DO_NOT_SEND'))
})
test('不跟随跳转，拒绝超大回包、超时与审校期间变化的工作稿',async t=>{
  const r=row('steam-apple')
  let mode='redirect',changed=false,requests=0
  const desk={nutrition:async()=>changed?{...r,token:'changed'}:r}
  const env=await mock(t,(req,res)=>{
    requests++
    if(mode==='redirect')return res.writeHead(302,{Location:'/elsewhere'}).end()
    if(mode==='size'){res.setHeader('Content-Type','application/json');return res.end('0'.repeat(70000))}
    if(mode==='slow')return
    changed=true
    respond(res,[])
  })
  for(mode of ['redirect','size','slow','stale']){
    await assert.rejects(assistant(env,mode==='slow'?200:5000).review(desk,request(r),false))
  }
  assert.equal(requests,4)
})
test('150 份模拟调用不会签核或写回记录',async()=>{
  const ai=assistant(),records=structuredClone(dict.recipes)
  for(const r of scan(records,dict,day).rows){
    const data=await ai.review({nutrition:async()=>r},{...request(r),mode:'demo'},false)
    assert.equal(data.mode,'demo')
    assert.equal(data.issues.length,1)
  }
  assert.deepEqual(records,dict.recipes)
})
