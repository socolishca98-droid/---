// Seed ONLY the fresh, guarded CI scratch_oldschema. Never print credentials.
import {PrismaClient} from '@prisma/client'
import {hashPassword} from '../lib/auth/password.ts'
import {validateOldSchemaTarget} from './real-env-oldschema.mjs'
const url=process.env.DATABASE_URL??''
if(!validateOldSchemaTarget(url,process.env)||process.env.DIRECT_URL!==url||!process.env.V16_TEST_PASSWORD)throw Error('scratch seed rejected')
const db=new PrismaClient()
try {
 const secret=await hashPassword(process.env.V16_TEST_PASSWORD)
 await db.organization.create({data:{id:'v16-org',name:'Одноразовая организация v16'}})
 await db.user.create({data:{id:'v16-user',organizationId:'v16-org',name:'Тестовый логист',email:'v16@example.invalid',passwordHash:secret.hash,passwordSalt:secret.salt,role:'logist',status:'active'}})
 await db.vehicle.create({data:{id:'v16-vehicle',organizationId:'v16-org',plate:'V16TEST',type:'тент',capacity:10000,volume:40,status:'available',fuelConsumptionPer100:22}})
 await db.driver.create({data:{id:'v16-driver',organizationId:'v16-org',name:'Тестовый водитель',phone:'79990000016',vehicleId:'v16-vehicle',status:'available'}})
 await db.client.create({data:{id:'v16-client',organizationId:'v16-org',name:'Тестовый клиент',nameKey:'v16-client',phone:'79990000017'}})
 await db.order.create({data:{id:'v16-order',organizationId:'v16-org',source:'manual',routeFrom:'Ярославль',routeTo:'Нижний Новгород',distance:360,weight:4000,volume:15,cargoType:'груз',price:75000,agreedPrice:75000,priceStatus:'CONFIRMED',negotiationStatus:'agreed',clientId:'v16-client',clientName:'Тестовый клиент',clientContact:'',status:'agreed'}})
 await db.atiCache.create({data:{id:'v16-cache',organizationId:'v16-org',atiLoadId:'v16-cache',routeFrom:'Ярославль',routeTo:'Нижний Новгород',distance:360,weight:4000,volume:15,truckType:'тент',price:75000,priceStatus:'CONFIRMED',expiresAt:new Date(Date.now()+8*86400000)}})
 await db.fleetSettings.create({data:{organizationId:'v16-org',baseAddress:'Ярославль',baseRegion:'Ярославская область',baseLat:57.626,baseLng:39.884,operatingCostPerKm:20}})
 for(const [cityId,name,region,lat,lon] of [[76,'Ярославль','Ярославская область',57.626,39.884],[52,'Нижний Новгород','Нижегородская область',56.3269,44.0059]])await db.atiCity.create({data:{cityId,name,region,lat,lon,nameKey:name.toLowerCase()}})
 console.log('Одноразовые записи созданы')
} finally {await db.$disconnect()}
