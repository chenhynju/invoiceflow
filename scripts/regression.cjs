const {StorageService}=require('../apps/api/dist/storage/storage.service');
const {ReviewService}=require('../apps/api/dist/review/review.service');
const {ExportService}=require('../apps/api/dist/export/export.service');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
(async()=>{
 const config={get:(k,d)=>({STORAGE_DRIVER:'local',STORAGE_PATH:'.test-runs/storage'}[k]??d)};
 const a=new StorageService(config);await a.onModuleInit();const file=await a.put(Buffer.from('persistent'),'application/xml','test.xml');
 const b=new StorageService(config);await b.onModuleInit();assert.equal((await b.get(file.storageKey)).toString(),'persistent');await assert.rejects(()=>b.get('../.env'));await b.delete(file.storageKey);
 let documentStatus;const records=[];const task={id:'task',documentId:'doc',status:'pending',corrections:[{}]};
 const tx={reviewTask:{findUnique:async()=>task,updateMany:async()=>({count:1})},document:{updateMany:async({data})=>{documentStatus=data.status;return {count:1}}},processingLog:{create:async r=>records.push(r)}};
 const review=new ReviewService({$transaction:fn=>fn(tx)});await review.resolve('task','corrected');assert.equal(documentStatus,'approved');assert.equal(records.length,1);await assert.rejects(()=>review.resolve('task','bogus'));
 task.status='resolved';await assert.rejects(()=>review.resolve('task','approved'));
 const doc={id:'doc',filename:'a',fields:[{fieldName:'vendor',fieldValue:'=HYPERLINK("bad")',confidence:1,source:'xml_parse'}],lineItems:[{seq:1,quantity:0,unitPrice:0,total:0}],validationResults:[]};
 const exp=new ExportService({document:{findUnique:async()=>doc}});const csv=await exp.exportDocument('doc','csv');assert.ok(csv.includes("'="));assert.ok(csv.includes('""bad""'));assert.ok(csv.includes('"0","0","0"'));await assert.rejects(()=>exp.exportDocument('doc','xlsx'));
 console.log('PASS: durable storage restart, traversal rejection, corrected approval, audit log, invalid resolution, closed task, CSV formula/quote/zero handling, unsupported export');
})().catch(e=>{console.error(e);process.exit(1)});
