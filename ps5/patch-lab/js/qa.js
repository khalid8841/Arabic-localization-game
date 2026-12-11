(function(PL){
  'use strict';
  const demo = {
    original:{welcome:'Welcome to Haven, {name}!',item:'Silver Key',hint:'<b>Collect 12</b> keys'},
    glossary:{Haven:{full:'الملاذ',partial:'Haven'},'Silver Key':{full:'المفتاح الفضي',partial:'Silver Key'}},
    rows:[
      {key:'welcome',type:'dialogue',en:'Welcome to Haven, {name}!',full:'أهلًا بك في الملاذ يا {name}!',partial:'أهلًا بك في Haven يا {name}!'},
      {key:'item',type:'item',en:'Silver Key',full:'المفتاح الفضي',partial:'المفتاح الفضي'},
      {key:'hint',type:'help',en:'<b>Collect 12</b> keys',full:'<b>اجمع ١٢</b> مفتاحًا',partial:'اجمع ٢١ مفتاحًا'}
    ]
  };
  const translate = new Set(['dialogue','help','button','image']);
  const types = new Set([...translate,'item','character','place','world','other']);
  const tags = s => s.match(/<\/?[a-z][^>]*>/gi)||[];
  const numbers = s => (s.replace(/<[^>]+>|\{[^{}]*\}/g,'').replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15)).replace(/٫/g,'.').match(/[-+]?\d+(?:\.\d+)?/g)||[]).sort().join('|');
  function wrap(text,width,measure){
    const lines=[];
    for(const paragraph of text.replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]+>/g,'').split('\n')){
      let line='';
      for(const word of paragraph.trim().split(/\s+/)){
        const next=line?line+' '+word:word;
        if(line && measure(next)>width){lines.push(line);line=word;}else line=next;
      }
      lines.push(line);
    }
    return lines;
  }
  function audit(data,measure,width,maxLines){
    const {original,rows,glossary={}}=data;
    if(!Array.isArray(rows)||!rows.length||!original||typeof original!=='object'||Array.isArray(original)||!glossary||typeof glossary!=='object'||Array.isArray(glossary)) throw Error('يلزم جدول original ومصفوفة rows غير فارغة.');
    if(!(width>0 && Number.isInteger(maxLines) && maxLines>0)) throw Error('تحقق من عرض الصندوق وعدد الأسطر.');
    const terms=Object.entries(glossary).map(([term,v])=>{
      if(!term||!v||typeof v.full!=='string'||typeof v.partial!=='string'||!v.full.trim()||!v.partial.trim()) throw Error('راجع المصطلح '+term);
      return [new RegExp('(?<![\\p{L}\\p{N}_])'+term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}_])','iu'),term,v];
    });
    const results=[],seen=new Set();
    for(const [i,row] of rows.entries()){
      const {key,type,en}=row||{};
      if(typeof key!=='string'||!key.trim()||typeof en!=='string') throw Error('مفتاح أو نص إنجليزي غير صالح في الصف '+(i+1));
      const add=(mode,msg,level='error',lines=[])=>results.push({row:i+1,key,mode,msg,level,lines});
      if(seen.has(key)) add('en','مفتاح مكرر');
      seen.add(key);
      if(!Object.hasOwn(original,key)||original[key]!==en) add('en','الإنجليزية تختلف عن الأصل أو المفتاح مفقود');
      if(!types.has(type)) add('partial','حدّد نوع النص قبل اعتماد النسخة الجزئية');
      for(const mode of ['full','partial']){
        const s=row[mode];
        if(typeof s!=='string'||(!s.trim()&&en.trim())){add(mode,'النص مفقود');continue;}
        if(mode==='partial'&&types.has(type)&&!translate.has(type)){
          if(s!==en) add(mode,'أبقِ النص بالإنجليزية مطابقًا للأصل');
          continue;
        }
        if(/[a-z]/i.test(en.replace(/<[^>]*>|\{[^}]*\}/g,''))&&!/[\u0621-\u064a]/.test(s)) add(mode,'راجع بقاء النص بلا حروف عربية','review');
        const diff=PL.arabic.tokenDiff(en,s);
        if(diff.missing.length||diff.extra.length) add(mode,'راجع المتغيرات والوسوم. ناقص '+diff.missing.join(' ')+' • زائد '+diff.extra.join(' '));
        if(tags(s).join('|')!==tags(en).join('|')) add(mode,'تغيّر ترتيب الوسوم أو محتواها','review');
        if(numbers(s)!==numbers(en)) add(mode,'راجع القيم العددية','review');
        if(/[\u202a-\u202e\u2066-\u2069]/.test(s)||(/[a-z]/i.test(s.replace(/<[^>]*>|\{[^}]*\}/g,''))&&/[ء-ي]/.test(s))) add(mode,'تحقق من الاتجاه في لقطة الشاشة','review');
        for(const [re,term,v] of terms) if(re.test(en)&&!s.includes(v[mode])) add(mode,term+' ← '+v[mode],'review');
        const lines=wrap(s,width,measure);
        if(lines.length>maxLines||lines.some(l=>measure(l)>width)) add(mode,'قد يتجاوز النص الصندوق • '+lines.length+' أسطر','review',lines);
      }
    }
    for(const key of Object.keys(original)) if(!seen.has(key)) results.push({row:null,key,mode:'en',level:'error',msg:'المفتاح غير موجود في النسختين',lines:[]});
    return results;
  }
  PL.qa={audit,wrap,demo};
  if(typeof document==='undefined')return;
  const el=id=>document.getElementById('qa-'+id);
  let report;
  function clear(){report=null;el('save').disabled=true;el('list').replaceChildren();el('summary').textContent='جاهز للمراجعة';}
  function run(){
    clear();
    try{
      const ctx=document.createElement('canvas').getContext('2d');
      ctx.font='24px Tahoma, sans-serif';
      const data=JSON.parse(el('data').value);
      const issues=audit(data,s=>ctx.measureText(s).width,+el('width').value,+el('lines').value);
      const errors=issues.filter(x=>x.level==='error').length;
      report={width:+el('width').value,maxLines:+el('lines').value,rows:data.rows.length,errors,issues};
      el('summary').textContent=data.rows.length+' نصوص • '+errors+' أخطاء • '+(issues.length-errors)+' للمراجعة'+(issues.length>300?' • أول ٣٠٠ هنا والبقية في التقرير':'');
      for(const x of issues.slice(0,300)){
        const li=document.createElement('li');
        li.style.borderInlineStart='4px solid var(--'+(x.level==='error'?'fail':'warn')+')';
        li.textContent=(x.row?'صف '+x.row+' • ':'')+x.key+' • '+({full:'الكاملة',partial:'الجزئية',en:'الأصل'})[x.mode]+' — '+x.msg;
        if(x.lines.length){const p=document.createElement('div');p.style.whiteSpace='pre-wrap';p.textContent=x.lines.join('\n');li.append(p);}
        el('list').append(li);
      }
      el('save').disabled=false;
    }catch(e){el('summary').textContent='تعذّر الفحص • '+e.message;}
  }
  el('run').onclick=run;
  el('demo').onclick=()=>{if(el('data').value&&!confirm('استبدال المحتوى بالمثال؟'))return;el('data').value=JSON.stringify(demo,null,2);run();};
  el('file').onchange=async e=>{const f=e.target.files[0];if(f){el('data').value=await f.text();run();}};
  for(const id of ['data','width','lines'])el(id).oninput=clear;
  el('save').onclick=()=>{
    if(!report)return;
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    a.download='translation-review.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
})(globalThis.PL=globalThis.PL||{});
