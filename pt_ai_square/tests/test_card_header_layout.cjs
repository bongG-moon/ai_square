const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

const bundle=fs.readFileSync(path.join(__dirname,'../static/app.js'),'utf8');
const recommendations=fs.readFileSync(path.join(__dirname,'../frontend/frontend_recommendations.js'),'utf8');
const identity=fs.readFileSync(path.join(__dirname,'../frontend/frontend_skill_identity.js'),'utf8');
const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const item=(extra={})=>({id:7,name:'회의 내용 정리',type:'Skill',platform:'Claude',icon:'file-text',org:'기술팀',desc:'회의 내용을 정리합니다.',access:'approved',active:2,likes:5,downloads:7,workTags:['회의'],installationIdentity:{kind:'skill',name:'meeting-notes',release:2},recommendationBadge:{active:true},...extra});

function setup(){
 const context={actions:{},runtime:{},server:{user:{id:'member'}},state:{route:'browse',query:'',liked:new Set()},activeDetailView:null,
  root:{addEventListener(){},contains:()=>true},Core:{sort:rows=>rows,normalizeSearch:value=>String(value).toLowerCase()},
  esc,icon:name=>`<i data-lucide="${esc(name)}" aria-hidden="true"></i>`,num:String,typeLabel:type=>type==='Skill'?'SKILL':type,
  tagChips:tags=>`<span class="fixture-tags">${tags.map(esc).join(',')}</span>`,detail:async()=>true,$:()=>null};
 vm.createContext(context);
 const baseCard=bundle.split('\n').find(line=>line.startsWith('function card('));
 assert.ok(baseCard,'the maintained bundle must expose the real base card');
 vm.runInContext(baseCard,context);
 vm.runInContext(recommendations,context);
 vm.runInContext(identity,context);
 return context;
}

// Parse only the generated fragment so assertions can verify actual ancestry,
// including the nested spans in the real base card and recommendation wrapper.
function fragment(source){
 const root={tag:'#root',attrs:{},children:[]},stack=[root];
 for(const match of source.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi)){
  const [,closing,tag,attributes]=match;
  if(closing){
   const node=stack.pop();assert.equal(node.tag,tag.toLowerCase(),'generated card tags must stay balanced');
   node.end=match.index;node.closeEnd=match.index+match[0].length;
   continue;
  }
  const attrs=Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([,key,value])=>[key,value]));
  const parent=stack.at(-1),node={tag:tag.toLowerCase(),attrs,parent,children:[],start:match.index,openEnd:match.index+match[0].length};
  parent.children.push(node);
  if(!/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(node.tag))stack.push(node);
 }
 assert.equal(stack.length,1,'generated card tags must all close');
 const descendants=(node=root)=>node.children.flatMap(child=>[child,...descendants(child)]);
 const byClass=(name,node=root)=>descendants(node).filter(child=>(child.attrs.class||'').split(/\s+/).includes(name));
 const one=(name,node=root)=>{const found=byClass(name,node);assert.equal(found.length,1,`expected one ${name}`);return found[0];};
 return {root,descendants,byClass,one,content:node=>source.slice(node.openEnd,node.end)};
}

test('real composed card places title beside the icon and installation name beside platform for every declared kind',()=>{
 const c=setup();
 for(const [type,kind,label,name] of [['Skill','skill','설치 스킬명','meeting-notes'],['MCP/Tool','mcp','MCP 이름','meeting-server'],['플러그인/하네스','plugin','플러그인명','meeting-plugin']]){
  const html=c.card(item({type,installationIdentity:{kind,name,release:2}})),tree=fragment(html);
  const main=tree.one('sq-tool-main'),top=tree.one('sq-tool-top',main),icon=tree.one('sq-tool-icon',top),heading=tree.one('sq-tool-heading',top);
  assert.equal(icon.parent,top);assert.equal(heading.parent,top);assert.ok(icon.start<heading.start);
  const titles=tree.descendants().filter(node=>node.tag==='h3');
  assert.equal(titles.length,1);assert.equal(titles[0].parent,heading);assert.equal(tree.content(titles[0]),'회의 내용 정리');
  const row=tree.one('sq-tool-identity-row',heading),actual=tree.one('sq-tool-installation-name',row),platform=tree.one('sq-tool-kind',row);
  assert.equal(row.parent,heading);assert.equal(actual.parent,row);assert.equal(platform.parent,row);assert.ok(actual.start<platform.start);
  assert.equal(actual.attrs['data-kind'],kind);assert.equal(actual.attrs['aria-label'],`${label} ${name}`);assert.equal(tree.content(actual),name);
  assert.equal(tree.content(platform),'Claude');assert.equal(tree.byClass('sq-tool-kind').length,1);
  const summary=tree.one('sq-tool-summary',main);assert.equal(summary.parent,main);assert.ok(top.closeEnd<=summary.start);
  assert.equal(tree.byClass('sq-type-label').length,1);assert.equal(tree.one('sq-tool-type').attrs['data-type'],type);
 }
});

test('composed header escapes display names, installation labels and platform text',()=>{
 const c=setup(),name='<script>"회의" & 정리</script>',actual='<img src=x onerror="bad"> & private',platform='Claude <b>"cloud" & tools</b>';
 const html=c.card(item({name,platform,installationIdentity:{kind:'skill',name:actual,release:2}})),tree=fragment(html);
 const title=tree.descendants().find(node=>node.tag==='h3'),installation=tree.one('sq-tool-installation-name'),kind=tree.one('sq-tool-kind');
 assert.equal(tree.content(title),esc(name));assert.equal(tree.content(installation),esc(actual));assert.equal(tree.content(kind),esc(platform));
 assert.equal(installation.attrs.title,esc(`설치 스킬명 ${actual}`));assert.equal(installation.attrs['aria-label'],esc(`설치 스킬명 ${actual}`));
 assert.equal(tree.one('sq-tool-main').attrs['aria-label'],esc(`${name} 상세 보기`));
 assert.doesNotMatch(html,/<script>|<img\b|<b>/);
});

test('missing, restricted or invalid identities keep an empty aligned slot without leaking a private or legacy name',()=>{
 const c=setup(),privateName='CURRENT-PRIVATE-NAME',legacy='LEGACY-PRIVATE-NAME';
 const cases=[
  {installationIdentity:undefined,installedSkillName:undefined},
  {installationIdentity:null,installedSkillName:legacy},
  {installationIdentity:{kind:'mcp',name:privateName,release:2},installedSkillName:legacy},
  {installationIdentity:{kind:'skill',name:privateName,release:1},installedSkillName:legacy},
  {installationIdentity:{kind:'skill',name:' ',release:2},installedSkillName:legacy},
  {access:'pending',installationIdentity:{kind:'skill',name:privateName,release:2},installedSkillName:legacy},
  {access:undefined,installationIdentity:{kind:'skill',name:privateName,release:2},installedSkillName:legacy}
 ];
 for(const changes of cases){
  const html=c.card(item(changes)),tree=fragment(html),row=tree.one('sq-tool-identity-row'),actual=tree.one('sq-tool-installation-name',row);
  assert.equal(actual.attrs['aria-hidden'],'true');assert.equal(tree.content(actual),'');assert.equal(actual.attrs.title,undefined);assert.equal(actual.attrs['aria-label'],undefined);
  assert.equal(tree.content(tree.one('sq-tool-kind',row)),'Claude');assert.equal(tree.descendants().filter(node=>node.tag==='h3').length,1);
  assert.doesNotMatch(html,/CURRENT-PRIVATE-NAME|LEGACY-PRIVATE-NAME/);
 }
});

test('browse and home shelf cards preserve tags, recommendation, detail and like controls',()=>{
 const c=setup();c.state.liked.add(7);
 for(const [route,shelf] of [['browse',false],['home',true]]){
  c.state.route=route;
  const html=c.card(item(),shelf),tree=fragment(html),main=tree.one('sq-tool-main'),footer=tree.one('sq-tool-footer');
  assert.equal(tree.byClass('fixture-tags').length,shelf?0:1);assert.equal(tree.byClass('sq-tool-heading').length,1);
  assert.equal(main.attrs['data-action'],'detail');assert.equal(main.attrs['data-id'],'7');
  assert.equal(tree.descendants(main).filter(node=>node.tag==='button').length,0,'main card control must not contain another button');
  const recommendation=tree.one('sq-recommendation-badge',footer),like=tree.one('sq-like',footer);
  assert.equal(recommendation.attrs['data-action'],'recommendation-info');assert.equal(recommendation.attrs['data-id'],'7');
  assert.equal(like.attrs['data-action'],'like');assert.equal(like.attrs['data-id'],'7');assert.equal(like.attrs['aria-pressed'],'true');
  assert.equal(tree.content(tree.one('sq-tool-organization',footer)),'기술팀');assert.equal(tree.content(tree.one('sq-tool-type',footer)),'SKILL');
  assert.ok(main.closeEnd<=footer.start);assert.ok(recommendation.start<tree.one('sq-tool-type',footer).start);
 }
 const html=c.card(item({recommendationBadge:{active:false}}));
 assert.equal(fragment(html).byClass('sq-recommendation-badge').length,0);assert.match(html,/data-action="detail"/);assert.match(html,/data-action="like"/);
});
