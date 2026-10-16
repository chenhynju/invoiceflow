const assert=require('node:assert/strict');
const {PrismaService}=require('../apps/api/dist/prisma/prisma.service');
const {ValidationService}=require('../apps/api/dist/validation/validation.service');
const {ReviewService}=require('../apps/api/dist/review/review.service');
const {ExtractionService}=require('../apps/api/dist/extraction/extraction.service');
const {ClassifierService}=require('../apps/api/dist/classifier/classifier.service');
const {ForensicsService}=require('../apps/api/dist/forensics/forensics.service');
const fs=require('node:fs');
const prisma=new PrismaService();
const forensic={analyze:()=>({overallRisk:0,signals:[]})};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function seed(){
 const doc=await prisma.document.create({data:{filename:'race.xml',fileHash:require('node:crypto').randomUUID(),mimeType:'application/xml',sourceType:'xml',status:'needs_review',fileSize:1,storageKey:'unused',overallConfidence:1,fields:{create:[{fieldName:'vendor_name',fieldValue:'Original',confidence:1}]}}});
 const task=await prisma.reviewTask.create({data:{documentId:doc.id,status:'pending',priority:'high'}});return {doc,task};
}
(async()=>{
 await prisma.onModuleInit();
 const review=new ReviewService(prisma);
 for(const action of ['approve','correct']){
  const {doc,task}=await seed();const entered=deferred(),release=deferred();
  const validation=new ValidationService(prisma,forensic,{get:async()=>{entered.resolve();await release.promise;return Buffer.from('xml');}});
  const pending=validation.runChecks(doc.id);await entered.promise;
  if(action==='approve')await review.resolve(task.id,'approved');
  else await review.saveCorrections(task.id,[{fieldName:'vendor_name',correctedValue:'Manual'}]);
  release.resolve();await assert.rejects(()=>pending,e=>e.getStatus()===409);
  const actual=await prisma.document.findUnique({where:{id:doc.id},include:{fields:true,validationResults:true}});
  assert.equal(actual.status,action==='approve'?'approved':'needs_review');
  assert.equal(actual.fields[0].fieldValue,action==='approve'?'Original':'Manual');assert.equal(actual.validationResults.length,0);
 }
 const {doc,task}=await seed();const validation=new ValidationService(prisma,forensic,{get:async()=>Buffer.from('xml')});
 await validation.runChecks(doc.id);const count=await prisma.validationResult.count({where:{documentId:doc.id}});
 await validation.runChecks(doc.id);assert.equal(await prisma.validationResult.count({where:{documentId:doc.id}}),count);assert.equal(await prisma.reviewTask.count({where:{documentId:doc.id,status:'pending'}}),1);
 await review.resolve(task.id,'approved');await assert.rejects(()=>review.saveCorrections(task.id,[{fieldName:'vendor_name',correctedValue:'Late'}]),e=>e.getStatus()===409);
 // Fail after replacement fields are written, before line items commit.
 const rollback=await seed();await prisma.document.update({where:{id:rollback.doc.id},data:{status:'error'}});
 const wrapped=new Proxy(prisma,{get(target,key){if(key==='$transaction')return fn=>target.$transaction(tx=>fn(new Proxy(tx,{get(t,k){if(k==='lineItem')return {...t.lineItem,create:async()=>{throw new Error('injected line write failure');}};return t[k];}})));const v=target[key];return typeof v==='function'?v.bind(target):v;}});
 const extraction=new ExtractionService(wrapped,{get:async()=>fs.readFileSync('apps/eval/golden-set/invoice-ubl-01.xml')},{runChecks:async()=>{}},new ClassifierService(),new ForensicsService(),{get:(k,d)=>d});
 await extraction.process(rollback.doc.id);
 const preserved=await prisma.extractedField.findMany({where:{documentId:rollback.doc.id}});assert.equal(preserved.length,1);assert.equal(preserved[0].fieldValue,'Original');
 console.log('PASS real SQLite: stale validation loses to approval/correction; validation replaces results; one pending task; late correction rejected; extraction rollback retains original fields');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>prisma.$disconnect());
