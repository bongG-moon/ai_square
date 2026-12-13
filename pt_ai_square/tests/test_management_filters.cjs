const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../frontend/frontend_workspace.js'),'utf8');
const recommendations=fs.readFileSync(path.join(__dirname,'../frontend/frontend_recommendations.js'),'utf8');
const identitySource=fs.readFileSync(path.join(__dirname,'../frontend/frontend_skill_identity.js'),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function tool(id,extra={}){
 return {id,name:`기능 ${id}`,desc:'일반 업무',type:'Skill',org:'기술팀',owner:'지원 담당',ownerId:'owner',registrantName:'김 하늘',category:'공통 업무',workTags:[],active:1,access:'approved',icon:'file-text',comments:[],recommendationBadge:{active:false,status:'none'},...extra};
}
function setup(rows=Array.from({length:11},(_,i)=>tool(i+1))){
 const workspace={innerHTML:''},listeners={},handlers={};
 const c={work:{tab:'tools',scope:'all',toolsPage:1,toolsPageSize:10},state:{route:'admin',page:4},server:{user:{id:'admin',role:'admin'}},items:rows,requests:[],actions:{},workspace,
  organizations:[{id:'tech',name:'기술팀',enabled:true},{id:'ops',name:'운영팀',enabled:true},{id:'old',name:'이전 조직',enabled:false}],
  esc:escape,icon:name=>`<svg data-icon="${name}"></svg>`,num:String,
  button:(action,label,css='',attrs='')=>`<button class="${css}" data-action="${action}" ${attrs}>${label}</button>`,
  badge:label=>`<span class="ws-badge">${escape(label)}</span>`,blank:(icon,title,body)=>`<div class="ws-empty">${escape(title)} ${escape(body)}</div>`,
  mountIcons(){},enhanceSelects(){},closePicker(){},$:()=>null,root:{addEventListener:(event,listener)=>{
   (handlers[event]??=[]).push(listener);listeners[event]=value=>handlers[event].forEach(handler=>handler(value));
  }},
 };
 vm.createContext(c);
 vm.runInContext(identitySource.slice(identitySource.indexOf('function toolInstallationIdentity('),identitySource.indexOf('function installedSkillNameHTML(')),c);
 const controls=recommendations.slice(recommendations.indexOf('function recommendationAdminControl('),recommendations.indexOf('let recommendationEditor='));
 vm.runInContext(controls,c);
 const start=source.indexOf('function managementItems('),end=source.indexOf('function taxonomyPanel(',start);
 assert.ok(start>=0&&end>start,'load actual management renderer and delegated filter actions');
 vm.runInContext(source.slice(start,end),c);
 const submitRegistration=source.split(/\r?\n/).find(line=>line.trim()==="root.addEventListener('submit',submitAdminToolsFilters,true);");
 assert.ok(submitRegistration,'load the actual filter submit registration after the existing workspace-save listener');
 vm.runInContext(submitRegistration,c);
 assert.equal(typeof c.adminToolsFilters,'function');
 assert.equal(typeof c.adminToolMatches,'function');
 assert.equal(typeof c.applyAdminToolsFilters,'function');
 assert.equal(typeof c.actions['admin-tools-reset'],'function');
 const render=()=>{c.renderWorkspace();return workspace.innerHTML;};
 return {c,render,workspace,listeners};
}
function rowIds(html){
 return [...html.matchAll(/<article class="ws-row">([\s\S]*?)<\/article>/g)].map(([,row])=>Number(row.match(/data-action="edit-tool"[^>]*data-id="(\d+)"/)[1]));
}
function form(values={}){
 const elements=Object.fromEntries(Object.entries({query:'',org:'',type:'',visibility:'',...values}).map(([key,value])=>[key,{name:key,id:`ws-admin-tools-${key}`,value}]));
 elements.namedItem=name=>elements[name];
 const node={id:'ws-admin-tools-filter',elements};
 for(const field of Object.values(elements))if(field&&typeof field==='object'){
  field.form=node;field.closest=selector=>selector==='#ws-admin-tools-filter'?node:null;
 }
 return node;
}
function submit(h,values){
 let prevented=false;
 h.listeners.submit({target:form(values),preventDefault(){prevented=true;},stopImmediatePropagation(){}});
 assert.equal(prevented,true,'filter form submission stays on the management page');
 return h.workspace.innerHTML;
}
const matches=(h,rows=h.c.items)=>Array.from(h.c.adminToolMatches(rows),row=>row.id);

test('admin filters initialize without changing the catalog state and appear only on the all-tools view',()=>{
 const h=setup();
 assert.deepEqual(plain(h.c.adminToolsFilters()),{query:'',org:'',type:'',visibility:''});
 assert.match(h.render(),/<form\b[^>]*id="ws-admin-tools-filter"/);
 assert.equal(h.c.state.page,4);
 for(const tab of ['trash']){
  h.c.work.tab=tab;assert.doesNotMatch(h.render(),/id="ws-admin-tools-filter"/);
 }
 h.c.work.tab='tools';h.c.state.route='manage';
 assert.doesNotMatch(h.render(),/id="ws-admin-tools-filter"/);
});

test('search combines normalized terms across tool names and people using AND semantics',()=>{
 const h=setup([
  tool(1,{name:'REPORT Builder',owner:'Lee AX'}),
  tool(2,{name:'Report summary',owner:'Park',registrantName:'박지민'}),
  tool(3,{name:'회의 정리',owner:'Lee AX'}),
 ]);
 const html=submit(h,{query:'  ＲＥＰＯＲＴ   lee  '});
 assert.deepEqual(rowIds(html),[1]);
 assert.deepEqual(plain(h.c.work.toolsFilters),{query:'ＲＥＰＯＲＴ   lee',org:'',type:'',visibility:''},'keep readable internal query spacing');
 assert.equal(h.c.state.page,4);
 submit(h,{query:'김하늘'});assert.deepEqual(rowIds(h.workspace.innerHTML),[1,3],'registrant names accept compact Korean spacing');
 submit(h,{query:'REPORT absent'});assert.deepEqual(rowIds(h.workspace.innerHTML),[],'every query term is required');
});

test('every administrative search field is searchable and literal metacharacters are not a regular expression',()=>{
 const fields=[['name','제목표식'],['desc','소개표식'],['registrantName','등록표식'],['owner','담당표식'],['ownerId','person-token'],['org','조직표식'],['type','MCP/Tool'],['category','분야표식'],['workTags',['업무표식']],['packageId','package-token']];
 const rows=fields.map(([field,value],i)=>tool(i+1,{[field]:value}));
 const h=setup(rows);
 for(const [index,[field,value]] of fields.entries()){
  const query=Array.isArray(value)?value[0]:value;
  submit(h,{query});assert.deepEqual(rowIds(h.workspace.innerHTML),[index+1],`search ${field}`);
 }
 submit(h,{query:'.*'});assert.deepEqual(rowIds(h.workspace.innerHTML),[]);
});

test('org, type and visibility combine with the query before pagination',()=>{
 const h=setup([
  tool(1,{name:'보고 도구',org:'기술팀',type:'MCP/Tool',approval:true}),
  tool(2,{name:'보고 도구',org:'운영팀',type:'MCP/Tool',approval:true}),
  tool(3,{name:'보고 도구',org:'기술팀',type:'Skill',approval:true}),
  tool(4,{name:'보고 도구',org:'기술팀',type:'MCP/Tool',approval:false}),
  tool(5,{name:'다른 기능',org:'기술팀',type:'MCP/Tool',approval:true}),
 ]);
 submit(h,{query:'보고',org:'기술팀',type:'MCP/Tool',visibility:'approval'});
 assert.deepEqual(rowIds(h.workspace.innerHTML),[1]);
 submit(h,{org:'기술팀',type:'MCP/Tool',visibility:'public'});assert.deepEqual(rowIds(h.workspace.innerHTML),[4]);
 for(const type of ['Skill','MCP/Tool','플러그인/하네스']){
  const specific=setup([tool(1,{type})]);submit(specific,{type});assert.deepEqual(rowIds(specific.workspace.innerHTML),[1]);
 }
});

test('installation-name search accepts current identities and only falls back when identity is absent',()=>{
 const h=setup([
  tool(1,{active:2,installationIdentity:{kind:'skill',name:'current-skill',release:2}}),
  tool(2,{type:'MCP/Tool',active:2,installationIdentity:{kind:'mcp',name:'current-mcp',release:2}}),
  tool(3,{type:'플러그인/하네스',active:2,installationIdentity:{kind:'plugin',name:'current-plugin',release:2}}),
  tool(4,{installedSkillName:'legacy-skill'}),
  tool(5,{active:2,installedSkillName:'suppressed-legacy',installationIdentity:{kind:'skill',name:'stale-skill',release:1}}),
  tool(6,{installedSkillName:'suppressed-legacy',installationIdentity:null}),
  tool(7,{installedSkillName:'suppressed-legacy',installationIdentity:{kind:'mcp',name:'wrong-kind',release:1}}),
  tool(8,{access:'none',installationIdentity:{kind:'skill',name:'redacted-name',release:1}}),
 ]);
 for(const [query,id] of [['CURRENT-SKILL',1],['/rent-ski',1],['/LEG',4],['current-mcp',2],['current-plugin',3],['legacy-skill',4]]){
  submit(h,{query});assert.deepEqual(rowIds(h.workspace.innerHTML),[id]);
 }
 for(const query of ['stale-skill','wrong-kind','suppressed-legacy','redacted-name','/redacted','/','/current-mcp']){
  submit(h,{query});assert.deepEqual(rowIds(h.workspace.innerHTML),[],query);
 }
});

test('admin supports Korean initials, mixed text and literal punctuation in active filters',()=>{
 const h=setup([tool(1,{name:'주간 보고서',registrantName:'최한결'}),tool(2,{name:'주간 보고서',org:'운영팀'}),tool(3,{name:'영업 현황'})]);
 for(const query of ['ㅈㄱㅂㄱㅅ','ᄌᄀᄇᄀᄉ','주간ㅂㄱㅅ','ㅈㄱ ㅂㄱㅅ']){
  submit(h,{query,org:'기술팀'});assert.deepEqual(rowIds(h.workspace.innerHTML),[1]);
 }
 submit(h,{query:'ㅊㅎㄱ'});assert.deepEqual(rowIds(h.workspace.innerHTML),[1]);
 submit(h,{query:'ㅂㄱㅅ ㅈㄱ'});assert.deepEqual(rowIds(h.workspace.innerHTML),[],'spaced initials form one ordered phrase');
 submit(h,{query:'ㅈ.+'});assert.deepEqual(rowIds(h.workspace.innerHTML),[]);
});

test('filtering includes matches beyond the unfiltered first page and page actions obey filtered bounds',()=>{
 const rows=Array.from({length:51},(_,i)=>tool(i+1,{org:i<30?'운영팀':'기술팀'}));
 const h=setup(rows);h.c.work.toolsPage=5;
 submit(h,{org:'기술팀'});
 assert.equal(h.c.work.toolsPage,1);assert.deepEqual(rowIds(h.workspace.innerHTML),[31,32,33,34,35,36,37,38,39,40]);
 h.c.actions['admin-tools-page']({dataset:{page:'3'}});assert.deepEqual(rowIds(h.workspace.innerHTML),[51]);
 h.c.actions['admin-tools-page']({dataset:{page:'4'}});assert.equal(h.c.work.toolsPage,3,'unfiltered inventory cannot authorize a fourth filtered page');
 assert.deepEqual(rowIds(h.workspace.innerHTML),[51]);assert.equal(h.c.state.page,4);
 h.c.items[50].deleted=true;h.render();
 assert.equal(h.c.work.toolsPage,2);assert.deepEqual(rowIds(h.workspace.innerHTML),[41,42,43,44,45,46,47,48,49,50]);
});

test('applied conditions survive refresh and page-size changes while ordinary select changes stay draft',()=>{
 const h=setup(Array.from({length:31},(_,i)=>tool(i+1,{org:i<30?'기술팀':'운영팀'})));
 submit(h,{org:'기술팀'});h.c.actions['admin-tools-page']({dataset:{page:'2'}});
 h.listeners.change({target:{id:'ws-admin-tools-org',value:'운영팀'}});
 assert.deepEqual(plain(h.c.work.toolsFilters),{query:'',org:'기술팀',type:'',visibility:''});
 assert.equal(h.c.work.toolsPage,2);
 assert.deepEqual(rowIds(h.render()),[11,12,13,14,15,16,17,18,19,20]);
 h.c.changeAdminToolsPageSize('25');
 assert.equal(h.c.work.toolsPage,1);assert.equal(h.c.work.toolsPageSize,25);
 assert.equal(rowIds(h.workspace.innerHTML).length,25);assert.equal(h.c.work.toolsFilters.org,'기술팀');
});

test('typed and selected drafts survive rerenders and tab changes without affecting results before submit',()=>{
 const h=setup(Array.from({length:21},(_,i)=>tool(i+1,{org:i<20?'기술팀':'운영팀'})));
 submit(h,{org:'기술팀'});h.c.actions['admin-tools-page']({dataset:{page:'2'}});
 const draft=form({query:'  보관할 입력  ',org:'운영팀',type:'MCP/Tool',visibility:'approval'});
 h.listeners.input({target:draft.elements.query});
 for(const name of ['org','type','visibility'])h.listeners.change({target:draft.elements[name]});
 assert.deepEqual(plain(h.c.work.toolsFilters),{query:'',org:'기술팀',type:'',visibility:''});
 assert.deepEqual(plain(h.c.work.toolsFilterDraft),{query:'  보관할 입력  ',org:'운영팀',type:'MCP/Tool',visibility:'approval'});
 const html=h.render();
 assert.deepEqual(rowIds(html),[11,12,13,14,15,16,17,18,19,20]);
 assert.match(html,/value="  보관할 입력  "/);
 for(const value of ['운영팀','MCP/Tool','approval'])assert.ok(html.includes(`value="${value}" selected`));
 h.c.work.tab='trash';h.render();h.c.work.tab='tools';
 assert.match(h.render(),/value="  보관할 입력  "/);assert.equal(h.c.work.toolsPage,2);
 h.listeners.submit({target:draft,preventDefault(){},stopImmediatePropagation(){}});
 assert.equal(h.c.work.toolsPage,1);assert.equal(h.c.work.toolsFilters.query,'보관할 입력');
 assert.deepEqual(rowIds(h.workspace.innerHTML),[]);
 h.c.actions['admin-tools-reset']();
 assert.deepEqual(plain(h.c.work.toolsFilterDraft),{query:'',org:'',type:'',visibility:''});
});

test('no matches has a filter-specific empty state and reset clears every condition without changing page size',()=>{
 const h=setup(Array.from({length:31},(_,i)=>tool(i+1)));h.c.work.toolsPageSize=25;
 const html=submit(h,{query:'없는 기능',org:'기술팀',type:'Skill',visibility:'approval'});
 assert.deepEqual(rowIds(html),[]);assert.equal(h.c.work.toolsPage,1);
 assert.match(html,/ws-empty/);assert.match(html,/검색|조건/);assert.doesNotMatch(html,/아직 등록한 기능이 없습니다/);
 assert.match(html,/data-action="admin-tools-reset"/);
 h.c.actions['admin-tools-reset']();
 assert.deepEqual(plain(h.c.work.toolsFilters),{query:'',org:'',type:'',visibility:''});
 assert.equal(h.c.work.toolsPage,1);assert.equal(h.c.work.toolsPageSize,25);assert.equal(h.c.state.page,4);
 assert.deepEqual(rowIds(h.workspace.innerHTML),Array.from({length:25},(_,i)=>i+1));
 const empty=setup([]);assert.match(empty.render(),/아직 등록한 기능이 없습니다/);
});

test('unsupported select values are rejected without changing the applied conditions or page',()=>{
 const h=setup([tool(1)]);
 submit(h,{query:'일반 업무',org:'기술팀'});const before=plain(h.c.work.toolsFilters);
 for(const values of [{type:'script'},{visibility:'private'}]){
  submit(h,{query:'새 조건',...values});assert.deepEqual(plain(h.c.work.toolsFilters),before);
  assert.deepEqual(rowIds(h.workspace.innerHTML),[1]);
 }
});

test('inactive and original organizations remain filterable and rendered inputs escape user and organization text',()=>{
 const original='이전 & "<조직>';
 const h=setup([tool(1,{org:original}),tool(2,{org:'이전 조직'})]);
 const initial=h.render();
 assert.match(initial,new RegExp(`value="${escape(original)}"`));
 assert.match(initial,/value="이전 조직"/);
 submit(h,{org:original});assert.deepEqual(rowIds(h.workspace.innerHTML),[1]);
 assert.equal(h.c.work.toolsFilters.org,original);
 const attack='"><img src=x onerror=alert(1)>';
 submit(h,{query:attack,org:original});
 assert.ok(h.workspace.innerHTML.includes(`value="${escape(attack)}"`));
 assert.doesNotMatch(h.workspace.innerHTML,/<img\b|<조직>/);
});

test('an organization condition remains visible when refreshing removes its final matching record',()=>{
 const h=setup([tool(1,{org:'사라진 조직'}),tool(2,{org:'운영팀'})]);
 submit(h,{org:'사라진 조직'});h.c.items[0].deleted=true;
 const html=h.render();assert.deepEqual(rowIds(html),[]);
 assert.equal(h.c.work.toolsFilters.org,'사라진 조직');
 assert.match(html,/value="사라진 조직" selected/);
 h.c.actions['admin-tools-reset']();assert.deepEqual(rowIds(h.workspace.innerHTML),[2]);
});

test('filtering preserves item order and never mutates source records',()=>{
 const rows=[tool(3,{name:'동일',org:'운영팀'}),tool(1,{name:'동일'}),tool(2,{name:'동일'})];
 const before=plain(rows);
 function freeze(value){if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;}
 freeze(rows);const h=setup(rows);
 submit(h,{query:'동일',org:'기술팀'});
 assert.deepEqual(matches(h),[1,2]);assert.deepEqual(rowIds(h.workspace.innerHTML),[1,2]);assert.deepEqual(plain(rows),before);
});

test('apply and reset refuse non-admin and other tabs, and unrelated forms are untouched',()=>{
 for(const change of [c=>{c.state.route='manage';},c=>{c.work.tab='trash';},c=>{c.server.user.role='member';}]){
  const h=setup();h.c.work.toolsFilters={query:'기존',org:'기술팀',type:'Skill',visibility:'public'};h.c.work.toolsPage=2;
  change(h.c);const before=plain(h.c.work);
  h.c.applyAdminToolsFilters(form({query:'새 검색'}));h.c.actions['admin-tools-reset']();
  assert.deepEqual(plain(h.c.work),before);
 }
 const h=setup();let prevented=false,stopped=false;const before=plain(h.c.work);
 h.listeners.submit({target:{id:'other-form'},preventDefault(){prevented=true;},stopImmediatePropagation(){stopped=true;}});
 assert.equal(prevented,false);assert.equal(stopped,false);assert.deepEqual(plain(h.c.work),before);
});
