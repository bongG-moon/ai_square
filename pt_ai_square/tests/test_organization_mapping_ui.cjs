const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../frontend/frontend_taxonomy.js'),'utf8');
const workspace=fs.readFileSync(path.join(__dirname,'../frontend/frontend_workspace.js'),'utf8');
const tick=()=>new Promise(setImmediate);
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function row(extra={}){return {id:'old',name:'원래 조직',ssoCode:'DEPT-A',targetId:'first',targetName:'기존 그룹',effectiveTargetId:'first',effectiveTargetName:'기존 그룹',revision:2,pending:false,blocked:false,reason:'',userCount:3,...extra};}
const targets=[{id:'first',name:'기존 그룹'},{id:'next',name:'새 그룹'}];
function preview(extra={}){return {...row(),targets,affectedUsers:3,lockedTargetId:null,...extra};}
function setup(){
 const requests=[],opened=[],errors=[],notices=[],listeners={},dialog={open:false},nodes={};let refreshCount=0,refreshFailure=null;
 const c={actions:{},runtime:{detailLoadToken:0},server:{user:{id:'admin',role:'admin'},categories:[]},organizations:[],
 esc:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),icon:n=>`<svg>${n}</svg>`,button:(action,label,css='',attrs='')=>`<button data-action="${action}" class="${css}" ${attrs}>${label}</button>`,
 root:{addEventListener:(name,fn)=>{listeners[name]=fn;}},$:selector=>selector==='#sq-dialog'?dialog:nodes[selector]||null,
 openModal(title,kicker,html){c.runtime.detailLoadToken++;dialog.open=true;opened.push({title,kicker,html});for(const key of Object.keys(nodes))delete nodes[key];
  for(const id of ['ws-org-mapping-list','ws-org-mapping-count','ws-org-mapping-error','ws-org-mapping-recovery'])if(html.includes(`id="${id}"`))nodes['#'+id]={hidden:true,textContent:'',innerHTML:'',focus(){this.focused=true;}};
  if(html.includes('id="ws-org-mapping-target"'))nodes['#ws-org-mapping-target']={value:html.match(/<option value="([^"]+)" selected>/)?.[1]||'',disabled:false,nextElementSibling:{classList:{contains:name=>name==='ws-select'},disabled:false}};
  for(const action of ['taxonomy-mapping-save','taxonomy-mapping-back'])if(html.includes(`data-action="${action}"`))nodes[`[data-action="${action}"]`]={disabled:false,textContent:'',setAttribute(name,value){this[name]=value;}};
 },closeModal(){c.runtime.detailLoadToken++;dialog.open=false;},mountIcons(){},
 requestAPI(url,method='GET',body){const d=deferred();requests.push({...d,url,method,body});return d.promise;},
 async refresh(){refreshCount++;if(refreshFailure)throw refreshFailure;return true;},announce:value=>notices.push(value),showError:error=>errors.push(error)};
 vm.createContext(c);vm.runInContext(workspace.slice(workspace.indexOf('async function afterWorkspaceSave('),workspace.indexOf('const originalRender=')),c);vm.runInContext(source,c);
 return {c,requests,opened,nodes,dialog,errors,notices,listeners,get refreshCount(){return refreshCount;},failRefresh:error=>{refreshFailure=error;},select(value){const node=nodes['#ws-org-mapping-target'];node.value=value;listeners.change({target:{id:'ws-org-mapping-target',value}});},input(value){listeners.input({target:{id:'ws-org-mapping-query',value}});}};
}
async function manager(h,mappings=[row()]){const load=h.c.openOrganizationMappings();h.requests.at(-1).resolve({mappings,targets});await load;}
async function editor(h,p=preview()){const load=h.c.openOrganizationMappingEditor(p.id);h.requests.at(-1).resolve(p);await load;}

test('admin taxonomy entry opens alias manager and ordinary users cannot invoke it',async()=>{
 const h=setup();vm.runInContext(workspace.split('\n').find(line=>line.startsWith('function taxonomyPanel()')),h.c);
 assert.match(h.c.taxonomyPanel(),/taxonomy-mappings/);assert.match(h.c.taxonomyPanel(),/조직 매핑 관리/);
 h.c.server.user.role='member';await h.c.openOrganizationMappings();await h.c.openOrganizationMappingEditor('old');assert.equal(h.requests.length,0);
});
test('list shows source code and final destination with escaped labels and searchable results',async()=>{
 const h=setup();await manager(h,[row({name:'<img onerror="bad">',targetName:'그룹 & 하나'}),row({id:'other',name:'다른 조직',ssoCode:'OTHER',targetName:'다른 그룹'})]);
 assert.match(h.opened.at(-1).html,/&lt;img/);assert.doesNotMatch(h.opened.at(-1).html,/<img/);assert.match(h.opened.at(-1).html,/DEPT-A/);assert.match(h.opened.at(-1).html,/그룹 &amp; 하나/);
 h.input('dept-a');assert.match(h.nodes['#ws-org-mapping-list'].innerHTML,/DEPT-A/);assert.doesNotMatch(h.nodes['#ws-org-mapping-list'].innerHTML,/OTHER/);assert.equal(h.nodes['#ws-org-mapping-count'].textContent,'전체 2개 중 1개');
 h.input('없는 조직');assert.match(h.nodes['#ws-org-mapping-list'].innerHTML,/검색 결과가 없습니다/);
});
test('empty list and lookup failure have clear retry states',async()=>{
 const h=setup();await manager(h,[]);assert.match(h.opened.at(-1).html,/아직 통합한 조직이 없습니다/);
 const load=h.c.openOrganizationMappings();h.requests.at(-1).reject(Error('연결 실패'));await load;assert.match(h.opened.at(-1).html,/연결 실패/);assert.match(h.opened.at(-1).html,/taxonomy-mapping-list-reload/);
});
test('closing list or switching account discards late asynchronous replies',async()=>{
 const h=setup(),load=h.c.openOrganizationMappings();h.c.actions['taxonomy-mapping-close']();const count=h.opened.length;h.requests[0].resolve({mappings:[row()],targets});await load;assert.equal(h.opened.length,count);assert.equal(h.dialog.open,false);
 const again=h.c.openOrganizationMappings();h.c.server.user.id='another';h.requests.at(-1).resolve({mappings:[row()],targets});await again;assert.equal(h.opened.at(-1).html.includes('ws-org-mapping-list'),false);
});
test('edit loads fresh revision, requires an explicit new target and cancel writes nothing',async()=>{
 const h=setup();await editor(h);assert.equal(h.requests[0].url,'/api/taxonomy/old/organization-mapping');assert.equal(h.nodes['#ws-org-mapping-target'].value,'');assert.equal(h.nodes['[data-action="taxonomy-mapping-save"]'].disabled,true);
 assert.match(h.opened.at(-1).html,/기존 도구의 조직 분류와 SSO 원본 부서 정보는 유지/);
 await h.c.saveOrganizationMapping();assert.equal(h.requests.length,1);assert.match(h.nodes['#ws-org-mapping-error'].textContent,/다른 조직/);
 const back=h.c.actions['taxonomy-mapping-back']();assert.equal(h.requests.length,2);assert.equal(h.requests[1].method,'GET');h.requests[1].resolve({mappings:[row()],targets});await back;
 await h.c.saveOrganizationMapping();assert.equal(h.requests.length,2);assert.equal(h.requests.every(request=>request.method==='GET'),true);
});
test('save submits expected revision once and success refreshes list without conflating audit pending',async()=>{
 const h=setup();await editor(h);h.select('next');assert.equal(h.nodes['[data-action="taxonomy-mapping-save"]'].disabled,false);
 const save=h.c.saveOrganizationMapping();await h.c.saveOrganizationMapping();assert.equal(h.requests.length,2);assert.deepEqual(JSON.parse(JSON.stringify(h.requests[1].body)),{confirmed:true,targetId:'next',expectedRevision:2});assert.equal(h.nodes['#ws-org-mapping-target'].disabled,true);
 h.requests[1].resolve({ok:true,id:'old',targetId:'next',revision:3,movedUsers:3,pending:true});await tick();assert.equal(h.refreshCount,1);assert.equal(h.requests[2].url,'/api/taxonomy/organization-mappings');h.requests[2].resolve({mappings:[row({targetId:'next',targetName:'새 그룹',revision:3})],targets});await save;
 assert.match(h.opened.at(-1).html,/새 그룹/);assert.equal(h.notices.length,1);
});
test('pending preview locks the same destination and unfinished deletion blocks saving',async()=>{
 const h=setup();await editor(h,preview({pending:true,lockedTargetId:'next',targetId:'next',targetName:'새 그룹'}));assert.equal(h.nodes['#ws-org-mapping-target'].value,'next');assert.equal(h.nodes['#ws-org-mapping-target'].disabled,true);assert.equal(h.nodes['[data-action="taxonomy-mapping-save"]'].textContent,'변경 마무리');
 await editor(h,preview({blocked:true,reason:'삭제를 먼저 마무리해 주세요.'}));h.select('next');await h.c.saveOrganizationMapping();assert.equal(h.requests.length,2);assert.equal(h.nodes['[data-action="taxonomy-mapping-save"]'].disabled,true);assert.match(h.opened.at(-1).html,/삭제를 먼저/);
});
test('uncertain or temporary failure locks target for identical retry and exposes status reload',async()=>{
 for(const failure of [{uncertain:true},{status:503}]){
  const h=setup();await editor(h);h.select('next');const save=h.c.saveOrganizationMapping();h.requests[1].reject(Object.assign(Error('일시 오류'),failure));await save;
  assert.equal(h.nodes['#ws-org-mapping-target'].disabled,true);assert.equal(h.nodes['#ws-org-mapping-recovery'].hidden,false);h.nodes['#ws-org-mapping-target'].value='first';
  const retry=h.c.saveOrganizationMapping();assert.deepEqual(JSON.parse(JSON.stringify(h.requests[2].body)),{confirmed:true,targetId:'next',expectedRevision:2});h.requests[2].reject(Object.assign(Error('계속 처리 중'),{status:503}));await retry;
 }
});
test('stale write requires a fresh preview and cannot resubmit or overwrite another admin',async()=>{
 const h=setup();await editor(h);h.select('next');const save=h.c.saveOrganizationMapping();h.requests[1].reject(Object.assign(Error('다른 관리자가 변경했습니다.'),{status:409}));await save;
 assert.equal(h.nodes['[data-action="taxonomy-mapping-save"]'].disabled,true);await h.c.saveOrganizationMapping();assert.equal(h.requests.length,2);
 const reload=h.c.actions['taxonomy-mapping-reload']();h.requests[2].resolve(preview({revision:3}));await reload;assert.equal(h.nodes['#ws-org-mapping-target'].value,'');
});
test('save finishing after dialog close refreshes data without reopening any modal',async()=>{
 const h=setup();await editor(h);h.select('next');const save=h.c.saveOrganizationMapping();h.c.closeModal();const count=h.opened.length;h.requests[1].resolve({ok:true,id:'old',targetId:'next',revision:3,movedUsers:3,pending:false});await save;
 assert.equal(h.refreshCount,1);assert.equal(h.opened.length,count);assert.equal(h.dialog.open,false);assert.equal(h.requests.length,2);
});
test('confirmed save followed by failed refresh is not offered as a second write',async()=>{
 const h=setup();await editor(h);h.select('next');h.failRefresh(Error('읽기 실패'));const save=h.c.saveOrganizationMapping();h.requests[1].resolve({ok:true,id:'old',targetId:'next',revision:3,movedUsers:3,pending:false});await save;
 assert.equal(h.errors.length,1);assert.equal(h.errors[0].saved,true);await h.c.saveOrganizationMapping();assert.equal(h.requests.length,2);
});
test('fresh editor rejects malformed preview and ignores responses after role changes',async()=>{
 const h=setup();await editor(h,preview({revision:'2'}));assert.match(h.opened.at(-1).html,/확인하지 못했습니다/);assert.match(h.opened.at(-1).html,/taxonomy-mapping-reload/);
 const load=h.c.openOrganizationMappingEditor('old');h.c.server.user.role='member';const count=h.opened.length;h.requests.at(-1).resolve(preview());await load;assert.equal(h.opened.length,count);
});
