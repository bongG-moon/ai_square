// Exercise actual picker callbacks and rendering with DOM detachment/bubbling.
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../frontend/frontend_workspace.js'),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const unescape=value=>value.replaceAll('&quot;','"').replaceAll('&gt;','>').replaceAll('&lt;','<').replaceAll('&amp;','&');
const attr=(tag,name)=>unescape(tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1]||'');

function setup(){
 let root,document,baseRenderCalls=0,baseRenderPickerClosed=false;
 class Element {
  constructor(kind='div'){this.kind=kind;this.listeners={};this.children=[];this.parent=null;this.attributes={};this.style={};this.dataset={};this.value='';this.nodes={};}
  addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
  setAttribute(name,value){this.attributes[name]=String(value);}
  append(node){node.parent=this;this.children.push(node);}
  remove(){if(this.parent){if(this.contains(document.activeElement))document.activeElement=document.body;this.parent.children=this.parent.children.filter(node=>node!==this);this.parent=null;}}
  get isConnected(){return this===root||!!this.parent?.isConnected;}
  contains(node){return node===this||this.children.some(child=>child.contains(node));}
  focus(){document.activeElement=this;}
  setSelectionRange(start,end,direction='none'){this.selectionStart=start;this.selectionEnd=end;this.selectionDirection=direction;}
  getBoundingClientRect(){return {left:20,bottom:100,width:140};}
  querySelector(selector){return this.nodes[selector]||null;}
  closest(selector){if(selector==='#ws-admin-tools-filter')return this.form?.isConnected?this.form:null;return null;}
  matches(selector){return selector===':focus'?document.activeElement===this:selector==='#ws-admin-tools-query'&&this.id==='ws-admin-tools-query';}
  dispatchEvent(event){Object.defineProperty(event,'target',{value:this,configurable:true});let node=this;do{for(const fn of node.listeners[event.type]||[])fn(event);node=event.bubbles?node.parent:null;}while(node);return true;}
  set innerHTML(value){
   for(const child of [...this.children])child.remove();this.html=value;this.nodes={};
   if(this.kind==='panel'){
    this.nodes={input:new Element('input'),'[role=listbox]':new Element('list')};for(const node of Object.values(this.nodes))this.append(node);
   }
   if(this.kind==='workspace'){
    const formMarkup=value.match(/<form\b[^>]*id="ws-admin-tools-filter"[^>]*>([\s\S]*?)<\/form>/)?.[1];
    if(formMarkup!==undefined){
     const form=new Element('form');form.id='ws-admin-tools-filter';form.elements={};this.append(form);this.nodes['#ws-admin-tools-filter']=form;
     for(const [markup] of formMarkup.matchAll(/<input\b[^>]*>|<select\b[^>]*>[\s\S]*?<\/select>/g)){
      const name=attr(markup,'name');if(!name)continue;
      const field=new Element(markup.startsWith('<select')?'select':'input');field.id=attr(markup,'id');field.name=name;field.form=form;
      if(field.kind==='select'){
       field.options=[...markup.matchAll(/<option\b([^>]*)>([^<]*)<\/option>/g)].map(([,attributes,text])=>({text:unescape(text),value:attr(attributes,'value'),selected:/\bselected\b/.test(attributes)}));
       field.value=(field.options.find(option=>option.selected)||field.options[0])?.value||'';
      }else field.value=attr(markup,'value');
      form.elements[name]=field;form.append(field);if(field.id)this.nodes[`#${field.id}`]=field;
     }
    }
   }
  }
  get innerHTML(){return this.html||'';}
 }
 root=new Element('root');const workspace=new Element('workspace');root.append(workspace);
 document={body:new Element('body'),activeElement:null,createElement:()=>new Element('panel')};document.activeElement=document.body;
 const nodes=Object.fromEntries(['#sq-category','.sq-toolbar','#sq-search-form','#ws-admin-nav'].map(selector=>[selector,new Element()]));
 const c={work:{tab:'tools',scope:'all',toolsPage:1,toolsPageSize:10},state:{route:'admin',category:'모든 업무'},server:{user:{id:'admin',role:'admin'}},items:[
  {id:1,name:'기존 보고',desc:'기존 설명',org:'기술팀',type:'Skill',owner:'등록자',ownerId:'owner',active:1,comments:[],workTags:[]},
  {id:2,name:'다른 보고',desc:'다른 설명',org:'운영팀',type:'MCP/Tool',owner:'등록자',ownerId:'owner',active:1,comments:[],workTags:[]},
 ],requests:[],organizations:[],actions:{},workspace,root,document,innerWidth:1200,innerHeight:900,Event,
  esc:escape,icon:()=>'',num:String,button:(action,text,cls='',extra='')=>`<button data-action="${action}" ${extra}>${text}</button>`,blank:()=>'',badge:()=>'',mountIcons(){},
  $$:()=>[],$:selector=>workspace.nodes[selector]||nodes[selector]||null,options:()=>'',renderUnreadCount(){},setPageHeading(){},recommendationAdminControl:()=>'',
  toolInstallationIdentity:()=>null,Core:{normalizeSearch:value=>String(value).toLowerCase()},
  originalRender(){baseRenderCalls++;baseRenderPickerClosed=!root.children.some(node=>node.kind==='panel');},
 };
 vm.createContext(c);
 vm.runInContext(source.slice(source.indexOf('let picker=null,'),source.indexOf("document.addEventListener('pointerdown'",source.indexOf('let picker=null,'))),c);
 vm.runInContext(source.slice(source.indexOf('function managementItems('),source.indexOf('function taxonomyPanel(')),c);
 vm.runInContext(source.slice(source.indexOf('render=function(){'),source.indexOf('// A late detail response')),c);
 c.renderWorkspace();
 function open(fieldName='org'){
  const form=workspace.nodes['#ws-admin-tools-filter'],select=form.elements[fieldName],trigger=new Element('button');form.append(trigger);c.openPicker(select,trigger);
  const panel=root.children.find(node=>node.kind==='panel'),list=panel.querySelector('[role=listbox]');
  return {panel,select,trigger,choose(index){for(const fn of list.listeners.click||[])fn({target:{closest:()=>({dataset:{option:String(index)}})},preventDefault(){}});}};
 }
 return {c,root,workspace,document,open,panels:()=>root.children.filter(node=>node.kind==='panel'),baseRender:()=>({calls:baseRenderCalls,pickerClosed:baseRenderPickerClosed})};
}

test('direct management rerender dismisses the picker before replacing its source select',()=>{
 const h=setup(),opened=h.open('org');assert.equal(h.panels().length,1);
 h.c.renderWorkspace();
 assert.equal(h.panels().length,0,'a dropdown must not remain usable after its select is detached');
 assert.equal(opened.select.isConnected,false);assert.equal(opened.trigger.attributes['aria-expanded'],'false');
 const current=h.workspace.nodes['#ws-admin-tools-filter'].elements.org;
 opened.choose(1); // An already queued old option callback cannot change the new form.
 assert.notEqual(opened.select.value,'');assert.equal(current.value,'');assert.equal(h.c.adminToolsDraft().org,'');
});

test('global refresh render closes the picker before the base page redraw and also outside management',()=>{
 for(const route of ['admin','browse']){
  const h=setup(),opened=h.open('type');h.c.state.route=route;h.c.render();
  assert.equal(h.baseRender().calls,1);assert.equal(h.baseRender().pickerClosed,true,'base rendering cannot run with a live picker over its old DOM');
  assert.equal(h.panels().length,0);assert.equal(opened.trigger.attributes['aria-expanded'],'false');
 }
});

test('closing a picker for refresh preserves applied filters and all unsubmitted input drafts',()=>{
 const h=setup();
 h.c.applyAdminToolsFilters({elements:Object.fromEntries(Object.entries({query:'기존',org:'기술팀',type:'Skill',visibility:'public'}).map(([name,value])=>[name,{value}]))});
 const draft={query:'  새로 쓰는 검색  ',org:'운영팀',type:'MCP/Tool',visibility:'approval'};
 for(const [name,value] of Object.entries(draft)){
  const field=h.workspace.nodes['#ws-admin-tools-filter'].elements[name];field.value=value;field.dispatchEvent(new Event(name==='query'?'input':'change',{bubbles:true}));
 }
 h.open('org');h.c.render();
 assert.equal(h.panels().length,0);
 assert.deepEqual(plain(h.c.adminToolsFilters()),{query:'기존',org:'기술팀',type:'Skill',visibility:'public'});
 assert.deepEqual(plain(h.c.adminToolsDraft()),draft);
 const rendered=h.workspace.nodes['#ws-admin-tools-filter'];
 for(const [name,value] of Object.entries(draft))assert.equal(rendered.elements[name].value,value,`preserve ${name} in the replacement form`);
 assert.match(h.workspace.innerHTML,/data-action="edit-tool" data-id="1"/);
 assert.doesNotMatch(h.workspace.innerHTML,/data-action="edit-tool" data-id="2"/,'unsubmitted fields cannot replace the applied search');
});

test('direct and global refresh preserve the focused query and its selected text range',()=>{
 for(const render of ['renderWorkspace','render']){
  const h=setup(),query=h.workspace.nodes['#ws-admin-tools-query'];
  query.value='  작성 중인 검색어  ';query.dispatchEvent(new Event('input',{bubbles:true}));query.focus();query.setSelectionRange(3,7,'backward');
  h.c[render]();
  const replacement=h.workspace.nodes['#ws-admin-tools-query'];
  assert.equal(query.isConnected,false,`${render} actually replaces the previous search input`);
  assert.notEqual(replacement,query);assert.equal(replacement.value,'  작성 중인 검색어  ');
  assert.equal(h.document.activeElement,replacement,`${render} must let the user continue typing after refresh`);
  assert.deepEqual([replacement.selectionStart,replacement.selectionEnd,replacement.selectionDirection],[3,7,'backward'],`${render} must preserve the caret and selection direction`);
 }
});

test('closing an active dropdown during refresh does not move focus into the search query',()=>{
 for(const render of ['renderWorkspace','render']){
  const h=setup(),opened=h.open('org');assert.equal(h.document.activeElement,opened.panel.querySelector('input'));
  h.c[render]();
  assert.equal(h.panels().length,0);
  assert.notEqual(h.document.activeElement,h.workspace.nodes['#ws-admin-tools-query'],`${render} must only restore a query that was previously focused`);
 }
});
