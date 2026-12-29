// Shared subset for project-owned WXML templates only. Escape all dynamic values at render time.
const literal=JSON.stringify
const expression=s=>s.slice(2,-2).replace(/'[^']*'|[a-zA-Z_$][\w$]*(?:\.[\w$]+)*/g,t=>{
  if(t.startsWith("'")||/^(index|item|recipe)(\.|$)/.test(t))return t
  return 'd.'+t
})
function value(s){
  const chunks=s.split(/({{.*?}})/g).map((v,i)=>i%2?'('+expression(v)+')':literal(v))
  return chunks.join('+')
}
function compile(xml){
  const root={children:[]},stack=[root]
  for(const [token] of xml.matchAll(/<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g)){
    const parent=stack.at(-1)
    if(token.startsWith('</')){
      if(stack.pop().tag!==token.slice(2,-1))throw Error(token)
    }else if(token.startsWith('<')){
      const tag=token.match(/^<(\w+)/)[1]
      const attrs=Object.fromEntries(Array.from(token.matchAll(/([\w:-]+)="([^"]*)"/g),m=>[m[1],m[2]]))
      const child={tag,attrs,children:[]}
      parent.children.push(child)
      if(!token.endsWith('/>'))stack.push(child)
    }else if(token.trim())parent.children.push(token.trim())
  }
  if(stack.length!==1)throw Error('WXML tag mismatch')
  function node(n){
    if(typeof n==='string')return 'escapeText('+value(n)+')'
    const {attrs:a,tag}=n
    let inner=n.children.map(node).join('+\n')||"''"
    if(!tag)return inner
    const props=Object.entries(a).filter(([k])=>!k.startsWith('wx:')).map(([k,v])=>literal(k)+':'+value(v))
    let result='element('+literal(tag)+',{'+props.join(',')+'},'+inner+')'
    if(a['wx:if'])result='('+expression(a['wx:if'])+'?'+result+':"")'
    if(a['wx:for'])result='('+expression(a['wx:for'])+'||[]).map(('+(a['wx:for-item']||'item')+',index)=>'+result+').join("")'
    return result
  }
  return 'function render(d){return '+node(root)+'}'
}
module.exports={compile}
