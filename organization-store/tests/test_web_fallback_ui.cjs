const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../ui/store.js'),'utf8');
function setup(webUrl='https://square.example/?tool=7'){
 const calls=[],notices=[];
 const node=(tag,cls='',text='')=>({tag,cls,text,children:[],dataset:{},setAttribute(){},append(...children){this.children.push(...children);},replaceChildren(...children){this.children=children;}});
 const nodes={'detail-panel':node('section'),'detail-dialog':{open:true}},item={id:7,active:1,access:'approved',versions:[],canPublishOwnUpdate:false,comments:[]};
 const c={URL,state:{detail:{item,manifest:{},webUrl},detailPanelGeneration:0,detailGeneration:0,connectionGeneration:1,baseUrl:'https://square.example',detailTab:'intro'},
  $:id=>nodes[id],el:node,button:(text,cls,run)=>({...node('button',cls,text),run}),document:{querySelectorAll:()=>[]},revealPanel(){},
  rpc:(action,payload)=>{calls.push({action,payload});return Promise.resolve({});},section:(title,text)=>node('section','',text),
  feedback:message=>notices.push(message),installGuidance:()=>'',renderInstallation(){},renderAccess(){}};
 vm.createContext(c);vm.runInContext(source.slice(source.indexOf('  function detailWebUrl('),source.indexOf('  async function detail(')),c);
 const find=(text,root=nodes['detail-panel'])=>root.text===text?root:root.children.map(child=>find(text,child)).find(Boolean);
 return {c,calls,find,notices};
}

test('version and comment handoff buttons retain the tool and request their matching web tab',async()=>{
 const h=setup();
 for(const [tab,label] of [['versions','웹에서 배포 이력 보기'],['comments','웹에서 의견 남기기']]){
  h.c.detailPanel(tab);await h.find(label).run();const call=h.calls.pop();
  assert.equal(call.action,'host.openExternal');assert.equal(call.payload.url,`https://square.example/?tool=7&tab=${tab}`);
 }
 h.c.detailPanel('connect');await h.find('웹에서 보기').run();assert.equal(h.calls.pop().payload.url,'https://square.example/?tool=7');
});

test('tab selection preserves the supplied origin, deployment path and other query context',()=>{
 const h=setup('https://square.example:8443/company/square/?tool=7&view=browse&tab=intro#catalog');
 const url=new URL(h.c.detailWebUrl(h.c.state.detail,'comments'));
 assert.equal(url.origin,'https://square.example:8443');assert.equal(url.pathname,'/company/square/');assert.equal(url.hash,'#catalog');
 assert.equal(url.searchParams.get('view'),'browse');assert.equal(url.searchParams.get('tool'),'7');assert.deepEqual(url.searchParams.getAll('tab'),['comments']);
 assert.equal(h.c.detailWebUrl(h.c.state.detail,'intro'),h.c.state.detail.webUrl);
});

test('older homepage links and uncertain tool addresses remain unchanged',async()=>{
 for(const webUrl of ['https://square.example/','https://square.example/company/?view=browse','https://square.example/?tool=8','https://square.example/?tool=7&tool=8']){
  const h=setup(webUrl);
  for(const [tab,label] of [['versions','웹에서 배포 이력 보기'],['comments','웹에서 의견 남기기']]){
   h.c.detailPanel(tab);await h.find(label).run();assert.equal(h.calls.pop().payload.url,webUrl);
  }
 }
 const invalid=setup('invalid-address');assert.equal(invalid.c.detailWebUrl(invalid.c.state.detail,'comments'),'invalid-address');
});

test('local platform handoffs use only the explicit root homepage action and explain the unavailable tool tab',async()=>{
 for(const origin of ['http://127.0.0.1:5000','http://127.1:5000','http://2130706433:5000','http://localhost:5000','http://test.localhost:5000','http://localhost.:5000','http://[::1]:5000','http://[::ffff:127.0.0.1]:5000']){
  const h=setup(origin+'/?tool=7');
  for(const [tab,label] of [['connect','웹에서 보기'],['versions','웹에서 배포 이력 보기'],['comments','웹에서 의견 남기기']]){
   h.c.detailPanel(tab);await h.find(label).run();const call=h.calls.pop();
   assert.equal(call.action,'host.openExternal');assert.deepEqual({...call.payload},{url:new URL(origin).origin+'/',homepage:true});
   assert.equal(h.notices.at(-1),'로컬 테스트에서는 플랫폼 홈을 열어요. 웹에서 이 도구를 선택해 주세요.');
   const target=new URL(call.payload.url);assert.equal(target.pathname,'/');assert.equal(target.search,'');assert.equal(target.username,'');assert.equal(target.password,'');
  }
 }
});

test('company server links keep the exact tool and tab while host rejection cannot claim a homepage opened',async()=>{
 const h=setup('https://square.company.example:8443/deployment/?tool=7');
 for(const [tab,label] of [['connect','웹에서 보기'],['versions','웹에서 배포 이력 보기'],['comments','웹에서 의견 남기기']]){
  h.c.detailPanel(tab);await h.find(label).run();const payload=h.calls.pop().payload;
  assert.equal(payload.homepage,undefined);assert.equal(payload.url,'https://square.company.example:8443/deployment/?tool=7'+(tab==='connect'?'':`&tab=${tab}`));
 }
 assert.deepEqual(h.notices,[]);
 const local=setup('http://127.0.0.1:5000/?tool=7');local.c.rpc=async()=>{throw Error('same-port guard');};local.c.detailPanel('versions');
 await assert.rejects(local.find('웹에서 배포 이력 보기').run(),/same-port guard/);assert.deepEqual(local.notices,[]);
});
