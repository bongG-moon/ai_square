const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../ui/store.js'),'utf8');
const example='첨부한 파일에서 "<img>"가 있는 행을 표로 정리해 줘.\n합계도 보여 줘.';
const item={name:'검사 결과',active:3,access:'approved',usageExample:example};

function setup() {
  const dialog={open:true},status={hidden:true,classList:{remove(){}}},calls=[];
  const el=(tag,cls,text='')=>({tag,cls,textContent:text,isConnected:true,children:[],attributes:{},
    append(...children){this.children.push(...children);},setAttribute(key,value){this.attributes[key]=value;}});
  const selection={removeAllRanges(){this.target=null;},addRange(range){this.target=range.target;}};
  const c={el,URL,state:{baseUrl:'https://square.example',connected:true},button:(title,cls,run)=>({...el('button',cls,title),run}),
    $:id=>({'detail-dialog':dialog,'detail-feedback':status})[id],
    navigator:{clipboard:{async writeText(text){calls.push(text);}}},
    document:{createRange:()=>({selectNodeContents(node){this.target=node;}}),execCommand:()=>false},
    window:{getSelection:()=>selection}};
  vm.createContext(c);
  vm.runInContext(source.slice(source.indexOf('  function detailCopyButton('),source.indexOf('  function detailPanel(')),c);
  return {c,calls,dialog,status,selection};
}
test('usage example stays plain text, is available on intro and install, and copies the complete request',async()=>{
  const {c,calls,status}=setup();
  const card=c.usageExampleView(item,3),[heading,body]=card.children;
  assert.equal(heading.children[0].textContent,'AI 사용 예시');
  assert.equal(body.textContent,example);assert.equal(body.innerHTML,undefined);
  const copy=heading.children[1];assert.equal(copy.attributes['aria-label'],'AI 사용 예시 복사');
  await copy.run();assert.deepEqual(calls,[example]);assert.equal(status.hidden,false);assert.match(status.textContent,/복사 완료/);
  const panel=source.slice(source.indexOf('  function detailPanel('),source.indexOf('  async function detail('));
  for(const [start,end] of [['intro','connect'],['connect','versions']]){
    assert.match(panel.slice(panel.indexOf("tab === '"+start+"'"),panel.indexOf("tab === '"+end+"'")),/usageExampleView\(item, active\)/);
  }
});
test('restricted, stale, cleared and legacy detail cannot disclose a previous example',()=>{
  const {c}=setup();
  for(const access of ['pending','none','required','denied',null,undefined])assert.equal(c.usageExampleView({...item,access},3),null);
  for(const usageExample of [undefined,null,' ','',42,{}])assert.equal(c.usageExampleView({...item,usageExample},3),null);
  for(const release of [0,1,2,4,undefined,'3'])assert.equal(c.usageExampleView(item,release),null);
  assert.equal(c.usageExampleView({...item,active:undefined},undefined),null);
});
test('denied or unavailable WebView clipboard leaves only the requested text selected',async()=>{
  const {c,status,selection}=setup();
  c.navigator.clipboard.writeText=async()=>{throw Error('denied');};
  const [header,text]=c.usageExampleView(item,3).children;
  await header.children[1].run();
  assert.equal(selection.target,text);assert.match(status.textContent,/Ctrl\+C/);
  delete c.navigator.clipboard;
  const name=c.el('code','','real-skill');
  const action=c.detailCopyButton(name,'스킬명');
  await action.run();assert.equal(selection.target,name);
  c.document.execCommand=cmd=>cmd==='copy';
  await action.run();assert.equal(selection.target,null);assert.match(status.textContent,/스킬명 복사 완료/);
});
test('share only a matching numeric detail URL on the current trusted server',()=>{
  const {c}=setup();
  const result={item:{id:17},webUrl:'https://square.example/?tool=17'};
  assert.equal(c.toolShareLink(result),result.webUrl);
  for(const webUrl of ['','https://square.example/','https://square.example/path?tool=17','https://other.example/?tool=17',
      'http://square.example/?tool=17','https://square.example:8443/?tool=17','https://user@square.example/?tool=17',
      'https://square.example/?tool=17&key=extra','https://square.example/?tool=17#fragment','https://square.example/?tool=18']){
    assert.equal(c.toolShareLink({...result,webUrl}), '');
  }
  for(const id of [null,0,-1,1.5,'17',Number.MAX_SAFE_INTEGER+1])assert.equal(c.toolShareLink({...result,item:{id}}),'');
  c.state.connected=false;assert.equal(c.toolShareLink(result),'');
});
test('share manual fallback reveals the link only on denied API access and hides it on success',async()=>{
  const {c,selection}=setup(),manual={hidden:true},link=c.el('code','','https://square.example/?tool=1');
  const copy=c.detailCopyButton(link,'도구 링크',manual);
  c.navigator.clipboard.writeText=async()=>{throw Error('denied');};
  await copy.run();assert.equal(manual.hidden,false);assert.equal(selection.target,link);
  c.navigator.clipboard.writeText=async()=>{};await copy.run();assert.equal(manual.hidden,true);
});
test('a late clipboard response cannot mark a different tool as copied or change its selection',async()=>{
  const {c,status,selection}=setup();
  let reject;
  c.navigator.clipboard.writeText=()=>new Promise((_,fail)=>{reject=fail;});
  const [header,text]=c.usageExampleView(item,3).children;
  const pending=header.children[1].run();
  text.isConnected=false;reject(Error('denied'));await pending;
  assert.equal(status.hidden,true);assert.equal(selection.target,undefined);
});
test('Korean composition and Enter produce one complete search, preserving partial installation names',()=>{
  const listeners={},query={value:'ㅈㄱㅂㄱㅅ',addEventListener(event,callback){listeners[event]=callback;}};
  const requests=[];let timer;
  const c={$:()=>query,state:{generation:0},clearTimeout:()=>{timer=null;},setTimeout:fn=>{timer=fn;},
    loadTab:async tab=>{c.clearTimeout();requests.push([tab,query.value]);}};
  vm.createContext(c);
  vm.runInContext(source.slice(source.indexOf('  let debounce;'),source.indexOf("  for (const id of ['type-filter'")),c);
  listeners.input({isComposing:true});assert.equal(timer,null);
  listeners.keydown({key:'Enter',isComposing:true});assert.equal(requests.length,0);
  listeners.compositionend({});listeners.input({isComposing:false});timer();
  query.value='/wee';listeners.input({});listeners.keydown({key:'Enter',preventDefault(){}});
  assert.equal(timer,null);
  assert.deepEqual(requests,[['catalog','ㅈㄱㅂㄱㅅ'],['catalog','/wee']]);
});
