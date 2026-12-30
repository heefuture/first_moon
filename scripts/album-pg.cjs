'use strict'

// Local-only private album. No client may supply an owner, a storage path,
// an approval decision, an expiry, or the date under which a photo is filed.
const fs=require('node:fs')
const path=require('node:path')
const {randomBytes,createHash}=require('node:crypto')
const {normalize}=require('./album-images.cjs')
const migration=fs.readFileSync(path.resolve(__dirname,'../database/004-album.sql'),'utf8')
const install=async db=>{await db.query(migration)}
const id=()=>randomBytes(16).toString('hex')
const validId=s=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s)
const validOwner=s=>typeof s==='string'&&!!s.trim()&&s.length<=256
const digest=(purpose,owner)=>createHash('sha256').update('moon-album-v1:'+purpose+':'+owner).digest('hex')
const keyFor=owner=>digest('principal',owner)
const dayAt=ms=>new Date(ms+28800000).toISOString().slice(0,10)
const pageSize=12,quota=120,lifetime=600000,notice=1
const error=error=>({error})

function encode(record){
  return Buffer.from(record.created_at+'.'+record.id).toString('base64url')
}
function decode(s){
  if(typeof s!=='string'||s.length>70)return null
  const text=Buffer.from(s,'base64url').toString()
  if(Buffer.from(text).toString('base64url')!==s||!/^\d{1,16}\.[a-f0-9]{32}$/.test(text))return null
  const [ms,id]=text.split('.')
  return Number.isSafeInteger(Number(ms))?[ms,id]:null
}
function valid(event,bytes){
  if(!event||typeof event!=='object'||Object.getPrototypeOf(event)!==Object.prototype)return false
  if(event.op!=='confirm'&&bytes!=null)return false
  const keys=Object.keys(event)
  if(event.op==='status')return keys.length===1
  if(typeof event.account!=='string'||!/^[a-f0-9]{64}$/.test(event.account))return false
  switch(event.op){
    case 'consent':case 'prepare':case 'revoke':return keys.length===2
    case 'confirm':case 'remove':return keys.length===3&&validId(event.id)
    case 'list':{
      const {date,cursor}=event
      if(keys.some(k=>!['op','account','date','cursor'].includes(k)))return false
      if(cursor!==undefined&&cursor!==''&&!decode(cursor))return false
      return date===undefined||typeof date==='string'&&/^\d{4}-\d\d-\d\d$/.test(date)&&
        +date.slice(0,4)>0&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date
    }
    default:return false
  }
}

function createAlbum(pool,{clock=Date.now,decide=()=> 'approved',beforeCleanup=()=>{}}={}){
  // Serialize operations for one account, including first consent when no
  // account row exists. Another person's account uses an independent lock.
  async function transaction(key,action){
    const db=await pool.connect()
    let discard=false
    try{
      await db.query('BEGIN')
      await db.query("SET LOCAL lock_timeout='5s'")
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,40))',[key])
      const {rows}=await db.query('SELECT revoked_at IS NULL AND notice_version=$2 AS active FROM moon_album.accounts WHERE principal=$1',[key,notice])
      const result=await action(db,!!rows[0]?.active)
      await db.query('COMMIT')
      return result
    }catch(e){
      try{await db.query('ROLLBACK')}catch{discard=true}
      throw e
    }finally{db.release(discard)}
  }

  // Decisions can only arrive through this server-side task interface.
  // Late callbacks cannot revive a rejected, deleted or revoked photo.
  async function complete(task,result){
    if(!validId(task)||!['approved','rejected'].includes(result))return false
    const r=await pool.query(
      "UPDATE moon_album.media AS m SET status=$2, task=NULL, review_at=NULL, "+
      "photo=CASE WHEN $2='approved' THEN photo END, thumb=CASE WHEN $2='approved' THEN thumb END "+
      "WHERE task=$1 AND status='pending' AND EXISTS (SELECT FROM moon_album.accounts AS a "+
      'WHERE a.principal=m.principal AND a.revoked_at IS NULL AND a.notice_version=$3)',[task,result,notice])
    return r.rowCount===1
  }
  async function advance(key){
    const pending=await pool.query("SELECT task FROM moon_album.media WHERE status='pending' AND review_at<=$1 "+
      'AND ($2::text IS NULL OR principal=$2) ORDER BY review_at,id LIMIT 120',[clock(),key])
    let count=0
    for(const {task} of pending.rows){
      // Null simulates unavailable review. Until it succeeds no data can be
      // previewed. Tasks are retried by a later list, status or sweep.
      const result=await decide(task)
      if(result&&await complete(task,result))count++
    }
    return count
  }
  async function status(key,account){
    await advance(key)
    return transaction(key,async(db,consent)=>{
      const {rows}=await db.query(
        "SELECT count(*) FILTER (WHERE status='approved')::int AS count, "+
        "array_agg(DISTINCT day::text ORDER BY day::text DESC) FILTER (WHERE status='approved') AS dates, "+
        "count(*) FILTER (WHERE status='deleting')::int AS cleanup FROM moon_album.media WHERE principal=$1",[key])
      // A single failed removal stays on its row. Only a whole-album
      // withdrawal may put the UI into the "retry revoke" flow.
      return {account,consent,count:consent?rows[0].count:0,dates:consent&&rows[0].dates||[],cleanup:consent?0:rows[0].cleanup}
    })
  }
  async function list(key,event){
    await advance(key)
    const cursor=event.cursor?decode(event.cursor):[null,null]
    return transaction(key,async(db,active)=>{
      if(!active)return error('CONSENT_REQUIRED')
      const {rows}=await db.query(
        'SELECT id,status,day::text,created_at FROM moon_album.media WHERE principal=$1 AND created_at IS NOT NULL '+
        'AND ($2::date IS NULL OR day=$2) AND ($3::bigint IS NULL OR (created_at,id)<($3,$4::text)) '+
        'ORDER BY created_at DESC,id DESC LIMIT $5',[key,event.date,...cursor,pageSize+1])
      const items=rows.slice(0,pageSize).map(r=>({id:r.id,status:r.status,date:r.day,createdAt:Number(r.created_at)}))
      return {items,next:rows.length>pageSize?encode(rows[pageSize-1]):''}
    })
  }
  function consent(key){
    return transaction(key,async(db,active)=>{
      if(active)return {ok:true}
      const removing=await db.query('SELECT FROM moon_album.media WHERE principal=$1 LIMIT 1',[key])
      if(removing.rowCount)return error('CLEANUP')
      await db.query('INSERT INTO moon_album.accounts(principal,consent_at,notice_version) VALUES ($1,$2,$3) '+
        'ON CONFLICT (principal) DO UPDATE SET consent_at=EXCLUDED.consent_at, revoked_at=NULL, notice_version=EXCLUDED.notice_version',
        [key,clock(),notice])
      return {ok:true}
    })
  }
  function prepare(key){
    return transaction(key,async(db,active)=>{
      if(!active)return error('CONSENT_REQUIRED')
      const now=clock()
      await db.query("DELETE FROM moon_album.media WHERE principal=$1 AND status='prepared' AND expires_at<=$2",[key,now])
      const total=await db.query('SELECT count(*)::int AS n FROM moon_album.media WHERE principal=$1',[key])
      if(total.rows[0].n>=quota)return error('QUOTA')
      const token=id()
      await db.query("INSERT INTO moon_album.media(principal,id,status,expires_at) VALUES ($1,$2,'prepared',$3)",[key,token,now+lifetime])
      return {id:token}
    })
  }
  async function confirm(key,token,bytes){
    function check(db,active,normalized){
      if(!active)return error('CONSENT_REQUIRED')
      return lookup(db,normalized)
    }
    async function lookup(db,normalized){
      const found=await db.query('SELECT expires_at,status FROM moon_album.media WHERE principal=$1 AND id=$2 FOR UPDATE',[key,token])
      const row=found.rows[0]
      if(!row||row.status==='deleting')return error('NOT_FOUND')
      if(row.status!=='prepared')return {id:token,status:row.status}
      const now=clock()
      if(+row.expires_at<=now){
        await db.query("DELETE FROM moon_album.media WHERE principal=$1 AND id=$2 AND status='prepared'",[key,token])
        return error('EXPIRED')
      }
      if(!normalized)return null
      await db.query("UPDATE moon_album.media SET status='pending',created_at=$3,day=$4,task=$5,review_at=$6,photo=$7,thumb=$8 "+
        "WHERE principal=$1 AND id=$2 AND status='prepared'",[key,token,now,dayAt(now),id(),now+1000,normalized.photo,normalized.thumb])
      return {id:token,status:'pending'}
    }
    const prior=await transaction(key,check)
    if(prior)return prior
    // Never keep an account/database lock while decoding untrusted input.
    // Ownership, expiry, consent and idempotency are all checked again.
    const normalized=await normalize(bytes)
    if(!normalized)return error('INVALID_IMAGE')
    return transaction(key,(db,active)=>check(db,active,normalized))
  }

  async function clean(key,ids){
    if(!ids.length)return true
    try{
      await beforeCleanup()
      await pool.query("DELETE FROM moon_album.media WHERE principal=$1 AND status='deleting' AND id=ANY($2::text[])",[key,ids])
      return true
    }catch{return false}
  }
  async function remove(key,token){
    const ids=await transaction(key,async(db,active)=>{
      if(!token)await db.query('UPDATE moon_album.accounts SET revoked_at=coalesce(revoked_at,$2) WHERE principal=$1',[key,clock()])
      if(token&&!active)return []
      const {rows}=await db.query("UPDATE moon_album.media SET status='deleting',task=NULL,review_at=NULL "+
        'WHERE principal=$1 AND ($2::text IS NULL OR id=$2) RETURNING id',[key,token])
      return rows.map(row=>row.id)
    })
    if(token&&!ids.length)return error('NOT_FOUND')
    // This second transaction can fail independently. Reads are already
    // disabled, the record remains retryable and sweep can finish the work.
    return await clean(key,ids)?{ok:true}:error('CLEANUP')
  }
  async function call(owner,event,bytes){
    if(!validOwner(owner))return error('UNAUTHORIZED')
    try{
      if(!valid(event,bytes))return error('INVALID_REQUEST')
      const account=digest('device',owner),key=keyFor(owner)
      if(event.op!=='status'&&event.account!==account)return error('ACCOUNT_CHANGED')
      switch(event.op){
        case 'status':return await status(key,account)
        case 'consent':return await consent(key)
        case 'prepare':return await prepare(key)
        case 'confirm':return await confirm(key,event.id,bytes)
        case 'list':return await list(key,event)
        case 'remove':return await remove(key,event.id)
        case 'revoke':return await remove(key,null)
      }
    }catch{return error('UNAVAILABLE')}
  }
  async function image(owner,token,thumb=false){
    if(!validOwner(owner)||!validId(token)||typeof thumb!=='boolean')return null
    const column=thumb?'thumb':'photo'
    const {rows}=await pool.query('SELECT m.'+column+' AS data FROM moon_album.media AS m '+
      'JOIN moon_album.accounts AS a USING(principal) WHERE principal=$1 AND id=$2 AND '+
      "m.status='approved' AND a.revoked_at IS NULL AND a.notice_version=$3",[keyFor(owner),token,notice])
    return rows[0]?.data||null
  }
  async function sweep(){
    const expired=await pool.query("DELETE FROM moon_album.media WHERE status='prepared' AND expires_at<=$1",[clock()])
    const deleting=await pool.query("SELECT principal,array_agg(id) AS ids FROM moon_album.media WHERE status='deleting' GROUP BY principal")
    let cleaned=0
    for(const {principal,ids} of deleting.rows)if(await clean(principal,ids))cleaned+=ids.length
    return {expired:expired.rowCount,cleaned,reviewed:await advance(null)}
  }
  return {call,image,sweep,complete}
}
module.exports={install,createAlbum}
