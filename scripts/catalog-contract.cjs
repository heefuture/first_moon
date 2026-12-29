'use strict'
// JSON exchange shape only. core.js checks workflow, sign-off, expiry and cross-record conditions.
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const C=require('../workshop/core')
const {buildSeed}=require('./catalog.cjs')
const obj=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties})
const array=(items,limit)=>({type:'array',items,...(limit?{maxItems:limit}:{})})
const ref=name=>({$ref:'#/$defs/'+name})
const text={type:'string',maxLength:2000}
const positive={type:'integer',minimum:1}
const simple=template=>Object.fromEntries(Object.entries(template).map(([key,value])=>[key,value===null?{type:['number','null']}:text]))
const draft=C.draft('')
const row=simple(draft)
Object.assign(row,{
  recipeId:{type:'string',pattern:'^[a-z0-9-]{1,96}$'},recipeVersion:positive,
  course:{enum:Object.keys(C.courses)},slots:array({enum:['breakfast','lunch','dinner','snack']},4),
  ingredients:array(ref('ingredient'),100),steps:array(text,100),
  status:{enum:['草稿','待复核','已审']},publishable:{const:false},
  nutrition:obj(Object.fromEntries(Object.entries(C.nutrients).map(([k,unit])=>[k,{title:'每份 '+unit,type:['number','null']}]))),
  events:array(ref('event'),9)
})
delete row.history
const schema={
  $schema:'https://json-schema.org/draft/2020-12/schema',
  title:'初月 P1 单菜或批量内部审校文件',
  description:'仅定义结构。空白材料允许暂存，送审和过期检查由工作台另行执行。外部导入一律转为新草稿。',
  ...obj({format:{const:C.format},environment:{const:'local-only'},publishable:{const:false},records:{...array(ref('recipe')),minItems:1}}),
  $defs:{
    recipe:obj({...row,history:array(ref('archive'))}),
    archive:obj(row),
    ingredient:obj({...simple(C.line(1)),line:positive,foodVersion:{type:'number'},parentLine:{type:['integer','null']}}),
    event:obj({actor:text,at:{type:'string',format:'date-time'},day:{type:'string',format:'date'},note:text,ref:text,recheckBy:text,
      action:{enum:['导入副本','提交','营养复核','权益复核','退回','修订','新版']}})
  }
}
function files(){
  const seed=buildSeed()
  const egg=C.initial(seed).records.find(r=>r.recipeId==='set-meat-tomato-egg')
  return {
    'P1菜谱结构.schema.json':JSON.stringify(schema,null,2)+'\n',
    'P1番茄炒蛋.json':C.exchange([egg])+'\n',
    'P1食材字典.json':JSON.stringify(seed.foodTable,null,2)+'\n'
  }
}
if(require.main===module){
  for(const [name,body] of Object.entries(files())){
    const dest=path.resolve(__dirname,'../docs/examples',name)
    if(process.argv.includes('--check'))assert.equal(fs.readFileSync(dest,'utf8'),body)
    else fs.writeFileSync(dest,body)
  }
}
module.exports={files,schema}
