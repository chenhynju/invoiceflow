// Run against a Linux release with its real native OCR dependencies, not mocks.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const release=process.env.OCR_TEST_RELEASE||path.resolve('.');
const {LocalOcrProvider}=require(path.join(release,'apps/api/dist/extraction/providers/local-ocr.provider'));
const folder=process.env.OCR_TEST_FIXTURES||path.resolve('.test-runs/file-trial-20261027');
const output=process.env.OCR_TEST_OUTPUT||path.resolve('artifacts/ocr-acceptance.json');
const mime=name=>({'.pdf':'application/pdf','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.bmp':'image/bmp','.tiff':'image/tiff'}[path.extname(name)]);
(async()=>{
 const provider=new LocalOcrProvider(),rows=[];
 for(const fixture of JSON.parse(fs.readFileSync(path.join(folder,'manifest.json'))).cases){
  const row={file:fixture.file,sha256:fixture.sha256,expectedTokens:fixture.expected_tokens};
  try{
   const file=fs.readFileSync(path.join(folder,fixture.file));
   await provider.validate(file,mime(fixture.file),fixture.file);
   const started=Date.now(),result=await provider.extract(file,mime(fixture.file),fixture.file);
   Object.assign(row,{status:'extracted',milliseconds:Date.now()-started,...result});
  }catch(error){row.status='rejected';row.error=error.message;}
  rows.push(row);fs.writeFileSync(output,JSON.stringify(rows,null,2));
  console.log(row.file,row.status,row.fields?.length??0,row.textExtraction?.warnings||row.error);
 }
 const get=name=>rows.find(row=>row.file===name);
 for(const name of ['text.pdf','scan.pdf','clean.png','clean.jpg','clean.webp','clean.bmp','multipage-compressed.tiff','chinese.png','japanese.png','korean.png']){
  assert.equal(get(name).status,'extracted',name);
  for(const token of get(name).expectedTokens)assert.ok(get(name).rawText.includes(token),name+': '+token);
 }
 assert.equal(get('multipage-compressed.tiff').pages.length,2);
 assert.equal(get('multipage.tiff').status,'rejected','uncompressed TIFF exceeds 10 MiB');
 for(const name of ['frames-limit.tiff','pixel-limit.png'])assert.equal(get(name).status,'rejected',name);
 for(const name of ['malformed.pdf','truncated.pdf','corrupt.png','pdf-disguised.png','oversized.pdf','encrypted.pdf'])assert.equal(get(name).status,'rejected',name);
 for(const name of ['blank.pdf','blank.png'])assert.equal(get(name).rawText.trim(),'',name);
 const hidden=get('hidden-mismatch.pdf');assert.ok(hidden.rawText.includes('132.00'));
 assert.ok(hidden.textExtraction.pages[0].textLayer.includes('999.00'));
 assert.ok(hidden.textExtraction.warnings.includes('TEXT_VISUAL_CONFLICT'));
 assert.ok(rows.filter(row=>row.status==='extracted').every(row=>row.textExtraction.authenticity.status==='not_verified'));
 console.log('PASS: real decoding, clean multilingual numeric tokens, bad-type/password/size rejection, blank negative cases, hidden-text conflict, authenticity unknown');
})().catch(error=>{console.error(error.message);process.exitCode=1});
