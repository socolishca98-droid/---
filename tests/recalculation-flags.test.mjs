import test from 'node:test'
import assert from 'node:assert/strict'
import {planResponse} from '../lib/routing/api.ts'
test('recalculation handshake requires both server flags',()=>{
 const before=[process.env.ROUTE_LEG_RECALC,process.env.ROUTE_LOGIST_ACTIONS]
 const data={readiness:{ok:false,blockers:['none'],warnings:[]},plan:null,summary:{}}
 try{
  for(const [leg,action,enabled] of [[undefined,undefined,false],['1',undefined,false],[undefined,'1',false],['1','1',true]]){
   if(leg)process.env.ROUTE_LEG_RECALC=leg;else delete process.env.ROUTE_LEG_RECALC
   if(action)process.env.ROUTE_LOGIST_ACTIONS=action;else delete process.env.ROUTE_LOGIST_ACTIONS
   const response=planResponse(data);assert.equal(response.legRecalcEnabled===true,enabled)
  }
 }finally{for(const [i,key] of ['ROUTE_LEG_RECALC','ROUTE_LOGIST_ACTIONS'].entries())before[i]===undefined?delete process.env[key]:process.env[key]=before[i]}
})
