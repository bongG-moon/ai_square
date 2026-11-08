const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../frontend/frontend_experience.js'),'utf8');
const people=fs.readFileSync(path.join(__dirname,'../frontend/frontend_people.js'),'utf8');
const peopleRenderer=people.slice(people.indexOf('renderRanks=function(){'),people.indexOf('render=function(){'));

function setup(){
 const numbers=Array.from({length:5},()=>{
  const classes=new Set();
  return {hidden:false,classes,removeAttribute(name){if(name==='hidden')this.hidden=false;},
   classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);}}};
 });
 const subtitle={textContent:''};
 const nodes={};
 for(const selector of ['#sq-chart-title','#sq-rank-range','#sq-rank-period','#sq-download-title','.sq-chart-labels>span:last-child','#sq-my-rank','#sq-chart-time','#sq-rank-list'])nodes[selector]={textContent:'',parentElement:{querySelector:()=>subtitle}};
 nodes['.sq-chart']={dataset:{}};
 const rows=[{recentScore:0,totalScore:0,downloads:0}];
 const context={state:{route:'home',rankMode:'recent'},rows,peopleRanks:{items:[{name:'동료',score:5}]},peopleRanksLoading:false,peopleRanksError:'',num:String,
  filtered:()=>rows,rankMetrics:row=>({score:context.state.rankMode==='recent'?row.recentScore:row.totalScore}),
  $:selector=>nodes[selector],$$:selector=>selector==='.sq-rank-number'?numbers:[],
  baseRenderRanks(){nodes['#sq-rank-range'].textContent=context.state.rankMode==='recent'?'실시간 순위':'누적 순위';nodes['#sq-rank-period'].textContent=context.state.rankMode==='recent'?'최근 7일':'전체 기간';}};
 vm.createContext(context);vm.runInContext(peopleRenderer,context);vm.runInContext(source,context);
 return {context,nodes,numbers,rows,subtitle};
}

test('zero activity hides only the rank glyph and preserves its grid cell',()=>{
 const h=setup();h.numbers[0].hidden=true;
 h.context.renderRanks();
 assert.equal(h.nodes['#sq-chart-title'].textContent,'등록된 도구');
 assert.equal(h.nodes['#sq-rank-range'].textContent,'등록 도구');
 assert.equal(h.nodes['#sq-download-title'].textContent,'먼저 살펴볼 도구');
 for(const number of h.numbers){assert.equal(number.hidden,false);assert.equal(number.classes.has('is-unranked'),true);}
 const css=fs.readFileSync(path.join(__dirname,'../static/workspace.css'),'utf8');
 const rule=css.match(/\.sq-rank-number\.is-unranked\{([^}]+)\}/);
 assert.ok(rule);assert.match(rule[1],/visibility:hidden/);assert.doesNotMatch(rule[1],/display\s*:\s*none/);
});

test('ranked recent activity retains visible positions and download labels',()=>{
 const h=setup();h.rows[0]={recentScore:3,totalScore:9,downloads:1};
 h.context.renderRanks();
 assert.equal(h.nodes['#sq-chart-title'].textContent,'동료들이 많이 찾는 도구');
 assert.equal(h.nodes['#sq-rank-range'].textContent,'실시간 순위');
 assert.equal(h.nodes['#sq-download-title'].textContent,'최다 다운로드 도구');
 assert.ok(h.numbers.every(number=>!number.hidden&&!number.classes.has('is-unranked')));
});

test('switching recent and cumulative periods recalculates rank visibility',()=>{
 const h=setup();h.rows[0].totalScore=8;
 h.context.renderRanks();assert.ok(h.numbers.every(number=>number.classes.has('is-unranked')));
 h.context.state.rankMode='total';h.context.renderRanks();
 assert.equal(h.nodes['#sq-rank-range'].textContent,'누적 순위');
 assert.equal(h.nodes['#sq-rank-period'].textContent,'전체 기간');
 assert.ok(h.numbers.every(number=>!number.classes.has('is-unranked')));
 h.context.state.rankMode='recent';h.context.renderRanks();
 assert.equal(h.nodes['#sq-rank-range'].textContent,'등록 도구');
 assert.equal(h.nodes['#sq-rank-period'].textContent,'최근 7일');
 assert.ok(h.numbers.every(number=>number.classes.has('is-unranked')));
});

test('people mode keeps contributor heading, period and rank numbers when tools have no activity',()=>{
 const h=setup();h.context.renderRanks();
 h.context.state.rankMode='people';h.context.renderRanks();
 assert.equal(h.nodes['#sq-chart-title'].textContent,'함께 만드는 사람들');
 assert.equal(h.nodes['#sq-rank-range'].textContent,'함께 만드는 사람들');
 assert.equal(h.nodes['#sq-rank-period'].textContent,'전체 기간 · 공유 기여도');
 assert.equal(h.nodes['.sq-chart-labels>span:last-child'].textContent,'공유 기여도');
 assert.ok(h.numbers.every(number=>!number.hidden&&!number.classes.has('is-unranked')));
 h.context.state.rankMode='recent';h.context.renderRanks();
 assert.equal(h.nodes['#sq-chart-title'].textContent,'등록된 도구');
 assert.ok(h.numbers.every(number=>number.classes.has('is-unranked')));
});

test('other pages do not rewrite home activity state',()=>{
 const h=setup();h.context.state.route='browse';
 h.context.updateCatalogActivityLabels();
 assert.equal(h.nodes['#sq-chart-title'].textContent,'');
 assert.ok(h.numbers.every(number=>!number.classes.has('is-unranked')));
});
