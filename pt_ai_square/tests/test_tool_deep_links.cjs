const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {test}=require('node:test');
const read=name=>fs.readFileSync(path.join(__dirname,'../frontend',name),'utf8');
const source=read('frontend_tool_links.js'),api=read('frontend_api.js'),workspace=read('frontend_workspace.js');
const bootstrapRefresh=api.slice(api.indexOf('async function refresh('),api.indexOf('async function mutate('));
const detailFlow=workspace.slice(workspace.indexOf('function toolSubscriptionLabel('),workspace.indexOf('function renderDetailViews('))+
 workspace.slice(workspace.indexOf("detail=async function(id,tab='intro'){"),workspace.indexOf('// Mutations belong to one account/tool'));
const ax=read('frontend_ax_workspace.js'),axStartup=ax.slice(0,ax.indexOf('async function loadAxWorkspace('));
const tick=()=>new Promise(setImmediate);
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
const item={id:7,name:'원래 도구',likes:0,liked:false,revision:1,comments:[],versions:[],approval:false,access:'approved'};
const bootstrap=(overrides={})=>({items:[{...item}],user:{id:'viewer',name:'사용자',org:'공통'},authMode:'sso',csrf:'existing-csrf',organizations:[],requests:[],policy:{},audit:[],...overrides});
function setup(search='',{withAx=false,dialogOpen=false}={}){
 const requests=[],opened=[],views=[],items=[],session={},demo={},logout={},dialog={open:dialogOpen},confirm={open:false};
 const inert={insertAdjacentHTML(){},nextElementSibling:null};
 const context={URLSearchParams,location:{search},runtime:{detailLoadToken:0},state:{route:'home'},server:{user:{}},
  items,organizations:[],requests:[],policy:{},audit:[],activeDetailView:null,actions:{},
  $:selector=>selector==='#sq-dialog'?dialog:selector==='#sq-confirm'?confirm:selector==='#sq-session'?session:selector==='.sq-demo'?demo:selector==='[data-action=logout]'?logout:selector==='.sq-detail-top .sq-row-actions'||selector==='#sq-dialog-body .sq-tabs'?inert:null,
  getItem:id=>items.find(row=>row.id===Number(id)),render(){},mountIcons(){},enhanceSelects(){},renderDetailViews(){},deploymentLinks(){},
  button:()=>'',icon:()=>'',blank:()=>'',esc:String,dated:String,badge:String,options:()=>'',
  invalidateDetailLoad(){return ++context.runtime.detailLoadToken;},
  openModal(title){context.runtime.detailLoadToken++;dialog.open=true;opened.push(title);},
  navigate(route){context.runtime.detailLoadToken++;context.state.route=route;},
  originalDetail(id,tab){context.runtime.detailId=id;context.runtime.detailTab=tab;context.openModal(context.getItem(id).name);},
  lockedDetail(){context.openModal('조회 권한이 필요합니다.');},recordDetailView:row=>views.push(row.id),
  requestAPI(url,method='GET',body){const pending=deferred();requests.push({...pending,url,method,body});return pending.promise;},
 };
 context.actions['ax-workspace']=async()=>context.navigate('ax');
 vm.createContext(context);vm.runInContext(bootstrapRefresh+'\n'+detailFlow+'\n'+(withAx?axStartup:'')+'\n'+source,context);
 return {context,requests,opened,views,items,dialog,confirm,
  start:()=>context.refresh().then(context.openInitialToolLink)};
}

test('a store link waits for bootstrap and uses authenticated detail for each allowed tab',async()=>{
 for(const tab of [undefined,'intro','versions','comments']){
  const h=setup('?tool=7'+(tab?'&tab='+tab:'')),pending=h.start();
  assert.deepEqual(h.requests.map(row=>row.url),['/api/bootstrap']);assert.deepEqual(h.opened,[]);
  h.requests.shift().resolve(bootstrap());await tick();
  assert.equal(h.requests[0].url,'/api/tools/7');assert.equal(h.requests[0].method,'GET');
  h.requests.shift().resolve({...item,name:'서버에서 다시 확인한 도구'});
  assert.equal(await pending,true);assert.deepEqual(h.opened,['서버에서 다시 확인한 도구']);
  assert.equal(h.context.runtime.detailTab,tab||'intro');assert.deepEqual(h.views,[7]);
 }
});

test('tool identifiers and tabs reject malformed, unsafe and ambiguous query values',async()=>{
 for(const search of ['', '?tool=0','?tool=-7','?tool=07','?tool=7.0','?tool=7e0','?tool=%2B7','?tool=%207','?tool=Infinity','?tool=9007199254740992','?tool=7&tool=8','?tool=7&tool=7','?tool=7&tab=','?tool=7&tab=connect','?tool=7&tab=<script>','?tool=7&tab=versions&tab=comments']){
  const h=setup(search),pending=h.start();h.requests.shift().resolve(bootstrap());
  assert.equal(await pending,false,search);assert.deepEqual(h.opened,[],search);assert.equal(h.requests.length,0,search);
 }
 const h=setup('?tool=9007199254740991');
 assert.equal(h.context.initialToolLink('?tool=9007199254740991').id,Number.MAX_SAFE_INTEGER);
});

test('normal refreshes and repeated startup callbacks never reopen a consumed tool link',async()=>{
 const h=setup('?tool=7&tab=versions'),pending=h.start();h.requests.shift().resolve(bootstrap());await tick();
 h.requests.shift().resolve(item);await pending;
 h.dialog.open=false;h.context.navigate('browse');
 const refresh=h.context.refresh();h.requests.shift().resolve(bootstrap());await refresh;
 assert.equal(await h.context.openInitialToolLink(true),false);
 assert.deepEqual(h.opened,['원래 도구']);assert.equal(h.requests.length,0);assert.equal(h.context.state.route,'browse');
});

test('navigation and dialogs chosen while bootstrap loads win over the tool link',async()=>{
 for(const action of ['navigate','return-home','dialog','dismiss-dialog','confirmation']){
  const h=setup('?tool=7'),pending=h.start();
  if(action==='navigate'||action==='return-home'){h.context.navigate('browse');if(action==='return-home')h.context.navigate('home');}
  else if(action==='confirmation')h.confirm.open=true;
  else {h.context.openModal('사용자가 연 창');if(action==='dismiss-dialog'){h.dialog.open=false;h.context.runtime.detailLoadToken++;}}
  h.requests.shift().resolve(bootstrap());assert.equal(await pending,false,action);assert.equal(h.requests.length,0,action);
  assert.deepEqual(h.opened,action==='dialog'||action==='dismiss-dialog'?['사용자가 연 창']:[],action);
 }
 const h=setup('?tool=7',{dialogOpen:true}),pending=h.start();h.requests.shift().resolve(bootstrap());
 assert.equal(await pending,false);assert.equal(h.dialog.open,true);assert.equal(h.requests.length,0);
});

test('the existing AX landing query keeps priority over a tool query',async()=>{
 const h=setup('?view=ax&tool=7&tab=comments',{withAx:true}),pending=h.start();
 h.requests.shift().resolve(bootstrap());assert.equal(await pending,false);
 assert.equal(h.context.state.route,'ax');assert.deepEqual(h.opened,[]);assert.equal(h.requests.length,0);
});

test('restricted links use the existing access prompt without exposing comments or versions',async()=>{
 const h=setup('?tool=7&tab=comments'),pending=h.start();h.requests.shift().resolve(bootstrap());await tick();
 h.requests.shift().reject(Object.assign(Error('Forbidden'),{status:403}));await tick();
 assert.equal(h.requests[0].url,'/api/bootstrap');
 h.requests.shift().resolve(bootstrap({items:[{...item,approval:true,access:'none'}]}));
 assert.equal(await pending,false);assert.deepEqual(h.opened,['조회 권한이 필요합니다.']);
 assert.deepEqual(h.views,[]);assert.equal(h.requests.length,0);
});

test('deleted or missing tools use the existing detail failure without fabricated item state',async()=>{
 const h=setup('?tool=8'),pending=h.start();h.requests.shift().resolve(bootstrap());
 await assert.rejects(pending,/삭제되었거나/);assert.deepEqual(h.opened,[]);assert.equal(h.items.length,1);
 assert.equal(h.requests.length,0);assert.deepEqual(h.views,[]);
});

test('failed or superseded initial bootstrap never opens a detail from stale data',async()=>{
 const failed=setup('?tool=7'),failure=Error('authentication failed'),loading=failed.start();
 failed.requests.shift().reject(failure);await assert.rejects(loading,error=>error===failure);
 assert.deepEqual(failed.opened,[]);assert.equal(failed.requests.length,0);
 const h=setup('?tool=7'),older=h.start(),newer=h.context.refresh();
 h.requests.shift().resolve(bootstrap());assert.equal(await older,false);assert.equal(h.requests.length,1);
 h.requests.shift().resolve(bootstrap());await newer;assert.deepEqual(h.opened,[]);assert.equal(h.requests.length,0);
});

test('a late linked detail cannot replace a newer user dialog',async()=>{
 const h=setup('?tool=7&tab=versions'),pending=h.start();h.requests.shift().resolve(bootstrap());await tick();
 h.context.openModal('새로 연 창');h.requests.shift().resolve(item);
 assert.equal(await pending,false);assert.deepEqual(h.opened,['새로 연 창']);assert.deepEqual(h.views,[]);
});

test('the served bundle has exactly one startup hook and the maintained link module last',()=>{
 const bundle=fs.readFileSync(path.join(__dirname,'../static/app.js'),'utf8').replace(/\r\n/g,'\n');
 assert.equal(bundle.split('refresh().then(openInitialToolLink).catch(showError);setInterval(').length-1,1);
 assert.equal(bundle.split('function initialToolLink(search){').length-1,1);
 assert.ok(bundle.includes(source.replace(/\r\n/g,'\n').trim()));
 assert.ok(bundle.indexOf('function initialToolLink(search){')>bundle.indexOf('function toolInstallationIdentity(item){'));
 assert.match(bundle,/return detail\(link\.id,link\.tab\);\s*}\s*\/\/ END WORKSPACE EXTENSION\s*refresh\(\)\.then\(openInitialToolLink\)/);
});
