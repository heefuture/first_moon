'use strict'
const {pilot}=require('./catalog')
const {extra}=require('./extra')
const {mains}=require('./quick-mains')
const {sides}=require('./quick-sides')
const {light}=require('./quick-light')
const additions=[...mains,...sides,...light]
const catalog=[...pilot,...extra,...additions]
if(catalog.length!==150||new Set(catalog.map(m=>m.title)).size!==150)throw Error('需核对 150 份试做稿及标题')
module.exports={catalog,additions}
