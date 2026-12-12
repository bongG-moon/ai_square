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
