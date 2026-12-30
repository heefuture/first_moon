'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {execFileSync}=require('node:child_process')
const {seed}=require('./ops-record.cjs')
const {initial}=require('../staging/releases')
const {catalog}=require('../planner/season')
const {triage,summary,csv,sheets,save,references}=require('./review.cjs')
const {render}=require('./review-panel.cjs')
const dict=seed()
const source={snapshot:initial(catalog),records:dict.recipes}
const options={dict,day:'2026-12-30',loadImage:()=>null,locate:()=>''}
const data=triage(source,options)

test('按当前下发范围生成两个独立清单，首轮各类一份，食材不重复计数',()=>{
  const s=summary(data)
  assert.deepEqual([s.recipes,s.foods,s.ingredients,s.matched,s.reviewed],[150,64,468,150,0])
  assert.equal(data.foods.find(f=>f.name==='水').count,112)
  assert.equal(new Set(data.rows.filter(r=>data.priority.includes(r.id)).map(r=>r.course)).size,6)
  assert(data.rows.every(r=>r.nutrition.includes('试做批次待填写')&&r.rights.includes('文字权益凭据待填写')&&!r.imageHash))
  assert(data.rows.find(r=>r.id==='steam-apple').checks.some(x=>x.includes('去皮')))
  assert(data.rows.some(r=>r.allergens.includes('小麦')))
  assert.equal(s.allergenHints,68)
  assert.equal(data.reference,null)
})
test('草稿变化不能冒充发布记录或导出私人凭据',()=>{
  const record=structuredClone(source.records[0])
  record.steps=['变更后的新步骤']
  record.textRights='PRIVATE_DO_NOT_EXPORT'
  record.editor='PRIVATE_DO_NOT_EXPORT'
  record.sourceRef='PRIVATE_DO_NOT_EXPORT'
  const next=triage({...source,records:[record]},options)
  assert.equal(next.rows[0].draft,'')
  assert(!JSON.stringify(next).includes('PRIVATE_DO_NOT_EXPORT'))
  assert(next.rows[0].rights.some(x=>x.includes('版本')))
  assert.equal(summary(next).reviewed,0)
  assert.equal(data.rows[0].draft,1)
})
test('离线报告转义注入，CSV 防止表格执行公式',()=>{
  const injection='"><script>alert(1)</script>'
  const html=render({...data,rows:[{...data.rows[0],title:injection}]})
  assert(!html.includes(injection))
  assert(html.includes('&lt;script&gt;'))
  assert(!html.includes('innerHTML'))
  assert.equal(csv([['+3',' =NOW()','"a"']]),'\ufeff"\'+3","\' =NOW()","""a"""\r\n')
  const tables=sheets(data)
  assert.equal(Object.keys(tables).length,7)
  assert.equal(tables['02-用料实测.csv'].trim().split('\r\n').length,469)
})
test('可选固定数据包缺失时不伪造候选，存在时只列参考数值',()=>{
  const refs=references()
  if(!refs.source)return assert.deepEqual(refs,{foods:{}})
  assert.equal(refs.total,424)
  const rows=Object.values(refs.foods)
  assert.equal(rows.length,64)
  assert.equal(rows.filter(f=>f.id).length,35)
  assert(rows.every(f=>!f.approvedForNutrition))
  assert(rows.every(f=>Object.values(f.per100g).every(x=>x===null||x>0)))
  assert.equal(refs.foods.熟鸡胸肉.id,null)
  assert.equal(refs.foods.鸡胸肉.id,2646170)
  assert.equal(refs.foods.苹果.per100g[2047],64.7)
  assert.equal(refs.foods.苹果.per100g[2048],undefined)
})
test('核算用合成值验证分摊、单位与份数，缺项、复扣损耗、跨批次及跨版本要阻断',t=>{
  const temp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'moon-review-'))
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
  const dir=save(data,temp)
  assert.notEqual(dir,save(data,temp))
  const result=execFileSync(process.platform==='win32'?'python':'python3',['-I','-B','-X','utf8','-c',String.raw`
import csv,json,sys,runpy
from pathlib import Path
m=runpy.run_path(sys.argv[1])
folder=Path(sys.argv[2])
m['run'](folder)
def read(name):
    with next(folder.glob(name)).open(encoding='utf-8-sig',newline='') as f:
        return list(csv.DictReader(f))
def write(name, rows):
    with next(folder.glob(name)).open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=rows[0].keys())
        w.writeheader()
        w.writerows(rows)
assert all(not r['每份能量 kcal'] for r in read('08*'))
p,a,b=[read(i+'*') for i in ('04','02','07')]
for row in (p[0],a[0],b[0]):
    for k in row:
        if not row[k]: row[k]='实测编号'
p[0].update({'成品净重g':'80','份数':'2'})
a[0]['实测可食克重']='100'
b[0].update({'计量口径':'生重生表','均分确认':'是','分摊比例':'0.5'})
for k in m['FIELDS']:
    b[0]['每100克'+k]='40'
    b[0]['保留系数'+k]='0.8'
for prefix,rows in [('04',p),('02',a),('07',b)]:
    write(prefix+'*',rows)
m['run'](folder)
values=[read(f.name)[0] for f in folder.glob('08*')]
assert len(values)==2
assert any(float(r['每份能量 kcal'] or 0)==8 and float(r['每100克成品钠 mg'] or 0)==20 for r in values)
for k,v in [('试做批次','异批'),('计量口径','熟重熟表'),('分摊比例','1.2'),('每100克钠 mg',''),('均分确认','否')]:
    try: m['calculate'](p[0],[(a[0],{**b[0],k:v})])
    except ValueError: pass
    else: raise AssertionError(k)
p[0]['下发修订']='200'
write('04*',p)
try:m['run'](folder)
except ValueError:pass
else:raise AssertionError('revision')
`,path.join(__dirname,'review-calc.py'),dir],{encoding:'utf8'})
  assert.match(result,/已计算 1 待补或需人工处理 149/)
})
