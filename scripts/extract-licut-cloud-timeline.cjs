const fs=require('node:fs');
const crypto=require('node:crypto');
const modules=process.env.LICUT_AST_MODULES || 'node_modules';
const path=require('node:path');
const acorn=require(path.resolve(modules,'acorn'));
const scope=require(path.resolve(modules,'eslint-scope'));
const html=fs.readFileSync(process.argv[2]||'licut/index.html','utf8');
const bundle=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].at(-1)[1];
const parse=code=>acorn.parse(code,{ecmaVersion:'latest',sourceType:'module',ranges:true});
const full=parse(bundle);
const needle=bundle.indexOf('const en={');
const bodies=[];
function scan(v) {
  if(!v||typeof v!=='object')return;
  if(Array.isArray(v)){for(const n of v)scan(n);return;}
  if(typeof v.start!=='number'||v.start>needle||v.end<needle)return;
  if(v.type==='BlockStatement'||v.type==='Program')bodies.push(v.body);
  for(const k of Object.keys(v))if(k!=='range')scan(v[k]);
}
scan(full);
const decl=new Map();
for(const n of bodies.flat()){
 if(n.type==='FunctionDeclaration'||n.type==='ClassDeclaration')decl.set(n.id.name,[n.start,bundle.slice(n.start,n.end)]);
 if(n.type==='VariableDeclaration')for(const v of n.declarations)if(v.id.type==='Identifier')decl.set(v.id.name,[v.start,n.kind+' '+bundle.slice(v.start,v.end)+';']);
}
const globals=new Set(['Array','Boolean','Error','Infinity','JSON','Map','Math','Number','Object','Set','String','Uint8Array','crypto','structuredClone','undefined','parseFloat','ArrayBuffer','isFinite','Float32Array','Date','WeakMap','Symbol','RegExp','NaN']);
const missing=new Set(), selected=new Map();
function need(name){
 if(selected.has(name)||globals.has(name))return;
 if(!decl.has(name)){missing.add(name);return;}
 const rec=decl.get(name);
 selected.set(name,rec);
 const refs=scope.analyze(parse(rec[1]),{ecmaVersion:2024,sourceType:'module',optimistic:true}).globalScope.through;
 for(const ref of refs) need(ref.identifier.name);
}
need('en');
need('gs');
console.log('dependencies',selected.size,[...selected.keys()].join(' '),'unavailable', [...missing]);
const source=[...selected.values()].sort((a,b)=>a[0]-b[0]).map(([offset,text])=>offset===decl.get('je')[0]?'const je=idFactory;':text).join('\n');
if(missing.size)throw Error('Not a portable dependency graph');
const sha=crypto.createHash('sha256').update(bundle).digest('hex');
const output=process.argv[3]||'supabase/functions/lizhi-ai-workbench/native-timeline.mjs';
fs.writeFileSync(output,'// Deterministically extracted from the owner\u2019s checked-in LiCut browser bundle.\n// SHA-256: '+sha+'\n'+'export function createNativeTimeline(idFactory) {\n'+source+'\nreturn {ops:en, blank:gs};\n}\n');
