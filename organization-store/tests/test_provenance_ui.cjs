const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../ui/store.js'),'utf8');
function setup(){
 const calls=[];
 const el=(tag,cls,text='')=>({tag,cls,text:String(text),children:[],dataset:{},attributes:{},isConnected:true,classList:{add(){}},append(...nodes){this.children.push(...nodes);},setAttribute(k,v){this.attributes[k]=v;},removeAttribute(k){delete this.attributes[k];},addEventListener(name,fn){this[name]=fn;},set textContent(value){this.text=String(value);},get textContent(){return this.text;}});
 const c={el,state:{baseUrl:'https://current.example',connectionGeneration:1,context:{workspace:'C:/업무',title:'보고서 업무'}},symbol:()=>el('span'),typeBadge:()=>el('span'),button:(text)=>el('button','',text),rpc:(action,payload,current)=>new Promise((resolve,reject)=>calls.push({action,payload,current,resolve,reject}))};vm.createContext(c);
 vm.runInContext(source.slice(source.indexOf('  function metadata('),source.indexOf('  function dated(')),c);
 vm.runInContext(source.slice(source.indexOf('  function runtimeIdentity('),source.indexOf('  function registrant(')),c);
 vm.runInContext(source.slice(source.indexOf('  function recordName('),source.indexOf('  function section(')),c);
 vm.runInContext(source.slice(source.indexOf('  function detailIntro('),source.indexOf('  function detailPanel(')),c);return {c,calls};
}
function text(n){return [n.text,...n.children.map(text)].join(' ');}
function find(n,cls){return n.cls===cls?n:n.children.map(c=>find(c,cls)).find(Boolean);}
test('tool details show the skill name from the active release below its public description',()=>{
 const {c}=setup();
 const item={name:'회의 정리',desc:'회의록을 작성합니다.',type:'Skill',active:3,access:'approved',packageId:'other-package',installProfile:{slug:'folder-only'},installedSkillName:'minutes-helper'};
 const intro=c.detailIntro(item,3);
 assert.deepEqual(intro.children.slice(0,2).map(node=>node.text),[item.name,item.desc]);
 const line=intro.children[2];
 assert.equal(line.cls,'detail-runtime-name');assert.deepEqual(line.children.map(node=>node.text),['스킬명','minutes-helper','복사']);
 assert.equal(line.children[2].attributes['aria-label'],'스킬명 복사');
 assert.equal(line.children[1].tag,'code');
 for(const [variant,release] of [[{installedSkillName:undefined},3],[{installedSkillName:' '},3],[{access:'pending'},3],[{type:'MCP/Tool'},3],[{},4]]) {
  const other=c.detailIntro({...item,...variant},release);
  assert.equal(find(other,'detail-runtime-name'),undefined);assert.equal(other.children.length,2);
 }
});

test('catalog and detail show declared Skill, MCP and plugin names for the matching active release',()=>{
 const {c}=setup();
 for(const [type,kind,label,name] of [['Skill','skill','스킬명','minutes-helper'],['MCP/Tool','mcp','MCP 이름','pt-square-manual-search'],['플러그인/하네스','plugin','플러그인명','company-reports']]){
  const item={name:'알기 쉬운 도구 설명',desc:'하는 일을 설명합니다.',type,active:2,access:'approved',installationIdentity:{kind,label,name,release:2}};
  const card=c.cardRuntimeName(item),intro=c.detailIntro(item,2),line=find(intro,'detail-runtime-name');
  assert.equal(card.children[0].tag,'code');assert.equal(card.children[0].text,name);assert.equal(card.title,`${label}: ${name}`);
  assert.deepEqual(line.children.map(node=>node.text),[label,name,'복사']);
  assert.equal(line.children[2].attributes['aria-label'],label+' 복사');
  assert.equal(c.runtimeIdentity({...item,active:3}),null);
  assert.equal(c.runtimeIdentity({...item,access:'pending'}),null);
  assert.equal(c.runtimeIdentity({...item,access:undefined}),null);
  assert.equal(c.runtimeIdentity({...item,installationIdentity:{...item.installationIdentity,kind:'other'}}),null);
 }
});

test('unknown names reserve one card line without guessing or treating metadata as markup',()=>{
 const {c}=setup();
 const item={name:'Do not use display title',type:'Skill',active:1,access:'approved',packageId:'not-a-runtime-name',installProfile:{slug:'not-the-skill-name'}};
 const empty=c.cardRuntimeName(item);assert.equal(empty.attributes['aria-hidden'],'true');assert.equal(empty.children.length,0);
 assert.equal(c.runtimeIdentity({...item,installedSkillName:'legacy-declared-name'}).name,'legacy-declared-name');
 assert.equal(c.runtimeIdentity({...item,installedSkillName:'legacy-declared-name',installationIdentity:null}),null);
 const identity={kind:'skill',label:'스킬명',name:'<img src=x onerror=alert(1)>',release:1};
 const line=c.cardRuntimeName({...item,installationIdentity:identity});
 assert.equal(line.children[0].text,identity.name);assert.equal(line.children[0].children.length,0);
 const css=fs.readFileSync(path.join(__dirname,'../ui/store.css'),'utf8');
 assert.match(css,/\.catalog-card \.card-runtime-name\{[^}]*height:18px[^}]*min-height:18px/);
 assert.match(css,/\.card-runtime-name code\{[^}]*white-space:nowrap[^}]*text-overflow:ellipsis/);
});
test('compact installed card keeps on-demand information and shows original receipt source/hash',async()=>{
 const {c,calls}=setup(),record={name:'보고서 만들기',installationId:'record-1',recordDigest:'d'.repeat(64),toolId:7,release:2,scope:'project',scopeDir:'C:/업무',target:'C:/업무/.claude/skills/report',origin:'https://original.example',sha256:'a'.repeat(64),status:'installed'};
 const before=JSON.stringify(record),card=c.recordCard(record,false),details=find(card,'record-details');
 for(const value of ['플랫폼 배포 v2','설치 정보',record.target,record.origin,record.sha256,'#7','현재 Claude 연결'])assert.ok(text(card).includes(value),value);
 assert.equal(find(card,'record-target').text,'보고서 업무');assert.equal(calls.length,0,'Listing must not read installed files');assert.equal(JSON.stringify(record),before);
 details.open=true;const toggle=details.toggle();assert.equal(calls[0].action,'installationInfo');assert.equal(calls[0].payload.recordDigest,record.recordDigest);calls.shift().resolve({skillName:'actual-skill-name',connectionVerified:false});await toggle;
 assert.match(text(details),/actual-skill-name/);await details.toggle();assert.equal(calls.length,0,'Cached bounded info is reused');
});
test('legacy records explain missing source/hash and do not invent commands or content evidence',()=>{
 const {c}=setup(),rendered=text(c.installedDetails({release:1,sha256:'invalid'}));
 assert.match(rendered,/플랫폼 주소가 없습니다/);assert.match(rendered,/파일 해시가 없습니다/);assert.doesNotMatch(rendered,/invalid|current\.example/);
 const html=fs.readFileSync(path.join(__dirname,'../ui/index.html'),'utf8');
 const {version}=JSON.parse(fs.readFileSync(path.join(__dirname,'../extension.template.json'),'utf8'));
 assert.ok(html.includes('확장 프로그램 버전 '+version+'</span>'));
});
test('late installation info from an old connection cannot add a stale skill name',async()=>{
 const {c,calls}=setup(),details=c.installedDetails({installationId:'one',recordDigest:'a'.repeat(64),release:1});details.open=true;
 const pending=details.toggle(),request=calls.shift();c.state.connectionGeneration++;assert.equal(request.current(),false);request.resolve({skillName:'old-server-skill'});await pending;assert.doesNotMatch(text(details),/old-server-skill/);
});
