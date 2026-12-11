import assert from 'node:assert/strict';
const uri='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=';
export async function waitFor(predicate){const deadline=Date.now()+5000;while(Date.now()<deadline){if(await predicate())return;await new Promise(resolve=>setTimeout(resolve,5))}assert.fail('UI 工作未完成')}
class Element{
 constructor(doc,id='',attrs={}){this.doc=doc;this.id=id;this.attrs=attrs;this.dataset={};for(const [k,v] of Object.entries(attrs))if(k.startsWith('data-'))this.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=v;this.value=attrs.value||'';this.children=[];this._html='';this.classList={add(){},remove(){},toggle(){}};this.disabled=false;this.inert=false;this.hidden=false;this.open=false;this.style={}}
 set innerHTML(value){this._html=value;for(const tag of value.matchAll(/<([a-z]+)\s+([^>]+)>/g)){const attrs={};for(const pair of tag[2].matchAll(/([\w-]+)="([^"]*)"/g))attrs[pair[1]]=pair[2];const el=new Element(this.doc,attrs.id||'',attrs);this.doc.dynamic.push(el);if(el.id)this.doc.elements.set(el.id,el)}}
 get innerHTML(){return this._html}
 setAttribute(name,value){this.attrs[name]=value}
 removeAttribute(name){delete this.attrs[name]}
 addEventListener(){} focus(){} select(){} append(){} remove(){} click(){if(this.download)this.doc.downloads.push({name:this.download,url:this.href});return this.onclick?.({target:this})}
 showModal(){this.open=true}close(){this.open=false}
 getBoundingClientRect(){return {width:800,height:600,left:0,right:800,top:0,bottom:600}}
 getContext(){return {drawImage(){}}}toDataURL(){return uri}
}
export function dom(){const doc={downloads:[],elements:new Map(),dynamic:[],hidden:false,visibilityState:'visible',events:new Map(),querySelector(s){if(s.startsWith('#')){const id=s.slice(1);if(!this.elements.has(id))this.elements.set(id,new Element(this,id));return this.elements.get(id)}const matches=this.querySelectorAll(s);if(matches.length)return matches.at(-1);return new Element(this)},querySelectorAll(s){const match=s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);return match?this.dynamic.filter(x=>Object.hasOwn(x.attrs,match[1])&&(match[2]===undefined||x.attrs[match[1]]===match[2])):[]},createElement(){return new Element(this)},addEventListener(name,fn){this.events.set(name,fn)},dispatchEvent(event){this.events.get(event.type)?.(event);return true}};doc.body=new Element(doc);doc.querySelector('#search').value='';return doc}
