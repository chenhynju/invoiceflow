const assert=require('node:assert/strict');const fs=require('node:fs/promises');
const base=process.env.TEST_API_URL||'http://127.0.0.1:3180/api/v1';
const headers=process.env.API_ACCESS_KEY?{'x-api-key':process.env.API_ACCESS_KEY}:{};
if(process.env.TEST_BASIC_USERNAME) headers.Authorization='Basic '+Buffer.from(process.env.TEST_BASIC_USERNAME+':'+process.env.TEST_BASIC_PASSWORD).toString('base64');
async function req(path,options={}){return fetch(base+path,{...options,headers:{...headers,...options.headers}})}
(async()=>{
 const original=await fs.readFile('apps/eval/golden-set/invoice-ubl-01.xml');
 const xml=Buffer.concat([original,Buffer.from('\n<!-- InvoiceFlow synthetic acceptance '+require('node:crypto').randomUUID()+' -->')]);
 const form=new FormData();form.append('file',new Blob([xml],{type:'application/xml'}),'regression-ubl.xml');
 let r=await req('/documents/upload',{method:'POST',body:form});assert.equal(r.status,201);const uploaded=await r.json();assert.ok(uploaded.documentId);
 let doc;for(let i=0;i<50;i++){r=await req('/documents/'+uploaded.documentId);doc=await r.json();if(!['uploaded','processing','extracted'].includes(doc.status))break;await new Promise(r=>setTimeout(r,200));}
 assert.notEqual(doc.status,'error');assert.ok(doc.fields.some(f=>f.fieldName==='invoice_number'));
 const again=new FormData();again.append('file',new Blob([xml],{type:'application/xml'}),'renamed.xml');r=await req('/documents/upload',{method:'POST',body:again});assert.equal((await r.json()).duplicate,true);
 r=await req('/documents?page=-1');assert.equal(r.status,400);
 r=await req('/documents/'+doc.id+'/file');assert.equal(Buffer.compare(Buffer.from(await r.arrayBuffer()),xml),0);
 r=await req('/documents/'+doc.id+'/export?format=csv');assert.equal(r.status,200);assert.ok((await r.text()).includes('invoice_number'));
 r=await req('/documents/export?format=json');assert.equal(r.status,200);
 const pending=doc.reviewTasks.find(t=>t.status==='pending');
 assert.ok(pending, 'Synthetic UBL must enter review');
 if(pending){
 r=await req('/review/'+pending.id+'/corrections',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({corrections:[{fieldName:'vendor_name',correctedValue:'Reviewed vendor',originalValue:'forged original'}]})});assert.equal(r.status,201);
 r=await req('/review/'+pending.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({resolution:'corrected'})});assert.equal(r.status,200);
 r=await req('/documents/'+doc.id);doc=await r.json();assert.equal(doc.status,'approved');assert.equal(doc.fields.find(f=>f.fieldName==='vendor_name').fieldValue,'Reviewed vendor');
 r=await req('/review/'+pending.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({resolution:'rejected'})});assert.equal(r.status,409);
 }
 const pdf=new FormData();pdf.append('file',new Blob([Buffer.from('%PDF-1.4\nunsupported-ocr-test-'+require('node:crypto').randomUUID())],{type:'application/pdf'}),'not-ocr.pdf');r=await req('/documents/upload',{method:'POST',body:pdf});const p=await r.json();let unsupported;
 for(let i=0;i<50;i++){unsupported=await(await req('/documents/'+p.documentId)).json();if(unsupported.status==='error')break;await new Promise(r=>setTimeout(r,200));}assert.equal(unsupported.status,'error');assert.equal(unsupported.fields.length,0);
 console.log(JSON.stringify({passed:true,xmlDocument:doc.id,status:doc.status,fields:doc.fields.length,manualReview:!!pending,checks:['real XML extraction','SHA256 duplicate','invalid pagination','original file bytes','CSV export','batch route','manual correction audit','closed review conflict','disabled OCR no fabricated fields']},null,2));
})().catch(e=>{console.error(e);process.exit(1)});
