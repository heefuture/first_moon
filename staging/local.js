'use strict'

// Local test bridge. This entry point and its fixtures are excluded from cloud-mode clients.
const {dispatch}=require('./dispatch')
const fixture=require('./fixture')
const revisions=require('./revisions')
function createSimulation(){
  let state=fixture, fail=false
  return {
    change(action){
      if(action==='disconnect'){fail=true;return}
      if(action==='reconnect'){fail=false;return}
      state=revisions.next(state,action)
    },
    async call(event){
      if(fail)throw Error('OFFLINE')
      const result=dispatch(event,state)
      return result.error?result:{...result,source:'fixture'}
    }
  }
}
module.exports={createSimulation}
