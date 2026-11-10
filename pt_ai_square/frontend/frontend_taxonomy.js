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
