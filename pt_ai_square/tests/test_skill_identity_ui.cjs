const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../frontend/frontend_skill_identity.js'),'utf8');

function setup(){
 const inserted=[];
 const dialog={open:true};
 const row={id:7,type:'Skill',name:'회의 내용 정리',access:'approved',installedSkillName:'meeting-notes'};
 const nodes={'#sq-dialog':dialog,'#sq-dialog-body .sq-detail-hero':{insertAdjacentHTML(where,html){inserted.push({where,html});}}};
 let detailHandler=async()=>true;
 const context={server:{user:{id:'member'}},runtime:{detailId:7,detailTab:'intro'},activeDetailView:7,
  getItem:()=>row,$:selector=>nodes[selector]||null,
  esc:value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),
  detail:(...args)=>detailHandler(...args),
  card:item=>`<article><button><h3>${item.name}</h3><p class="sq-tool-summary">설명</p></button></article>`};
 vm.createContext(context);vm.runInContext(source,context);
 return {context,row,nodes,dialog,inserted,setDetail(handler){detailHandler=handler;}};
}

test('actual name appears below the description and markup in names is escaped',async()=>{
 const h=setup();h.row.installedSkillName='<img src=x onerror=alert(1)>';
 await h.context.detail(7);
 assert.equal(h.inserted.length,1);assert.equal(h.inserted[0].where,'beforeend');
 assert.match(h.inserted[0].html,/설치 스킬명/);assert.match(h.inserted[0].html,/&lt;img/);
 assert.doesNotMatch(h.inserted[0].html,/<img/);
});

test('missing or restricted identity never falls back to the display title or folder name',()=>{
 const h=setup();
 for(const changes of [{installedSkillName:''},{installedSkillName:undefined},{installedSkillName:' '},{access:'pending'},{access:undefined},{type:'MCP/Tool'}]){
  const item={...h.row,installProfile:{slug:'folder-name'},...changes};
  assert.equal(h.context.installedSkillNameHTML(item),'');
 }
});

test('late detail completions cannot append skill identity to a different account, tab or dialog',async()=>{
 for(const mutate of [h=>{h.context.server.user.id='other';},h=>{h.context.runtime.detailId=9;},h=>{h.context.runtime.detailTab='connect';},h=>{h.context.activeDetailView=null;},h=>{h.dialog.open=false;}]){
  const h=setup();let finish;h.setDetail(()=>new Promise(resolve=>{finish=resolve;}));
  const pending=h.context.detail(7);mutate(h);finish(true);await pending;
  assert.equal(h.inserted.length,0);
 }
 const h=setup();h.setDetail(async()=>false);assert.equal(await h.context.detail(7),false);assert.equal(h.inserted.length,0);
});

test('other tabs omit identity and reopening removes the previous rendered identity',async()=>{
 const h=setup();await h.context.detail(7,'connect');assert.equal(h.inserted.length,0);
 let removed=0;h.nodes['#sq-installed-skill-name']={remove(){removed++;}};
 await h.context.detail(7);assert.equal(removed,1);assert.match(h.inserted[0].html,/<code>meeting-notes<\/code>/);
});

test('all declared kinds appear below card titles with escaped, distinguishable names',()=>{
 const h=setup();
 for(const [type,kind,label] of [['Skill','skill','설치 스킬명'],['MCP/Tool','mcp','MCP 이름'],['플러그인/하네스','plugin','플러그인명']]){
  const item={...h.row,type,active:2,installationIdentity:{kind,name:'<actual-name>',release:2}};
  const html=h.context.card(item);
  assert.match(html,new RegExp(`data-kind="${kind}"`));
  assert.match(html,new RegExp(label));assert.match(html,/&lt;actual-name&gt;/);
  assert.ok(html.indexOf('</h3>')<html.indexOf('sq-tool-installation-name'));
  assert.ok(html.indexOf('sq-tool-installation-name')<html.indexOf('sq-tool-summary'));
  assert.match(h.context.installedSkillNameHTML(item),new RegExp(label));
 }
});

test('stale, mismatched and redacted identities never fall back to a legacy name',()=>{
 const h=setup();
 for(const identity of [null,{kind:'mcp',name:'wrong-kind',release:2},{kind:'skill',name:'old-release',release:1}]){
  const item={...h.row,active:2,installationIdentity:identity};
  assert.equal(h.context.toolInstallationIdentity(item),null);
  assert.match(h.context.card(item),/sq-tool-installation-name" aria-hidden="true"><\/span>/);
  assert.doesNotMatch(h.context.card(item),/wrong-kind|old-release|meeting-notes/);
 }
});
