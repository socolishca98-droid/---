// Direct PostgreSQL probe for disposable Actions databases only. No external ATI.
import assert from 'node:assert/strict'
import {validateOldSchemaTarget} from './real-env-oldschema.mjs'
const url=process.env.DATABASE_URL??'', mode=process.env.V18_PROBE_MODE
if(!validateOldSchemaTarget(url,{NODE_ENV:process.env.NODE_ENV,VERCEL_ENV:process.env.VERCEL_ENV}) || process.env.DIRECT_URL!==url || process.env.NODE_ENV!=='test' || !['old','new'].includes(mode))throw Error('disposable probe rejected')
if(new URL(url).pathname!==(mode==='old'?'/scratch_old_branch':'/scratch_new_tables'))throw Error('disposable probe rejected')
process.env.ATI_BOARDS_OBSERVATIONS='1'
process.env.ROUTE_ORG_CACHE_DISCOVERY='1'
process.env.ROUTE_ORG_CACHE_DISCOVERY_TEST_ONLY='1'
process.env.ROUTE_PRELIMINARY_MODE='1'
const {PrismaClient}=await import('@prisma/client')
const queries=[]
const queryClient=new PrismaClient({log:[{emit:'event',level:'query'}]})
queryClient.$on('query',event=>queries.push(event.query))
globalThis.prisma=queryClient
const {prisma}=await import('../lib/prisma.ts')
const {saveBoardsWithUnavailableFallback}=await import('../lib/ati-client.ts')
const {saveBoardObservations}=await import('../lib/ati/boards-observation.ts')
const {requireDiscoveryScope,discoverCandidates}=await import('../lib/routing/candidate-discovery.ts')
const org=mode==='old'?'v16probe-org':'v16-org', connection=`v18-${mode}-connection`, now=new Date()
const load={id:`v18-${mode}-observation`,loading:{location:{city:'Ярославль'},point:{lat:57.626,lng:39.884}},unloading:{location:{city:'Нижний Новгород'},point:{lat:56.3269,lng:44.0059}},rate:{price:75000},load:{weight:4,volume:15},route:{distance:360}}
const warnings=[],oldWarn=console.warn
try {
 await prisma.atiConnection.create({data:{id:connection,organizationId:org,tokenEncrypted:'synthetic-unused',status:'active',firmId:'fixture-firm',contactId:'fixture-contact'}})
 if(mode==='new')await prisma.atiBoardsAccessScope.create({data:{id:'v18-scope',organizationId:org,connectionGeneration:connection,firmId:'fixture-firm',contactId:'fixture-contact',status:'APPROVED',validUntil:new Date(now.getTime()+86400000)}})
 console.warn=(...parts)=>warnings.push(parts.join(' '))
 const first=await saveBoardsWithUnavailableFallback({organizationId:org,connectionGeneration:connection,startedAt:now,loads:[load]})
 console.warn=oldWarn
 const cache=await prisma.atiCache.findUnique({where:{organizationId_atiLoadId:{organizationId:org,atiLoadId:load.id}},select:{id:true,contactPhone:true,status:true}})
 assert.ok(cache);assert.equal(cache.contactPhone,null);assert.equal(cache.status,'new')
 if(mode==='old') {
  const noTable=await prisma.$queryRaw`SELECT to_regclass('"ExternalLoadObservation"')::text AS name`
  const generic=warnings.length===1&&warnings[0].includes('сбор продолжен без наблюдений')&&!warnings[0].includes('synthetic-unused')
  console.log(JSON.stringify({mode,cacheSaved:!!cache,returned:first.rows.length,observationTableAbsent:noTable[0]?.name===null,genericWarning:generic}))
 } else {
  const before=await prisma.externalLoadObservation.count({where:{organizationId:org,externalId:load.id}})
  await saveBoardsWithUnavailableFallback({organizationId:org,connectionGeneration:connection,startedAt:now,loads:[load]})
  const after=await prisma.externalLoadObservation.count({where:{organizationId:org,externalId:load.id}})
  await Promise.all(Array.from({length:10},()=>saveBoardsWithUnavailableFallback({organizationId:org,connectionGeneration:connection,startedAt:now,loads:[load]})))
  const afterConcurrent=await prisma.externalLoadObservation.count({where:{organizationId:org,externalId:load.id}})
  assert.equal(afterConcurrent,1,'same observation must stay unique under concurrency')
  const distinct=Array.from({length:10},(_,i)=>({...load,id:`v19-distinct-${i}`}))
  await Promise.all(distinct.map(item=>saveBoardsWithUnavailableFallback({organizationId:org,connectionGeneration:connection,startedAt:now,loads:[item]})))
  const distinctCount=await prisma.externalLoadObservation.count({where:{organizationId:org,externalId:{in:distinct.map(item=>item.id)}}})
  assert.equal(distinctCount,10,'distinct observations must all be saved')
  process.env.ATI_BOARDS_OBSERVATIONS='0'
  const queryStart=queries.length
  await assert.rejects(()=>saveBoardObservations({organizationId:org,connectionGeneration:connection,startedAt:now,loads:[load]}),/boards_observations_disabled/)
  const offQueries=queries.slice(queryStart).filter(q=>/ExternalLoadObservation|AtiBoardsAccessScope/i.test(q)).length
  assert.equal(offQueries,0,'disabled direct observation must issue no protected-table queries')
  process.env.ATI_BOARDS_OBSERVATIONS='1'
  const scope=await requireDiscoveryScope(org,new Date())
  const result=await discoverCandidates(scope,[load.id],[],new Date(),150,new Date(now.getTime()+86400000))
  console.log(JSON.stringify({mode,cacheSaved:!!cache,returned:first.rows.length,observationsBeforeRepeat:before,observationsAfterRepeat:after,idempotent:before===after,concurrentSame:afterConcurrent,concurrentDistinct:distinctCount,offDirectQueries:offQueries,discoveryVisible:result.observations.some(x=>x.externalId===load.id),warnings:warnings.length}))
 }
} catch(error) {console.warn=oldWarn;console.error('observation probe failed',error?.name??'Error',error?.code??'');process.exitCode=1}
finally {console.warn=oldWarn;await prisma.$disconnect()}
