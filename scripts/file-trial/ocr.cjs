// Independent reference OCR only. No invoice content is sent to remote OCR APIs.
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
const runtime=process.env.WORKSPACE_NODE_MODULES||'C:/Users/chenh/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {createWorker}=require(path.join(runtime,'tesseract.js'));
const out=path.resolve('artifacts/file-trial-20261027'),cache=path.resolve('.test-runs/file-trial-20261027/tessdata');fs.mkdirSync(cache,{recursive:true});
(async()=>{const rows=JSON.parse(fs.readFileSync(path.join(out,'reference.json'))),workers=new Map();
 try{for(const row of rows){
  if(!row.ocrInputs.length){row.ocrStatus='not_run';continue;}
  const language=row.language==='eng'?'eng':'eng+'+row.language;
  try{let worker=workers.get(language);if(!worker){worker=await createWorker(language,1,{cachePath:cache});workers.set(language,worker);}
   const started=Date.now(),pages=[];
   for(const image of row.ocrInputs){const result=await worker.recognize(image,{rotateAuto:true});pages.push({text:result.data.text,confidence:result.data.confidence});}
   row.ocrText=pages.map(p=>p.text).join('\n');row.ocrStatus=row.ocrText.trim()?'text_returned':'empty';row.ocrConfidence=pages.map(p=>p.confidence);row.ocrMilliseconds=Date.now()-started;
   row.ocrTokenHits=Object.fromEntries(row.expected_tokens.map(t=>[t,row.ocrText.includes(t)]));row.visibleTokenHits=Object.fromEntries((row.visible_expected_tokens||[]).map(t=>[t,row.ocrText.includes(t)]));
   fs.writeFileSync(path.join(out,'text',row.file+'.ocr.txt'),row.ocrText);
  }catch(error){row.ocrStatus='error';row.ocrError=error.message;}
  fs.writeFileSync(path.join(out,'reference-ocr.json'),JSON.stringify(rows,null,2));
  console.log(row.file,row.decodeStatus,row.ocrStatus);
 }}finally{for(const worker of workers.values())await worker.terminate();}
 fs.writeFileSync(path.join(out,'reference-ocr.json'),JSON.stringify(rows,null,2));
 fs.writeFileSync(path.join(out,'ocr-runtime.json'),JSON.stringify({engine:'tesseract.js',version:require(path.join(runtime,'tesseract.js/package.json')).version,models:fs.readdirSync(cache).map(name=>({name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(cache,name))).digest('hex')})),note:'Independent local reference, not deployed product capability; model download is outbound, file recognition is local.'},null,2));
})().catch(error=>{console.error(error);process.exitCode=1});
