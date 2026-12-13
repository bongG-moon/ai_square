
(()=>{
'use strict';
const root=document.getElementById('square-app'),$=s=>root.querySelector(s),$$=s=>[...root.querySelectorAll(s)];
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=name=>`<i data-lucide="${name}" aria-hidden="true"></i>`,num=value=>Number(value).toLocaleString('ko-KR');
const motion=matchMedia('(prefers-reduced-motion: reduce)');
const Core={
 normalizeSearch:value=>String(value??'').normalize('NFKC').toLowerCase().replace(/\s+/g,''),
 normalizeTags:value=>{const seen=new Set();return (Array.isArray(value)?value:String(value??'').split(/[,，\n]/)).map(t=>String(t).trim().replace(/\s+/g,' ')).filter(t=>{const key=Core.normalizeSearch(t);if(!key||seen.has(key))return false;seen.add(key);return true;});},
 tagError:value=>{const tags=Core.normalizeTags(value);return tags.length>8?'관련 업무는 최대 8개까지 입력해 주세요.':tags.some(t=>t.length>30)?'관련 업무 하나는 30자 이내로 입력해 주세요.':'';},
 filter:(items,f)=>{
  // Demo data is searched in memory. Apply the same access and initial matching as the live catalog.
  const term=Core.normalizeSearch(f.query),matches=term&&localSearchTerm(term);
  return items.filter(x=>{
   if(x.hidden||f.platform!=='전체'&&x.platform!==f.platform||f.org!=='전체 조직'&&x.org!==f.org||f.type!=='전체'&&x.type!==f.type||f.category!=='모든 업무'&&x.category!==f.category)return false;
   if(!term)return true;
   const identity=toolInstallationIdentity(x);
   if(term.startsWith('/'))return term.length>1&&identity?.kind==='skill'&&Core.normalizeSearch(identity.name).includes(term.slice(1));
   return [x.name,x.desc,x.registrantName,x.owner,x.org,x.type,x.category,identity?.name,...(x.workTags||[])].some(value=>matches(Core.normalizeSearch(value)));
  });
 },
 sort:(items,order)=>[...items].sort((a,b)=>order==='downloads'?b.downloads-a.downloads:order==='recent'?b.created-a.created:order==='name'?a.name.localeCompare(b.name,'ko'):a.editorial-b.editorial),
 pages:(length,page,size)=>({page:Math.max(0,Math.min(page,Math.max(0,Math.ceil(length/size)-1))),count:Math.max(1,Math.ceil(length/size))}),
 canDelete:(item,v)=>!v.deleted&&v.n!==item.active&&v.n!==item.fallback&&!v.refs,
 retention:(item,keep,days)=>{const retained=[...item.versions].filter(v=>!v.deleted).sort((a,b)=>b.n-a.n).slice(0,keep).map(v=>v.n);return item.versions.filter(v=>!retained.includes(v.n)&&v.age>days&&Core.canDelete(item,v));},
 rollback:(item,target)=>{const v=item.versions.find(v=>v.n===target&&!v.deleted&&!v.withdrawn);if(!v||target===item.active)throw Error('복구할 수 없는 버전입니다.');const previous=item.active;item.versions.find(v=>v.n===previous).withdrawn=true;item.active=target;item.fallback=target;item.revision++;item.updatePaused=true;return previous;},
 connectionUrlError:value=>{
  const raw=String(value??''),address=raw.trim(),invalid='아이디·비밀번호가 없는 올바른 http:// 또는 https:// 연결 주소를 입력해 주세요.';
  if(!/^https?:\/\//i.test(address)||address.length>2048||/[\x00-\x1f\x7f-\x9f]/.test(raw)||/[\s\\]/u.test(address))return invalid;
  const authority=address.slice(address.indexOf('//')+2).split(/[/?#]/,1)[0];
  if(!authority||/[@%]/.test(authority)||authority.endsWith(':'))return invalid;
  try{
   encodeURI(address); // Reject lone surrogates instead of silently replacing them.
   const u=new URL(address);
   if(!u.hostname||u.username||u.password||(u.port&&(+u.port<1||+u.port>65535)))return invalid;
   if(!u.hostname.startsWith('[')){
    const host=u.hostname.replace(/\.$/,'');
    if(host.length>253||host.split('.').some(label=>!/^([a-z0-9]|[a-z0-9][a-z0-9-]{0,61}[a-z0-9])$/i.test(label)))return invalid;
    const rawHost=authority.split(':')[0].replace(/\.$/,'');
    if(/^[\d.]+$/.test(rawHost)&&(rawHost.split('.').length!==4||rawHost.split('.').some(part=>!/^(0|[1-9]\d{0,2})$/.test(part)||+part>255)))return invalid;
   }
  }catch{return invalid;}
  return '';
 },
 validate:(draft,step)=>{if(step===1){if(Core.tagError(draft.workTags))return Core.tagError(draft.workTags);if(!draft.name.trim())return '도구 이름을 입력해 주세요.';if(!draft.desc.trim())return '어떤 업무를 돕는지 한 줄로 적어 주세요.';if(!draft.org||!draft.category)return '등록 조직과 업무 분야를 선택해 주세요.';if(!draft.owner.trim())return '담당자를 입력해 주세요.';if(draft.visibility==='선택 조직'&&!draft.audience.length)return '공개할 조직을 하나 이상 선택해 주세요.';}if(step===2){if(!draft.guide.trim())return '설치하거나 연결하는 방법을 적어 주세요.';if(draft.mode==='url'){const error=Core.connectionUrlError(draft.url);if(error)return error;}else if(draft.mode==='command'){if(!draft.commandProject?.trim()&&!draft.commandUser?.trim())return '지원하는 설치 범위의 명령어를 하나 이상 적어 주세요.';if([draft.commandProject,draft.commandUser].some(s=>(s||'').length>8000))return '명령어는 범위별 8,000자 이내로 입력하세요.';}else if(!draft.file)return '공유할 파일을 선택해 주세요.';else if(!/\.(zip|axextension|exe|msi|ps1|md)$/i.test(draft.file.name))return 'ZIP, EXE, MSI, PS1, MD 중 하나를 선택해 주세요. 여러 코드 파일은 ZIP으로 묶어 주세요.';}return '';}
};
const items=[];
const state={route:'home',homeType:'전체',platform:'전체',org:'전체 조직',type:'전체',category:'모든 업무',query:'',sort:'discovery',page:0,rankPage:0,rankMode:'recent',auto:!motion.matches,liked:new Set(),snapshot:0};
const runtime={timer:null,progress:null,hover:false,focus:false,inView:false,busy:false,token:0,detailId:null,detailTab:'intro',adminTab:'tools',returnFocus:null,confirm:null,draft:null,step:1,releaseId:null,newId:null};
const organizations=[],requests=[];
const policy={keep:3,days:90},audit=[];
// Lucide retains data-lucide on generated SVGs. Only visit fresh placeholders,
// so opening a dialog never rebuilds the existing page's icons.
const iconPlaceholders={querySelectorAll:selector=>root.querySelectorAll('i'+selector)};
const mountIcons=()=>globalThis.lucide?.createIcons({attrs:{width:18,height:18},root:iconPlaceholders});
const announce=text=>{$('#sq-status').textContent=text;if($('#sq-dialog').open)$('#sq-modal-status').textContent=text;};
const persist=()=>{};
const getItem=id=>items.find(x=>x.id===Number(id));
const button=(action,label,cls='sq-secondary',extra='')=>`<button class="${cls} cursor-interaction" data-action="${action}" ${extra}>${label}</button>`;
const options=(values,selected)=>values.map(v=>`<option${v===selected?' selected':''}>${esc(v)}</option>`).join('');
function filtered(home=false){return Core.filter(items,{...state,platform:'전체',org:home?'전체 조직':state.org,type:home?state.homeType:state.type,category:home?'모든 업무':state.category,query:home?'':state.query});}
function rankMetrics(x){return state.rankMode==='recent'?{score:x.rankScore||0,likes:x.recentLikes||0,downloads:x.recentDownloads||0}:{score:x.totalRankScore||0,likes:x.likes+(state.liked.has(x.id)?1:0),downloads:x.downloads};}
function rankItems(){return filtered(true).sort((a,b)=>{const am=rankMetrics(a),bm=rankMetrics(b);return bm.score-am.score||bm.downloads-am.downloads||bm.likes-am.likes||b.created-a.created||a.id-b.id;}).slice(0,10);}
function tagChips(tags,limit=8,query=''){const all=Core.normalizeTags(tags),q=Core.normalizeSearch(query);return all.length?`<span class="sq-work-tags" aria-label="관련 업무">${all.slice(0,limit).map(t=>`<span class="sq-work-tag${q&&Core.normalizeSearch(t).includes(q)?' is-match':''}">${esc(t)}</span>`).join('')}${all.length>limit?`<span class="sq-work-tag">+${all.length-limit}</span>`:''}</span>`:'';}
function workTagField(value){return `<label class="sq-field wide"><span>관련 업무 태그</span><input name="workTags" value="${esc(value)}" maxlength="300" placeholder="예: 주간 보고, 실적 정리, 보고서 작성"><small>동료가 검색할 업무명을 쉼표로 구분하세요. 최대 8개, 각 30자까지. 예: 불량 분석, 수율 검토</small></label>`;}
function card(item,shelf=false){return `<article class="sq-tool" data-tone="${({MCP:'blue',Skill:'violet',Tool:'mint',플러그인:'peach',하네스:'rose'})[item.type]||'blue'}"><button class="sq-tool-main cursor-interaction" data-action="detail" data-id="${item.id}" aria-label="${esc(item.name)} 상세 보기"><div class="sq-tool-top"><span class="sq-tool-icon" data-type="${esc(item.type)}">${icon(item.icon)}</span><span class="sq-tool-kind">${esc(item.platform)} · <span class="sq-type-label" data-type="${esc(item.type)}">${esc(item.type)}</span></span></div><h3>${esc(item.name)}</h3><p class="sq-tool-summary">${esc(item.desc||"등록된 설명이 없습니다.")}</p>${shelf?'':tagChips([...(item.workTags||[])].sort((a,b)=>Number(!!state.query&&Core.normalizeSearch(b).includes(Core.normalizeSearch(state.query)))-Number(!!state.query&&Core.normalizeSearch(a).includes(Core.normalizeSearch(state.query)))),3,state.query)}</button><div class="sq-tool-footer"><span>${esc(item.org)}</span><div class="sq-tool-metrics"><button class="sq-count sq-like cursor-interaction" data-action="like" data-id="${item.id}" aria-label="${esc(item.name)} 좋아요" aria-pressed="${state.liked.has(item.id)}">${icon('heart')}<span>${num(item.likes+(state.liked.has(item.id)?1:0))}</span></button><span class="sq-count" aria-label="다운로드 ${num(item.downloads)}건">${icon('arrow-down-to-line')}${num(item.downloads)}</span></div></div></article>`;}
const toolTypes=['전체','MCP/Tool','Skill','플러그인/하네스'];
const typeLabel=type=>({'MCP/Tool':'MCP/TOOL',Skill:'SKILL'})[type]||type;
function renderFilterTabs(){
 const tabs=$('#sq-filter-tabs'),home=state.route==='home';
 tabs.setAttribute('aria-label',home?'도구 유형':'등록 조직');
 tabs.classList.toggle('sq-organization-tabs',!home);
 if(home){tabs.innerHTML=toolTypes.map(type=>`<button class="cursor-interaction" data-home-type="${type}" aria-pressed="${type===state.homeType}">${typeLabel(type)}</button>`).join('');return;}
 // Organization counts reflect all current filters except the organization itself.
 const available=Core.filter(items,{...state,platform:'전체',org:'전체 조직'});
 const names=[...new Set([...organizations.filter(o=>o.enabled!==false||items.some(x=>x.org===o.name)).map(o=>o.name),...items.filter(x=>!x.hidden).map(x=>x.org)])];
 tabs.innerHTML=['전체 조직',...names].map(org=>{const count=org==='전체 조직'?available.length:available.filter(x=>x.org===org).length;return `<button class="cursor-interaction" data-org="${esc(org)}" aria-pressed="${org===state.org}">${esc(org==='전체 조직'?'전체':org)} <span class="sq-filter-count">(${num(count)})</span></button>`;}).join('');
}
function setPageHeading(lead,continuation,home=false){
 const title=$('#sq-page-title');title.textContent=lead;
 const suffix=document.createElement('span');suffix.className='sq-heading-continuation'+(home?'':' sq-heading-secondary');suffix.textContent=' '+continuation;title.append(suffix);
 $('#sq-page-description').hidden=true;
}
function revealElements(){
 if(motion.matches)return;
 const elements=$$('.sq-heading,.sq-toolbar,.sq-chart,.sq-home-shelves .sq-section-head,.sq-tool').filter(el=>!el.dataset.revealed&&!el.closest('[hidden]'));
 if(!globalThis.IntersectionObserver)return;
 if(!runtime.revealObserver)runtime.revealObserver=new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;entry.target.classList.add('sq-visible');runtime.revealObserver.unobserve(entry.target);}},{threshold:.06});
 elements.forEach((el,i)=>{el.dataset.revealed='true';el.style.setProperty('--enter-delay',Math.min(i%6*65,260)+'ms');el.classList.add('sq-reveal');el.addEventListener('animationend',()=>{el.classList.remove('sq-reveal','sq-visible');},{once:true});runtime.revealObserver.observe(el);});
}
function render(){
 runtime.token++;runtime.busy=false;stopAuto();
 $('#sq-home').hidden=state.route!=='home';$('#sq-browse').hidden=state.route!=='browse';$$('[data-route]').forEach(b=>{if(b.dataset.route===state.route)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
 if(state.route==='home')setPageHeading('좋은 도구가 모이는 곳.','동료의 노하우를, 당신의 업무로.',true);
 else setPageHeading('우리의 경험을 둘러보세요.','지금 필요한 도구를 찾는 시간.',true);
 $('#sq-query').value=state.query;
 if(state.route==='home'){
  renderFilterTabs();const homeItems=filtered(true);$('#sq-popular').innerHTML=Core.sort(homeItems,'downloads').slice(0,3).map(x=>card(x,true)).join('')||empty('선택한 유형의 도구가 아직 없습니다.');$('#sq-recent').innerHTML=Core.sort(homeItems,'recent').slice(0,3).map(x=>card(x,true)).join('')||empty('새로 공유된 도구가 없습니다.');
  renderRanks();
 }else if(state.route==='browse')renderCatalog();
 mountIcons();revealElements();if(state.route==='home')schedule();
}
function empty(title){return `<div class="sq-empty"><h3>${esc(title)}</h3><p>도구 유형이나 조직 선택을 바꿔보세요.</p>${button('clear-filters','전체 도구 보기')}</div>`;}
function renderCatalog(){renderFilterTabs();const list=Core.sort(filtered(),state.sort),paging=Core.pages(list.length,state.page,12);state.page=paging.page;$('#sq-types').innerHTML=toolTypes.map(type=>`<button class="cursor-interaction" data-type="${type}" aria-pressed="${type===state.type}">${typeLabel(type)}</button>`).join('');$('#sq-category').value=state.category;$('#sq-sort').value=state.sort;$('#sq-result-count').textContent=state.query?`“${state.query}” 검색 결과 ${list.length}개`:`${list.length}개의 도구 · 순위 번호 없이 둘러보기`;$('#sq-catalog').innerHTML=list.slice(state.page*12,state.page*12+12).map(x=>card(x)).join('')||empty('검색 결과가 없습니다.');$('#sq-catalog-pages').innerHTML=paging.count>1?`${button('catalog-prev',icon('chevron-left'),'sq-icon',state.page===0?'disabled aria-label="이전 페이지"':'aria-label="이전 페이지"')}<span>${state.page+1} / ${paging.count}</span>${button('catalog-next',icon('chevron-right'),'sq-icon',state.page===paging.count-1?'disabled aria-label="다음 페이지"':'aria-label="다음 페이지"')}`:'';revealElements();}
function rankRowHTML(x,rank){const metric=rankMetrics(x);return `<div class="sq-rank-row" data-rank="${rank}"><span class="sq-rank-number">${rank}</span><button class="sq-rank-name cursor-interaction" data-action="detail" data-id="${x.id}"><strong>${esc(x.name)}</strong><small>${esc(x.platform)}<span class="sq-type-label" data-type="${esc(x.type)}">${esc(x.type)}</span></small></button><button class="sq-count sq-like cursor-interaction" data-action="like" data-id="${x.id}" aria-label="${esc(x.name)} 좋아요" aria-pressed="${state.liked.has(x.id)}">${icon('heart')}<span>${num(metric.likes)}</span></button><span class="sq-count" aria-label="다운로드 ${num(metric.downloads)}건">${icon('arrow-down-to-line')}${num(metric.downloads)}</span></div>`;}
function renderRanks(){$('#sq-rank-list').removeAttribute('aria-busy');const list=rankItems();if(state.rankPage*5>=list.length)state.rankPage=0;const group=list.slice(state.rankPage*5,state.rankPage*5+5);$('#sq-rank-range').textContent=state.rankMode==='recent'?'실시간 순위':'누적 순위';$('#sq-rank-period').textContent=state.rankMode==='recent'?'최근 7일':'전체 기간';$$('[data-action=rank-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===state.rankMode)));$('#sq-rank-list').innerHTML=group.map((x,i)=>rankRowHTML(x,state.rankPage*5+i+1)).join('')||'<div class="sq-empty">조건에 맞는 순위가 없습니다.</div>';$$('[data-action=rank-page]').forEach(b=>{b.setAttribute('aria-pressed',String(+b.dataset.page===state.rankPage));b.disabled=+b.dataset.page*5>=list.length;});$('#sq-chart-time').textContent=new Date(server.rankAsOf*1000).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'});}
function stopAuto(){clearTimeout(runtime.timer);runtime.timer=null;runtime.progress?.cancel();runtime.progress=null;}
function canAuto(){return state.route==='home'&&runtime.inView&&!runtime.busy&&!document.hidden&&!$('#sq-dialog').open&&rankItems().length>5;}
function schedule(delay=5000){
 stopAuto();const count=rankItems().length;$('#sq-rank-all').hidden=count>5;

 if(!canAuto())return;
 const meter=$(`[data-action=rank-page][data-page="${state.rankPage}"] span`);
 if(!motion.matches&&meter?.animate)runtime.progress=meter.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:delay,fill:'forwards'});
 runtime.timer=setTimeout(()=>{if(canAuto())changeRank(1-state.rankPage);else schedule();},delay);
}

async function changeRank(page){
 const ranked=rankItems();
 if(runtime.busy||page===state.rankPage||page*5>=ranked.length)return;
 stopAuto();runtime.busy=true;
 const started=performance.now(),token=++runtime.token,list=$('#sq-rank-list'),direction=page>state.rankPage?1:-1;
 try{
  if(motion.matches||!list.animate){state.rankPage=page;renderRanks();mountIcons();return;}
  const next=ranked.slice(page*5,page*5+5),old=[...list.children];
  const emptyRow=()=>{const el=document.createElement('div');el.className='sq-rank-row';el.setAttribute('aria-hidden','true');return el;};
  list.setAttribute('aria-busy','true');
  await Promise.all(Array.from({length:Math.max(old.length,next.length)},async(_,i)=>{
   const front=old[i]||emptyRow();if(!front.isConnected)list.append(front);
   front.classList.add('sq-rank-flipping');front.inert=true;
   const turnOut=front.animate([
    {transform:'perspective(850px) rotateX(0deg)',filter:'brightness(1)'},
    {transform:`perspective(850px) rotateX(${-direction*90}deg)`,filter:'brightness(.96)'}
   ],{duration:260,delay:i*90,fill:'forwards',easing:'cubic-bezier(.55,0,1,.45)'});
   await turnOut.finished.catch(()=>{});
   if(token!==runtime.token||!front.isConnected){turnOut.cancel();return;}
   let back=emptyRow();
   if(next[i]){const template=document.createElement('template');template.innerHTML=rankRowHTML(next[i],page*5+i+1);back=template.content.firstElementChild;}
   back.classList.add('sq-rank-flipping');back.inert=true;
   front.replaceWith(back);turnOut.cancel();mountIcons();
   const turnIn=back.animate([
    {transform:`perspective(850px) rotateX(${direction*90}deg)`,filter:'brightness(.96)'},
    {transform:'perspective(850px) rotateX(0deg)',filter:'brightness(1)'}
   ],{duration:360,fill:'both',easing:'cubic-bezier(.16,1,.3,1)'});
   await turnIn.finished.catch(()=>{});turnIn.cancel();
   back.classList.remove('sq-rank-flipping');back.inert=false;
  }));
  if(token!==runtime.token)return;
  state.rankPage=page;renderRanks();mountIcons();
 }finally{if(token===runtime.token){list.removeAttribute('aria-busy');runtime.busy=false;schedule(Math.max(0,5000-(performance.now()-started)));}}
}
function navigate(route,sort){runtime.token++;runtime.busy=false;state.route=route;state.page=0;if(sort)state.sort=sort;render();persist();}
function openModal(title,kicker,html){if(!$('#sq-dialog').open)runtime.returnFocus=document.activeElement;$('#sq-dialog-title').textContent=title;$('#sq-dialog-kicker').textContent=kicker;$('#sq-dialog-body').innerHTML=html;$('#sq-modal-status').textContent='';if(!$('#sq-dialog').open)$('#sq-dialog').showModal();$('#sq-dialog-body').scrollTop=0;mountIcons();schedule();}
function closeModal(){if($('#sq-confirm').open)$('#sq-confirm').close();$('#sq-dialog').close();runtime.returnFocus?.isConnected&&runtime.returnFocus.focus({preventScroll:true});schedule();}
function ask(title,copy,action,label='확인',extra=''){runtime.confirm=action;$('#sq-confirm-title').textContent=title;$('#sq-confirm-copy').textContent=copy;$('#sq-confirm-extra').innerHTML=extra;$('#sq-confirm-go').textContent=label;$('#sq-confirm').showModal();mountIcons();}
function usageExampleField(value){
 return `<label class="sq-field wide sq-usage-field"><span>AI 사용 예시 (선택)</span><textarea name="usageExample" maxlength="500" rows="3" placeholder="예: 이번 주 업무 메모에서 완료한 일과 다음 주 계획을 나눠서 주간 보고서로 정리해 줘.">${esc(value||'')}</textarea><small>동료가 복사해 AI에게 보낼 요청을 500자 이내로 적어 주세요. 실제 개인정보나 비밀번호는 넣지 마세요.</small></label>`;
}
function usageExampleHTML(value,preview=false){
 const example=value?.trim();
 if(!example)return '';
 return `<div class="sq-first-use sq-usage-example"><div class="sq-usage-heading"><strong>AI 사용 예시</strong>${preview?'':'<button type="button" class="sq-copy-name" data-action="copy-usage-example" aria-label="AI 사용 예시 복사">예시 복사</button>'}</div><code>${esc(example)}</code></div>`;
}
function detail(id,tab='intro'){
 const x=getItem(id);runtime.detailId=x.id;runtime.detailTab=tab;
 const tabs=[['intro','소개'],['connect','설치·연결'],['versions','버전'],['comments','의견']].map(([value,label])=>button('detail-tab',label,'',`data-tab="${value}" aria-pressed="${tab===value}"`)).join('');
 let content='';
 if(tab==='intro'){
  const first=x.workflow?.steps?.[0],identity=toolInstallationIdentity(x);
  const request=identity?.kind==='skill'?'/'+identity.name+' 사용하려면 어떤 자료가 필요해?':'“'+x.name+'”을 사용하려면 어떤 자료가 필요해?';
  const suggestion=x.access!=='approved'?'':usageExampleHTML(x.usageExample)||(first?
   `<div class="sq-first-use"><strong>첫 단계</strong><span>${esc(first.title)}${first.description?' — '+esc(first.description):''}</span></div>`:
   `<div class="sq-first-use"><strong>설치 후 이렇게 물어보세요</strong><span>${esc(request)}</span></div>`);
  content=`<div class="sq-detail-hero"><p class="sq-tool-intro">${esc(x.desc)}</p>${suggestion}</div><div class="sq-two-col"><dl class="sq-meta"><dt>사용 프로그램</dt><dd>${esc(x.platform)}</dd><dt>공유 유형</dt><dd>${esc(x.type)}</dd><dt>등록 조직</dt><dd>${esc(x.org)}</dd><dt>담당자</dt><dd>${esc(x.owner)}</dd></dl><dl class="sq-meta"><dt>현재 배포</dt><dd>v${x.active} · ${x.updatePaused?'자동 업데이트 보류':'배포 정보 API 제공'}</dd><dt>공개 범위</dt><dd>${esc(x.visibility)}</dd><dt>사용 권한</dt><dd>${x.approval?'담당자 승인 필요':'사내 사용자'}</dd><dt>지원 수준</dt><dd>${esc(x.support)}</dd></dl></div>`;
 }
 if(tab==='intro')content+=`<section class="sq-related-work"><h3>관련 업무</h3>${tagChips(x.workTags)||'<p class="sq-note">등록된 관련 업무가 없습니다.</p>'}</section>`;
 if(tab==='connect'){
  const gated=x.approval&&x.access!=='approved';
  content=`<div class="sq-admin-head"><h3>사용을 시작해 볼까요?</h3><span class="sq-badge">${esc(x.support)}</span></div>`;
  if(gated)content+=`<div class="sq-callout"><strong>${x.access==='pending'?'사용 신청을 검토하고 있습니다.':'먼저 사용 권한을 신청해 주세요.'}</strong><br>승인 담당: ${esc(x.org)} · ${esc(x.owner)}<br>도구 사용 승인을 받아도 원본 데이터 권한은 별도로 확인합니다.</div>${x.access==='pending'?'<span class="sq-note">승인 대기 중입니다.</span>':button('request-access','사용 권한 신청','sq-primary')}`;
  else {content+=`<div class="sq-callout"><strong>사용 환경</strong><br>${esc(x.environment||x.platform)}</div>`;
  if(x.mode==='server')content+=`<div class="sq-callout"><strong>등록된 연결 주소</strong><br><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.url)}</a></div><p class="sq-note">${x.platform==='ChatGPT'?'회사 ChatGPT 관리자에게 원격 연결 메뉴와 인증 방식의 지원 여부를 확인한 후 아래 안내를 따라 설정하세요.':'등록자가 제공한 안내에 따라 대상 프로그램에서 연결하세요.'} 웹이 연결 성공을 자동 확인하지는 않습니다.</p>`;
  else if(x.mode==='command')content+=commandScopePanel(x,x.versions.find(v=>v.n===x.active));
  else content+=`${button('download-file','파일 다운로드','sq-primary')}<div class="sq-callout">${x.platform==='ChatGPT'?'회사 계정에서 허용된 파일 첨부·지침 활용 방법을 확인하세요. Python 코드와 실행 파일은 ChatGPT에 첨부한다고 자동 설치되지 않습니다.':'파일을 받은 뒤 아래 설치 안내를 따라주세요.'} ${x.platform==='Claude'?'지원되는 Skill과 MCP는 AX Workspace 확장이나 AI SQUARE MCP에서 설치할 수 있습니다. ZIP은 파일 구조와 설치 위치를 먼저 확인하며, 설치 후 실제 사용은 AI에서 확인하세요.':'웹에서는 원본 파일을 제공합니다. 실제 설치나 연결은 사용하는 프로그램에서 진행하세요.'}</div>`;
  }
  if(!gated&&x.mode==='zip'&&['declared','skill_candidate'].includes(x.installationHint?.method)){
   const prompt='AI SQUARE에서 “'+x.name+'” (도구 ID '+x.id+') 설치를 준비해 줘. 설치 전에 위치와 변경할 파일을 보여 줘.';
   content+=`<div class="sq-callout sq-install-prompt"><strong>AI SQUARE MCP로 설치하려면</strong><p>AI SQUARE MCP가 연결된 채팅에 이렇게 요청하세요.</p><code>${esc(prompt)}</code><button type="button" class="sq-copy-name" data-action="copy-installation-name" aria-label="설치 요청 복사">요청 복사</button></div>`;
  }
  if(x.guide)content+=`<div class="sq-callout"><strong>등록자가 제공한 안내</strong><br>${esc(x.guide).replace(/\n/g,'<br>')}</div>`;
  if(x.updatePaused)content+='<div class="sq-callout">현재 배포는 이전 버전으로 복구한 상태입니다. 자동 업데이트 재개 전 점검이 필요합니다.</div>';
 }
 if(tab==='versions')content=`<div class="sq-admin-head"><h3>배포 이력</h3><span class="sq-badge">현재 v${x.active}</span></div><div class="sq-version-list">${x.versions.filter(v=>!v.deleted).map(v=>`<div class="sq-version"><div><strong>v${v.n}</strong> ${v.n===x.active?'<span class="sq-badge blue">현재 배포</span>':v.withdrawn?'<span class="sq-badge">배포 중단</span>':v.n===x.fallback?'<span class="sq-badge">복구용 보관</span>':''}<p>${esc(v.note)} · ${v.size} MB</p></div>${v.withdrawn?'<span class="sq-note">다운로드 중단</span>':button('version-download','이 버전 받기','sq-link',`data-version="${v.n}"`)}</div>`).join('')}</div><div class="sq-callout">사용자는 배포 가능한 이전 버전을 선택할 수 있습니다. 버전 복구·배포 중단·삭제는 등록자 또는 운영자 관리 화면에서 진행합니다.</div>${x.canManage?button('manage-versions','버전 관리 화면 보기'):''}`;
 if(tab==='comments')content=`<h3>함께 개선하는 도구</h3><div>${x.comments.map(c=>`<article class="sq-comment"><strong>${esc(c.author)}</strong><small>${esc(c.kind)}</small><p>${esc(c.text)}</p></article>`).join('')}</div><form id="sq-comment-form" class="sq-comment-form"><label class="sq-field"><span>의견 종류</span><select name="kind"><option>개선 의견</option><option>사용 후기</option><option>오류 제보</option><option>아이디어 제안</option></select></label><label class="sq-field"><span>내용</span><textarea name="comment" required placeholder="어떤 업무에서 어떻게 쓰셨나요?"></textarea></label><button class="sq-primary cursor-interaction">의견 등록</button></form>`;
 openModal(x.name,`${x.type} · ${x.platform}`,`<div class="sq-detail-top"><div class="sq-detail-id"><span class="sq-tool-icon" data-type="${esc(x.type)}">${icon(x.icon)}</span><div><strong>${esc(x.org)} · ${esc(x.owner)}</strong><p>다운로드 ${num(x.downloads)} · 좋아요 ${num(x.likes+(state.liked.has(x.id)?1:0))}</p></div></div><div class="sq-row-actions">${button('like',icon('heart')+`<span data-like-label>${state.liked.has(x.id)?'좋아요 취소':'좋아요'}</span><span data-like-count>${num(x.likes+(state.liked.has(x.id)?1:0))}</span>`,'sq-secondary sq-detail-like',`type="button" data-id="${x.id}" aria-pressed="${state.liked.has(x.id)}"`)}${tab==='connect'?'':button('detail-tab',x.approval&&x.access!=='approved'?'사용 권한 확인':x.mode==='server'?'연결 방법':x.mode==='command'?'설치 명령어':'설치 및 다운로드','sq-primary','data-tab="connect"')}</div></div><div class="sq-tabs" aria-label="도구 상세 탭">${tabs}</div>${content}`);
}
function requestAccess(){const x=getItem(runtime.detailId);openModal('사용 권한 신청',x.name,`<div class="sq-callout">신청 도구: <strong>${esc(x.name)}</strong><br>승인 담당: ${esc(x.org)} · ${esc(x.owner)}</div><form id="sq-access-form"><label class="sq-field"><span>사용 목적</span><textarea name="reason" required placeholder="예: 장비 이력 검토를 위해 관련 매뉴얼을 검색하려고 합니다."></textarea></label><div class="sq-callout">도구 사용 권한과 데이터 접근 권한은 다릅니다. 실제 데이터 범위는 원본 시스템에서 확인합니다.</div><div class="sq-actions">${button('detail','돌아가기','sq-secondary',`data-id="${x.id}"`)}<button class="sq-primary cursor-interaction">신청하기</button></div></form>`);}
function freshDraft(x){return {name:x?.name||'',desc:x?.desc||'',usageExample:x?.usageExample||'',workTags:(x?.workTags||[]).join(', '),platform:x?.platform||'Claude',type:x?.type||'Skill',org:x?.org||server.user.org,category:x?.category||'공통 업무',owner:x?.owner||server.user.name,visibility:x?.visibility||'전체 공개',audience:[...(x?.audience||[])],approval:x?.approval||false,mode:x?.mode==='command'?'command':x?.mode==='server'?'url':'file',commandProject:x?.versions?.find(v=>v.n===x.active)?.commands?.project||'',commandUser:x?.versions?.find(v=>v.n===x.active)?.commands?.user||'',url:x?.url||'',expectedRevision:x?.revision,file:null,guide:x?.guide||'',changes:'',sample:false,environment:x?.environment||'Windows · Claude Code'};}
function register(id){runtime.releaseId=id?Number(id):null;runtime.draft=freshDraft(id?getItem(id):null);runtime.step=1;wizard();}
function captureDraft(){const form=$('#sq-register-form');if(!form)return;const d=runtime.draft;for(const [key,value]of new FormData(form).entries()){if(key!=='artifact'&&key!=='audience'&&key!=='approval')d[key]=String(value);}if(runtime.step===1){d.approval=form.elements.approval.checked;d.audience=[...form.querySelectorAll('[name=audience]:checked')].map(e=>e.value);}}
function wizard(){
 const d=runtime.draft,step=runtime.step,x=runtime.releaseId?getItem(runtime.releaseId):null,nextVersion=x?Math.max(...x.versions.map(v=>v.n))+1:1;
 const steps=`<div class="sq-wizard-steps">${['기본 정보','파일·연결','확인·게시'].map((label,i)=>`<span class="${step===i+1?'active':''}"><b>${i+1}</b>${label}</span>`).join('')}</div>`;
 let content='';
 if(step===1)content=`<div class="sq-form-grid"><label class="sq-field wide"><span>도구 이름 *</span><input name="name" value="${esc(d.name)}" maxlength="50" placeholder="예: 주간 보고서 작성" required></label><label class="sq-field wide"><span>한 줄 소개 *</span><textarea name="desc" maxlength="200" placeholder="어떤 업무를 어떻게 도와주는지 적어주세요." required>${esc(d.desc)}</textarea></label>${usageExampleField(d.usageExample)}${workTagField(d.workTags)}<label class="sq-field"><span>사용 프로그램</span><select name="platform">${options(['Claude','ChatGPT','기타'],d.platform)}</select></label><label class="sq-field"><span>공유 유형</span><select name="type">${options(['MCP/Tool','Skill','플러그인/하네스'],d.type)}</select></label><label class="sq-field"><span>등록 조직</span><select name="org">${options(organizations.filter(o=>server.user.role==='admin'||o.name==='공통'||o.name===server.user.org).map(o=>o.name),d.org)}</select></label><label class="sq-field"><span>업무 분야</span><select name="category">${options(['공통 업무','제조','장비','기술'],d.category)}</select></label><label class="sq-field"><span>담당자 *</span><input name="owner" value="${esc(d.owner)}" required></label><label class="sq-field"><span>목록 공개 범위</span><select name="visibility">${options(['전체 공개','선택 조직'],d.visibility)}</select></label><div class="sq-field wide" id="sq-audience" ${d.visibility==='선택 조직'?'':'hidden'}><span>열람할 수 있는 조직</span><div class="sq-choice-row">${organizations.map(o=>`<label><input type="checkbox" name="audience" value="${esc(o.name)}" ${d.audience.includes(o.name)?'checked':''}>${esc(o.name)}</label>`).join('')}</div></div><div class="sq-field wide"><span>사용 승인</span><label class="sq-choice-row"><input type="checkbox" name="approval" ${d.approval?'checked':''}>사용 전 담당자의 승인이 필요합니다.</label><small>목록을 볼 수 있는 사람과 실제 사용할 수 있는 사람을 따로 정합니다.</small></div></div><div class="sq-callout">Skill에는 지침 문서뿐 아니라 Python 코드와 참고 자료도 포함할 수 있습니다. 함께 쓰는 파일은 ZIP으로 묶어주세요.</div>`;
 if(step===2)content=`<div class="sq-choice-row"><label><input type="radio" name="mode" value="file" ${d.mode==='file'?'checked':''}>파일 등록</label><label><input type="radio" name="mode" value="url" ${d.mode==='url'?'checked':''}>URL 연결</label><label><input type="radio" name="mode" value="command" ${d.mode==='command'?'checked':''}>명령어 안내</label></div>${d.mode==='file'?`<div class="sq-upload">${icon('upload-cloud')}<h3>${d.file?esc(d.file.name):'공유할 파일을 선택하세요.'}</h3><p>ZIP · AX 확장 · EXE · MSI · PS1 · MD / 게시할 때 서버로 전송합니다.</p><input type="file" name="artifact" accept=".zip,.axextension,.exe,.msi,.ps1,.md" aria-label="공유 파일 선택"></div>`:d.mode==='command'?commandFields(d):`<label class="sq-field" style="margin-top:20px"><span>연결 주소 *</span><input name="url" type="url" value="${esc(d.url)}" placeholder="http://mcp.example.internal:8080/mcp"></label><div class="sq-callout">MCP 서버나 API의 HTTP·HTTPS 주소를 등록합니다. 포트와 경로도 입력할 수 있습니다. 연결 방법을 아래에 적어 주세요. HTTP 연결은 암호화되지 않으므로 주소에 KEY나 비밀번호를 넣지 마세요.</div>`}<div class="sq-form-grid"><label class="sq-field"><span>사용 환경</span><input name="environment" value="${esc(d.environment)}" placeholder="예: Windows · Claude Code"></label><label class="sq-field"><span>자동 배포 번호</span><input value="v${nextVersion} · 게시할 때 자동 생성" readonly></label><label class="sq-field wide"><span>설치·연결 방법 *</span><small>받은 파일이나 URL로 실제 사용을 시작하는 순서입니다. EXE도 실행할 파일과 설치 후 확인 방법을 적어주세요.</small><textarea name="guide" required placeholder="예: EXE 실행 후 Claude를 다시 시작하세요. / ZIP을 풀어 Skills 폴더에 넣으세요. / MCP URL을 연결 설정에 추가하세요.">${esc(d.guide)}</textarea></label><label class="sq-field wide"><span>이번에 바뀐 내용</span><textarea name="changes" placeholder="예: 보고서 양식 선택 기능을 추가했습니다.">${esc(d.changes)}</textarea></label></div>${d.platform==='ChatGPT'?'<div class="sq-callout">ChatGPT 항목은 파일 활용인지 원격 연결인지 구분합니다. 사내 계정에서 확인되지 않은 연결은 ‘조건 확인 필요’로 표시합니다.</div>':''}`;
 if(step===3)content=`<div class="sq-detail-hero"><span class="sq-badge blue">배포 미리보기 · v${nextVersion}</span><h3 style="margin-top:12px">${esc(d.name)}</h3><p>${esc(d.desc)}</p>${usageExampleHTML(d.usageExample,true)}</div><dl class="sq-meta"><dt>프로그램 / 유형</dt><dd>${esc(d.platform)} / ${esc(d.type)}</dd><dt>조직 / 담당자</dt><dd>${esc(d.org)} / ${esc(d.owner)}</dd><dt>공개 / 사용</dt><dd>${esc(d.visibility)}${d.visibility==='선택 조직'?' · '+esc(d.audience.join(', ')):''} / ${d.approval?'승인 후 사용':'바로 안내'}</dd><dt>관련 업무</dt><dd>${tagChips(Core.normalizeTags(d.workTags))||'미입력'}</dd><dt>등록 대상</dt><dd>${esc(d.mode==='command'?'설치 범위 선택 후 명령어 복사':d.mode==='url'?d.url:d.file?.name)}</dd><dt>지원 수준</dt><dd>${d.platform==='ChatGPT'?(d.mode==='url'?'연결 조건 확인 필요':'파일 활용 안내'):d.mode==='url'?'서버 연결 안내':/\.(exe|msi|ps1)$/i.test(d.file?.name||'')?'수동 설치 · 자동 업데이트 미검증':'패키지 설치 안내'}</dd></dl><div class="sq-callout"><strong>${d.mode==='file'?'게시하면 서버에서 기본 파일 검사를 진행합니다.':'게시하면 입력한 연결·설치 정보를 버전별로 저장합니다.'}</strong><br>${d.mode==='command'?'명령어는 서버에서 실행하지 않으며, 사용자가 설치 범위를 선택해 복사합니다.':d.mode==='url'?'입력한 HTTP·HTTPS 주소와 연결 안내를 저장합니다. 주소만으로 원격 MCP를 자동 설정하거나 API를 실행하지 않습니다.':'올린 파일 형식 그대로 저장하고 v1, v2처럼 배포 번호를 발급합니다. EXE 설치 파일을 배포하려면 완성된 EXE를 선택하세요. ZIP은 ZIP으로 배포됩니다. 기본 파일 검사에는 악성코드 검사와 실행 검증이 포함되지 않습니다.'}</div>`;
 openModal(x?'새 버전 등록':'도구 등록',x?`${x.name} · 버전은 자동으로 관리합니다.`:'잘 만든 도구를 동료들과 나눠보세요.',`${steps}<form id="sq-register-form" novalidate>${content}<p id="sq-register-error" class="sq-error" role="alert"></p><div class="sq-actions">${step>1?button('wizard-back','이전'):button('creator-guide','작성 가이드','sq-link')}${step<3?'<button class="sq-primary cursor-interaction">다음</button>':button('publish','게시','sq-primary')}</div></form>`);
}
async function publish(){
 if(runtime.publishBusy||runtime.registrationChecking)return;
 if(typeof registrationDraftMatchesUser==='function'&&!registrationDraftMatchesUser())throw Error('로그인한 사용자가 바뀌었습니다. 도구 등록을 다시 열어 주세요.');
 const d=runtime.draft;if(!d)return;
 if(typeof saveRegistrationDraft==='function')saveRegistrationDraft();
 const submittedName=d.name,draftOwner=runtime.draftOwner,viewToken=runtime.detailLoadToken,draftSequence=runtime.draftChangeSequence||0;
 const draftRevision=typeof registrationDraftRevision==='function'?registrationDraftRevision():null;
 const error=packageBlockingError(d)||Core.validate(d,1)||Core.validate(d,2);if(runtime.step!==3||error){if(error)throw Error(error);return;}
 runtime.publishBusy=true;
 try{
 const metadata=JSON.stringify({...d,file:undefined,sample:undefined,packageInspection:undefined}),target=runtime.releaseId||null,file=d.mode==='file'?d.file:null;
 // Match the API's publish identity fields; preview state and revision checks are not content.
 const identity=Object.fromEntries(['name','desc','owner','platform','type','guide','environment','changes','org','orgId','category','categoryId'].map(key=>[key,String(d[key]??'').trim()]));
 // Keep prior pending receipts valid for drafts with no example.
 if(d.usageExample?.trim())identity.usageExample=d.usageExample.trim();
 identity.approval=!!d.approval;identity.workflow=d.workflow||null;identity.installProfile=d.installProfile||null;
 identity.workTags=[...new Set((Array.isArray(d.workTags)?d.workTags:String(d.workTags||'').split(/[,，\n]/)).map(tag=>tag.trim().replace(/\s+/g,' ')).filter(Boolean))];
 identity.mode=d.mode;identity.url=d.mode==='url'?String(d.url||'').trim():'';
 identity.commands=d.mode==='command'?{project:String(d.commandProject||'').trim(),user:String(d.commandUser||'').trim()}:{};
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
 const signature=JSON.stringify(canonical(identity));
 let attempt=runtime.publishAttempt;
 if(attempt?.restored||attempt?.uncertain){
  // A changed File object after reload must not allocate a second publication.
  // The server still verifies the original request's metadata and file hash.
  if(attempt.target!==target||attempt.signature!==signature&&!attempt.canCorrect)throw Error('이전 게시의 입력 내용이 달라졌습니다. 이전 내용으로 되돌리거나 게시 결과 확인에서 먼저 완료 여부를 확인해 주세요.');
  attempt.file=file;attempt.signature=signature;
 }else if(!attempt||attempt.signature!==signature||attempt.target!==target||attempt.file!==file){
  const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
  attempt=runtime.publishAttempt={signature,target,file,id:`${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`};
 }
 if(typeof saveRegistrationDraft==='function')saveRegistrationDraft();
 const progress=typeof $==='function'?$('#sq-register-error'):null;
 const validResult=value=>Number.isInteger(value?.id)&&value.id>0&&Number.isInteger(value?.version)&&value.version>0&&(!target||value.id===target);
 const recover=async()=>{
  if(progress){progress.textContent='연결이 끊겨 서버의 게시 결과를 확인하고 있습니다…';progress.setAttribute('role','status');progress.setAttribute('aria-live','polite');}
  // Check only: the first POST may still be committing. Never repeat an upload automatically.
  for(let check=0;check<3;check++){
   if(check)await new Promise(resolve=>setTimeout(resolve,check*750));
   let receipt;
   try{receipt=await requestAPI(`/api/publish-requests/${attempt.id}`,'GET',undefined,{timeoutMs:4000,redirectOnAuth:false});}
   catch(error){if(error.uncertain&&check<2)continue;throw error;}
   if(receipt.status==='confirmed'&&validResult(receipt))return receipt;
   if(receipt.status!=='unconfirmed')throw Error('게시 결과를 확인하지 못했습니다.');
  }
  return null;
 };
 const unresolved=cause=>{
  const message=cause?.status===401?'로그인이 만료되어 게시 결과를 확인하지 못했습니다. 다시 로그인한 뒤 등록 관리에서 확인해 주세요.':`게시 완료 여부를 아직 확인하지 못했습니다. 입력한 내용과 파일은 유지했습니다. 잠시 후 다시 게시를 누르면 같은 요청 번호로 확인합니다. [요청 번호: ${attempt.id}]`;
  const error=Error(message);error.uncertain=true;return error;
 };
 let result;
 if(attempt.uncertain){try{result=await recover();}catch(error){throw unresolved(error);}}
 if(!result){
  const form=new FormData();form.append('metadata',JSON.stringify({...JSON.parse(metadata),clientRequestId:attempt.id}));if(file)form.append('artifact',file);
  try{result=await requestAPI(target?`/api/tools/${target}/versions`:'/api/tools','POST',form);if(!validResult(result)){const error=Error('게시 응답 형식을 확인하지 못했습니다.');error.uncertain=true;throw error;}}
  catch(error){
   if((attempt.restored||attempt.uncertain)&&!error.uncertain&&error.status===400)attempt.canCorrect=true;
   if(!error.uncertain)throw error;
   attempt.uncertain=true;
   try{result=await recover();}catch(recoveryError){throw unresolved(recoveryError);}
   if(!result)throw unresolved(error);
  }
 }
 // Flush any just-typed form input before inspecting/clearing a completed draft.
 if(typeof captureDraft==='function'&&typeof $==='function'&&$('#sq-register-form')&&runtime.draft)captureDraft();
 const ownsDraft=(runtime.draftChangeSequence||0)===draftSequence&&runtime.draft===d&&runtime.releaseId===target&&runtime.draftOwner===draftOwner&&JSON.stringify({...d,file:undefined,sample:undefined,packageInspection:undefined})===metadata&&(d.mode==='file'?d.file:null)===file;
 // Navigating back changes the saved step and revision, not the submitted
 // content. Only this unchanged draft can clear its latest saved revision.
 const completedRevision=ownsDraft&&typeof registrationDraftRevision==='function'?registrationDraftRevision():draftRevision;
 if(typeof clearRegistrationDraft==='function')clearRegistrationDraft(draftOwner,target,completedRevision);
 if(ownsDraft)runtime.draft=null;
 if(runtime.publishAttempt===attempt)runtime.publishAttempt=null;
 if(typeof settleRegistrationAttempt==='function')settleRegistrationAttempt(draftOwner,target,attempt.id);
 // A reopened, unchanged copy of this exact draft also needs its receipt.
 // Preserve any other dialog opened before or during the list refresh.
 const receiptToken=ownsDraft&&typeof registrationVisible==='function'&&registrationVisible()?runtime.detailLoadToken:viewToken;
 const stillHere=()=>ownsDraft&&runtime.detailLoadToken===receiptToken&&(typeof server==='undefined'||server.user.id===draftOwner);
 if(stillHere())runtime.newId=result.id;
 let refreshNotice='';try{await refresh();}catch{refreshNotice='게시가 완료되었습니다. 목록을 갱신하지 못했으므로 새로고침 후 확인해 주세요.';}
 if(!stillHere()){
  if(typeof server==='undefined'||server.user.id===draftOwner){
   const status=typeof $==='function'?$('#sq-status'):null;
   if(status)status.textContent=`${submittedName} 게시가 완료되었습니다. 등록 관리에서 확인할 수 있어요.`;
  }
  return result;
 }
 openModal('공유할 준비가 되었습니다.','게시 완료',`<div class="sq-success"><span class="sq-feature-icon">${icon('check')}</span><h3>${esc(getItem(result.id)?.name||d.name)}</h3><p>v${result.version}을 서버에 저장했습니다.<br>설치·연결 안내와 공개 범위를 확인해 주세요.</p>${refreshNotice?`<p role="status">${refreshNotice}</p>`:''}${result.pending?'<p role="status">게시가 완료되었습니다. 이력·알림은 다음 조회 시 동기화됩니다.</p>':''}${result.packageWarning?`<div class="ws-package"><strong>파일은 게시되었습니다. 배포 정보는 읽지 못했습니다.</strong><p>${esc(result.packageWarning)}</p><p>직접 입력한 등록 정보로 제공됩니다.</p></div>`:''}${result.deploymentUrl?`<div class="ws-package"><strong>도구 ID ${result.id} · 배포 v${result.version}</strong><p>배포 정보에 원본 파일·버전 확인 주소를 연결했습니다.</p><a class="sq-link" href="${esc(result.deploymentUrl)}" download>배포 정보 JSON 받기</a></div>`:''}<div class="sq-actions" style="justify-content:center">${button('published-detail','상세 화면 보기','sq-primary')}${button('manage','등록 도구 관리')}</div></div>`);
 }finally{runtime.publishBusy=false;if(typeof saveRegistrationDraft==='function')saveRegistrationDraft();}
}
function versionManager(id){const x=getItem(id);runtime.detailId=x.id;const rows=x.versions.filter(v=>!v.deleted).map(v=>`<div class="sq-version"><div><strong>v${v.n}</strong> ${v.n===x.active?'<span class="sq-badge blue">현재 배포</span>':v.withdrawn?'<span class="sq-badge">배포 중단</span>':v.n===x.fallback?'<span class="sq-badge">복구용 보호</span>':''}<p>${esc(v.note)} · ${v.age}일 전 · ${v.size} MB</p></div><div class="sq-row-actions">${button('rollback','이 버전으로 복구','',`data-version="${v.n}" ${v.n===x.active||v.withdrawn?'disabled':''}`)}${button('delete-version','삭제','',`data-version="${v.n}" ${Core.canDelete(x,v)?'':'disabled'}`)}</div></div>`).join('');openModal('버전과 배포 관리',x.name,`<div class="sq-admin-head"><div><h3>현재 배포 v${x.active}</h3><p class="sq-note">배포 지시 번호 ${x.revision} · ${x.updatePaused?'업데이트 보류':'업데이트 정보 제공'}</p></div>${button('new-release','새 버전 등록','sq-primary',`data-id="${x.id}"`)}</div>${x.updatePaused?'<div class="sq-callout"><strong>이전 버전으로 복구했습니다.</strong> 문제가 있던 버전은 배포가 중단되었습니다. 사용자 PC 반영 여부는 연동 앱에서 별도로 확인해야 합니다.</div>':''}<div class="sq-version-list">${rows}</div><div class="sq-callout">현재 배포와 복구용 버전은 삭제할 수 없습니다. PC별 설치 현황은 아직 수집하지 않습니다. 파일을 지워도 배포 이력과 변경 기록은 남깁니다.</div><div class="sq-actions">${button('manage','관리 목록으로')}</div>`);}
function manage(tab='tools'){
 runtime.adminTab=tab;const tabs=[['tools','등록 도구'],['requests','권한 신청'],...(server.user.role==='admin'?[['orgs','조직 설정'],['storage','저장 공간'],['ideas','아이디어'],['activity','사용 이력']]:[])].map(([value,label])=>button('admin-tab',label,'',`data-tab="${value}" aria-pressed="${tab===value}"`)).join('');let content='';
 if(tab==='tools')content=`<div class="sq-admin-head"><div><h3>등록한 도구와 배포 상태</h3><p class="sq-note">수정 권한이 있는 도구만 표시됩니다.</p></div>${button('register','도구 등록','sq-primary')}</div><div class="sq-admin-list">${items.filter(x=>x.canManage).map(x=>`<div class="sq-admin-row"><div><strong>${esc(x.name)}</strong><p>${esc(x.org)} · ${esc(x.owner)} · v${x.active} · ${x.hidden?'목록에서 숨김':x.updatePaused?'복구 후 점검 중':'공개 중'}</p></div><div class="sq-row-actions">${button('edit-tool','정보 수정','',`data-id="${x.id}"`)}${button('manage-versions','버전 관리','',`data-id="${x.id}"`)}${button('toggle-hidden',x.hidden?'다시 공개':'공개 중단','',`data-id="${x.id}"`)}</div></div>`).join('')}</div>`;
 if(tab==='requests')content=`<div class="sq-admin-head"><h3>사용 권한 신청</h3><span class="sq-note">도구 담당자 승인 화면</span></div><div class="sq-admin-list">${requests.map(r=>`<div class="sq-admin-row"><div><strong>${esc(r.name)}</strong> <span class="sq-badge">${r.status}</span><p>${esc(r.who)}<br>${esc(r.reason)}</p></div>${r.status==='대기'?`<div class="sq-row-actions">${button('approve','승인','',`data-request="${r.id}"`)}${button('reject','반려','',`data-request="${r.id}"`)}</div>`:''}</div>`).join('')||'<p class="sq-note">접수된 신청이 없습니다.</p>'}</div><div class="sq-callout">승인은 도구 사용 범위에만 반영합니다. 데이터베이스나 문서 시스템의 권한을 자동으로 부여하지 않습니다.</div>`;
 if(tab==='orgs')content=`<div class="sq-admin-head"><div><h3>조직과 승인 담당자</h3><p class="sq-note">검색 필터와 도구 등록 시 선택하는 조직입니다.</p></div>${button('add-org','조직 추가','sq-primary')}</div><div class="sq-admin-list">${organizations.map((o,i)=>`<div class="sq-admin-row"><div><strong>${esc(o.name)}</strong><p>담당자 ${esc(o.owner)} · 등록 도구 ${items.filter(x=>x.org===o.name).length}개</p></div>${button('edit-org','수정','sq-link',`data-org-index="${i}"`)}</div>`).join('')}</div><div class="sq-callout">‘공통’은 여러 조직이 함께 쓰는 도구를 등록할 때 선택합니다. 사용자의 소속과 권한은 로그인 계정으로 확인합니다. 조직 담당자 이름은 안내용이며, 실제 승인은 도구 등록자 또는 운영자가 처리합니다.</div>`;
 if(tab==='storage'){const used=(server.storage?.used||0)/1048576,candidates=items.flatMap(x=>Core.retention(x,policy.keep,policy.days).map(v=>({item:x,v}))),size=candidates.reduce((n,c)=>n+c.v.size,0);content=`<div class="sq-storage-head"><div><h3>서버 저장 공간</h3><p class="sq-note">Flask 서버의 배포 파일 사용량 · DB와 로그 제외</p></div><div class="sq-storage-size">${(used/1024).toFixed(2)} <small>/ ${((server.storage?.quota||0)/1073741824).toFixed(1)} GB</small></div></div><div class="sq-storage-meter" role="meter" aria-label="서버 저장 공간 사용량" aria-valuemin="0" aria-valuemax="${(server.storage?.quota||1)/1048576}" aria-valuenow="${used}"><span style="width:${Math.min(100,used/((server.storage?.quota||1)/1048576)*100)}%"></span></div><p class="sq-note">현재 배포와 복구용 버전은 정리 대상에서 제외됩니다.</p><form id="sq-policy-form" style="margin-top:24px"><div class="sq-form-grid"><label class="sq-field"><span>도구별 최소 보관 버전</span><select name="keep">${[2,3,5].map(n=>`<option value="${n}" ${n===policy.keep?'selected':''}>최근 ${n}개</option>`).join('')}</select></label><label class="sq-field"><span>정리 대상으로 표시할 시점</span><select name="days">${[30,90,180].map(n=>`<option value="${n}" ${n===policy.days?'selected':''}>${n}일 지난 파일</option>`).join('')}</select></label></div><div class="sq-actions"><button class="sq-secondary cursor-interaction">보관 기준 적용</button></div></form><div class="sq-callout"><strong>${candidates.length}개 파일 · ${size} MB 정리 가능</strong><br>보관 기준을 적용해도 즉시 지우지 않습니다. 아래에서 대상 목록을 확인한 뒤 삭제합니다.</div>${button('cleanup-preview','정리 대상 확인','sq-primary','')}${audit.length?`<div class="sq-callout"><strong>최근 작업</strong><br>${audit.slice(0,4).map(esc).join('<br>')}</div>`:''}`;}
 if(tab==='ideas')content=server.ideas.map(i=>`<article class="sq-comment"><strong>${esc(i.name)}</strong><small>${esc(i.author)} · ${esc(i.category)}</small><p>${esc(i.body)}</p></article>`).join('')||'<p class="sq-note">접수된 아이디어가 없습니다.</p>';
 if(tab==='activity')content=activityPanel();
 openModal('운영 관리','관리자·등록자 화면',`<div class="sq-tabs" aria-label="관리 메뉴">${tabs}</div>${content}`);
}
function editTool(id){const x=getItem(id);runtime.detailId=x.id;openModal('등록 정보 수정',x.name,`<form id="sq-edit-tool-form"><div class="sq-form-grid"><label class="sq-field wide"><span>도구 이름</span><input name="name" value="${esc(x.name)}" required maxlength="50"></label><label class="sq-field wide"><span>설명</span><textarea name="desc" required>${esc(x.desc)}</textarea></label>${usageExampleField(x.usageExample)}${workTagField((x.workTags||[]).join(', '))}<label class="sq-field"><span>등록 조직</span><select name="org">${options(organizations.filter(o=>server.user.role==='admin'||o.name==='공통'||o.name===server.user.org).map(o=>o.name),x.org)}</select></label><label class="sq-field"><span>담당자</span><input name="owner" value="${esc(x.owner)}" required></label><label class="sq-field"><span>공개 범위</span><select name="visibility">${options(['전체 공개','선택 조직'],x.visibility)}</select></label><label class="sq-field"><span>사용 승인</span><select name="approval"><option value="false" ${!x.approval?'selected':''}>승인 없이 사용 안내</option><option value="true" ${x.approval?'selected':''}>담당자 승인 필요</option></select></label><div class="sq-field wide"><span>선택 조직 공개 대상</span><div class="sq-choice-row">${organizations.map(o=>`<label><input type="checkbox" name="audience" value="${esc(o.name)}" ${(x.audience||[x.org]).includes(o.name)?'checked':''}>${esc(o.name)}</label>`).join('')}</div><small>공개 범위가 ‘선택 조직’일 때 적용됩니다.</small></div></div><p class="sq-error" id="sq-edit-error" role="alert"></p><div class="sq-actions">${button('manage','취소')}<button class="sq-primary cursor-interaction">변경 저장</button></div></form>`);}
function editOrg(index){runtime.orgIndex=index;const o=organizations[index];openModal(o?'조직 설정 수정':'조직 추가','조직 이름과 승인 담당자',`<form id="sq-org-form"><div class="sq-form-grid"><label class="sq-field"><span>조직 이름</span><input name="name" value="${esc(o?.name||'')}" required maxlength="30" ${o?.name==='공통'?'readonly':''}></label><label class="sq-field"><span>승인 담당자</span><input name="owner" value="${esc(o?.owner||'')}" required></label></div><p class="sq-error" id="sq-org-error" role="alert"></p><div class="sq-actions">${button('admin-tab','취소','sq-secondary','data-tab="orgs"')}<button class="sq-primary cursor-interaction">저장</button></div></form>`);}
function cleanupPreview(){const candidates=items.flatMap(x=>Core.retention(x,policy.keep,policy.days).map(v=>({item:x,v})));runtime.cleanup=candidates;openModal('이전 버전 정리','삭제하기 전 대상 확인',`<div class="sq-callout"><strong>${candidates.length}개 파일 · ${candidates.reduce((n,c)=>n+c.v.size,0)} MB</strong><br>현재 배포·복구용 파일을 제외한 목록입니다. 삭제 후에는 해당 파일을 내려받거나 복구할 수 없습니다.</div><div class="sq-version-list">${candidates.map(c=>`<div class="sq-version"><div><strong>${esc(c.item.name)} · v${c.v.n}</strong><p>${c.v.age}일 전 · ${c.v.size} MB</p></div><span class="sq-badge">정리 가능</span></div>`).join('')}</div><div class="sq-actions">${button('admin-tab','돌아가기','sq-secondary','data-tab="storage"')}${button('cleanup-confirm','이 파일들 삭제','sq-primary',candidates.length?'':'disabled')}</div>`);}
function creatorGuide(){openModal('공유를 준비하는 가장 쉬운 방법','등록 가이드',`<ol class="sq-steps-list"><li><strong>누가, 어떤 프로그램에서 쓸지 정하세요.</strong><p>Claude · ChatGPT · 기타 중 하나를 선택하고 사용 환경을 적습니다. 관련 업무에는 ‘불량 분석, 수율 검토’처럼 동료가 검색할 말을 쉼표로 구분해 입력하세요.</p></li><li><strong>지침과 코드를 한 묶음으로 준비하세요.</strong><p>단일 Skill은 MD 그대로, 보조 코드가 있으면 ZIP으로 준비하세요. MCP는 URL이나 터미널 명령어로도 등록할 수 있습니다.</p></li><li><strong>파일에 맞는 배포 방식을 선택하세요.</strong><p>ZIP은 패키지, EXE·MSI는 기존 설치 프로그램, PS1은 설치 스크립트로 받습니다. 자동 설치를 지원하려면 실행·버전 확인·제거 규칙을 추가로 검증합니다.</p></li><li><strong>동료가 따라 할 설치 방법을 적으세요.</strong><p>필요한 계정, 실행할 파일, 설치 위치와 간단한 확인 예시를 적습니다. 버전 번호는 웹에서 발급합니다.</p></li></ol><div class="sq-callout"><strong>제작 도우미에 줄 요청 예시</strong><br>“이 도구를 사내 공유용으로 정리해줘. 지침, 실행 코드, 필요한 라이브러리, 설치·제거 방법, 사용 예시를 포함하고 내 개인 경로나 비밀키는 제외해줘.”</div><div class="sq-actions">${runtime.draft?button('resume-draft','작성 중인 등록으로 돌아가기','sq-primary'):button('register','도구 등록 시작','sq-primary')}</div>`);}
function downloadResource(kind){const asset=window.PT_GUIDE_ASSETS?.[kind];if(!asset){announce('다운로드 자료는 브라우저용 전체화면 HTML에 포함되어 있습니다. 해당 파일에서 다시 눌러주세요.');return;}const bytes=Uint8Array.from(atob(asset.base64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:asset.mime}));const a=document.createElement('a');a.href=url;a.download=asset.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);announce(`${asset.name} 다운로드를 시작했습니다. 브라우저의 다운로드 목록에서 확인하세요.`);}
function resourceGuide(){openModal('공유 준비를 더 쉽게.','P&T AI SQUARE · 등록자 도우미',`<div class="sq-detail-hero"><h3>AI와 함께 파일을 정리하고,<br>가이드를 보며 등록하세요.</h3><p>파일 배포 Skill은 코드와 설치 안내에 ai-square.json 배포 정보를 더합니다. 웹이 이 정보를 읽고 필수 파일을 검사합니다.</p></div><div class="sq-two-col"><section><span class="sq-badge blue">AI로 준비하기</span><h3 style="margin:12px 0">파일 배포 Skill</h3><p class="sq-note">SKILL.md · 배포 정보 양식 · ZIP/MD 준비 스크립트 · 설치 범위 선택 템플릿을 제공합니다. 기존 코드와 지침을 함께 정리할 때 사용하세요.</p><div class="sq-actions" style="justify-content:flex-start">${button('download-skill',icon('download')+' Skill ZIP 다운로드','sq-primary')}</div></section><section><span class="sq-badge">직접 따라 하기</span><h3 style="margin:12px 0">등록 가이드</h3><p class="sq-note">파일 형식 선택부터 기본 정보, 사용 권한, 새 버전 등록까지 버튼과 실제 예시로 설명합니다. 브라우저에서 바로 읽는 HTML입니다.</p><div class="sq-actions" style="justify-content:flex-start">${button('download-guide',icon('download')+' 가이드 다운로드','sq-secondary')}</div></section></div><ol class="sq-steps-list"><li><strong>Skill ZIP을 받고 압축을 풉니다.</strong><p>Skill을 지원하는 도구에 폴더를 추가하거나 SKILL.md 내용을 작업 지침으로 제공하세요.</p></li><li><strong>공유할 프로젝트에서 준비를 요청합니다.</strong><p>“이 프로젝트를 P&T AI SQUARE에 등록할 수 있도록 파일, 설치·제거 안내, 등록 설명을 준비해줘.”</p></li><li><strong>결과를 확인한 뒤 도구 등록을 누릅니다.</strong><p>ZIP은 배포 정보를 불러오고, MD·URL·명령어는 직접 입력합니다. 읽기 실패도 수동 등록이 가능합니다. 설치 범위를 구분하고 조직·담당자·권한을 선택하세요.</p></li></ol><div class="sq-callout">Skill은 설치 프로그램이 아닌 AI 작업 지침입니다. 실제 게시·PC 설치·권한 변경은 자동으로 실행하지 않습니다. 배포 자료는 초안이며, 사용 중인 프로그램의 호환성과 사내 규칙을 확인해야 합니다.</div><div class="sq-actions">${runtime.draft?button('resume-draft','작성 중인 등록으로 돌아가기','sq-primary'):button('register','도구 등록 시작','sq-primary')}</div>`);}
const actions={
 home:()=>{state.query='';navigate('home');},
 browse:()=>{state.query='';state.type='전체';state.category='모든 업무';navigate('browse','discovery');},
 'browse-downloads':()=>{state.query='';state.type='전체';state.category='모든 업무';navigate('browse','downloads');},
 'browse-recent':()=>{state.query='';state.type='전체';state.category='모든 업무';navigate('browse','recent');},
 'clear-filters':()=>{Object.assign(state,{query:'',platform:'전체',homeType:'전체',org:'전체 조직',type:'전체',category:'모든 업무',page:0});render();persist();},
 'catalog-prev':()=>{state.page--;renderCatalog();mountIcons();},
 'catalog-next':()=>{state.page++;renderCatalog();mountIcons();},
 detail:b=>detail(b.dataset.id||runtime.detailId),
 'detail-tab':b=>detail(runtime.detailId,b.dataset.tab),
 like:b=>{
  const id=+b.dataset.id,x=getItem(id);state.liked.has(id)?state.liked.delete(id):state.liked.add(id);
  const liked=state.liked.has(id);
  $$(`[data-action="like"][data-id="${id}"]`).forEach(control=>{control.setAttribute('aria-pressed',String(liked));const count=control.querySelector('[data-like-count]')||(control.classList.contains('sq-like')?control.querySelector('span'):null);if(count)count.textContent=num(x.likes+(liked?1:0));const label=control.querySelector('[data-like-label]');if(label)label.textContent=liked?'좋아요 취소':'좋아요';});
  if($('#sq-dialog').open&&runtime.detailId===id){const summary=$('.sq-detail-id p');if(summary)summary.textContent=`다운로드 ${num(x.downloads)} · 좋아요 ${num(x.likes+(liked?1:0))}`;}
  const heart=b.querySelector('svg');if(liked&&!motion.matches&&heart?.animate)heart.animate([{transform:'scale(1)'},{transform:'scale(1.3)',offset:.4},{transform:'scale(1)'}],{duration:330,easing:'cubic-bezier(.2,.7,.2,1)'});
  announce(liked?'좋아요를 추가했습니다.':'좋아요를 취소했습니다.');persist();
 },
 'rank-page':b=>changeRank(+b.dataset.page),
 'rank-mode':b=>{if(b.dataset.mode===state.rankMode)return;state.rankMode=b.dataset.mode;state.rankPage=0;render();},
 autoplay:()=>{state.auto=!state.auto;schedule();},
 'rank-info':()=>openModal('좋아요 2점, 다운로드 1점.','동료들이 많이 찾는 도구 · 집계 기준',`<div class="sq-detail-hero"><h3>최근의 관심과 꾸준한 인기를<br>나누어 살펴보세요.</h3><p><strong>실시간</strong>은 집계 시각부터 최근 7일, <strong>누적</strong>은 전체 기간을 기준으로 합니다. 두 순위 모두 좋아요 × 2 + 다운로드 × 1로 계산합니다.</p></div><div class="sq-callout">좋아요는 한 사람·한 도구당 한 번 반영하며, 취소하면 점수가 빠집니다. 다시 눌러도 최초 좋아요 날짜가 유지되어 최근 점수를 반복해서 올릴 수 없습니다.<br><br>다운로드는 같은 사용자·도구의 전체 기간 최초 수신만 1점입니다. 반복 수신과 업데이트는 추가 점수가 없으며, 실시간 순위는 최초 수신일이 최근 7일인 경우만 반영합니다. URL 클릭은 다운로드 점수에 포함하지 않습니다.<br><br>동점이면 해당 기간의 다운로드 수 → 좋아요 수 → 최근 도구 등록일 순입니다. 순위 행에 표시되는 좋아요·다운로드 수도 선택한 기간 기준입니다.</div><p class="sq-note">접속·새로고침·좋아요·다운로드 후 재집계합니다. 5초마다 1–5위와 6–10위를 뒤집어 보여주며, 페이지 전환 자체는 재집계가 아닙니다. 다운로드 수는 서버 응답 기준이며 설치 완료 수가 아닙니다.</p>${button('rank-refresh','집계 새로고침','sq-primary')}`),
 'rank-refresh':()=>{state.snapshot++;render();closeModal();announce('다음 가상 집계를 반영했습니다. 화면 페이지 전환과 순위 재집계는 별개입니다.');},
 'close-dialog':closeModal,
 'cancel-confirm':()=>{$('#sq-confirm').close();runtime.confirm=null;},
 confirm:()=>{const callback=runtime.confirm;runtime.confirm=null;$('#sq-confirm').close();return callback?.();},
 register:()=>register(),
 'new-release':b=>register(b.dataset.id||runtime.detailId),
 'resume-draft':wizard,
 'wizard-back':()=>{captureDraft();runtime.step=Math.max(1,runtime.step-1);wizard();},
 publish,
 'published-detail':()=>detail(runtime.newId),
 'creator-guide':()=>{captureDraft();resourceGuide();},
 'distribution-skill':()=>{captureDraft();resourceGuide();},
 'download-skill':()=>downloadResource('skill'),
 'download-guide':()=>downloadResource('guide'),
 'request-access':requestAccess,
 'version-download':b=>{const x=getItem(runtime.detailId),v=x.versions.find(v=>v.n===+b.dataset.version);if(!v||v.deleted||v.withdrawn)return;if(x.approval&&x.access!=='approved'){requestAccess();return;}announce(`${x.name} v${v.n} 다운로드를 선택했습니다. 이 시안에서는 파일을 받지 않습니다.`);},
 'connection-check':()=>announce('연결 확인 결과 예시: 계정 인증 및 테스트 요청을 확인했습니다. 실제 서비스에는 연결하지 않았습니다.'),
 manage:()=>manage(),
 'admin-tab':b=>manage(b.dataset.tab),
 'manage-versions':b=>versionManager(b.dataset.id||runtime.detailId),
 'edit-tool':b=>editTool(b.dataset.id),
 'toggle-hidden':b=>{const x=getItem(b.dataset.id);ask(x.hidden?'도구를 다시 공개할까요?':'도구 공개를 중단할까요?',`${x.name}\n${x.hidden?'검색과 홈 목록에 다시 표시됩니다.':'목록에서 숨기지만 배포 파일과 기록은 유지합니다. 이미 설치한 PC에서 자동으로 제거하지 않습니다.'}`,()=>{x.hidden=!x.hidden;audit.unshift(`${x.name} ${x.hidden?'공개 중단':'공개 재개'}`);render();manage();},x.hidden?'다시 공개':'공개 중단');},
 rollback:b=>{const x=getItem(runtime.detailId),n=+b.dataset.version;ask(`v${n}으로 되돌릴까요?`,`${x.name}\n현재 v${x.active} 대신 v${n}을 배포합니다. 문제가 있던 현재 버전은 배포를 중단하고 자동 업데이트를 보류합니다.\n이미 설치된 PC는 연동 앱의 복구 지원 여부에 따라 별도로 처리합니다.`,()=>{const old=Core.rollback(x,n);audit.unshift(`${x.name} v${old} → v${n} 복구`);render();versionManager(x.id);},'이 버전으로 복구');},
 'delete-version':b=>{const x=getItem(runtime.detailId),v=x.versions.find(v=>v.n===+b.dataset.version);if(!v||!Core.canDelete(x,v))return;ask(`v${v.n} 파일을 삭제할까요?`,`${x.name} · ${v.size} MB\n파일을 삭제하면 이 버전으로 복구하거나 내려받을 수 없습니다. 변경 이력은 유지합니다.`,()=>{if(!Core.canDelete(x,v))return;v.deleted=true;audit.unshift(`${x.name} v${v.n} 파일 삭제`);versionManager(x.id);},'파일 삭제');},
 approve:b=>{const r=requests.find(r=>r.id===+b.dataset.request);ask('사용 신청을 승인할까요?',`${r.who}\n${r.name}\n도구 사용 권한만 승인하며 원본 데이터 권한은 변경하지 않습니다.`,()=>{r.status='승인';getItem(r.itemId).access='approved';manage('requests');},'승인');},
 reject:b=>{const r=requests.find(r=>String(r.id)===b.dataset.request);if(!r)return;openModal('사용 신청 반려',r.name,`<form id="sq-reject-form" data-request="${r.id}" data-request-revision="${esc(r.requestRevision||'')}"><label class="sq-field"><span>반려 사유</span><textarea name="reason" required placeholder="신청자가 보완할 내용을 적어주세요."></textarea></label><div class="sq-actions">${button('admin-tab','취소','sq-secondary','data-tab="requests"')}<button class="sq-primary cursor-interaction">사유를 남기고 반려</button></div></form>`);},
 'add-org':()=>editOrg(-1),
 'edit-org':b=>editOrg(+b.dataset.orgIndex),
 'cleanup-preview':cleanupPreview,
 'cleanup-confirm':()=>ask('이전 버전 파일을 정리할까요?',`${runtime.cleanup.length}개 파일을 삭제합니다. 배포 이력은 유지하지만 삭제한 파일은 복구할 수 없습니다.\n현재 배포와 복구용 파일은 보존합니다.`,()=>{let count=0;for(const c of runtime.cleanup)if(Core.retention(c.item,policy.keep,policy.days).includes(c.v)){c.v.deleted=true;count++;}audit.unshift(`보관 기준에 따라 ${count}개 이전 파일 정리`);manage('storage');},'선택 파일 삭제'),
 idea:()=>openModal('이런 도구가 있으면 좋겠어요.','개발 아이디어 제안',`<form id="sq-idea-form"><div class="sq-form-grid"><label class="sq-field wide"><span>아이디어 제목</span><input name="name" required placeholder="예: 여러 장비의 점검 이력을 한 번에 비교하고 싶어요."></label><label class="sq-field wide"><span>현재 불편한 점과 원하는 결과</span><textarea name="desc" required></textarea></label><label class="sq-field"><span>관련 업무</span><select name="category">${options(['공통 업무','제조','장비','기술'],'공통 업무')}</select></label></div><div class="sq-actions"><button class="sq-primary cursor-interaction">제안 등록</button></div></form>`)
};
const server={csrf:'',user:{},rankAsOf:0,storage:null,ideas:[]};
function showError(error,target){
 const message=error?.message||'처리 중 오류가 발생했습니다.',body=$('#sq-dialog')?.open?$('#sq-dialog-body'):null;
 if(!target?.isConnected)target=body?.querySelector('#sq-register-error,#sq-edit-error,#sq-org-error')||(!body?$('#ws-capacity-message'):null);
 if(!target&&body){target=$('#ws-dialog-error');if(!target){target=document.createElement('p');target.id='ws-dialog-error';target.className='sq-error';body.prepend(target);}}
 if(!target){target=$('#sq-server-error');if(!target){target=document.createElement('p');target.id='sq-server-error';target.className='sq-server-error';$('.sq-shell').prepend(target);}}
 // The alert is also the accessible announcement; announce() would add a second blue message.
 $$('#sq-server-error,#ws-dialog-error,#sq-register-error,#sq-edit-error,#sq-org-error,#ws-capacity-message,#sq-status,#sq-modal-status').forEach(node=>{if(node!==target){node.textContent='';if(node.id==='sq-server-error')node.hidden=true;}});
 target.hidden=false;target.setAttribute('role','alert');target.setAttribute('aria-live','assertive');target.textContent=message;
 if(body)target.scrollIntoView?.({block:'nearest'});
}
async function requestAPI(url,method='GET',body,options={}){
 runtime.requestBusy=(runtime.requestBusy||0)+1;
 const controller=options.timeoutMs?new AbortController():null;
 const timer=controller?setTimeout(()=>controller.abort(),options.timeoutMs):null;
 try{const headers={'X-CSRF-Token':server.csrf};if(body&&!(body instanceof FormData))headers['Content-Type']='application/json';
 if(url==='/api/bootstrap' && options.cardsOnly)headers['X-Square-View']='cards';
 let response;
 try{response=await fetch(url,{method,credentials:'same-origin',headers,body:body instanceof FormData?body:body?JSON.stringify(body):undefined,...(controller?{signal:controller.signal}:{})});}
 catch(cause){if(!['TypeError','AbortError'].includes(cause?.name))throw cause;const error=Error('서버 응답을 받지 못했습니다. 연결 상태를 확인해 주세요.');error.code='NETWORK_ERROR';error.uncertain=true;throw error;}
 let result;
 try{result=await response.json();}
 catch{const error=Error(response.status===413?'파일 크기가 서버의 업로드 한도를 초과했습니다.':'서버 응답을 확인하지 못했습니다. 저장 결과를 확인해 주세요.');error.status=response.status;error.code='INVALID_RESPONSE';error.uncertain=response.ok||response.status>=500;throw error;}
 if(!response.ok){if(response.status===401&&options.redirectOnAuth!==false)location.assign(result?.login||'/login');const error=Error(result?.error||'요청을 처리하지 못했습니다.');error.status=response.status;error.uncertain=response.status>=500;throw error;}
 if(!result||typeof result!=='object'||Array.isArray(result)){const error=Error('서버 응답 형식을 확인하지 못했습니다.');error.code='INVALID_RESPONSE';error.uncertain=true;throw error;}
 return result;
 }finally{if(timer!==null)clearTimeout(timer);runtime.requestBusy--;}
}
async function refresh(){
 const token=runtime.refreshToken=(runtime.refreshToken||0)+1;let data;
 const notificationToken=runtime.notificationGeneration=(runtime.notificationGeneration||0)+1;
 const needDetails=()=>['manage','admin'].includes(state.route)||$('#sq-dialog')?.open;
 try{
  data=await requestAPI('/api/bootstrap','GET',undefined,{cardsOnly:!needDetails()});
  // The user may open a dialog or the management list while the cards load.
  if(data.cardsOnly && token===runtime.refreshToken && needDetails())data=await requestAPI('/api/bootstrap');
 }catch(error){if(token!==runtime.refreshToken)return false;throw error;}
 // Every caller shares this generation; a slower earlier request cannot overwrite newer data.
 if(token!==runtime.refreshToken)return false;
 // A later inbox read or a confirmed read-mark is authoritative for the badge.
 if(notificationToken!==runtime.notificationGeneration)data={...data,unread:server.unread};
 Object.assign(server,{cardsOnly:false},data);items.splice(0,items.length,...data.items.map(x=>({...x,likes:x.likes-(x.liked?1:0)})));state.liked=new Set(data.items.filter(x=>x.liked).map(x=>x.id));
 if($('#sq-server-error'))$('#sq-server-error').hidden=true;
 organizations.splice(0,organizations.length,...data.organizations);requests.splice(0,requests.length,...data.requests);Object.assign(policy,data.policy);audit.splice(0,audit.length,...data.audit);
 // renderProfile updates identity changes; keep an unchanged photo node alive.
 if(!$('#sq-session .sq-profile-name'))$('#sq-session').textContent=data.user.name+' · '+data.user.org;
 $('.sq-demo').textContent=data.dataMode==='dummy'?'샘플 데이터 · 조회 전용':data.authMode==='mock'?'SSO 미사용':'SSO 사용';
 $('[data-action=logout]').hidden=data.authMode==='mock';render();
 // A download refresh replaces item objects but leaves the open dialog intact.
 if(typeof syncToolSubscription==='function')syncToolSubscription();
 return true;
}
async function mutate(url,method,body,after){
 await requestAPI(url,method,body);
 try{await refresh();return await after?.();}
 catch(error){throw Error(`변경 내용은 저장되었습니다. 화면을 갱신하지 못했습니다. ${error.message}`);}
}
async function downloadVersion(id,n){
 if(server.dataMode==='dummy')throw Error('샘플 데이터는 조회 전용입니다. 실제 데이터 모드에서 다운로드해 주세요.');
 const x=getItem(id);if(x.approval&&x.access!=='approved'){requestAccess();return;}
 const v=x.versions.find(v=>v.n===n);if(v?.deleted||v?.withdrawn)throw Error('배포가 중단된 버전입니다.');if(v?.commands&&Object.values(v.commands).some(Boolean)){openModal(`v${n} 명령어 설치`,x.name,commandScopePanel(x,v));return;}if(!v?.filename){if(v?.url)openModal(`v${n} 연결 안내`,x.name,`<div class="sq-callout"><a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">${esc(v.url)}</a></div><p class="sq-note">이 버전에 저장된 연결 주소입니다. 원격 서버 프로그램의 버전을 되돌리는 기능은 아닙니다.</p>`);else detail(id,'connect');return;}
 // HEAD checks access without counting an event; browser streams the GET to disk.
 const check=await fetch(`/download/${id}/${n}`,{method:'HEAD'});if(!check.ok)throw Error('파일을 받을 수 없습니다. 권한 또는 배포 상태를 확인해 주세요.');
 const a=document.createElement('a');a.href=`/download/${id}/${n}`;a.download=v.filename;document.body.append(a);a.click();a.remove();
 const user=server.user.id;
 setTimeout(()=>{if(server.user.id===user)refresh().catch(showError);},1500);
}
function setLikeBusy(id,busy){$$(`[data-action="like"][data-id="${id}"]`).forEach(control=>{control.disabled=busy;if(busy)control.setAttribute('aria-busy','true');else control.removeAttribute('aria-busy');});}
function applyLikeResult(id,liked,count){
 const x=getItem(id);if(x)x.likes=count-(liked?1:0);liked?state.liked.add(id):state.liked.delete(id);
 $$(`[data-action="like"][data-id="${id}"]`).forEach(control=>{control.setAttribute('aria-pressed',String(liked));const counter=control.querySelector('[data-like-count]')||(control.classList.contains('sq-like')?control.querySelector('span'):null);if(counter)counter.textContent=num(count);const label=control.querySelector('[data-like-label]');if(label)label.textContent=liked?'좋아요 취소':'좋아요';});
 if(x&&$('#sq-dialog').open&&runtime.detailId===id){const summary=$('.sq-detail-id p');if(summary)summary.textContent=`다운로드 ${num(x.downloads)} · 좋아요 ${num(count)}`;}
}
// Catalog/rank rendering or opening a detail can create another control during the request.
new MutationObserver(()=>{runtime.likeRequests?.forEach((_,id)=>setLikeBusy(id,true));}).observe(root,{childList:true,subtree:true});
actions.like=b=>{
 const id=+b.dataset.id,pending=runtime.likeRequests||(runtime.likeRequests=new Map());
 if(pending.has(id))return pending.get(id).promise;
 const operation={},previousLiked=state.liked.has(id),liked=!previousLiked;
 const previousBase=Number(getItem(id)?.likes);
 const previousCount=Math.max(previousLiked?1:0,(Number.isFinite(previousBase)?Math.floor(previousBase):0)+(previousLiked?1:0));
 pending.set(id,operation);setLikeBusy(id,true);
 operation.promise=(async()=>{
 const result=await requestAPI(`/api/tools/${id}/like`,'PUT',{liked}),savedLiked=result.liked??liked;
 // A confirmed state write can succeed even when the separate count query is unavailable.
 const savedCount=Math.max(savedLiked?1:0,Number.isFinite(result.count)?Math.floor(result.count):previousCount+(savedLiked?1:0)-(previousLiked?1:0));
 applyLikeResult(id,savedLiked,savedCount);
 const heart=b.querySelector('svg');if(savedLiked&&!motion.matches&&heart?.animate)heart.animate([{transform:'scale(1)'},{transform:'scale(1.3)'},{transform:'scale(1)'}],{duration:330});
 // Keep concurrent cards independent, but do not apply older bootstrap responses last.
 runtime.likeRefresh=(runtime.likeRefresh||Promise.resolve()).catch(()=>{}).then(()=>refresh());
 try{await runtime.likeRefresh;}catch(error){applyLikeResult(id,savedLiked,savedCount);showError({message:`좋아요 ${savedLiked?'추가':'취소'}는 저장되었습니다. 목록·순위를 새로고침하지 못했습니다. ${error.message}`});return;}
 const historyPending=result.historyPending??(result.countsPending==null&&result.pending);
 announce(historyPending&&result.countsPending?'좋아요는 저장되었습니다. 이력·집계는 다음 조회 시 다시 확인합니다.':historyPending?'좋아요는 저장되었습니다. 이력은 다음 조회 시 동기화됩니다.':result.countsPending?'좋아요는 저장되었습니다. 집계는 목록 조회 시 다시 확인합니다.':savedLiked?'좋아요를 추가하고 순위를 갱신했습니다.':'좋아요를 취소하고 순위를 갱신했습니다.');
 })().finally(()=>{pending.delete(id);setLikeBusy(id,false);});
 return operation.promise;
};
actions['published-detail']=async()=>{
 const id=runtime.newId,token=invalidateDetailLoad();
 const viewError=error=>Error(`게시한 도구는 저장되어 있습니다. 상세 화면을 불러오지 못했습니다. ${error.message}`);
 // Only guard the bootstrap recovery; detail() starts and owns its own load token.
 try{if(!getItem(id))await refresh();}
 catch(error){if(token!==runtime.detailLoadToken)return false;throw viewError(error);}
 if(token!==runtime.detailLoadToken)return false;
 try{
  if(!getItem(id))throw Error('목록에서 게시한 도구를 찾지 못했습니다.');
  return await detail(id);
 }catch(error){throw viewError(error);}
};
actions['rank-refresh']=async()=>{await refresh();closeModal();announce('서버 집계 기준으로 갱신했습니다.');};
actions['download-file']=()=>downloadVersion(runtime.detailId,getItem(runtime.detailId).active);
actions['version-download']=b=>downloadVersion(runtime.detailId,+b.dataset.version);
actions['connection-check']=()=>detail(runtime.detailId,'connect');
actions['toggle-hidden']=b=>{const x=getItem(b.dataset.id);ask(x.hidden?'다시 공개할까요?':'공개를 중단할까요?',x.name+' · 설치된 PC의 파일은 변경하지 않습니다.',()=>mutate(`/api/tools/${x.id}`,'PATCH',{hidden:!x.hidden,expectedRevision:x.revision},()=>manage()));};
actions.rollback=b=>{const x=getItem(runtime.detailId),n=+b.dataset.version;ask(`v${n}으로 복구할까요?`,`${x.name}의 현재 배포를 중단하고 선택한 버전을 배포합니다. PC 자동 복구는 아직 지원하지 않습니다.`,()=>mutate(`/api/tools/${x.id}/rollback`,'POST',{version:n,expectedRevision:x.revision},()=>versionManager(x.id)),'이 버전으로 복구');};
actions['delete-version']=b=>{const x=getItem(runtime.detailId),n=+b.dataset.version;ask(`v${n} 파일을 삭제할까요?`,'파일 삭제는 되돌릴 수 없습니다. 배포 이력은 보존합니다.',()=>mutate(`/api/tools/${x.id}/versions/${n}`,'DELETE',null,()=>versionManager(x.id)),'파일 삭제');};
actions.approve=b=>{const expectedRevision=requests.find(r=>String(r.id)===b.dataset.request)?.requestRevision;return ask('사용 신청을 승인할까요?','도구 사용만 승인합니다. 원본 데이터 권한은 별도입니다.',()=>mutate(`/api/requests/${b.dataset.request}/decision`,'POST',{status:'승인',reason:'',expectedRevision},()=>manage('requests')),'승인');};
actions['cleanup-preview']=async()=>{const data=await requestAPI('/api/storage/candidates');runtime.cleanupServer=data.candidates;openModal('이전 버전 정리','삭제 전 대상 확인',`<div class="sq-callout">현재 배포·복구용 버전은 보호됩니다. 아래 파일은 삭제 후 복구할 수 없습니다.</div><div class="sq-version-list">${data.candidates.map(c=>`<div class="sq-version"><strong>${esc(getItem(c.tool).name)} · v${c.version}</strong><span>${(c.bytes/1048576).toFixed(2)} MB</span></div>`).join('')||'<p>새 정리 대상이 없습니다. 삭제 대기 파일이 있으면 아래 버튼으로 재시도할 수 있습니다.</p>'}</div><div class="sq-actions">${button('admin-tab','돌아가기','sq-secondary','data-tab="storage"')}${button('cleanup-confirm','선택 파일 삭제','sq-primary',data.candidates.length||server.storage?.pending?'':'disabled')}</div>`);};
actions['cleanup-confirm']=()=>ask('선택한 이전 파일을 삭제할까요?',`${runtime.cleanupServer.length}개 파일을 정리합니다.`,async()=>{const r=await requestAPI('/api/storage/cleanup','POST',{candidates:runtime.cleanupServer});await refresh();manage('storage');announce(r.pending?'일부 파일은 사용 중이어서 삭제 대기 중입니다. 다시 정리하면 재시도합니다.':'파일 정리를 완료했습니다.');},'삭제');
actions['admin-tab']=async b=>{if(b.dataset.tab==='ideas')server.ideas=(await requestAPI('/api/ideas')).ideas;manage(b.dataset.tab);if(b.dataset.tab==='activity')return openActivityHistory();};
actions['download-skill']=async()=>{
 const url='/resources/distribution-skill.zip';let response;
 try{response=await fetch(url,{method:'HEAD',credentials:'same-origin',redirect:'error',cache:'no-store'});}
 catch{throw Error('파일 배포 Skill을 받지 못했습니다. 서버 연결과 로그인 상태를 확인한 뒤 다시 시도해 주세요.');}
 if(!response.ok)throw Error(response.status===401||response.status===403?'로그인 상태 또는 다운로드 권한을 확인해 주세요.':'파일 배포 Skill 파일을 받을 수 없습니다. 운영자에게 최신 배포 파일 반영을 요청해 주세요.');
 const mime=(response.headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase();
 if(!['application/zip','application/x-zip-compressed','application/octet-stream'].includes(mime))throw Error('다운로드 파일 대신 다른 화면이 응답했습니다. 로그인 상태와 운영 서버 배포 경로를 확인해 주세요.');
 const link=document.createElement('a');link.href=url;link.download='pt-file-distribution.zip';link.click();
};
actions['download-guide']=async()=>{
 const url='/static/guides/pt-ai-square-user-guide.html';let response;
 try{response=await fetch(url,{method:'HEAD',credentials:'same-origin',redirect:'error',cache:'no-store'});}
 catch{throw Error('등록 가이드를 받지 못했습니다. 서버 연결과 로그인 상태를 확인한 뒤 다시 시도해 주세요.');}
 if(!response.ok)throw Error(response.status===401||response.status===403?'로그인 상태 또는 다운로드 권한을 확인해 주세요.':'등록 가이드를 받을 수 없습니다. 운영자에게 최신 배포 파일 반영을 요청해 주세요.');
 const mime=(response.headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase();
 if(mime!=='text/html')throw Error('등록 가이드 대신 다른 응답이 도착했습니다. 운영 서버 배포 경로를 확인해 주세요.');
 const link=document.createElement('a');link.href=url;link.download='pt-ai-square-user-guide.html';link.click();
};
actions.fullscreen=async()=>{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();};
actions.logout=()=>ask('로그아웃할까요?',server.authMode==='sso'?'웹 세션을 종료합니다. 회사 SSO 세션이 남아 있으면 다시 접속할 때 자동 인증됩니다.':'현재 웹 로그인 세션을 종료합니다.',async()=>{await requestAPI('/api/logout','POST',{});location.assign('/login');},'로그아웃');
function activityPanel(){
 const s=activityHistoryState(),f=s.draft,hasRows=s.ready&&s.rows.length>0;
 const start=s.page*s.limit+1,end=start+s.rows.length-1;
 const range=s.applied?`${s.applied.start.replaceAll('-','.')} — ${s.applied.end.replaceAll('-','.')}`:'최근 30일';
 const summary=s.loading?'이력을 불러오고 있습니다.':s.error?'조회 결과를 확인하지 못했습니다.':s.ready?`총 ${s.total.toLocaleString('ko-KR')}건`:'기간을 선택해 이력을 확인하세요.';
 return `<section id="ws-activity" class="ws-activity" aria-label="도구 사용 이력">
  <div class="ws-activity-head"><div><span class="ws-activity-eyebrow">ACTIVITY LOG</span><h2>도구 사용 이력</h2><p>도구 다운로드와 좋아요 활동을 기간별로 확인하세요.</p></div><div class="ws-activity-export"><div>${button('activity-refresh',icon('refresh-cw')+' 새로고침','sq-secondary',s.loading?'disabled':'')}${button('activity-export',icon('download')+(s.exporting?'파일 준비 중…':'CSV 다운로드'),'sq-secondary',s.exporting||s.loading||!s.ready||!s.total||s.error?'disabled':'')}</div><small>조회한 조건의 전체 이력 · 최대 50,000건</small></div></div>
  <form id="ws-activity-filter" class="ws-activity-filters" aria-label="사용 이력 조회 조건">
   <div class="ws-activity-presets" role="group" aria-label="조회 기간 빠른 선택">${[['7','최근 7일'],['30','최근 30일'],['90','최근 90일'],['custom','직접 선택']].map(([value,label])=>button('activity-preset',label,'',`type="button" data-period="${value}" aria-pressed="${s.preset===value}"`)).join('')}<span>한국 시간 (KST)</span></div>
   <div class="ws-activity-filter-fields"><label><span>시작일</span><input id="ws-activity-start" data-activity-filter="start" type="date" value="${esc(f.start)}" required></label><label><span>종료일</span><input id="ws-activity-end" data-activity-filter="end" type="date" value="${esc(f.end)}" required></label><label class="ws-activity-kind"><span>활동 유형</span><select id="ws-activity-kind" data-activity-filter="kind" aria-label="활동 유형">${Object.entries(activityKindLabels).map(([value,label])=>`<option value="${value}" ${f.kind===value?'selected':''}>${label}</option>`).join('')}</select></label><div class="ws-activity-filter-actions"><button type="submit" class="sq-primary">조회하기</button>${button('activity-reset','초기화','sq-link','type="button"')}</div></div>
   ${s.validation?`<p class="ws-activity-inline-error" role="alert">${esc(s.validation)}</p>`:''}
   <p id="ws-activity-draft-note" class="ws-activity-draft-note" ${activityFiltersChanged()?'':'hidden'}>조회하기를 눌러 변경한 조건을 적용하세요. CSV는 마지막으로 조회한 조건으로 저장됩니다.</p>
  </form>
  <div class="ws-activity-result-head"><div><strong role="status" aria-live="polite">${esc(summary)}</strong>${s.ready&&!s.loading&&!s.error?`<span>${esc(range)} · ${esc(activityKindLabels[s.applied.kind])}</span>`:''}</div><label class="ws-activity-page-size"><span>페이지당</span><select data-activity-filter="limit" aria-label="페이지당 이력 수">${[25,50,100].map(n=>`<option value="${n}" ${s.limit===n?'selected':''}>${n}개</option>`).join('')}</select></label></div>
  <div class="ws-activity-table-wrap" tabindex="0" role="region" aria-label="사용 이력 표, 가로로 스크롤할 수 있습니다" aria-busy="${s.loading}"><table class="ws-activity-table"><caption class="ws-activity-sr">한국 시간 기준 도구 사용 이력, 최신순</caption><colgroup><col class="activity-time"><col class="activity-kind"><col class="activity-tool"><col class="activity-user"><col class="activity-channel"><col class="activity-result"></colgroup><thead><tr><th scope="col">일시 <span>KST</span></th><th scope="col">활동</th><th scope="col">도구 / 버전</th><th scope="col">사용자</th><th scope="col">이용 경로</th><th scope="col">기록 구분</th></tr></thead><tbody>${s.loading?Array.from({length:6},()=>'<tr class="ws-activity-skeleton" aria-hidden="true">'+Array.from({length:6},()=>'<td><span></span></td>').join('')+'</tr>').join(''):s.error?`<tr><td colspan="6"><div class="ws-activity-empty is-error">${icon('circle-alert')}<strong>이력을 불러오지 못했습니다.</strong><p role="alert">${esc(s.error)}</p>${button('activity-retry','다시 시도','sq-secondary')}</div></td></tr>`:hasRows?s.rows.map(activityHistoryRow).join(''):`<tr><td colspan="6"><div class="ws-activity-empty">${icon('list-filter')}<strong>${s.ready?'선택한 조건의 이력이 없습니다.':'사용 이력을 확인해 보세요.'}</strong><p>기간을 넓히거나 활동 유형을 변경해 보세요.</p></div></td></tr>`}</tbody></table></div>
  <div class="ws-activity-pagination"><span>${hasRows&&!s.loading&&!s.error?`${start.toLocaleString('ko-KR')}–${end.toLocaleString('ko-KR')} / ${s.total.toLocaleString('ko-KR')}건`:'한 페이지씩 표시합니다.'}</span><nav aria-label="사용 이력 페이지">${button('activity-previous',icon('chevron-left')+' 이전','sq-secondary',s.loading||s.error||!s.ready||s.page===0?'disabled':'')}<span>${s.page+1} 페이지</span>${button('activity-next','다음 '+icon('chevron-right'),'sq-secondary',s.loading||s.error||!s.ready||!s.nextCursor?'disabled':'')}</nav></div>
  ${s.exportError?`<p class="ws-activity-inline-error" role="alert">${esc(s.exportError)}</p>`:''}${s.exportNotice?`<p class="ws-activity-export-notice" role="status">${esc(s.exportNotice)}</p>`:''}
  <details class="ws-activity-explainer"><summary>${icon('info')}기록과 순위 집계의 차이${icon('chevron-down')}</summary><p>반복 다운로드와 업데이트도 이력에 남습니다. 다운로드 순위는 같은 사용자·도구의 최초 다운로드만 반영하며, 업데이트는 제외합니다. 좋아요 취소는 현재 좋아요 수에서 빠집니다. 이전 자료는 당시 남아 있던 집계 정보만 포함하며, 기록에 없는 이용 경로는 ‘—’로 표시합니다.</p></details>
 </section>`;
}

const activityKindLabels={all:'모든 활동',download:'다운로드',like:'좋아요',unlike:'좋아요 취소'};
let activityHistory=null;
function activityDateRange(days=30){
 const today=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10);
 return {start:new Date(Date.parse(today+'T00:00:00Z')-(days-1)*86400000).toISOString().slice(0,10),end:today,kind:'all'};
}
function activityHistoryState(){
 if(!activityHistory)activityHistory={draft:activityDateRange(),preset:'30',applied:null,rows:[],total:0,limit:25,page:0,cursors:[null],nextCursor:null,sequence:0,loading:false,ready:false,error:'',validation:'',exporting:false,exportError:'',exportNotice:''};
 return activityHistory;
}
function activityHistoryVisible(){return state.route==='admin'&&work.tab==='activity'&&server.user.role==='admin';}
function activityFiltersChanged(){const s=activityHistoryState();return !!s.applied&&['start','end','kind'].some(key=>s.draft[key]!==s.applied[key]);}
function renderActivityHistory(){
 if(!activityHistoryVisible())return;
 const panel=$('#ws-activity');
 if(panel){
  const active=document.activeElement,inside=panel.contains?.(active),control=active?.classList?.contains('ws-select')?active.previousElementSibling:active;
  const focusId=inside&&/^[a-z0-9-]+$/.test(control?.id||'')?control.id:null,action=inside&&/^[a-z0-9-]+$/.test(control?.dataset?.action||'')?control.dataset.action:null,period=control?.dataset?.period;
  panel.outerHTML=activityPanel();mountIcons();enhanceSelects();
  if(inside){let target=focusId?$('#'+focusId):action?$(`[data-action="${action}"]${['7','30','90','custom'].includes(period)?`[data-period="${period}"]`:''}`):null;if(target?.classList?.contains('ws-native'))target=target.nextElementSibling;if(!target||target.disabled)target=$('.ws-activity-table-wrap');target?.focus?.({preventScroll:true});}
 }
 else renderWorkspace();
}
function activityHistoryRow(e){
 const date=new Date(e.created*1000),valid=Number.isFinite(date.getTime());
 const dateText=valid?date.toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}):'—';
 const timeText=valid?date.toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'';
 const kind=['like','unlike','download'].includes(e.kind)?e.kind:'unknown';
 const note=e.imported?'기존 집계 이전':e.kind==='download'?(e.counted?'최초 다운로드':'반복 / 업데이트'):e.kind==='unlike'?'좋아요 취소':'좋아요 추가';
 const channel=e.channel==='api'?'API 연결':e.channel==='web'?'웹':'—';
 return `<tr><td><time ${valid?`datetime="${date.toISOString()}"`:''}>${esc(dateText)}<small>${esc(timeText)}</small></time></td><td><span class="ws-activity-kind-badge" data-kind="${kind}">${icon(kind==='download'?'download':kind==='unlike'?'heart-off':'heart')}${esc(activityKindLabels[kind]||e.kind)}</span></td><td><strong class="ws-activity-tool-name" title="${esc(e.toolName)}">${esc(e.toolName)}</strong><small>${e.version?`v${esc(e.version)} · `:''}도구 #${esc(e.tool)}</small></td><td><strong class="ws-activity-user-name" title="${esc(e.userName)}">${esc(e.userName)}</strong><small>${esc(e.user)}</small></td><td><span class="ws-activity-channel" ${channel==='—'?'title="기존 기록에 이용 경로가 없습니다."':''}>${channel}</span></td><td><span class="ws-activity-note">${esc(note)}</span></td></tr>`;
}
function validActivityDate(value){return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;}
function validateActivityFilters(filters){
 if(!validActivityDate(filters.start)||!validActivityDate(filters.end))return '시작일과 종료일을 올바르게 입력해 주세요.';
 if(filters.start>filters.end)return '종료일은 시작일과 같거나 이후여야 합니다.';
 if(!Object.hasOwn(activityKindLabels,filters.kind))return '활동 유형을 다시 선택해 주세요.';
 return '';
}
function activityQuery(filters,limit,before){
 const query=new URLSearchParams({start:filters.start,end:filters.end,kind:filters.kind});
 if(limit)query.set('limit',String(limit));if(before)query.set('before',before);return query.toString();
}
async function loadActivityHistory(filters,{page=0,cursors=[null],limit=activityHistoryState().limit}={}){
 filters={...filters};
 const s=activityHistoryState(),validation=validateActivityFilters(filters);
 if(validation){s.validation=validation;renderActivityHistory();return false;}
 const sequence=++s.sequence,query={filters:{...filters},page,cursors:[...cursors],limit};
 s.lastQuery=query;s.loading=true;s.ready=false;s.rows=[];s.error='';s.validation='';s.exportError='';s.exportNotice='';renderActivityHistory();
 try{
  const result=await requestAPI('/api/activity?'+activityQuery(filters,limit,cursors[page]),'GET',undefined,{timeoutMs:20000,redirectOnAuth:false});
  if(sequence!==s.sequence||!activityHistoryVisible())return false;
  s.rows=Array.isArray(result.events)?result.events:[];s.total=Number.isFinite(result.total)?result.total:s.rows.length;s.applied={...filters};s.limit=limit;s.page=page;s.cursors=[...cursors];s.nextCursor=result.nextCursor||null;s.ready=true;
  return true;
 }catch(error){if(sequence===s.sequence&&activityHistoryVisible())s.error=error.message||'서버 연결을 확인한 뒤 다시 시도해 주세요.';return false;}
 finally{if(sequence===s.sequence){s.loading=false;renderActivityHistory();}}
}
function openActivityHistory(){
 const s=activityHistoryState();return loadActivityHistory(s.applied||s.draft);
}
function applyActivityFilters(){const s=activityHistoryState();return loadActivityHistory({...s.draft});}
actions['activity-preset']=b=>{
 const s=activityHistoryState(),period=b.dataset.period;if(!['7','30','90','custom'].includes(period))return;
 s.preset=period;s.validation='';if(period!=='custom')s.draft={...activityDateRange(Number(period)),kind:s.draft.kind};renderActivityHistory();if(period==='custom')$('#ws-activity-start')?.focus();
};
actions['activity-reset']=()=>{const s=activityHistoryState();s.draft=activityDateRange();s.preset='30';return applyActivityFilters();};
actions['activity-refresh']=()=>{const s=activityHistoryState();if(s.loading)return;return loadActivityHistory(s.applied||s.draft);};
actions['activity-next']=()=>{const s=activityHistoryState();if(s.loading||!s.ready||!s.nextCursor)return;return loadActivityHistory(s.applied,{page:s.page+1,cursors:[...s.cursors.slice(0,s.page+1),s.nextCursor]});};
actions['activity-previous']=()=>{const s=activityHistoryState();if(s.loading||!s.ready||s.page<1)return;return loadActivityHistory(s.applied,{page:s.page-1,cursors:s.cursors});};
actions['activity-retry']=()=>{const s=activityHistoryState(),q=s.lastQuery;return q?loadActivityHistory(q.filters,q):openActivityHistory();};
actions['activity-export']=async()=>{
 const s=activityHistoryState();if(s.exporting||s.loading||!s.ready||s.error||!s.total||!s.applied)return;
 const filters={...s.applied};s.exporting=true;s.exportError='';s.exportNotice='';renderActivityHistory();
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),60000);
 try{
  const response=await fetch('/api/activity/export?'+activityQuery(filters),{credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
  if(!response.ok){let data;try{data=await response.json();}catch{}throw Error(data?.error||(response.status===401||response.status===403?'로그인 상태와 관리자 권한을 확인해 주세요.':'이력 파일을 만들지 못했습니다. 잠시 후 다시 시도해 주세요.'));}
  if(!(response.headers.get('Content-Type')||'').toLowerCase().startsWith('text/csv'))throw Error('CSV 파일 대신 다른 응답을 받았습니다. 로그인 상태를 확인해 주세요.');
  const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a');
  try{link.href=url;link.download=`activity-${filters.start.replaceAll('-','')}-${filters.end.replaceAll('-','')}.csv`;document.body.append(link);link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  s.exportNotice=`${filters.start} ~ ${filters.end} · ${activityKindLabels[filters.kind]} 전체 이력 파일을 준비했습니다.`;
 }catch(error){const message=['TypeError','AbortError'].includes(error?.name)?'파일을 받지 못했습니다. 연결 상태를 확인하거나 조회 기간을 줄인 뒤 다시 시도해 주세요.':error.message;s.exportError=`${filters.start} ~ ${filters.end} · ${message}`;}
 finally{clearTimeout(timer);s.exporting=false;renderActivityHistory();}
};
root.addEventListener('submit',e=>{if(e.target.id!=='ws-activity-filter')return;e.preventDefault();e.stopImmediatePropagation();void applyActivityFilters();},true);
root.addEventListener('change',e=>{
 const field=e.target.dataset?.activityFilter;if(!field)return;const s=activityHistoryState();
 if(field==='limit'){const limit=Number(e.target.value);if([25,50,100].includes(limit))void loadActivityHistory(s.applied||s.draft,{limit});return;}
 if(['start','end','kind'].includes(field)){s.draft[field]=e.target.value;s.validation='';if(field!=='kind'){s.preset='custom';$$('[data-action="activity-preset"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.period==='custom')));}const note=$('#ws-activity-draft-note');if(note)note.hidden=!activityFiltersChanged();}
});

root.addEventListener('click',event=>{const b=event.target.closest('button');if(!b||!root.contains(b)||b.disabled)return;if(b.hasAttribute('data-home-type')){state.homeType=b.dataset.homeType;state.rankPage=0;render();return;}if(b.hasAttribute('data-org')){state.org=b.dataset.org;state.page=0;renderCatalog();mountIcons();return;}if(b.hasAttribute('data-type')){state.type=b.dataset.type;state.page=0;renderCatalog();mountIcons();return;}const handler=actions[b.dataset.action];if(handler){event.preventDefault();b.disabled=true;Promise.resolve().then(()=>handler(b)).catch(showError).finally(()=>{if(b.isConnected)b.disabled=false;});}});
root.addEventListener('submit',event=>{
 event.preventDefault();const form=event.target;if(form.dataset.busy)return;const values=new FormData(form),data=Object.fromEntries(values);
 if(form.id==='sq-search-form'){clearTimeout(runtime.searchTimer);state.query=$('#sq-query').value.trim();if(state.route==='home'){state.type='전체';state.category='모든 업무';state.org='전체 조직';}navigate('browse','discovery');return;}
 if(form.id==='sq-access-form'){void submitAccessRequest(form,data.reason);return;}
 if(form.id==='sq-register-form'){captureDraft();const error=packageBlockingError(runtime.draft)||Core.validate(runtime.draft,runtime.step);if(error){$('#sq-register-error').textContent=error;return;}if(runtime.step===3)return;runtime.step++;wizard();return;}
 form.dataset.busy='true';form.querySelectorAll('button').forEach(b=>b.disabled=true);
 (async()=>{
  const id=runtime.detailId;
  if(form.id==='sq-comment-form'){await requestAPI(`/api/tools/${id}/comments`,'POST',{kind:data.kind,text:data.comment});await refresh();detail(id,'comments');}
  if(form.id==='sq-policy-form'){await requestAPI('/api/storage/policy','PUT',{keep:+data.keep,days:+data.days});await refresh();manage('storage');}
  if(form.id==='sq-edit-tool-form'){await requestAPI(`/api/tools/${id}`,'PATCH',{...data,approval:form.elements.approval.checked,audience:values.getAll('audience'),expectedRevision:getItem(id).revision});await refresh();manage();}
  if(form.id==='sq-org-form'){await requestAPI('/api/organizations','POST',{...data,previous:organizations[runtime.orgIndex]?.name});await refresh();manage('orgs');}
  if(form.id==='sq-reject-form'){await requestAPI(`/api/requests/${form.dataset.request}/decision`,'POST',{status:'반려',reason:data.reason,expectedRevision:form.dataset.requestRevision});await refresh();manage('requests');}
  if(form.id==='sq-idea-form'){await requestAPI('/api/ideas','POST',data);openModal('아이디어를 남겼습니다.','제안 등록 완료',`<div class="sq-success"><h3>${esc(data.name)}</h3><p>운영 관리의 아이디어 목록에 저장했습니다.</p>${button('close-dialog','확인','sq-primary')}</div>`);}
 })().catch(showError).finally(()=>{delete form.dataset.busy;form.querySelectorAll('button').forEach(b=>b.disabled=false);});
});

root.addEventListener('change',event=>{
 const el=event.target;if(el.id==='sq-sort'){state.sort=el.value;state.page=0;renderCatalog();mountIcons();}if(el.id==='sq-category'){state.category=el.value;state.page=0;renderCatalog();mountIcons();}
 if(el.closest('#sq-register-form')){if(el.name==='artifact'){captureDraft();const f=el.files?.[0];runtime.draft.file=f||null;runtime.draft.sample=false;wizard();}else if(el.name==='mode'){captureDraft();wizard();}else if(el.name==='visibility')$('#sq-audience').hidden=el.value!=='선택 조직';}
});
root.addEventListener('input',e=>{
 if(e.target.name!=='url'||!e.target.closest('#sq-register-form'))return;
 const notice=$('#sq-register-error');
 if(notice?.textContent===Core.connectionUrlError('')&&!Core.connectionUrlError(e.target.value))notice.textContent='';
});
$('#sq-query').addEventListener('input',()=>{clearTimeout(runtime.searchTimer);runtime.searchTimer=setTimeout(()=>{if($('#sq-dialog').open)return;state.query=$('#sq-query').value.trim();if(!state.query&&state.route==='home')return;if(state.route==='home'){state.type='전체';state.category='모든 업무';state.org='전체 조직';}navigate('browse','discovery');},450);});
$('#sq-dialog').addEventListener('close',()=>{runtime.returnFocus?.isConnected&&runtime.returnFocus.focus({preventScroll:true});schedule();});$('#sq-confirm').addEventListener('cancel',()=>runtime.confirm=null);document.addEventListener('visibilitychange',()=>{schedule();if(!document.hidden&&!$('#sq-dialog').open&&!runtime.requestBusy)refresh().catch(showError);});motion.addEventListener('change',()=>{if(motion.matches){$$('.sq-reveal').forEach(el=>el.classList.remove('sq-reveal','sq-visible'));runtime.revealObserver?.disconnect();}state.auto=!motion.matches;runtime.token++;runtime.busy=false;renderRanks();schedule();});
if(globalThis.IntersectionObserver)new IntersectionObserver(entries=>{const visible=entries[0].isIntersecting;if(runtime.inView!==visible){runtime.inView=visible;schedule();}},{threshold:.05}).observe($('.sq-rank-window'));else runtime.inView=true;
// BEGIN WORKSPACE EXTENSION
// Workspace extension: retain the approved home, catalog, typography and motion.
const work={tab:'tools',scope:'mine',toolsPage:1,toolsPageSize:10,toolsFilters:null,toolsFilterDraft:null,requestFilter:'대기',ideaFilter:'전체',notifications:[],unreadOnly:false,users:[]};
const dated=t=>new Date(t*1000).toLocaleString('ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const badge=s=>`<span class="ws-badge" data-status="${esc(s)}">${esc(s)}</span>`;
const blank=(i,title,body)=>`<div class="ws-empty">${icon(i)}<h3>${esc(title)}</h3><p>${esc(body)}</p></div>`;
async function afterWorkspaceSave(callback,form){
 // Call only after a confirmed write. A failed read must not invite a second save.
 if(form)form.dataset.saved='true';
 try{return await callback();}
 catch(error){const notice=Error(`변경사항은 서버에 저장되었습니다. 목록·상세 화면을 갱신하지 못했습니다. 새로고침 후 확인해 주세요. ${error.message||''}`);notice.saved=true;throw notice;}
}
const originalRender=render, originalModal=openModal, originalDetail=detail, originalManage=manage;
const originalCloseModal=closeModal,originalNavigate=navigate;
let activeDetailView=null;
const workspace=document.createElement('section');workspace.id='sq-workspace';workspace.hidden=true;$('#sq-main').append(workspace);
const nav=$('.sq-header nav');nav.insertAdjacentHTML('beforeend',`${button('ax-workspace','AX Workspace','','data-route="ax"')}${button('requests-board','기능 요청','','data-route="ideas"')}${button('manage','등록 관리','','data-route="manage"')}${button('immersion-room','AI 몰입룸','','data-route="immersion-room"')}${button('admin-home','관리자','','data-route="admin" id="ws-admin-nav" hidden')}`);
$('.sq-header-actions [data-action="manage"]').remove();
$('.sq-header-actions').insertAdjacentHTML('afterbegin',`<button class="sq-quiet ws-bell" data-action="inbox" aria-label="내 알림" title="내 알림">${icon('bell')}<span id="ws-unread" hidden></span></button>`);
render=function(){
 closePicker();
 const categories=server.categories||[];
 $('#sq-category').innerHTML=options(['모든 업무',...categories.filter(x=>x.enabled||x.name===state.category).map(x=>x.name)],state.category);
 originalRender();const special=['manage','admin','ideas','ax','immersion-room'].includes(state.route);
 const toolbar=$('.sq-toolbar'),search=$('#sq-search-form');
 workspace.hidden=!special;toolbar.hidden=special;search.hidden=special;
 $('#ws-admin-nav').hidden=server.user.role!=='admin';
 renderUnreadCount();
 if(special){
  const labels={manage:['내가 나눈 노하우.','동료의 피드백으로 더 나은 도구로.'],admin:['함께 쓰는 공간을 가꾸세요.','좋은 공유가 이어질 수 있도록.'],ideas:['작은 불편함도 좋은 시작.','함께 만들고 싶은 도구를 이야기하세요.'],ax:['AX Workspace.','업무를 연결하는 시작.'],'immersion-room':['AI 몰입룸.','함께 배우고, 깊이 몰입하는 시간.']};
  setPageHeading(...labels[state.route],true);renderWorkspace();
 }
 enhanceSelects();
};
// A late detail response must not replace a newer dialog or reopen one the user dismissed.
function invalidateDetailLoad(){return runtime.detailLoadToken=(runtime.detailLoadToken||0)+1;}
openModal=function(title,kicker,html){activeDetailView=null;invalidateDetailLoad();originalModal(title,kicker,html);decorateForms();enhanceSelects();};
closeModal=function(){activeDetailView=null;invalidateDetailLoad();return originalCloseModal();};
navigate=function(route,sort){activeDetailView=null;invalidateDetailLoad();return originalNavigate(route,sort);};
// This action captured the original function before the workspace extension loaded.
actions['close-dialog']=closeModal;
// Escape's cancel event is synchronous. A queued close event could otherwise cancel
// a newly requested detail after a deliberate close-and-open sequence.
$('#sq-dialog').addEventListener('cancel',()=>{activeDetailView=null;invalidateDetailLoad();});
function populateToolTaxonomy(select,rows,source,previous,key){
 // Base markup can omit custom categories and other organizations. Reading
 // select.value at that point would silently substitute the first option.
 const allowed=rows.filter(row=>!row.deletionPending&&(row.enabled||previous?.[key+'Id']===row.id));
 const id=source?.[key+'Id'],name=source?.[key];
 const selected=allowed.find(row=>id?row.id===id:row.name===name);
 const placeholder=key==='org'?'등록 조직을 선택해 주세요.':'업무 분야를 선택해 주세요.';
 select.innerHTML=(selected?'':`<option value="" disabled selected>${placeholder}</option>`)+options(allowed.map(row=>row.name),selected?.name);
}
function decorateForms(){
 const form=$('#sq-register-form')||$('#sq-edit-tool-form');if(!form)return;
 const editing=form.id==='sq-edit-tool-form'?getItem(runtime.detailId):null;
 if(editing&&!form.elements.guide){
  form.dataset.workForm='edit-tool';
  form.dataset.toolId=editing.id;
  form.dataset.revision=editing.revision;
  const field=document.createElement('label');
  field.className='sq-field wide';
  field.innerHTML='<span>설치 및 연결 방법</span><textarea name="guide" rows="5" maxlength="10000" required></textarea>';
  field.querySelector('textarea').value=editing.guide||'';
  (form.elements.usageExample||form.elements.desc).closest('label').after(field);
  const cancel=form.querySelector('[data-action="manage"]');
  cancel.type='button';cancel.dataset.action='close-dialog';
 }
 form.querySelector('[name=visibility]')?.closest('label')?.remove();$('#sq-audience')?.remove();
 const audience=form.querySelector('[name=audience]');audience?.closest('.sq-field')?.remove();
 const previous=editing||(runtime.releaseId?getItem(runtime.releaseId):null);
 const org=form.querySelector('[name=org]');if(org)populateToolTaxonomy(org,organizations,editing||runtime.draft,previous,'org');
 let cat=form.querySelector('[name=category]');
 if(!cat&&form.id==='sq-edit-tool-form'){const label=document.createElement('label');label.className='sq-field';label.innerHTML='<span>업무 분야</span><select name="category"></select>';form.querySelector('.sq-form-grid').append(label);cat=label.querySelector('select');}
 if(cat)populateToolTaxonomy(cat,server.categories||[],editing||runtime.draft,previous,'category');
 const approval=form.querySelector('[name=approval]');
 if(approval){
  const checked=approval.type==='checkbox'?approval.checked:approval.value==='true';
  const box=approval.closest('.sq-field');
  box.outerHTML=`<div class="sq-field wide ws-access-field"><span>조회 권한 설정</span><label class="ws-access-card"><span class="ws-access-icon">${icon('shield-check')}</span><span class="ws-access-copy"><strong>승인받은 사용자만 상세 조회</strong><small>켜면 등록자·관리자의 승인 후 상세 내용과 파일을 볼 수 있습니다.</small></span><input type="checkbox" role="switch" name="approval" aria-label="승인받은 사용자만 상세 조회" ${checked?'checked':''}></label><small>끄면 사내 사용자가 바로 조회합니다. 목록은 모두에게 보이며 등록자와 관리자는 항상 조회할 수 있습니다.</small></div>`;
 }
 const upload=form.querySelector('.sq-upload');if(upload)upload.outerHTML=uploadArea('artifact',runtime.draft.file?[runtime.draft.file]:[]);
 decoratePackageForm(form);

}

// Searchable, keyboard-accessible select surface. Native select remains the form source.
let picker=null,pickerSerial=0;
function closePicker(restore=false){if(!picker)return;const p=picker;picker=null;p.panel.remove();p.trigger.setAttribute('aria-expanded','false');if(restore&&p.trigger.isConnected)p.trigger.focus();}
function enhanceSelects(){
 $$('select').forEach(select=>{
  if(select.disabled||select.closest('[hidden]'))return;
  let trigger=select.nextElementSibling;
  if(!trigger?.classList.contains('ws-select')){trigger=document.createElement('button');trigger.type='button';trigger.className='ws-select';trigger.setAttribute('role','combobox');trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');select.after(trigger);select.classList.add('ws-native');select.tabIndex=-1;select.setAttribute('aria-hidden','true');trigger.addEventListener('click',e=>{e.preventDefault();openPicker(select,trigger);});trigger.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();openPicker(select,trigger);}});}
  trigger.innerHTML=`<span>${esc(select.selectedOptions[0]?.textContent||'선택하세요')}</span>${icon('chevron-down')}`;
  const label=select.getAttribute('aria-label')||select.closest('label')?.querySelector('span')?.textContent||'항목 선택';trigger.setAttribute('aria-label',label+' · '+(select.selectedOptions[0]?.textContent||''));
 });mountIcons();
}
function openPicker(select,trigger){
 if(picker?.trigger===trigger){closePicker(true);return;}closePicker();
 const panel=document.createElement('div');panel.className='ws-select-panel';panel.setAttribute('popover','manual');const id='ws-options-'+(++pickerSerial);
 panel.innerHTML=`<div class="ws-select-search">${icon('search')}<input type="search" placeholder="검색…" aria-label="선택 항목 검색" role="combobox" aria-expanded="true" aria-controls="${id}" aria-autocomplete="list"></div><div role="listbox" id="${id}" class="ws-select-options"></div><div class="ws-select-hint">↑ ↓ 이동 · Enter 선택 · Esc 닫기</div>`;
 (select.closest('dialog')||root).append(panel);panel.showPopover?.();
 const rect=trigger.getBoundingClientRect();panel.style.width=Math.min(Math.max(rect.width,230),innerWidth-24)+'px';panel.style.left=Math.min(rect.left,innerWidth-parseFloat(panel.style.width)-12)+'px';panel.style.top=Math.max(12,Math.min(rect.bottom+8,innerHeight-340))+'px';
 const input=panel.querySelector('input'),list=panel.querySelector('[role=listbox]');let filtered=[],index=0;
 picker={panel,trigger};trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-controls',id);
 function draw(){filtered=[...select.options].filter(o=>!o.disabled&&Core.normalizeSearch(o.text).includes(Core.normalizeSearch(input.value)));index=Math.min(index,filtered.length-1);list.innerHTML=filtered.map((o,i)=>`<button type="button" role="option" tabindex="-1" id="${id}-${i}" aria-selected="${o.selected}" class="${i===index?'is-focused':''}" data-option="${i}"><span>${esc(o.text)}</span>${o.selected?icon('check'):''}</button>`).join('')||'<p class="sq-note">일치하는 항목이 없습니다.</p>';input.setAttribute('aria-activedescendant',index>=0?`${id}-${index}`:'');mountIcons();}
 function choose(i){const o=filtered[i];if(!o)return;select.value=o.value;closePicker(true);select.dispatchEvent(new Event('change',{bubbles:true}));enhanceSelects();}
 list.addEventListener('click',e=>{const b=e.target.closest('[data-option]');if(b){e.preventDefault();choose(+b.dataset.option);}});
 input.addEventListener('input',()=>{index=0;draw();});input.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closePicker(true);}if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();index=(index+(e.key==='ArrowDown'?1:-1)+filtered.length)%Math.max(1,filtered.length);draw();list.querySelector('.is-focused')?.scrollIntoView({block:'nearest'});}if(e.key==='Enter'){e.preventDefault();choose(index);}if(e.key==='Tab')closePicker();});draw();input.focus();
}
document.addEventListener('pointerdown',e=>{if(picker&&!picker.panel.contains(e.target)&&!picker.trigger.contains(e.target))closePicker();});
window.addEventListener('resize',()=>closePicker());document.addEventListener('scroll',e=>{if(picker&&!picker.panel.contains(e.target))closePicker();},true);
$('#sq-dialog').addEventListener('close',()=>closePicker());

manage=function(tab='tools'){work.tab=tab;const adminTab=['storage','activity','taxonomy','orgs','admins'].includes(tab);work.scope=adminTab?'all':'mine';if($('#sq-dialog').open)closeModal();navigate(adminTab?'admin':'manage');};
function managementItems(){return items.filter(x=>work.scope==='all'||x.ownerId===server.user.id);}
function adminToolsFilters(){return work.toolsFilters||(work.toolsFilters={query:'',org:'',type:'',visibility:''});}
function adminToolsDraft(){return work.toolsFilterDraft||(work.toolsFilterDraft={...adminToolsFilters()});}
function adminToolsFiltersActive(){return Object.values(adminToolsFilters()).some(value=>String(value||'').trim());}
function adminToolsSearchText(value){return String(value??'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');}
function localSearchTerm(term){
 // NFKC folds both keyboard consonants and Hangul initial jamo to U+1100…U+1112.
 if(!/[\u1100-\u1112]/u.test(term))return text=>text.includes(term);
 const pattern=Array.from(term,char=>{
  const index=char.charCodeAt(0)-0x1100;
  if(index<0||index>18)return char.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const start=0xAC00+index*588;
  return `[${char}${String.fromCharCode(start)}-${String.fromCharCode(start+587)}]`;
 }).join('');
 const regex=new RegExp(pattern,'u');return text=>regex.test(text);
}
function adminToolMatches(rows){
 const f=adminToolsFilters(),query=String(f.query||'').normalize('NFKC').trim();
 const skill=query.startsWith('/')?adminToolsSearchText(query.slice(1)):null;
 const compact=adminToolsSearchText(query);
 const terms=(/^[\u1100-\u1112]+$/u.test(compact)?[compact]:query.split(/\s+/).filter(Boolean).map(adminToolsSearchText)).map(localSearchTerm);
 return rows.filter(x=>{
  if(f.org&&x.org!==f.org||f.type&&x.type!==f.type)return false;
  if(f.visibility==='public'&&x.approval||f.visibility==='approval'&&!x.approval)return false;
  if(!terms.length)return true;
  const identity=toolInstallationIdentity(x);
  if(skill!==null)return !!skill&&identity?.kind==='skill'&&adminToolsSearchText(identity.name).includes(skill);
  const text=[x.name,x.desc,x.registrantName,x.owner,x.ownerId,x.org,x.type,x.category,x.packageId,identity?.name,...(x.workTags||[])].map(adminToolsSearchText).join('\n');
  return terms.every(matches=>matches(text));
 });
}
function adminToolsFilterForm(rows,filteredCount){
 const draft=adminToolsDraft(),applied=adminToolsFilters();
 const orgs=[...new Set([...rows.map(x=>x.org),applied.org,draft.org].filter(value=>typeof value==='string'&&value))].sort((a,b)=>a.localeCompare(b,'ko'));
 const select=(name,label,choices)=>`<label><span>${label}</span><select name="${name}" aria-label="${label} 필터">${choices.map(([value,text])=>`<option value="${esc(value)}" ${draft[name]===value?'selected':''}>${esc(text)}</option>`).join('')}</select></label>`;
 return `<form id="ws-admin-tools-filter" class="ws-management-filters" aria-label="전체 등록 기능 검색 및 필터"><label class="ws-management-search"><span>검색</span><div class="ws-management-search-field">${icon('search')}<input id="ws-admin-tools-query" name="query" type="search" maxlength="200" placeholder="도구명, 등록자, 설치 이름 검색" aria-label="도구명, 등록자, 설명, 설치 이름 검색" value="${esc(draft.query)}" autocomplete="off"></div></label>${select('org','조직',[['','전체 조직'],...orgs.map(name=>[name,name])])}${select('type','유형',[['','모든 유형'],['Skill','Skill'],['MCP/Tool','MCP/Tool'],['플러그인/하네스','플러그인/하네스']])}${select('visibility','공개 범위',[['','모든 공개 범위'],['public','전체 공개'],['approval','승인 후 조회']])}<div class="ws-management-filter-actions"><button type="submit" class="sq-primary">${icon('search')} 검색</button>${button('admin-tools-reset','초기화','sq-secondary','type="button"')}</div></form><div class="ws-management-filter-summary" role="status" aria-live="polite">${adminToolsFiltersActive()?`전체 ${num(rows.length)}개 중 검색 결과 <strong>${num(filteredCount)}개</strong>`:`등록된 기능 <strong>${num(rows.length)}개</strong>`}</div>`;
}
function rememberAdminToolsDraft(target){
 if(!adminToolsVisible()||!target.closest?.('#ws-admin-tools-filter')||!['query','org','type','visibility'].includes(target.name))return;
 adminToolsDraft()[target.name]=target.value;
}
function applyAdminToolsFilters(form){
 if(!adminToolsVisible())return;
 const values={};for(const key of ['query','org','type','visibility']){const value=form.elements[key]?.value;if(typeof value!=='string')return;values[key]=value;}
 if(!['','Skill','MCP/Tool','플러그인/하네스'].includes(values.type)||!['','public','approval'].includes(values.visibility)||values.org.length>200)return;
 values.query=values.query.trim().slice(0,200);work.toolsFilters=values;work.toolsFilterDraft={...values};work.toolsPage=1;renderWorkspace();
 $('#ws-admin-tools-query')?.focus?.({preventScroll:true});
}
actions['admin-tools-reset']=()=>{
 if(!adminToolsVisible())return;
 work.toolsFilters=null;work.toolsFilterDraft=null;work.toolsPage=1;renderWorkspace();
 $('#ws-admin-tools-query')?.focus?.({preventScroll:true});
};
root.addEventListener('input',event=>rememberAdminToolsDraft(event.target));
function submitAdminToolsFilters(event){if(event.target.id!=='ws-admin-tools-filter')return;event.preventDefault();event.stopImmediatePropagation();applyAdminToolsFilters(event.target);}
function adminToolsPage(rows){
 const pageSize=[10,25,50].includes(work.toolsPageSize)?work.toolsPageSize:10;
 const total=rows.length,pages=Math.max(1,Math.ceil(total/pageSize));
 const page=Math.min(pages,Math.max(1,Number.isSafeInteger(work.toolsPage)?work.toolsPage:1));
 work.toolsPage=page;work.toolsPageSize=pageSize;
 const start=(page-1)*pageSize;
 return {rows:rows.slice(start,start+pageSize),page,pageSize,total,pages,start:total?start+1:0,end:Math.min(start+pageSize,total)};
}
function adminToolsPageSize(){
 return `<label class="ws-management-page-size"><span>표시 개수</span><select id="ws-admin-tools-page-size" aria-label="페이지당 기능 표시 개수">${[10,25,50].map(size=>`<option value="${size}" ${size===work.toolsPageSize?'selected':''}>${size}개씩</option>`).join('')}</select></label>`;
}
function adminToolsPagination(p){
 if(!p.total)return '';
 const numbers=[...new Set([1,p.pages,...Array.from({length:5},(_,i)=>p.page+i-2).filter(n=>n>=1&&n<=p.pages)])].sort((a,b)=>a-b);
 const links=numbers.map((number,index)=>`${index&&number-numbers[index-1]>1?'<span class="ws-page-gap" aria-hidden="true">…</span>':''}${button('admin-tools-page',String(number),'sq-secondary ws-page-number',`data-page="${number}" aria-label="${number}페이지" ${number===p.page?'aria-current="page"':''}`)}`).join('');
 return `<div class="ws-management-pagination"><p role="status" aria-live="polite">${adminToolsFiltersActive()?'검색 결과':'전체'} <strong>${num(p.total)}</strong>개 중 <strong>${num(p.start)}–${num(p.end)}</strong>개 표시</p><nav aria-label="전체 기능 목록 페이지">${button('admin-tools-page',icon('chevron-left')+' 이전','sq-secondary',`data-page="${p.page-1}" aria-label="이전 페이지" ${p.page===1?'disabled':''}`)}${links}${button('admin-tools-page','다음 '+icon('chevron-right'),'sq-secondary',`data-page="${p.page+1}" aria-label="다음 페이지" ${p.page===p.pages?'disabled':''}`)}</nav></div>`;
}
function adminToolsVisible(){return state.route==='admin'&&work.tab==='tools'&&server.user.role==='admin';}
actions['admin-tools-page']=b=>{
 if(!adminToolsVisible())return;
 const page=Number(b.dataset.page),current=adminToolsPage(adminToolMatches(managementItems().filter(x=>!x.deleted)));
 if(!Number.isSafeInteger(page)||page<1||page>current.pages||page===current.page)return;
 work.toolsPage=page;renderWorkspace();
 const heading=$('#ws-admin-tools-heading');heading?.focus?.({preventScroll:true});heading?.scrollIntoView?.({block:'start',behavior:'auto'});
};
function changeAdminToolsPageSize(value){
 if(!adminToolsVisible())return;
 const size=Number(value);if(![10,25,50].includes(size))return;
 work.toolsPageSize=size;work.toolsPage=1;renderWorkspace();
 $('#ws-admin-tools-page-size')?.nextElementSibling?.focus?.({preventScroll:true});
}
root.addEventListener('change',event=>{if(event.target.id==='ws-admin-tools-page-size')changeAdminToolsPageSize(event.target.value);else rememberAdminToolsDraft(event.target);});
async function loadDeletionJobs(){work.deletionJobs=(await requestAPI('/api/deletions')).jobs;}
function deletionJobsPanel(){
 const jobs=(work.deletionJobs||[]).filter(j=>j.kind==='idea'||!items.some(x=>x.id===j.entityId&&x.purgePending));
 return jobs.length?`<div class="ws-panel-head"><div><h2>마무리가 필요한 삭제</h2><p>파일이나 데이터 정리를 완료하지 못한 항목입니다. 다시 시도하면 남은 부분부터 처리합니다.</p></div></div><div class="ws-list">${jobs.map(j=>`<div class="ws-row"><span class="ws-avatar">${icon('refresh-cw')}</span><div class="ws-row-main"><strong>${j.kind==='idea'?'기능 요청':'등록 기능'} #${j.entityId}</strong><p>${dated(j.created)} · 삭제 처리 중</p></div>${button('retry-deletion','삭제 다시 시도','sq-secondary ws-danger',`data-job="${esc(j.id)}"`)}</div>`).join('')}</div>`:'';
}
actions['reload-management']=()=>{work.loadFailed=false;renderWorkspace();};
function renderWorkspace(){
 const query=$('#ws-admin-tools-query');
 const queryFocus=adminToolsVisible()&&query?.matches?.(':focus')?{start:query.selectionStart,end:query.selectionEnd,direction:query.selectionDirection}:null;
 closePicker();
 if(state.route==='immersion-room'){renderImmersionRoom();return;}
 if(state.route==='ideas'){renderIdeas();return;}
 if(state.route==='ax'){renderAxWorkspace();return;}
 const isAdmin=state.route==='admin';work.scope=isAdmin?'all':'mine';
 if(server.cardsOnly){
  workspace.innerHTML=work.loadFailed?button('reload-management','관리 목록 다시 불러오기'):'<p role="status">등록 정보와 버전 이력을 불러오는 중입니다.</p>';
  if(!work.loadingCatalog&&!work.loadFailed){
   work.loadingCatalog=true;
   refresh().catch(error=>{
    if(['admin','manage'].includes(state.route)){work.loadFailed=true;renderWorkspace();showError(error);}
   }).finally(()=>{work.loadingCatalog=false;});
  }
  return;
 }
 work.loadFailed=false;
 const tabs=isAdmin?[['tools','전체 기능'],['trash','휴지통'],['requests','권한 관리'],['taxonomy','조직·업무'],['admins','관리자 설정'],['storage','저장 공간'],['activity','사용 이력'],['room-admin','몰입룸 신청']]:[['tools','내 등록 기능'],['contributions','내 기여도'],['trash','휴지통'],['requests','권한 관리'],['feedback','피드백']];
 if(!tabs.some(t=>t[0]===work.tab))work.tab='tools';
 const list=managementItems();const pending=requests.filter(r=>r.status==='대기'&&(isAdmin||r.ownerId===server.user.id)).length;
 let html=`<div class="ws-summary${isAdmin?' ws-admin-summary':''}"><div><span>공유한 기능</span><strong>${list.filter(x=>!x.deleted).length}<small>개</small></strong></div><div><span>승인 대기</span><strong>${pending}<small>건</small></strong></div><div><span>새로운 피드백</span><strong>${list.reduce((n,x)=>n+x.comments.filter(c=>c.status==='접수').length,0)}<small>건</small></strong></div>${isAdmin?'':`<div class="ws-summary-action">${button('register',icon('plus')+' 기능 등록','sq-primary')}</div>`}</div><div class="ws-surface${isAdmin?' ws-admin-surface':''}"><div class="sq-tabs ws-tabs">${tabs.map(([id,label])=>button('workspace-tab',label,'',`data-tab="${id}" aria-pressed="${work.tab===id}"`)).join('')}</div>`;
 if(work.tab==='tools'||work.tab==='trash'){
  const trash=work.tab==='trash',rows=list.filter(x=>!!x.deleted===trash);
  const filteredRows=isAdmin&&!trash?adminToolMatches(rows):rows;
  const page=isAdmin&&!trash?adminToolsPage(filteredRows):null,visibleRows=page?page.rows:rows;
  html+=`<div class="ws-panel-head"><div><h2 ${page?'id="ws-admin-tools-heading" tabindex="-1"':''}>${trash?'휴지통':isAdmin?'전체 등록 기능':'내가 공유한 기능'}</h2><p>${trash?'복원하면 다시 사용할 수 있습니다. 영구 삭제하면 파일과 관련 기록은 제거되지만, 그동안의 기여도는 유지됩니다.':'등록 정보와 배포 버전, 조회 권한을 관리하세요.'}</p></div>${page?adminToolsPageSize():trash?badge(rows.length+'개'):''}</div>${page?adminToolsFilterForm(rows,filteredRows.length):''}<div class="ws-list" ${page?'id="ws-admin-tool-list"':''}>${visibleRows.map(x=>`<article class="ws-row"><span class="sq-tool-icon" data-type="${esc(x.type)}">${icon(trash?'trash-2':x.icon)}</span><div class="ws-row-main"><strong>${esc(x.name)}</strong><p>${esc(x.org)} · ${esc(x.type)} · v${x.active}${isAdmin?' · '+esc(x.owner):''}</p>${x.purgePending?'<p class="ws-message">영구 삭제 처리 중입니다. 완료되지 않았다면 다시 시도해 주세요.</p>':''}</div>${badge(x.purgePending?'삭제 처리 중':trash?'휴지통':x.approval?'승인 후 조회':'전체 공개')}<div class="sq-row-actions">${trash?`${x.purgePending?'':button('restore-tool','복원','sq-link',`data-id="${x.id}"`)}${isAdmin?button('purge-tool',x.purgePending?'삭제 다시 시도':'영구 삭제','sq-secondary ws-danger',`data-id="${x.id}"`):''}`:`${button('edit-tool','수정','sq-link',`data-id="${x.id}"`)}${button('manage-versions','버전','sq-link',`data-id="${x.id}"`)}${button('grant-users','권한','sq-link',`data-id="${x.id}"`)}${isAdmin?recommendationAdminControl(x):''}${button('delete-tool',icon('trash-2'),'sq-icon ws-danger',`data-id="${x.id}" aria-label="${esc(x.name)} 삭제"`)}`}</div></article>`).join('')||blank(trash?'trash-2':page&&adminToolsFiltersActive()?'search':'package-open',trash?'휴지통이 비어 있습니다.':page&&adminToolsFiltersActive()?'조건에 맞는 기능이 없습니다.':'아직 등록한 기능이 없습니다.',trash?'휴지통으로 이동한 기능을 여기서 복원하거나 정리할 수 있습니다.':page&&adminToolsFiltersActive()?'검색어를 줄이거나 필터를 바꿔보세요. 초기화를 누르면 전체 목록으로 돌아갑니다.':'잘 만든 도구를 동료들과 공유해 보세요.')}</div>`;
  if(page)html+=adminToolsPagination(page);
 }

 if(work.tab==='trash'&&isAdmin)html+=deletionJobsPanel();
 if(work.tab==='requests'){
  const all=requests.filter(r=>isAdmin||r.ownerId===server.user.id);const filtered=all.filter(r=>work.requestFilter==='대기'?r.status==='대기':work.requestFilter==='승인됨'?r.granted:!r.granted&&r.status!=='대기');
  html+=`<div class="ws-panel-head"><div><h2>조회 권한 관리</h2><p>신청을 처리하거나, 기능별로 여러 사람·부서에 권한을 부여하세요.</p></div><div class="ws-grant-panel-tools">${button('grant-tools',icon('users')+' 기능별 권한 설정','sq-secondary')}</div></div><div class="ws-grant-filterbar"><div class="ws-segment">${['대기','승인됨','처리 이력'].map(s=>button('access-filter',s,'',`data-filter="${s}" aria-pressed="${s===work.requestFilter}"`)).join('')}</div></div><div class="ws-list">${filtered.map(r=>`<article class="ws-row"><span class="ws-avatar">${esc(r.who.slice(0,1))}</span><div class="ws-row-main"><strong>${esc(r.who)} <small>${esc(r.user)}</small></strong><p>${esc(r.name)} · ${esc(r.source)}</p><p class="ws-message">${esc(r.reason||'직접 권한을 부여한 사용자입니다.')}</p>${r.decision?`<p>${esc(r.decision)}</p>`:''}</div>${badge(r.granted?'승인됨':r.status==='승인'?'권한 회수':r.status)}<div class="sq-row-actions">${r.status==='대기'?button('access-decision','승인','sq-primary',`data-request="${r.id}" data-status="승인"`)+button('access-decision','반려','sq-secondary',`data-request="${r.id}" data-status="반려"`):r.granted?button('access-decision','권한 회수','sq-secondary',`data-request="${r.id}" data-status="회수"`):''}${button('access-history','이력','sq-link',`data-request="${r.id}"`)}</div></article>`).join('')||blank('shield-check','처리할 항목이 없습니다.','권한 신청과 승인 결과가 여기에 표시됩니다.')}</div>`;
 }
 if(work.tab==='feedback'){const feedback=list.flatMap(x=>x.comments.map(c=>({...c,toolName:x.name}))).sort((a,b)=>b.created-a.created);html+=`<div class="ws-panel-head"><div><h2>동료들의 피드백</h2><p>의견을 확인하고 답변과 처리 상태를 남겨주세요.</p></div></div>${feedback.map(c=>`<button class="ws-row ws-click" data-action="feedback-open" data-id="${c.tool}"><span class="ws-avatar">${icon('message-square')}</span><span class="ws-row-main"><strong>${esc(c.toolName)}</strong><span>${esc(c.author)} · ${esc(c.text)}</span></span>${badge(c.status)}${icon('chevron-right')}</button>`).join('')||blank('messages-square','아직 피드백이 없습니다.','사용자가 남긴 의견을 이곳에서 확인할 수 있습니다.')}`;}
 if(work.tab==='taxonomy')html+=taxonomyPanel();
 if(work.tab==='admins')html+=`<div class="ws-panel-head"><div><h2>함께 운영하는 관리자</h2><p>기본 관리자는 설정 파일에서, 추가 관리자는 이 화면에서 관리합니다.</p></div>${server.user.baseAdmin?button('add-admin',icon('user-plus')+' 관리자 추가','sq-primary'):''}</div>${(work.admins||[]).map(a=>`<div class="ws-row"><span class="ws-avatar">${esc(a.name.slice(0,1))}</span><div class="ws-row-main"><strong>${esc(a.name)}</strong><p>${esc(a.id)}</p></div>${badge(a.base?'기본 관리자':'추가 관리자')}${!a.base&&server.user.baseAdmin?button('remove-admin','해제','sq-secondary',`data-user="${esc(a.id)}"`):''}</div>`).join('')||blank('users','관리자 목록을 불러오는 중입니다.','잠시만 기다려 주세요.')}`;
 if(work.tab==='storage')html+=storageCapacityPanel();
 if(work.tab==='activity')html+=activityPanel();
 if(work.tab==='room-admin'&&isAdmin)html+=adminRoomPanel();
 if(work.tab==='contributions'&&!isAdmin)html+=contributionPanel();
 workspace.innerHTML=html+'</div>';mountIcons();enhanceSelects();
 if(queryFocus&&adminToolsVisible()){
  const input=$('#ws-admin-tools-query');input?.focus?.({preventScroll:true});
  if(Number.isInteger(queryFocus.start)&&Number.isInteger(queryFocus.end))input?.setSelectionRange?.(queryFocus.start,queryFocus.end,queryFocus.direction);
 }
 if(work.tab==='contributions'&&!isAdmin)ensureContributions();
 if(work.tab==='room-admin'&&isAdmin)ensureAdminRoom();
}
function taxonomyPanel(){return `<div class="ws-panel-head"><div><h2>조직과 업무 분류</h2><p>검색과 등록 화면의 분류를 관리합니다. 사용 중인 분류는 다른 항목으로 이관한 뒤 삭제할 수 있습니다.</p></div>${button('taxonomy-mappings',icon('arrow-right-left')+' 조직 매핑 관리','sq-secondary','type="button"')}</div><div class="ws-taxonomy">${[['organization','조직',organizations],['category','업무',server.categories||[]]].map(([kind,label,rows])=>`<section><div class="ws-panel-head"><h3>${label}</h3>${button('taxonomy-edit',icon('plus')+' 추가','sq-link',`data-kind="${kind}"`)}</div>${rows.map(x=>`<div class="ws-row"><span class="ws-order">${x.order}</span><div class="ws-row-main"><strong>${esc(x.name)}</strong><p>${x.deletionPending?'삭제 처리 중':x.enabled?'선택 가능':'사용 중지 / 기존 기록 유지'}</p></div><div class="ws-taxonomy-actions">${button('taxonomy-edit',icon('pencil'),'sq-icon',`data-kind="${kind}" data-id="${esc(x.id)}" aria-label="${esc(x.name)} 수정" ${x.deletionPending?'disabled':''}`)}${button('taxonomy-delete',icon(x.deletionPending?'refresh-cw':'trash-2')+(x.deletionPending?' 마무리':' 삭제'),'sq-secondary ws-danger',`data-kind="${kind}" data-id="${esc(x.id)}" aria-label="${esc(x.name)} 삭제"`)}</div></div>`).join('')}</section>`).join('')}</div>`;}

function toolSubscriptionLabel(enabled){return icon(enabled?'bell-ring':'bell')+(enabled?'업데이트 알림 켜짐':'업데이트 알림 받기');}
function syncToolSubscription(){
 if(!activeDetailView||!$('#sq-dialog')?.open||runtime.detailId!==activeDetailView)return;
 const x=getItem(activeDetailView),b=$('.sq-detail-top [data-action="subscribe"]');
 if(!x||!b||x.id!==Number(b.dataset.id)||b.dataset.user!==String(server.user.id))return;
 const summary=$('.sq-detail-id p');
 if(summary)summary.textContent=`다운로드 ${num(x.downloads)} · 좋아요 ${num(x.likes+(state.liked.has(x.id)?1:0))}`;
 if(runtime.subscriptionWrites?.has(x.id))return;
 const enabled=x.subscribed===true;
 if(b.getAttribute('aria-pressed')===String(enabled))return;
 b.setAttribute('aria-pressed',String(enabled));b.innerHTML=toolSubscriptionLabel(enabled);mountIcons();
}
async function toggleToolSubscription(b){
 const x=getItem(b.dataset.id),pending=runtime.subscriptionWrites||(runtime.subscriptionWrites=new Set());
 const user=server.user.id;
 if(!x||pending.has(x.id)||b.dataset.user!=null&&b.dataset.user!==String(user))return;
 // Send exactly what was offered on screen even if a download or another tab
 // changed the server state between rendering the button and the click.
 const enabled=b.getAttribute?.('aria-pressed')!=='true';
 pending.add(x.id);b.disabled=true;
 try{
  const response=await requestAPI(`/api/tools/${x.id}/subscription`,'PUT',{enabled});
  if(response.ok!==true)throw Error('알림 설정을 확인하지 못했습니다. 다시 시도해 주세요.');
  if(server.user.id!==user)return;
  const current=getItem(x.id);if(current)current.subscribed=enabled;
  runtime.subscriptionRevision=(runtime.subscriptionRevision||0)+1;
  await afterWorkspaceSave(()=>refresh());
 }finally{
  pending.delete(x.id);b.disabled=false;
  if(user===server.user.id)syncToolSubscription();
 }
}
function renderDetailViews(x){
 const summary=$('.sq-detail-id p');if(!summary)return;
 let counter=$('.sq-detail-view-count');
 if(!Number.isFinite(x.views)||x.views<0){counter?.remove();return;}
 if(!counter){counter=document.createElement('small');counter.className='sq-detail-view-count';summary.after(counter);}
 counter.textContent=`조회 ${Math.floor(x.views).toLocaleString('ko-KR')}회`;counter.title='같은 사용자의 30분 이내 반복 열람은 한 번으로 집계합니다.';
}
function recordDetailView(x){
 // Reading details, refreshing metadata and changing detail tabs never count as new views.
 // This write is best effort and must not delay or reopen the user's detail dialog.
 void requestAPI(`/api/tools/${x.id}/view`,'POST',{}, {timeoutMs:4000,redirectOnAuth:false}).then(result=>{
  if(!Number.isFinite(result.views)||result.views<0)return;
  const current=getItem(x.id);if(current)current.views=result.views;
  if(activeDetailView===x.id&&$('#sq-dialog').open&&runtime.detailId===x.id)renderDetailViews(current||x);
 }).catch(()=>{});
}
detail=async function(id,tab='intro'){
 const subscriptionRevision=runtime.subscriptionRevision;
 const openingView=activeDetailView!==Number(id)||!$('#sq-dialog').open;
 const requested=getItem(id);
 if(!requested)throw Error('이 기능은 삭제되었거나 더 이상 사용할 수 없습니다.');
 runtime.detailId=requested.id;
 const token=invalidateDetailLoad(),user=server.user.id;
 const currentLoad=()=>token===runtime.detailLoadToken&&user===server.user.id;
 if(requested.deleted){openModal('휴지통에 있는 기능입니다.',requested.name,`<p class="sq-note">복원한 후 기능 상세를 열 수 있습니다.</p>${button('restore-tool','복원','sq-primary',`data-id="${requested.id}"`)}`);return false;}
 // Revalidate on every open; no stale dialog bypass after access revocation.
 let fresh;
 try{fresh=await requestAPI(`/api/tools/${requested.id}`);}
 catch(error){
  if(!currentLoad())return false;
  if(error.status!==403)throw error;
  try{await refresh();}catch(refreshError){if(!currentLoad())return false;throw refreshError;}
  if(!currentLoad())return false;
  const current=getItem(id);if(current)lockedDetail(current);return false;
 }
 if(!currentLoad())return false;
 // Bootstrap replaces item objects while the detail request can still be running.
 const x=getItem(requested.id);
 if(!x||x.deleted)return false;
 if(x!==requested&&x.approval&&x.access!=='approved'){lockedDetail(x);return false;}
 if(x.revision>fresh.revision)throw Error('도구 정보가 변경되었습니다. 상세를 다시 열어 주세요.');
 if(subscriptionRevision!==runtime.subscriptionRevision)fresh.subscribed=x.subscribed;
 Object.assign(x,fresh,{usageExample:fresh.usageExample||'',likes:fresh.likes-(fresh.liked?1:0)});
 originalDetail(id,tab);
 activeDetailView=x.id;renderDetailViews(x);
 if(openingView&&server.dataMode!=='dummy')recordDetailView(x);
 deploymentLinks(x,tab);
 $('.sq-detail-top .sq-row-actions')?.insertAdjacentHTML('afterbegin',button('subscribe',toolSubscriptionLabel(x.subscribed),'sq-secondary',`data-id="${x.id}" data-user="${esc(server.user.id)}" aria-pressed="${x.subscribed===true}"`));
 if(tab==='comments'){
  const tabs=$('#sq-dialog-body .sq-tabs');while(tabs.nextElementSibling)tabs.nextElementSibling.remove();
  tabs.insertAdjacentHTML('afterend',`<div class="ws-feedback-list">${x.comments.map(c=>`<article class="ws-feedback"><div class="ws-feedback-head"><div><strong>${esc(c.author)}</strong><small>${dated(c.created)} · ${esc(c.kind)}</small></div>${badge(c.status)}</div><p>${esc(c.text)}</p>${c.replies.map(r=>`<div class="ws-reply"><strong>${esc(r.author)}</strong><small>${dated(r.created)} · ${esc(r.status||'답변')}</small><p>${esc(r.text||'처리 상태를 변경했습니다.')}</p></div>`).join('')}${x.canManage||c.user===server.user.id?button('feedback-reply','답변·상태 변경','sq-link',`data-id="${c.id}"`):''}</article>`).join('')||blank('message-circle','첫 번째 의견을 남겨주세요.','사용 경험이나 개선할 점을 나눠주세요.')}</div><form id="sq-comment-form" class="ws-compose"><label class="sq-field"><span>피드백 종류</span><select name="kind">${options(['개선 의견','사용 후기','오류 제보','아이디어 제안'],'개선 의견')}</select></label><label class="sq-field"><span>의견</span><textarea name="comment" required maxlength="4000" placeholder="사용해 보니 어떤 점이 좋았나요? 개선이 필요한 부분도 알려주세요."></textarea></label><div class="sq-actions"><button class="sq-primary">피드백 등록</button></div></form>`);
 }mountIcons();enhanceSelects();return true;
};
// Mutations belong to one account/tool, independently of which dialog is open.
// A failed write is reconciled read-only before offering another request.
const accessRequestOperations=new Map(),accessRequestDrafts=new Map();
let accessRequestView=null;
const accessRequestKey=id=>`${server.user.id||''}:${id}`;
const accessBusy=operation=>['sending','cancelling','checking'].includes(operation?.phase);
function accessRequestLive(operation){return server.user.id===operation.user&&$('#sq-dialog').open&&accessRequestView?.id===operation.id&&accessRequestView.user===operation.user&&accessRequestView.token===runtime.detailLoadToken;}
function accessRequestControls(x){
 const operation=accessRequestOperations.get(accessRequestKey(x.id)),attrs=`data-id="${x.id}"`;
 if(accessBusy(operation))return `<button class="sq-secondary" disabled aria-busy="true">${({sending:'신청 중…',cancelling:'취소 중…',checking:'상태 확인 중…'})[operation.phase]}</button>`;
 if(operation?.phase==='uncertain')return button('access-status-check','신청 상태 확인','sq-secondary',attrs);
 if(x.access==='pending')return `${badge('승인 대기')} ${x.canCancel&&x.requestRevision?button('cancel-access-request','신청 취소','sq-secondary',attrs):''} ${button('access-status-check','상태 새로고침','sq-link',attrs)}`;
 return button('request-access','권한 신청하기','sq-primary',attrs);
}
function lockedDetail(x){
 runtime.detailId=x.id;
 const operation=accessRequestOperations.get(accessRequestKey(x.id));
 const title=operation?.phase==='sending'?'신청을 보내고 있어요.':operation?.phase==='cancelling'?'신청을 취소하고 있어요.':x.access==='pending'?'신청을 검토하고 있습니다.':x.requestStatus==='cancelled'?'신청을 취소했어요.':'승인 후 상세 내용을 볼 수 있어요.';
 openModal('조회 권한이 필요합니다.',x.name,`<div class="ws-lock"><span class="ws-lock-icon">${icon('lock-keyhole')}</span><h3>${title}</h3><p>상세 내용과 배포 파일은 담당자 승인 후 이용할 수 있어요.<br>승인 대기 중인 신청은 직접 취소할 수 있어요.</p>${operation?.notice?`<div class="sq-callout" role="status">${esc(operation.notice)}</div>`:''}${x.accessDecision&&x.access!=='pending'?`<div class="sq-callout">${esc(x.accessDecision)}</div>`:''}<div class="sq-actions">${accessRequestControls(x)}</div><small>처리 결과는 내 알림에서 알려드릴게요.</small></div>`);
 accessRequestView={id:x.id,user:server.user.id,token:runtime.detailLoadToken};
}
requestAccess=function(){
 const x=getItem(runtime.detailId);if(!x)return;
 const key=accessRequestKey(x.id),operation=accessRequestOperations.get(key);
 if(x.access==='approved')return detail(x.id,'connect');
 if(x.access==='pending'||operation){lockedDetail(x);return;}
 openModal('사용 권한 신청',x.name,`<div class="sq-callout">신청 도구: <strong>${esc(x.name)}</strong><br>승인 담당: ${esc(x.org)} / ${esc(x.owner)}</div><form id="sq-access-form" data-tool-id="${x.id}"><label class="sq-field"><span>사용 목적</span><textarea name="reason" required maxlength="2000" placeholder="어떤 업무에 활용할지 간단히 적어 주세요.">${esc(accessRequestDrafts.get(key)||'')}</textarea></label><p class="sq-note">담당자 승인 후 사용할 수 있어요. 승인 대기 중에는 신청을 취소할 수 있어요.</p><div class="sq-actions">${button('detail','돌아가기','sq-secondary',`data-id="${x.id}"`)}<button type="submit" class="sq-primary cursor-interaction">신청하기</button></div></form>`);
 accessRequestView={id:x.id,user:server.user.id,token:runtime.detailLoadToken};
};
actions['request-access']=requestAccess;
function applyAccessRequestState(id,response){
 if(!response||response.toolId!==id||!['pending','approved','none'].includes(response.access))throw Error('권한 처리 결과를 확인하지 못했어요.');
 const x=getItem(id);if(!x)return null;
 for(const name of ['access','accessDecision','requestRevision','requestStatus','canCancel'])x[name]=response[name]??(name==='canCancel'?false:null);
 return x;
}
async function runAccessRequest(id,kind,{reason,expectedRevision,form}={}){
 const key=accessRequestKey(id),previous=accessRequestOperations.get(key);
 if(accessBusy(previous))return;
 const operation={id,user:server.user.id,phase:kind==='request'?'sending':kind==='cancel'?'cancelling':'checking'};
 accessRequestOperations.set(key,operation);
 if(form){form.dataset.busy='true';const submit=form.querySelector('[type=submit]');if(submit){submit.disabled=true;submit.textContent='신청 중…';submit.setAttribute('aria-busy','true');}form.elements.reason.disabled=true;}
 else if(accessRequestLive(operation))lockedDetail(getItem(id));
 let current;
 try{
  const path=`/api/tools/${id}/${kind==='check'?'access-status':kind==='cancel'?'requests/cancel':'requests'}`;
  const response=await requestAPI(path,kind==='check'?'GET':'POST',kind==='check'?undefined:kind==='cancel'?{expectedRevision}:{reason},{timeoutMs:15000,redirectOnAuth:false});
  if(server.user.id!==operation.user)return;
  if(kind!=='check'&&response?.ok!==true)throw Error('권한 처리 결과를 확인하지 못했어요.');
  current=applyAccessRequestState(id,response);accessRequestOperations.delete(key);
  if(kind!=='check'||response.access!=='none')accessRequestDrafts.delete(key);
 }catch(error){
  if(server.user.id!==operation.user)return;
  operation.phase='uncertain';operation.notice=kind==='check'?'신청 상태를 확인하지 못했어요. 연결을 확인한 뒤 다시 확인해 주세요.':kind==='cancel'?'취소 결과를 확인하지 못했어요. 신청 상태를 확인한 뒤 다시 진행해 주세요.':'신청 결과를 확인하지 못했어요. 다시 신청하기 전에 신청 상태를 확인해 주세요.';
  accessRequestOperations.set(key,operation);
  if(accessRequestLive(operation))lockedDetail(getItem(id));
  return;
 }finally{if(form){delete form.dataset.busy;}}
 if(current&&accessRequestLive(operation)){
  if(current.access==='approved'){
   // The state is confirmed. A failed detail read must not imply a failed write.
   const reading=detail(id,'connect'),token=runtime.detailLoadToken;
   try{await reading;}catch(error){if(server.user.id===operation.user&&token===runtime.detailLoadToken&&$('#sq-dialog').open)openModal('사용 권한을 확인했어요.',current.name,`<div class="sq-callout" role="status">상세 내용을 불러오지 못했어요. 연결을 확인한 뒤 다시 열어 주세요.</div><div class="sq-actions">${button('detail','상세 다시 열기','sq-primary',`data-id="${id}"`)}</div>`);}
  }else lockedDetail(current);
 }
}
async function submitAccessRequest(form,reason){
 const id=Number(form.dataset.toolId),x=getItem(id);
 if(!x||form.dataset.busy||accessBusy(accessRequestOperations.get(accessRequestKey(id))))return;
 reason=String(reason||'').trim();if(!reason||reason.length>2000){showError(Error('사용 목적을 2,000자 이내로 적어 주세요.'));return;}
 accessRequestDrafts.set(accessRequestKey(id),reason);
 return runAccessRequest(id,'request',{reason,form});
}
actions['access-status-check']=b=>runAccessRequest(Number(b.dataset.id),'check');
actions['cancel-access-request']=b=>{
 const id=Number(b.dataset.id),x=getItem(id),user=server.user.id;
 if(!x||x.access!=='pending'||!x.canCancel||!x.requestRevision||accessBusy(accessRequestOperations.get(accessRequestKey(id))))return;
 const expectedRevision=x.requestRevision,viewToken=runtime.detailLoadToken;
 ask('사용 권한 신청을 취소할까요?','대기 중인 신청만 취소합니다. 필요하면 다시 신청할 수 있어요.',()=>{
  if(server.user.id!==user||viewToken!==runtime.detailLoadToken)return;
  return runAccessRequest(id,'cancel',{expectedRevision});
 },'신청 취소');
};
function renderIdeas(){
 const rows=(work.ideas||[]).filter(i=>work.ideaFilter==='전체'||i.status===work.ideaFilter);
 workspace.innerHTML=`<div class="ws-board-head"><div class="ws-segment">${['전체','접수 대기','개발 중','구현 완료'].map(s=>button('idea-filter',s,'',`data-filter="${s}" aria-pressed="${s===work.ideaFilter}"`)).join('')}</div>${button('idea',icon('plus')+' 새 기능 요청','sq-primary')}</div><div class="ws-idea-grid">${rows.map(i=>`<button class="ws-idea-card" data-action="idea-open" data-id="${i.id}"><div class="ws-idea-top">${badge(i.status)}<span>${esc(i.category)}</span></div><h2>${esc(i.name)}</h2><p>${esc(i.body)}</p><div class="ws-idea-foot"><span>${i.assigneeName?'담당 '+esc(i.assigneeName):'함께 만들 동료를 기다려요'}</span>${icon('app-window')}</div></button>`).join('')||blank('lightbulb','작은 불편함에서 좋은 도구가 시작됩니다.','필요한 기능을 요청하고 동료들과 함께 만들어 보세요.')}</div>`;mountIcons();
}
async function loadIdeas(){work.ideas=(await requestAPI('/api/ideas')).ideas;}
async function ideaDetail(id){
 const token=invalidateDetailLoad();
 try{await loadIdeas();}catch(error){if(token!==runtime.detailLoadToken)return false;throw error;}
 if(token!==runtime.detailLoadToken)return false;
 const i=work.ideas.find(x=>x.id===+id);if(!i)throw Error('요청을 찾을 수 없습니다.');work.idea=i;
 if(i.deletionPending){openModal(i.name,'기능 요청 · 삭제 처리 중',`<div class="sq-callout"><strong>삭제 작업을 마무리하고 있습니다.</strong><p>이 요청은 수정할 수 없습니다. 삭제를 다시 시도하면 남은 파일과 데이터 정리를 이어갑니다.</p></div><div class="sq-actions">${server.user.role==='admin'?button('idea-delete','삭제 다시 시도','sq-secondary ws-danger',`data-id="${i.id}"`):''}</div>`);return;}
 const owner=server.user.role==='admin'||i.assignee===server.user.id;
 openModal(i.name,'기능 요청',`<div class="ws-idea-top">${badge(i.deletionPending?'삭제 처리 중':i.status)}<span>${esc(i.category)} · ${esc(i.author)} · ${dated(i.created)}</span></div><p class="ws-request-body">${esc(i.body)}</p>${attachmentLinks(i.attachments||[])}<div class="ws-assignee">${icon('user-round')}<span>${i.assigneeName?'개발 담당 · '+esc(i.assigneeName):'아직 담당자가 없습니다.'}</span>${!i.assignee&&i.status==='접수 대기'?button('idea-claim','제가 구현할게요','sq-primary',`data-id="${i.id}"`):''}</div>${i.toolName?`<button class="ws-linked-tool" data-action="detail" data-id="${i.tool}">${icon('package')}<span>연결된 기능<strong>${esc(i.toolName)}</strong></span>${icon('app-window')}</button>`:''}<div class="ws-feedback-list">${(i.replies||[]).map(r=>`<div class="ws-reply"><strong>${esc(r.author)}</strong><small>${dated(r.created)}</small><p>${esc(r.text)}</p></div>`).join('')}</div>${server.user.role==='admin'?`<div class="ws-idea-admin">${button('idea-delete',icon('trash-2')+(i.deletionPending?'삭제 다시 시도':'요청 삭제'),'sq-link ws-danger',`data-id="${i.id}"`)}<span>요청 내용·답변·첨부파일을 삭제합니다.</span></div>`:''}<form data-work-form="idea-reply"><label class="sq-field"><span>답변</span><textarea name="text" maxlength="4000" placeholder="진행 상황이나 추가 의견을 남겨주세요."></textarea></label>${owner?`<div class="sq-form-grid"><label class="sq-field"><span>진행 상태</span><select name="status">${options(server.user.role==='admin'?['접수 대기','담당자 지정','개발 중','구현 완료','보류']:[i.status,...({'접수 대기':['보류'],'담당자 지정':['개발 중','보류','접수 대기'],'개발 중':['구현 완료','보류','접수 대기'],'보류':['접수 대기','개발 중'],'구현 완료':['개발 중']}[i.status]||[])],i.status)}</select></label><label class="sq-field"><span>구현 완료 시 연결할 기능</span><select name="tool"><option value="">기능 선택</option>${items.filter(x=>!x.deleted&&x.access==='approved').map(x=>`<option value="${x.id}" ${i.tool===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label></div>`:''}<div class="sq-actions"><button class="sq-primary">${owner?'답변·상태 저장':'답변 등록'}</button></div></form>`);
}

function renderUnreadCount(){
 const unread=server.unread||0;$('#ws-unread').hidden=!unread;$('#ws-unread').textContent=unread>99?'99+':unread;
 $('.ws-bell').setAttribute('aria-label',`내 알림, 읽지 않은 알림 ${unread}개`);
}
let notificationCheck=null,notificationCheckedAt=0,inboxGeneration=0;
function nextNotificationRead(){return runtime.notificationGeneration=(runtime.notificationGeneration||0)+1;}
async function checkNotifications(){
 if(document.hidden||runtime.requestBusy||!server.authMode)return;
 if(notificationCheck)return notificationCheck;
 if(Date.now()-notificationCheckedAt<5000)return;
 const generation=nextNotificationRead();
 notificationCheck=(async()=>{
  const r=await requestAPI('/api/notifications?unread=true');
  if(generation!==runtime.notificationGeneration)return;
  server.unread=r.unread;renderUnreadCount();notificationCheckedAt=Date.now();
 })();
 try{await notificationCheck;}finally{notificationCheck=null;}
}
async function inbox(loadMore=false){
 if(!loadMore)openModal('내 알림','나에게 필요한 소식',blank('bell','알림을 확인하고 있어요.','잠시만 기다려주세요.'));
 const token=runtime.detailLoadToken,generation=nextNotificationRead(),inboxRequest=++inboxGeneration;
 const url='/api/notifications?unread='+work.unreadOnly+(loadMore&&work.notificationCursor?'&before='+encodeURIComponent(work.notificationCursor):'');let r;
 try{r=await requestAPI(url);}catch(error){if(token!==runtime.detailLoadToken||inboxRequest!==inboxGeneration)return;throw error;}
 if(token!==runtime.detailLoadToken||inboxRequest!==inboxGeneration)return;
 work.notifications=loadMore?[...work.notifications,...r.notifications]:r.notifications;work.notificationCursor=r.nextCursor;
 if(generation===runtime.notificationGeneration){server.unread=r.unread;notificationCheckedAt=Date.now();}
 renderUnreadCount();
 openModal('내 알림','나에게 필요한 소식',`<div class="ws-inbox-head"><div class="ws-segment">${button('inbox-filter','전체','','data-unread="false" aria-pressed="'+!work.unreadOnly+'"')}${button('inbox-filter','안읽음','','data-unread="true" aria-pressed="'+work.unreadOnly+'"')}</div>${button('read-all','모두 읽음','sq-link')}</div><div class="ws-inbox">${work.notifications.map(n=>`<button class="ws-notification ${n.read?'':'is-unread'}" data-action="notification-open" data-id="${esc(n.id)}"><span class="ws-notice-icon">${icon(({approval:'shield-check',feedback:'message-square',release:'package-check',idea:'lightbulb',admin:'settings'})[n.kind]||'bell')}</span><span><strong>${esc(n.title)}</strong><small>${dated(n.created)}</small></span><span class="ws-unread-dot" ${n.read?'hidden':''}></span></button>`).join('')||blank('bell','모두 확인했습니다.','답변, 권한 처리 결과, 새 버전 소식이 여기에 도착합니다.')}</div>${r.nextCursor?button('inbox-more','이전 알림 더 보기','sq-secondary'):''}`);
}

Object.assign(actions,{
 'manage':()=>manage(),
 'admin-home':async()=>{work.tab='tools';closeModal();navigate('admin');},
 'workspace-tab':async b=>{work.tab=b.dataset.tab;if(work.tab==='contributions')return openContributions();if(work.tab==='room-admin')return openAdminRoom();if(work.tab==='activity')return openActivityHistory();if(work.tab==='storage')await fetchStorageCapacity();if(work.tab==='trash'&&server.user.role==='admin')await loadDeletionJobs();if(work.tab==='admins')work.admins=(await requestAPI('/api/admins')).admins;renderWorkspace();},
 'admin-tab':b=>{work.tab=b.dataset.tab==='orgs'?'taxonomy':b.dataset.tab;closeModal();navigate(work.scope==='all'?'admin':'manage');if(work.tab==='activity')return openActivityHistory();},
 'storage-dialog':()=>originalManage('storage'),
 'access-filter':b=>{work.requestFilter=b.dataset.filter;renderWorkspace();},
 'requests-board':async()=>{await loadIdeas();closeModal();navigate('ideas');},
 'idea-filter':b=>{work.ideaFilter=b.dataset.filter;renderIdeas();},
 'idea-open':b=>ideaDetail(b.dataset.id),
 'idea':()=>{work.ideaFiles=[];openModal('어떤 기능이 필요하세요?','새 기능 요청',`<form data-work-form="idea"><div class="sq-form-grid"><label class="sq-field wide"><span>요청 제목</span><input name="name" required maxlength="100" placeholder="예: 여러 장비의 점검 이력을 한 번에 비교하고 싶어요."></label><label class="sq-field wide"><span>현재 불편한 점과 원하는 결과</span><textarea name="desc" required maxlength="4000" placeholder="지금은 어떻게 일하고 있나요? 어떤 결과가 나오면 도움이 될까요?"></textarea></label><label class="sq-field"><span>관련 업무</span><select name="category">${options((server.categories||[]).filter(c=>c.enabled).map(c=>c.name),'공통 업무')}</select></label></div>${uploadArea('attachments',work.ideaFiles)}<div class="sq-actions"><button class="sq-primary">요청 등록</button></div></form>`);},
 'idea-claim':b=>ask('이 요청의 개발을 맡으시겠어요?','내 이름이 개발 담당자로 표시되고 요청자에게 알림이 전달됩니다.',async()=>{await requestAPI(`/api/ideas/${b.dataset.id}`,'PATCH',{claim:true,expectedRevision:work.idea.revision});await afterWorkspaceSave(()=>ideaDetail(b.dataset.id));},'제가 구현할게요'),
 'feedback-open':b=>detail(b.dataset.id,'comments'),
 'feedback-reply':b=>{const x=getItem(runtime.detailId),c=x.comments.find(c=>c.id===+b.dataset.id);work.feedback=c;openModal('피드백에 답변하기',x.name,`<div class="sq-callout"><strong>${esc(c.author)}</strong><br>${esc(c.text)}</div><form data-work-form="feedback"><label class="sq-field"><span>답변</span><textarea name="text" maxlength="4000" placeholder="검토 결과나 진행 상황을 알려주세요."></textarea></label>${x.canManage?`<label class="sq-field"><span>처리 상태</span><select name="status">${options(['접수','검토 중','반영 중','반영 완료','보류'],c.status)}</select></label>`:''}<div class="sq-actions"><button class="sq-primary">답변 저장</button></div></form>`);},
 'subscribe':b=>toggleToolSubscription(b),
 'delete-tool':b=>{const x=getItem(b.dataset.id);ask('이 기능을 휴지통으로 이동할까요?',x.name+' — 목록과 다운로드가 중단됩니다. 등록자와 관리자가 복원할 수 있으며, 그동안의 기여도는 유지됩니다.',async()=>{await requestAPI(`/api/tools/${x.id}`,'DELETE',{expectedRevision:x.revision});await afterWorkspaceSave(()=>refresh());},'휴지통으로 이동');},
 'restore-tool':async b=>{const x=getItem(b.dataset.id);await requestAPI(`/api/tools/${x.id}/restore`,'POST',{expectedRevision:x.revision});closeModal();await afterWorkspaceSave(()=>refresh());},
 'retry-deletion':b=>{const job=(work.deletionJobs||[]).find(j=>j.id===b.dataset.job);if(server.user.role!=='admin'||!job)return;ask('남은 삭제 작업을 마무리할까요?','이미 시작한 영구 삭제를 이어서 처리합니다. 복원할 수 없습니다.',async()=>{const result=await requestAPI(job.kind==='idea'?`/api/ideas/${job.entityId}`:`/api/tools/${job.entityId}/purge`,job.kind==='idea'?'DELETE':'POST',{expectedRevision:job.revision});await afterWorkspaceSave(async()=>{await refresh();await loadDeletionJobs();if(state.route==='admin')renderWorkspace();});announce(result.pending&&!result.deleted?'아직 정리하지 못한 항목이 있습니다. 잠시 후 다시 시도해 주세요.':'삭제를 완료했습니다.');},'삭제 마무리');},
 'purge-tool':b=>{const x=getItem(b.dataset.id);if(server.user.role!=='admin'||!x?.deleted)return;ask('이 기능을 영구 삭제할까요?',x.name+' — 모든 배포 버전과 파일, 개별 이용 이력, 권한과 피드백이 삭제됩니다. 도구 이름과 기여도 합계는 보관하며, 삭제한 파일은 복원할 수 없습니다.',async()=>{const result=await requestAPI(`/api/tools/${x.id}/purge`,'POST',{expectedRevision:x.revision});closeModal();await afterWorkspaceSave(async()=>{await refresh();await loadDeletionJobs();if(state.route==='admin')renderWorkspace();});announce(result.pending&&!result.deleted?'삭제가 시작되었습니다. 휴지통에서 남은 작업을 다시 시도할 수 있습니다.':'기능을 영구 삭제했습니다.');},'영구 삭제');},
 'idea-delete':b=>{const i=work.idea;if(server.user.role!=='admin'||!i)return;ask('이 기능 요청을 삭제할까요?',i.name+' · 요청 내용, 답변, 첨부파일이 삭제되며 복원할 수 없습니다.',async()=>{const result=await requestAPI(`/api/ideas/${i.id}`,'DELETE',{expectedRevision:i.revision});closeModal();await afterWorkspaceSave(async()=>{await loadIdeas();navigate('ideas');});announce(result.pending&&!result.deleted?'삭제가 시작되었습니다. 요청 상세 또는 관리자 → 휴지통에서 남은 작업을 다시 시도할 수 있습니다.':'기능 요청을 삭제했습니다.');},'요청 삭제');},
 'taxonomy-edit':b=>{const kind=b.dataset.kind,x=[...organizations,...server.categories].find(x=>x.id===b.dataset.id);work.taxonomy={kind,id:x?.id};openModal(x?'분류 수정':'분류 추가',kind==='organization'?'조직 설정':'업무 설정',`<form data-work-form="taxonomy"><div class="sq-form-grid"><label class="sq-field wide"><span>이름</span><input name="name" value="${esc(x?.name||'')}" required maxlength="80"></label><label class="sq-field"><span>표시 순서</span><input name="order" type="number" min="0" max="999" value="${x?.order??10}" required></label><label class="sq-field"><span>사용 여부</span><select name="enabled"><option value="true" ${x?.enabled!==false?'selected':''}>사용</option><option value="false" ${x?.enabled===false?'selected':''}>사용 중지</option></select></label><label class="sq-field wide"><span>안내 담당자 (선택)</span><input name="owner" maxlength="100" value="${esc(x?.owner||'')}"></label></div><div class="sq-callout">이름을 바꿔도 기존 기능과의 연결은 유지됩니다. 사용 중지한 항목은 새로 선택할 수 없습니다.</div><div class="sq-actions"><button class="sq-primary">저장</button></div></form>`);},
 'access-decision':b=>{const reviewed=requests.find(r=>String(r.id)===b.dataset.request);if(!reviewed)return;work.access={id:b.dataset.request,status:b.dataset.status,expectedRevision:reviewed.requestRevision};openModal('조회 권한 '+b.dataset.status,'신청 처리',`<form data-work-form="access"><label class="sq-field"><span>처리 사유 ${b.dataset.status==='승인'?'(선택)':''}</span><textarea name="reason" maxlength="2000" ${b.dataset.status==='승인'?'':'required'} placeholder="신청자에게 안내할 내용을 적어주세요."></textarea></label><div class="sq-actions"><button class="sq-primary">${b.dataset.status}</button></div></form>`);},
 'access-history':b=>{const r=requests.find(r=>r.id===b.dataset.request);openModal('권한 처리 이력',r.name,`<div class="ws-timeline">${r.history.map(h=>`<article><strong>${esc(h.status)}</strong><small>${esc(h.actor)} · ${dated(h.at)}</small><p>${esc(h.reason||'')}</p></article>`).join('')}</div>`);},
 'grant-users':b=>{work.grantTool=+b.dataset.id;userPicker('grant');},
 'add-admin':()=>userPicker('admin'),
 'user-search':async()=>{const q=$('#ws-user-search').value;work.users=(await requestAPI('/api/users?q='+encodeURIComponent(q))).users;renderUserChoices();},
 'choose-user':async b=>{const uid=b.dataset.user,mode=work.userMode;if(mode==='grant')await requestAPI(`/api/tools/${work.grantTool}/grants`,'POST',{user:uid});else await requestAPI('/api/admins/'+encodeURIComponent(uid),'PUT',{active:true});closeModal();await afterWorkspaceSave(async()=>{await refresh();if(mode==='admin'){work.admins=(await requestAPI('/api/admins')).admins;renderWorkspace();}});announce('권한을 부여했습니다.');},
 'remove-admin':b=>ask('추가 관리자 권한을 해제할까요?',b.dataset.user+' 계정은 일반 사용자로 이용할 수 있습니다.',async()=>{await requestAPI('/api/admins/'+encodeURIComponent(b.dataset.user),'PUT',{active:false});await afterWorkspaceSave(async()=>{work.admins=(await requestAPI('/api/admins')).admins;await refresh();});},'해제'),
 'inbox':()=>inbox(),
 'inbox-more':()=>inbox(true),
 'inbox-filter':b=>{work.unreadOnly=b.dataset.unread==='true';return inbox();},
 'read-all':async()=>{await requestAPI('/api/notifications/read','PUT',{all:true});nextNotificationRead();await afterWorkspaceSave(()=>inbox());},
 'notification-open':async b=>{const n=work.notifications.find(n=>n.id===b.dataset.id);if(!n)return;const workspaceToken=['workspace','room'].includes(n.target.type)?runtime.detailLoadToken:null,roomToken=n.target.type==='room'?++roomNotificationGeneration:null;await requestAPI('/api/notifications/read','PUT',{id:n.id});nextNotificationRead();if(workspaceToken!==null&&workspaceToken!==runtime.detailLoadToken||roomToken!==null&&roomToken!==roomNotificationGeneration)return;return afterWorkspaceSave(async()=>{if(n.target.type==='room')return openRoomNotification(n.target,roomToken);await refresh();if(n.target.type==='workspace'){if(workspaceToken!==runtime.detailLoadToken)return;return openAxWorkspaceFile(n.target.id);}if(n.target.type==='idea')return ideaDetail(n.target.id);if(n.target.type==='access'){work.tab='requests';closeModal();navigate(server.user.role==='admin'?'admin':'manage');return;}if(n.target.type==='admin'){closeModal();navigate(server.user.role==='admin'?'admin':'home');return;}return detail(n.target.id,n.target.type==='feedback'?'comments':'intro');});}
});
function userPicker(mode){work.userMode=mode;work.users=[];openModal(mode==='grant'?'조회 사용자 추가':'추가 관리자 지정',mode==='grant'?getItem(work.grantTool).name:'기본 관리자 전용',`<p class="sq-note">이 사이트에 로그인한 적이 있는 계정을 이름 또는 사번으로 검색하세요.</p><form data-work-form="user-search" class="ws-user-search"><input id="ws-user-search" type="search" placeholder="이름 또는 사번" aria-label="사용자 검색"><button class="sq-primary">검색</button></form><div id="ws-user-results"></div>`);}
function renderUserChoices(){$('#ws-user-results').innerHTML=work.users.map(u=>`<div class="ws-row"><span class="ws-avatar">${esc(u.name.slice(0,1))}</span><div class="ws-row-main"><strong>${esc(u.name)}</strong><p>${esc(u.id)}</p></div>${button('choose-user',work.userMode==='admin'?'관리자 지정':'조회 승인','sq-secondary',`data-user="${esc(u.id)}"`)}</div>`).join('')||blank('search','일치하는 사용자가 없습니다.','먼저 사이트에 로그인한 계정인지 확인해 주세요.');mountIcons();}
root.addEventListener('submit',event=>{
 const form=event.target;if(!form.dataset.workForm)return;event.preventDefault();event.stopImmediatePropagation();if(form.dataset.busy||form.dataset.saved)return;
 form.dataset.busy='true';const data=Object.fromEntries(new FormData(form));form.querySelectorAll('button').forEach(b=>b.disabled=true);
 (async()=>{
  switch(form.dataset.workForm){
   case 'edit-tool':{
    const token=runtime.detailLoadToken;
    await requestAPI(`/api/tools/${form.dataset.toolId}`,'PATCH',{
     ...data,approval:form.elements.approval.checked,expectedRevision:Number(form.dataset.revision)
    });
    await afterWorkspaceSave(async()=>{
     if(token===runtime.detailLoadToken)closeModal();
     await refresh();
    },form);
    break;
   }
   case 'idea':{
    const files=work.ideaFiles,token=runtime.detailLoadToken,previousNotice=work.ideaSaveNotice,body=new FormData();delete data.attachments;body.append('metadata',JSON.stringify(data));for(const file of files||[])body.append('attachments',file);
    await requestAPI('/api/ideas','POST',body);
    await afterWorkspaceSave(async()=>{
     // Creation is complete. Replying/claiming is a separate action on a list item.
     if(work.ideaFiles===files)work.ideaFiles=[];
     if(token!==runtime.detailLoadToken)return;
     work.ideaFilter='전체';delete work.idea;closeModal();navigate('ideas');
     const listToken=runtime.detailLoadToken;
     try{await loadIdeas();}catch(error){if(listToken!==runtime.detailLoadToken)return;throw error;}
     if(listToken!==runtime.detailLoadToken||state.route!=='ideas')return;
     // Clear only the previous request's unchanged page notice, not a newer error.
     if(previousNotice&&work.ideaSaveNotice===previousNotice){
      if(previousNotice.node.isConnected&&previousNotice.node.textContent===previousNotice.message){previousNotice.node.textContent='';previousNotice.node.hidden=true;}
      delete work.ideaSaveNotice;
     }
     renderIdeas();announce('기능 요청을 등록했습니다.');
    },form);break;
   }
   case 'idea-reply':{const i=work.idea;await requestAPI(`/api/ideas/${i.id}`,'PATCH',{...data,tool:data.tool?+data.tool:null,expectedRevision:i.revision});await afterWorkspaceSave(async()=>{await ideaDetail(i.id);await loadIdeas();if(state.route==='ideas')renderIdeas();},form);break;}
   case 'feedback':{const c=work.feedback;await requestAPI(`/api/feedback/${c.id}/reply`,'POST',data);await afterWorkspaceSave(async()=>{await refresh();await detail(c.tool,'comments');},form);break;}
   case 'taxonomy':await requestAPI('/api/taxonomy','POST',{...data,...work.taxonomy,order:+data.order,enabled:data.enabled==='true'});closeModal();await afterWorkspaceSave(()=>refresh(),form);break;
   case 'access':await requestAPI(`/api/requests/${encodeURIComponent(work.access.id)}/decision`,'POST',{status:work.access.status,reason:data.reason,...(work.access.status==='회수'?{}:{expectedRevision:work.access.expectedRevision})});closeModal();await afterWorkspaceSave(()=>refresh(),form);break;
   case 'user-search':await actions['user-search']();break;
  }
 })().catch(error=>{
  showError(error);
  if(form.dataset.workForm==='idea'&&error.saved){const node=$('#sq-server-error');if(node&&!node.hidden&&node.textContent===error.message)work.ideaSaveNotice={node,message:error.message};}
 }).finally(()=>{delete form.dataset.busy;form.querySelectorAll('button').forEach(b=>b.disabled=!!form.dataset.saved);});
},true);
root.addEventListener('submit',submitAdminToolsFilters,true);
// showError keeps one accessible error in the active form/dialog or page banner.
setInterval(()=>checkNotifications().catch(()=>{}),30000);
window.addEventListener('focus',()=>checkNotifications().catch(()=>{}));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkNotifications().catch(()=>{});});

// Administrative taxonomy deletion is previewed before any write. The popup
// owns its async responses; leaving it never lets an older response reopen it.
let taxonomyDeletion=null;
function taxonomyDeletionCurrent(s){return !!s&&taxonomyDeletion===s&&s.user===String(server.user.id)&&server.user.role==='admin';}
function taxonomyDeletionVisible(s){return taxonomyDeletionCurrent(s)&&s.view===runtime.detailLoadToken&&$('#sq-dialog')?.open;}
function taxonomyDeleteError(s,message){
 if(!taxonomyDeletionVisible(s))return;
 const node=$('#ws-taxonomy-delete-error');if(node){node.hidden=false;node.textContent=message;node.focus?.();}
 const recovery=$('#ws-taxonomy-delete-recovery');if(recovery)recovery.hidden=false;
}
function taxonomyDeleteControls(s){
 if(!taxonomyDeletionVisible(s))return;
 const select=$('#ws-taxonomy-delete-target'),confirm=$('[data-action="taxonomy-confirm-delete"]');
 if(select){select.disabled=s.busy||!!s.lockedTargetId;const trigger=select.nextElementSibling;if(trigger?.classList.contains('ws-select'))trigger.disabled=select.disabled;}
 if(confirm){confirm.disabled=s.busy||s.done||s.preview?.protected||!!s.preview?.usage.total&&!s.selected;confirm.textContent=s.busy?'처리 중…':(s.lockedTargetId||s.preview?.pending)?'삭제 마무리':s.preview?.usage.total?'이관하고 삭제':'삭제';confirm.setAttribute('aria-busy',String(s.busy));}
}
function renderTaxonomyDeletion(s){
 const p=s.preview,kind=p.item.kind==='organization'?'조직':'업무 분류',used=p.usage.total>0;
 const usage=[['tools','등록된 도구','개'],['ideas','기능 요청','건'],['users','연결된 사용자','명']].filter(([key])=>p.usage[key]>0);
 const targets=p.targets.filter(row=>row.id!==p.item.id);
 const transfer=(used||s.lockedTargetId)&&!p.protected?targets.length?`<label class="sq-field"><span>이관할 ${kind} <small>필수</small></span><select id="ws-taxonomy-delete-target" aria-label="이관할 ${kind}" required><option value="" disabled ${s.selected?'':'selected'}>이관할 ${kind} 선택</option>${targets.map(row=>`<option value="${esc(row.id)}" ${s.selected===row.id?'selected':''}>${esc(row.name)}</option>`).join('')}</select><small>${s.lockedTargetId?'이미 시작한 이관을 선택했던 항목으로 마무리합니다. 이관 대상은 변경할 수 없습니다.':'선택한 항목으로 기존 연결을 옮긴 뒤 삭제합니다.'}</small></label>`:`<p class="sq-callout" role="status">선택할 수 있는 이관 대상이 없습니다. 먼저 다른 ${kind} 항목을 추가하거나 사용 상태로 바꾼 뒤 다시 시도해 주세요.</p>`:'';
 const html=`<div class="ws-taxonomy-delete"><div class="ws-taxonomy-delete-summary"><span class="ws-taxonomy-delete-icon">${icon('trash-2')}</span><div><strong>${esc(p.item.name)}</strong><p>${p.protected?esc(p.reason||'기본 항목은 삭제할 수 없습니다.'):'이 분류를 목록에서 삭제합니다. 등록된 도구와 파일은 삭제되지 않습니다.'}</p></div></div>${used?`<div><div class="ws-taxonomy-usage" aria-label="이관할 연결 항목">${usage.map(([key,label,suffix])=>`<div><span>${label}</span><strong>${p.usage[key]}<small>${suffix}</small></strong></div>`).join('')}</div>${p.usage.tools?'<p class="ws-taxonomy-usage-note">도구 수에는 휴지통에 있는 도구도 포함됩니다.</p>':''}</div>`:p.protected?'':p.pending?'<p class="sq-note">이관이 진행 중입니다. 남은 삭제를 마무리해 주세요.</p>':'<p class="sq-note">연결된 항목이 없어 바로 삭제할 수 있습니다.</p>'}${transfer}<div><p id="ws-taxonomy-delete-error" class="sq-error" role="alert" tabindex="-1" hidden></p><div id="ws-taxonomy-delete-recovery" hidden>${button('taxonomy-delete-reload','연결된 항목 다시 확인','sq-link','type="button"')}</div></div><div class="sq-actions ws-taxonomy-delete-actions">${button('taxonomy-delete-cancel',p.protected?'닫기':'취소','sq-secondary','type="button"')}${p.protected?'':button('taxonomy-confirm-delete',used?'이관하고 삭제':'삭제','sq-primary ws-taxonomy-delete-confirm',`type="button" ${used&&!s.selected?'disabled':''}`)}</div></div>`;
 openModal(p.protected?'삭제할 수 없는 항목입니다':p.item.kind==='organization'?'조직을 삭제할까요?':'업무 분류를 삭제할까요?','조직과 업무 분류',html);s.view=runtime.detailLoadToken;
 taxonomyDeleteControls(s);
}
async function openTaxonomyDeletion(id,preferredTarget=''){
 if(server.user.role!=='admin')return;
 if(taxonomyDeletion?.busy){announce('삭제 결과를 확인하고 있습니다. 잠시 기다려 주세요.');return;}
 const s={id:String(id),user:String(server.user.id),preview:null,selected:'',busy:false};taxonomyDeletion=s;
 openModal('삭제할 항목 확인','조직과 업무 분류','<div class="ws-empty" role="status"><h3>연결된 항목을 확인하고 있습니다.</h3><p>잠시만 기다려 주세요.</p></div>');s.view=runtime.detailLoadToken;
 try{
  const p=await requestAPI(`/api/taxonomy/${encodeURIComponent(s.id)}/deletion-preview`,'GET',undefined,{timeoutMs:10000,redirectOnAuth:false});
  if(!taxonomyDeletionVisible(s))return;
  if(p.item?.id!==s.id||!['organization','category'].includes(p.item?.kind)||!p.usage||!['tools','ideas','users','total'].every(key=>Number.isSafeInteger(p.usage[key])&&p.usage[key]>=0)||!Array.isArray(p.targets))throw Error('삭제 정보를 확인하지 못했습니다. 다시 확인해 주세요.');
  s.preview=p;s.lockedTargetId=p.lockedTargetId||null;s.selected=s.lockedTargetId||(p.targets.some(row=>row.id===preferredTarget)?preferredTarget:'');
  if(p.deleted){s.done=true;openModal('이미 삭제한 항목입니다','조직과 업무 분류',`<p class="sq-note">${esc(p.item.name)} 삭제가 완료되었습니다. 목록을 새로 불러와 확인해 주세요.</p><div class="sq-actions">${button('taxonomy-delete-cancel','닫기','sq-secondary')}${button('taxonomy-delete-refresh','목록 새로고침','sq-primary')}</div>`);s.view=runtime.detailLoadToken;return;}
  renderTaxonomyDeletion(s);
 }catch(error){
  if(!taxonomyDeletionVisible(s))return;
  openModal('삭제 정보를 불러오지 못했습니다','조직과 업무 분류',`<p class="sq-error" role="alert">${esc(error.message||'다시 시도해 주세요.')}</p><div class="sq-actions">${button('taxonomy-delete-cancel','취소','sq-secondary')}${button('taxonomy-delete-retry','다시 확인','sq-primary')}</div>`);s.view=runtime.detailLoadToken;
 }
}
function taxonomyDeletedFilters(s,selected){
 const p=s.preview,target=p.targets.find(row=>row.id===selected);
 if(p.item.kind==='organization'&&state.org===p.item.name)state.org=target?.name||'전체 조직';
 if(p.item.kind==='category'&&state.category===p.item.name)state.category=target?.name||'모든 업무';
 state.page=0;persist();
}
async function confirmTaxonomyDeletion(){
 const s=taxonomyDeletion;if(!s?.preview||!taxonomyDeletionVisible(s)||s.busy||s.done||s.preview.protected)return;
 const p=s.preview,selected=s.lockedTargetId||$('#ws-taxonomy-delete-target')?.value||s.selected;
 if(p.usage.total&&!p.targets.some(row=>row.id===selected&&row.id!==s.id)){taxonomyDeleteError(s,'이관할 항목을 선택해 주세요.');return;}
 s.selected=selected;s.busy=true;taxonomyDeleteControls(s);
 try{
  const result=await requestAPI(`/api/taxonomy/${encodeURIComponent(s.id)}/delete`,'POST',{confirmed:true,...(selected?{targetId:selected}:{})},{timeoutMs:30000,redirectOnAuth:false});
  if(!result.deleted)throw Error('삭제를 완료하지 못했습니다. 같은 항목으로 다시 시도해 주세요.');
  s.done=true;
  if(!taxonomyDeletionCurrent(s))return;
  taxonomyDeletedFilters(s,selected);
  const visible=taxonomyDeletionVisible(s);if(visible)closeModal();s.completionView=runtime.detailLoadToken;
  await afterWorkspaceSave(async()=>{await refresh();if(s.user===String(server.user.id)&&s.completionView===runtime.detailLoadToken&&!$('#sq-dialog')?.open)announce(`${p.item.name} ${selected?'이관과 삭제를':'삭제를'} 완료했습니다.`);});
 }catch(error){
  if(!taxonomyDeletionCurrent(s))return;
  if(s.done){if(s.completionView===runtime.detailLoadToken&&!$('#sq-dialog')?.open)showError(error);return;}
  if(error.uncertain&&selected)s.lockedTargetId=selected;
  const message=error.uncertain?'서버 응답을 확인하지 못했습니다. 선택한 이관 대상은 유지됩니다. 같은 내용으로 다시 시도하면 삭제 상태를 확인하고 남은 처리를 이어갑니다.':error.message||'삭제를 완료하지 못했습니다. 다시 시도해 주세요.';
  taxonomyDeleteError(s,message);
 }finally{s.busy=false;taxonomyDeleteControls(s);}
}
actions['taxonomy-delete']=b=>openTaxonomyDeletion(b.dataset.id);
actions['taxonomy-delete-retry']=()=>taxonomyDeletion&&!taxonomyDeletion.busy&&openTaxonomyDeletion(taxonomyDeletion.id);
actions['taxonomy-delete-reload']=()=>taxonomyDeletion&&!taxonomyDeletion.busy&&openTaxonomyDeletion(taxonomyDeletion.id,taxonomyDeletion.selected);
actions['taxonomy-delete-cancel']=()=>{if(taxonomyDeletionVisible(taxonomyDeletion))closeModal();};
actions['taxonomy-delete-refresh']=async()=>{const s=taxonomyDeletion;if(!taxonomyDeletionVisible(s)||s.busy)return;s.busy=true;try{taxonomyDeletedFilters(s,s.lockedTargetId);await refresh();if(taxonomyDeletionVisible(s))closeModal();}catch(error){if(taxonomyDeletionVisible(s))showError(error);}finally{s.busy=false;}};
actions['taxonomy-confirm-delete']=confirmTaxonomyDeletion;
root.addEventListener('change',event=>{
 if(event.target.id==='ws-org-mapping-target'){organizationMappingTargetChanged(event);return;}
 const s=taxonomyDeletion;if(event.target.id!=='ws-taxonomy-delete-target'||!s||!taxonomyDeletionVisible(s)||s.busy||s.lockedTargetId)return;
 s.selected=event.target.value;const error=$('#ws-taxonomy-delete-error');if(error){error.hidden=true;error.textContent='';}taxonomyDeleteControls(s);
});

// Deleted SSO organizations stay as aliases. Correcting an alias must never
// move every member or tool of its previous destination indiscriminately.
let organizationMapping=null;
function organizationMappingCurrent(s){return !!s&&organizationMapping===s&&s.user===String(server.user.id)&&server.user.role==='admin';}
function organizationMappingVisible(s){return organizationMappingCurrent(s)&&s.view===runtime.detailLoadToken&&$('#sq-dialog')?.open;}
function organizationMappingBusy(){
 if(organizationMapping?.busy){announce('변경 결과를 확인하고 있습니다. 잠시 기다려 주세요.');return true;}
 return false;
}
function organizationMappingRowValid(row){return !!row&&typeof row.id==='string'&&typeof row.name==='string'&&Number.isSafeInteger(row.revision)&&row.revision>=0;}
function organizationMappingTargetsValid(targets){return Array.isArray(targets)&&targets.every(row=>row&&typeof row.id==='string'&&typeof row.name==='string');}
function organizationMappingSearch(value){return String(value??'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');}
function organizationMappingRows(s){
 const terms=String(s.query||'').trim().split(/\s+/).filter(Boolean).map(organizationMappingSearch);
 return s.rows.filter(row=>{const text=[row.name,row.ssoCode,row.targetName,row.effectiveTargetName].map(organizationMappingSearch).join(' ');return terms.every(term=>text.includes(term));});
}
function organizationMappingListHTML(s){
 const rows=organizationMappingRows(s);
 const summary=$('#ws-org-mapping-count');if(summary)summary.textContent=`전체 ${s.rows.length}개 중 ${rows.length}개`;
 return rows.map(row=>`<article class="ws-org-mapping-row"><div class="ws-org-mapping-source"><span>삭제한 조직</span><strong>${esc(row.name)}</strong><small>${row.ssoCode?'부서 코드 '+esc(row.ssoCode):'부서 코드 없음'}</small></div><span class="ws-org-mapping-arrow" aria-hidden="true">${icon('arrow-right')}</span><div class="ws-org-mapping-destination"><span>연결된 조직</span><strong>${esc(row.targetName||row.effectiveTargetName||'연결 확인 필요')}</strong>${row.effectiveTargetName&&row.effectiveTargetId!==row.targetId?`<small>최종 적용: ${esc(row.effectiveTargetName)}</small>`:''}${row.blocked?`<small class="ws-org-mapping-warning">${esc(row.reason||'연결 상태를 확인해 주세요.')}</small>`:row.pending?'<small class="ws-org-mapping-warning">변경 처리 중</small>':''}</div><div class="ws-org-mapping-row-actions"><span>${Number.isSafeInteger(row.userCount)?row.userCount:0}명</span>${button('taxonomy-mapping-edit',row.pending?'마무리':'변경','sq-secondary',`type="button" data-id="${esc(row.id)}" aria-label="${esc(row.name)} 매핑 ${row.pending?'마무리':'변경'}"`)}</div></article>`).join('')||`<div class="ws-empty"><h3>${s.rows.length?'검색 결과가 없습니다.':'아직 통합한 조직이 없습니다.'}</h3><p>${s.rows.length?'조직 이름이나 부서 코드로 다시 찾아보세요.':'조직을 삭제하거나 이관하면 연결 정보가 여기에 표시됩니다.'}</p></div>`;
}
function renderOrganizationMappings(s){
 const html=`<div class="ws-org-mapping-manager"><p class="ws-org-mapping-intro">삭제한 조직이 어느 조직으로 연결되는지 확인하고 수정하세요. 기존 사용자와 이후 로그인에 같은 연결 정보가 적용됩니다.</p><div class="ws-org-mapping-toolbar"><label class="ws-org-mapping-search">${icon('search')}<input id="ws-org-mapping-query" type="search" aria-label="조직 매핑 검색" placeholder="조직 이름 또는 부서 코드 검색" value="${esc(s.query)}"></label><span id="ws-org-mapping-count" role="status"></span></div><div id="ws-org-mapping-list" class="ws-org-mapping-list">${organizationMappingListHTML(s)}</div><div class="sq-actions ws-org-mapping-actions"><span>사용자 수는 원래 조직을 기준으로 집계합니다.</span>${button('taxonomy-mapping-list-reload',icon('refresh-cw')+' 새로고침','sq-secondary','type="button"')}${button('taxonomy-mapping-close','닫기','sq-primary','type="button"')}</div></div>`;
 openModal('조직 매핑 관리','조직과 업무 분류',html);s.view=runtime.detailLoadToken;
 const count=$('#ws-org-mapping-count');if(count)count.textContent=`전체 ${s.rows.length}개 중 ${organizationMappingRows(s).length}개`;
}
async function openOrganizationMappings(query=''){
 if(server.user.role!=='admin'||organizationMappingBusy())return;
 const s={user:String(server.user.id),mode:'list',query:String(query),rows:[],busy:false};organizationMapping=s;
 openModal('조직 매핑 관리','조직과 업무 분류','<div class="ws-empty" role="status"><h3>조직 연결 정보를 확인하고 있습니다.</h3><p>잠시만 기다려 주세요.</p></div>');s.view=runtime.detailLoadToken;
 try{
  const result=await requestAPI('/api/taxonomy/organization-mappings','GET',undefined,{timeoutMs:10000,redirectOnAuth:false});
  if(!organizationMappingVisible(s))return;
  if(!Array.isArray(result.mappings)||!result.mappings.every(organizationMappingRowValid)||!organizationMappingTargetsValid(result.targets))throw Error('조직 매핑 정보를 확인하지 못했습니다. 다시 시도해 주세요.');
  s.rows=result.mappings;renderOrganizationMappings(s);
 }catch(error){
  if(!organizationMappingVisible(s))return;
  openModal('조직 매핑을 불러오지 못했습니다','조직과 업무 분류',`<p class="sq-error" role="alert">${esc(error.message||'잠시 후 다시 시도해 주세요.')}</p><div class="sq-actions">${button('taxonomy-mapping-close','닫기','sq-secondary')}${button('taxonomy-mapping-list-reload','다시 시도','sq-primary')}</div>`);s.view=runtime.detailLoadToken;
 }
}
function organizationMappingError(s,message){
 if(!organizationMappingVisible(s))return;
 const error=$('#ws-org-mapping-error');if(error){error.hidden=false;error.textContent=message;error.focus?.();}
 const recovery=$('#ws-org-mapping-recovery');if(recovery)recovery.hidden=false;
}
function organizationMappingControls(s){
 if(!organizationMappingVisible(s)||s.mode!=='edit')return;
 const select=$('#ws-org-mapping-target'),save=$('[data-action="taxonomy-mapping-save"]');
 if(select){select.disabled=s.busy||s.requiresReload||!!s.lockedTargetId||!!s.preview?.blocked;const trigger=select.nextElementSibling;if(trigger?.classList.contains('ws-select'))trigger.disabled=select.disabled;}
 if(save){save.disabled=s.busy||s.done||s.requiresReload||!!s.preview?.blocked||!s.selected;save.textContent=s.busy?'처리 중…':s.lockedTargetId?'변경 마무리':'매핑 변경';save.setAttribute('aria-busy',String(s.busy));}
 const back=$('[data-action="taxonomy-mapping-back"]');if(back)back.disabled=s.busy;
}
function renderOrganizationMappingEditor(s){
 const p=s.preview,targets=p.targets.filter(row=>row.id!==s.id&&(row.id!==p.targetId||s.lockedTargetId));
 if(s.lockedTargetId&&!targets.some(row=>row.id===s.lockedTargetId))targets.push({id:s.lockedTargetId,name:p.targetName||s.lockedTargetId});
 const html=`<div class="ws-org-mapping-editor"><div class="ws-org-mapping-edit-summary"><span class="ws-org-mapping-symbol">${icon('arrow-right-left')}</span><div><strong>${esc(p.name)}</strong><span>${p.ssoCode?'원본 부서 코드 '+esc(p.ssoCode):'원본 부서 코드 없음'}</span></div></div><div class="ws-org-mapping-current"><span>현재 연결된 조직</span><strong>${esc(p.targetName||p.effectiveTargetName||'연결 확인 필요')}</strong>${p.effectiveTargetName&&p.effectiveTargetId!==p.targetId?`<small>최종 적용 조직: ${esc(p.effectiveTargetName)}</small>`:''}</div><p class="ws-org-mapping-impact">연결된 사용자 <strong>${p.affectedUsers}명</strong>${p.pending?'의 변경 처리를 마무리합니다.':'에게 변경 사항이 적용됩니다.'}</p>${p.blocked?`<p class="sq-callout" role="status">${esc(p.reason||'현재 변경할 수 없습니다. 연결 상태를 다시 확인해 주세요.')}</p>`:''}${targets.length?`<label class="sq-field"><span>변경할 조직</span><select id="ws-org-mapping-target" aria-label="변경할 조직" required><option value="" disabled ${s.selected?'':'selected'}>연결할 조직 선택</option>${targets.map(row=>`<option value="${esc(row.id)}" ${s.selected===row.id?'selected':''}>${esc(row.name)}</option>`).join('')}</select><small>${s.lockedTargetId?'이미 시작한 변경을 같은 대상으로 마무리합니다.':'조직을 선택한 뒤 아래 매핑 변경 버튼을 눌러 적용하세요.'}</small></label>`:'<p class="sq-callout" role="status">선택할 수 있는 다른 조직이 없습니다. 조직 목록에서 사용할 조직을 먼저 추가하거나 활성화해 주세요.</p>'}<p class="ws-org-mapping-scope">사용자 조직과 이후 로그인에 적용됩니다. 기존 도구의 조직 분류와 SSO 원본 부서 정보는 유지됩니다.</p><p id="ws-org-mapping-error" class="sq-error" role="alert" tabindex="-1" hidden></p><div id="ws-org-mapping-recovery" hidden>${button('taxonomy-mapping-reload','상태 다시 확인','sq-link','type="button"')}</div><div class="sq-actions ws-org-mapping-actions">${button('taxonomy-mapping-back','목록으로','sq-secondary','type="button"')}${button('taxonomy-mapping-save',s.lockedTargetId?'변경 마무리':'매핑 변경','sq-primary',`type="button" ${!s.selected||p.blocked?'disabled':''}`)}</div></div>`;
 openModal('조직 매핑 변경','조직과 업무 분류',html);s.view=runtime.detailLoadToken;organizationMappingControls(s);
}
async function openOrganizationMappingEditor(id){
 if(server.user.role!=='admin'||organizationMappingBusy())return;
 const s={id:String(id),user:String(server.user.id),query:organizationMapping?.query||'',mode:'edit',preview:null,selected:'',busy:false};organizationMapping=s;
 openModal('조직 매핑 변경','조직과 업무 분류','<div class="ws-empty" role="status"><h3>현재 연결 상태를 확인하고 있습니다.</h3><p>잠시만 기다려 주세요.</p></div>');s.view=runtime.detailLoadToken;
 try{
  const p=await requestAPI(`/api/taxonomy/${encodeURIComponent(s.id)}/organization-mapping`,'GET',undefined,{timeoutMs:10000,redirectOnAuth:false});
  if(!organizationMappingVisible(s))return;
  if(!organizationMappingRowValid(p)||p.id!==s.id||!organizationMappingTargetsValid(p.targets)||!Number.isSafeInteger(p.affectedUsers)||p.affectedUsers<0)throw Error('조직 연결 상태를 확인하지 못했습니다. 다시 시도해 주세요.');
  s.preview=p;s.lockedTargetId=p.lockedTargetId||null;s.selected=s.lockedTargetId||'';renderOrganizationMappingEditor(s);
 }catch(error){
  if(!organizationMappingVisible(s))return;
  openModal('조직 매핑을 확인하지 못했습니다','조직과 업무 분류',`<p class="sq-error" role="alert">${esc(error.message||'다시 확인해 주세요.')}</p><div class="sq-actions">${button('taxonomy-mapping-back','목록으로','sq-secondary')}${button('taxonomy-mapping-reload','다시 확인','sq-primary')}</div>`);s.view=runtime.detailLoadToken;
 }
}
function organizationMappingTargetChanged(event){
 const s=organizationMapping;if(!organizationMappingVisible(s)||s.mode!=='edit'||s.busy||s.requiresReload||s.lockedTargetId||s.preview?.blocked)return;
 s.selected=event.target.value;const error=$('#ws-org-mapping-error');if(error){error.hidden=true;error.textContent='';}organizationMappingControls(s);
}
async function saveOrganizationMapping(){
 const s=organizationMapping;if(!organizationMappingVisible(s)||s.mode!=='edit'||!s.preview||s.busy||s.done||s.requiresReload||s.preview.blocked)return;
 const p=s.preview,selected=s.lockedTargetId||$('#ws-org-mapping-target')?.value||s.selected;
 if(!selected||selected===s.id||!s.lockedTargetId&&(!p.targets.some(row=>row.id===selected)||selected===p.targetId)){organizationMappingError(s,'변경할 다른 조직을 선택해 주세요.');return;}
 s.selected=selected;s.busy=true;organizationMappingControls(s);
 try{
  const result=await requestAPI(`/api/taxonomy/${encodeURIComponent(s.id)}/organization-mapping`,'POST',{confirmed:true,targetId:selected,expectedRevision:p.revision},{timeoutMs:30000,redirectOnAuth:false});
  if(!result.ok||result.id!==s.id||result.targetId!==selected||!Number.isSafeInteger(result.revision)||result.revision<=p.revision){const error=Error('변경 결과를 확인하지 못했습니다. 상태를 다시 확인해 주세요.');error.uncertain=true;throw error;}
  s.done=true;if(!organizationMappingCurrent(s))return;
  const visible=organizationMappingVisible(s);if(visible)closeModal();s.completionView=runtime.detailLoadToken;
  await afterWorkspaceSave(async()=>{
   await refresh();
   if(visible&&organizationMappingCurrent(s)&&s.completionView===runtime.detailLoadToken&&!$('#sq-dialog')?.open){s.busy=false;announce(`${p.name}의 조직 연결을 변경했습니다.`);await openOrganizationMappings(s.query);}
  });
 }catch(error){
  if(!organizationMappingCurrent(s))return;
  if(s.done){if(s.completionView===runtime.detailLoadToken&&!$('#sq-dialog')?.open)showError(error);return;}
  if(error.uncertain||error.status===503)s.lockedTargetId=selected;
  if(error.status===409)s.requiresReload=true;
  organizationMappingError(s,error.uncertain?'서버 응답을 확인하지 못했습니다. 선택한 조직은 유지됩니다. 같은 내용으로 다시 시도하거나 상태를 다시 확인해 주세요.':error.message||'매핑을 변경하지 못했습니다. 상태를 다시 확인해 주세요.');
 }finally{s.busy=false;organizationMappingControls(s);}
}
actions['taxonomy-mappings']=()=>openOrganizationMappings();
actions['taxonomy-mapping-list-reload']=()=>{const s=organizationMapping;if(organizationMappingVisible(s)&&!s.busy)return openOrganizationMappings(s.query);};
actions['taxonomy-mapping-edit']=b=>{const s=organizationMapping;if(organizationMappingVisible(s)&&s.mode==='list'&&!s.busy&&s.rows.some(row=>row.id===b.dataset.id))return openOrganizationMappingEditor(b.dataset.id);};
actions['taxonomy-mapping-close']=()=>{const s=organizationMapping;if(organizationMappingVisible(s)&&!s.busy)closeModal();};
actions['taxonomy-mapping-back']=()=>{const s=organizationMapping;if(organizationMappingVisible(s)&&!s.busy)return openOrganizationMappings(s.query);};
actions['taxonomy-mapping-reload']=()=>{const s=organizationMapping;if(organizationMappingVisible(s)&&s.mode==='edit'&&!s.busy)return openOrganizationMappingEditor(s.id);};
actions['taxonomy-mapping-save']=saveOrganizationMapping;
root.addEventListener('input',event=>{
 const s=organizationMapping;if(event.target.id!=='ws-org-mapping-query'||!organizationMappingVisible(s)||s.mode!=='list')return;
 s.query=event.target.value;const list=$('#ws-org-mapping-list');if(list){list.innerHTML=organizationMappingListHTML(s);mountIcons();}
});

// Keep the catalog organization choices on one line and put overflow in a
// searchable popover outside the scrolling filter element.
const orgFilterToolbar=$('.sq-toolbar'),orgFilterTabs=$('#sq-filter-tabs');
const compactFilters=document.createElement('button');
compactFilters.type='button';
compactFilters.className='sq-compact-filters';
compactFilters.setAttribute('aria-controls','sq-filter-tabs sq-types sq-category sq-sort');
compactFilters.setAttribute('aria-expanded','false');
orgFilterToolbar.append(compactFilters);
function updateCompactFilters(){
 const selected=[state.org!=='전체 조직'&&state.org,state.type!=='전체'&&state.type,
                 state.category!=='모든 업무'&&state.category].filter(Boolean);
 const expanded=orgFilterToolbar.classList.contains('filters-expanded');
 compactFilters.textContent=(expanded?'필터 접기':'필터 열기')+(selected.length?'  /  '+selected.join(', '):'');
 compactFilters.setAttribute('aria-expanded',String(expanded));
}
compactFilters.addEventListener('click',()=>{
 orgFilterToolbar.classList.toggle('filters-expanded');
 closeOrgMore();updateCompactFilters();scheduleOrgFilter();
});
const orgFilterGroup=document.createElement('div');
orgFilterGroup.className='sq-org-filter-group';
orgFilterTabs.before(orgFilterGroup);
orgFilterGroup.append(orgFilterTabs);
const orgFilterMore=document.createElement('div');
orgFilterMore.className='sq-org-more';
orgFilterMore.hidden=true;
orgFilterMore.innerHTML=`<button type="button" class="sq-org-more-trigger" aria-expanded="false" aria-controls="sq-org-more-panel">조직 더보기 <span aria-hidden="true">⌄</span></button><div class="sq-org-more-panel" id="sq-org-more-panel" hidden><label class="sq-sr" for="sq-org-more-search">조직 검색</label><input type="search" id="sq-org-more-search" placeholder="조직 검색" autocomplete="off"><div class="sq-org-more-list"></div><p class="sq-org-more-empty" hidden>검색 결과가 없습니다.</p></div>`;
orgFilterGroup.append(orgFilterMore);
const orgMoreTrigger=orgFilterMore.querySelector('.sq-org-more-trigger');
const orgMorePanel=orgFilterMore.querySelector('.sq-org-more-panel');
const orgMoreSearch=orgFilterMore.querySelector('input');
const orgMoreList=orgFilterMore.querySelector('.sq-org-more-list');
const orgMoreEmpty=orgFilterMore.querySelector('.sq-org-more-empty');
let orgFilterFrame=0;
function closeOrgMore(restoreFocus=false){
 const wasOpen=!orgMorePanel.hidden;
 orgMorePanel.hidden=true;orgMoreTrigger.setAttribute('aria-expanded','false');
 if(restoreFocus&&wasOpen&&!orgFilterMore.hidden)orgMoreTrigger.focus();
}
function filterOrgMore(){
 const query=orgMoreSearch.value.trim().toLocaleLowerCase();let found=false;
 orgMoreList.querySelectorAll('button').forEach(b=>{const match=b.dataset.org.toLocaleLowerCase().includes(query);b.hidden=!match;if(match)found=true;});
 orgMoreEmpty.hidden=found;
}
function positionOrgMore(){
 if(orgMorePanel.hidden)return;
 const anchor=orgFilterMore.getBoundingClientRect();
 const panelWidth=orgMorePanel.getBoundingClientRect().width;
 const left=Math.max(8,Math.min(anchor.left,window.innerWidth-panelWidth-8));
 orgMorePanel.style.left=`${left-anchor.left}px`;
}
function fitOrgFilter(){
 orgFilterFrame=0;
 if(state.route!=='browse'||orgFilterToolbar.hidden){orgFilterMore.hidden=true;closeOrgMore();return;}
 const buttons=Array.from(orgFilterTabs.querySelectorAll('button[data-org]'));
 if(!buttons.length)return;
 // Measure the real rendered labels, including counts, before deciding which
 // choices fit. The selected choice is kept visible alongside 전체 when possible.
 buttons.forEach(b=>{b.hidden=false;});
 const gap=parseFloat(getComputedStyle(orgFilterTabs).columnGap)||0;
 const width=Math.max(0,orgFilterGroup.clientWidth-8); // tabs' horizontal padding
 if(!width)return;
 const sizes=buttons.map(b=>b.getBoundingClientRect().width);
 const total=sizes.reduce((a,b)=>a+b,0)+gap*Math.max(0,buttons.length-1);
 if(total<=width){orgFilterMore.hidden=true;closeOrgMore();return;}
 orgFilterMore.hidden=false;
 const toolbarGap=parseFloat(getComputedStyle(orgFilterGroup).columnGap)||0;
 // Keep the selected-name trigger within the space left beside 전체, even
 // when a long organization name is selected on a very narrow screen.
 orgFilterGroup.style.setProperty('--sq-org-more-limit',`${Math.max(0,width-sizes[0]-toolbarGap)}px`);
 orgMoreTrigger.firstChild.nodeValue='조직 더보기 ';
 const selected=buttons.findIndex(b=>b.getAttribute('aria-pressed')==='true');
 function visibleChoices(moreWidth,includeSelected=true){
  const budget=Math.max(0,width-moreWidth-toolbarGap);
  const keep=new Set([0]);let used=sizes[0];
  if(includeSelected&&selected>0&&used+gap+sizes[selected]<=budget){keep.add(selected);used+=gap+sizes[selected];}
  for(let i=1;i<buttons.length;i++){
   if(!includeSelected&&i===selected)continue;
   if(keep.has(i))continue;
   if(used+gap+sizes[i]>budget)break;
   keep.add(i);used+=gap+sizes[i];
  }
  return keep;
 }
 let keep=visibleChoices(orgMoreTrigger.getBoundingClientRect().width);
 // The selected-name label can be wider than '조직 더보기'. Measure it and
 // recalculate the visible choices before hiding anything.
 if(selected>=0&&!keep.has(selected)){
  orgMoreTrigger.firstChild.nodeValue=`선택: ${buttons[selected].dataset.org} `;
  keep=visibleChoices(orgMoreTrigger.getBoundingClientRect().width,false);
 }
 const overflow=[];
 buttons.forEach((b,i)=>{if(!keep.has(i)){b.hidden=true;overflow.push(b);}});
 // A very long selected organization remains discoverable in the menu and
 // appears on the trigger if it cannot fit next to 전체.
 const selectionInMenu=selected>=0&&!keep.has(selected);
 orgMoreTrigger.classList.toggle('has-selection',selectionInMenu);
 orgMoreTrigger.firstChild.nodeValue=selectionInMenu?`선택: ${buttons[selected].dataset.org} `:'조직 더보기 ';
 orgMoreTrigger.setAttribute('aria-label',selectionInMenu?`조직 더보기, 선택됨: ${buttons[selected].dataset.org}`:'조직 더보기');
 orgMoreList.innerHTML=overflow.map(b=>`<button type="button" data-org="${esc(b.dataset.org)}" aria-pressed="${b.getAttribute('aria-pressed')}">${b.innerHTML}</button>`).join('');
 filterOrgMore();
 positionOrgMore();
}
function scheduleOrgFilter(){
 updateCompactFilters();
 if(orgFilterFrame)cancelAnimationFrame(orgFilterFrame);
 orgFilterFrame=requestAnimationFrame(fitOrgFilter);
}
const originalRenderFilterTabs=renderFilterTabs;
renderFilterTabs=function(){originalRenderFilterTabs();scheduleOrgFilter();};
orgMoreTrigger.addEventListener('click',()=>{
 if(orgMorePanel.hidden){orgMorePanel.hidden=false;orgMoreTrigger.setAttribute('aria-expanded','true');orgMoreSearch.value='';filterOrgMore();positionOrgMore();orgMoreSearch.focus();}
 else closeOrgMore();
});
orgMoreSearch.addEventListener('input',filterOrgMore);
document.addEventListener('click',e=>{if(!orgFilterMore.contains(e.target))closeOrgMore();},true);
orgMoreList.addEventListener('click',e=>{
 const b=e.target.closest('button[data-org]');if(!b)return;
 const name=b.dataset.org;closeOrgMore();
 // The delegated handler rebuilds the buttons; focus the new selected control.
 requestAnimationFrame(()=>{const selected=Array.from(orgFilterTabs.querySelectorAll('button[data-org]')).find(x=>x.dataset.org===name&&!x.hidden);(selected||orgMoreTrigger).focus();});
},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!orgMorePanel.hidden){e.preventDefault();closeOrgMore(true);}});
if(globalThis.ResizeObserver)new ResizeObserver(scheduleOrgFilter).observe(orgFilterGroup);
else window.addEventListener('resize',scheduleOrgFilter);
if(document.fonts?.ready)document.fonts.ready.then(scheduleOrgFilter);

// Search uses the same authenticated catalog as MCP and the store extension.
// The unsearched catalog and demo data keep their original editorial layout.
const catalogLocalRender=renderCatalog,catalogLocalTabs=renderFilterTabs,catalogOriginalDetail=detail;
const catalogSearch={key:'',generation:0,phase:'idle',result:null,error:'',promise:null};
function usesSharedCatalog(){return state.route==='browse'&&server.dataMode!=='dummy'&&!!state.query.trim();}
function catalogQuery(){
 const params=new URLSearchParams({q:state.query.trim(),sort:({discovery:'recommended',recent:'newest',downloads:'downloads',name:'name'})[state.sort]||'recommended',limit:'12',offset:String(state.page*12),facets:'organizations'});
 if(state.type!=='전체')params.set('type',state.type);
 if(state.org!=='전체 조직')params.set('orgId',organizations.find(row=>row.name===state.org)?.id||'__unknown_organization__');
 if(state.category!=='모든 업무')params.set('categoryId',(server.categories||[]).find(row=>row.name===state.category)?.id||'__unknown_category__');
 return params;
}
// rankAsOf changes only after a successful bootstrap, unlike refreshToken
// which changes before I/O and may belong to a failed refresh.
function catalogKey(){return JSON.stringify([server.user.id,server.rankAsOf||0,catalogQuery().toString()]);}
function catalogCurrent(key,generation){return usesSharedCatalog()&&catalogSearch.key===key&&catalogSearch.generation===generation&&catalogKey()===key;}
function catalogControls(){
 $('#sq-types').innerHTML=toolTypes.map(type=>`<button class="cursor-interaction" data-type="${esc(type)}" aria-pressed="${type===state.type}">${typeLabel(type)}</button>`).join('');
 $('#sq-category').value=state.category;$('#sq-sort').value=state.sort;
}
renderFilterTabs=function(){
 if(!usesSharedCatalog())return catalogLocalTabs();
 const tabs=$('#sq-filter-tabs'),facets=catalogSearch.key===catalogKey()&&catalogSearch.phase==='ready'?catalogSearch.result?.facets:null;
 const names=[...new Set([...organizations.filter(row=>row.enabled!==false||items.some(item=>!item.hidden&&item.org===row.name)).map(row=>row.name),...(facets?.organizations||[]).map(row=>row.name),state.org].filter(name=>name&&name!=='전체 조직'))];
 tabs.setAttribute('aria-label','등록 조직');tabs.classList.add('sq-organization-tabs');
 tabs.innerHTML=['전체 조직',...names].map(name=>{
  const count=facets?(name==='전체 조직'?facets.total:facets.organizations.filter(row=>row.name===name).reduce((sum,row)=>sum+row.count,0)):null;
  return `<button class="cursor-interaction" data-org="${esc(name)}" aria-pressed="${name===state.org}">${esc(name==='전체 조직'?'전체':name)}${count===null?'':` <span class="sq-filter-count">(${num(count)})</span>`}</button>`;
 }).join('');
 scheduleOrgFilter();
};
function catalogEmpty(){
 const filtered=state.org!=='전체 조직'||state.type!=='전체'||state.category!=='모든 업무';
 return `<div class="sq-empty"><h3>검색 결과가 없습니다.</h3><p>“보고서”나 “엑셀 비교”처럼 필요한 업무를 짧게 입력해 보세요.${filtered?' 선택한 조직, 유형 또는 업무 분야를 해제해도 됩니다.':''}</p><div class="sq-actions">${button('catalog-edit-query','검색어 바꾸기')}${filtered?button('catalog-reset-filters','필터 해제'):''}${button('clear-filters','전체 도구 보기')}</div></div>`;
}
function catalogSummary(row){
 const metric=row.statistics||{},existing=getItem(row.id);
 // Search summaries never become bootstrap state, installation authority, or
 // new home ranking rows. Existing shared like controls remain authoritative
 // when a click occurred after this search began.
 const currentLike=catalogSearch.likeGeneration===(runtime.catalogLikeGeneration||0)&&!catalogSearch.pendingLikes?.has(row.id)&&!runtime.likeRequests?.has(row.id);
 return {...existing,...row,likes:!currentLike&&existing?existing.likes:Number(metric.likes||0)-(row.liked===true?1:0),downloads:Number(metric.downloads||0),icon:existing?.icon||({'MCP/Tool':'plug',Skill:'file-text','플러그인/하네스':'layers-2'})[row.type]||'plug'};
}
detail=async function(id,tab='intro'){
 if(!getItem(id)&&catalogSearch.result?.items.some(row=>row.id===Number(id))){
  // A new catalog item can precede the next bootstrap poll. Obtain the normal
  // authenticated item mapping; never fabricate versions/permissions locally.
  const token=invalidateDetailLoad(),user=server.user.id;
  await refresh();
  if(token!==runtime.detailLoadToken||user!==server.user.id)return false;
 }
 return catalogOriginalDetail(id,tab);
};
function drawSharedCatalog(){
 catalogControls();renderFilterTabs();
 const list=$('#sq-catalog'),pages=$('#sq-catalog-pages'),label=$('#sq-result-count');
 pages.innerHTML='';
 if(catalogSearch.phase==='loading'){
  list.setAttribute('aria-busy','true');label.textContent='검색 결과를 확인하고 있습니다.';
  list.innerHTML='<div class="sq-empty" role="status"><h3>필요한 도구를 찾고 있습니다.</h3></div>';return;
 }
 list.removeAttribute('aria-busy');
 if(catalogSearch.phase==='error'){
  label.textContent='검색 결과를 불러오지 못했습니다.';
  list.innerHTML=`<div class="sq-empty" role="alert"><h3>검색을 완료하지 못했습니다.</h3><p>${esc(catalogSearch.error)}</p>${button('catalog-retry','다시 검색','sq-primary')}</div>`;return;
 }
 const result=catalogSearch.result,available=Math.min(result.total,result.evaluatedCount),count=Math.max(1,Math.ceil(available/12));
 label.textContent=`“${state.query}” 검색 결과 ${num(result.total)}개`;
 const hints=[result.warning,result.total?result.queryInterpretation?.hint:''].filter(Boolean);
 const warning=hints.map(text=>`<p class="sq-callout sq-search-hint" role="status">${esc(text)}</p>`).join('');
 list.innerHTML=warning+(result.items.map(row=>card(catalogSummary(row))).join('')||catalogEmpty());
 if(count>1)pages.innerHTML=`${button('catalog-prev',icon('chevron-left'),'sq-icon',state.page===0?'disabled aria-label="이전 페이지"':'aria-label="이전 페이지"')}<span>${state.page+1} / ${count}</span>${button('catalog-next',icon('chevron-right'),'sq-icon',result.nextOffset===null?'disabled aria-label="다음 페이지"':'aria-label="다음 페이지"')}`;
 revealElements();
}
renderCatalog=function(){
 if(!usesSharedCatalog()){
  catalogSearch.generation++;catalogSearch.key='';catalogSearch.phase='idle';catalogSearch.result=null;
  $('#sq-catalog').removeAttribute('aria-busy');
  return catalogLocalRender();
 }
 const key=catalogKey();
 if(catalogSearch.key===key&&catalogSearch.phase!=='idle'){drawSharedCatalog();return catalogSearch.promise;}
 const generation=++catalogSearch.generation;catalogSearch.key=key;catalogSearch.phase='loading';catalogSearch.result=null;
 catalogSearch.likeGeneration=runtime.catalogLikeGeneration||0;catalogSearch.pendingLikes=new Set(runtime.likeRequests?.keys()||[]);
 drawSharedCatalog();
 catalogSearch.promise=(async()=>{
  try{
   const result=await requestAPI('/api/catalog?'+catalogQuery(), 'GET', null, {timeoutMs:15000});
   if(!catalogCurrent(key,generation))return;
   if(!Array.isArray(result.items)||!Number.isSafeInteger(result.total)||!Number.isSafeInteger(result.evaluatedCount)||!result.facets||!Array.isArray(result.facets.organizations))throw Error('검색 결과 형식을 확인하지 못했습니다. 다시 시도해 주세요.');
   const lastPage=Math.max(0,Math.ceil(Math.min(result.total,result.evaluatedCount)/12)-1);
   if(state.page>lastPage){state.page=lastPage;catalogSearch.phase='idle';return renderCatalog();}
   // Reflect another client's latest like state only if no local like changed
   // during the request. Do not insert partial catalog rows into bootstrap data.
   if(catalogSearch.likeGeneration===(runtime.catalogLikeGeneration||0))for(const row of result.items){
    if(typeof row.liked!=='boolean'||catalogSearch.pendingLikes.has(row.id)||runtime.likeRequests?.has(row.id))continue;
    row.liked?state.liked.add(row.id):state.liked.delete(row.id);
    const existing=getItem(row.id);if(existing)existing.likes=Number(row.statistics?.likes||0)-(row.liked?1:0);
   }
   catalogSearch.result=result;catalogSearch.phase='ready';
  }catch(error){
   if(!catalogCurrent(key,generation))return;
   catalogSearch.phase='error';catalogSearch.error=error.message||'서버 연결을 확인한 뒤 다시 시도해 주세요.';
  }
  drawSharedCatalog();mountIcons();
 })();
 return catalogSearch.promise;
};
actions['catalog-retry']=()=>{catalogSearch.phase='idle';return renderCatalog();};
actions['catalog-edit-query']=()=>{$('#sq-query').focus();$('#sq-query').select();};
actions['catalog-reset-filters']=()=>{Object.assign(state,{org:'전체 조직',type:'전체',category:'모든 업무',page:0});render();persist();};
const catalogLike=actions.like;
actions.like=function(...args){runtime.catalogLikeGeneration=(runtime.catalogLikeGeneration||0)+1;return catalogLike?.(...args);};
const catalogRefresh=refresh;
refresh=async function(...args){
 const key=catalogSearch.key,result=await catalogRefresh(...args);
 // A real bootstrap normally changes rankAsOf and redraws immediately. A
 // successful same-stamp refresh still expires cached data on the next render.
 if(catalogSearch.key===key){catalogSearch.generation++;catalogSearch.key='';catalogSearch.phase='idle';}
 return result;
};

function fileSize(n){return n<1048576?`${(n/1024).toFixed(1)} KB`:`${(n/1048576).toFixed(1)} MB`;}
function uploadArea(kind,files=[]){
 const multi=kind==='attachments';
 return `<section class="ws-upload-area" data-upload="${kind}"><div class="ws-drop-zone"><span class="ws-upload-icon">${icon(multi?'paperclip':'cloud-upload')}</span><h3>${multi?'요청을 설명할 자료를 첨부하세요':'공유할 파일을 여기에 놓으세요'}</h3><p>${multi?'이미지·PDF·문서·ZIP · 최대 5개, 파일당 20MB':'ZIP · AX 확장 · EXE · MSI · PS1 · MD · 최대 128MB · 원본 형식으로 배포'}</p><button type="button" class="sq-secondary" data-file-pick="${kind}">${icon('plus')} 파일 선택</button><input class="sq-sr" type="file" name="${kind}" aria-label="${multi?'요청 첨부파일':'공유 파일'} 선택" ${multi?'multiple':''} accept="${multi?'.png,.jpg,.jpeg,.webp,.pdf,.txt,.csv,.xlsx,.docx,.zip':'.zip,.axextension,.exe,.msi,.ps1,.md'}"></div><div class="ws-selected-files" aria-live="polite">${files.map((f,i)=>`<div class="ws-selected-file">${icon('file')}<span><strong>${esc(f.name)}</strong><small>${fileSize(f.size)} · 게시할 때 업로드</small></span><button type="button" class="sq-icon" data-file-remove="${kind}" data-index="${i}" aria-label="${esc(f.name)} 선택 취소">${icon('x')}</button></div>`).join('')}</div></section>`;
}
function attachmentLinks(files){return files.length?`<section class="ws-attachments"><h3>첨부 자료 <span>${files.length}</span></h3>${files.map(f=>`<a class="ws-selected-file" href="${esc(f.url)}" download>${icon('file')}<span><strong>${esc(f.name)}</strong><small>${fileSize(f.size)}</small></span>${icon('download')}</a>`).join('')}</section>`:'';}
function selectFiles(kind,files){
 if(!files.length)return;
 if(kind==='artifact'){
  if(runtime.publishBusy)throw Error('게시 중에는 파일을 바꿀 수 없습니다. 저장 결과를 기다려 주세요.');
  if(files.length!==1)throw Error('공유 파일은 하나만 선택하세요. 여러 파일은 ZIP으로 묶어주세요.');
  if(!/\.(zip|axextension|exe|msi|ps1|md)$/i.test(files[0].name)||files[0].size>128*1048576||!files[0].size)throw Error('ZIP·AX 확장(.axextension)·EXE·MSI·PS1·MD 파일을 선택하세요. 빈 파일은 등록할 수 없고 최대 128MB입니다.');
  captureDraft();const replacement=(!!runtime.draft.file&&runtime.draft.file!==files[0])||
   (typeof hasImportedPackageMetadata==='function'&&hasImportedPackageMetadata(runtime.draft));
  if(typeof clearPackageApplyConfirmation==='function')clearPackageApplyConfirmation();
  runtime.draft.file=files[0];runtime.draft.mode='file';runtime.draft.packageInspection=null;wizard();
  if(typeof inspectSelectedPackage==='function')inspectSelectedPackage(files[0],{replacement});
 }else{
  const combined=[...(work.ideaFiles||[]),...files];
  if(combined.length>5||files.some(f=>f.size>20*1048576||!f.size||! /\.(png|jpe?g|webp|pdf|txt|csv|xlsx|docx|zip)$/i.test(f.name)))throw Error('이미지·PDF·TXT·CSV·XLSX·DOCX·ZIP을 최대 5개, 파일당 20MB까지 첨부하세요.');
  work.ideaFiles=combined;refreshAttachments();
 }
}
function refreshAttachments(){const area=$('[data-upload="attachments"]');if(area){area.outerHTML=uploadArea('attachments',work.ideaFiles);mountIcons();}}
root.addEventListener('click',e=>{
 const pick=e.target.closest('[data-file-pick]');if(pick){e.preventDefault();pick.closest('[data-upload]').querySelector('input[type=file]').click();return;}
 const remove=e.target.closest('[data-file-remove]');if(!remove)return;e.preventDefault();
 if(remove.dataset.fileRemove==='artifact'){if(runtime.publishBusy)return;captureDraft();if(typeof clearPackageApplyConfirmation==='function')clearPackageApplyConfirmation();runtime.draft.file=null;runtime.draft.packageInspection=null;wizard();}else{work.ideaFiles.splice(+remove.dataset.index,1);refreshAttachments();}
});
// Capture before the legacy file input handler so validation and drops share one path.
root.addEventListener('change',e=>{const input=e.target;if(input.type!=='file'||!input.closest('[data-upload]'))return;e.stopImmediatePropagation();try{selectFiles(input.name,[...input.files]);}catch(error){input.value='';showError(error);}},true);
for(const type of ['dragenter','dragover','dragleave','drop'])root.addEventListener(type,e=>{
 const area=e.target.closest('[data-upload]');if(!area)return;e.preventDefault();
 if(type==='dragleave'&&e.relatedTarget&&area.contains?.(e.relatedTarget))return;
 if(type==='dragover'&&e.dataTransfer)e.dataTransfer.dropEffect='copy';
 area.classList.toggle('is-dragging',type==='dragenter'||type==='dragover');
 if(type==='drop')try{selectFiles(area.dataset.upload,[...e.dataTransfer.files]);}catch(error){showError(error);}
});

// Inspect a declaration, never run or transform uploaded code.
// Keep import history outside submitted metadata. Removing a file does not make
// previously imported fields an empty first import again.
const packageMetadataDrafts=new WeakSet();
function packageUsageExample(result){
 const text=result.metadata?.usageExample??result.package?.usageExample;
 return typeof text==='string'?text.trim():'';
}
function hasImportedPackageMetadata(d){return !!d&&packageMetadataDrafts.has(d);}
function updatePackageIdentity(){
 const item=runtime.releaseId?getItem(runtime.releaseId):null;if(!item)return null;
 // A platform identity survives replacement ZIPs, manual releases and rollback.
 // Legacy responses without the fixed field use the first recognized release.
 const version=[...(item.versions||[])].filter(v=>v.package?.packageId).sort((a,b)=>a.n-b.n)[0];
 return {toolId:item.id,name:item.name||'',packageId:item.packageId||version?.package.packageId||''};
}
function packageIdentityField(label,value,kind){
 return `<div class="sq-field" data-package-identity-field><span>${label}</span><input type="text" readonly value="${esc(value)}" aria-label="${label}" spellcheck="false"><button type="button" class="sq-link" data-package-copy="${kind}">${icon('copy')} ${label} 복사</button></div>`;
}
function updatePackagePanel(){
 const identity=updatePackageIdentity();if(!identity)return '';
 return `<section class="ws-package" aria-label="업데이트할 도구의 식별 정보"><div class="ws-package-heading">${icon('package')}<strong>${esc(identity.name)} · 기존 도구의 새 버전을 등록합니다.</strong></div><div class="sq-form-grid">${packageIdentityField('도구 ID',String(identity.toolId),'tool')}${identity.packageId?packageIdentityField('플랫폼 packageId',identity.packageId,'package'):'<div class="sq-field"><span>플랫폼 packageId</span><p>처음 정상적으로 읽힌 배포 파일의 식별자를 사용합니다.</p></div>'}</div><p>선택한 도구에 새 배포 번호가 추가됩니다. ${identity.packageId?'도구 ID와 최초 packageId는 유지되며 새 ZIP의 식별자가 달라도 등록할 수 있습니다. ZIP을 수정하거나 다시 압축할 필요가 없습니다.':'배포 정보가 없는 일반 파일도 등록할 수 있습니다.'} 파일명·코드·시작 파일이 바뀌었다면 새 파일에 맞는 설치 안내도 확인해 주세요.</p></section>`;
}
function packageIdentityDifference(d){
 const identity=updatePackageIdentity(),check=d.packageInspection;
 if(!identity?.packageId||d.mode!=='file'||!d.file||check?.state!=='ready'||!check.result?.recognized)return null;
 const received=check.result.package?.packageId;
 return received&&received!==identity.packageId?{...identity,received}:null;
}
async function copyPackageIdentity(button){
 const field=button.closest('[data-package-identity-field]')?.querySelector('input');if(!field?.value)return;
 try{await navigator.clipboard.writeText(field.value);button.textContent='복사 완료';announce('식별자를 복사했습니다.');}
 catch{field.focus();field.select();announce('값을 선택했습니다. Ctrl+C 또는 복사 메뉴로 복사하세요.');}
}
function packagePanel(d){
 const p=d.packageInspection;if(!p)return '';
 if(p.state==='loading')return '<div class="ws-package" role="status"><strong>배포 정보를 확인하고 있습니다.</strong><p>파일을 임시 전송하여 확인합니다. 게시 전에는 보관하지 않습니다.</p></div>';
 if(p.state==='error')return `<div class="ws-package is-error" role="alert"><strong>배포 정보를 읽지 못했습니다.</strong><p>${esc(p.error)}</p><p>입력 항목을 직접 작성하면 그대로 게시할 수 있습니다. 게시 시 기본 파일 검사는 다시 진행합니다.</p><button type="button" class="sq-link" data-package-retry>다시 검사</button></div>`;
 const preview=p.result.skillInstallPreview;
 const manual=runtime.releaseId&&getItem(runtime.releaseId)?.installProfile?.kind==='manual';
 const skillHint=preview&&(p.result.recognized||(d.type==='Skill'&&d.platform==='Claude'))?
  `<p class="ws-skill-preview"><strong>설치 스킬명</strong> <code>${esc(preview.name)}</code><br>${manual?'기존 수동 설치 설정을 유지합니다.':'등록 후 AI SQUARE MCP에서 설치 가능 여부와 위치를 확인하세요.'}</p>`:'';
 if(!p.result.recognized)return `<div class="ws-package"><strong>${p.result.warning?'배포 정보를 읽지 못했습니다':'일반 파일 등록'}</strong><p>${esc(p.result.warning||p.result.notice)}</p><p>이름·유형·설치 안내를 직접 입력하고 게시하세요.</p>${skillHint}</div>`;
 const info=p.result.package;
 const difference=packageIdentityDifference(d);
 const identityNotice=difference?`<div class="ws-package-facts" role="status"><strong>기존 도구의 새 버전으로 연결됩니다.</strong><span>유지할 플랫폼 packageId <b>${esc(difference.packageId)}</b></span><span>새 파일의 원본 packageId <b>${esc(difference.received)}</b></span><small>파일의 식별자가 달라도 게시할 수 있습니다. 원본 ZIP은 그대로 보관합니다.</small></div>`:'';
 return `<div class="ws-package"><div class="ws-package-heading">${icon('file-check-2')}<strong>배포 정보 확인 완료</strong><span class="ws-badge">${esc(info.type)}</span></div><p>${esc(info.name)} · ${esc(info.platform)}</p><small>필수 파일 확인 · 원본 그대로 배포 · 실행 검증 제외</small>${skillHint}${identityNotice}${info.workflow?.steps?.length?`<p>동작 흐름 ${info.workflow.steps.length}단계가 상세 화면에 함께 표시됩니다.</p>`:''}<div class="ws-package-facts"><span>파일의 원본 packageId <b>${esc(info.packageId||'')}</b></span><span>시작 파일 <b>${esc(info.entryPoint)}</b></span><span>필요 환경 <b>${esc(info.requirements.join(' · ')||'별도 기재 없음')}</b></span></div><button type="button" class="sq-link" data-package-apply>${p.applied?'배포 정보 다시 적용':'배포 정보를 입력란에 적용'}</button><small>이름, 소개, 유형과 설치 안내가 바뀝니다. ${packageUsageExample(p.result)?'AI 사용 예시도 파일의 내용으로 바뀝니다. ':''}조직, 업무 분야, 담당자와 조회 권한은 유지됩니다.</small></div>`;
}
function decoratePackageForm(form){
 if(form.id!=='sq-register-form')return;
 const d=runtime.draft;
 if(runtime.step===1){
  form.insertAdjacentHTML('afterbegin',`<section class="ws-package-import" data-upload="artifact" aria-label="배포 파일 첨부"><div class="ws-package-import-main"><span class="ws-package-import-icon">${icon('cloud-upload')}</span><div><strong>배포 파일을 여기에 놓으세요</strong><p>배포 Skill로 만든 파일에서 이름, 설명, AI 사용 예시를 불러옵니다. 일반 파일도 첨부할 수 있어요.</p><small>ZIP, AX 확장, EXE, MSI, PS1, MD / 최대 128MB</small></div><button type="button" class="sq-secondary" data-file-pick="artifact">${icon('plus')} 배포 파일에서 불러오기</button><input type="file" name="artifact" accept=".zip,.axextension,.exe,.msi,.ps1,.md" class="sq-sr" aria-label="배포 파일 선택"></div>${d.file?`<div class="ws-selected-file" aria-live="polite">${icon('file')}<span><strong>${esc(d.file.name)}</strong><small>${fileSize(d.file.size)} / 게시할 때 업로드</small></span><button type="button" class="sq-icon" data-file-remove="artifact" aria-label="선택한 배포 파일 취소">${icon('x')}</button></div>`:''}</section>`);
 }
 if(d.mode==='file'&&d.file){
  const anchor=form.querySelector('[data-upload="artifact"]')||form.querySelector('.ws-package-import');
  if(anchor)anchor.insertAdjacentHTML('afterend',packagePanel(d));
  else form.insertAdjacentHTML('afterbegin',packagePanel(d));
 }
 if(runtime.releaseId)form.insertAdjacentHTML('afterbegin',updatePackagePanel());
}
function applyPackageFields(d,result,applyExample=true){
 if(runtime.publishBusy)return;
 for(const key of ['name','desc','platform','type','environment','changes','guide'])d[key]=result.metadata[key];
 const example=packageUsageExample(result);
 // Older packages do not carry an example. Never erase the author's text.
 if(applyExample&&example)d.usageExample=example;
 d.workflow=result.metadata.workflow||null;
 d.workTags=result.metadata.workTags.join(', ');
 d.mode='file';d.packageInspection.applied=true;d.packageInspection.awaitingConfirmation=false;packageMetadataDrafts.add(d);
}
function packageFormVisible(){return !!$('#sq-register-form')&&$('#sq-dialog')?.open!==false;}
function clearPackageApplyConfirmation(){
 const confirmation=runtime.packageApplyConfirmation;if(!confirmation)return;
 confirmation.packageInspection.awaitingConfirmation=false;
 if(runtime.confirm===confirmation){runtime.confirm=null;const dialog=$('#sq-confirm');if(dialog?.open)dialog.close();}
 runtime.packageApplyConfirmation=null;
}
function confirmPackageReplacement(d,file,check){
 if(runtime.publishBusy||!packageFormVisible())return;
 const apply=()=>{
  check.awaitingConfirmation=false;
  if(runtime.packageApplyConfirmation===apply)runtime.packageApplyConfirmation=null;
  // A stale confirmation must never apply metadata from a different file or draft.
  if(runtime.publishBusy||runtime.draft!==d||d.file!==file||d.mode!=='file'||d.packageInspection!==check||!packageFormVisible())return;
  captureDraft();applyPackageFields(d,check.result);wizard();
 };
 apply.packageInspection=check;check.awaitingConfirmation=true;runtime.packageApplyConfirmation=apply;
 const example=packageUsageExample(check.result);
 ask('신규 파일 내용을 적용하시겠습니까?',
  `이름, 소개, 유형, 설치 안내와 동작 흐름을 새 파일의 내용으로 바꿉니다. ${example?'AI 사용 예시도 아래 내용으로 바꿉니다. ':''}조직, 업무 분야, 담당자와 조회 권한은 유지합니다. 취소하면 선택한 파일은 유지하고 입력한 내용은 바꾸지 않습니다.`,
  apply,'새 파일 내용 적용',`<div class="ws-package-replacement"><span>${icon('file-check-2')} ${esc(file.name)}</span><strong>${esc(check.result.metadata.name)}</strong><p>${esc(check.result.metadata.desc)}</p>${example?`<p><b>AI 사용 예시</b><br>${esc(example)}</p>`:''}</div>`);
}
async function inspectSelectedPackage(file,{replacement=runtime.draft?.packageInspection?.replacement||false}={}){
 const d=runtime.draft;
 if(runtime.publishBusy||!d||d.file!==file)return;
 clearPackageApplyConfirmation();
 const check={state:'loading',replacement};d.packageInspection=check;
 if(packageFormVisible())wizard();
 const body=new FormData();body.append('artifact',file);
 try{
  const result=await requestAPI('/api/packages/inspect','POST',body);
  if(runtime.draft!==d||d.file!==file||d.packageInspection!==check)return;
  // A different mode may have been posted while this file preview was in flight.
  if(runtime.publishBusy){check.state='ready';check.result=result;return;}
  // Keep edits entered while the request was in flight.
  captureDraft();check.state='ready';check.result=result;
  if(result.recognized&&d.mode==='file'&&!replacement&&!runtime.publishAttempt){
   const keepExample=d.usageExample?.trim()||(typeof registrationUsageExampleEdited==='function'&&registrationUsageExampleEdited());
   if(!runtime.releaseId&&!d.name.trim()&&!d.desc.trim())applyPackageFields(d,result,!keepExample);
   else if(!keepExample){
    const example=packageUsageExample(result);
    if(example)d.usageExample=example;
   }
  }
 }catch(error){
  if(runtime.draft!==d||d.file!==file||d.packageInspection!==check)return;
  check.state='error';check.error=error.message;
 }
 if(!runtime.publishBusy&&runtime.draft===d&&packageFormVisible()){
  wizard();
  if(d.mode==='file'&&replacement&&check.state==='ready'&&check.result.recognized)confirmPackageReplacement(d,file,check);
 }
}
function packageBlockingError(d){
 // Wait for an in-flight preview/decision so metadata cannot change after POST.
 // A finished inspection failure remains advisory; manual publication is allowed.
 if(d.mode!=='file'||!d.file)return '';
 if(d.packageInspection?.state==='loading')return '배포 정보를 확인하고 있습니다. 검사가 끝난 뒤 다시 진행해 주세요.';
 if(d.packageInspection?.awaitingConfirmation)return '새 파일의 내용을 적용할지 확인창에서 선택해 주세요.';
 return '';
}
// Cancel, Escape and dismissal all keep current metadata and release the decision
// guard. Ignore a delayed close event if the same dialog has already reopened.
root.addEventListener('click',e=>{if(e.target.closest('[data-action="cancel-confirm"]'))clearPackageApplyConfirmation();},true);
$('#sq-confirm')?.addEventListener?.('cancel',()=>clearPackageApplyConfirmation());
$('#sq-confirm')?.addEventListener?.('close',()=>{if(!$('#sq-confirm').open)clearPackageApplyConfirmation();});
root.addEventListener('click',e=>{
 const copy=e.target.closest('[data-package-copy]');if(copy){e.preventDefault();copyPackageIdentity(copy);return;}
 if(e.target.closest('[data-package-retry]')){e.preventDefault();if(runtime.publishBusy)return;captureDraft();inspectSelectedPackage(runtime.draft.file);}
 if(e.target.closest('[data-package-apply]')){e.preventDefault();if(runtime.publishBusy)return;captureDraft();applyPackageFields(runtime.draft,runtime.draft.packageInspection.result);wizard();}
});
function deploymentLinks(x,tab){
 const versions=tab==='versions'?x.versions.filter(v=>v.deploymentUrl):x.versions.filter(v=>v.n===x.active&&v.deploymentUrl);
 if(!versions.length||!['connect','versions'].includes(tab))return;
 $('#sq-dialog-body').insertAdjacentHTML('beforeend',`<section class="ws-package"><strong>배포 정보</strong><p>파일은 원본 그대로 제공됩니다. 아래 JSON에는 도구 ID·배포 번호·필수 파일·버전 확인 주소가 연결되어 있습니다.</p>${versions.map(v=>`<a class="sq-link" href="${esc(v.deploymentUrl)}" download>v${v.n} 배포 정보 JSON 받기</a>`).join(' ')}<small>이 정보만으로 PC 설치나 실행 시 버전 확인 코드가 자동 적용되지는 않습니다.</small></section>`);
}

// Commands are shown and copied only. The web server never executes them.
function commandFields(d){
 return `<section class="ws-command-fields"><div class="sq-callout"><strong>파일 없이 명령어로 설치하는 도구</strong><br>지원하는 범위에 실제 명령어를 적어주세요. 비워 둔 범위는 ‘지원 안 함’으로 표시됩니다. 사용자는 범위를 직접 선택한 다음 명령어를 복사합니다. 토큰·비밀번호는 넣지 마세요.</div><div class="sq-form-grid"><label class="sq-field"><span>현재 디렉토리 · 프로젝트</span><small>사용자가 사용할 프로젝트 폴더에서 실행하는 명령어</small><textarea name="commandProject" maxlength="8000" spellcheck="false" placeholder="해당 도구가 지원하는 프로젝트 설치 명령어">${esc(d.commandProject||'')}</textarea></label><label class="sq-field"><span>전역 · 내 계정</span><small>현재 사용자 계정의 여러 프로젝트에서 사용하는 명령어</small><textarea name="commandUser" maxlength="8000" spellcheck="false" placeholder="해당 도구가 지원하는 사용자 범위 설치 명령어">${esc(d.commandUser||'')}</textarea></label></div></section>`;
}
function commandScopePanel(x,v){
 return `<section class="ws-command-install" data-command-tool="${x.id}" data-command-version="${v?.n}"><h3>어디에 설치할까요?</h3><p class="sq-note">범위를 먼저 선택하세요. 현재 디렉토리는 터미널에서 열어 둔 프로젝트 폴더, 전역은 내 계정 기준입니다.</p><div class="ws-scope-grid">${[['project','folder','현재 디렉토리','이 프로젝트에서 사용'],['user','user','전역 · 내 계정','여러 프로젝트에서 사용']].map(([scope,ic,title,desc])=>`<button type="button" class="ws-scope-choice" data-action="choose-command-scope" data-scope="${scope}" aria-pressed="false" ${v?.commands?.[scope]?'':'disabled'}>${icon(ic)}<strong>${title}</strong><small>${v?.commands?.[scope]?desc:'등록자가 지원하지 않은 범위'}</small></button>`).join('')}</div><div class="ws-command-result" hidden><p data-command-hint class="sq-note"></p><pre tabindex="0"><code data-command-text></code></pre>${button('copy-install-command','명령어 복사','sq-primary','type="button"')}<p class="sq-note">복사 후 안내된 터미널에서 직접 실행하세요. 웹에서 실행하지 않습니다. 실제 적용 범위는 등록자가 제공한 명령어를 확인하세요.</p></div></section>`;
}
async function selectedCommand(panel,scope){
 const x=await requestAPI(`/api/tools/${panel.dataset.commandTool}`);
 const v=x.versions.find(v=>v.n===Number(panel.dataset.commandVersion));
 if(!v||v.deleted||v.withdrawn||!v.commands?.[scope])throw Error('사용할 수 없는 명령어입니다. 권한·배포 상태를 확인하세요.');
 return v.commands[scope];
}
actions['choose-command-scope']=async b=>{
 const panel=b.closest('[data-command-tool]'),scope=b.dataset.scope,token=Symbol();
 panel._scopeRequest=token;delete panel.dataset.selectedScope;
 panel.querySelector('.ws-command-result').hidden=true;
 panel.querySelectorAll('[data-scope]').forEach(el=>el.setAttribute('aria-pressed','false'));
 const command=await selectedCommand(panel,scope);
 if(!panel.isConnected||panel._scopeRequest!==token)return;
 panel.dataset.selectedScope=scope;
 panel.querySelectorAll('[data-scope]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.scope===scope)));
 panel.querySelector('[data-command-text]').textContent=command;
 panel.querySelector('[data-command-hint]').textContent=scope==='project'?'먼저 터미널에서 설치할 프로젝트 폴더로 이동하세요.':'내 사용자 계정의 설정에 적용됩니다. 다른 프로젝트에서도 영향을 받을 수 있습니다.';
 panel.querySelector('.ws-command-result').hidden=false;
};
actions['copy-install-command']=async b=>{
 const panel=b.closest('[data-command-tool]');
 if(!panel.dataset.selectedScope)throw Error('설치 범위를 먼저 선택하세요.');
 const scope=panel.dataset.selectedScope,token=panel._scopeRequest,command=await selectedCommand(panel,scope);
 if(!panel.isConnected||panel._scopeRequest!==token||panel.dataset.selectedScope!==scope)return;
 try{await navigator.clipboard.writeText(command);announce('선택한 범위의 명령어를 복사했습니다.');b.textContent='복사 완료';}
 catch{throw Error('브라우저에서 자동 복사를 허용하지 않습니다. 표시된 명령어를 선택하여 복사하세요.');}
};

function storageSize(bytes){return bytes==null?'확인 불가':bytes>=1073741824?`${(bytes/1073741824).toFixed(2)} GB`:`${(bytes/1048576).toFixed(1)} MB`;}
async function fetchStorageCapacity(){
 const token=runtime.storageToken=(runtime.storageToken||0)+1;let result;
 try{result=await requestAPI('/api/storage/limits');}catch(error){if(token!==runtime.storageToken)return false;throw error;}
 if(token!==runtime.storageToken)return false;
 server.storage={...server.storage,...result.storage};return true;
}
function storageCapacityPanel(){
 const s=server.storage||{},dummy=server.dataMode==='dummy',auto=s.mode==='auto';
 const pct=s.quota>0?Math.min(100,s.used/s.quota*100):0;
 return `<div class="ws-panel-head"><div><h2>파일을 위한 여유 공간</h2><p>배포 파일·요청 첨부의 사용량과 서버 디스크 상태를 함께 확인하세요.</p></div><div class="sq-row-actions">${button('storage-refresh',icon('refresh-cw')+' 새로고침','sq-secondary')}${button('storage-dialog','이전 버전 정리','sq-primary')}</div></div><div class="ws-capacity-cards"><article><span>${icon('package')} 플랫폼 파일</span><strong>${storageSize(s.used)}</strong><small>이전 버전·첨부파일 포함</small></article><article><span>${icon('hard-drive')} 디스크 남은 공간</span><strong>${storageSize(s.diskFree)}</strong><small>전체 ${storageSize(s.diskTotal)} 중 사용 가능한 공간</small></article><article><span>${icon('upload-cloud')} 현재 추가 저장 가능</span><strong>${storageSize(s.available)}</strong><small>한도와 확보할 여유 공간을 모두 반영</small></article></div><div class="ws-capacity-meter"><div><strong>${auto?'자동 계산한 현재 플랫폼 한도':'플랫폼 파일 저장 한도'}</strong><span>${storageSize(s.used)} / ${storageSize(s.quota)}</span></div><div class="ws-capacity-track" role="meter" aria-label="플랫폼 저장 한도 대비 사용량" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct.toFixed(1)}"><span style="width:${pct}%"></span></div></div>${!s.diskKnown?'<p class="ws-capacity-warning" role="status">디스크 용량을 확인할 수 없습니다. 서버 저장소 연결·권한을 확인하세요. 확인 전에는 파일 업로드를 허용하지 않습니다.</p>':s.overLimit?'<p class="ws-capacity-warning" role="status">저장 한도 또는 여유 공간 기준에 도달했습니다. 기존 파일은 유지되며 새 파일 업로드가 제한됩니다.</p>':''}<form id="sq-capacity-form" data-revision="${s.limitRevision||0}"><fieldset ${dummy?'disabled':''}><legend>저장 한도 설정</legend><div class="ws-capacity-choices"><label><input type="radio" name="mode" value="manual" ${!auto?'checked':''}><span><strong>직접 지정</strong><small>이 플랫폼에 사용할 최대 용량을 정합니다.</small></span></label><label><input type="radio" name="mode" value="auto" ${auto?'checked':''}><span><strong>서버 여유 공간에 맞추기</strong><small>다른 프로그램의 사용량이 바뀌면 함께 계산합니다.</small></span></label></div><div class="sq-form-grid"><label class="sq-field"><span>플랫폼 최대 용량 (GB)</span><input name="quotaGB" type="number" min="0.001" max="1048576" step="any" value="${(s.configuredQuota||s.quota||5*1073741824)/1073741824}" ${auto?'disabled':''} required><small>직접 지정할 때 적용합니다. GB는 1,024 MB 기준입니다.</small></label><label class="sq-field"><span>서버에 남겨둘 여유 공간 (GB)</span><input name="reserveGB" type="number" min="0" max="1048576" step="any" value="${(s.reserve??1073741824)/1073741824}" required><small>예: 10을 입력하면 디스크에 최소 10GB를 남깁니다.</small></label></div><p class="sq-note" id="ws-capacity-rule">${auto?'자동 계산: 현재 플랫폼 파일 사용량 + 디스크 남은 공간 − 남겨둘 여유 공간':'추가 저장 가능량은 설정한 한도와 실제 디스크 여유 공간 중 작은 쪽을 따릅니다.'}</p><p class="sq-note">설정은 저장 즉시 다음 업로드부터 적용됩니다. 사용량보다 낮게 설정해도 기존 파일은 지우지 않습니다.</p><div class="sq-actions"><button class="sq-primary" type="submit">한도 저장</button></div></fieldset><p id="ws-capacity-message" role="status" aria-live="polite"></p></form><div class="ws-capacity-foot"><p>${dummy?'샘플 용량입니다. 실제 서버를 조회하지 않으며 설정을 저장할 수 없습니다.':`확인 시각 ${s.checkedAt?new Date(s.checkedAt*1000).toLocaleTimeString('ko-KR'):''} · ${s.source==='admin'?'관리자가 저장한 설정':'설정 파일의 기본값'}`}</p><p>디스크 용량은 파일 저장 폴더가 있는 드라이브·마운트 기준입니다. 서버 전체의 다른 드라이브나 원격 MongoDB 저장 공간은 포함하지 않습니다. 용량 계산만으로 기존 파일을 자동 삭제하지 않습니다.</p></div>`;
}
actions['storage-refresh']=async()=>{await fetchStorageCapacity();renderWorkspace();};
root.addEventListener('change',e=>{
 if(!e.target.matches('#sq-capacity-form [name=mode]'))return;
 const form=e.target.form,auto=e.target.value==='auto';
 form.elements.quotaGB.disabled=auto;
 form.querySelector('#ws-capacity-rule').textContent=auto?'자동 계산: 현재 플랫폼 파일 사용량 + 디스크 남은 공간 − 남겨둘 여유 공간':'추가 저장 가능량은 설정한 한도와 실제 디스크 여유 공간 중 작은 쪽을 따릅니다.';
});
root.addEventListener('submit',e=>{
 const form=e.target;if(form.id!=='sq-capacity-form')return;
 e.preventDefault();e.stopImmediatePropagation();if(form.dataset.busy)return;
 const message=form.querySelector('#ws-capacity-message'),quota=Number(form.elements.quotaGB.value),reserve=Number(form.elements.reserveGB.value);
 const quotaBytes=Math.round(quota*1073741824),reserveBytes=Math.round(reserve*1073741824);
 if(!Number.isFinite(quota)||!Number.isFinite(reserve)||quotaBytes<1048576||reserve<0){showError({message:'한도는 최소 1MB, 여유 공간은 0 이상으로 입력하세요.'},message);return;}
 form.dataset.busy='true';const button=form.querySelector('[type=submit]');button.disabled=true;message.setAttribute('role','status');message.setAttribute('aria-live','polite');message.textContent='저장하고 있습니다.';
 return requestAPI('/api/storage/limits','PUT',{mode:form.elements.mode.value,quotaBytes,reserveBytes,expectedRevision:Number(form.dataset.revision)})
 .then(result=>{
  // A bootstrap started before this save must not restore an older policy/revision.
  runtime.refreshToken=(runtime.refreshToken||0)+1;
  runtime.storageToken=(runtime.storageToken||0)+1;
  server.storage={...server.storage,...result.storage};form.dataset.revision=String(server.storage.limitRevision);
  renderWorkspace();
  const status=$('#ws-capacity-message');if(status){status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.textContent=result.pending?'한도 설정은 저장되었습니다. 이력은 다음 조회 시 동기화됩니다.':'저장했습니다. 기존 파일은 그대로 유지됩니다.';}
 })
 .catch(error=>{showError(error,$('#ws-capacity-message'));})
 .finally(()=>{delete form.dataset.busy;button.disabled=false;});
},true);

// People, connection entry and declared workflows share the existing page shell.
let peopleRanks=null,peopleRanksError='',peopleRanksLoading=false,peopleLoadSerial=0,profileSignature='';
const baseRankItems=rankItems,baseRankRow=rankRowHTML,baseRenderRanks=renderRanks;
const basePeopleRender=render,basePeopleRefresh=refresh;
const peopleModes=$('.sq-rank-modes');
peopleModes.setAttribute('aria-label','도구·구성원 순위');
peopleModes.insertAdjacentHTML('beforeend',button('rank-mode','함께 만드는 사람들','','type="button" data-mode="people" aria-pressed="false"'));
$('.sq-chart-controls').insertAdjacentHTML('beforeend','<span id="sq-my-rank" class="sq-my-rank" hidden></span>');
$('#sq-session').classList.add('sq-profile');
$('#sq-session').insertAdjacentHTML('afterend',`<a id="sq-connection-key" class="sq-quiet sq-key-link" href="/local-access" aria-label="내 연결 KEY 발급·관리" title="연결 KEY 발급·관리">${icon('key-round')}</a>`);
// Equal hitboxes and one shared gap keep all personal action icons evenly spaced.
const headerIconGroup=document.createElement('div');
headerIconGroup.className='sq-header-icon-group';
headerIconGroup.setAttribute('role','group');headerIconGroup.setAttribute('aria-label','개인 도구');
$('#sq-session').after(headerIconGroup);
headerIconGroup.append($('.ws-bell'),$('#sq-connection-key'),...$$('.sq-header-actions>[data-action="fullscreen"],.sq-header-actions>[data-action="logout"]'));
$('#sq-connection-key').addEventListener('click',event=>{
 if(server.dataMode==='dummy'){
  event.preventDefault();openModal('나의 연결 KEY','개인 연결',`<div class="sq-detail-hero"><h3>내 사번으로, 안전하게 연결.</h3><p>실제 데이터 모드에서 연결 KEY를 발급할 수 있습니다. 사번당 활성 키는 하나이며 재발급하면 이전 키는 즉시 사용할 수 없습니다.</p></div>`);
 }
});
root.addEventListener('error',event=>{
 if(event.target.matches?.('.sq-profile-photo,.sq-person-photo')){event.target.hidden=true;event.target.dataset.photoFailedAt=String(Date.now());delete event.target.dataset.photoRetrying;event.target.closest('.sq-profile-avatar,.sq-person-avatar')?.classList.add('is-fallback');}
},true);
root.addEventListener('load',event=>{
 if(event.target.matches?.('.sq-profile-photo,.sq-person-photo')){event.target.hidden=false;delete event.target.dataset.photoFailedAt;delete event.target.dataset.photoRetrying;event.target.closest('.sq-profile-avatar,.sq-person-avatar')?.classList.remove('is-fallback');}
},true);
function retryFailedProfilePhoto(photo){
 const image=$('#sq-session .sq-profile-photo');
 // The server caches failures for 30 seconds. Retry only after a successful
 // app refresh, never from a timer or ordinary rank/card rendering.
 if(!photo||!image?.hidden||image.dataset.photoRetrying||!image.dataset.photoFailedAt)return;
 const failedAt=Number(image.dataset.photoFailedAt);
 if(!Number.isFinite(failedAt)||Date.now()-failedAt<31000)return;
 image.dataset.photoRetrying='true';image.src=`${photo}?retry=${Date.now()}`;
}
function renderProfile(retryFailedPhoto=false){
 const u=server.user||{},name=u.emp_name||u.name||'사용자',org=u.dept||u.org||'공통';
 const photo=server.dataMode!=='dummy'&&u.photoUrl==='/api/me/photo'?u.photoUrl:'';
 const signature=JSON.stringify([u.id,name,org,photo]);
 // Base refresh writes the session label, so rebuild only if that text replaced the profile.
 if(signature===profileSignature&&$('#sq-session .sq-profile-name')){if(retryFailedPhoto)retryFailedProfilePhoto(photo);return;}
 profileSignature=signature;
 $('#sq-session').innerHTML=`<span class="sq-profile-copy"><strong class="sq-profile-name" title="${esc(name)}">${esc(name)}${/\bTL$/.test(name)?'':' <span>TL</span>'}</strong><small title="${esc(org)}">${esc(org)}</small></span><span class="sq-profile-avatar"><span aria-hidden="true">${esc([...name][0]||'?')}</span>${photo?`<img class="sq-profile-photo" src="${photo}" width="34" height="34" alt="" referrerpolicy="no-referrer">`:''}</span>`;
 $('#sq-session').setAttribute('aria-label',`${name} · ${org}`);
}
async function loadPeopleRanks(){
 const serial=++peopleLoadSerial;peopleRanksLoading=true;peopleRanksError='';
 try{const result=await requestAPI('/api/people/ranking');if(serial===peopleLoadSerial)peopleRanks=result;}
 catch(error){if(serial===peopleLoadSerial){peopleRanks=null;peopleRanksError=error.message;}}
 finally{if(serial===peopleLoadSerial)peopleRanksLoading=false;}
}
rankItems=function(){return state.rankMode==='people'?(peopleRanks?.items||[]):baseRankItems();};
rankRowHTML=function(row,rank){
 if(state.rankMode!=='people')return baseRankRow(row,rank);
 const name=row.name||'구성원',dept=row.org||'공통';
 const photo=server.dataMode!=='dummy'&&/^\/api\/people\/[0-9]{1,20}\/photo$/.test(row.photoUrl||'')?row.photoUrl:'';
 return `<div class="sq-rank-row sq-person-rank${row.isMe?' is-me':''}" data-rank="${rank}"><span class="sq-rank-number">${rank}</span><div class="sq-person-info"><div class="sq-person-identity"><span class="sq-person-dept" title="${esc(dept)}">${esc(dept)}</span><span class="sq-person-name-group"><strong class="sq-person-name" title="${esc(name)}">${esc(name)}</strong>${row.isMe?'<span class="sq-me-badge">나</span>':''}<span class="sq-person-avatar" aria-hidden="true"><span>${esc([...name][0]||'?')}</span>${photo?`<img class="sq-person-photo" src="${photo}" width="28" height="28" alt="" referrerpolicy="no-referrer">`:''}</span></span></div><span class="sq-person-counts"><span title="등록한 도구">${icon('package')}${num(row.registered)}</span><span title="받은 좋아요">${icon('heart')}${num(row.likes)}</span><span title="다운로드 수">${icon('arrow-down-to-line')}${num(row.downloads)}</span></span></div><span class="sq-person-score"><strong>${num(row.score)}</strong><small>점</small></span></div>`;
};
renderRanks=function(){
 baseRenderRanks();const isPeople=state.rankMode==='people';
 $('.sq-chart').dataset.rankType=isPeople?'people':'tools';
 $('#sq-chart-title').textContent=isPeople?'함께 만드는 사람들':'동료들이 많이 찾는 도구';
 $('.sq-chart-labels>span:last-child').textContent=isPeople?'공유 기여도':'좋아요 · 다운로드';
 const me=$('#sq-my-rank');me.hidden=!isPeople;
 if(!isPeople)return;
 $('#sq-rank-range').textContent='함께 만드는 사람들';$('#sq-rank-period').textContent='전체 기간 · 공유 기여도';
 const own=peopleRanks?.me;me.textContent=own?.rank?`내 순위 ${num(own.rank)}위 · ${num(own.score)}점`:'도구를 공유하고 함께 성장해요';
 if(peopleRanks?.asOf)$('#sq-chart-time').textContent=new Date(peopleRanks.asOf*1000).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'});
 if(peopleRanksLoading&&!peopleRanks)$('#sq-rank-list').innerHTML='<div class="sq-empty" role="status">공유 기여도를 집계하고 있어요.</div>';
 else if(peopleRanksError)$('#sq-rank-list').innerHTML=`<div class="sq-empty" role="status"><p>${esc(peopleRanksError)}</p>${button('rank-retry','다시 불러오기','sq-link')}</div>`;
 else if(!peopleRanks?.items?.length)$('#sq-rank-list').innerHTML='<div class="sq-empty">첫 번째 도구를 공유하고<br>함께 성장해요.</div>';
};
render=function(){basePeopleRender();renderProfile();};
refresh=async function(){
 if(state.rankMode==='people')await loadPeopleRanks();
 const refreshed=await basePeopleRefresh();
 if(refreshed!==false)renderProfile(true);
 return refreshed;
};
actions['rank-mode']=async b=>{
 const mode=b.dataset.mode;if(!['recent','total','people'].includes(mode)||mode===state.rankMode)return;
 runtime.token++;runtime.busy=false;stopAuto();state.rankMode=mode;state.rankPage=0;
 if(mode==='people'){
  const pending=loadPeopleRanks();render();await pending;
  if(state.rankMode==='people')render();
 }else render();
};
actions['rank-retry']=async()=>{const pending=loadPeopleRanks();render();await pending;render();};
actions['rank-info']=()=>{
 const people=state.rankMode==='people';
 const weights=peopleRanks?.weights||{registered:5,likes:2,downloads:1};
 const score=(label,weight,symbol,unit)=>`<div class="sq-score-tile"><span class="sq-score-symbol" aria-hidden="true">${icon(symbol)}</span><span class="sq-score-label">${label}</span><strong>${esc(weight)}<small>점</small></strong><span class="sq-score-unit">${unit}</span></div>`;
 const rule=(title,copy)=>`<li><span aria-hidden="true">${icon('check')}</span><div><strong>${title}</strong><p>${copy}</p></div></li>`;
 const formula=people?score('등록한 도구',weights.registered,'package','도구 1개당')+score('받은 좋아요',weights.likes,'heart','좋아요 1개당')+score('다운로드 수',weights.downloads,'arrow-down-to-line','사용자·도구당 최초 1회'):score('좋아요',2,'heart','한 사람·한 도구당')+score('다운로드',1,'arrow-down-to-line','사용자·도구당 최초 1회');
 const periods=people?'<div class="sq-ranking-period-note">전체 기간에 쌓인 공유 활동을 합산합니다.</div>':`<div class="sq-ranking-periods" aria-label="집계 기간 안내"><div${state.rankMode==='recent'?' class="is-current"':''}><strong>실시간</strong><span>집계 시각부터 최근 7일</span></div><div${state.rankMode==='total'?' class="is-current"':''}><strong>누적</strong><span>전체 기간</span></div></div>`;
 const rules=people?rule('버전이 늘어도, 도구는 한 번만','등록한 도구 수와 동료들이 보낸 좋아요, 다운로드 수를 더합니다.')+rule('반복 활동은 추가 점수 없이','본인 도구에 대한 반응, 반복 다운로드와 업데이트는 제외합니다.')+rule('도구를 삭제해도 기여는 그대로','휴지통에 있는 도구도 합산하며, 영구 삭제한 도구는 삭제 시점의 점수를 보관합니다.'):rule('좋아요는 한 번씩 반영','취소하면 점수가 빠지고, 다시 눌러도 최초 좋아요 날짜를 유지합니다.')+rule('처음 받은 다운로드만 반영','같은 사람이 같은 도구를 다시 받거나 업데이트해도 점수가 늘지 않습니다.');
 const details=people?`<li>조회 승인이 필요한 도구의 개별 정보는 이 화면에 표시하지 않습니다. 내 도구별 점수는 등록 관리의 내 기여도에서 확인할 수 있습니다.</li><li>사용 중인 도구의 취소한 좋아요와 비활성 사용자는 반영하지 않습니다. 이 기능 적용 전에 영구 삭제된 도구는 기록이 없어 복구할 수 없습니다.</li><li>${esc(peopleRanks?.tieBreak||'동점이면 등록 도구 수 → 받은 좋아요 수 → 다운로드 수 → 사번 순으로 정렬합니다.')}</li>`:'<li>실시간 다운로드 점수에는 전체 기간 최초 수신일이 최근 7일인 경우만 반영합니다. URL 클릭은 다운로드 점수에 포함하지 않습니다.</li><li>동점이면 해당 기간의 다운로드 수 → 좋아요 수 → 최근 도구 등록일 순입니다. 순위에 표시된 활동 수도 선택한 기간 기준입니다.</li><li>접속·새로고침·좋아요·다운로드 후 재집계합니다. 5초마다 1–5위와 6–10위를 전환하는 애니메이션은 재집계와 별개입니다.</li><li>다운로드 수는 서버의 파일 응답 기준이며 PC 설치 완료 수가 아닙니다.</li>';
 openModal(people?'함께 만드는 사람들 · 집계 기준':'동료들이 많이 찾는 도구 · 집계 기준','순위 안내',`<section class="sq-ranking-guide"><p class="sq-ranking-intro">${people?'도구를 나눈 동료들을 소개합니다. 등록한 도구와 동료들의 반응을 바탕으로 공유 기여도 상위 10명을 보여드립니다.':'동료들의 좋아요와 다운로드를 모아 상위 10개 도구를 보여드립니다. 최근의 관심은 실시간으로, 꾸준한 이용은 누적으로 살펴보세요.'}</p><div class="sq-score-grid${people?' sq-score-grid-three':''}">${formula}</div>${periods}<div class="sq-ranking-rules"><h3>이렇게 반영해요</h3><ul>${rules}</ul></div><details class="sq-ranking-details"><summary>세부 집계 기준<span aria-hidden="true">${icon('chevron-down')}</span></summary><ul>${details}</ul></details><footer class="sq-ranking-footer"><span>${icon('refresh-cw')} 최신 활동으로 다시 확인할 수 있어요.</span>${button('rank-refresh','집계 새로고침','sq-secondary')}</footer></section>`);
};
function workflowDiagram(workflow){
 const steps=Array.isArray(workflow?.steps)?workflow.steps.slice(0,8):[];
 if(!steps.length)return '';
 return `<details class="sq-workflow" aria-labelledby="sq-workflow-title"><summary class="sq-workflow-heading"><span class="sq-workflow-heading-copy"><span class="sq-workflow-eyebrow" lang="en">HOW IT WORKS</span><strong id="sq-workflow-title">이렇게 동작해요.</strong></span><span class="sq-workflow-toggle"><span class="sq-workflow-count">${steps.length}단계</span><span class="sq-workflow-expand">펼치기</span><span class="sq-workflow-collapse">접기</span><span class="sq-workflow-chevron" aria-hidden="true">${icon('chevron-down')}</span></span></summary><div class="sq-workflow-body"><ol class="sq-workflow-steps" aria-label="동작 순서">${steps.map((step,i)=>`<li><span class="sq-workflow-number" aria-hidden="true">${String(i+1).padStart(2,'0')}</span><div class="sq-workflow-step"><strong>${esc(step.title)}</strong>${step.description?`<p>${esc(step.description)}</p>`:''}</div></li>`).join('')}</ol><p class="sq-note"><span class="sq-workflow-source">배포 정보 기반</span>등록자가 정리한 동작 순서입니다. 실제 실행 상태를 표시하지 않습니다.</p></div></details>`;
}
const basePeopleDetail=detail;
detail=async function(id,tab='intro'){
 const rendered=await basePeopleDetail(id,tab);
 if(!rendered||tab!=='intro'||!$('#sq-dialog').open||runtime.detailId!==+id||runtime.detailTab!=='intro')return;
 const x=getItem(id);if(x?.access!=='approved')return;
 $('#sq-workflow-title')?.closest('.sq-workflow').remove();
 const diagram=workflowDiagram(x.workflow);
 if(diagram){const anchor=$('#sq-dialog-body .sq-detail-hero');anchor?.insertAdjacentHTML('afterend',diagram);mountIcons();}
};

// Administrator-published downloads are kept separate from community tool rankings.
const axCategories={workspace:'AX Workspace',plugin:'확장 프로그램',integration:'연동 도구'};
function axCategory(value){return Object.keys(axCategories).includes(value)?value:'integration';}
function axNextRelease(item){return item?(Number.isSafeInteger(item.release)&&item.release>0?item.release:1)+1:1;}
let axFiles=[],axFilter='all',axFile=null,axLoadToken=0,axUploadBusy=false,axMaxFileBytes=128*1048576-65536;
let axVersionTarget=null,axHighlightId=null,axMutationToken=0,axCatalogGeneration=0,axSubscriptionRead=null,axSubscriptionCheckedAt=0,axDownloadTimer=null;
const axSubscriptionBusy=new Set();
// A KEY-page link can open this catalog after the first completed bootstrap.
// The existing navigation/dialog generation preserves any choice made while it loads.
const axInitialViews=new URLSearchParams(typeof location==='undefined'?'':location.search).getAll('view');
const axInitialNavigationToken=runtime.detailLoadToken,baseAxRefresh=refresh;
let axInitialViewPending=axInitialViews.length===1&&axInitialViews[0]==='ax';
refresh=async function(){
 const result=await baseAxRefresh();
 // authMode is supplied by a completed bootstrap, including read-only dummy mode.
 if(axInitialViewPending&&server.authMode){
  axInitialViewPending=false;
  if(runtime.detailLoadToken===axInitialNavigationToken)await actions['ax-workspace']();
 }
 return result;
};
async function loadAxWorkspace(){
 const token=++axLoadToken,mutation=axMutationToken,result=await requestAPI('/api/ax-workspace');
 if(token!==axLoadToken||mutation!==axMutationToken)return false;
 axFiles=result.files.map(row=>axSubscriptionBusy.has(row.id)?{...row,subscribed:axFiles.find(x=>x.id===row.id)?.subscribed===true}:row);axCatalogGeneration++;
 if(Number.isSafeInteger(result.maxFileBytes)&&result.maxFileBytes>=0)axMaxFileBytes=result.maxFileBytes;return true;
}
function axSubscriptionLabel(row){return icon(row.subscribed?'bell-ring':'bell')+(row.subscribed?' 업데이트 알림 켜짐':' 업데이트 알림 꺼짐');}
function updateAxSubscriptionControls(){
 if(state.route!=='ax')return;
 $$('[data-action="ax-subscription"]').forEach(b=>{const row=axFiles.find(x=>x.id===b.dataset.id);if(!row)return;b.disabled=axSubscriptionBusy.has(row.id);b.setAttribute('aria-pressed',String(row.subscribed===true));b.setAttribute('aria-label',row.name+' 업데이트 알림 '+(row.subscribed?'끄기':'켜기'));b.innerHTML=axSubscriptionLabel(row);});mountIcons();
}
async function toggleAxSubscription(id){
 const row=axFiles.find(x=>x.id===id);if(!row||axSubscriptionBusy.has(id))return;
 const token=runtime.detailLoadToken;axSubscriptionBusy.add(id);axMutationToken++;updateAxSubscriptionControls();
 try{const result=await requestAPI(`/api/ax-workspace/${encodeURIComponent(id)}/subscription`,'PUT',{enabled:row.subscribed!==true});
  if(typeof result.subscribed!=='boolean')throw Error('알림 설정 응답을 확인하지 못했습니다. 목록을 다시 열어 현재 상태를 확인해 주세요.');
  const current=axFiles.find(x=>x.id===id);if(current)current.subscribed=result.subscribed;
 }catch(error){if(token===runtime.detailLoadToken&&state.route==='ax')throw error;}
 finally{axMutationToken++;axSubscriptionBusy.delete(id);updateAxSubscriptionControls();}
}
async function refreshAxSubscriptions(force=false){
 if(state.route!=='ax'||document.hidden||$('#sq-dialog').open||axSubscriptionBusy.size||axSubscriptionRead||(!force&&Date.now()-axSubscriptionCheckedAt<5000))return;
 const token=runtime.detailLoadToken,generation=axCatalogGeneration,mutation=axMutationToken;
 const pending=(async()=>{const result=await requestAPI('/api/ax-workspace');
  if(token!==runtime.detailLoadToken||state.route!=='ax'||generation!==axCatalogGeneration||mutation!==axMutationToken)return;
  let changed=false;for(const row of result.files||[]){const current=axFiles.find(x=>x.id===row.id);if(current&&typeof row.subscribed==='boolean'&&current.subscribed!==row.subscribed){current.subscribed=row.subscribed;changed=true;}}
  axSubscriptionCheckedAt=Date.now();if(changed)updateAxSubscriptionControls();
 })();axSubscriptionRead=pending;try{await pending;}finally{if(axSubscriptionRead===pending)axSubscriptionRead=null;}
}
function focusAxWorkspaceFile(){
 if(!axHighlightId||state.route!=='ax')return;
 const card=$$('[data-ax-card]').find(x=>x.dataset.axCard===axHighlightId);if(card){card.focus({preventScroll:true});card.scrollIntoView({block:'center',behavior:'auto'});}
}
async function showAxWorkspace(id=null){
 axHighlightId=id===null?null:String(id);if(id!==null)axFilter='all';
 closeModal();navigate('ax');const token=runtime.detailLoadToken;
 try{await loadAxWorkspace();if(token===runtime.detailLoadToken&&state.route==='ax'){renderAxWorkspace();focusAxWorkspaceFile();}}
 catch(error){if(token===runtime.detailLoadToken&&state.route==='ax')throw error;}
}
function openAxWorkspaceFile(id){return showAxWorkspace(id);}
function renderAxWorkspace(){
 const admin=server.user.role==='admin',rows=axFiles.filter(x=>axFilter==='all'||axCategory(x.category)===axFilter);
 workspace.innerHTML=`<div class="ws-ax-intro"><span class="ws-ax-symbol">${icon('monitor-down')}</span><div><h2>설치부터 연결까지, 한곳에서.</h2><p>관리자가 등록한 AX Workspace 설치 파일과 확장 프로그램·연동 도구를 찾아보세요.</p></div>${admin?button('ax-register',icon('plus')+' 파일 등록','sq-primary'):''}</div><div class="ws-board-head"><div class="ws-segment ws-ax-filters">${Object.entries({all:'전체',...axCategories}).map(([key,label])=>button('ax-filter',label,'',`data-category="${key}" aria-pressed="${axFilter===key}"`)).join('')}</div><span class="ws-ax-count">${rows.length}개 파일</span></div><div class="ws-ax-grid">${rows.map(x=>`<article class="ws-ax-card${axHighlightId===String(x.id)?' is-highlighted':''}" data-ax-card="${esc(x.id)}" tabindex="-1"><div class="ws-ax-card-top"><span class="ws-ax-symbol">${icon(x.category==='workspace'?'monitor-down':x.category==='plugin'?'blocks':'cable')}</span>${badge(axCategories[axCategory(x.category)])}</div><h2 title="${esc(x.name)}">${esc(x.name)}</h2><p title="${esc(x.description)}">${esc(x.description)}</p><div class="ws-ax-file"><strong title="${esc(x.fileName)}">${esc(x.fileName)}</strong><span>${esc(x.version?'v'+x.version:'버전 미입력')} · ${fileSize(x.size)}</span></div><div class="ws-ax-card-footer"><small>${dated(x.updated||x.created)} ${x.release>1?'업데이트':'등록'}</small><a class="sq-primary" href="${esc(x.downloadUrl)}" data-ax-download="${esc(x.id)}" download aria-label="${esc(x.name)} 다운로드">${icon('download')} 다운로드</a></div><div class="ws-ax-card-actions">${button('ax-subscription',axSubscriptionLabel(x),'ws-ax-subscription',`data-id="${esc(x.id)}" aria-pressed="${x.subscribed===true}" aria-label="${esc(x.name)} 업데이트 알림 ${x.subscribed?'끄기':'켜기'}" ${axSubscriptionBusy.has(x.id)?'disabled':''}`)}${admin?button('ax-version','새 버전 등록','sq-link',`data-id="${esc(x.id)}"`):''}</div></article>`).join('')||blank('folder-down',axFilter==='all'?'아직 등록된 파일이 없습니다.':'이 분류에 등록된 파일이 없습니다.',admin?'파일 등록을 눌러 설치 파일이나 확장 프로그램을 공유하세요.':'관리자가 파일을 등록하면 이곳에서 내려받을 수 있습니다.')}</div>`;
 mountIcons();
}
function axUploadArea(){
 return `<section class="ws-upload-area" data-ax-drop><div class="ws-drop-zone"><span class="ws-upload-icon">${icon('cloud-upload')}</span><h3>배포할 파일을 여기에 놓으세요</h3><p>ZIP · AX 확장 · EXE · MSI · PS1 · MD · 최대 ${fileSize(axMaxFileBytes)}</p><button type="button" class="sq-secondary" data-action="ax-pick">${icon('plus')} 파일 선택</button><input class="sq-sr" type="file" id="sq-ax-file" aria-label="AX Workspace 배포 파일 선택" accept=".zip,.axextension,.exe,.msi,.ps1,.md"></div><div class="ws-selected-files" aria-live="polite">${axFile?`<div class="ws-selected-file">${icon('file')}<span><strong>${esc(axFile.name)}</strong><small>${fileSize(axFile.size)}</small></span>${button('ax-remove',icon('x'),'sq-icon','type="button" aria-label="선택한 파일 취소"')}</div>`:''}</div></section>`;
}
function chooseAxFile(files){
 if(axUploadBusy)return;
 if(!files.length)return;
 if(files.length!==1||!files[0].size||files[0].size>axMaxFileBytes||!(/\.(zip|axextension|exe|msi|ps1|md)$/i.test(files[0].name)))throw Error(`ZIP·AX 확장(.axextension)·EXE·MSI·PS1·MD 파일을 하나 선택하세요. 빈 파일은 등록할 수 없고 최대 ${fileSize(axMaxFileBytes)}입니다.`);
 axFile=files[0];refreshAxFile();
}
function refreshAxFile(){const area=$('[data-ax-drop]');if(area){area.outerHTML=axUploadArea();mountIcons();}}
Object.assign(actions,{
 'ax-workspace':()=>showAxWorkspace(),
 'ax-filter':b=>{axFilter=b.dataset.category==='all'? 'all':axCategory(b.dataset.category);renderAxWorkspace();},
 'ax-register':()=>openAxUpload(),
 'ax-version':b=>openAxUpload(b.dataset.id),
 'ax-subscription':b=>toggleAxSubscription(b.dataset.id),
 'ax-pick':()=>$('#sq-ax-file')?.click(),
 'ax-remove':()=>{if(!axUploadBusy){axFile=null;refreshAxFile();}}
});
function openAxUpload(id=null){
 if(server.user.role!=='admin'||axUploadBusy)return;
 const item=id===null?null:axFiles.find(x=>x.id===id);if(id!==null&&!item)return;
 axFile=null;axVersionTarget=item?{id:item.id,revision:item.revision||1}:null;
 openModal(item?'새 버전 등록':'배포 파일 등록','AX Workspace · 관리자',`<form id="sq-ax-form"><div class="sq-form-grid"><label class="sq-field wide"><span>이름 *</span><input name="name" maxlength="100" required value="${esc(item?.name||'')}" placeholder="예: AX Workspace Windows 설치 파일"></label><label class="sq-field wide"><span>설명 *</span><textarea name="description" maxlength="2000" required placeholder="어떤 파일인지, 설치 전에 알아둘 내용을 적어주세요.">${esc(item?.description||'')}</textarea></label><label class="sq-field"><span>분류</span><select name="category">${Object.entries(axCategories).map(([key,label])=>`<option value="${key}" ${(item?axCategory(item.category):'workspace')===key?'selected':''}>${label}</option>`).join('')}</select></label><div class="sq-field"><span>배포 버전</span><output class="ws-ax-version">v${axNextRelease(item)} · 자동</output></div></div>${axUploadArea()}<p class="sq-note">${item?'기존 카드의 파일을 새 버전으로 바꾸고, 업데이트 알림을 켠 사용자에게 소식을 전합니다.':'등록하면 사내 사용자가 바로 내려받을 수 있습니다. 선택한 파일 형식 그대로 배포됩니다.'}</p><div class="sq-actions"><button class="sq-primary">${item?'새 버전 등록':'파일 등록'}</button></div></form>`);
}
// Keep browser streaming downloads intact. Only a later API read confirms auto-subscription.
root.addEventListener('click',e=>{if(!e.target.closest('a[data-ax-download]'))return;clearTimeout(axDownloadTimer);axDownloadTimer=setTimeout(()=>refreshAxSubscriptions(true).catch(()=>{}),1500);});
window.addEventListener('focus',()=>refreshAxSubscriptions().catch(()=>{}));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshAxSubscriptions().catch(()=>{});});
root.addEventListener('change',e=>{if(e.target.id!=='sq-ax-file')return;try{chooseAxFile([...e.target.files]);}catch(error){e.target.value='';showError(error);}});
for(const type of ['dragenter','dragover','dragleave','drop'])root.addEventListener(type,e=>{
 const area=e.target.closest('[data-ax-drop]');if(!area)return;e.preventDefault();if(axUploadBusy)return;
 area.classList.toggle('is-dragging',type==='dragenter'||type==='dragover');
 if(type==='drop')try{chooseAxFile([...e.dataTransfer.files]);}catch(error){showError(error);}
});
root.addEventListener('submit',e=>{
 const form=e.target;if(form.id!=='sq-ax-form')return;e.preventDefault();e.stopImmediatePropagation();
 if(axUploadBusy||form.dataset.saved)return;
 if(!axFile){showError(Error('등록할 파일을 선택해 주세요.'));return;}
 const token=runtime.detailLoadToken,target=axVersionTarget,body=new FormData(),metadata=Object.fromEntries(new FormData(form));let errorToken=token;
 delete metadata.version;
 if(target)metadata.expectedRevision=target.revision;body.append('metadata',JSON.stringify(metadata));body.append('file',axFile);
 axUploadBusy=true;form.querySelectorAll('button,input,textarea,select').forEach(x=>x.disabled=true);
 (async()=>{
  await requestAPI(target?`/api/ax-workspace/${encodeURIComponent(target.id)}/versions`:'/api/ax-workspace','POST',body);form.dataset.saved='true';
  if(token!==runtime.detailLoadToken)return;
  axFile=null;axFilter='all';closeModal();navigate('ax');const listToken=runtime.detailLoadToken;errorToken=listToken;
  await afterWorkspaceSave(async()=>{await loadAxWorkspace();if(listToken===runtime.detailLoadToken&&state.route==='ax'){renderAxWorkspace();announce(target?'새 버전을 등록했습니다.':'배포 파일을 등록했습니다.');}},form);
 })().catch(error=>{if(errorToken===runtime.detailLoadToken)showError(error);}).finally(()=>{axUploadBusy=false;form.querySelectorAll('button,input,textarea,select').forEach(x=>x.disabled=!!form.dataset.saved);});
},true);

// Owner/admin access management. All matching and authorization happen on the server.
let grantState=null,grantSequence=0;
function grantLive(s){return grantState===s&&$('#sq-dialog').open&&runtime.detailLoadToken===s.dialogToken;}
function grantCandidateKey(row){return row.code?'code:'+row.code:'name:'+row.name;}
function grantTargets(s){return s.mode==='users'?(s.preview?.users||[]):(s.preview?.departments||[]);}
function grantSelected(s){return grantTargets(s).filter(row=>s.selected.has(s.mode==='users'?row.id:grantCandidateKey(row)));}
function grantCanSave(s){return !!s.preview&&!s.busy&&!(s.preview.unknown||[]).length&&grantSelected(s).length>0;}
function departmentGrantInfo(row){
 const matching=row.code?'부서 코드 '+row.code:row.match==='name'?'SSO 부서명 정확히 일치':'코드 없는 부서명 일치';
 return esc(matching)+(Number.isInteger(row.memberCount)?` · 플랫폼 등록 ${row.memberCount}명`:'');
}
function grantInputFields(s){
 const users=s.mode==='users',kind=s.departmentInput||'search';
 const label=users?'사번 여러 개':kind==='code'?'부서 코드 여러 개':kind==='name'?'부서명 여러 개':'팀명 또는 부서 코드 검색';
 const placeholder=users?'1000001, 1000002':kind==='code'?'D12345, D67890':kind==='name'?'제조 기술팀, 품질 분석팀':'융합기술, 제조';
 const help=users?'쉼표·공백·줄바꿈으로 구분해 최대 100명까지 입력하세요. 중복 사번은 한 번만 반영합니다.':'쉼표(,)로 구분해 최대 50개까지 입력하세요. 각 항목의 앞뒤 공백만 제거하며, 중간 띄어쓰기는 유지합니다. 중복과 빈 항목은 제외합니다.';
 const hint=users?'확인 후 추가할 사람을 선택할 수 있어요.':kind==='code'?'로그인한 구성원이 없어도 추가할 수 있습니다. 이후 같은 SSO 부서 코드로 로그인하면 적용됩니다.':kind==='name'?'같은 SSO 부서명을 가진 모든 구성원에게 적용됩니다. 이름이 같은 부서를 구분하려면 부서 코드로 추가하세요.':'플랫폼 로그인 이력이 있는 부서에서 검색합니다. 검색 결과를 확인하고 추가할 부서를 선택하세요.';
 return `${users?'':`<label class="sq-field ws-grant-input-kind"><span>부서 추가 방식</span><select data-grant-department-input ${s.busy?'disabled':''}><option value="code" ${kind==='code'?'selected':''}>부서 코드 직접 입력</option><option value="name" ${kind==='name'?'selected':''}>부서명 직접 입력</option><option value="search" ${kind==='search'?'selected':''}>이름·코드로 검색</option></select></label>`}<label class="sq-field"><span>${label}</span><textarea name="value" data-grant-input rows="3" maxlength="12000" placeholder="${placeholder}" required ${s.busy?'disabled':''}>${esc(s.value)}</textarea><small>${help}</small></label><div class="ws-grant-check"><span>${hint}</span><button class="sq-secondary" type="submit" ${s.busy?'disabled':''}>${s.busy?'처리 중…':'대상 확인'}</button></div>`;
}
function grantResultRows(s){
 if(!s.preview)return '';
 const rows=grantTargets(s),unknown=s.preview.unknown||[];
 return `${unknown.length?`<p class="ws-grant-warning" role="alert">확인되지 않은 사번: ${unknown.map(esc).join(', ')}. 로그인 이력이 있는 사번인지 확인한 뒤 다시 입력해 주세요.</p>`:''}${s.preview.truncated?`<p class="ws-grant-info">검색 결과 ${s.preview.count}개 중 ${rows.length}개를 표시합니다. 검색어를 구체적으로 입력해 주세요.</p>`:''}<div class="ws-grant-preview-head"><strong>확인한 대상 ${rows.length}${s.mode==='users'?'명':'개 부서'}</strong><span>추가할 대상을 선택하세요.</span></div><div class="ws-grant-candidates">${rows.map(row=>{const key=s.mode==='users'?row.id:grantCandidateKey(row);return `<label class="ws-grant-candidate"><input type="checkbox" data-grant-select="${esc(key)}" ${s.selected.has(key)?'checked':''} ${s.busy?'disabled':''}><span><strong>${esc(row.name)}${s.mode==='users'?` <small>${esc(row.id)}</small>`:''}</strong><small>${s.mode==='users'?esc(row.dept||'부서 정보 없음'):departmentGrantInfo(row)}</small></span>${s.mode==='department'?icon('building-2'):icon('user-round')}</label>`;}).join('')||'<p class="sq-note">일치하는 대상이 없습니다. 정확한 사번 또는 부서 이름·코드를 확인해 주세요.</p>'}</div>`;
}
function renderGrantManager(s){
 if(!grantLive(s))return;
 const snap=s.snapshot||{users:[],departments:[]},count=snap.users.length+snap.departments.length;
 $('#sq-dialog-body').innerHTML=`<section class="ws-grant-manager"><div class="ws-grant-intro"><span>${icon('shield-check')}</span><div><strong>함께 사용할 동료를 추가하세요.</strong><p>개인 또는 부서에 조회·다운로드 권한을 부여합니다. 등록자와 관리자는 기본으로 조회할 수 있습니다.</p></div></div>${!getItem(s.tool)?.approval?'<p class="ws-grant-info">현재 전체 공개된 기능입니다. 아래 설정은 ‘승인 후 조회’를 사용하는 동안 적용됩니다.</p>':''}<div class="ws-segment ws-grant-modes" role="group" aria-label="권한 추가 방식">${button('grant-mode',icon('users')+' 사번으로 추가','',`data-mode="users" aria-pressed="${s.mode==='users'}" ${s.busy?'disabled':''}`)}${button('grant-mode',icon('building-2')+' 팀·부서로 추가','',`data-mode="department" aria-pressed="${s.mode==='department'}" ${s.busy?'disabled':''}`)}</div><form data-grant-form="preview">${grantInputFields(s)}</form><div id="ws-grant-preview">${grantResultRows(s)}</div><div class="ws-grant-save"><p id="ws-grant-notice" role="status">${esc(s.notice||'')}</p>${button('grant-save','선택한 대상 추가','sq-primary',`id="ws-grant-save" ${grantCanSave(s)?'':'disabled'}`)}</div><details class="ws-grant-existing" ${count?'open':''}><summary>현재 부여한 권한 <span>${count}</span>${icon('chevron-down')}</summary><p class="ws-grant-info">개인 권한과 부서 권한 중 하나라도 있으면 조회할 수 있습니다. 개인 권한을 회수해도 부서 권한이 있으면 유지됩니다.</p><h3>부서 권한 <small>${snap.departments.length}</small></h3>${snap.departments.map(row=>`<div class="ws-grant-member"><span class="ws-grant-member-icon">${icon('building-2')}</span><div><strong>${esc(row.name)}</strong><small>${departmentGrantInfo(row)}</small></div>${button('grant-revoke-department','회수','sq-secondary',`data-rule="${esc(row.id)}" ${s.busy?'disabled':''}`)}</div>`).join('')||'<p class="sq-note">추가된 부서가 없습니다.</p>'}<h3>개인 권한 <small>${snap.users.length}</small></h3>${snap.users.map(row=>`<div class="ws-grant-member"><span class="ws-grant-member-icon">${icon('user-round')}</span><div><strong>${esc(row.name)} <small>${esc(row.id)}</small></strong><small>${esc(row.dept||'부서 정보 없음')} · ${esc(row.source||'직접 추가')}</small></div>${button('grant-revoke-user','회수','sq-secondary',`data-request="${esc(row.requestId)}" ${s.busy?'disabled':''}`)}</div>`).join('')||'<p class="sq-note">추가된 개인 권한이 없습니다.</p>'}</details></section>`;
 mountIcons();updateGrantSaveButton(s);
}
function updateGrantSaveButton(s){const b=$('#ws-grant-save');if(b&&grantLive(s)){b.disabled=!grantCanSave(s);const count=grantSelected(s).length;b.textContent=s.busy?'처리 중…':count?`선택한 ${count}${s.mode==='users'?'명':'개 부서'} 추가`:'선택한 대상 추가';}}
async function openGrantManager(id){
 const tool=+id,x=getItem(tool);if(!x?.canManage)throw Error('등록자 또는 관리자만 권한을 변경할 수 있습니다.');
 openModal('조회 권한 관리',x.name,'<p class="sq-note" role="status">권한 정보를 불러오고 있습니다.</p>');
 const s=grantState={tool,mode:'users',departmentInput:'code',value:'',preview:null,selected:new Set(),busy:false,notice:'',sequence:++grantSequence,dialogToken:runtime.detailLoadToken,snapshot:null};
 try{const result=await requestAPI(`/api/tools/${tool}/grants`);if(!grantLive(s))return;s.snapshot=result;renderGrantManager(s);}catch(error){if(grantLive(s))throw error;}
}
async function previewGrantTargets(s){
 if(!grantLive(s)||s.busy)return;
 const sequence=++grantSequence,mode=s.mode,value=s.value.trim();s.sequence=sequence;s.preview=null;s.selected.clear();
 if(!value){s.notice='사번 또는 부서를 입력해 주세요.';renderGrantManager(s);return;}
 s.notice='대상을 확인하고 있습니다.';renderGrantManager(s);
 try{const result=await requestAPI(`/api/tools/${s.tool}/grants/preview`,'POST',{mode,value,...(mode==='department'?{departmentInput:s.departmentInput||'search'}:{})});if(!grantLive(s)||s.sequence!==sequence)return;s.preview=result;s.selected=new Set(mode==='users'?(result.users||[]).map(x=>x.id):(s.departmentInput&&s.departmentInput!=='search'?(result.departments||[]).map(grantCandidateKey):[]));s.notice='';renderGrantManager(s);}
 catch(error){if(!grantLive(s)||s.sequence!==sequence)return;s.notice=error.message;renderGrantManager(s);}
}
async function reloadSavedGrants(s,message){
 s.notice=message;
 try{const snapshot=await requestAPI(`/api/tools/${s.tool}/grants`);if(grantLive(s))s.snapshot=snapshot;await refresh();}
 catch(error){if(grantLive(s))s.notice=message+' 목록을 갱신하지 못했습니다. 권한 창을 다시 열어 현재 반영 여부를 확인해 주세요.';}
}
async function saveGrantTargets(){
 const s=grantState;if(!s||!grantLive(s)||!grantCanSave(s))return;
 const selected=grantSelected(s);s.busy=true;s.notice='권한을 추가하고 있습니다.';renderGrantManager(s);
 try{
  const result=await requestAPI(`/api/tools/${s.tool}/grants${s.mode==='department'?'/departments':''}`,'POST',s.mode==='users'?{users:selected.map(x=>x.id)}:{departments:selected.map(x=>({code:x.code,name:x.name,...(x.match?{match:x.match}:{})})),expectedRevision:s.snapshot.revision});
  if(!grantLive(s))return;
  const failed=result.failed||[],saved=(result.saved||[]).length,existing=(result.alreadyGranted||[]).length;
  let message=s.mode==='users'?`${saved}명 추가${existing?`, ${existing}명은 이미 권한이 있습니다`:''}.`:`${selected.length}개 부서 권한을 적용했습니다.`;
  if(failed.length){const ids=new Set(failed.map(x=>x.id));s.preview={mode:'users',users:selected.filter(x=>ids.has(x.id)),unknown:[]};s.selected=ids;message+=` ${failed.length}명은 저장 결과를 확인하지 못했습니다: ${failed.map(x=>x.id).join(', ')}. 현재 권한 목록을 확인한 뒤 이 대상만 다시 추가하세요.`;}
  else{s.preview=null;s.selected.clear();s.value='';}
  await reloadSavedGrants(s,message);
 }catch(error){if(grantLive(s))s.notice=error.uncertain?'서버 응답을 확인하지 못했습니다. 권한 창을 다시 열어 반영 여부를 확인한 뒤 재시도해 주세요.':error.message;}
 finally{s.busy=false;if(grantLive(s))renderGrantManager(s);}
}
async function revokeGrant(kind,id){
 const s=grantState;if(!s||!grantLive(s)||s.busy)return;
 ask(kind==='department'?'이 부서의 조회 권한을 회수할까요?':'이 개인의 조회 권한을 회수할까요?',kind==='department'?'이 부서의 구성원은 부서 권한으로 조회할 수 없게 됩니다. 별도로 받은 개인 권한은 유지됩니다.':'부서 권한이 있다면 개인 권한을 회수해도 조회할 수 있습니다.',async()=>{
  if(!grantLive(s)||s.busy)return;s.busy=true;renderGrantManager(s);
  try{await requestAPI(kind==='department'?`/api/tools/${s.tool}/grants/departments/${encodeURIComponent(id)}`:`/api/requests/${encodeURIComponent(id)}/decision`,kind==='department'?'DELETE':'POST',kind==='department'?{expectedRevision:s.snapshot.revision}:{status:'회수',reason:'권한 관리에서 직접 회수'});if(grantLive(s))await reloadSavedGrants(s,'권한을 회수했습니다.');}
  catch(error){if(grantLive(s))s.notice=error.uncertain?'서버 응답을 확인하지 못했습니다. 권한 창을 다시 열어 회수 여부를 확인해 주세요.':error.message;}
  finally{s.busy=false;if(grantLive(s))renderGrantManager(s);}
 },'권한 회수');
}
actions['grant-users']=b=>openGrantManager(b.dataset.id);
actions['grant-mode']=b=>{const s=grantState;if(!s||s.busy||!grantLive(s))return;s.mode=b.dataset.mode;s.value='';s.preview=null;s.selected.clear();s.notice='';s.sequence=++grantSequence;renderGrantManager(s);};
actions['grant-save']=saveGrantTargets;
actions['grant-revoke-department']=b=>revokeGrant('department',b.dataset.rule);
actions['grant-revoke-user']=b=>revokeGrant('user',b.dataset.request);
actions['grant-tools']=()=>{const rows=items.filter(x=>!x.deleted&&x.canManage);openModal('기능별 권한 설정','권한 관리',`<div class="ws-grant-tool-list">${rows.map(x=>`<button class="ws-row ws-click" data-action="grant-users" data-id="${x.id}"><span class="sq-tool-icon" data-type="${esc(x.type)}">${icon(x.icon)}</span><span class="ws-row-main"><strong>${esc(x.name)}</strong><span>${esc(x.org)} · ${x.approval?'승인 후 조회':'전체 공개'}</span></span>${icon('chevron-right')}</button>`).join('')||blank('package-open','등록한 기능이 없습니다.','먼저 기능을 등록해 주세요.')}</div>`);};
root.addEventListener('submit',e=>{if(!e.target.matches('[data-grant-form="preview"]'))return;e.preventDefault();e.stopImmediatePropagation();const s=grantState;if(s)previewGrantTargets(s).catch(showError);},true);
root.addEventListener('input',e=>{if(!e.target.matches('[data-grant-input]'))return;const s=grantState;if(!s||s.busy||!grantLive(s))return;s.value=e.target.value;s.sequence=++grantSequence;s.preview=null;s.selected.clear();s.notice='';$('#ws-grant-preview').innerHTML='';$('#ws-grant-notice').textContent='';updateGrantSaveButton(s);});
root.addEventListener('change',e=>{
 const s=grantState;if(!s||s.busy||!grantLive(s))return;
 if(e.target.matches('[data-grant-department-input]')){
  if(!['code','name','search'].includes(e.target.value))return;
  s.departmentInput=e.target.value;s.value='';s.preview=null;s.selected.clear();s.notice='';s.sequence=++grantSequence;renderGrantManager(s);return;
 }
 if(!e.target.matches('[data-grant-select]'))return;
 const key=e.target.dataset.grantSelect;e.target.checked?s.selected.add(key):s.selected.delete(key);updateGrantSaveButton(s);
});

// Personal contribution detail is fetched only when this management tab opens.
function contributionState(){
 const user=String(server.user.id);
 if(!work.contribution||work.contribution.user!==user)work.contribution={user,token:0,requested:false,loading:false,data:null,error:'',page:1};
 return work.contribution;
}
function contributionVisible(){return state.route==='manage'&&work.tab==='contributions';}
function renderContributions(){if(contributionVisible())renderWorkspace();}
function ensureContributions(){const s=contributionState();if(!s.requested){s.requested=true;void loadContributions(1);}}
async function loadContributions(page=1){
 const s=contributionState(),token=++s.token;
 s.requested=true;s.loading=true;s.error='';s.page=Math.max(1,Number(page)||1);s.data=null;renderContributions();
 try{
  const data=await requestAPI(`/api/me/contributions?page=${s.page}&pageSize=20`);
  if(work.contribution!==s||String(server.user.id)!==s.user||token!==s.token)return false;
  if(!contributionVisible()){s.requested=false;return false;}
  s.data=data;s.page=data.page;return true;
 }catch(error){
  if(work.contribution!==s||String(server.user.id)!==s.user||token!==s.token)return false;
  if(!contributionVisible()){s.requested=false;return false;}
  s.error=error.status?error.message:'기여도 내역을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.';return false;
 }finally{
  if(work.contribution===s&&token===s.token){s.loading=false;renderContributions();}
 }
}
function openContributions(){
 work.tab='contributions';
 // Mark before navigating: rendering the new tab must not start a second request.
 contributionState().requested=true;
 if(state.route!=='manage')navigate('manage');
 return loadContributions(1);
}
function contributionPanel(){
 const s=contributionState(),data=s.data,n=value=>Math.max(0,Number(value)||0).toLocaleString('ko-KR');
 const heading=`<header class="ws-contribution-head"><div><h2>내 기여도</h2><p>내가 나눈 도구가 동료들의 업무에 얼마나 쓰였는지 확인해 보세요.</p></div>${button('contribution-refresh',icon('refresh-cw')+' 새로고침','sq-secondary',s.loading?'disabled':'')}</header>`;
 let body;
 if(s.error)body=`<div class="ws-contribution-empty is-error" role="alert">${icon('circle-alert')}<strong>내역을 확인하지 못했어요.</strong><p>${esc(s.error)}</p>${button('contribution-retry','다시 시도','sq-secondary')}</div>`;
 else if(!data)body=`<div class="ws-contribution-empty" role="status">${icon('chart-no-axes-combined')}<strong>기여도 내역을 불러오고 있어요.</strong><p>등록한 도구와 동료들의 반응을 모아 확인합니다.</p></div>`;
 else{
  const summary=data.summary,weights=data.weights;
  const metrics=[['registered','등록한 도구','개','package'],['likes','받은 좋아요','개','heart'],['downloads','다운로드 수','회','download']];
  body=`<div class="ws-contribution-overview"><div class="ws-contribution-total"><span>전체 기여도</span><strong>${n(summary.score)}<small>점</small></strong><p>전체 기간 기준</p></div><div class="ws-contribution-metrics">${metrics.map(([key,label,unit,symbol])=>`<div><span>${icon(symbol)}${label}</span><strong>${n(summary[key])}<small>${unit}</small></strong><p>${n(summary[key])} × ${n(weights[key])}점 <b>${n(summary[key]*weights[key])}점</b></p></div>`).join('')}</div></div><div class="ws-contribution-retention">${icon('history')}<p>도구를 삭제해도 기여도는 유지됩니다. 영구 삭제한 도구는 삭제 시점의 점수를 보관합니다.</p></div>`;
  if(!data.totalItems)body+=`<div class="ws-contribution-empty">${icon('package-open')}<strong>아직 등록한 도구가 없습니다.</strong><p>도구를 공유하면 등록 점수와 동료들의 반응을 여기서 확인할 수 있어요.</p>${button('register','첫 도구 등록하기','sq-primary')}</div>`;
  else{
   const statuses={active:'사용 중',trash:'휴지통',deleted:'삭제됨'};
   const cell=(row,key)=>`<td><strong>${n(row[key]*weights[key])}<small>점</small></strong><span>${n(row[key])}${key==='registered'?'개':key==='likes'?'개':'회'} × ${n(weights[key])}점</span></td>`;
   body+=`<div class="ws-contribution-table-head"><h3>도구별 점수</h3><span>총 ${n(data.totalItems)}개</span></div><div class="ws-contribution-table-wrap" role="region" aria-label="도구별 기여도" tabindex="0"><table class="ws-contribution-table"><caption class="ws-activity-sr">내가 등록한 도구별 등록 점수, 받은 좋아요 점수, 다운로드 수 점수와 합계</caption><thead><tr><th scope="col">도구</th><th scope="col">상태</th><th scope="col">등록</th><th scope="col">좋아요</th><th scope="col">다운로드</th><th scope="col">합계</th></tr></thead><tbody>${data.items.map(row=>`<tr><th scope="row"><strong title="${esc(row.name)}">${esc(row.name)}</strong><span>도구 #${esc(row.id)}${row.status==='deleted'?' / 삭제 시점의 점수':''}</span></th><td><span class="ws-contribution-status" data-status="${esc(row.status)}">${statuses[row.status]||'확인 중'}</span></td>${cell(row,'registered')}${cell(row,'likes')}${cell(row,'downloads')}<td class="ws-contribution-row-total"><strong>${n(row.score)}<small>점</small></strong></td></tr>`).join('')}</tbody></table></div><footer class="ws-contribution-pagination"><span>20개씩 표시</span><nav aria-label="기여도 내역 페이지">${button('contribution-previous','이전','sq-secondary',data.page<=1?'disabled':'')}<span>${n(data.page)} / ${n(data.totalPages)}</span>${button('contribution-next','다음','sq-secondary',data.page>=data.totalPages?'disabled':'')}</nav></footer>`;
  }
  body+=`<details class="ws-contribution-rules"><summary>점수는 어떻게 계산하나요?${icon('chevron-down')}</summary><ul><li>도구 1개당 ${n(weights.registered)}점입니다. 새 버전을 올려도 등록 점수가 중복되지 않습니다.</li><li>받은 좋아요 1개당 ${n(weights.likes)}점, 같은 동료가 같은 도구를 처음 내려받으면 ${n(weights.downloads)}점입니다.</li><li>내 도구에 대한 내 반응, 반복 다운로드와 업데이트는 점수에 포함하지 않습니다. 사용 중인 도구의 좋아요를 취소하면 해당 점수는 빠집니다.</li><li>휴지통에 있는 도구와 삭제된 도구도 합산합니다. 이 기능 적용 전에 영구 삭제되어 기록이 남아 있지 않은 도구는 복구할 수 없습니다.</li></ul></details>`;
 }
 return `<section class="ws-contribution" aria-label="내 기여도 내역" aria-busy="${s.loading}">${heading}${body}</section>`;
}
actions['contribution-open']=()=>openContributions();
actions['contribution-refresh']=()=>{const s=contributionState();if(!s.loading)return loadContributions(1);};
actions['contribution-retry']=()=>{const s=contributionState();if(!s.loading)return loadContributions(s.page);};
actions['contribution-previous']=()=>{const s=contributionState();if(!s.loading&&s.data&&s.page>1)return loadContributions(s.page-1);};
actions['contribution-next']=()=>{const s=contributionState();if(!s.loading&&s.data&&s.page<s.data.totalPages)return loadContributions(s.page+1);};

// AI 몰입룸: dates are civil dates in Korea, never the browser's local timezone.
const roomSlots={all:'종일',am:'오전',pm:'오후'};
const roomStatuses={pending:'승인 대기',approved:'예약 확정',rejected:'반려',cancelled:'취소'};
function roomToday(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).filter(p=>['year','month','day'].includes(p.type)).reduce((parts,p)=>({...parts,[p.type]:p.value}),{});}
function roomTodayString(){const d=roomToday();return `${d.year}-${d.month}-${d.day}`;}
function roomDate(value){if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return null;const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value?d:null;}
function roomAddDays(value,days){const d=roomDate(value);if(!d)return '';d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
function roomBounds(month){const first=roomDate(month+'-01');const start=roomAddDays(month+'-01',-first.getUTCDay());return {start,end:roomAddDays(start,41)};}
function roomMonthLabel(month){const [y,m]=month.split('-');return `${y}년 ${Number(m)}월`;}
function roomPeriod(row){return row.startDate===row.endDate?row.startDate:`${row.startDate} ~ ${row.endDate}`;}
function roomState(){
 const user=String(server.user.id);
 if(!work.immersionRoom||work.immersionRoom.user!==user){const today=roomTodayString();work.immersionRoom={user,today,month:today.slice(0,7),loadToken:0,mutation:0,loading:false,loadedMonth:null,reservations:[],holidays:[],sources:[],holidayNotice:'',error:'',notice:'',saving:false,patching:false,draft:{startDate:today,endDate:today,slot:'all',title:'',purpose:''},attempt:null,formError:'',selectionAnchor:today,detailId:null};}
 return work.immersionRoom;
}
function roomCurrent(s){return work.immersionRoom===s&&String(server.user.id)===s.user;}
function roomVisible(){return state.route==='immersion-room';}
function roomRender(){if(roomVisible())renderImmersionRoom();}
async function loadImmersionRoom(){
 const s=roomState(),token=++s.loadToken,month=s.month,mutation=s.mutation,{start,end}=roomBounds(month);
 s.loading=true;s.error='';s.range=null;roomRender();
 const query=`?start=${start}&end=${end}`;
 const [reservations,holidays]=await Promise.allSettled([requestAPI('/api/immersion-room'+query,'GET',undefined,{timeoutMs:10000}),requestAPI('/api/immersion-room/holidays'+query,'GET',undefined,{timeoutMs:10000})]);
 if(!roomCurrent(s)||token!==s.loadToken||month!==s.month||mutation!==s.mutation)return false;
 s.loading=false;
 if(reservations.status==='fulfilled'){
  const data=reservations.value;s.reservations=data.reservations;s.loadedMonth=month;s.canManage=data.canManage;s.historyTruncated=data.historyTruncated===true;
  if(roomDate(data.today))s.today=data.today;
 }else{s.error='예약 현황을 불러오지 못했습니다. 새로고침으로 다시 확인해 주세요.';}
 if(holidays.status==='fulfilled'){s.holidays=holidays.value.holidays||[];s.holidayNotice=holidays.value.notice||'';s.sources=holidays.value.sources||[];s.coverage=holidays.value.coverage;}
 else{s.holidays=[];s.sources=[];s.holidayNotice='공휴일 정보를 불러오지 못했습니다. 예약 현황은 그대로 확인할 수 있습니다.';}
 roomRender();if(reservations.status==='fulfilled')await roomCheckRange(s);
 return token===s.loadToken&&reservations.status==='fulfilled';
}
function openImmersionRoom(){closeModal();const s=roomState();s.error='';navigate('immersion-room');return loadImmersionRoom();}
function roomSetMonth(offset){
 const s=roomState(),d=roomDate(s.month+'-01');if(s.saving)return;
 d.setUTCMonth(d.getUTCMonth()+offset);s.month=d.toISOString().slice(0,7);
 s.reservations=[];s.holidays=[];s.loadedMonth=null;s.notice='';s.formError='';
 // Navigating is not consent to book the same day number in another month.
 s.selectionAnchor=null;s.draft.startDate='';s.draft.endDate='';
 return loadImmersionRoom();
}
function roomSelect(start,end=start){const s=roomState();if(s.saving)return;if(!roomDate(start)||!roomDate(end))return;[start,end]=[start,end].sort();s.range=null;s.draft.startDate=start;s.draft.endDate=end;s.formError='';roomRender();}
function roomActive(row){return row.status==='pending'||row.status==='approved';}
function roomRangeStatus(s){
 const {startDate:a,endDate:b}=s.draft;
 if(!roomDate(a)||!roomDate(b))return '신청할 날짜를 선택해 주세요.';
 if(a>b)return '종료일은 시작일보다 빠를 수 없습니다.';
 if(roomDate(b)-roomDate(a)>=31*86400000)return '한 번에 최대 31일까지 신청할 수 있습니다.';
 if(s.error)return s.error;
 if(s.loading||s.loadedMonth!==s.month)return '예약 현황을 확인하고 있습니다.';
 const {start,end}=roomBounds(s.month);
 if(a>=start&&b<=end)return '';
 if(s.range?.start!==a||s.range?.end!==b)return '선택한 기간의 예약을 확인하고 있습니다.';
 return s.range.message;
}
function roomRangeRows(s){
 return s.range?.start===s.draft.startDate&&s.range.end===s.draft.endDate?s.range.rows:s.reservations;
}
function roomUpdateSelection(s){
 if(!roomCurrent(s)||!roomVisible())return;
 const summary=$('.ir-selection-summary');if(summary){summary.outerHTML=roomSelectionSummary(s);mountIcons();}
 const submit=$('#ir-request-form .ir-submit');if(submit)submit.disabled=s.saving||!!roomRangeStatus(s);
}
async function roomCheckRange(s){
 // Manual entry can extend beyond the 42 displayed dates. Query just the
 // selected period and keep the inputs in place while the user is typing.
 const {startDate:start,endDate:end}=s.draft,bounds=roomBounds(s.month);
 s.range=null;
 if(!s.loading&&!s.error&&s.loadedMonth===s.month&&roomDate(start)&&roomDate(end)&&start<=end&&
    roomDate(end)-roomDate(start)<31*86400000&&(start<bounds.start||end>bounds.end)){
  const range=s.range={start,end,rows:[],message:'선택한 기간의 예약을 확인하고 있습니다.'};
  roomUpdateSelection(s);
  try{
   const data=await requestAPI('/api/immersion-room?start='+start+'&end='+end,'GET',undefined,{timeoutMs:10000});
   if(s.range!==range||!roomCurrent(s))return;
   range.rows=data.reservations;range.message='';
  }catch{
   if(s.range!==range||!roomCurrent(s))return;
   range.message='선택한 기간의 예약을 확인하지 못했습니다. 새로고침해 주세요.';
  }
 }
 roomUpdateSelection(s);
}
function roomPill(row){return `<span class="ir-status" data-status="${esc(row.status)}">${esc(roomStatuses[row.status]||row.status)}</span>`;}
function roomCalendar(s){
 const {start}=roomBounds(s.month),holidays=new Map(s.holidays.map(h=>[h.date,h.name]));
 let weeks='';
 for(let week=0;week<6;week++){
  let cells='';
  for(let weekday=0;weekday<7;weekday++){
   const date=roomAddDays(start,week*7+weekday),other=date.slice(0,7)!==s.month,selected=date>=s.draft.startDate&&date<=s.draft.endDate,holiday=holidays.get(date),rows=s.reservations.filter(r=>roomActive(r)&&r.startDate<=date&&r.endDate>=date);
   cells+=`<div class="ir-day${other?' is-outside':''}${selected?' is-selected':''}${date===s.today?' is-today':''}" role="gridcell" data-room-date="${date}" data-weekday="${weekday}"${holiday?' data-holiday="true"':''}><button type="button" class="ir-date" data-action="room-day" data-date="${date}" aria-label="${date}${holiday?' '+esc(holiday):''} 선택" aria-pressed="${selected}"${date===s.today?' aria-current="date"':''}><span>${Number(date.slice(-2))}</span>${holiday?`<small title="${esc(holiday)}">${esc(holiday)}</small>`:''}</button><div class="ir-day-bookings">${rows.map(row=>`<button type="button" class="ir-booking" data-action="room-detail" data-id="${esc(row.id)}" data-status="${esc(row.status)}" title="${esc(row.title)} / ${roomSlots[row.slot]} / ${roomStatuses[row.status]}" aria-label="${esc(row.title)}, ${roomSlots[row.slot]}, ${roomStatuses[row.status]}"><span>${roomSlots[row.slot]}</span><strong>${esc(row.title)}</strong></button>`).join('')}</div></div>`;
  }
  weeks+=`<div class="ir-week" role="row">${cells}</div>`;
 }
 return `<div class="ir-calendar" role="grid" aria-label="${roomMonthLabel(s.month)} 예약 달력" aria-busy="${s.loading}"><div class="ir-weekdays" role="row">${['일','월','화','수','목','금','토'].map((day,i)=>`<span role="columnheader" data-weekday="${i}">${day}</span>`).join('')}</div>${weeks}</div>`;
}
function roomRequestForm(s){const d=s.draft,disabled=s.saving?'disabled':'';return `<aside class="ir-request"><div class="ir-section-label">나의 몰입 시간</div><h2>${s.canManage?'예약 등록':'예약 신청'}</h2><p class="ir-help">달력에서 날짜나 기간을 선택하거나 직접 입력하세요.</p><form id="ir-request-form"><fieldset ${disabled}><div class="ir-date-fields"><label><span>시작일</span><input type="date" name="startDate" min="${s.today}" value="${esc(d.startDate)}" required></label><label><span>종료일</span><input type="date" name="endDate" min="${esc(d.startDate||s.today)}" value="${esc(d.endDate)}" required></label></div><div class="ir-slot-field"><span>이용 시간</span><div class="ir-slot-options">${Object.entries(roomSlots).map(([value,label])=>`<label><input type="radio" name="slot" value="${value}" ${d.slot===value?'checked':''}><span>${label}</span></label>`).join('')}</div></div><label class="ir-field"><span>예약 제목</span><input name="title" value="${esc(d.title)}" required maxlength="100" placeholder="예: 보고서 자동화 과제 개발"></label><label class="ir-field"><span>이용 목적</span><textarea name="purpose" rows="3" required maxlength="2000" placeholder="어떤 과제나 교육을 진행할 예정인가요?">${esc(d.purpose)}</textarea></label></fieldset>${s.formError?`<p class="ir-form-error" role="alert">${esc(s.formError)}</p>`:''}<button class="sq-primary ir-submit" type="submit" ${disabled||roomRangeStatus(s)?'disabled':''}>${s.saving?'예약 저장 중…':s.canManage?'예약 등록':'예약 신청'}</button><p class="ir-form-note">${s.canManage?'관리자가 등록한 예약은 바로 확정됩니다.':'신청 후 관리자가 승인하면 예약이 확정됩니다.'} 승인 대기 중인 시간도 다른 예약과 겹칠 수 없습니다.</p></form></aside>`;}
function roomSelectionSummary(s){const message=roomRangeStatus(s);
 if(message)return `<section class="ir-selection-summary"><h3>선택한 기간의 예약</h3><p role="status">${esc(message)}</p></section>`;
 const selected=roomRangeRows(s).filter(r=>roomActive(r)&&r.startDate<=s.draft.endDate&&r.endDate>=s.draft.startDate);return `<section class="ir-selection-summary"><h3>선택한 기간의 예약 <small>${selected.length}건</small></h3>${selected.length?`<div class="ir-summary-list">${selected.map(row=>`<button type="button" data-action="room-detail" data-id="${esc(row.id)}" class="ir-summary-row"><span><strong>${esc(row.title)}</strong><small>${esc(roomPeriod(row))} / ${roomSlots[row.slot]} / ${esc(row.owner.name)}</small></span>${roomPill(row)}${icon('chevron-right')}</button>`).join('')}</div>`:'<p>선택한 기간에 등록된 예약이 없습니다.</p>'}</section>`;}
function renderImmersionRoom(){
 const s=roomState(),inactive=s.reservations.filter(r=>!roomActive(r));
 workspace.innerHTML=`${s.notice?`<p class="ir-notice" role="status">${icon('check-circle-2')}${esc(s.notice)}</p>`:''}<div class="ir-layout"><section class="ir-calendar-panel"><header class="ir-calendar-head"><div><span class="ir-section-label">공간 예약</span><h2>${roomMonthLabel(s.month)}</h2></div><nav aria-label="달력 월 이동">${button('room-previous',icon('chevron-left'),'ir-icon-button','aria-label="이전 달"')}${button('room-today','오늘','ir-today')}${button('room-next',icon('chevron-right'),'ir-icon-button','aria-label="다음 달"')}${button('room-refresh',icon('refresh-cw'),'ir-icon-button',`aria-label="예약 현황 새로고침" ${s.loading?'disabled':''}`)}</nav></header><div class="ir-calendar-meta"><div class="ir-legend"><span data-status="approved">예약 확정</span><span data-status="pending">승인 대기</span></div><p>${s.loading?'예약 현황을 불러오는 중…':'날짜 선택 또는 드래그로 기간 지정'}</p></div>${s.error?`<div class="ir-load-error" role="alert"><p>${esc(s.error)}</p>${button('room-refresh','다시 시도','sq-secondary')}</div>`:''}${roomCalendar(s)}${s.holidayNotice?`<p class="ir-holiday-notice" role="status">${esc(s.holidayNotice)}</p>`:''}</section><div class="ir-sidebar">${roomRequestForm(s)}${roomSelectionSummary(s)}</div></div>${inactive.length?`<details class="ir-history"><summary>${s.canManage?'반려 및 취소 내역':'내 신청 처리 내역'}<span>${inactive.length}건${s.historyTruncated?' 이상':''}${icon('chevron-down')}</span></summary>${inactive.map(row=>`<button type="button" data-action="room-detail" data-id="${esc(row.id)}" class="ir-summary-row"><span><strong>${esc(row.title)}</strong><small>${esc(roomPeriod(row))} / ${roomSlots[row.slot]} / ${esc(row.owner.name)}</small></span>${roomPill(row)}${icon('chevron-right')}</button>`).join('')}${s.historyTruncated?'<p class="ir-help">한 번에 최근 처리 내역 100건까지 표시합니다.</p>':''}</details>`:''}`;
 mountIcons();
}
function roomUUID(){const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const hex=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;}
function roomDraftError(d,today){
 if(!roomDate(d.startDate)||!roomDate(d.endDate))return '시작일과 종료일을 확인해 주세요.';
 if(d.startDate<today)return '오늘 이후의 날짜를 선택해 주세요.';
 if(d.endDate<d.startDate)return '종료일은 시작일보다 빠를 수 없습니다.';
 if((roomDate(d.endDate)-roomDate(d.startDate))/86400000>=31)return '한 번에 최대 31일까지 신청할 수 있습니다.';
 if(!Object.hasOwn(roomSlots,d.slot))return '이용 시간을 선택해 주세요.';
 if(!d.title.trim()||d.title.trim().length>100)return '예약 제목을 100자 이내로 입력해 주세요.';
 if(!d.purpose.trim()||d.purpose.trim().length>2000)return '이용 목적을 2,000자 이내로 입력해 주세요.';
 return '';
}
async function submitImmersionRoom(){
 const s=roomState();if(s.saving||s.loading||s.loadedMonth!==s.month)return false;
 const d={...s.draft,title:s.draft.title.trim(),purpose:s.draft.purpose.trim()};s.formError=roomDraftError(d,s.today)||roomRangeStatus(s);if(s.formError){roomRender();return false;}
 const fingerprint=JSON.stringify(d);if(s.attempt?.fingerprint!==fingerprint)s.attempt={fingerprint,id:roomUUID()};
 s.saving=true;s.formError='';s.notice='';roomRender();
 try{
  const result=await requestAPI('/api/immersion-room/reservations','POST',{...d,clientRequestId:s.attempt.id});
  if(!roomCurrent(s))return false;
  s.mutation++;s.loadToken++;s.loading=false;s.draft.title='';s.draft.purpose='';s.attempt=null;
  s.notice=result.reservation.status==='approved'?'예약이 확정되었습니다.':result.reservation.status==='pending'?'신청이 접수되었습니다. 관리자 승인을 기다려 주세요.':`이 신청은 이미 ${roomStatuses[result.reservation.status]||'처리 완료'} 상태입니다. 달력 아래 처리 내역에서 확인해 주세요.`;
  if(roomVisible()){const loaded=await loadImmersionRoom();if(!loaded&&roomCurrent(s))s.notice+=' 예약은 저장되었지만 달력을 새로 불러오지 못했습니다.';}
  return true;
 }catch(error){if(roomCurrent(s))s.formError=error.status?error.message:'서버 응답을 확인하지 못했습니다. 같은 내용으로 다시 신청하면 중복 등록 없이 결과를 확인합니다.';return false;}
 finally{if(roomCurrent(s)){s.saving=false;roomRender();}}
}
function roomFindReservation(s,id){
 return s.range?.rows.find(r=>String(r.id)===String(id))||s.reservations.find(r=>String(r.id)===String(id));
}
function openRoomDetail(id){
 const s=roomState(),row=roomFindReservation(s,id);if(!row)return;s.detailId=row.id;s.detailError='';s.detailReason='';renderRoomDetail();
}
function renderRoomDetail(){
 const s=roomState(),row=roomFindReservation(s,s.detailId);if(!row)return;
 openModal(row.title,'AI 몰입룸 예약',`<section class="ir-detail">${roomPill(row)}<dl><div><dt>이용 기간</dt><dd>${esc(roomPeriod(row))}</dd></div><div><dt>이용 시간</dt><dd>${roomSlots[row.slot]}</dd></div><div><dt>신청자</dt><dd>${esc(row.owner.name)}<small>${esc(row.owner.org||'')}</small></dd></div></dl><div class="ir-purpose"><h3>이용 목적</h3><p>${esc(row.purpose)}</p></div>${row.reason?`<div class="ir-decision-reason"><h3>처리 사유</h3><p>${esc(row.reason)}</p></div>`:''}${row.canApprove||row.canReject||row.canCancel?`<label class="ir-field"><span>처리 사유 (선택, 신청자와 관리자만 열람)</span><textarea id="ir-decision-reason" maxlength="500" rows="2" placeholder="처리 사유가 있으면 적어주세요." ${s.patching?'disabled':''}>${esc(s.detailReason||'')}</textarea></label>`:''}${s.detailError?`<p class="ir-form-error" role="alert">${esc(s.detailError)}</p>`:''}<div class="ir-detail-actions">${row.canCancel?button('room-cancel','예약 취소','sq-secondary',s.patching?'disabled':''):''}${row.canReject?button('room-reject','반려','sq-secondary',s.patching?'disabled':''):''}${row.canApprove?button('room-approve','승인','sq-primary',s.patching?'disabled':''):''}</div></section>`);
 s.detailDialogToken=runtime.detailLoadToken;
}
async function changeRoomStatus(status){
 const s=roomState(),row=roomFindReservation(s,s.detailId);
 if(!row||s.patching||(status==='approved'&&!row.canApprove)||(status==='rejected'&&!row.canReject)||(status==='cancelled'&&!row.canCancel))return false;
 const reason=$('#ir-decision-reason')?.value||'',id=row.id,token=s.detailDialogToken;s.detailReason=reason;
 if(reason.length>500){s.detailError='처리 사유는 500자 이내로 입력해 주세요.';renderRoomDetail();return false;}
 s.patching=true;s.detailError='';$('#sq-dialog-body')?.querySelectorAll('.ir-detail button').forEach(b=>b.disabled=true);
 try{
  const result=await requestAPI('/api/immersion-room/reservations/'+encodeURIComponent(id),'PATCH',{status,expectedRevision:row.revision,reason});
  if(!roomCurrent(s))return false;s.mutation++;s.loadToken++;s.loading=false;
  const index=s.reservations.findIndex(r=>r.id===id);if(index>=0)s.reservations[index]=result.reservation;
  s.notice=`예약을 ${roomStatuses[status]} 상태로 변경했습니다.`;
  if(runtime.detailLoadToken===token&&$('#sq-dialog').open)closeModal();
  if(roomVisible()){const loaded=await loadImmersionRoom();if(!loaded&&roomCurrent(s))s.notice+=' 변경은 저장되었지만 달력을 새로 불러오지 못했습니다.';}
  return true;
 }catch(error){
  if(roomCurrent(s)&&runtime.detailLoadToken===token&&$('#sq-dialog').open){s.detailError=error.status?error.message:'변경 결과를 확인하지 못했습니다. 창을 닫고 예약 현황을 새로고침해 주세요.';s.patching=false;renderRoomDetail();}
  return false;
 }finally{if(roomCurrent(s)){s.patching=false;roomRender();}}
}
Object.assign(actions,{
 'immersion-room':()=>openImmersionRoom(),
 'room-previous':()=>roomSetMonth(-1),'room-next':()=>roomSetMonth(1),
 'room-today':()=>{const s=roomState();if(s.saving)return;s.month=s.today.slice(0,7);s.selectionAnchor=s.today;roomSelect(s.today);return loadImmersionRoom();},
 'room-refresh':()=>{if(!roomState().loading)return loadImmersionRoom();},
 'room-day':b=>{if(Date.now()<roomSuppressClick)return;const s=roomState();s.selectionAnchor=b.dataset.date;roomSelect(b.dataset.date);$(`[data-action="room-day"][data-date="${b.dataset.date}"]`)?.focus();},
 'room-detail':b=>openRoomDetail(b.dataset.id),
 'room-approve':()=>changeRoomStatus('approved'),'room-reject':()=>changeRoomStatus('rejected'),'room-cancel':()=>changeRoomStatus('cancelled')
});
let roomDrag=null,roomSuppressClick=0;
function roomPaintRange(start,end){[start,end]=[start,end].sort();$$('[data-room-date]').forEach(cell=>{const selected=cell.dataset.roomDate>=start&&cell.dataset.roomDate<=end;cell.classList.toggle('is-selected',selected);cell.querySelector('.ir-date')?.setAttribute('aria-pressed',String(selected));});}
root.addEventListener('pointerdown',e=>{const cell=e.target.closest('[data-room-date]');if(!cell||e.target.closest('[data-action="room-detail"]')||e.button!==0||e.pointerType!=='mouse'||!roomVisible()||roomState().saving)return;roomDrag={start:cell.dataset.roomDate,end:cell.dataset.roomDate,user:roomState().user};});
root.addEventListener('pointermove',e=>{if(!roomDrag)return;const cell=e.target.closest('[data-room-date]');if(cell&&roomVisible()){roomDrag.end=cell.dataset.roomDate;roomPaintRange(roomDrag.start,roomDrag.end);}});
document.addEventListener('pointerup',()=>{if(!roomDrag)return;const range=roomDrag;roomDrag=null;if(roomVisible()&&range.user===roomState().user){roomSuppressClick=Date.now()+350;roomState().selectionAnchor=range.start;roomSelect(range.start,range.end);}});
document.addEventListener('pointercancel',()=>{roomDrag=null;roomRender();});
root.addEventListener('click',e=>{const cell=e.target.closest('[data-room-date]');if(!cell||e.target.closest('button, a, input, select, textarea, [data-action]')||Date.now()<roomSuppressClick||!roomVisible()||roomState().saving)return;const s=roomState();s.selectionAnchor=cell.dataset.roomDate;roomSelect(cell.dataset.roomDate);});
root.addEventListener('keydown',e=>{
 const b=e.target.closest('[data-action="room-day"]');if(!b||!roomVisible())return;
 const offsets={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};if(!Object.hasOwn(offsets,e.key))return;e.preventDefault();
 const date=roomAddDays(b.dataset.date,offsets[e.key]),s=roomState(),{start,end}=roomBounds(s.month);if(date<start||date>end)return;
 if(e.shiftKey)roomSelect(s.selectionAnchor||b.dataset.date,date);
 $(`[data-action="room-day"][data-date="${date}"]`)?.focus();
});
root.addEventListener('input',e=>{const form=e.target.closest('#ir-request-form');if(!form)return;const s=roomState();if(s.saving)return;const {name,value}=e.target;if(Object.hasOwn(s.draft,name))s.draft[name]=value;if(['startDate','endDate'].includes(name)){s.range=null;roomPaintRange(s.draft.startDate,s.draft.endDate);roomUpdateSelection(s);}});
root.addEventListener('change',e=>{if(!e.target.closest('#ir-request-form'))return;const s=roomState();if(s.saving)return;if(Object.hasOwn(s.draft,e.target.name))s.draft[e.target.name]=e.target.value;if(['startDate','endDate'].includes(e.target.name)){roomPaintRange(s.draft.startDate,s.draft.endDate);const end=$('#ir-request-form [name="endDate"]');if(end)end.min=s.draft.startDate||s.today;s.selectionAnchor=s.draft.startDate;s.formError='';void roomCheckRange(s);}});
root.addEventListener('submit',e=>{if(e.target.id!=='ir-request-form')return;e.preventDefault();e.stopImmediatePropagation();void submitImmersionRoom();},true);

// 관리자 몰입룸 예약: 상태 변경은 기존 예약 API와 revision 검사를 사용합니다.
function adminRoomState(){
 const user=String(server.user.id);
 if(!work.adminRoom||work.adminRoom.user!==user)work.adminRoom={user,filter:'pending',page:1,token:0,requested:false,loading:false,data:null,error:'',busy:false,notice:''};
 return work.adminRoom;
}
function adminRoomVisible(){return state.route==='admin'&&work.tab==='room-admin'&&server.user.role==='admin';}
function adminRoomRender(){if(adminRoomVisible())renderWorkspace();}
function ensureAdminRoom(){const s=adminRoomState();if(!s.requested){s.requested=true;void loadAdminRoom(1);}}
async function loadAdminRoom(page=1){
 const s=adminRoomState(),token=++s.token,filter=s.filter;
 s.requested=true;s.loading=true;s.error='';s.page=Math.max(1,Number(page)||1);adminRoomRender();
 try{
  const data=await requestAPI(`/api/immersion-room/admin/reservations?status=${filter}&page=${s.page}&pageSize=20`);
  if(work.adminRoom!==s||String(server.user.id)!==s.user||s.token!==token||!adminRoomVisible())return false;
  s.data=data;s.page=data.page;return true;
 }catch(error){
  if(work.adminRoom===s&&s.token===token&&adminRoomVisible()){s.error=error.status?error.message:'예약 신청 내역을 불러오지 못했습니다. 다시 시도해 주세요.';s.data=null;}
  return false;
 }finally{if(work.adminRoom===s&&s.token===token){s.loading=false;adminRoomRender();}}
}
function openAdminRoom(){
 if(server.user.role!=='admin')return;
 work.tab='room-admin';const s=adminRoomState();s.requested=true;
 if(state.route!=='admin')navigate('admin');return loadAdminRoom(1);
}
function adminRoomPanel(){
 const s=adminRoomState(),data=s.data;
 const heading=`<header class="room-admin-head"><div><h2>몰입룸 신청 관리</h2><p>신청 내용을 확인하고 예약을 승인하거나 반려할 수 있습니다.</p></div>${button('room-admin-refresh',icon('refresh-cw')+' 새로고침','sq-secondary',s.loading?'disabled':'')}</header>`;
 const filters=`<div class="room-admin-toolbar"><div class="ws-segment" aria-label="신청 상태">${[['pending','승인 대기'],['history','처리 내역'],['all','전체']].map(([value,label])=>button('room-admin-filter',label,'',`data-filter="${value}" aria-pressed="${s.filter===value}"`)).join('')}</div>${data?`<span>총 ${Number(data.total)||0}건</span>`:''}</div>`;
 let body='';
 if(s.notice)body+=`<p class="room-admin-notice" role="status">${esc(s.notice)}</p>`;
 if(s.error)body+=`<div class="room-admin-empty" role="alert"><strong>내역을 불러오지 못했어요.</strong><p>${esc(s.error)}</p>${button('room-admin-refresh','다시 시도','sq-secondary')}</div>`;
 else if(s.loading&&!data)body+='<div class="room-admin-empty" role="status">신청 내역을 불러오고 있습니다.</div>';
 else if(!data||!data.reservations.length)body+=`<div class="room-admin-empty"><strong>${s.filter==='pending'?'승인 대기 중인 신청이 없습니다.':'표시할 신청 내역이 없습니다.'}</strong><p>새로운 신청이 접수되면 여기에서 확인할 수 있습니다.</p></div>`;
 else{
  body+=`<div class="room-admin-list" aria-busy="${s.loading}">${data.reservations.map(r=>`<article class="room-admin-row"><div class="room-admin-row-main"><div class="room-admin-row-title"><strong>${esc(r.title)}</strong>${roomPill(r)}</div><p>${esc(roomPeriod(r))} / ${esc(roomSlots[r.slot]||'')} <span aria-hidden="true">·</span> ${esc(r.owner.name)}${r.owner.org?' / '+esc(r.owner.org):''}</p><p class="room-admin-purpose">${esc(r.purpose)}</p></div>${button('room-admin-detail','상세 보기','sq-secondary',`data-id="${esc(r.id)}"`)}</article>`).join('')}</div><footer class="room-admin-pages"><span>20개씩 표시</span><nav aria-label="몰입룸 신청 페이지">${button('room-admin-prev','이전','sq-secondary',s.page<=1||s.loading?'disabled':'')}<span>${Number(data.page)||1} / ${Number(data.totalPages)||1}</span>${button('room-admin-next','다음','sq-secondary',s.page>=data.totalPages||s.loading?'disabled':'')}</nav></footer>`;
 }
 return `<section class="room-admin" aria-label="몰입룸 신청 관리">${heading}${filters}${body}</section>`;
}
function openAdminRoomDetail(id){
 const s=adminRoomState(),row=s.data?.reservations.find(x=>String(x.id)===String(id));if(!row)return;
 s.detail=row;s.detailReason='';s.detailError='';renderAdminRoomDetail();
}
function renderAdminRoomDetail(){
 const s=adminRoomState(),r=s.detail;if(!r)return;
 openModal(r.title,'AI 몰입룸 신청',`<section class="ir-detail room-admin-detail">${roomPill(r)}<dl><div><dt>이용 기간</dt><dd>${esc(roomPeriod(r))}</dd></div><div><dt>이용 시간</dt><dd>${esc(roomSlots[r.slot]||'')}</dd></div><div><dt>신청자</dt><dd>${esc(r.owner.name)}<small>${esc(r.owner.org||'')}</small></dd></div></dl><div class="ir-purpose"><h3>이용 목적</h3><p>${esc(r.purpose)}</p></div>${r.reason?`<div class="ir-decision-reason"><h3>처리 사유</h3><p>${esc(r.reason)}</p></div>`:''}${r.canApprove||r.canReject||r.canCancel?`<label class="ir-field"><span>처리 사유 (선택, 신청자와 관리자만 열람)</span><textarea id="room-admin-reason" maxlength="500" rows="2" placeholder="신청자에게 전달할 내용을 적어주세요." ${s.busy?'disabled':''}>${esc(s.detailReason)}</textarea></label>`:''}${s.detailError?`<p class="ir-form-error" role="alert">${esc(s.detailError)}</p>`:''}<div class="ir-detail-actions">${r.canCancel?button('room-admin-cancel','예약 삭제','sq-secondary ws-danger',s.busy?'disabled':''):''}${r.canReject?button('room-admin-reject','반려','sq-secondary',s.busy?'disabled':''):''}${r.canApprove?button('room-admin-approve','승인','sq-primary',s.busy?'disabled':''):''}</div>${r.canCancel?'<p class="room-admin-detail-note">예약 삭제 시 해당 시간이 비워지며 처리 내역은 보관됩니다.</p>':''}</section>`);
 s.detailToken=runtime.detailLoadToken;
}
function confirmAdminRoomDecision(status){
 const s=adminRoomState(),r=s.detail;if(!r||s.busy||!adminRoomVisible()||(status==='approved'&&!r.canApprove)||(status==='rejected'&&!r.canReject)||(status==='cancelled'&&!r.canCancel))return;
 const reason=$('#room-admin-reason')?.value||'';s.detailReason=reason;
 if(reason.length>500){s.detailError='처리 사유는 500자 이내로 입력해 주세요.';renderAdminRoomDetail();return;}
 const label={approved:'승인',rejected:'반려',cancelled:'예약 삭제'}[status];
 const copy=status==='cancelled'?'예약 시간이 비워지고 신청 내역에는 취소로 남습니다.':'신청자에게 처리 결과가 전달됩니다.';
 ask(`${label}할까요?`,copy,()=>commitAdminRoomDecision(status,r.id,r.revision,reason),label);
}
async function commitAdminRoomDecision(status,id,revision,reason){
 const s=adminRoomState(),token=s.detailToken;if(s.busy||!adminRoomVisible())return;
 s.busy=true;s.detailError='';
 $('#sq-dialog-body')?.querySelectorAll('.ir-detail-actions button').forEach(b=>b.disabled=true);
 try{
  const result=await requestAPI('/api/immersion-room/reservations/'+encodeURIComponent(id),'PATCH',{status,expectedRevision:revision,reason});
  if(work.adminRoom!==s||String(server.user.id)!==s.user)return;
  s.notice=`${roomStatuses[result.reservation.status]||'처리'}되었습니다.`;
  if(runtime.detailLoadToken===token&&$('#sq-dialog')?.open)closeModal();
  s.data=null;const loaded=await loadAdminRoom(s.page);
  if(!loaded&&adminRoomVisible())s.notice+=' 처리 결과는 저장되었지만 목록을 새로 불러오지 못했습니다.';
 }catch(error){
  if(work.adminRoom===s&&adminRoomVisible()&&runtime.detailLoadToken===token&&$('#sq-dialog')?.open){s.detailError=error.status?error.message:'처리 결과를 확인하지 못했습니다. 목록을 새로고침해 주세요.';s.busy=false;renderAdminRoomDetail();}
 }finally{if(work.adminRoom===s){s.busy=false;adminRoomRender();}}
}
let roomNotificationGeneration=0;
async function openRoomNotification(target,generation=++roomNotificationGeneration){
 const id=String(target.id||'');if(!id||generation!==roomNotificationGeneration)return;
 closeModal();const s=roomState(),user=s.user;
 if(roomDate(target.startDate)){s.month=target.startDate.slice(0,7);s.selectionAnchor=target.startDate;s.draft.startDate=target.startDate;s.draft.endDate=target.startDate;}
 navigate('immersion-room');
 const viewToken=runtime.detailLoadToken,month=s.month;
 const calendar=loadImmersionRoom(),calendarToken=s.loadToken;
 const [,detail]=await Promise.allSettled([calendar,requestAPI('/api/immersion-room/reservations/'+encodeURIComponent(id),'GET',undefined,{timeoutMs:10000})]);
 if(generation!==roomNotificationGeneration||viewToken!==runtime.detailLoadToken||!roomCurrent(s)||user!==String(server.user.id)||!roomVisible()||s.month!==month||s.loadToken!==calendarToken)return;
 if(detail.status==='fulfilled'&&detail.value.reservation){const row=detail.value.reservation;const index=s.reservations.findIndex(r=>r.id===row.id);if(index<0)s.reservations.push(row);else s.reservations[index]=row;openRoomDetail(row.id);}
 else{s.error='예약 상세를 불러오지 못했습니다. 달력에서 다시 확인해 주세요.';roomRender();}
}
Object.assign(actions,{
 'room-admin-refresh':()=>{const s=adminRoomState();if(!s.loading){s.notice='';return loadAdminRoom(s.page);}},
 'room-admin-filter':b=>{const s=adminRoomState();if(!['pending','history','all'].includes(b.dataset.filter))return;s.filter=b.dataset.filter;s.data=null;s.notice='';return loadAdminRoom(1);},
 'room-admin-prev':()=>{const s=adminRoomState();if(!s.loading&&s.page>1)return loadAdminRoom(s.page-1);},
 'room-admin-next':()=>{const s=adminRoomState();if(!s.loading&&s.data&&s.page<s.data.totalPages)return loadAdminRoom(s.page+1);},
 'room-admin-detail':b=>openAdminRoomDetail(b.dataset.id),
 'room-admin-approve':()=>confirmAdminRoomDecision('approved'),
 'room-admin-reject':()=>confirmAdminRoomDecision('rejected'),
 'room-admin-cancel':()=>confirmAdminRoomDecision('cancelled')
});

// Registration drafts belong to one signed-in user and one target tool in this tab.
// File objects and inspection responses stay in memory; only allowlisted form data
// goes to sessionStorage. Nothing is published by saving or restoring a draft.
const registrationDrafts=new Map();
const registrationFields=['name','desc','usageExample','workTags','platform','type','org','orgId','category','categoryId','owner','visibility','audience','approval','mode','commandProject','commandUser','url','expectedRevision','guide','changes','environment','workflow','installProfile'];
let registrationContext=null,registrationRendering=false;
const registrationBase={register,captureDraft,wizard,openModal,closeModal,navigate};
function registrationUser(){return String(server.user?.id||'');}
function registrationDraftMatchesUser(){return !registrationContext||registrationContext.user===registrationUser();}
function registrationKey(user,target){return `sq-registration-v1:${encodeURIComponent(user)}:${target||'new'}`;}
function removeLegacyRegistrationDraft(user,target){
 const key='ptai.registration-drafts.v1:'+String(user);
 try{const saved=JSON.parse(sessionStorage.getItem(key)||'null');if(!saved||typeof saved!=='object'||Array.isArray(saved))return;delete saved[String(target||'new')];if(Object.keys(saved).length)sessionStorage.setItem(key,JSON.stringify(saved));else sessionStorage.removeItem(key);}catch{}
}
function registrationDraftRevision(){return registrationContext?.revision??null;}
function registrationUsageExampleEdited(){return registrationContext?.exampleEdited===true;}
function clearRegistrationDraft(user=registrationUser(),target=runtime.releaseId,expectedRevision=undefined){
 const key=registrationKey(String(user),target||null),entry=registrationDrafts.get(key);
 let stored;try{stored=JSON.parse(sessionStorage.getItem(key)||'null');}catch{}
 const context=entry?.context||(registrationContext?.key===key?registrationContext:null);
 const revision=context?.revision??stored?.revision??null;
 if(expectedRevision!==undefined&&revision!==expectedRevision)return false;
 registrationDrafts.delete(key);try{sessionStorage.removeItem(key);}catch{}
 removeLegacyRegistrationDraft(user,target);
 if(registrationContext?.key===key)registrationContext=null;
 return true;
}
function settleRegistrationAttempt(user,target,id){
 const key=registrationKey(String(user),target||null),entry=registrationDrafts.get(key);
 const context=entry?.context||(registrationContext?.key===key?registrationContext:null);
 if(entry?.attempt?.id===id)entry.attempt=null;
 if(context?.pending===id){context.pending=null;context.signature=null;}
 try{const stored=JSON.parse(sessionStorage.getItem(key)||'null');if(stored?.pending?.id===id){stored.pending=null;sessionStorage.setItem(key,JSON.stringify(stored));}}catch{}
}
function registrationData(d){
 const data={};for(const key of registrationFields)if(d[key]!==undefined)data[key]=d[key];
 return JSON.parse(JSON.stringify(data));
}
function registrationVisible(){return !!$('#sq-register-form')&&$('#sq-dialog')?.open!==false;}
function registrationDraftAction(){
 return registrationContext?.pending
  ?button('registration-check-result','게시 결과 확인','sq-secondary','type="button"')
  :button('registration-discard','작성 내용 지우기','sq-link','type="button"');
}
function syncRegistrationDraftNotice(){
 const note=$('#sq-registration-save-note');if(!note)return;
 const text=registrationDraftNotice();if(note.textContent!==text)note.textContent=text;
 // Do not replace the form or disturb edits when an earlier request completes.
 const actions=note.nextElementSibling,kind=registrationContext?.pending?'registration-check-result':'registration-discard';
 if(actions&&actions.firstElementChild?.dataset.action!==kind)actions.innerHTML=registrationDraftAction();
 if(actions?.firstElementChild)actions.firstElementChild.disabled=!!(runtime.registrationChecking||runtime.publishBusy);
}
function saveRegistrationDraft(){
 const c=registrationContext,d=runtime.draft;if(!c||!d||c.user!==registrationUser())return;
 const data=registrationData(d),pending=runtime.publishAttempt?(runtime.publishBusy||runtime.publishAttempt.uncertain?runtime.publishAttempt.id:null):c.pending;
 c.pending=pending||null;c.signature=pending?(runtime.publishAttempt?.signature||c.signature):null;
 syncRegistrationDraftNotice();
 if(!d.file&&!pending&&JSON.stringify(data)===c.baseline&&!c.restored){registrationDrafts.delete(c.key);try{sessionStorage.removeItem(c.key);}catch{}return;}
 const identity=JSON.stringify([data,runtime.step,runtime.draftChangeSequence||0]);
 if(identity!==c.savedIdentity||d.file!==c.savedFile){c.revision=Math.max(Date.now(),(c.revision||0)+1);c.savedIdentity=identity;c.savedFile=d.file;}
 const entry={draft:d,step:runtime.step,attempt:runtime.publishAttempt||null,context:c};registrationDrafts.set(c.key,entry);
 const stored={schema:1,user:c.user,target:c.target,savedAt:Date.now(),revision:c.revision,data,step:runtime.step,fileName:d.file?.name||c.fileName||'',pending:pending?{id:pending,signature:runtime.publishAttempt?.signature||c.signature,canCorrect:runtime.publishAttempt?.canCorrect===true}:null};
 // A deliberate clear is different from an untouched blank when reattaching the ZIP.
 if(c.exampleEdited)stored.exampleEdited=true;
 try{sessionStorage.setItem(c.key,JSON.stringify(stored));removeLegacyRegistrationDraft(c.user,c.target);c.storageFailed=false;}
 catch{c.storageFailed=true;}
 if(c.storageFailed)syncRegistrationDraftNotice();
}
function registrationDraftNotice(){
 const c=registrationContext;if(!c)return '';
 if(c.pending&&(runtime.publishBusy||runtime.registrationChecking))return '게시 결과를 확인하고 있습니다. 작성 중인 내용은 그대로 보관됩니다.';
 if(c.pending)return '이전 게시 결과를 확인할 수 있습니다. 다시 게시하려면 같은 입력 내용과 파일을 사용해 주세요. 같은 요청 번호로 확인하고 재시도하므로 중복 등록되지 않습니다.';
 if(c.storageFailed)return '입력 내용과 파일은 이 화면에서 보관 중입니다. 브라우저 저장 공간을 사용할 수 없어 새로고침하면 사라질 수 있습니다.';
 if(c.restored&&c.fileName&&!runtime.draft?.file)return `입력 내용을 복원했습니다. 첨부파일은 다시 선택해 주세요: ${c.fileName}`;
 return '입력 내용은 이 탭에 임시 보관됩니다. 창을 닫아도 이어서 작성할 수 있습니다. 새로고침한 뒤에는 파일을 다시 선택해 주세요.';
}
function forgetRegistrationDraft(){
 const c=registrationContext;if(!c)return;
 clearRegistrationDraft(c.user,c.target);
}
function restoreRegistrationDraft(user,target){
 const key=registrationKey(user,target),memory=registrationDrafts.get(key);
 if(memory){registrationContext=memory.context;runtime.draft=memory.draft;runtime.step=memory.step;runtime.publishAttempt=memory.attempt;return true;}
 let stored;try{stored=JSON.parse(sessionStorage.getItem(key)||'null');}catch{return false;}
 if(!stored){
  // Preserve descriptive drafts made by the previously published client. The
  // old format never saved files or publication receipts, so do not invent any.
  try{const legacy=JSON.parse(sessionStorage.getItem('ptai.registration-drafts.v1:'+user)||'null')?.[String(target||'new')];if(legacy)stored={schema:1,user,target,savedAt:legacy.at,revision:legacy.at,data:legacy.data,step:legacy.step};}catch{}
 }
 if(!stored||stored.schema!==1||stored.user!==user||stored.target!==target||!stored.data||typeof stored.data!=='object'||Array.isArray(stored.data)||!Number.isFinite(stored.savedAt)||Date.now()-stored.savedAt>86400000)return false;
 if(stored.data.audience!==undefined&&(!Array.isArray(stored.data.audience)||stored.data.audience.some(v=>typeof v!=='string')))return false;
 for(const field of registrationFields)if(Object.hasOwn(stored.data,field)&&!['audience','approval','expectedRevision','workflow','installProfile'].includes(field)&&typeof stored.data[field]!=='string')return false;
 const d=freshDraft(target?getItem(target):null);
 for(const field of registrationFields)if(Object.hasOwn(stored.data,field))d[field]=stored.data[field];
 // Browser form values are text, booleans or JSON metadata; never hydrate File,
 // auth material, inspection state, or arbitrary runtime fields from storage.
 d.file=null;d.sample=false;d.packageInspection=null;
 const pending=stored.pending&&/^[a-f0-9-]{36}$/i.test(stored.pending.id||'')&&typeof stored.pending.signature==='string'?stored.pending:null;
 registrationContext={key,user,target,baseline:'',restored:true,revision:Number.isFinite(stored.revision)?stored.revision:stored.savedAt,fileName:String(stored.fileName||''),pending:pending?.id||null,signature:pending?.signature};
 registrationContext.exampleEdited=stored.exampleEdited===true;
 runtime.draft=d;runtime.step=d.mode==='file'?Math.min(Number(stored.step)||1,2):Math.max(1,Math.min(Number(stored.step)||1,3));
 runtime.publishAttempt=pending?{id:pending.id,signature:pending.signature,target,file:null,uncertain:true,restored:true,canCorrect:pending.canCorrect===true}:null;
 return true;
}
captureDraft=function(){
 if(registrationRendering||!runtime.draft)return;
 registrationBase.captureDraft();
 if(runtime.step===1){
  // Disabled placeholders are omitted by FormData. Never resend a removed
  // category from the previous draft if the user has not picked a new one.
  const fields=$('#sq-register-form')?.elements;
  for(const key of ['org','category'])if(fields?.[key]&&!fields[key].value){
   runtime.draft[key]='';delete runtime.draft[key+'Id'];
  }
 }
 saveRegistrationDraft();
};
register=function(id){
 const target=id?Number(id):null;
 if(runtime.publishBusy&&target!==(runtime.releaseId||null)){announce('게시 결과를 확인하고 있습니다. 잠시 기다려 주세요.');return;}
 if(registrationVisible())captureDraft();else saveRegistrationDraft();
 const user=registrationUser();runtime.releaseId=target;
 if(!user){announce('로그인 정보를 불러온 뒤 다시 등록해 주세요.');return;}
 runtime.draftOwner=server.user.id;
 if(!restoreRegistrationDraft(user,target)){
  runtime.draft=freshDraft(target?getItem(target):null);runtime.step=1;runtime.publishAttempt=null;
  registrationContext={key:registrationKey(user,target),user,target,baseline:JSON.stringify(registrationData(runtime.draft))};
 }
 wizard();
};
wizard=function(){
 if(!runtime.draft)return;
 if(registrationContext&&registrationContext.user!==registrationUser()){
  runtime.draft=null;runtime.publishAttempt=null;registrationContext=null;registrationBase.closeModal();announce('로그인한 사용자가 바뀌었습니다. 도구 등록을 다시 열어 주세요.');return;
 }
 registrationRendering=true;
 try{registrationBase.wizard();}finally{registrationRendering=false;}
 const form=$('#sq-register-form');
 if(form&&registrationContext){
  form.insertAdjacentHTML('afterbegin',`<div class="sq-callout" data-registration-draft><p id="sq-registration-save-note" role="status">${esc(registrationDraftNotice())}</p><div class="sq-actions">${registrationDraftAction()}</div></div>`);
 }
 saveRegistrationDraft();
};
openModal=function(...args){
 if(!registrationRendering&&registrationVisible())captureDraft();
 return registrationBase.openModal(...args);
};
closeModal=function(){if(registrationVisible())captureDraft();return registrationBase.closeModal();};
navigate=function(...args){if(registrationVisible())captureDraft();return registrationBase.navigate(...args);};
actions['close-dialog']=closeModal;
actions['resume-draft']=()=>wizard();
actions['registration-discard']=()=>{
 if(runtime.publishBusy||runtime.publishAttempt?.uncertain||registrationContext?.pending){announce('게시 결과를 먼저 확인해 주세요. 작성 내용은 보관하고 있습니다.');return;}
 const original=registrationContext;
 ask('작성 중인 내용을 지울까요?','이 탭에 보관된 입력 내용과 첨부파일 선택을 지웁니다. 이미 게시한 도구에는 영향을 주지 않습니다.',()=>{
  if(original!==registrationContext||runtime.publishBusy||runtime.publishAttempt?.uncertain||registrationContext?.pending)return;
  const target=runtime.releaseId;forgetRegistrationDraft();runtime.draft=null;runtime.publishAttempt=null;register(target);
 },'내용 지우기');
};
actions['registration-check-result']=async()=>{
 const c=registrationContext;if(!c?.pending||runtime.registrationChecking||runtime.publishBusy)return;
 if(!registrationDraftMatchesUser())throw Error('로그인한 사용자가 바뀌었습니다. 도구 등록을 다시 열어 주세요.');
 const draft=runtime.draft,revision=registrationDraftRevision(),viewToken=runtime.detailLoadToken,requestId=c.pending;
 runtime.registrationChecking=true;syncRegistrationDraftNotice();
 try{
  const result=await requestAPI(`/api/publish-requests/${encodeURIComponent(requestId)}`,'GET',undefined,{timeoutMs:5000,redirectOnAuth:false});
  if(c.user!==registrationUser())return;
  if(result.status!=='confirmed'||!Number.isInteger(result.id)||result.id<1||c.target&&result.id!==c.target)throw Error('게시 완료 여부를 아직 확인하지 못했습니다. 잠시 후 다시 확인하거나 등록 관리에서 결과를 확인해 주세요. 입력 내용은 보관하고 있습니다.');
  const ownsDraft=c===registrationContext&&runtime.draft===draft&&registrationDraftRevision()===revision;
  clearRegistrationDraft(c.user,c.target,revision);
  if(runtime.publishAttempt?.id===requestId)runtime.publishAttempt=null;
  settleRegistrationAttempt(c.user,c.target,requestId);
  if(ownsDraft){runtime.draft=null;runtime.newId=result.id;}
  if(!ownsDraft||viewToken!==runtime.detailLoadToken&&!registrationVisible()||c.user!==registrationUser()){announce('게시가 완료되었습니다. 등록 관리에서 확인할 수 있습니다.');return;}
  openModal('게시를 완료했습니다.','게시 결과 확인',`<div class="sq-callout">도구 ID ${result.id}의 게시 결과를 확인했습니다. 임시 작성 내용은 정리했습니다.</div>${button('published-detail','게시한 도구 보기','sq-primary')}`);
 }finally{runtime.registrationChecking=false;saveRegistrationDraft();}
};
for(const eventName of ['input','change'])root.addEventListener(eventName,event=>{
 const field=event.target;if(!field.closest?.('#sq-register-form')||!runtime.draft)return;
 runtime.draftChangeSequence=(runtime.draftChangeSequence||0)+1;
 if(field.name==='usageExample'&&registrationContext)registrationContext.exampleEdited=true;
 if(field.name==='org'||field.name==='category'){
  const rows=field.name==='org'?organizations:server.categories;
  runtime.draft[field.name+'Id']=rows?.find(row=>row.name===field.value)?.id;
 }
 if(field.type!=='file')captureDraft();
});
$('#sq-dialog').addEventListener('cancel',()=>{if(registrationVisible())captureDraft();});
$('#sq-dialog').addEventListener('close',()=>{if(!$('#sq-dialog').open&&$('#sq-register-form'))captureDraft();});
window.addEventListener('beforeunload',event=>{
 if(registrationVisible())captureDraft();else saveRegistrationDraft();
 if(runtime.publishBusy||runtime.publishAttempt?.uncertain||registrationContext?.storageFailed){event.preventDefault();event.returnValue='';}
});

// Zero activity is a list of available tools, not evidence of popularity.
function updateCatalogActivityLabels(){
 if(state.route!=='home')return;
 const rows=filtered(true),hasRank=rows.some(row=>rankMetrics(row).score>0),hasDownloads=rows.some(row=>row.downloads>0),isPeople=state.rankMode==='people';
 if(!isPeople){
  $('#sq-chart-title').textContent=hasRank?'동료들이 많이 찾는 도구':'등록된 도구';
  $('#sq-rank-range').textContent=hasRank?(state.rankMode==='recent'?'실시간 순위':'누적 순위'):'등록 도구';
 }
 $('#sq-download-title').textContent=hasDownloads?'최다 다운로드 도구':'먼저 살펴볼 도구';
 const subtitle=$('#sq-download-title')?.parentElement?.querySelector('p');if(subtitle)subtitle.textContent=hasDownloads?'동료들이 자주 꺼내 쓰는 도구.':'아직 다운로드 기록이 없습니다. 필요한 도구를 살펴보세요.';
 // Keep the number's grid cell even when activity is too low to rank the tools.
 $$('.sq-rank-number').forEach(node=>{node.removeAttribute('hidden');node.classList.toggle('is-unranked',!isPeople&&!hasRank);});
}
const experienceRanks=renderRanks;
renderRanks=function(){experienceRanks();updateCatalogActivityLabels();};

// A recommendation belongs to a checked release. Public summaries may disclose
// the badge alone; the authenticated detail remains the source for its reason.
function recommendationActive(item){return item?.recommendationBadge?.active===true;}
function recommendationBadgeHTML(item){
 if(!recommendationActive(item))return '';
 return `<button type="button" class="sq-recommendation-badge cursor-interaction" data-action="recommendation-info" data-id="${Number(item.id)}" aria-label="${esc(item.name)} 추천 이유 보기" aria-haspopup="dialog">${icon('star')}<span>추천</span></button>`;
}
const recommendationCard=card;
card=function(item,...args){
 const markup=recommendationCard(item,...args);
 // Keep the existing card body, metric controls and layout. Put all compact
 // metadata in one row, without nesting an interactive badge in the main button.
 const meta=`<div class="sq-tool-metadata">${recommendationBadgeHTML(item)}<span class="sq-tool-type sq-type-label" data-type="${esc(item.type)}">${esc(typeLabel(item.type))}</span><span class="sq-tool-organization" title="${esc(item.org)}">${esc(item.org)}</span></div>`;
 return markup.replace(`<div class="sq-tool-footer"><span>${esc(item.org)}</span>`,`<div class="sq-tool-footer">${meta}`)
  .replace(`<span class="sq-tool-kind">${esc(item.platform)} · <span class="sq-type-label" data-type="${esc(item.type)}">${esc(item.type)}</span></span>`,`<span class="sq-tool-kind">${esc(item.platform)}</span>`);
};
const recommendationOriginalSort=Core.sort;
Core.sort=function(rows,order){
 const sorted=recommendationOriginalSort(rows,order);
 if(state.route!=='browse'||String(state.query||'').trim()||order!=='discovery')return sorted;
 // Stable partition after the established editorial ordering, before pagination.
 return [...sorted.filter(recommendationActive),...sorted.filter(item=>!recommendationActive(item))];
};
function recommendationDetailHTML(item){
 const data=item?.recommendationBadge;
 if(item?.access!=='approved'||!data?.active||!data.reason||!Number.isSafeInteger(data.reviewedVersion))return '';
 return `<section id="sq-recommendation-reason" class="sq-recommendation-reason" aria-labelledby="sq-recommendation-title" tabindex="-1"><div class="sq-recommendation-heading"><span>${icon('star')}<h3 id="sq-recommendation-title">추천하는 이유</h3></span><small>확인한 버전 v${data.reviewedVersion}</small></div><p>${esc(data.reason)}</p></section>`;
}
const recommendationOriginalDetail=detail;
detail=async function(id,tab='intro'){
 const user=String(server.user.id);
 await recommendationOriginalDetail(id,tab);
 if(user!==String(server.user.id)||tab!=='intro'||!$('#sq-dialog')?.open||runtime.detailId!==Number(id)||runtime.detailTab!=='intro'||activeDetailView!==Number(id))return;
 const html=recommendationDetailHTML(getItem(id));
 $('#sq-recommendation-reason')?.remove();
 if(html){$('#sq-dialog-body .sq-detail-hero')?.insertAdjacentHTML('afterend',html);mountIcons();}
};
actions['recommendation-info']=async b=>{
 const id=Number(b.dataset.id),user=String(server.user.id);
 await detail(id,'intro');
 if(user===String(server.user.id)&&activeDetailView===id&&runtime.detailId===id&&$('#sq-dialog')?.open){$('#sq-recommendation-reason')?.focus({preventScroll:true});$('#sq-recommendation-reason')?.scrollIntoView({block:'nearest'});}
};

function recommendationAdminControl(item){
 if(server.user.role!=='admin'||state.route!=='admin'||item.deleted)return '';
 const data=item.recommendationBadge||{},review=data.status==='needs_review',active=!review&&data.active===true;
 const label=review?'재확인 필요':active?'추천 중':'추천하기';
 const hint=review?'새 버전을 확인하고 다시 추천하거나 해제합니다.':active?'추천 이유를 수정하거나 추천을 해제합니다.':'추천 이유를 작성합니다.';
 return button('recommendation-settings',icon('star')+label,'sq-link ws-recommendation-control',
  `type="button" data-id="${Number(item.id)}" aria-label="${esc(item.name)} ${label}" aria-pressed="${active}" aria-haspopup="dialog" title="${hint}"${review?' data-status="needs_review"':''}`);
}
let recommendationEditor=null;
function recommendationCurrent(s){return !!s&&recommendationEditor===s&&s.user===String(server.user.id)&&server.user.role==='admin';}
function recommendationVisible(s){return recommendationCurrent(s)&&s.view===runtime.detailLoadToken&&$('#sq-dialog')?.open;}
function recommendationControls(s){
 if(!recommendationVisible(s))return;
 for(const selector of ['#ws-recommendation-reason','[data-action="recommendation-save"]','[data-action="recommendation-remove"]','[data-action="recommendation-remove-confirm"]']){
  const node=$(selector);if(node){node.disabled=!!(s.busy||s.done||s.reloadRequired);node.setAttribute?.('aria-busy',String(s.busy));}
 }
 const reload=$('[data-action="recommendation-reload"]');if(reload)reload.disabled=s.busy;
}
function recommendationError(s,message,reload=false){
 if(!recommendationVisible(s))return;
 const error=$('#ws-recommendation-error');if(error){error.hidden=false;error.textContent=message;error.focus?.();}
 const recovery=$('#ws-recommendation-recovery');if(recovery)recovery.hidden=!reload;
}
function renderRecommendationEditor(s){
 const item=s.item,data=item.recommendationBadge||{},review=data.status==='needs_review',hasRecommendation=data.active||review;
 const body=s.removal?`<p class="sq-note">${esc(item.name)}의 추천 표시를 해제합니다. 도구와 파일은 그대로 유지됩니다.</p>`:`<div class="ws-recommendation-summary"><span class="ws-recommendation-symbol">${icon('star')}</span><div><strong>${esc(item.name)}</strong><span>현재 버전 v${Number(item.active)}${hasRecommendation&&Number.isSafeInteger(data.reviewedVersion)?` / 이전 확인 v${data.reviewedVersion}`:''}</span></div></div>${review?'<p class="sq-callout" role="status">새 버전이 등록되어 추천 표시가 잠시 해제되었습니다. 현재 버전의 내용을 확인한 뒤 다시 추천해 주세요.</p>':''}<label class="sq-field"><span>추천하는 이유 <small>필수</small></span><textarea id="ws-recommendation-reason" rows="4" maxlength="300" required placeholder="어떤 업무에 유용하고, 어떤 점을 확인했는지 적어 주세요.">${esc(s.reason)}</textarea><small>이 도구를 조회할 수 있는 사용자에게 표시됩니다. 현재 버전 v${Number(item.active)}에 대한 추천으로 저장됩니다.</small></label>`;
 const save=s.removal?button('recommendation-remove-confirm','추천 해제','sq-primary','type="button"'):button('recommendation-save',review?'현재 버전 다시 추천':'추천 저장','sq-primary','type="button"');
 const cancel=s.removal?button('recommendation-remove-cancel','돌아가기','sq-secondary','type="button"'):button('recommendation-cancel','취소','sq-secondary','type="button"');
 openModal(s.removal?'추천을 해제할까요?':'추천 설정','도구 관리',`<div class="ws-recommendation-editor">${body}<div><p id="ws-recommendation-error" class="sq-error" role="alert" tabindex="-1" hidden></p><div id="ws-recommendation-recovery" hidden>${button('recommendation-reload','최신 상태 확인','sq-link','type="button"')}</div></div><div class="sq-actions ws-recommendation-actions">${!s.removal&&hasRecommendation?button('recommendation-remove','추천 해제','sq-link ws-danger','type="button"'):''}<span></span>${cancel}${save}</div></div>`);
 s.view=runtime.detailLoadToken;recommendationControls(s);
}
async function openRecommendationEditor(id){
 if(server.user.role!=='admin')return;
 // A dismissed read can be replaced immediately. Only an in-flight mutation
 // blocks another editor until its outcome is known.
 if(recommendationCurrent(recommendationEditor)&&recommendationEditor.saving){announce('추천 저장 결과를 확인하고 있습니다. 잠시 기다려 주세요.');return;}
 const s={id:Number(id),user:String(server.user.id),busy:true,done:false,item:null};recommendationEditor=s;
 openModal('추천 설정','도구 관리','<div class="ws-empty" role="status"><h3>현재 버전을 확인하고 있습니다.</h3></div>');s.view=runtime.detailLoadToken;
 try{
  const item=await requestAPI(`/api/tools/${s.id}`,'GET',null,{timeoutMs:10000,redirectOnAuth:false});
  if(!recommendationVisible(s))return;
  if(item.id!==s.id||item.deleted||!Number.isSafeInteger(item.revision)||!Number.isSafeInteger(item.active)||!item.recommendationBadge)throw Error('현재 도구 정보를 확인하지 못했습니다. 최신 상태를 다시 확인해 주세요.');
  s.item=item;s.reason=item.recommendationBadge.reason||'';s.busy=false;renderRecommendationEditor(s);
 }catch(error){
  if(!recommendationVisible(s))return;
  s.busy=false;openModal('추천 정보를 불러오지 못했습니다','도구 관리',`<p class="sq-error" role="alert">${esc(error.message||'다시 시도해 주세요.')}</p><div class="sq-actions">${button('recommendation-cancel','닫기','sq-secondary')}${button('recommendation-reload','최신 상태 확인','sq-primary')}</div>`);s.view=runtime.detailLoadToken;
 }finally{s.busy=false;}
}
async function saveRecommendation(enabled){
 const s=recommendationEditor;if(!s?.item||!recommendationVisible(s)||s.busy||s.done||s.reloadRequired)return;
 if(!enabled&&!s.removal)return;
 const reason=enabled?String($('#ws-recommendation-reason')?.value||'').trim():'';
 if(enabled&&(!reason||reason.length>300)){recommendationError(s,'추천하는 이유를 1~300자로 입력해 주세요.');$('#ws-recommendation-reason')?.focus();return;}
 s.reason=reason;s.busy=true;s.saving=true;recommendationControls(s);
 try{
  const result=await requestAPI(`/api/tools/${s.id}/recommendation`,'PUT',{enabled,reason,expectedRevision:s.item.revision},{timeoutMs:15000,redirectOnAuth:false});
  // pending only describes audit delivery; the recommendation is committed.
  if(!result.ok||!Number.isSafeInteger(result.revision)||!result.recommendationBadge){const error=Error('저장 결과를 다시 확인해야 합니다.');error.uncertain=true;throw error;}
  s.done=true;
  if(!recommendationCurrent(s))return;
  const item=getItem(s.id);if(item&&result.revision>=item.revision){item.revision=result.revision;item.recommendationBadge=result.recommendationBadge;}
  if(recommendationVisible(s))closeModal();s.completionView=runtime.detailLoadToken;
  await afterWorkspaceSave(async()=>{await refresh();if(recommendationCurrent(s)&&s.completionView===runtime.detailLoadToken&&!$('#sq-dialog')?.open)announce(enabled?'추천을 저장했습니다.':'추천을 해제했습니다.');});
 }catch(error){
  if(!recommendationCurrent(s))return;
  if(s.done){if(s.completionView===runtime.detailLoadToken&&!$('#sq-dialog')?.open)showError(error);return;}
  s.reloadRequired=!!error.uncertain||error.status===409;
  recommendationError(s,error.uncertain?'저장 응답을 확인하지 못했습니다. 다시 저장하기 전에 최신 상태를 확인해 주세요.':error.status===409?'다른 변경사항이 먼저 저장되었습니다. 최신 버전과 추천 상태를 확인한 뒤 다시 설정해 주세요.':error.message||'추천을 저장하지 못했습니다.',s.reloadRequired);
 }finally{s.busy=false;s.saving=false;recommendationControls(s);}
}
actions['recommendation-settings']=b=>openRecommendationEditor(b.dataset.id);
actions['recommendation-save']=()=>saveRecommendation(true);
actions['recommendation-remove-confirm']=()=>saveRecommendation(false);
actions['recommendation-cancel']=()=>{if(recommendationVisible(recommendationEditor))closeModal();};
actions['recommendation-reload']=()=>{const s=recommendationEditor;if(recommendationVisible(s)&&!s.busy&&!s.done)return openRecommendationEditor(s.id);};
actions['recommendation-remove']=()=>{const s=recommendationEditor;if(!recommendationVisible(s)||s.busy||s.done||s.reloadRequired)return;s.reason=$('#ws-recommendation-reason')?.value||s.reason;s.removal=true;renderRecommendationEditor(s);};
actions['recommendation-remove-cancel']=()=>{const s=recommendationEditor;if(!recommendationVisible(s)||s.busy||s.done||s.reloadRequired)return;s.removal=false;renderRecommendationEditor(s);};
// The shared click handler re-enables its button after every request. Own this
// small action group so an uncertain save stays locked until its read-only check.
root.addEventListener('click',event=>{
 const b=event.target.closest('button'),action=b?.dataset.action;
 if(!action?.startsWith('recommendation-')||!root.contains(b)||b.disabled||typeof actions[action]!=='function')return;
 event.preventDefault();event.stopImmediatePropagation();b.disabled=true;
 return Promise.resolve().then(()=>actions[action](b)).catch(showError).finally(()=>{if(b.isConnected)b.disabled=false;recommendationControls(recommendationEditor);});
},true);

// Use the current release's declared installation name in cards and details.
function toolInstallationIdentity(item){
 if(item?.access!=='approved')return null;
 const kind=({'Skill':'skill','MCP/Tool':'mcp','플러그인/하네스':'plugin'})[item.type];
 if(!kind)return null;
 const identity=item.installationIdentity;
 if(identity!==undefined){
  if(!identity||identity.kind!==kind||identity.release!==item.active||typeof identity.name!=='string'||!identity.name.trim())return null;
  return {kind,name:identity.name.trim(),label:({skill:'설치 스킬명',mcp:'MCP 이름',plugin:'플러그인명'})[kind]};
 }
 if(kind==='skill'&&typeof item.installedSkillName==='string'&&item.installedSkillName.trim())return {kind,name:item.installedSkillName.trim(),label:'설치 스킬명'};
 return null;
}

function installedSkillNameHTML(item){
 const identity=toolInstallationIdentity(item);
 if(!identity)return '';
 return `<p id="sq-installed-skill-name" class="sq-installed-skill-name"><span>${esc(identity.label)}</span><code>${esc(identity.name)}</code><button type="button" class="sq-copy-name" data-action="copy-installation-name" aria-label="${esc(identity.label)} 복사">복사</button></p>`;
}

const installationIdentityOriginalCard=card;
card=function(item,...args){
 const markup=installationIdentityOriginalCard(item,...args),identity=toolInstallationIdentity(item);
 const label=identity?identity.label+' '+identity.name:'';
 const name=identity?`<span class="sq-tool-installation-name" data-kind="${identity.kind}" title="${esc(label)}" aria-label="${esc(label)}">${esc(identity.name)}</span>`:'<span class="sq-tool-installation-name" aria-hidden="true"></span>';
 const title=`<h3>${esc(item.name)}</h3>`,platform=`<span class="sq-tool-kind">${esc(item.platform)}</span>`;
 if(markup.includes('<div class="sq-tool-top">')&&markup.includes(title)&&markup.includes(platform)){
  const heading=`<div class="sq-tool-heading"><h3 title="${esc(item.name)}">${esc(item.name)}</h3><div class="sq-tool-identity-row">${name}<span class="sq-tool-kind" title="${esc(item.platform)}">${esc(item.platform)}</span></div></div>`;
  return markup.replace(title,'').replace(platform,heading);
 }
 return markup.replace('</h3>',`</h3>${name}`);
};

const skillIdentityOriginalDetail=detail;
detail=async function(id,tab='intro'){
 const user=String(server.user.id);
 const result=await skillIdentityOriginalDetail(id,tab);
 if(result===false||user!==String(server.user.id)||tab!=='intro'||!$('#sq-dialog')?.open||runtime.detailId!==Number(id)||runtime.detailTab!=='intro'||activeDetailView!==Number(id))return result;
 const hero=$('#sq-dialog-body .sq-detail-hero');
 if(!hero)return result;
 $('#sq-installed-skill-name')?.remove();
 const markup=installedSkillNameHTML(getItem(id));
 if(markup)hero.insertAdjacentHTML('beforeend',markup);
 return result;
};

function toolShareUrl(id, pageUrl = location.href) {
 if (!Number.isSafeInteger(id) || id < 1) return '';
 try {
  const url = new URL(pageUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
  url.search = '';
  url.hash = '';
  url.searchParams.set('tool', String(id));
  return url.href;
 } catch {
  return '';
 }
}

async function copyToolShareLink(trigger) {
 const id = Number(trigger.dataset.id);
 const dialog = $('#sq-dialog');
 const view = runtime.detailLoadToken;
 const user = server.user.id;
 const current = () => trigger.isConnected && dialog?.open && activeDetailView === id &&
  runtime.detailId === id && runtime.detailLoadToken === view && server.user.id === user;
 if (!current()) return;
 const url = toolShareUrl(id);
 if (!url) return;

 const finish = () => {
  $('#sq-tool-share-url')?.closest('.sq-tool-share-manual')?.remove();
  announce('링크를 복사했습니다.');
 };
 try {
  if (navigator.clipboard?.writeText) {
   await navigator.clipboard.writeText(url);
   if (current()) finish();
   return;
  }
 } catch {
  // Use a selectable field in the open dialog if browser clipboard access fails.
 }
 if (!current()) return;

 let field = $('#sq-tool-share-url');
 if (!field) {
  $('#sq-dialog-body').insertAdjacentHTML('afterbegin', `
   <label class="sq-tool-share-manual">
    <span>공유 링크</span>
    <input id="sq-tool-share-url" type="text" readonly spellcheck="false" value="${esc(url)}">
   </label>`);
  field = $('#sq-tool-share-url');
 }
 field.focus();
 field.select();
 try {
  if (document.execCommand?.('copy') === true) {
   finish();
   return;
  }
 } catch {
  // The selected link remains available for manual copying.
 }
 announce('선택한 주소를 Ctrl+C 또는 복사 메뉴로 복사하세요.');
}

async function copyDetailText(code,copied){
 if(!code||!code.isConnected||!$('#sq-dialog')?.open)return;
 try{
  if(navigator.clipboard?.writeText){
   await navigator.clipboard.writeText(code.textContent);
   if(code.isConnected)announce(copied);
   return;
  }
 }catch{/* On intranet HTTP, keep a manual copy path. */}
 if(!code.isConnected)return;
 const range=document.createRange(),selection=window.getSelection();
 range.selectNodeContents(code);selection.removeAllRanges();selection.addRange(range);
 try{if(document.execCommand?.('copy')){selection.removeAllRanges();announce(copied);return;}}catch{}
 announce('선택한 내용을 Ctrl+C 또는 복사 메뉴로 복사하세요.');
}
actions['copy-usage-example']=trigger=>copyDetailText(trigger.closest('.sq-usage-example')?.querySelector('code'),'AI 사용 예시를 복사했습니다.');
actions['copy-installation-name']=trigger=>copyDetailText(trigger.closest('#sq-installed-skill-name,.sq-install-prompt')?.querySelector('code'),
 trigger.closest('.sq-install-prompt')?'설치 요청을 복사했습니다.':'이름을 복사했습니다.');

actions['copy-tool-link'] = copyToolShareLink;

const toolShareOriginalModal = openModal;
openModal = function (...args) {
 $('#sq-tool-share')?.remove();
 return toolShareOriginalModal(...args);
};

const toolShareOriginalDetail = detail;
detail = async function (id, tab = 'intro') {
 const user = server.user.id;
 const result = await toolShareOriginalDetail(id, tab);
 const toolId = Number(id);
 if (result === false || server.user.id !== user || !$('#sq-dialog')?.open ||
     activeDetailView !== toolId || runtime.detailId !== toolId || runtime.detailTab !== tab) return result;
 const controls = $('#sq-dialog .sq-modal-head-actions');
 if (controls && !$('#sq-tool-share')) {
  controls.insertAdjacentHTML('afterbegin', button('copy-tool-link', icon('copy') + '<span>링크 복사</span>',
   'sq-secondary sq-tool-share', `id="sq-tool-share" type="button" data-id="${toolId}"`));
  mountIcons();
 }
 return result;
};

// Store links use the normal authenticated detail flow after the initial bootstrap.
function initialToolLink(search){
 const params=new URLSearchParams(search),ids=params.getAll('tool'),tabs=params.getAll('tab');
 // Keep the existing AX catalog entry and reject ambiguous identifiers/tabs.
 if(params.getAll('view').includes('ax')||ids.length!==1||!/^[1-9][0-9]*$/.test(ids[0])||tabs.length>1)return null;
 const id=Number(ids[0]),tab=tabs.length?tabs[0]:'intro';
 if(!Number.isSafeInteger(id)||id<=0||!['intro','versions','comments'].includes(tab))return null;
 return {id,tab};
}
const toolLinkInitialToken=runtime.detailLoadToken,toolLinkInitialRoute=state.route;
let toolLinkInitialPending=initialToolLink(typeof location==='undefined'?'':location.search);
async function openInitialToolLink(refreshed){
 const link=toolLinkInitialPending;toolLinkInitialPending=null;
 if(refreshed!==true||!server.authMode||!link)return false;
 // A choice made during bootstrap, including a dismissed dialog, wins over a link.
 if(runtime.detailLoadToken!==toolLinkInitialToken||state.route!==toolLinkInitialRoute||$('#sq-dialog')?.open||$('#sq-confirm')?.open)return false;
 return detail(link.id,link.tab);
}

// END WORKSPACE EXTENSION
refresh().then(openInitialToolLink).catch(showError);setInterval(()=>{if(!document.hidden&&!$('#sq-dialog').open&&!runtime.requestBusy)refresh().catch(showError);},300000);

})();
