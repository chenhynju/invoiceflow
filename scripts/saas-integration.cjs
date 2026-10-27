const assert=require('node:assert/strict'); const fs=require('node:fs'); const crypto=require('node:crypto');
const {PrismaService}=require('../apps/api/dist/prisma/prisma.service');
const base=process.env.TEST_API_URL||'http://127.0.0.1:3180/api/v1';
const prisma=new PrismaService(); const checks=[];
async function req(path,user,org,method='GET',body,extra={}) {
 const headers={...extra};if(user)headers.Cookie=user.cookie;if(org)headers['x-organization-id']=org;
 if(body && !(body instanceof FormData))headers['Content-Type']='application/json';
 return fetch(base+path,{method,headers,body:body instanceof FormData?body:body===undefined?undefined:JSON.stringify(body)});
}
async function expect(response,status){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function account(label){
 const email=`${label.replace(/\s/g,'')}-${crypto.randomUUID()}@example.test`,password=crypto.randomBytes(24).toString('hex');
 const r=await req('/saas/auth/register',null,null,'POST',{email,password,name:label});assert.equal(r.status,201);const user=await r.json();
 const cookie=r.headers.get('set-cookie');assert.match(cookie,/HttpOnly/i);assert.match(cookie,/SameSite=Lax/i);
 return {...user,email,password,cookie:cookie.split(';')[0]};
}
async function upload(user,org,xml){const form=new FormData();form.append('file',new Blob([xml],{type:'application/xml'}),'tenant.xml');return expect(await req('/documents/upload',user,org,'POST',form),201);}
async function settled(user,org,id){for(let i=0;i<150;i++){const d=await expect(await req('/documents/'+id,user,org),200);if(!['uploaded','processing','extracted'].includes(d.status))return d;await new Promise(r=>setTimeout(r,100));}throw Error('Extraction timed out');}
(async()=>{
 const a=await account('Owner A'),b=await account('Owner B');
 await expect(await req('/documents'),401);await expect(await req('/documents',a),403);
 const orgA=await expect(await req('/saas/organizations',a,null,'POST',{name:'A Finance'}),201);
 const orgB=await expect(await req('/saas/organizations',b,null,'POST',{name:'B Finance'}),201);
 await expect(await req('/documents',a,orgB.id),403);
 await expect(await req('/saas/organizations',a,null,'POST',{name:'X'},{Origin:'https://attacker.invalid'}),403);
 checks.push('session required, tenant required, membership and Origin checked');
 const xml=Buffer.concat([fs.readFileSync('apps/eval/golden-set/invoice-ubl-01.xml'),Buffer.from('<!-- '+crypto.randomUUID()+' -->')]);
 const da=await upload(a,orgA.id,xml),db=await upload(b,orgB.id,xml);assert.notEqual(da.documentId,db.documentId);assert.equal(da.duplicate,false);assert.equal(db.duplicate,false);
 const ad=await settled(a,orgA.id,da.documentId),bd=await settled(b,orgB.id,db.documentId);assert.equal(ad.status,'needs_review');assert.equal(bd.status,'needs_review');
 assert.equal((await upload(a,orgA.id,xml)).duplicate,true);
 await prisma.document.update({where:{id:ad.id},data:{rawText:'Tenant A private text'}});
 await prisma.document.update({where:{id:bd.id},data:{rawText:'Tenant B private text'}});
 assert.equal((await expect(await req('/documents/'+ad.id,a,orgA.id),200)).rawText,'Tenant A private text');
 const list=await expect(await req('/documents',a,orgA.id),200);assert.equal(list.total,1);assert.equal(list.data[0].id,ad.id);
 for(const suffix of ['','/file','/export','/validate','/extract','/retry'])await expectOrRaw(await req('/documents/'+bd.id+suffix,a,orgA.id,['/validate','/extract','/retry'].includes(suffix)?'POST':'GET'),404);
 await expect(await req('/documents/'+bd.id,a,orgA.id,'DELETE'),404);
 const exported=await (await req('/documents/export?format=json',a,orgA.id)).json();assert.equal(exported.length,1);assert.equal(exported[0].id,ad.id);
 assert.equal(exported[0].rawText,'Tenant A private text');assert.ok(!JSON.stringify(exported).includes('Tenant B private text'));
 const foreignTask=bd.reviewTasks.find(t=>t.status==='pending');await expect(await req('/review/'+foreignTask.id,a,orgA.id),404);
 await expect(await req('/review/'+foreignTask.id,a,orgA.id,'PATCH',{resolution:'approved'}),404);
 await expect(await req('/review/'+foreignTask.id+'/corrections',a,orgA.id,'POST',{corrections:[{fieldName:'vendor_name',correctedValue:'steal'}]}),404);
 assert.deepEqual(await expect(await req('/documents/'+bd.id+'/validation',a,orgA.id),200),[]);
 checks.push('cross-tenant same hash independent; all ID/file/export/extract/validate/review paths isolated');
 const member=await expect(await req('/saas/members',a,orgA.id,'POST',{userId:b.id,role:'VIEWER'}),201);
 await expect(await req('/documents',b,orgA.id),200);
 for(const path of ['/documents/upload','/Documents/upload','/documents/'+ad.id+'/validate','/review/'+ad.reviewTasks[0].id+'/corrections'])await expect(await req(path,b,orgA.id,'POST',{}),403);
 await expect(await req('/documents/'+ad.id,b,orgA.id,'DELETE'),403);await expect(await req('/saas/members',b,orgA.id),403);
 await expect(await req('/saas/members/'+member.id,a,orgA.id,'PATCH',{role:'REVIEWER'}),200);
 const task=ad.reviewTasks.find(t=>t.status==='pending');
 await expect(await req('/review/'+task.id+'/corrections',b,orgA.id,'POST',{corrections:[{fieldName:'vendor_name',correctedValue:'Tenant A reviewed'}]}),201);
 await expect(await req('/review/'+task.id,b,orgA.id,'PATCH',{resolution:'corrected',assignedTo:'forged'}),200);
 const approved=await expect(await req('/documents/'+ad.id,a,orgA.id),200);assert.equal(approved.status,'approved');assert.equal(approved.reviewTasks[0].assignedTo,b.id);
 await expect(await req('/saas/members/'+member.id,a,orgA.id,'PATCH',{active:false}),200);
 await expect(await req('/documents',b,orgA.id),403);await expect(await req('/documents',b,orgB.id),200);
 checks.push('viewer writes and case variants denied; reviewer resolves; actor cannot be forged; revocation effective next request');
 const members=await expect(await req('/saas/members',a,orgA.id),200);const owner=members.find(m=>m.role==='OWNER');
 await expect(await req('/saas/members/'+owner.id,a,orgA.id,'PATCH',{active:false}),403);
 const orgC=await expect(await req('/saas/organizations',a,null,'POST',{name:'A Second Organization'}),201);assert.equal((await expect(await req('/documents',a,orgC.id),200)).total,0);
 await prisma.organization.update({where:{id:orgA.id},data:{documentLimit:1,memberLimit:1}});
 await expect(await req('/saas/members/'+member.id,a,orgA.id,'PATCH',{active:true}),403);
 const form=new FormData();form.append('file',new Blob([Buffer.concat([xml,Buffer.from('<!-- over quota -->')])],{type:'application/xml'}),'over.xml');await expect(await req('/documents/upload',a,orgA.id,'POST',form),403);
 const events=await expect(await req('/saas/audit',a,orgA.id),200);assert.ok(events.some(e=>e.action==='review.resolve'));assert.ok(events.every(e=>e.organizationId===orgA.id));
 const me=await expect(await req('/saas/me',a),200);assert.equal(me.user.passwordHash,undefined);assert.equal(me.user.id,a.id);
 const c=await account('Uploader C');await expect(await req('/saas/members',b,orgB.id,'POST',{userId:c.id,role:'UPLOADER'}),201);
 assert.equal((await upload(c,orgB.id,xml)).duplicate,true);await expect(await req('/documents/'+bd.id+'/validate',c,orgB.id,'POST'),403);
 await expect(await req('/review/'+foreignTask.id,c,orgB.id,'PATCH',{resolution:'approved'}),403);
 await prisma.organization.update({where:{id:orgC.id},data:{documentLimit:1}});
 const over=async suffix=>{const form=new FormData();form.append('file',new Blob([Buffer.concat([xml,Buffer.from('<!-- '+suffix+' -->')])],{type:'application/xml'}),suffix+'.xml');return req('/documents/upload',a,orgC.id,'POST',form);};
 const concurrent=await Promise.all([over('quota-first'),over('quota-second')]);assert.deepEqual(concurrent.map(r=>r.status).sort(),[201,403]);
 assert.equal(await prisma.document.count({where:{organizationId:orgC.id}}),1);
 const raw=a.cookie.slice('invoiceflow_session='.length);const session=await prisma.session.findUnique({where:{tokenHash:crypto.createHash('sha256').update(raw).digest('hex')}});assert.ok(session);assert.notEqual(session.tokenHash,raw);
 await expect(await req('/saas/auth/logout',b,null,'POST'),201);await expect(await req('/saas/me',b),401);
 await prisma.user.update({where:{id:a.id},data:{disabled:true}});await expect(await req('/saas/me',a),401);
 checks.push('owner preserved, multi-organization switch, concurrent document quota, seat quota, uploader restrictions, scoped audit, no password hash leakage, hashed sessions, logout and disabled-user revocation');
 const result={passed:true,checks,organizations:[orgA.id,orgB.id,orgC.id]};fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/saas-acceptance.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>prisma.$disconnect());
async function expectOrRaw(r,status){assert.equal(r.status,status,await r.text());}
