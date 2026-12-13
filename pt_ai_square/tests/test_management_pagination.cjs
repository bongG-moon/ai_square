const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../frontend/frontend_workspace.js'),'utf8');
const recommendations=fs.readFileSync(path.join(__dirname,'../frontend/frontend_recommendations.js'),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function tool(id,extra={}){
 return {id,name:`도구 ${id}`,type:'Skill',org:'기술팀',owner:'등록자',ownerId:'owner',active:1,icon:'file-text',comments:[],recommendationBadge:{active:false,status:'none'},...extra};
}
function setup(rows=Array.from({length:11},(_,i)=>tool(i+1))){
 const workspace={innerHTML:''},listeners={};
 const c={work:{tab:'tools',scope:'all',toolsPage:1,toolsPageSize:10},state:{route:'admin',page:4},server:{user:{id:'admin',role:'admin'}},organizations:[],items:rows,requests:[],actions:{},workspace,
  esc:escape,icon:name=>`<svg data-icon="${name}"></svg>`,num:String,
  button:(action,label,css='',attrs='')=>`<button class="${css}" data-action="${action}" ${attrs}>${label}</button>`,
  badge:label=>`<span class="ws-badge">${escape(label)}</span>`,blank:(icon,title,body)=>`<div class="ws-empty">${escape(title)} ${escape(body)}</div>`,
  mountIcons(){},enhanceSelects(){},closePicker(){},$:()=>null,root:{addEventListener:(event,listener)=>{listeners[event]=listener;}},
 };
 vm.createContext(c);
 const controls=recommendations.slice(recommendations.indexOf('function recommendationAdminControl('),recommendations.indexOf('let recommendationEditor='));
 vm.runInContext(controls,c);
 const start=source.indexOf('function managementItems('),end=source.indexOf('function taxonomyPanel(',start);
 assert.ok(start>=0&&end>start,'load maintained management rendering and pagination helpers');
 vm.runInContext(source.slice(start,end),c);
 assert.equal(typeof c.actions['admin-tools-page'],'function','load the same delegated page action used by the browser');
 const render=()=>{c.renderWorkspace();return workspace.innerHTML;};
 return {c,render,workspace,listeners};
}
function rowIds(html){
 return [...html.matchAll(/<article class="ws-row">([\s\S]*?)<\/article>/g)].map(([,row])=>Number(row.match(/data-action="edit-tool"[^>]*data-id="(\d+)"/)[1]));
}

test('eleven admin tools render ten then one, preserving every tool action and the catalog page',()=>{
 const h=setup();
 assert.deepEqual(rowIds(h.render()),[1,2,3,4,5,6,7,8,9,10]);
 assert.equal(h.c.state.page,4);
 h.c.actions['admin-tools-page']({dataset:{page:'2'}});
 const html=h.workspace.innerHTML;
 assert.deepEqual(rowIds(html),[11]);
 for(const action of ['edit-tool','manage-versions','grant-users','recommendation-settings','delete-tool']){
  assert.match(html,new RegExp(`data-action="${action}"[^>]*data-id="11"`));
 }
 assert.doesNotMatch(html,/data-action="edit-tool"[^>]*data-id="1"(?:\s|>)/);
 assert.equal(h.c.work.toolsPage,2);assert.equal(h.c.state.page,4);
});

test('admin summary leaves registration to the header and exposes a direct trash button',()=>{
 const h=setup([tool(1,{name:'문서 "모음"',ownerId:'admin'})]),html=h.render();
 assert.doesNotMatch(html,/data-action="register"/);
 assert.match(html,/class="ws-summary ws-admin-summary"/);
 assert.match(html,/data-action="recommendation-settings".*data-action="delete-tool"[^>]*aria-label="문서 &quot;모음&quot; 삭제"><svg data-icon="trash-2"/);
 assert.doesNotMatch(html,/ws-row-more/);
 h.c.state.route='manage';
 const owner=h.render();
 assert.match(owner,/data-action="register"/);
 assert.match(owner,/data-action="delete-tool"/);
 assert.doesNotMatch(owner,/ws-row-more/);
});

test('rerenders retain a valid admin page and shrinking refreshed data clamps to the last page',()=>{
 const h=setup();h.c.work.toolsPage=2;
 assert.deepEqual(rowIds(h.render()),[11]);
 assert.deepEqual(rowIds(h.render()),[11],'normal refresh rerender keeps the selected page');
 h.c.items[10].deleted=true;
 assert.deepEqual(rowIds(h.render()),[1,2,3,4,5,6,7,8,9,10]);
 assert.equal(h.c.work.toolsPage,1);
 h.c.items.splice(0,h.c.items.length);
 const empty=h.render();
 assert.equal(h.c.work.toolsPage,1);assert.match(empty,/아직 등록한 기능이 없습니다/);
 assert.doesNotMatch(empty,/<article class="ws-row">/);
});

test('empty and one-page lists have valid ranges and cannot expose another page',()=>{
 for(const count of [0,1,10]){
  const h=setup(Array.from({length:count},(_,i)=>tool(i+1)));h.c.work.toolsPage=999;
  const page=plain(h.c.adminToolsPage(h.c.items));
  assert.deepEqual(page,{rows:plain(h.c.items),page:1,pageSize:10,total:count,pages:1,start:count?1:0,end:count});
  h.render();assert.equal(h.c.work.toolsPage,1);
  assert.equal(rowIds(h.workspace.innerHTML).length,count);
  const next=h.workspace.innerHTML.match(/<button[^>]*data-action="admin-tools-page"[^>]*data-page="2"[^>]*>/)?.[0];
  if(next)assert.match(next,/\bdisabled\b/);
 }
});

test('large inventories use a bounded pager and include the current and edge pages',()=>{
 const h=setup(Array.from({length:1201},(_,i)=>tool(i+1)));h.c.work.toolsPage=61;
 const page=h.c.adminToolsPage(h.c.items),html=h.c.adminToolsPagination(page);
 const buttons=[...html.matchAll(/<button[^>]*data-action="admin-tools-page"[^>]*>/g)].map(match=>match[0]);
 const pages=buttons.map(button=>Number(button.match(/data-page="(\d+)"/)[1]));
 assert.ok(buttons.length<=11,`bounded pager rendered ${buttons.length} buttons for ${page.pages} pages`);
 assert.ok(pages.includes(1));assert.ok(pages.includes(61));assert.ok(pages.includes(121));
 assert.ok(pages.every(value=>value>=1&&value<=121));
 assert.match(html,/aria-current="page"/);
 assert.deepEqual(plain(page.rows.map(row=>row.id)),[601,602,603,604,605,606,607,608,609,610]);
});

test('page actions reject malformed or out-of-range values and inactive management views',()=>{
 const h=setup();h.render();
 for(const value of ['', 'NaN','1.5','-1','0','3','Infinity','2x']){
  h.c.actions['admin-tools-page']({dataset:{page:value}});
  assert.equal(h.c.work.toolsPage,1,`rejected page ${JSON.stringify(value)}`);
 }
 for(const change of [()=>{h.c.state.route='manage';},()=>{h.c.state.route='admin';h.c.work.tab='trash';},()=>{h.c.work.tab='tools';h.c.server.user.role='member';}]){
  change();h.c.actions['admin-tools-page']({dataset:{page:'2'}});assert.equal(h.c.work.toolsPage,1);
 }
});

test('page-size changes accept only supported sizes, reset the admin page and preserve catalog state',()=>{
 const h=setup(Array.from({length:61},(_,i)=>tool(i+1)));h.c.work.toolsPage=3;h.render();
 for(const value of ['','0','5','11','100','25.5','25x','Infinity']){
  h.c.changeAdminToolsPageSize(value);assert.equal(h.c.work.toolsPageSize,10);assert.equal(h.c.work.toolsPage,3);
 }
 for(const size of [25,50,10]){
  h.c.work.toolsPage=2;h.listeners.change({target:{id:'ws-admin-tools-page-size',value:String(size)}});
  assert.equal(h.c.work.toolsPageSize,size);assert.equal(h.c.work.toolsPage,1);
  assert.equal(rowIds(h.workspace.innerHTML).length,size);assert.equal(h.c.state.page,4);
 }
 for(const change of [()=>{h.c.state.route='manage';},()=>{h.c.state.route='admin';h.c.work.tab='trash';},()=>{h.c.work.tab='tools';h.c.server.user.role='member';}]){
  change();h.c.changeAdminToolsPageSize('25');assert.equal(h.c.work.toolsPageSize,10);
 }
});

test('mine and trash lists remain complete and show no admin tool pagination',()=>{
 const h=setup(Array.from({length:31},(_,i)=>tool(i+1,{ownerId:'admin'})));h.c.work.toolsPage=3;
 h.c.state.route='manage';const mine=h.render();
 assert.equal(rowIds(mine).length,31);assert.doesNotMatch(mine,/admin-tools-page|ws-admin-tools-page-size|recommendation-settings/);
 assert.equal(h.c.work.toolsPage,3);
 h.c.state.route='admin';h.c.work.tab='trash';h.c.items.forEach(row=>row.deleted=true);
 const trash=h.render();
 assert.equal((trash.match(/data-action="restore-tool"/g)||[]).length,31);
 assert.doesNotMatch(trash,/admin-tools-page|ws-admin-tools-page-size|recommendation-settings/);
 assert.equal(h.c.work.toolsPage,3);
});
