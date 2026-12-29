'use strict'
;(function (root, validate) {
  const format='moon-workshop/1'
  const courses={breakfast:'早餐',staple:'主食',meat:'荤菜',veg:'素菜',soup:'汤品',snack:'加餐'}
  const nutrients={kcal:'能量 kcal',protein:'蛋白质 g',fat:'脂肪 g',carbs:'碳水化合物 g',fiber:'膳食纤维 g',sodium:'钠 mg',calcium:'钙 mg',iron:'铁 mg'}
  const names={
    title:'菜名',method:'做法类型',scope:'适用范围与限制',editor:'编辑编号',artKey:'配图',slots:'餐次',steps:'做法步骤',
    sourceRef:'文字来源',textRights:'文字权益凭据',imageRights:'图片权益凭据',licenseUntil:'授权最早到期日',
    testCookRef:'试做批次',cook:'试做人编号',calculator:'核算人编号',calculationRef:'营养核算单',allergenRef:'过敏原复核单',
    calcMethod:'核算方法与版次',measuredYieldG:'成品可食克重',servings:'实测份数',prepMinutes:'备料分钟',cookMinutes:'烹调分钟',
    name:'食材名称',foodId:'食材编号',state:'生熟与可食部',spec:'品牌或规格',retention:'分摊与留存',compositionRef:'成分库版次及条目',
    rightsRef:'成分授权凭据',allergen:'配料与过敏原',edibleG:'实测可食克重',foodVersion:'食材版次',ingredients:'用料',course:'分类'
  }
  function check(ok,msg){if(!ok)throw Error(msg)}
  const text=v=>typeof v==='string'&&!!v.trim()
  const clone=x=>JSON.parse(JSON.stringify(x))
  const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
  const token=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
  const isDate=v=>/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v
  const incomplete=v=>!text(v)||/^(暂无|无依据|待[补核定查确认].*|未[知核确认].*|不详|不确定|待|[-？?]+|n\/a|null|undefined)$/i.test(v.trim())
  const noProof=v=>incomplete(v)||/^(无|无须|[a-z]\d|无授权|未授权|不适用)$/i.test(v.trim())
  function line(id){
    return {line:id,original:'',amount:'',name:'',foodId:'',foodVersion:1,parentLine:null,spec:'',state:'',edibleG:null,
      retention:'',compositionRef:'',rightsRef:'',allergen:'',mappingRef:''}
  }
  function draft(recipeId){
    return {recipeId,recipeVersion:1,title:'',course:'meat',slots:['lunch','dinner'],artKey:'',
      method:'',scope:'',editor:'',declaredTags:'',texture:'',climate:'',priority:'',declaredMinutes:null,
      ingredients:[line(1)],steps:[''],sourceRef:'',textRights:'',imageRights:'',licenseUntil:'',rightsScope:'',
      testCookRef:'',cook:'',measuredYieldG:null,servings:null,prepMinutes:null,cookMinutes:null,
      calculator:'',calculationRef:'',calcMethod:'',allergenRef:'',notes:'',
      nutrition:Object.fromEntries(Object.keys(nutrients).map(k=>[k,null])),
      status:'草稿',publishable:false,events:[],history:[]}
  }
  function initial(seed){
    const records=seed.recipes.map(raw=>({...draft(raw.recipeId),...clone(raw),ingredients:raw.ingredients.map(i=>({...line(i.line),...i}))}))
    return {format,batch:seed.batch,records}
  }
  function dictionary(seed,value){
    return seed.foodTable.find(f=>[f.name,f.label].some(n=>token(n)===token(value)))
  }
  // Retain original text, never convert the prototype quantity to a measurement.
  function chooseFood(old,name,seed){
    if(name===old.name)return old
    const found=dictionary(seed,name)
    if(found&&found.foodId===old.foodId)return {...old,name:found.name}
    return {...line(old.line),original:old.original,parentLine:old.parentLine,name:found?found.name:name,
      foodId:found?found.foodId:'',foodVersion:found?found.foodVersion:1}
  }
  function issues(r,seed,today,library=[]){
    check(isDate(today),'本机日期无效')
    const list=validate(r,today).map(({tab,message})=>{
      const key=message.match(/\(([a-zA-Z]+)\)/)?.[1]
      const pos=message.match(/^第 (\d+) 行/)
      let label=names[key]||'表单内容'
      if(pos)label='第 '+pos[1]+' 行 · '+label
      if(key==='licenseUntil')label+='需晚于今天，长期授权须有依据'
      else if(key==='slots')label+='与分类不匹配或重复'
      else if(key==='steps')label+='不可留空'
      else if(message.includes('合计'))label='备料与烹调合计时间需大于 0'
      else if(message.includes('整数')||message.includes('数字'))label+=message.includes('非负')?'需为非负整数':message.includes('整数')?'需为正整数':'需大于 0'
      else label+='待填写'
      return {tab,message:label}
    })
    const add=(tab,message)=>list.push({tab,message})
    if(r.artKey&&!seed.art.some(a=>a.key===r.artKey))add('base','请选择现有图稿并核对主料')
    if(incomplete(r.rightsScope))add('proof','写明图文与成分数据各自的使用范围和期限')
    for(const k of ['textRights','imageRights','calculationRef','testCookRef','allergenRef']){
      if(text(r[k])&&noProof(r[k]))add('proof',names[k]+'需具体凭据，不可填来源线索或占位符')
    }
    for(const k of ['title','editor','scope','method','sourceRef','cook','calculator','calcMethod']){
      if(text(r[k])&&incomplete(r[k]))add(['title','editor','scope','method'].includes(k)?'base':'proof',names[k]+'待确认')
    }
    const missing=Object.keys(nutrients).filter(k=>!Number.isFinite(r.nutrition[k])||r.nutrition[k]<0)
    if(missing.length)add('proof','每份核算还缺 '+missing.length+' 个有效数值，未测不得填零')
    const used=new Map(),refs=new Map(),aliases=new Map()
    r.ingredients.forEach(i=>{
      const problem=s=>add('foods','用料 '+i.line+' · '+s)
      if(!Number.isSafeInteger(i.line)||i.line<1||used.has(i.line))problem('行号无效或重复')
      used.set(i.line,i)
      if(incomplete(i.amount))problem('补充配方用量和单位')
      if(noProof(i.mappingRef))problem('补充食材适配核验凭据')
      if(text(i.rightsRef)&&noProof(i.rightsRef))problem('需具体授权凭据，来源编号不能代替')
      if(['state','spec','retention','compositionRef','allergen'].some(k=>text(i[k])&&incomplete(i[k])))problem('存在待确认的食材信息')
      const f=dictionary(seed,i.name)
      if((f&&f.foodId!==i.foodId)||(!f&&/^fm-/i.test(i.foodId)))problem('标准名称与食材编号不一致')
      if(!f&&text(i.foodId)&&!/^local-[a-z0-9-]{1,48}$/.test(i.foodId))problem('自建食材编号应以 local- 开头')
      const id=token(i.foodId),alias=token(i.name)
      if(id&&alias){
        if((aliases.has(alias)&&aliases.get(alias)!==id)||(refs.has(id)&&refs.get(id)!==alias))problem('食材编号和别名冲突')
        if(!f&&library.some(other=>other.recipeId!==r.recipeId&&other.ingredients.some(item=>
          item.foodId&&item.name&&((token(item.name)===alias)!==(token(item.foodId)===id)))))problem('自建食材与库内已有名称或编号冲突')
        aliases.set(alias,id);refs.set(id,alias)
      }
    })
    for(const i of r.ingredients){
      const visited=new Set([i.line])
      let p=i.parentLine
      while(p!=null){
        if(!used.has(p)||visited.has(p)){add('foods','用料 '+i.line+' 的上级配料不存在或形成循环');break}
        visited.add(p);p=used.get(p).parentLine
      }
    }
    return list
  }

  // Single-desk workflow. Declarations are local audit notes, not authenticated signatures.
  function stage(r,today){
    if(r.status!=='已审')return r.status
    const sign=r.events.find(e=>e.action==='营养复核')
    if(!sign||!isDate(sign.recheckBy)||sign.recheckBy<=today||
      (r.licenseUntil!=='permanent'&&(!isDate(r.licenseUntil)||r.licenseUntil<=today)))return '到期复审'
    return r.status
  }
  function transition(record,action,args,seed,today,at=new Date().toISOString(),library=[]){
    const r=clone(record)
    const event={action,at,day:today,actor:String(args.actor||'').trim(),note:String(args.note||'').trim(),ref:String(args.ref||'').trim(),recheckBy:args.recheckBy||''}
    const noGaps=()=>check(!issues(r,seed,today,library).length,'还有待补材料，请查看审校清单')
    check(r.publishable===false&&isDate(today),'仅供本地内审')
    if(action==='提交'){
      check(r.status==='草稿','只能提交草稿')
      noGaps()
      event.actor=r.editor.trim()
      r.events.push(event)
      r.status='待复核'
      return r
    }
    if(action==='新版'||action==='退回'){
      if(action==='新版')check(r.status==='已审','仅已审菜谱可另起新版')
      else check(r.status==='待复核','仅待复核菜谱可退回')
      check(!incomplete(event.actor)&&!incomplete(event.note),'请填写操作人编号和理由')
      r.events.push(event)
      const {history,...snapshot}=r
      const fresh=clone(snapshot)
      fresh.recipeVersion++
      fresh.history=history.concat(snapshot)
      fresh.status='草稿'
      fresh.events=[{...event,action:'修订'}]
      fresh.testCookRef=fresh.calculationRef=fresh.allergenRef=''
      fresh.nutrition=draft('').nutrition
      fresh.imageRights=fresh.textRights=fresh.licenseUntil=fresh.rightsScope=''
      fresh.ingredients.forEach(i=>{i.mappingRef=i.rightsRef='';i.edibleG=null})
      fresh.servings=fresh.measuredYieldG=fresh.prepMinutes=fresh.cookMinutes=null
      return fresh
    }
    check(r.status==='待复核'&&['营养复核','权益复核'].includes(action),'当前不能签核')
    noGaps()
    check(!noProof(event.actor)||/^[a-z]\d$/i.test(event.actor),'请填写复核人编号')
    check(!incomplete(event.actor)&&!noProof(event.ref)&&!incomplete(event.note),'请填写复核人编号、凭据及复核意见')
    const other=r.events.filter(e=>['权益复核','营养复核'].includes(e.action))
    check(!other.some(e=>e.action===action),'这项复核已经记录')
    check(![r.editor,r.cook,r.calculator,...other.map(e=>e.actor)].some(id=>token(id)===token(event.actor)),'需要独立复核人，编号不能与编辑、试做、核算或另一复核人相同')
    if(action==='营养复核'){
      check(isDate(event.recheckBy)&&event.recheckBy>today&&(r.licenseUntil==='permanent'||event.recheckBy<=r.licenseUntil),'复审日期需晚于今天且不晚于许可期限')
    }else{
      event.recheckBy=''
      const previous=other.find(e=>e.action==='营养复核')
      check(!previous||previous.recheckBy>today,'营养复核已过期，请退回重审')
    }
    r.events.push(event)
    if(other.length===1)r.status='已审'
    return r
  }

  function shape(obj,template){
    check(object(obj),'无法读取菜谱对象')
    const out={}
    for(const [k,def] of Object.entries(template)){
      const value=obj[k]
      if(Array.isArray(def)||object(def))continue
      if(typeof def==='string')check(typeof value==='string'&&value.length<=2000,'文本缺失或过长 '+k)
      else if(def===null||typeof def==='number')check((def===null&&value===null)||Number.isFinite(value),'数字格式错误 '+k)
      else check(value===def,'无效标记 '+k)
      out[k]=value
    }
    return out
  }
  function parseRecipe(obj){
    const r=shape(obj,draft(''))
    check(/^[a-z0-9-]{1,96}$/.test(r.recipeId)&&Number.isSafeInteger(r.recipeVersion)&&r.recipeVersion>0,'版本编号无效')
    check(Object.hasOwn(courses,r.course),'分类无效')
    for(const k of ['slots','steps']){
      check(Array.isArray(obj[k])&&obj[k].length<=100&&obj[k].every(v=>typeof v==='string'&&v.length<=2000),'列表格式错误')
      r[k]=obj[k].slice()
    }
    check(Array.isArray(obj.ingredients)&&obj.ingredients.length<=100,'配料清单格式错误')
    r.ingredients=obj.ingredients.map(o=>shape(o,line(1)))
    check(r.ingredients.every(i=>Number.isSafeInteger(i.line)&&i.line>0&&i.line<=1000000)&&new Set(r.ingredients.map(i=>i.line)).size===r.ingredients.length,'配料行号无效')
    r.nutrition=shape(obj.nutrition,draft('').nutrition)
    return r
  }
  function restore(db,seed){
    check(db&&db.format===format&&db.batch===seed.batch&&Array.isArray(db.records)&&db.records.length,'资料版本不匹配')
    const events=e=>{
      check(Array.isArray(e)&&e.length<10,'流程记录损坏')
      return e.map(v=>shape(v,{at:'',day:'',action:'',actor:'',note:'',ref:'',recheckBy:''}))
    }
    function read(v,prior,archived){
      const r={...parseRecipe(v),events:events(v.events)}
      const steps=r.events.slice()
      const mismatch='审校记录不匹配'
      check(steps.every(e=>isDate(e.day)&&Number.isFinite(Date.parse(e.at))),mismatch)
      if(prior){
        const start=steps.shift()
        check(start?.action==='修订'&&start.note===prior.note&&start.actor===prior.actor&&start.at===prior.at,mismatch)
      }else if(steps[0]?.action==='导入副本')steps.shift()
      if(archived){
        const end=steps.pop()
        check(end?.action===(r.status==='待复核'?'退回':'新版')&&r.status!=='草稿'&&text(end.note)&&text(end.actor),mismatch)
      }
      let working={...r,events:[],status:'草稿'}
      for(const e of steps){
        check(['提交','营养复核','权益复核'].includes(e.action),mismatch)
        working=transition(working,e.action,e,seed,e.day,e.at)
        check(working.events.at(-1).actor===e.actor,mismatch)
      }
      check(working.status===r.status,mismatch)
      return r
    }
    const records=db.records.map(v=>{
      check(Array.isArray(v.history)&&v.history.length===v.recipeVersion-1,'历史版本缺失')
      const old=[]
      for(const entry of v.history)old.push(read(entry,old.at(-1)?.events.at(-1),true))
      const r=read(v,old.at(-1)?.events.at(-1),false)
      r.history=old
      check(r.history.every((h,i)=>h.recipeId===r.recipeId&&h.recipeVersion===i+1),'历史编号不匹配')
      return r
    })
    const ids=new Set(records.map(r=>r.recipeId))
    check(ids.size===records.length&&seed.recipes.every(v=>ids.has(v.recipeId)),'菜谱编号重复或缺失')
    return {format,batch:seed.batch,records}
  }
  function exchange(records){
    return JSON.stringify({format,environment:'local-only',publishable:false,records},null,2)
  }
  // Files from another machine cannot attest to identity. Never restore sign-off from them.
  function importDrafts(value,ids){
    const packet=JSON.parse(value.replace(/^\uFEFF/,''))
    check(packet&&packet.format===format&&packet.environment==='local-only'&&packet.publishable===false&&
      Array.isArray(packet.records)&&packet.records.length>0&&packet.records.length<=500,'请选本工作台导出的内审 JSON')
    const seen=new Set()
    return packet.records.map(row=>{
      check(object(row)&&row.publishable===false,'内部草稿标志错误')
      const r=parseRecipe(row)
      const origin=r.recipeId+' v'+r.recipeVersion
      check(!seen.has(origin),'文件内有重复版本')
      seen.add(origin)
      const id=ids()
      return {...r,recipeId:id,recipeVersion:1,status:'草稿',history:[],publishable:false,
        events:[{action:'导入副本',actor:'',at:new Date().toISOString(),day:new Date().toISOString().slice(0,10),note:origin,ref:'',recheckBy:''}]}
    })
  }
  function csv(records,seed,today){
    const quote=v=>{
      let s=String(v??'')
      if(/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/.test(s))s="'"+s
      return '"'+s.replace(/"/g,'""')+'"'
    }
    const rows=[['菜谱编号','版本','菜名','分类','当前状态','原料行数','待补项','编辑编号','复审日期','授权最早到期','待办详情','允许发布']]
    for(const r of records){
      const gap=issues(r,seed,today,records)
      rows.push([r.recipeId,r.recipeVersion,r.title,courses[r.course],stage(r,today),r.ingredients.length,gap.length,
        r.editor,r.events.find(e=>e.action==='营养复核')?.recheckBy,r.licenseUntil,gap.map(g=>g.message).join(' / '),'否'])
    }
    return '\uFEFF'+rows.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n'
  }
  const api={format,courses,nutrients,initial,line,draft,stage,issues,transition,restore,chooseFood,dictionary,exchange,importDrafts,csv}
  if(typeof module!=='undefined')module.exports=api
  else root.Workshop=api
})(typeof window==='undefined'?null:window,typeof module!=='undefined'?require('./validate.js'):window.validateRecipe)
