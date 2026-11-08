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
