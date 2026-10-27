// Baseline the actual checked-out parser pipeline without writing a database.
const fs=require('node:fs');const path=require('node:path');
const crypto=require('node:crypto');const {execFileSync}=require('node:child_process');
const {ExtractionService}=require('../../apps/api/dist/extraction/extraction.service');
const {ClassifierService}=require('../../apps/api/dist/classifier/classifier.service');
const {ForensicsService}=require('../../apps/api/dist/forensics/forensics.service');
const root=path.resolve('.test-runs/file-trial-20261027'),out=path.resolve('artifacts/file-trial-20261027');
const classifier=new ClassifierService(),forensics=new ForensicsService();
const service=new ExtractionService({}, {}, {},classifier,forensics,{get:(key,defaultValue)=>key==='NODE_ENV'?'production':key==='OCR_PROVIDER'?'disabled':defaultValue});
const mime=file=>file.endsWith('.pdf')?'application/pdf':file.endsWith('.jpg')?'image/jpeg':file.endsWith('.xml')?'application/xml':file.endsWith('.tiff')?'image/tiff':file.endsWith('.webp')?'image/webp':file.endsWith('.bmp')?'image/bmp':'image/png';
(async()=>{const rows=[];
 for(const item of JSON.parse(fs.readFileSync(path.join(root,'manifest.json'))).cases){
  const buffer=fs.readFileSync(path.join(root,item.file)),type=mime(item.file);
  const row={file:item.file,category:item.category,mime:type,authenticity:'not_verified',risk:forensics.analyze(buffer,type,item.file)};
  try{row.format=classifier.classify(buffer,type,item.file).format;if(item.category==='oversized_pdf'){row.status='skipped_resource_limit';}else{const r=await service.extract(buffer,type,item.file);row.status='extracted';row.fields=r.fields;row.rawText=r.rawText;}}
  catch(error){row.status='error';row.error=error.message;row.fields=[];row.rawText='';}
  rows.push(row);
 }
 fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'application.json'),JSON.stringify(rows,null,2));
 const paths=['apps/api/src/extraction/extraction.service.ts','apps/api/src/forensics/forensics.service.ts',
  'apps/api/dist/extraction/extraction.service.js','apps/api/dist/forensics/forensics.service.js'];
 fs.writeFileSync(path.join(out,'application-context.json'),JSON.stringify({
  observedAt:new Date().toISOString(),baselineCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  configuration:{NODE_ENV:'production',OCR_PROVIDER:'disabled'},
  files:paths.map(file=>({file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}))
 },null,2));
 console.log('Actual local application baseline:',rows.length,'cases; extracted',rows.filter(r=>r.status==='extracted').length);
})().catch(error=>{console.error(error);process.exitCode=1});
