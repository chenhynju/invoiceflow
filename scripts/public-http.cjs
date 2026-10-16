const fs=require('node:fs');const assert=require('node:assert/strict');
const base=process.env.TEST_API_URL||'http://127.0.0.1:3180/api/v1';
const headers={};if(process.env.TEST_COOKIE)headers.Cookie=process.env.TEST_COOKIE;if(process.env.TEST_ORGANIZATION_ID)headers['x-organization-id']=process.env.TEST_ORGANIZATION_ID;
const request=(url,options={})=>fetch(url,{...options,headers:{...headers,...options.headers}});
(async()=>{const results=[];
 for(const s of JSON.parse(fs.readFileSync('docs/public-samples-manifest.json'))){
 const original=fs.readFileSync('data/public-samples/'+s.file);
 assert.equal(require('node:crypto').createHash('sha256').update(original).digest('hex'),s.sha256);
 // Keep downloaded originals intact; use a trailing XML comment to force fresh
 // extraction rather than accidentally accepting a result from an older build.
 const data=s.file.endsWith('.xml')?Buffer.concat([original,Buffer.from('\n<!-- acceptance '+require('node:crypto').randomUUID()+' -->')]):original;
 const form=new FormData();form.append('file',new Blob([data],{type:s.file.endsWith('.pdf')?'application/pdf':s.file.endsWith('.png')?'image/png':'application/xml'}),s.file);
 const r=await request(base+'/documents/upload',{method:'POST',body:form});assert.equal(r.status,201);const uploaded=await r.json();let doc;
 for(let i=0;i<100;i++){doc=await(await request(base+'/documents/'+uploaded.documentId)).json();if(!['uploaded','processing','extracted'].includes(doc.status))break;await new Promise(r=>setTimeout(r,100));}
 assert.ok(['approved','needs_review','error'].includes(doc.status));
 if(s.file==='peppol-3.xml') assert.ok(doc.fields.some(f=>f.fieldName==='doc_type' && f.fieldValue==='credit_note'));
 if(/\.(pdf|png)$/.test(s.file)){assert.equal(doc.status,'error');assert.equal(doc.fields.length,0);}else{assert.notEqual(doc.status,'error');const fields=Object.fromEntries(doc.fields.map(f=>[f.fieldName,f.fieldValue]));for(const [key,value] of Object.entries(JSON.parse(fs.readFileSync('docs/public-samples-expected.json'))[s.file]||{}))assert.equal(fields[key],value);}
 if(s.file.endsWith('.xml')) assert.equal(uploaded.duplicate,false);
 results.push({file:s.file,id:doc.id,status:doc.status,fields:doc.fields.length,sourceSha256:s.sha256});}
 for(const query of ['page=0','page=1.5','pageSize=101','pageSize=0','page=NaN'])assert.equal((await request(base+'/documents?'+query)).status,400);
 const form=new FormData();form.append('file',new Blob(['hello'],{type:'application/xml'}),'bad.exe');assert.equal((await request(base+'/documents/upload',{method:'POST',body:form})).status,400);
 fs.writeFileSync('artifacts/public-http-results.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));
})().catch(e=>{console.error(e);process.exit(1)});
