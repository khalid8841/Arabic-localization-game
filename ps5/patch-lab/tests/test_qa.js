const assert=require('node:assert/strict');
for(const f of ['data','arabic','qa','loader']) require('../js/'+f);
const audit=(d,w=480)=>PL.qa.audit(d,s=>s.length,w,2);
const d=structuredClone(PL.qa.demo);
const r=audit(d);
assert(r.some(x=>x.key==='item'&&x.level==='error'));
assert(r.some(x=>x.key==='hint'&&x.msg.includes('العددية')&&x.mode==='partial'));
assert(!r.some(x=>x.mode==='full'));
assert(r.some(x=>x.msg.includes('الوسوم')));
assert(audit(d,3).some(x=>x.lines.length));
d.rows[0].full='مرحبا';
d.rows[0].en+='!';
d.rows.push(d.rows[0]);
d.original.lost='Lost';
for(const word of ['المتغيرات','مكرر','تختلف','غير موجود','الملاذ'])assert(audit(d).some(x=>x.msg.includes(word)),word);
const check=(entries,name='open.bundle')=>{
 const p={side:'patched',kind:'bundle',name,size:100};
 PL.loader.catalogCheck([p,{side:'patched',name:'catalog.json',catalogText:JSON.stringify({m_ExtraDataString:Buffer.from(JSON.stringify(entries)).toString('base64')})}]);
 return p.catalogCheck.map(x=>x.sev);
};
const hit={m_BundleName:'open',m_Crc:0,m_BundleSize:100};
assert.deepEqual(check([hit]),['ok']);
assert.deepEqual(check([{...hit,m_Crc:undefined}]),['warn']);
assert.deepEqual(check([hit],'opening.bundle'),['warn']);
assert.deepEqual(check([hit,hit]),['warn']);
assert.deepEqual(check([{...hit,m_Crc:456,m_BundleSize:88}]),['warn','warn']);
assert.deepEqual(PL.loader.parseCatalog('bad'),[]);
console.log('QA and catalog regression checks passed');
require('../js/analyze');
const tmp=(id,refs)=>({file:'cab',name:'font'+id,pathId:String(id),mode:0,method:'typetree',unicodes:new Set([1568+id]),fallbacks:refs});
const fonts=PL.analyze.gatherFonts([{side:'patched',id:'p',name:'sample',scan:{fonts:[],tmpFonts:[
 tmp(1,[{fileId:0,pathId:2},{fileId:0,pathId:3}]),tmp(2,[{fileId:0,pathId:1}]),tmp(3,[]),tmp(4,[{fileId:1,pathId:1}])
]}}]);
assert.equal(fonts[1].cover.size,3);
assert.equal(fonts[3].cover.size,1);
assert(fonts[3].uncertain);
console.log('Cyclic and external font references passed');
