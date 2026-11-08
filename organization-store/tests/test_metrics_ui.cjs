const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../ui/store.js'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(item={id:7,liked:false,likes:8,downloads:3,views:12,statistics:{likes:8,downloads:3,views:12}}){
 const result={item},calls=[],notices=[],rendered={cards:[],details:[]},files=[];
 const metric=target=>({replaceWith:value=>rendered[target].push(value)});
 const card={dataset:{toolId:String(item.id)},querySelector:()=>metric('cards')};
 const nodes={results:{querySelectorAll:()=>[card]},'detail-dialog':{open:true},'detail-view':{scrollTop:91,querySelector:()=>metric('details')},'detail-panel':{scrollTop:37,querySelector:()=>files[0]||null,append:node=>files.push(node)}};
 const c={state:{baseUrl:'https://square.example',connectionGeneration:1,detail:result,detailTab:'connect',tab:'catalog',generation:9},
  $:id=>nodes[id],metrics:value=>({likes:value.statistics?.likes??value.likes,downloads:value.statistics?.downloads??value.downloads,views:value.statistics?.views??value.views}),
  feedback:text=>notices.push(text),section:(title,text)=>({title,text,dataset:{},replaceWith(node){files[files.indexOf(this)]=node;}}),
  detailPanel(){throw Error('Metric changes must not rebuild the detail panel.');},
  rpc:(action,payload,current)=>new Promise((resolve,reject)=>calls.push({action,payload,current,resolve,reject}))};
 vm.createContext(c);
 vm.runInContext(source.slice(source.indexOf('  function number('),source.indexOf('  function metrics(')),c);
 vm.runInContext(source.slice(source.indexOf('  function updateMetricDisplays('),source.indexOf('  function updateCard(')),c);
 vm.runInContext(source.slice(source.indexOf('  async function refreshDownloadMetrics('),source.indexOf('  function accessControls(')),c);
 const like={textContent:'♡ 좋아요 8',attributes:{},setAttribute(key,value){this.attributes[key]=value;}};
 return {c,result,calls,notices,rendered,files,nodes,like};
}

test('saved likes preserve the known count when accounting is deferred without another write',async()=>{
 for(const previousLiked of [false,true]){
  const h=setup();h.result.item.liked=previousLiked;
  const pending=h.c.likeDetail(h.result,h.like),request=h.calls.shift();
  assert.equal(request.action,'like');assert.equal(request.payload.liked,!previousLiked);
  request.resolve({liked:!previousLiked,count:null,countsPending:true,historyPending:true});await pending;
  const count=previousLiked?7:9;
  assert.equal(h.result.item.likes,count);assert.equal(h.result.item.statistics.likes,count);
  assert.equal(h.like.textContent,`${previousLiked?'♡':'♥'} 좋아요 ${count}`);assert.equal(h.like.attributes['aria-pressed'],String(!previousLiked));
  assert.equal(h.rendered.cards.at(-1).likes,count);assert.equal(h.rendered.details.at(-1).likes,count);
  assert.match(h.like.title,/집계.*다음 조회/);assert.match(h.notices.at(-1),/저장.*집계/);assert.equal(h.calls.length,0);
 }
});

test('an unknown deferred count stays unknown and a confirmed count or delayed history is handled separately',async()=>{
 const h=setup({id:7,liked:false});let pending=h.c.likeDetail(h.result,h.like);
 h.calls.shift().resolve({liked:true,count:null,countsPending:true});await pending;
 assert.equal(h.result.item.likes,null);assert.equal(h.like.textContent,'♥ 좋아요');assert.doesNotMatch(h.like.textContent,/null|undefined|NaN|좋아요 0/);
 pending=h.c.likeDetail(h.result,h.like);h.calls.shift().resolve({liked:false,count:24,countsPending:false,historyPending:true});await pending;
 assert.equal(h.like.textContent,'♡ 좋아요 24');assert.equal(h.like.title,'');assert.match(h.notices.at(-1),/이력.*동기화/);assert.equal(h.calls.length,0);
});

test('a completed download refreshes only its count without rebuilding navigation or focusable controls',async()=>{
 const h=setup(),panel=h.nodes['detail-panel'],view=h.nodes['detail-view'],currentDetail=h.c.state.detail;
 const downloaded=h.c.downloadDetail(h.result);h.calls.shift().resolve({file:'C:/Downloads/tool.zip'});await downloaded;
 assert.equal(h.result.downloadedFile,'C:/Downloads/tool.zip');assert.equal(h.files.length,1);assert.equal(h.files[0].text,'C:/Downloads/tool.zip');
 assert.equal(h.calls.length,1);const refresh=h.calls.shift();assert.equal(refresh.action,'detail');assert.deepEqual({...refresh.payload},{toolId:7,recordView:false});
 refresh.resolve({item:{id:7,downloads:4,likes:99,views:99}});await tick();
 assert.equal(h.result.item.downloads,4);assert.equal(h.result.item.statistics.downloads,4);assert.equal(h.result.item.likes,8);assert.equal(h.result.item.views,12);
 assert.equal(h.rendered.cards.at(-1).downloads,4);assert.equal(h.rendered.details.at(-1).downloads,4);
 assert.equal(h.nodes['detail-panel'],panel);assert.equal(h.nodes['detail-view'],view);assert.equal(view.scrollTop,91);assert.equal(panel.scrollTop,37);
 assert.equal(h.c.state.detail,currentDetail);assert.equal(h.c.state.detailTab,'connect');assert.equal(h.c.state.tab,'catalog');assert.equal(h.c.state.generation,9);assert.equal(h.calls.length,0);
});

test('a failed count refresh preserves the download and existing count without retrying the download or read',async()=>{
 const h=setup(),downloaded=h.c.downloadDetail(h.result);h.calls.shift().resolve({file:'C:/Downloads/tool.zip'});await downloaded;
 h.calls.shift().reject(Error('The read failed.'));await tick();
 assert.equal(h.result.downloadedFile,'C:/Downloads/tool.zip');assert.equal(h.files.length,1);assert.equal(h.result.item.downloads,3);
 assert.match(h.notices.at(-1),/파일을 내려받았어요.*집계.*새로고침/);assert.equal(h.calls.length,0);assert.equal(h.rendered.cards.length,0);
});

test('tab changes remain intact while a count read completes, and another tool is never overwritten',async()=>{
 const h=setup(),downloaded=h.c.downloadDetail(h.result);h.calls.shift().resolve({file:'C:/Downloads/tool.zip'});await downloaded;
 const refresh=h.calls.shift();h.c.state.detailTab='versions';const other={item:{id:8,downloads:21}};h.c.state.detail=other;
 refresh.resolve({item:{id:7,statistics:{downloads:4}}});await tick();
 assert.equal(h.c.state.detail,other);assert.equal(other.item.downloads,21);assert.equal(h.c.state.detailTab,'versions');assert.equal(h.rendered.details.length,0);
 assert.equal(h.rendered.cards.at(-1).downloads,4);assert.equal(h.calls.length,0);
});

test('old connections cannot apply likes, download receipts, count updates or delayed failure notices',async()=>{
 for(const operation of ['like','download','refresh-success','refresh-failure']){
  const h=setup();let pending;
  if(operation==='like')pending=h.c.likeDetail(h.result,h.like);else pending=h.c.downloadDetail(h.result);
  let request=h.calls.shift();
  if(operation.startsWith('refresh')){request.resolve({file:'C:/Downloads/tool.zip'});await pending;request=h.calls.shift();}
  const notices=h.notices.length;h.c.state.connectionGeneration++;h.c.state.baseUrl='https://other.example';assert.equal(request.current(),false);
  if(operation==='refresh-failure')request.reject(Error('Old server read failed.'));
  else request.resolve(operation==='like'?{liked:true,count:9}:operation==='download'?{file:'C:/Downloads/old.zip'}:{item:{id:7,downloads:4}});
  await pending;await tick();assert.equal(h.result.item.likes,8);assert.equal(h.result.item.downloads,3);assert.equal(h.rendered.cards.length,0);assert.equal(h.rendered.details.length,0);assert.equal(h.notices.length,notices);assert.equal(h.calls.length,0);
  if(operation==='download')assert.equal(h.result.downloadedFile,undefined);
 }
});
