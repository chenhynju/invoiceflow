const fs=require('node:fs');const assert=require('node:assert/strict');
const base='http://127.0.0.1:3180/api/v1';
(async()=>{const results=[];
 for(const s of JSON.parse(fs.readFileSync('docs/public-samples-manifest.json'))){
 const data=fs.readFileSync('data/public-samples/'+s.file);const form=new FormData();form.append('file',new Blob([data],{type:s.file.endsWith('.pdf')?'application/pdf':'application/xml'}),s.file);
 const r=await fetch(base+'/documents/upload',{method:'POST',body:form});assert.equal(r.status,201);const uploaded=await r.json();let doc;
 for(let i=0;i<100;i++){doc=await(await fetch(base+'/documents/'+uploaded.documentId)).json();if(!['uploaded','processing','extracted'].includes(doc.status))break;await new Promise(r=>setTimeout(r,100));}
 assert.ok(['approved','needs_review','error'].includes(doc.status));
 if(s.file.endsWith('.pdf')||s.file==='peppol-3.xml'){assert.equal(doc.status,'error');assert.equal(doc.fields.length,0);}else{assert.notEqual(doc.status,'error');const fields=Object.fromEntries(doc.fields.map(f=>[f.fieldName,f.fieldValue]));for(const [key,value] of Object.entries(JSON.parse(fs.readFileSync('docs/public-samples-expected.json'))[s.file]||{}))assert.equal(fields[key],value);}
 results.push({file:s.file,id:doc.id,status:doc.status,fields:doc.fields.length});}
 for(const query of ['page=0','page=1.5','pageSize=101','pageSize=0','page=NaN'])assert.equal((await fetch(base+'/documents?'+query)).status,400);
 const form=new FormData();form.append('file',new Blob(['hello'],{type:'application/xml'}),'bad.exe');assert.equal((await fetch(base+'/documents/upload',{method:'POST',body:form})).status,400);
 fs.writeFileSync('artifacts/public-http-results.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));
})().catch(e=>{console.error(e);process.exit(1)});
