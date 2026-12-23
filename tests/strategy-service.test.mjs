// The response projection must be per vehicle; no calculations are modified.
import test from 'node:test';import assert from 'node:assert/strict'
import {serializeVehiclePlan} from '../lib/routing/api.ts'
test('strategy response is additive and omitted if not supplied',()=>{
 const vehicle={vehicleId:'v',organisationId:'o',recommended:null,variants:[],rejected:[],unpriced:[],stats:{}}
 const old=serializeVehiclePlan(vehicle);assert.equal(Object.hasOwn(old,'economicStrategy'),false)
 const strategy={name:'server',fuel:{rubPerL:70,source:'region'}}
 assert.deepEqual(serializeVehiclePlan(vehicle,strategy).economicStrategy,strategy)
})
