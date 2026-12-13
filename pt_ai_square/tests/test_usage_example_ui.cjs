const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../static/app.js'),'utf8');
const segment=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to,source.indexOf(from)));
const example='지난 주 메모를 요약해 줘.\n</textarea><img src=x onerror=alert(1)> & "완료"';

function setup(){
 const x={id:1,name:'주간 보고서',type:'Skill',platform:'Claude',access:'approved',usageExample:example,
  workflow:{steps:[{title:'단계 제목'}]},owner:'담당자',org:'기술팀',active:1,versions:[{n:1}],desc:'요약합니다.'};
 let html='';
 const c={runtime:{},actions:{},state:{liked:new Set()},server:{user:{role:'admin'}},organizations:[],getItem:()=>x,
  icon:()=>'',num:String,button:()=>'',tagChips:()=>'',options:()=>'',workTagField:()=>'',Core:{normalizeTags:()=>[]},
  toolInstallationIdentity:()=>({kind:'skill',name:'weekly-report'}),openModal:(_title,_label,body)=>{html=body;},
  $:()=>({open:true}),navigator:{},announce(message){c.message=message;}};
 vm.createContext(c);
 vm.runInContext([
  source.match(/^const esc=.*$/m)[0],
  segment('function usageExampleField(','function requestAccess('),
  segment('function freshDraft(','async function publish('),
  source.match(/^function editTool\(id\).*$/m)[0],
  segment('async function copyDetailText(', "actions['copy-tool-link'] ="),
 ].join('\n'),c);
 return {c,x,get html(){return html;}};
}
test('real intro prefers saved prompt, escapes it, keeps old fallback and protects restricted details',()=>{
 const h=setup();h.c.detail(1);
 assert.match(h.html,/AI 사용 예시/);assert.match(h.html,/data-action="copy-usage-example"/);
 assert.match(h.html,/&lt;\/textarea&gt;&lt;img/);assert.doesNotMatch(h.html,/<img|단계 제목/);
 h.x.access='none';h.c.detail(1);assert.doesNotMatch(h.html,/지난 주|단계 제목|copy-usage-example/);
 h.x.access='approved';h.x.usageExample='';h.c.detail(1);assert.match(h.html,/단계 제목/);
 delete h.x.workflow;delete h.x.usageExample;h.c.detail(1);
 assert.match(h.html,/\/weekly-report 사용하려면/);assert.doesNotMatch(h.html,/copy-usage-example/);
});
test('registration, new version, preview and edit forms use current metadata and escape textarea contents',()=>{
 const h=setup();h.c.register();assert.match(h.html,/name="usageExample" maxlength="500"/);assert.doesNotMatch(h.html,/지난 주/);
 h.c.register(1);assert.equal(h.c.runtime.draft.usageExample,example);assert.match(h.html,/&lt;img/);
 h.c.runtime.step=3;h.c.wizard();assert.match(h.html,/AI 사용 예시/);assert.doesNotMatch(h.html,/copy-usage-example|<img/);
 h.c.editTool(1);assert.match(h.html,/name="usageExample" maxlength="500"/);assert.match(h.html,/&lt;img/);assert.doesNotMatch(h.html,/<img/);
 h.x.usageExample='';h.c.register(1);assert.equal(h.c.runtime.draft.usageExample,'');
});
test('copy uses the entire plain prompt, with manual selection on denied clipboard access',async()=>{
 const {c}=setup(),code={textContent:example,isConnected:true},button={closest:()=>({querySelector:()=>code})};
 let copied,selected;
 c.navigator.clipboard={writeText:async value=>{copied=value;}};
 await c.actions['copy-usage-example'](button);
 assert.equal(copied,example);assert.match(c.message,/사용 예시를 복사/);
 c.navigator.clipboard.writeText=async()=>{throw Error('Denied');};
 c.document={createRange:()=>({selectNodeContents:node=>{selected=node;}}),execCommand:()=>false};
 c.window={getSelection:()=>({removeAllRanges(){},addRange(){}})};
 await c.actions['copy-usage-example'](button);
 assert.equal(selected,code);assert.match(c.message,/Ctrl\+C/);
});
