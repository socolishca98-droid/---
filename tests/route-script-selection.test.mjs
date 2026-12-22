import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {selectedAtiIds,planLoadedAti} from '../scripts/route-script-selection.ts'
test('compare-builders sends its own loaded ATI identifiers explicitly',async()=>{
 const rows=[{atiLoadId:'external-a'},{atiLoadId:'external-b'},{atiLoadId:'external-a'}]
 assert.deepEqual(selectedAtiIds(rows),['external-a','external-b'])
 const src=readFileSync('scripts/compare-builders.ts','utf8')
 assert.match(src,/planLoadedAti\(atiRows, orgId, planForOrganisation\)/);let sent;const result=await planLoadedAti(rows,'tenant',async input=>{sent=input;return {answer:'unchanged'}});assert.deepEqual(sent,{organisationId:'tenant',source:'ati',poolLimit:120,selectedIds:['external-a','external-b']});assert.deepEqual(result,{answer:'unchanged'})
 assert.deepEqual(selectedAtiIds([]),[])
})
