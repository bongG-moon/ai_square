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
