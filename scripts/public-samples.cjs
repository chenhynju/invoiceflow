const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
const {ExtractionService}=require('../apps/api/dist/extraction/extraction.service');
const {ClassifierService}=require('../apps/api/dist/classifier/classifier.service');
const {ForensicsService}=require('../apps/api/dist/forensics/forensics.service');
const {ValidationService}=require('../apps/api/dist/validation/validation.service');
(async()=>{
 const root='data/public-samples';const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
 const classifier=new ClassifierService(),forensics=new ForensicsService();const service=new ExtractionService({}, {}, {},classifier,forensics,{get:(k,d)=>k==='NODE_ENV'?'production':d});const rows=[];
 for(const sample of manifest){const buffer=fs.readFileSync(path.join(root,sample.file));assert.equal(require('node:crypto').createHash('sha256').update(buffer).digest('hex'),sample.sha256);const mime=sample.file.endsWith('.pdf')?'application/pdf':sample.file.endsWith('.png')?'image/png':'application/xml';const row={...sample,format:classifier.classify(buffer,mime,sample.file).format};
 try{const result=await service.extract(buffer,mime,sample.file);row.fields=Object.fromEntries(result.fields.map(f=>[f.field,f.value]));row.lines=result.lineItems.length;row.status='parsed';
 const checks=new ValidationService({}, {}, {}).getChecks(forensics.analyze(buffer,mime,sample.file));row.failedChecks=checks.filter(c=>!c.check({fieldMap:row.fields,lineItems:result.lineItems.map(line=>({total:Number(line.find(f=>f.field==='total')?.value)}))}).passed).map(c=>c.name);
 const expected=JSON.parse(fs.readFileSync('docs/public-samples-expected.json'))[sample.file];
 for(const [key,value] of Object.entries(expected||{})) assert.equal(row.fields[key],value,`${sample.file}: ${key}`);
 }catch(e){row.status='unsupported_or_error';row.error=e.message;if(e.code==='ERR_ASSERTION')throw e;}
 rows.push(row);}
 fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/public-sample-results.json',JSON.stringify(rows,null,2));console.log(JSON.stringify(rows.map(({file,status,format,failedChecks})=>({file,status,format,failedChecks})),null,2));
})().catch(e=>{console.error(e);process.exit(1)});
