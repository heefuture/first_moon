'use strict'
const {createDesk}=require('./ops-service.cjs')

async function migrate(){
  const pool=require('./pg-store.cjs').developmentPool()
  try{
    await require('./household-pg.cjs').install(pool)
    const album=require('./album-pg.cjs')
    await album.install(pool)
    await album.createAlbum(pool).sweep()
  }finally{await pool.end()}
  console.log('私密相册 · 已核对模拟表并清理过期任务')
  console.log('家庭档案 · 已核对独立表和访问函数')
  for(const lab of [false,true]){
    const desk=await createDesk({lab})
    try{
      const {created,origin,count,generation}=desk.migration
      const label=created?(origin==='sqlite'?'已从原工作库迁移':'已初始化试做库'):'已校验现有 PostgreSQL 工作库'
      console.log((lab?'演练区':'工作区')+' · '+label+' · '+count+' 份 · R'+generation)
    }finally{await desk.close()}
  }
}
if(require.main===module)migrate().catch(e=>{
  console.error(e.constructor===Error&&!e.code&&/^[\u4e00-\u9fff]/.test(e.message)
    ?e.message:'无法完成迁移，请检查 PostgreSQL 服务、账号权限及旧档案。错误代码 '+(e.code||'MIGRATION_FAILED'))
  process.exitCode=1
})
module.exports={migrate}
