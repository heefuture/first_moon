'use strict'
// Two isolated device caches, one synthetic browser account, a disposable PG
// database and no access to any real CloudBase endpoint.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {listen}=require('./operations.cjs')
const {temporaryDatabase}=require('./pg-test.cjs')

async function run(){
  const out=path.resolve(__dirname,'../output/P3')
  fs.mkdirSync(out,{recursive:true})
  const root=fs.realpathSync(os.tmpdir())
  const base=fs.mkdtempSync(path.join(root,'first-moon-family-'))
  const db=await temporaryDatabase()
  const errors=[],requests=[]
  let browser,server,current,offline
  try{
    server=await listen({base,port:0,pool:db.pool})
    const url='http://127.0.0.1:'+server.address().port
    browser=await chromium.launch({channel:'chrome',headless:true})
    const context=await browser.newContext({viewport:{width:390,height:844}})
    const headers={origin:url,'X-Moon-Desk':'1'}
    const seed=await context.request.post(url+'/api/sync?lab=1',{data:{expect:1},headers})
    assert.equal((await seed.json()).status,'synced')
    const tap=(page,action,extra='')=>page.locator('[data-tap="'+action+'"]'+extra).first().click()
    const wait=(page,text)=>page.locator('.familyFlag').filter({hasText:text}).waitFor()
    async function capture(page,key){
      await page.locator('#notice').waitFor({state:'hidden'})
      await page.screenshot({path:path.join(out,key+'.png')})
    }
    const read=async()=>((await context.request.post(url+'/api/household?target=sim&lab=1',{headers,data:{op:'read'}})).json())
    async function open(device){
      const p=current=await context.newPage()
      p.setDefaultTimeout(10000)
      p.on('dialog',dialog=>dialog.accept())
      p.on('pageerror',error=>errors.push(error.message))
      await p.route('**/*',route=>{
        const endpoint=route.request().url()
        if(!endpoint.startsWith(url+'/'))return route.abort()
        if(endpoint.startsWith(url+'/api/household')){
          requests.push(route.request().postDataJSON().op)
          if(p===offline)return route.abort()
        }
        return route.continue()
      })
      await p.goto(url+'/today?target=sim&lab=1&device='+device+'#family')
      await p.locator('.meal').first().waitFor({state:'attached'})
      return p
    }
    async function home(p){
      await tap(p,'mineBack')
      await tap(p,'mineToday')
    }
    async function settings(p){
      await tap(p,'mineItem','[data-key="household"]')
    }
    async function kitchen(p){
      await tap(p,'mineBack')
      await tap(p,'mineItem','[data-key="kitchen"]')
      await tap(p,'kitchenChange','[data-key="people"][data-value="3"]')
      await tap(p,'kitchenChange','[data-key="burners"][data-value="1"]')
      await tap(p,'confirmMine')
      await settings(p)
    }
    async function note(p,text){
      await tap(p,'writeNote')
      await p.locator('textarea').fill(text)
      await tap(p,'saveNote')
      await p.locator('.journalText').filter({hasText:text}).waitFor()
      await tap(p,'journalMine')
      await settings(p)
    }
    const first=await open(1)
    await kitchen(first)
    assert.deepEqual(requests,[])
    await tap(first,'enableFamily')
    await wait(first,'已同步')
    assert.equal((await read()).value.profile.people,3)
    await home(first)
    await tap(first,'swap','.meal[data-slot="lunch"]')
    await tap(first,'openCourse','[data-key="meat"]')
    await tap(first,'pickReason','[data-key="taste"]')
    await tap(first,'useDish')
    await tap(first,'confirmSet')
    await first.locator('.setSheet').waitFor({state:'hidden'})
    await tap(first,'checkin')
    await note(first,'今天和家人一起做了午餐。')
    await wait(first,'已同步')
    const synced=await read()
    assert.equal(synced.value.profile.feedback[0].reason,'taste')
    assert.equal(Object.values(synced.value.profile.choices)[0].lunch.length,4)
    assert.equal(Object.keys(synced.value.entries).length,1)
    assert.doesNotMatch(JSON.stringify(synced.value),/photoUrl|weather|latitude|longitude|account|openid|city/i)
    await capture(first,'family')
    const second=await open(2)
    await tap(second,'enableFamily')
    await wait(second,'需要选择')
    await tap(second,'resolveFamily','[data-keep="remote"]')
    await wait(second,'已同步')
    await home(second)
    await tap(second,'record','.tab')
    await second.locator('.journalText').filter({hasText:'一起做了午餐'}).waitFor()
    assert(await second.locator('.journalMeal').count())
    assert(await second.evaluate(()=>document.body.scrollWidth<=innerWidth))
    await capture(second,'journal')
    offline=second
    await note(second,'离线写的日记')
    await wait(second,'需要重试')
    current=first
    await home(first)
    await tap(first,'record','.tab')
    await note(first,'另一台设备保存的日记')
    await wait(first,'已同步')
    current=second
    offline=null
    await second.reload()
    await wait(second,'需要选择')
    assert.equal(await second.locator('.familyCompare').count(),2)
    assert.match(await second.locator('.familyCompare').first().textContent(),/离线写的日记/)
    await capture(second,'conflict')
    await tap(second,'resolveFamily','[data-keep="local"]')
    await wait(second,'已同步')
    assert.equal(Object.values((await read()).value.entries)[0].note,'离线写的日记')
    await tap(second,'eraseFamily')
    await wait(second,'远端已清空')
    assert.equal((await read()).value,null)
    await tap(first,'syncFamily')
    await wait(first,'远端已清空')
    assert.equal((await read()).value,null)
    await home(first)
    await tap(first,'record','.tab')
    await first.locator('.journalText').filter({hasText:'另一台设备'}).waitFor()
    await tap(first,'journalMine')
    await tap(first,'mineItem','[data-key="storage"]')
    await first.locator('.mineField input[type=checkbox]').click()
    await tap(first,'confirmMine')
    await first.locator('[data-key="storage"] .mineValue').filter({hasText:'未开启'}).waitFor()
    assert.equal(await first.evaluate(()=>Object.keys(localStorage).some(k=>k.includes('.work.')||k.includes('.lab.1.'))),false)
    assert.deepEqual(errors,[])
    console.log('Chrome OK · 同意前零请求、3 人单灶、换菜与反馈、打卡留言、双设备、断网重启、并发冲突、清除与防恢复')
  }catch(error){
    if(current){
      console.error('Errors',errors,'requests',requests)
      await current.screenshot({path:path.join(out,'failure.png')}).catch(()=>{})
    }
    throw error
  }finally{
    if(browser)await browser.close()
    if(server)await new Promise(resolve=>server.close(resolve))
    await db.close()
    if(path.dirname(base)===root&&path.basename(base).startsWith('first-moon-family-'))fs.rmSync(base,{recursive:true,force:true})
  }
}
run().catch(error=>{console.error(error);process.exitCode=1})
