import test from 'node:test'
import assert from 'node:assert/strict'
import {allocateCommercialSeedBudget} from '../lib/routing/commercial-seed-budget.ts'
test('budget allocation preserves the sum and reserves nothing when off',()=>{
 for(const total of [0,1,3,4,99,250000,400000]){
  const off=allocateCommercialSeedBudget(total,false);assert.deepEqual(off,{ordinary:total,seeds:0,total})
  const on=allocateCommercialSeedBudget(total,true);assert.equal(on.ordinary+on.seeds,total);assert.equal(on.seeds,Math.floor(total/4));assert.equal(on.total,total)
 }
 for(const x of [-1,NaN,Infinity,1.5])assert.throws(()=>allocateCommercialSeedBudget(x,true),RangeError)
})
