const fs=require('node:fs');const vm=require('node:vm');const assert=require('node:assert/strict');
const ts=require('../apps/web/node_modules/typescript');
const source=ts.transpileModule(fs.readFileSync('apps/web/src/lib/money.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
const context={exports:{}};vm.runInNewContext(source,context);const {formatMoney}=context.exports;
assert.equal(formatMoney(0,'EUR'),'EUR 0.00');assert.equal(formatMoney(-1656.25,'EUR'),'EUR -1,656.25');
assert.equal(formatMoney(3200,'SEK'),'SEK 3,200.00');assert.equal(formatMoney(null,'CNY'),'-');
assert.equal(formatMoney(NaN,'USD'),'-');assert.equal(formatMoney(1,undefined),'1.00');
console.log('PASS currency display: zero, negative credit, EUR/SEK, missing amount and absent currency');
