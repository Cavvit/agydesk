const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const app=$('#app');

/* ---------- Veri & Gerçek Obsidian Kasası ---------- */
let vaultTree=[];
let kasalarData=[];
let spacesData=[];
let rootDocsData=[];
let allSources=[];
let backlinksMap={};
let _vaultSummaryLoaded=false;
let _vaultFullLoaded=false;
const VAULT_SUMMARY_CACHE_KEY='agydesk_vault_summary_v1';
function hydrateVaultSummaryCache(){
  try{
    const raw=localStorage.getItem(VAULT_SUMMARY_CACHE_KEY);
    if(!raw) return false;
    const c=JSON.parse(raw);
    if(!c||!Array.isArray(c.spaces)||!c.spaces.length) return false;
    spacesData=c.spaces;
    kasalarData=Array.isArray(c.kasalar)?c.kasalar:[];
    rootDocsData=Array.isArray(c.root_docs)?c.root_docs:[];
    window.spacesData=spacesData;
    window.kasalarData=kasalarData;
    _vaultSummaryLoaded=true;
    return true;
  }catch(_){ return false; }
}
function saveVaultSummaryCache(spaces,kasalar,rootDocs){
  try{
    const liteSpaces=(spaces||[]).map(s=>({
      id:s.id,title:s.title,icon:s.icon,accent:s.accent,tag:s.tag,desc:s.desc,
      count_kasas:s.count_kasas||0,counts:s.counts||{notes:0,docs:0,images:0,total:0},mtime:s.mtime||0
    }));
    const liteKasas=(kasalar||[]).map(k=>({
      key:k.key,space:k.space,title:k.title,icon:k.icon,accent:k.accent,tag:k.tag,desc:k.desc,
      mtime:k.mtime||0,index_id:k.index_id||null,counts:k.counts||{notes:0,docs:0,images:0,total:0},
      previews:(k.previews||[]).slice(0,4)
    }));
    const liteRoots=(rootDocs||[]).map(d=>({
      id:d.id,rel:d.rel,title:d.title,icon:d.icon,ext:d.ext,space:d.space,spaces:d.spaces,global:d.global
    }));
    localStorage.setItem(VAULT_SUMMARY_CACHE_KEY,JSON.stringify({spaces:liteSpaces,kasalar:liteKasas,root_docs:liteRoots}));
  }catch(_){}
}
let currentSpace='all';
let currentKasa='all';
let kasaSearchQ='';
let kasaViewMode=localStorage.getItem('agydesk_kview')||'grid';
let draggedKasaKey=null;
let tree=[];

const SPACE_ACCENTS=['#e0a458','#79c0ff','#7bc47f','#f0883e','#bc8cff','#ff7b72','#3fb950','#f1e05a'];
const ICON_POOL=[
  ['📘','Ders Kasası'],['🎓','Akademik Dönem'],['🚀','İleri Dönem / Proje'],['🗂','Belgeler & Arşiv'],
  ['⚡','Elektrik & Enerji'],['∿','Kontrol & Sinyal'],['📡','Haberleşme & RF'],['🛰','Tasarım & İHA'],
  ['🌩','Yüksek Gerilim'],['🎛️','Lab & Otomasyon'],['⚛️','Fizik & Yarıiletken'],['🥑','Seçmeli & Genel'],
  ['💻','Yazılım & Kod'],['🧪','Araştırma & Makale'],['📄','Resmi Evrak / CV']
];
function getSpaceObj(id){
  return spacesData.find(s=>s.id===id)||null;
}
function isRootDocGlobal(d){
  if(!d) return false;
  if(d.global===true||d.space==='all'||d.space==='global'||d.space==='*') return true;
  return Array.isArray(d.spaces)&&d.spaces.some(s=>s==='all'||s==='global'||s==='*');
}
function rootDocSpacesList(d){
  if(!d) return [];
  if(isRootDocGlobal(d)) return ['all'];
  if(Array.isArray(d.spaces)&&d.spaces.length) return d.spaces.filter(Boolean);
  return d.space?[d.space]:[];
}
function rootDocMatchesSpace(d,spaceId){
  if(!d) return false;
  if(!spaceId||spaceId==='all') return isRootDocGlobal(d);
  if(isRootDocGlobal(d)) return true;
  return rootDocSpacesList(d).includes(spaceId);
}
function rootDocOnlyInSpace(d,spaceId){
  if(!d||!spaceId||spaceId==='all'||isRootDocGlobal(d)) return false;
  return rootDocSpacesList(d).includes(spaceId);
}
function rootDocScopeBadge(d){
  if(isRootDocGlobal(d)) return {text:'🌐 Tüm Alanlar',title:'Global · Tüm çalışma alanlarında görünür',global:true};
  const list=rootDocSpacesList(d);
  const objs=list.map(id=>getSpaceObj(id)).filter(Boolean);
  if(!objs.length) return {text:'🌐 Tüm Alanlar',title:'Global · Tüm çalışma alanlarında görünür',global:true};
  const first=objs[0];
  const extra=objs.length>1?` +${objs.length-1}`:'';
  const full=objs.map(s=>`${s.icon||'🗂'} ${s.title}`).join(', ');
  return {text:`${first.icon||'🗂'} ${first.title}${extra}`,title:`Kapsam: ${full}`,global:false};
}
async function setRootDocScope(rel,targetSpace,opts={}){
  const prevDoc=rootDocsData.find(d=>d.rel===rel)||pages['note:'+rel]||null;
  const prevSpaces=prevDoc?rootDocSpacesList(prevDoc):['all'];
  const payload=Array.isArray(targetSpace)?{rel,spaces:targetSpace}:{rel,space:targetSpace};
  try{
    const res=await api('/api/root_doc/space',payload);
    const nid='note:'+rel;
    if(noteCache[nid]){
      noteCache[nid].space=res.space;
      noteCache[nid].spaces=res.spaces;
      noteCache[nid].global=res.global;
      noteCache[nid].scope_source=res.scope_source;
    }
    await loadVault();
    const label=res.global?'🌐 Tüm Alanlar (Global)':(getSpaceObj(res.space)?`${getSpaceObj(res.space).icon||'🗂'} ${getSpaceObj(res.space).title}`:res.space);
    if(!opts.skipUndo){
      const prevPayload=prevSpaces.length>1?prevSpaces:(prevSpaces[0]||'all');
      pushAppUndo({
        label:`"${rel}" kapsam değişikliği`,
        undo:async()=>{ await setRootDocScope(rel,prevPayload,{skipUndo:true}); },
        redo:async()=>{ await setRootDocScope(rel,targetSpace,{skipUndo:true}); }
      });
    }
    toast(`📌 "${prevDoc&&prevDoc.title?prevDoc.title:rel}" → ${label}${opts.skipUndo?'':' (Ctrl+Z: Geri al)'}`);
  }catch(e){ alert('Belge kapsamı güncellenemedi: '+e.message); }
}
function openRootDocScopeMenu(ev,rel){
  if(ev){ ev.preventDefault(); ev.stopPropagation(); }
  const doc=rootDocsData.find(d=>d.rel===rel)||pages['note:'+rel];
  if(!doc) return;
  const curGlobal=isRootDocGlobal(doc);
  const curList=rootDocSpacesList(doc);
  const items=[
    {
      icon:'🌐',
      text:`Tüm Alanlar (Global)${curGlobal?' ✓':''}`,
      fn:()=>{ closeNotionTreeMenu(); if(!curGlobal) setRootDocScope(rel,'all'); }
    },
    {sep:true},
    ...spacesData.map(sp=>{
      const on=!curGlobal&&curList.length===1&&curList[0]===sp.id;
      return {
        icon:sp.icon||'🗂',
        text:`Sadece ${sp.title}${on?' ✓':''}`,
        fn:()=>{ closeNotionTreeMenu(); if(!on) setRootDocScope(rel,sp.id); }
      };
    })
  ];
  showTreeMenuItems(ev,`📌 Kapsam: ${doc.title||doc.t||rel}`,items);
}
function renderAccentSwatches(inputId,activeHex){
  const cur=(activeHex||'#e0a458').toLowerCase();
  return `<input type="hidden" id="${inputId}" value="${escHtml(activeHex||'#e0a458')}">
    <div class="swatches">${SPACE_ACCENTS.map(c=>`<button type="button" class="swatch ${c.toLowerCase()===cur?'on':''}" style="background:${c}" title="${c}" onclick="const inp=$('#${inputId}');if(inp)inp.value='${c}';this.parentElement.querySelectorAll('.swatch').forEach(x=>x.classList.toggle('on',x===this));"></button>`).join('')}</div>`;
}
function renderIconOptions(selectedIcon){
  const cur=selectedIcon||'📘';
  const has=ICON_POOL.some(([ic])=>ic===cur);
  const list=has?ICON_POOL:[[cur,'Mevcut İkon'],...ICON_POOL];
  return list.map(([ic,lbl])=>`<option value="${ic}" ${ic===cur?'selected':''}>${ic} ${lbl}</option>`).join('');
}
function renderKasaGroupOptions(selectedKey,emptyLabel=''){
  let html=emptyLabel?`<option value="" ${!selectedKey?'selected':''}>${escHtml(emptyLabel)}</option>`:'';
  const visibleSpaces=(spacesData&&spacesData.length)?spacesData:[{id:'_all',icon:'❖',title:'Kasalar'}];
  visibleSpaces.forEach(sp=>{
    const items=kasalarData.filter(k=>sp.id==='_all'||k.space===sp.id);
    if(!items.length) return;
    html+=`<optgroup label="${escHtml(sp.icon+' '+sp.title)}">${items.map(k=>`<option value="${escHtml(k.key)}" ${selectedKey===k.key?'selected':''}>${escHtml(k.icon+' '+k.title)} (${k.counts?k.counts.total:0})</option>`).join('')}</optgroup>`;
  });
  const orphan=kasalarData.filter(k=>!visibleSpaces.some(sp=>sp.id==='_all'||sp.id===k.space));
  if(orphan.length){
    html+=orphan.map(k=>`<option value="${escHtml(k.key)}" ${selectedKey===k.key?'selected':''}>${escHtml(k.icon+' '+k.title)}</option>`).join('');
  }
  return html;
}

/* ---------- Tarayıcı Tarzı Geri/İleri Geçmişi (Fare Yan Tuşları + Alt+Oklar) ---------- */
let navHistory=[];
let navHistoryIdx=-1;
let _navSuppress=false;
let _navQueuePending=false;
let _lastMouseNavAt=0;

function captureNavSnap(){
  return {
    mode:typeof curMode!=='undefined'?curMode:'kasalar',
    space:currentSpace||'all',
    kasa:currentKasa||'all',
    active:typeof active!=='undefined'?active:'kasalar',
    q:typeof kasaSearchQ!=='undefined'?(kasaSearchQ||''):''
  };
}
function sameNavSnap(a,b){
  return Boolean(a&&b&&a.mode===b.mode&&a.space===b.space&&a.kasa===b.kasa&&a.active===b.active&&(a.q||'')===(b.q||''));
}
function syncNavButtons(){
  const bBtn=$('#navBackBtn'), fBtn=$('#navFwdBtn');
  const canB=navHistoryIdx>0;
  const canF=navHistoryIdx>=0&&navHistoryIdx<navHistory.length-1;
  if(bBtn){ bBtn.classList.toggle('dis',!canB); bBtn.disabled=!canB; }
  if(fBtn){ fBtn.classList.toggle('dis',!canF); fBtn.disabled=!canF; }
}
function recordNavState(){
  if(_navSuppress||_restoringSession) return;
  const snap=captureNavSnap();
  if(navHistoryIdx>=0&&sameNavSnap(navHistory[navHistoryIdx],snap)){
    syncNavButtons();
    return;
  }
  navHistory=navHistory.slice(0,navHistoryIdx+1);
  navHistory.push(snap);
  if(navHistory.length>80) navHistory.shift();
  navHistoryIdx=navHistory.length-1;
  syncNavButtons();
}
function scheduleRecordNavState(){
  if(_navSuppress||_navQueuePending||_restoringSession) return;
  _navQueuePending=true;
  queueMicrotask(()=>{
    _navQueuePending=false;
    recordNavState();
  });
}
function initNavHistory(){
  navHistory=[captureNavSnap()];
  navHistoryIdx=0;
  syncNavButtons();
}
function applyNavSnap(snap){
  if(!snap) return;
  if(typeof closeNotionTreeMenu==='function') closeNotionTreeMenu();
  if(typeof closeNotionSlash==='function') closeNotionSlash();
  if(typeof closeKasaModal==='function') closeKasaModal();
  _navSuppress=true;
  try{
    currentSpace=(snap.space==='all'||getSpaceObj(snap.space))?snap.space:'all';
    currentKasa=(snap.kasa==='all'||kasalarData.some(k=>k.key===snap.kasa))?snap.kasa:'all';
    if(currentSpace!=='all'&&currentKasa!=='all'){
      const kObj=kasalarData.find(k=>k.key===currentKasa);
      if(!kObj||kObj.space!==currentSpace) currentKasa='all';
    }
    kasaSearchQ=snap.q||'';
    let targetPage=snap.active||'kasalar';
    if(String(targetPage).startsWith('note:')&&!pages[targetPage]) targetPage='kasalar';
    if(isAI(targetPage)&&!ai[targetPage]) targetPage='kasalar';
    const targetMode=targetPage==='kasalar'?'kasalar':(snap.mode||'write');

    renderKasaFilterSelect();
    rebuildTreeAndSources();
    if(typeof curMode!=='undefined'&&curMode!==targetMode) layoutMode(targetMode);
    if(active!==targetPage){
      openPage(targetPage);
    }else{
      renderTree(); renderTabs(); renderMain(); updateSideAiCtx(); updateRightProps(); saveSessionTabs();
    }
  }finally{
    Promise.resolve().then(()=>{
      _navSuppress=false;
      syncNavButtons();
    });
  }
}
function navBack(){
  const now=Date.now();
  if(now-_lastMouseNavAt<45) return false;
  if(navHistoryIdx<=0) return false;
  _lastMouseNavAt=now;
  navHistoryIdx--;
  applyNavSnap(navHistory[navHistoryIdx]);
  return true;
}
function navForward(){
  const now=Date.now();
  if(now-_lastMouseNavAt<45) return false;
  if(navHistoryIdx<0||navHistoryIdx>=navHistory.length-1) return false;
  _lastMouseNavAt=now;
  navHistoryIdx++;
  applyNavSnap(navHistory[navHistoryIdx]);
  return true;
}

/* Fare Yan Tuşları (XBUTTON1=3 Geri, XBUTTON2=4 İleri) ve Orta Tık Link Koruması */
document.addEventListener('mousedown',e=>{
  if(e.button===3||e.button===4){ e.preventDefault(); e.stopPropagation(); return; }
  if(e.button===1 && e.target?.closest?.('a.path-link, a.ext-link, a[data-mdlink], code.path-code, a[href="#"]')){
    e.preventDefault(); e.stopPropagation();
  }
},true);
document.addEventListener('auxclick',e=>{
  if(e.button===3||e.button===4){ e.preventDefault(); e.stopPropagation(); return; }
  if(e.button===1){
    const el=e.target?.closest?.('a.path-link, a.ext-link, a[data-mdlink], code.path-code, a[href="#"]');
    if(el){
      e.preventDefault(); e.stopPropagation();
      const tgt=el.dataset?.target||el.dataset?.mdlink||el.getAttribute('href');
      if(tgt && tgt!=='#') openTargetLink(e,tgt);
    }
  }
},true);
document.addEventListener('mouseup',e=>{
  if(e.button===3){ e.preventDefault(); e.stopPropagation(); navBack(); }
  else if(e.button===4){ e.preventDefault(); e.stopPropagation(); navForward(); }
},true);

/* ---------- Uygulama Geneli Geri Al / Yinele (Ctrl+Z / Ctrl+Y) ---------- */
const APP_UNDO_STACK=[];
const APP_REDO_STACK=[];
const CLOSED_TABS_KEY='agydesk_closed_tabs_v1';
const CLOSED_TABS=(()=>{
  try{
    const raw=sessionStorage.getItem(CLOSED_TABS_KEY)||localStorage.getItem(CLOSED_TABS_KEY);
    const arr=raw?JSON.parse(raw):[];
    return Array.isArray(arr)?arr.filter(x=>x&&x.id&&!String(x.id).startsWith('blank:')&&x.id!=='kasalar'):[];
  }catch(e){ return []; }
})();
function saveClosedTabs(){
  try{
    const clean=CLOSED_TABS.filter(x=>x&&x.id&&!String(x.id).startsWith('blank:')&&x.id!=='kasalar').slice(-30);
    const raw=JSON.stringify(clean);
    sessionStorage.setItem(CLOSED_TABS_KEY,raw);
    localStorage.setItem(CLOSED_TABS_KEY,raw);
    if(typeof persistUiState==='function') persistUiState({[CLOSED_TABS_KEY]:raw},false);
  }catch(e){}
}
let _appUndoRunning=false;
let lastAppActionAt=0;

function pushAppUndo(entry){
  if(_appUndoRunning||!entry||typeof entry.undo!=='function') return;
  APP_UNDO_STACK.push(entry);
  if(APP_UNDO_STACK.length>40) APP_UNDO_STACK.shift();
  APP_REDO_STACK.length=0;
  lastAppActionAt=Date.now();
}
async function performAppUndo(){
  if(_appUndoRunning) return false;
  const entry=APP_UNDO_STACK.pop();
  if(!entry) return false;
  _appUndoRunning=true;
  try{
    await entry.undo();
    if(typeof entry.redo==='function'){
      APP_REDO_STACK.push(entry);
      if(APP_REDO_STACK.length>40) APP_REDO_STACK.shift();
    }
    toast(`↶ Geri alındı: ${entry.label}`);
    return true;
  }catch(e){
    alert('İşlem geri alınamadı: '+e.message);
    return false;
  }finally{
    _appUndoRunning=false;
  }
}
async function performAppRedo(){
  if(_appUndoRunning) return false;
  const entry=APP_REDO_STACK.pop();
  if(!entry||typeof entry.redo!=='function') return false;
  _appUndoRunning=true;
  try{
    await entry.redo();
    APP_UNDO_STACK.push(entry);
    if(APP_UNDO_STACK.length>40) APP_UNDO_STACK.shift();
    toast(`↷ İleri alındı: ${entry.label}`);
    return true;
  }catch(e){
    alert('İşlem tekrar uygulanamadı: '+e.message);
    return false;
  }finally{
    _appUndoRunning=false;
  }
}
function reopenLastClosedTab(){
  const vaultLoaded=Object.keys(pages).some(k=>k.startsWith('note:'));
  while(CLOSED_TABS.length){
    const item=CLOSED_TABS.pop();
    saveClosedTabs();
    if(!item||!item.id) continue;
    if(String(item.id).startsWith('blank:')||item.id==='kasalar') continue;
    if(openTabs.includes(item.id)) continue;
    if(String(item.id).startsWith('note:')&&vaultLoaded&&!pages[item.id]) continue;
    if(isAI(item.id)&&!ai[item.id]){
      if(item.aiSnap&&typeof item.aiSnap==='object') ai[item.id]=item.aiSnap;
      else continue;
    }
    const pos=Math.min(Math.max(0,Number.isFinite(item.idx)?item.idx:openTabs.length),openTabs.length);
    openTabs.splice(pos,0,item.id);
    openPage(item.id,true);
    return true;
  }
  return false;
}
const pages={
 kasalar:{t:'Çalışma Alanları',i:'❖'},
 trafo:{t:'Trafo Lab Analizörü',i:'⚡'},
 cal:{t:'AgyCal',i:'▦'},
 sim:{t:'Filtre Simülatörü',i:'∿'}
};
const WIKI_MAP={
 'kasalar':'kasalar',
 'trafo lab analizörü':'trafo',
 'trafo lab':'trafo',
 'düşük geçiren filtre':'sim',
 'filtre tasarımı':'sim',
 'takvim':'cal',
 'sınav takvimi':'cal',
 'agycal':'cal'
};
const noteCache={};
const unlockedNotes=new Set();
function pruneUnlockedNotes(){
  for(const nid of [...unlockedNotes]) if(!openTabs.includes(nid)) unlockedNotes.delete(nid);
}
let editMode=false;

function resolveWiki(rawTarget){
  const parts=rawTarget.split('|');
  const key=parts[0].trim().toLowerCase().replace(/\.md$/,'');
  const label=(parts[1]||parts[0]).trim();
  const id=WIKI_MAP[key]||WIKI_MAP[key.replace(/_/g,' ')];
  return {id,label};
}
function linkifyAndOpen(raw,autoOpen=true){
  let s=String(raw).replace(/</g,'&lt;').replace(/\n/g,'<br>');
  s=s.replace(/\[\[([^\]]+)\]\]/g,(m,inner)=>{
    const {id,label}=resolveWiki(inner);
    if(id){
      if(autoOpen&&!openTabs.includes(id))openTabs.push(id);
      return `<span class="link" onclick="openPage('${id}')">📄 ${label}</span>`;
    }
    return `<span class="link">[[${label}]]</span>`;
  });
  return s;
}
/* ---------- Sohbette ve notlarda gerçek devre çizimleri & Notion pencere başlığı ---------- */
const SV={ln:'var(--cu)',tx:'var(--txt)',dim:'var(--mut)',bg:'var(--bg2)',acc:'var(--blue)',grn:'var(--ok)'};
function svLine(a,b,c,d,col,w){return `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="${col||SV.ln}" stroke-width="${w||1.8}" stroke-linecap="round"/>`;}
function svTxt(x,y,t,col,anc,sz){return `<text x="${x}" y="${y}" fill="${col||SV.tx}" font-size="${sz||12}" text-anchor="${anc||'middle'}">${t}</text>`;}
function svDot(x,y,col){return `<circle cx="${x}" cy="${y}" r="3.6" fill="${col||SV.ln}"/>`;}
function svTerm(x,y,lbl,dy){return `<circle cx="${x}" cy="${y}" r="4.5" fill="${SV.bg}" stroke="${SV.ln}" stroke-width="1.8"/>`+(lbl?svTxt(x,y+(dy||-12),lbl,SV.ln,'middle',12.5):'');}
function svResH(x,y,w,l,sub){
  const n=6,dx=w/n,a=6.5; let d=`M ${x} ${y}`;
  for(let i=0;i<n;i++){ d+=` L ${x+(i+0.25)*dx} ${y-a} L ${x+(i+0.75)*dx} ${y+a}`; }
  d+=` L ${x+w} ${y}`;
  return `<path d="${d}" fill="none" stroke="${SV.ln}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`+
    (l?svTxt(x+w/2,y-13,l,SV.tx,'middle',12):'')+(sub?svTxt(x+w/2,y+21,sub,SV.dim,'middle',10.5):'');
}
function svResV(x,y,h,l,lx){
  const n=6,dy=h/n,a=6.5; let d=`M ${x} ${y}`;
  for(let i=0;i<n;i++){ d+=` L ${x-a} ${y+(i+0.25)*dy} L ${x+a} ${y+(i+0.75)*dy}`; }
  d+=` L ${x} ${y+h}`;
  return `<path d="${d}" fill="none" stroke="${SV.ln}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`+
    (l?svTxt(x+(lx||-16),y+h/2+4,l,SV.tx,lx>0?'start':'end',12):'');
}
function svIndH(x,y,w,l,sub){
  const n=4,dx=w/n,r=dx/2; let d=`M ${x} ${y}`;
  for(let i=0;i<n;i++){ d+=` A ${r} ${r*1.15} 0 0 1 ${x+(i+1)*dx} ${y}`; }
  return `<path d="${d}" fill="none" stroke="${SV.acc}" stroke-width="1.9" stroke-linecap="round"/>`+
    (l?svTxt(x+w/2,y-14,l,SV.tx,'middle',12):'')+(sub?svTxt(x+w/2,y+21,sub,SV.dim,'middle',10.5):'');
}
function svIndV(x,y,h,l,lx){
  const n=4,dy=h/n,r=dy/2; let d=`M ${x} ${y}`;
  for(let i=0;i<n;i++){ d+=` A ${r*1.15} ${r} 0 0 1 ${x} ${y+(i+1)*dy}`; }
  return `<path d="${d}" fill="none" stroke="${SV.acc}" stroke-width="1.9" stroke-linecap="round"/>`+
    (l?svTxt(x+(lx||14),y+h/2+4,l,SV.tx,(lx||14)>0?'start':'end',12):'');
}
function svCurArrow(x1,y1,x2,y2,lbl,col,lx,ly){
  const c=col||SV.grn, mx=(x1+x2)/2, my=(y1+y2)/2, dx=x2-x1, dy=y2-y1, L=Math.hypot(dx,dy)||1, ux=dx/L, uy=dy/L, px=-uy, py=ux;
  const ah=`<polygon points="${mx+ux*5},${my+uy*5} ${mx-ux*4+px*3.8},${my-uy*4+py*3.8} ${mx-ux*4-px*3.8},${my-uy*4-py*3.8}" fill="${c}"/>`;
  const tx=lx!==undefined?mx+lx:mx+px*14, ty=ly!==undefined?my+ly:my+py*14+3;
  return ah+(lbl?svTxt(tx,ty,lbl,c,'middle',11.5):'');
}
function svCoilBranch(x1,y1,x2,y2,n){
  n=n||4; const dx=(x2-x1)/n, dy=(y2-y1)/n, L=Math.hypot(dx,dy)||1, nx=-dy/L, ny=dx/L, r=L/2;
  let d=`M ${x1} ${y1}`;
  for(let i=0;i<n;i++){
    const sx=x1+i*dx, sy=y1+i*dy, ex=x1+(i+1)*dx, ey=y1+(i+1)*dy, cx=(sx+ex)/2+nx*r*1.25, cy=(sy+ey)/2+ny*r*1.25;
    d+=` Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  }
  return `<path d="${d}" fill="none" stroke="${SV.ln}" stroke-width="1.8" stroke-linecap="round"/>`;
}
function svStar(cx,cy,L,tag){
  const r=48,P=[[0,-r],[r*0.866,r/2],[-r*0.866,r/2]];
  return P.map((p,i)=>{
    const tx=cx+p[0], ty=cy+p[1], ex=cx+p[0]*1.25, ey=cy+p[1]*1.25;
    return svCoilBranch(cx+p[0]*0.15,cy+p[1]*0.15,tx,ty,4)+svLine(cx,cy,cx+p[0]*0.15,cy+p[1]*0.15)+svLine(tx,ty,ex,ey)+
      svTerm(ex,ey,'',0)+svTxt(cx+p[0]*1.46,cy+p[1]*1.46+4,L[i],SV.tx,'middle',12);
  }).join('')+svDot(cx,cy)+svTxt(cx,cy+15,'N',SV.dim,'middle',10.5)+svTxt(cx,cy+r+38,tag,SV.dim,'middle',11.5);
}
function svDelta(cx,cy,L,tag){
  const r=50,P=[[0,-r],[r*0.866,r/2],[-r*0.866,r/2]];
  const edges=[[0,1],[1,2],[2,0]];
  return edges.map(([a,b])=>{
    const x1=cx+P[a][0],y1=cy+P[a][1],x2=cx+P[b][0],y2=cy+P[b][1];
    const sx=x1+(x2-x1)*0.15,sy=y1+(y2-y1)*0.15,ex=x1+(x2-x1)*0.85,ey=y1+(y2-y1)*0.85;
    return svLine(x1,y1,sx,sy)+svCoilBranch(sx,sy,ex,ey,4)+svLine(ex,ey,x2,y2);
  }).join('')+P.map((p,i)=>{
    const vx=cx+p[0],vy=cy+p[1],ex=cx+p[0]*1.22,ey=cy+p[1]*1.22;
    return svDot(vx,vy)+svLine(vx,vy,ex,ey)+svTerm(ex,ey,'',0)+svTxt(cx+p[0]*1.42,cy+p[1]*1.42+4,L[i],SV.tx,'middle',12);
  }).join('')+svTxt(cx,cy+r+38,tag,SV.dim,'middle',11.5);
}
function semaSvg(name){
  name=String(name).toLowerCase().trim();
  if(name==='trafo-esdeger'){
    const Y1=85, Y2=215;
    return `<svg viewBox="0 0 760 265" font-family="JetBrains Mono,monospace">`+
      `<rect x="235" y="100" width="118" height="102" rx="6" fill="none" stroke="var(--line)" stroke-dasharray="4 3"/>`+
      svLine(46,Y1,95,Y1)+svCurArrow(46,Y1,95,Y1,'I₁',SV.grn,0,-12)+
      svResH(95,Y1,62,'Rₚ (R₁)')+svLine(157,Y1,175,Y1)+
      svIndH(175,Y1,62,'jXₚ (jX₁)')+svLine(237,Y1,380,Y1)+
      svCurArrow(237,Y1,260,Y1,'I₀',SV.acc,0,-12)+
      svDot(262,Y1)+svLine(262,Y1,262,118)+svCurArrow(262,92,262,118,'I_fe',SV.ln,-16,2)+
      svResV(262,118,64,'R_fe',-12)+svLine(262,182,262,Y2)+svDot(262,Y2)+
      svDot(324,Y1)+svLine(324,Y1,324,118)+svCurArrow(324,92,324,118,'I_m',SV.acc,16,2)+
      svIndV(324,118,64,'jX_m',12)+svLine(324,182,324,Y2)+svDot(324,Y2)+
      svCurArrow(330,Y1,380,Y1,'I₂′',SV.grn,0,-12)+
      svResH(380,Y1,62,'Rₛ′ (a²R₂)')+svLine(442,Y1,462,Y1)+
      svIndH(462,Y1,62,'jXₛ′ (a²X₂)')+svLine(524,Y1,615,Y1)+
      svLine(640,Y1,690,Y1)+svLine(690,Y1,690,118)+
      `<rect x="674" y="118" width="32" height="64" rx="4" fill="${SV.bg}" stroke="${SV.ln}" stroke-width="1.8"/>`+
      svTxt(690,154,'Z_L′',SV.tx,'middle',12)+svLine(690,182,690,Y2)+svLine(640,Y2,690,Y2)+
      svLine(46,Y2,615,Y2)+
      svTerm(42,Y1,'+',-10)+svTerm(42,Y2,'−',18)+svTxt(24,154,'V₁',SV.ln,'middle',13)+
      svTerm(620,Y1,'+',-10)+svTerm(620,Y2,'−',18)+svTxt(620,154,'V₂′ = aV₂',SV.ln,'middle',11.5)+
      svTxt(372,154,'E₁ = E₂′',SV.dim,'start',11)+
      svTxt(165,42,'Primer Sargı Empedansı',SV.dim,'middle',11)+
      svTxt(293,238,'Uyarım / Demir Çekirdek Kolu (I₀ = I_fe + I_m)',SV.dim,'middle',11)+
      svTxt(455,42,'Sekonder Sargı (Primere İndirgenmiş)',SV.dim,'middle',11)+
      `</svg><div class="cap">Tek Fazlı Transformatör — Primere İndirgenmiş Tam Eşdeğer Devre</div>`;
  }
  if(name==='trafo-bosta'){
    const Y1=75, Y2=200;
    return `<svg viewBox="0 0 640 245" font-family="JetBrains Mono,monospace">`+
      `<rect x="240" y="90" width="130" height="98" rx="6" fill="none" stroke="var(--line)" stroke-dasharray="4 3"/>`+
      svLine(50,Y1,105,Y1)+svCurArrow(50,Y1,105,Y1,'I₀',SV.grn,0,-12)+
      svResH(105,Y1,56,'Rₚ')+svLine(161,Y1,180,Y1)+svIndH(180,Y1,56,'jXₚ')+svLine(236,Y1,490,Y1)+
      svDot(272,Y1)+svLine(272,Y1,272,108)+svCurArrow(272,82,272,108,'I_fe',SV.ln,-16,2)+
      svResV(272,108,62,'R_fe',-12)+svLine(272,170,272,Y2)+svDot(272,Y2)+
      svDot(340,Y1)+svLine(340,Y1,340,108)+svCurArrow(340,82,340,108,'I_m',SV.acc,16,2)+
      svIndV(340,108,62,'jX_m',12)+svLine(340,170,340,Y2)+svDot(340,Y2)+
      svTxt(435,Y1-12,'I₂′ = 0 (Açık Devre)',SV.dim,'middle',11.5)+
      svLine(50,Y2,490,Y2)+
      svTerm(46,Y1,'+',-10)+svTerm(46,Y2,'−',18)+svTxt(26,142,'V₁ = Vₙ',SV.ln,'middle',12.5)+
      svTerm(495,Y1,'+',-10)+svTerm(495,Y2,'−',18)+svTxt(555,142,'Açık Uç (V₂₀)',SV.dim,'middle',11.5)+
      svTxt(306,225,'P₀ ≈ P_fe = V₁² / R_fe   ·   cos φ₀ = P₀ / (V₁·I₀)   ·   I_fe = I₀ cos φ₀   ·   I_m = I₀ sin φ₀',SV.tx,'middle',11)+
      `</svg><div class="cap">Boşta Çalışma (Açık Devre) Deneyi Eşdeğer Devresi — Demir Kayıpları (R_fe, X_m)</div>`;
  }
  if(name==='trafo-kisadevre'){
    const Y1=80, Y2=195;
    return `<svg viewBox="0 0 640 235" font-family="JetBrains Mono,monospace">`+
      svLine(55,Y1,140,Y1)+svCurArrow(55,Y1,130,Y1,'I_kd = I₁ₙ',SV.grn,0,-12)+
      svResH(140,Y1,90,'R_eş = Rₚ + a²Rₛ','Bakır Kaybı (P_cu)')+svLine(230,Y1,285,Y1)+
      svIndH(285,Y1,90,'jX_eş = j(Xₚ + a²Xₛ)','Kaçak Reaktans')+svLine(375,Y1,490,Y1)+
      svLine(490,Y1,490,Y2,'var(--err)',2.5)+svCurArrow(490,Y1,490,Y2,'I₂′ (Kısa Devre)','var(--err)',62,4)+
      svLine(55,Y2,490,Y2)+
      svTerm(50,Y1,'+',-10)+svTerm(50,Y2,'−',18)+svTxt(28,140,'V_kd',SV.ln,'middle',12.5)+
      svTxt(275,222,'Z_kd = V_kd / I_kd   ·   R_eş = P_kd / I_kd²   ·   X_eş = √(Z_kd² − R_eş²)   (I₀ ≈ 0 ihmal)',SV.tx,'middle',11)+
      `</svg><div class="cap">Kısa Devre Deneyi Eşdeğer Devresi — Bakır Kayıpları (R_eş, X_eş)</div>`;
  }
  if(name==='dc-sont'){
    const Y1=65, Y2=215;
    return `<svg viewBox="0 0 620 250" font-family="JetBrains Mono,monospace">`+
      svLine(55,Y1,210,Y1)+svCurArrow(55,Y1,195,Y1,'I = I_A + I_F')+
      svDot(210,Y1)+svLine(210,Y1,370,Y1)+svCurArrow(215,Y1,290,Y1,'I_F (Şönt)',SV.acc)+
      svLine(210,Y1,210,92)+svResV(210,92,48,'R_A',-12)+svLine(210,140,210,154)+
      `<rect x="203" y="150" width="14" height="6" fill="${SV.ln}"/><circle cx="210" cy="176" r="20" fill="${SV.bg}" stroke="${SV.ln}" stroke-width="2"/><rect x="203" y="196" width="14" height="6" fill="${SV.ln}"/>`+
      svTxt(210,180,'M',SV.ln,'middle',14)+svTxt(175,180,'E_A',SV.tx,'end',12)+
      svLine(210,202,210,Y2)+svDot(210,Y2)+
      svLine(370,Y1,370,98)+svIndV(370,98,64,'R_F / L_F',14)+svLine(370,162,370,174)+
      svResV(370,174,30,'R_ayar',14)+svLine(370,204,370,Y2)+
      svLine(55,Y2,370,Y2)+
      svTerm(50,Y1,'+',-10)+svTerm(50,Y2,'−',18)+svTxt(28,142,'U (DC)',SV.ln,'middle',12.5)+
      svTxt(495,115,'U = E_A + I_A·R_A',SV.tx,'middle',12)+
      svTxt(495,140,'I_F = U / R_F',SV.acc,'middle',12)+
      svTxt(495,165,'E_A = k·Φ·n',SV.grn,'middle',12)+
      `</svg><div class="cap">DC Şönt Motor Eşdeğer Devresi — Endüvi (R_A, E_A) ve Paralel Uyarma Sargısı (R_F)</div>`;
  }
  const m=name.match(/^trafo-baglanti(?:-(yy|yd|dy|dd))?$/);
  if(m){
    const types=m[1]?[m[1]]:['yy','yd','dy','dd'];
    const grp={yy:'Yy0 (0° faz farkı)',yd:'Yd11 (−30° faz farkı)',dy:'Dy11 (−30° faz farkı)',dd:'Dd0 (0° faz farkı)'};
    const one=(t,ox)=>{
      const P=t[0]==='y'?svStar:svDelta, S=t[1]==='y'?svStar:svDelta;
      return `<g transform="translate(${ox},0)">`+
        `<rect x="8" y="8" width="314" height="198" rx="8" fill="var(--bg2)" stroke="var(--line)"/>`+
        P(86,105,['A','B','C'],'Primer ('+(t[0]==='y'?'Yıldız Y':'Üçgen Δ')+')')+
        svLine(161,55,161,150,'var(--mut)',1.8)+svLine(169,55,169,150,'var(--mut)',1.8)+
        S(244,105,['a','b','c'],'Sekonder ('+(t[1]==='y'?'Yıldız y':'Üçgen d')+')')+
        svTxt(165,28,grp[t],SV.ln,'middle',12.5)+`</g>`;
    };
    const cols=types.length;
    return `<svg viewBox="0 0 ${cols*330} 214" font-family="JetBrains Mono,monospace">`+types.map((t,i)=>one(t,i*330)).join('')+`</svg><div class="cap">3 Fazlı Transformatör Sargı Bağlantı Grupları — Y: V_hat = √3·V_faz, I_hat = I_faz  |  Δ: V_hat = V_faz, I_hat = √3·I_faz</div>`;
  }
  return `<div class="cap">Bilinmeyen şema: ${name}</div>`;
}
const LANG_NAMES={c:'C',cpp:'C++',h:'C/C++ Header',py:'Python',python:'Python',js:'JavaScript',ts:'TypeScript',html:'HTML',css:'CSS',bash:'Bash',sh:'Shell',powershell:'PowerShell',ps1:'PowerShell',json:'JSON',sql:'SQL',matlab:'MATLAB',vhdl:'VHDL',verilog:'Verilog',asm:'Assembly',rust:'Rust',go:'Go',java:'Java',md:'Markdown',yaml:'YAML',xml:'XML',txt:'Metin'};
function hlCode(esc,lang){
  const l=String(lang||'').toLowerCase();
  if(!l||l==='txt'||l==='plaintext')return esc;
  const slots=[];
  const keep=h=>`@@HL_${slots.push(h)-1}@@`;
  let s=esc.replace(/(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)/g,m=>keep(`<span class="cm">${m}</span>`));
  s=s.replace(/(&quot;.*?&quot;|'[^'\n]*')/g,m=>keep(`<span class="str">${m}</span>`));
  s=s.replace(/\b(if|else|for|while|do|switch|case|break|continue|return|struct|typedef|enum|union|sizeof|static|volatile|const|extern|inline|def|class|import|from|as|async|await|try|except|finally|function|let|var|new|true|false|null|None|True|False)\b/g,m=>keep(`<span class="kw">${m}</span>`));
  s=s.replace(/\b(void|int|char|float|double|long|short|unsigned|signed|bool|uint8_t|uint16_t|uint32_t|int32_t|size_t|GPIO_TypeDef|RCC|GPIOA|GPIOB|GPIOC|SYSCFG|TIM1|TIM2|ADC1|USART1|EXTI|NVIC)\b/g,m=>keep(`<span class="ty">${m}</span>`));
  s=s.replace(/\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b/g,m=>keep(`<span class="num">${m}</span>`));
  return s.replace(/@@HL_(\d+)@@/g,(_,i)=>slots[+i]);
}
function copyBlock(btn){
  const box=btn.closest('.cbox'); if(!box)return;
  const pre=box.querySelector('pre');
  const txt=pre?pre.innerText:(box.dataset.raw||'');
  navigator.clipboard.writeText(txt).then(()=>{
    const old=btn.innerHTML; btn.innerHTML='✓'; btn.classList.add('on');
    setTimeout(()=>{btn.innerHTML=old;btn.classList.remove('on');},1400);
  });
}
function wrapBlock(btn){
  const box=btn.closest('.cbox'); if(!box)return;
  box.classList.toggle('wrap'); btn.classList.toggle('on',box.classList.contains('wrap'));
}
function wrapWindow(innerHtml,label,isCode){
  return `<div class="cbox"><span class="cdrag">⋮⋮</span><div class="ctool"><span class="clang">${label}</span>`+
    (isCode?`<span class="csep"></span><button onclick="copyBlock(this)" title="Kodu kopyala">⧉</button><button onclick="wrapBlock(this)" title="Satır kaydırma (Wrap)">↵</button>`:'')+
    `</div>${innerHtml}</div>`;
}
function resolveLocalNoteId(target){
  if(!target) return null;
  let clean=String(target).trim();
  if(/^file:\/\/\//i.test(clean)) clean=clean.slice(8);
  else if(/^file:\/\//i.test(clean)) clean=clean.slice(7);
  try{ clean=decodeURIComponent(clean); }catch(e){}
  clean=clean.replace(/\\/g,'/').replace(/^\/+(?=[A-Za-z]:\/)/,'').split('#')[0].split('?')[0];
  if(!/\.md$/i.test(clean)) return null;
  if(clean.startsWith('note:') && pages[clean]) return clean;
  if(pages['note:'+clean]) return 'note:'+clean;
  const notesIdx=clean.toLowerCase().lastIndexOf('/notes/');
  if(notesIdx!==-1){
    const rel=clean.slice(notesIdx+7);
    if(pages['note:'+rel]) return 'note:'+rel;
  }
  const low=clean.toLowerCase();
  const base=clean.split('/').pop().toLowerCase();
  const keys=Object.keys(pages).filter(k=>k.startsWith('note:'));
  const bySuffix=keys.find(k=>{
    const rel=k.slice(5).toLowerCase();
    return rel===low || low.endsWith('/'+rel) || rel.endsWith('/'+low);
  });
  if(bySuffix) return bySuffix;
  const byBase=keys.find(k=>k.slice(5).split('/').pop().toLowerCase()===base);
  if(byBase) return byBase;
  const wiki=resolveWiki(base);
  return wiki?.id||null;
}
function isLocalAbsPathOrUri(target){
  const s=String(target||'').trim();
  return /^(file:\/\/\/?|[A-Za-z]:[\\/]|~[\\/]|\\\\)/i.test(s);
}
function cleanLocalPathTarget(target){
  let s=String(target||'').trim();
  if(/^file:\/\/\//i.test(s)) s=s.slice(8);
  else if(/^file:\/\//i.test(s)) s=s.slice(7);
  try{ s=decodeURIComponent(s); }catch(e){}
  s=s.split('#')[0].split('?')[0].replace(/^\/+(?=[A-Za-z]:[\\/])/,'');
  return s;
}
function rawUrlForRel(rel,extraQuery=''){
  const s=String(rel||'').trim();
  if(isLocalAbsPathOrUri(s)){
    return '/api/local_raw?path='+encodeURIComponent(cleanLocalPathTarget(s))+(extraQuery?'&'+extraQuery:'');
  }
  return '/api/raw/'+encodeURI(s)+(extraQuery?'?'+extraQuery:'');
}
function findVaultNoteIdForTarget(raw,cleanRel){
  const mdId=resolveLocalNoteId(raw);
  if(mdId) return mdId;
  if(cleanRel){
    if(pages['note:'+cleanRel]) return 'note:'+cleanRel;
    const low=('note:'+cleanRel).toLowerCase();
    const hit=Object.keys(pages).find(k=>k.startsWith('note:')&&k.toLowerCase()===low);
    if(hit) return hit;
  }
  return null;
}
async function openTargetInNewTab(ev,target,title){
  if(ev){
    if(ev.type==='auxclick'&&ev.button!==1) return true;
    ev.preventDefault();
    ev.stopPropagation();
  }
  if(!target) return false;
  const raw=String(target).trim();
  if(/^(https?:\/\/|mailto:)/i.test(raw)&&!raw.includes('/api/raw/')){
    return openExternalTarget(null,raw,false);
  }
  const noteId=resolveLocalNoteId(raw);
  if(noteId&&typeof openPage==='function'){
    openPage(noteId,true,{newTab:true});
    return false;
  }
  if(typeof openDocInTab==='function'){
    openDocInTab(raw,title,{newTab:true});
    return false;
  }
  return openExternalTarget(null,raw,false);
}
async function openExternalTarget(ev,target,forceReveal=false){
  if(ev){
    if(ev.type==='auxclick'&&ev.button!==1) return true;
    if(ev.type==='auxclick'&&ev.button===1&&!forceReveal){
      return openTargetInNewTab(ev,target);
    }
    ev.preventDefault();
    ev.stopPropagation();
  }
  if(!target) return false;
  const reveal=forceReveal||!!(ev&&(ev.ctrlKey||ev.metaKey));
  try{
    const res=await fetch('/api/open',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({target,reveal})
    });
    const d=await res.json().catch(()=>({}));
    if(!res.ok||!d.ok){
      toast('⚠ '+(d.error||d.detail||'Açılamadı: '+target));
      return false;
    }
    if(d.kind==='parent') toast('📂 Dosya henüz yok, üst klasör açıldı');
  }catch(e){
    toast('⚠ Bağlantı açılamadı');
  }
  return false;
}
async function openTargetLink(ev,target,forceReveal=false){
  if(ev){ev.preventDefault();ev.stopPropagation();}
  if(!target)return false;
  const reveal=forceReveal||!!(ev&&(ev.ctrlKey||ev.metaKey));
  if(ev&&ev.button===1){
    return openTargetInNewTab(null,target);
  }
  if(reveal){
    return openExternalTarget(null,target,true);
  }
  if(!/^https?:\/\//i.test(String(target).trim()) || String(target).includes('/api/raw/')){
    if(typeof openRightViewer==='function'){
      await openRightViewer(target);
      return false;
    }
    const noteId=resolveLocalNoteId(target);
    if(noteId && typeof openPage==='function'){
      openPage(noteId,true);
      return false;
    }
  }
  return openExternalTarget(null,target,false);
}
function revealTargetFolder(ev,target){
  if(ev&&ev.type==='contextmenu') return true;
  return openExternalTarget(null,target,true);
}
function resolveVaultAssetInPages(s,base){
  if(!s||s.startsWith('.')||/^Alanlar\//i.test(s)||/^(https?:\/\/|[A-Za-z]:\/)/i.test(s)) return s;
  if(typeof pages==='undefined'||!pages) return s;
  if(pages['note:'+s]) return pages['note:'+s].rel||s;
  const low=s.toLowerCase();
  const vals=Object.values(pages);
  const exact=vals.find(p=>p&&p.rel&&p.rel.toLowerCase()===low);
  if(exact) return exact.rel;
  const parts=s.split('/');
  const baseName=parts[parts.length-1].toLowerCase();
  const baseKasa=(base?String(base).split('/')[0]:'')||(typeof currentKasa!=='undefined'&&currentKasa&&currentKasa!=='all'?currentKasa:'');
  const targetKasa=parts.length>1?parts[0]:baseKasa;
  if(parts.length>1){
    const tail='/'+parts.slice(1).join('/').toLowerCase();
    const byKasaTail=vals.find(p=>p&&p.rel&&(p.kasa===targetKasa||p.rel.toLowerCase().startsWith(targetKasa.toLowerCase()+'/'))&&p.rel.toLowerCase().endsWith(tail));
    if(byKasaTail) return byKasaTail.rel;
  }
  if(targetKasa){
    const byKasaBase=vals.find(p=>p&&p.rel&&(p.kasa===targetKasa||p.rel.toLowerCase().startsWith(targetKasa.toLowerCase()+'/'))&&p.rel.split('/').pop().toLowerCase()===baseName);
    if(byKasaBase) return byKasaBase.rel;
  }
  const byAnyBase=vals.find(p=>p&&p.rel&&p.rel.split('/').pop().toLowerCase()===baseName);
  return byAnyBase?byAnyBase.rel:s;
}
function normalizeVaultAssetRel(target,base){
  let s=String(target||'').trim();
  if(!s) return '';
  if(/^https?:\/\//i.test(s)&&!s.includes('/api/raw/')) return s;
  if(s.startsWith('note:')) s=s.slice(5);
  s=s.replace(/^.*\/api\/raw\//,'');
  if(/^file:\/\/\//i.test(s)) s=s.slice(8);
  else if(/^file:\/\//i.test(s)) s=s.slice(7);
  try{ s=decodeURIComponent(s); }catch(e){}
  s=s.replace(/\\/g,'/').replace(/^\/+(?=[A-Za-z]:\/)/,'').split('#')[0].split('?')[0];
  const low=s.toLowerCase();
  for(const marker of ['/agydesk_dokuman/','/agydesk_notlar/','/agydesk_belgeler/','/notes/']){
    const idx=low.lastIndexOf(marker);
    if(idx!==-1){ s=s.slice(idx+marker.length); break; }
  }
  while(s.startsWith('../')||s.startsWith('./')){
    s=s.startsWith('../')?s.slice(3):s.slice(2);
  }
  s=s.replace(/^(?:AgyDesk_Dokuman|AgyDesk_Notlar)\//i,'').replace(/^\/+/,'');
  if(base&&s&&!s.startsWith(base+'/')&&!/^[A-Za-z]:\//.test(s)&&!s.startsWith('.')&&!/^Alanlar\//i.test(s)){
    const firstSeg=s.split('/')[0];
    const isKasa=(typeof kasalarData!=='undefined'&&Array.isArray(kasalarData)&&kasalarData.some(k=>k.key===firstSeg))||firstSeg===base.split('/')[0];
    if(!isKasa) s=base+'/'+s;
  }
  return resolveVaultAssetInPages(s,base);
}
function mdToHtml(md,base){
  const mathBlocks=[], codeBlocks=[];
  let s=splitLeadingFrontmatter(md).body;
  const unescHtml=str=>String(str||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>');
  const escAttr=str=>String(str||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const resolveRel=t=>normalizeVaultAssetRel(t,base);
  const imgPh=(t,alt)=>{
    t=String(t).trim(); const e=p=>rawUrlForRel(p);
    const cleanT=normalizeVaultAssetRel(t,'');
    const rel=resolveRel(t);
    const isHttp=/^https?:\/\//i.test(rel);
    const safeRel=escAttr(rel), safeT=escAttr(t), safeAlt=escAttr(alt||''), safeLbl=escAttr(alt||'Görsel');
    const tag=isHttp
      ?`<img class="nimg" src="${safeRel}" alt="${safeAlt}" data-rel="${safeRel}" title="Tıkla: Sağda önizle · Orta tık / Çift tıkla: Yeni sekmede aç" onclick="openRightViewer(this.dataset.rel,this.alt||'Görsel')" onauxclick="return openTargetInNewTab(event,this.dataset.rel,this.alt||'Görsel')" ondblclick="openDocInTab(this.dataset.rel,this.alt||'Görsel')">`
      :`<img class="nimg" src="${e(rel)}" data-alt="${e(cleanT)}" data-fallback-rel="${escAttr(cleanT)}" data-raw="${safeT}" data-rel="${safeRel}" alt="${safeAlt}" title="Tıkla: Sağda önizle · Orta tık / Çift tıkla: Yeni sekmede aç" loading="lazy" onclick="openRightViewer(this.dataset.rel||this.src,this.alt)" onauxclick="return openTargetInNewTab(event,this.dataset.rel||this.src,this.alt||'Görsel')" ondblclick="openDocInTab(this.dataset.rel||this.src,this.alt)" onerror="if(this.dataset.alt&&!this.dataset.t){this.dataset.t=1;this.src=this.dataset.alt;this.dataset.rel=this.dataset.fallbackRel||this.dataset.rel}"><button class="emb-x" data-raw="${safeT}" onclick="event.stopPropagation();removeEmbed(this.dataset.raw)" title="Bu eki nottan kaldır">✕ kaldır</button>`;
    return `@@CODE_${codeBlocks.push(tag)-1}@@`;
  };
  const docPh=(t,alt)=>{
    t=String(t).trim(); const rel=resolveRel(t);
    const ft=fileTypeKey(rel);
    const ic=ft?fileTypeSvg(ft,false):fileTypeSvg('doc',false);
    const lbl=alt||rel.split('/').pop()||t.split('/').pop();
    const safeRel=escAttr(rel), safeLbl=escAttr(lbl), safeT=escAttr(t);
    const tag=`<span class="doc-chip" data-rel="${safeRel}" data-lbl="${safeLbl}" onclick="openRightViewer(this.dataset.rel,this.dataset.lbl)" onauxclick="return openTargetInNewTab(event,this.dataset.rel,this.dataset.lbl)" ondblclick="openDocInTab(this.dataset.rel,this.dataset.lbl)" title="Sol tık: Sağda önizle · Orta tık (scroll): Yeni sekmede aç · Sağ tık: Seçenekler (${safeRel})">${ic} ${escHtml(lbl)} <small style="opacity:.65">👁 önizle</small><small style="opacity:.85;margin-left:3px;padding:1px 5px;border-radius:4px;background:var(--cu-d);border:1px solid color-mix(in srgb,var(--cu) 35%,transparent)" onclick="event.stopPropagation();openDocInTab(this.parentElement.dataset.rel,this.parentElement.dataset.lbl,{newTab:true})" title="AgyDesk içinde yeni sekmede tam ekran aç">⤢ sekmede aç</small><button class="emb-x" data-raw="${safeT}" onclick="event.stopPropagation();removeEmbed(this.dataset.raw)" title="Bu eki nottan kaldır">✕ kaldır</button></span>`;
    return `@@CODE_${codeBlocks.push(tag)-1}@@`;
  };
  s=s.replace(/```sema[ \t]+([\w-]+)[^\n]*\n([\s\S]*?)```/g,(_,n)=>{
    const i=codeBlocks.push(wrapWindow(`<div class="sema">${semaSvg(n)}</div>`,'Devre Şeması · '+escHtml(n),false))-1;
    return `@@CODE_${i}@@`;
  });
  s=s.replace(/```mermaid\n([\s\S]*?)```/g,(_,c)=>{
    const i=codeBlocks.push(wrapWindow(`<div class="mermaid" style="background:var(--bg);padding:14px;border-radius:10px;border:1px solid var(--line)">${escHtml(c.trim())}</div>`,'Akış / Blok Diyagramı · Mermaid',false))-1;
    return `@@CODE_${i}@@`;
  });
  s=s.replace(/```(\w*)\n([\s\S]*?)```/g,(_,l,c)=>{
    const raw=l.trim().toLowerCase();
    const guess=!raw&&(/(RCC|GPIO|TIM\d|ADC\d|uint\d+_t|#include|->|\|=)/.test(c)?'c':(/\b(def |import |print\()/.test(c)?'py':''));
    const key=raw||guess;
    const lbl=LANG_NAMES[key]||(key?key.toUpperCase():'Kod / Metin');
    const esc=c.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const i=codeBlocks.push(wrapWindow(`<pre><code>${hlCode(esc,key||'c')}</code></pre>`,lbl,true))-1;
    return `@@CODE_${i}@@`;
  });
  s=s.replace(/\$\$([\s\S]*?)\$\$/g,(_,m)=>{
    const i=mathBlocks.push({d:true,m:m.trim()})-1;
    return `@@MATH_${i}@@`;
  });
  s=s.replace(/\$([^\$\n]+?)\$/g,(_,m)=>{
    const i=mathBlocks.push({d:false,m:m.trim()})-1;
    return `@@MATH_${i}@@`;
  });
  s=s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  s=s.replace(/!\[\[([^\]|]+\.(?:png|jpe?g|gif|webp|bmp|svg|avif))(?:\|([^\]]*))?\]\]/gi,(_,t,a)=>imgPh(t,a||''));
  s=s.replace(/!?\[\[([^\]|]+\.(?:pdf|docx?|pptx?|xlsx?|csv|txt))(?:\|([^\]]*))?\]\]/gi,(_,t,a)=>docPh(t,a||''));
  s=s.replace(/!\[([^\]]*)\]\(([^)\n]+\.(?:pdf|docx?|pptx?|xlsx?|csv|txt))\)/gi,(_,a,t)=>docPh(t,a));
  s=s.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g,(_,a,t)=>imgPh(t,a));
  s=s.replace(/\[\[([^\]]+)\]\]/g,(_,inner)=>{
    const {id,label}=resolveWiki(inner);
    return id?`<span class="link" data-noteid="${escAttr(id)}" onclick="openPage('${id}')" onauxclick="if(event.button===1){event.preventDefault();event.stopPropagation();openPage('${id}',true,{newTab:true});}">📄 ${label}</span>`:`<span class="link">[[${label}]]</span>`;
  });
  const isExtUrl=str=>/^(https?:\/\/|mailto:)/i.test(str);
  const isLocalPath=str=>/^(file:\/\/\/?|[A-Za-z]:[\\/]|~[\\/])/i.test(str);
  const trimTrail=str=>{
    let r=str;
    while(/[.,;:!?]$/.test(r)) r=r.slice(0,-1);
    while(r.endsWith(')')&&(r.match(/\(/g)||[]).length<(r.match(/\)/g)||[]).length) r=r.slice(0,-1);
    return r;
  };
  const makeUrlTag=(url,lbl)=>{
    const tag=`<a class="ext-link" href="${escAttr(url)}" data-target="${escAttr(url)}" onclick="return openTargetLink(event,this.dataset.target)" onauxclick="return openExternalTarget(event,this.dataset.target)" title="Tarayıcıda aç: ${escAttr(url)}">${lbl}</a>`;
    return `@@CODE_${codeBlocks.push(tag)-1}@@`;
  };
  const makePathTag=(p,lbl)=>{
    const tag=`<a class="path-link" href="#" data-target="${escAttr(p)}" onclick="return openTargetLink(event,this.dataset.target)" onauxclick="return openTargetInNewTab(event,this.dataset.target)" title="Sol tık: Sağ panelde önizle · Orta tık (scroll): Yeni sekmede aç · Sağ tık: Seçenekler">${lbl}</a>`;
    return `@@CODE_${codeBlocks.push(tag)-1}@@`;
  };
  s=s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(full,lbl,rawTgt)=>{
    const tgt=unescHtml(rawTgt.trim());
    if(isExtUrl(tgt)) return makeUrlTag(tgt,lbl);
    if(isLocalPath(tgt)) return makePathTag(tgt,lbl);
    return full;
  });
  s=s.replace(/`([^`\n]+)`/g,(_,rawInner)=>{
    const clean=unescHtml(rawInner.trim());
    if(isExtUrl(clean)||isLocalPath(clean)){
      const tag=`<code class="path-code" data-target="${escAttr(clean)}" onclick="return openTargetLink(event,this.dataset.target)" onauxclick="return openTargetInNewTab(event,this.dataset.target)" title="Sol tık: Sağ panelde önizle · Orta tık (scroll): Yeni sekmede aç · Sağ tık: Seçenekler">${rawInner}</code>`;
      return `@@CODE_${codeBlocks.push(tag)-1}@@`;
    }
    return `@@CODE_${codeBlocks.push(`<code>${rawInner}</code>`)-1}@@`;
  });
  s=s.replace(/(https?:\/\/[^\s<>"'`]+|file:\/\/\/?[^\s<>"'`]+)/gi,m=>{
    const clean=trimTrail(m), trail=m.slice(clean.length), raw=unescHtml(clean);
    return (isExtUrl(raw)?makeUrlTag(raw,clean):makePathTag(raw,clean))+trail;
  });
  s=s.replace(/(^|[\s(>])((?:[A-Za-z]:[\\/]|~[\\/])[^\s<>"'`|?*]+)/g,(_,pre,p)=>{
    const clean=trimTrail(p), trail=p.slice(clean.length), raw=unescHtml(clean);
    return pre+makePathTag(raw,clean)+trail;
  });
  s=s.replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>');
  s=s.replace(/\*([^*\n]+)\*/g,'<i>$1</i>');
  const lines=s.split('\n');
  let out='', inList=false, inTable=false, inQuote=false;
  const closeAll=()=>{
    if(inList){out+='</ul>';inList=false;}
    if(inTable){out+='</tbody></table>';inTable=false;}
    if(inQuote){out+='</blockquote>';inQuote=false;}
  };
  for(let idx=0;idx<lines.length;idx++){
    const ln=lines[idx];
    if(/^@@CODE_\d+@@$/.test(ln.trim())||/^@@MATH_\d+@@$/.test(ln.trim())){closeAll();out+=ln+'\n';continue;}
    if(/^---+$/.test(ln.trim())){closeAll();out+='<hr>';continue;}
    if(/^(#{1,6})\s+(.+)/.test(ln)){const lvl=RegExp.$1.length;closeAll();out+=`<h${lvl}>${RegExp.$2}</h${lvl}>`;continue;}
    if(/^&gt;\s?(.*)/.test(ln)){
      if(!inQuote){closeAll();out+='<blockquote>';inQuote=true;}
      const qt=RegExp.$1.replace(/^\[!(\w+)\]\s*(.*)/,'<b style="color:var(--cu)">[$1] $2</b>');
      out+=qt+'<br>';continue;
    }
    if(/^\|(.+)\|$/.test(ln.trim())){
      const cells=ln.trim().slice(1,-1).split('|').map(c=>c.trim());
      if(cells.every(c=>/^:?-{2,}:?$/.test(c)))continue;
      if(!inTable){
        closeAll();
        out+='<table><thead><tr>'+cells.map(c=>`<th>${c}</th>`).join('')+'</tr></thead><tbody>';
        inTable=true;
      }else{
        out+='<tr>'+cells.map(c=>`<td>${c}</td>`).join('')+'</tr>';
      }
      continue;
    }
    if(/^\s*[-*]\s+(.+)/.test(ln)||/^\s*\d+\.\s+(.+)/.test(ln)){
      if(!inList){closeAll();out+='<ul>';inList=true;}
      out+=`<li>${RegExp.$1}</li>`;continue;
    }
    if(!ln.trim()){closeAll();continue;}
    closeAll();
    out+=`<p>${ln}</p>`;
  }
  closeAll();
  out=out.replace(/@@MATH_(\d+)@@/g,(_,i)=>{
    const b=mathBlocks[+i];
    if(window.katex){
      try{return katex.renderToString(b.m,{displayMode:b.d,throwOnError:false,macros:KATEX_MACROS});}catch(e){}
    }
    return b.d?`<div class="math">${escHtml(b.m)}</div>`:`<code style="color:var(--cu)">${escHtml(b.m)}</code>`;
  });
  out=out.replace(/@@CODE_(\d+)@@/g,(_,i)=>codeBlocks[+i]);
  return out;
}
const KATEX_MACROS={'\\dddot':'\\overset{\\dots}{#1}','\\ddddot':'\\overset{\\dots\\!.}{#1}'};
let openTabs=['kasalar'], active='kasalar';
let checkedSources=new Set();
const WIN_ID=(()=>{
  try{
    let id=sessionStorage.getItem('agydesk_win_id');
    if(!id){
      id='w_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,6);
      sessionStorage.setItem('agydesk_win_id',id);
    }
    return id;
  }catch(e){
    return 'w_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,6);
  }
})();
const TAB_STORE_KEY='agydesk_tabs_v1';
const LAST_CLOSED_WIN_KEY='agydesk_last_closed_tabs_v1';
const CLOSED_WINS_KEY='agydesk_closed_wins_v1';
const TAB_GROUPS_KEY='agydesk_tab_groups_v1';
const TAB_GROUP_COLORS=[
  {id:'blue',  name:'Mavi',    hex:'#4b8df8'},
  {id:'purple',name:'Mor',     hex:'#a78bfa'},
  {id:'green', name:'Yeşil',   hex:'#34d399'},
  {id:'amber', name:'Bakır',   hex:'#e0a458'},
  {id:'red',   name:'Kırmızı', hex:'#f87171'},
  {id:'pink',  name:'Pembe',   hex:'#f472b6'},
  {id:'cyan',  name:'Turkuaz', hex:'#22d3ee'},
  {id:'grey',  name:'Gri',     hex:'#94a3b8'}
];
let tabGroups=[];
let tabGroupMap={};
let _tabGroupsDirty=false;
let _bootNeedServerGroups=false;
const NOTE_SCROLL_KEY='agydesk_note_scrolls_v1';
const IMG_ROT_KEY='agydesk_img_rot_v1';
const AI_META_KEY='agydesk_ai_meta_v1';
const AI_DRAWER_KEY='agydesk_ai_drawer_v1';
const UI_SYNC_KEYS=[
  'agydesk_theme',
  'agydesk_theme_alts',
  TAB_STORE_KEY,
  LAST_CLOSED_WIN_KEY,
  CLOSED_WINS_KEY,
  TAB_GROUPS_KEY,
  CLOSED_TABS_KEY,
  NOTE_SCROLL_KEY,
  IMG_ROT_KEY,
  AI_META_KEY,
  AI_DRAWER_KEY,
  'agydesk_font',
  'agydesk_tz',
  'agydesk_fullw',
  'agydesk_kview',
  'agydesk_effort',
  'agydesk_clock_fmt',
  'agydesk_bat_mode',
  'agydesk_bat_thresh',
  'agydesk_pdf_filter',
  'agydesk_rail'
];
let _restoringSession=false;
let _uiStateHydrated=false;
let _closedWinsDirty=false;
let _bootNeedServerClosedWin=false;
let _uiStatePendingPatch={};
let _uiStateFlushTimer=null;
const _initialLocalSeed={};
try{
  UI_SYNC_KEYS.forEach(k=>{
    const v=localStorage.getItem(k);
    if(v!==null) _initialLocalSeed[k]=v;
  });
}catch(e){}
let noteScrollMap={};
try{
  const rawSc=JSON.parse(localStorage.getItem(NOTE_SCROLL_KEY)||'{}');
  if(rawSc&&typeof rawSc==='object') noteScrollMap=rawSc;
}catch(e){}
let _mountedNoteScrollId=null;
let _pendingScrollRestore=null;
let _noteScrollSaveTimer=null;
let _mainScrollRaf=0;
let _mmClickLock=null;

function persistUiState(patch,immediate=false){
  if(!patch||typeof patch!=='object') return;
  try{
    Object.entries(patch).forEach(([k,v])=>{
      if(v===null||v===undefined) localStorage.removeItem(k);
      else localStorage.setItem(k,String(v));
    });
  }catch(e){}
  if(!_uiStateHydrated) return;
  Object.assign(_uiStatePendingPatch,patch);
  if(immediate){
    flushUiStateRemote(false);
    return;
  }
  if(_uiStateFlushTimer) clearTimeout(_uiStateFlushTimer);
  _uiStateFlushTimer=setTimeout(()=>flushUiStateRemote(false),280);
}
function flushUiStateRemote(useBeacon=false){
  if(_uiStateFlushTimer){ clearTimeout(_uiStateFlushTimer); _uiStateFlushTimer=null; }
  if(!_uiStateHydrated) return;
  const payload=_uiStatePendingPatch;
  if(!payload||!Object.keys(payload).length) return;
  _uiStatePendingPatch={};
  const body=JSON.stringify(payload);
  if(useBeacon&&navigator.sendBeacon){
    try{
      navigator.sendBeacon('/api/ui_state',new Blob([body],{type:'application/json'}));
      return;
    }catch(e){}
  }
  fetch('/api/ui_state',{method:'POST',headers:{'Content-Type':'application/json'},body}).catch(()=>{});
}
function persistNoteScrolls(immediate=false){
  const keys=Object.keys(noteScrollMap);
  if(keys.length>120){
    const keep={};
    keys.slice(-100).forEach(k=>{ keep[k]=noteScrollMap[k]; });
    noteScrollMap=keep;
  }
  const raw=JSON.stringify(noteScrollMap);
  if(immediate){ persistUiState({[NOTE_SCROLL_KEY]:raw},true); return; }
  if(_noteScrollSaveTimer) clearTimeout(_noteScrollSaveTimer);
  _noteScrollSaveTimer=setTimeout(()=>{
    _noteScrollSaveTimer=null;
    persistUiState({[NOTE_SCROLL_KEY]:JSON.stringify(noteScrollMap)});
  },300);
}
const chatScrollMap=Object.create(null);
function saveChatScroll(id){
  if(id==='studychat'){
    if(active!=='studychat') return;
    const c=$('#scChat');
    if(!c||!c.isConnected||c.clientHeight===0||c._restoringScroll) return;
    const sid=c.dataset.rendered||getStudySessId();
    chatScrollMap['studychat:'+sid]={
      top:Math.max(0,Math.round(c.scrollTop||0)),
      atBottom:(c.scrollHeight-c.clientHeight-c.scrollTop)<60
    };
  }else if(id&&isAI(id)){
    if(active!==id) return;
    const c=$('#aichat');
    if(!c||!c.isConnected||c.clientHeight===0||c._restoringScroll) return;
    chatScrollMap[id]={
      top:Math.max(0,Math.round(c.scrollTop||0)),
      atBottom:(c.scrollHeight-c.clientHeight-c.scrollTop)<60
    };
  }
}
function saveMainScroll(forceId=null){
  const chatTarget=forceId||(active==='studychat'?'studychat':(isAI(active)?active:null));
  if(chatTarget) saveChatScroll(chatTarget);
  const targetId=forceId||_mountedNoteScrollId;
  if(!targetId||!String(targetId).startsWith('note:')) return;
  const m=$('#main');
  if(!m||!m.querySelector('#doc')) return;
  const top=Math.max(0,Math.round(m.scrollTop||0));
  if(noteScrollMap[targetId]!==top){
    noteScrollMap[targetId]=top;
    persistNoteScrolls(false);
  }
}
function restoreMainScroll(id){
  const m=$('#main');
  if(!m) return;
  const target=Math.max(0,Number(noteScrollMap[id]||0));
  _pendingScrollRestore=target>0?{id,top:target,userScrolled:false}:null;
  m.scrollTop=target;
  syncNotionMinimapActive();
  syncNotionFloatLock();
  if(target>0){
    const reapply=()=>{
      if(!_pendingScrollRestore||_pendingScrollRestore.id!==id||_pendingScrollRestore.userScrolled) return;
      const curM=$('#main');
      if(!curM||active!==id||!curM.querySelector('#doc')) return;
      curM.scrollTop=target;
      syncNotionMinimapActive();
      syncNotionFloatLock();
    };
    requestAnimationFrame(reapply);
    setTimeout(reapply,120);
    setTimeout(()=>{
      reapply();
      if(_pendingScrollRestore&&_pendingScrollRestore.id===id) _pendingScrollRestore=null;
    },380);
  }
}
function initMainScrollTracking(){
  const m=$('#main');
  if(!m||m.dataset.scrollWired==='1') return;
  m.dataset.scrollWired='1';
  const cancelRestore=()=>{ if(_pendingScrollRestore) _pendingScrollRestore.userScrolled=true; _mmClickLock=null; };
  m.addEventListener('wheel',cancelRestore,{passive:true});
  m.addEventListener('touchstart',cancelRestore,{passive:true});
  m.addEventListener('mousedown',cancelRestore,{passive:true});
  m.addEventListener('scroll',()=>{
    if(_mainScrollRaf) return;
    _mainScrollRaf=requestAnimationFrame(()=>{
      _mainScrollRaf=0;
      if(_mountedNoteScrollId&&active===_mountedNoteScrollId&&m.querySelector('#doc')){
        const top=Math.max(0,Math.round(m.scrollTop||0));
        if(!_pendingScrollRestore||_pendingScrollRestore.userScrolled){
          noteScrollMap[_mountedNoteScrollId]=top;
          persistNoteScrolls(false);
        }
        syncNotionFloatLock();
        syncNotionMinimapActive();
      }
    });
  },{passive:true});
}

/* ---------- Chrome Tarzı Sekme Grupları (Paylaşımlı Kalıcı Depo + ⊞ Hub + Yeni Pencere) ---------- */
function tabGroupColorHex(cid){
  const c=TAB_GROUP_COLORS.find(x=>x.id===cid);
  return c?c.hex:TAB_GROUP_COLORS[0].hex;
}
function isPersistableGroupTab(id,forUserGroup=false){
  if(typeof id!=='string'||!id) return false;
  if(id==='kasalar'||id.startsWith('blank:')) return false;
  if(id.startsWith('ai')&&id!=='side_ai'){
    if(forUserGroup) return true;
    const s=(typeof ai!=='undefined'&&ai)?ai[id]:null;
    if(s&&typeof hasChatActivity==='function'&&hasChatActivity(s)) return true;
    if(typeof aiMeta!=='undefined'&&aiMeta&&aiMeta.items&&aiMeta.items[id]) return true;
    return false;
  }
  return true;
}
function normTabIdForGroup(id){
  if(typeof id!=='string'||!id) return '';
  return id.startsWith('note:')?('note:'+normalizeVaultAssetRel(id.slice(5),'')):id;
}
function getTabGroup(gid){
  return tabGroups.find(g=>g&&g.id===gid)||null;
}
function getGroupOfTab(tabId){
  const gid=tabGroupMap[tabId];
  return gid?getTabGroup(gid):null;
}
function getGroupTabs(gid){
  return openTabs.filter(t=>tabGroupMap[t]===gid);
}
function isTabCollapsed(tabId){
  const g=getGroupOfTab(tabId);
  return !!(g&&g.collapsed);
}
function getVisibleTabs(){
  return openTabs.filter(t=>!isTabCollapsed(t));
}
function pickFallbackActiveTab(preferIdx=0){
  const vis=getVisibleTabs();
  if(vis.length){
    let best=vis[0], bestDist=Infinity;
    vis.forEach(t=>{
      const dist=Math.abs(openTabs.indexOf(t)-preferIdx);
      if(dist<bestDist){ bestDist=dist; best=t; }
    });
    return best;
  }
  if(!openTabs.includes('kasalar')) openTabs.unshift('kasalar');
  else delete tabGroupMap['kasalar'];
  return 'kasalar';
}
function normalizeTabGroupsOrder(){
  const tabSet=new Set(openTabs);
  Object.keys(tabGroupMap).forEach(k=>{
    if(!tabSet.has(k)||k==='kasalar'||!getTabGroup(tabGroupMap[k])) delete tabGroupMap[k];
  });
  const usedGids=new Set(Object.values(tabGroupMap));
  tabGroups=tabGroups.filter(g=>g&&usedGids.has(g.id));
  if(!tabGroups.length) return;
  const seenGids=new Set();
  const reordered=[];
  openTabs.forEach(t=>{
    const gid=tabGroupMap[t];
    if(!gid){ reordered.push(t); return; }
    if(seenGids.has(gid)) return;
    seenGids.add(gid);
    openTabs.forEach(x=>{ if(tabGroupMap[x]===gid) reordered.push(x); });
  });
  openTabs=reordered;
}
function ensureAiPlaceholderForTab(t){
  if(!t||!t.startsWith('ai')||t==='side_ai') return;
  if(typeof ai==='undefined'||!ai) return;
  if(!ai[t]){
    const num=parseInt(t.slice(2),10);
    if(Number.isFinite(num)&&num>aiN) aiN=num;
    const savedTitle=(typeof aiMeta!=='undefined'&&aiMeta&&aiMeta.items&&aiMeta.items[t]&&aiMeta.items[t].title)||'AI Sohbet';
    ai[t]={title:savedTitle,msgs:[],sources:[],running:false,unread:false,step:'',mode:'y',allow:{},checkpoints:0,timers:[],pending:null,attachments:[]};
  }
}
function readSavedGroupsStore(){
  try{
    const raw=localStorage.getItem(TAB_GROUPS_KEY);
    if(!raw) return [];
    const arr=JSON.parse(raw);
    if(!Array.isArray(arr)) return [];
    const out=[];
    const seenIds=new Set();
    arr.forEach((g,idx)=>{
      if(!g||typeof g!=='object') return;
      const gid=typeof g.id==='string'&&g.id?g.id:('grp_'+idx);
      if(seenIds.has(gid)) return;
      seenIds.add(gid);
      const cleanTabs=[];
      (Array.isArray(g.tabs)?g.tabs:[]).forEach(rt=>{
        const t=normTabIdForGroup(rt);
        if(!t||t==='kasalar'||t.startsWith('blank:')||cleanTabs.includes(t)) return;
        cleanTabs.push(t);
      });
      if(!cleanTabs.length) return;
      out.push({
        id:gid,
        title:String(g.title||'').trim()||(g.autoSession?'Önceki Oturum':'Grup'),
        color:TAB_GROUP_COLORS.some(c=>c.id===g.color)?g.color:(g.autoSession?'grey':'blue'),
        autoSession:!!g.autoSession,
        tabs:cleanTabs
      });
    });
    return out;
  }catch(e){ return []; }
}
function writeSavedGroupsStore(arr,immediate=false){
  try{
    const raw=JSON.stringify(Array.isArray(arr)?arr:[]);
    localStorage.setItem(TAB_GROUPS_KEY,raw);
    _tabGroupsDirty=true;
    persistUiState({[TAB_GROUPS_KEY]:raw},immediate);
    if(typeof tabDockBC!=='undefined'&&tabDockBC){
      try{ tabDockBC.postMessage({type:'tab-groups-sync',from:typeof TAB_DOCK_WIN_ID!=='undefined'?TAB_DOCK_WIN_ID:''}); }catch(e){}
    }
  }catch(e){}
}
function syncTabGroupsStore(opts={}){
  if(_restoringSession) return readSavedGroupsStore();
  const includeUngroupedAsPrev=!!opts.includeUngroupedAsPrev;
  const removeSet=new Set(Array.isArray(opts.removeIds)?opts.removeIds:[]);
  const immediate=!!opts.immediate;
  normalizeTabGroupsOrder();
  // Mevcut paylaşımlı depoyu oku ki diğer pencerelerdeki veya ⊞ içinde gizli gruplar ASLA silinmesin
  const store=readSavedGroupsStore().filter(g=>!removeSet.has(g.id));
  const byId=new Map(store.map(g=>[g.id,g]));
  tabGroups.forEach(g=>{
    if(removeSet.has(g.id)) return;
    const isUser=!g.autoSession;
    const tabs=openTabs.filter(t=>tabGroupMap[t]===g.id&&isPersistableGroupTab(t,isUser));
    if(!tabs.length) return;
    const item={
      id:g.id,
      title:String(g.title||'').trim()||(g.autoSession?'Önceki Oturum':'Grup'),
      color:TAB_GROUP_COLORS.some(c=>c.id===g.color)?g.color:(g.autoSession?'grey':'blue'),
      autoSession:!!g.autoSession,
      tabs:[...new Set(tabs)]
    };
    if(byId.has(g.id)){
      const idx=store.findIndex(x=>x.id===g.id);
      if(idx!==-1) store[idx]=item;
      byId.set(g.id,item);
    }else{
      store.push(item);
      byId.set(g.id,item);
    }
  });
  if(includeUngroupedAsPrev){
    const userGroupTabSet=new Set();
    store.forEach(g=>{ if(!g.autoSession) g.tabs.forEach(t=>userGroupTabSet.add(t)); });
    const ungrouped=openTabs.filter(t=>!tabGroupMap[t]&&isPersistableGroupTab(t,false)&&!userGroupTabSet.has(t));
    if(ungrouped.length){
      let prevGrp=store.find(g=>g.autoSession);
      if(prevGrp){
        ungrouped.forEach(t=>{ if(!prevGrp.tabs.includes(t)) prevGrp.tabs.push(t); });
      }else{
        prevGrp={id:'grp_prev_session',title:'Önceki Oturum',color:'grey',autoSession:true,tabs:[...new Set(ungrouped)]};
        store.unshift(prevGrp);
      }
    }
  }
  writeSavedGroupsStore(store,immediate);
  return store;
}
function persistTabGroupsSnapshot(includeUngroupedAsPrev=false,immediate=false){
  return syncTabGroupsStore({includeUngroupedAsPrev,immediate});
}
function mergeExtraTabsIntoSavedStore(groupsArr,extraUngroupedTabs=[]){
  const store=readSavedGroupsStore();
  const byId=new Map(store.map(g=>[g.id,g]));
  let changed=false;
  (Array.isArray(groupsArr)?groupsArr:[]).forEach((g,idx)=>{
    if(!g||!Array.isArray(g.tabs)) return;
    const gid=typeof g.id==='string'&&g.id?g.id:('grp_'+Date.now().toString(36)+'_'+idx);
    const cleanTabs=[];
    g.tabs.forEach(rt=>{
      const t=normTabIdForGroup(rt);
      if(!t||t==='kasalar'||t.startsWith('blank:')||cleanTabs.includes(t)) return;
      cleanTabs.push(t);
    });
    if(!cleanTabs.length) return;
    if(!byId.has(gid)){
      const item={
        id:gid,
        title:String(g.title||'').trim()||(g.autoSession?'Önceki Oturum':'Grup'),
        color:TAB_GROUP_COLORS.some(c=>c.id===g.color)?g.color:(g.autoSession?'grey':'blue'),
        autoSession:!!g.autoSession,
        tabs:cleanTabs
      };
      store.push(item);
      byId.set(gid,item);
      changed=true;
    }
  });
  const usedInUser=new Set();
  store.forEach(g=>{ if(!g.autoSession) g.tabs.forEach(t=>usedInUser.add(t)); });
  const extras=[];
  (extraUngroupedTabs||[]).forEach(rt=>{
    const t=normTabIdForGroup(rt);
    if(!t||t==='kasalar'||t.startsWith('blank:')||(t.startsWith('ai')&&t!=='side_ai')||usedInUser.has(t)||extras.includes(t)) return;
    extras.push(t);
  });
  if(extras.length){
    let prevGrp=store.find(g=>g.autoSession);
    if(!prevGrp){
      prevGrp={id:'grp_prev_session',title:'Önceki Oturum',color:'grey',autoSession:true,tabs:[]};
      store.unshift(prevGrp);
    }
    extras.forEach(t=>{ if(!prevGrp.tabs.includes(t)){ prevGrp.tabs.push(t); changed=true; } });
  }
  if(changed) writeSavedGroupsStore(store,false);
  return store;
}
function loadFreshTabGroupsFromStorage(){
  // Yeni açılışta kayıtlı gruplar & Önceki Oturum sekme çubuğunu doldurmaz; sol üstteki kompakt ⊞ Gruplar butonunda saklanır
  try{
    const rawGroups=localStorage.getItem(TAB_GROUPS_KEY);
    let crashGroups=[];
    let crashExtras=[];
    try{
      const lastStore=JSON.parse(localStorage.getItem(TAB_STORE_KEY)||'null');
      if(lastStore&&lastStore.cleanClosed===false&&Array.isArray(lastStore.openTabs)){
        const prevMap=(lastStore.tabGroupMap&&typeof lastStore.tabGroupMap==='object')?lastStore.tabGroupMap:{};
        if(Array.isArray(lastStore.tabGroups)&&lastStore.tabGroups.length){
          crashGroups=lastStore.tabGroups.map(g=>({
            id:g.id,title:g.title,color:g.color,autoSession:!!g.autoSession,
            tabs:lastStore.openTabs.filter(t=>prevMap[t]===g.id)
          }));
        }
        crashExtras=lastStore.openTabs.filter(t=>!prevMap[t]&&isPersistableGroupTab(t,false));
      }
    }catch(e){}
    if(rawGroups===null){
      const rawClosed=localStorage.getItem(CLOSED_WINS_KEY);
      if(rawClosed===null&&!crashGroups.length&&!crashExtras.length){
        _bootNeedServerGroups=true;
        return false;
      }
      let migTabs=[];
      try{
        const lst=JSON.parse(rawClosed||'[]');
        if(Array.isArray(lst)&&lst[0]&&lst[0].p&&Array.isArray(lst[0].p.openTabs)){
          migTabs=lst[0].p.openTabs.filter(t=>isPersistableGroupTab(t,false));
        }
      }catch(e){}
      crashExtras=[...migTabs,...crashExtras];
    }
    if(crashGroups.length||crashExtras.length){
      mergeExtraTabsIntoSavedStore(crashGroups,crashExtras);
    }
    return readSavedGroupsStore().length>0;
  }catch(e){ return false; }
}
function getAllKnownGroups(){
  normalizeTabGroupsOrder();
  const map=new Map();
  readSavedGroupsStore().forEach(sg=>{
    map.set(sg.id,{...sg,tabs:[...sg.tabs],isOpen:false});
  });
  tabGroups.forEach(g=>{
    const tabs=getGroupTabs(g.id);
    if(!tabs.length) return;
    map.set(g.id,{
      id:g.id,
      title:String(g.title||'').trim()||(g.autoSession?'Önceki Oturum':'Grup'),
      color:g.color,
      collapsed:!!g.collapsed,
      autoSession:!!g.autoSession,
      tabs:[...tabs],
      isOpen:true
    });
  });
  return [...map.values()];
}
function openSavedGroupInCurrentWindow(gid){
  const openG=getTabGroup(gid);
  if(openG){
    openG.collapsed=false;
    const gTabs=getGroupTabs(gid);
    if(gTabs.length) openPage(gTabs[0],true);
    else renderTabs();
    return;
  }
  const sg=readSavedGroupsStore().find(x=>x.id===gid);
  if(!sg||!sg.tabs.length) return;
  const added=[];
  sg.tabs.forEach(rawT=>{
    const t=normTabIdForGroup(rawT);
    if(!t||t==='kasalar') return;
    ensureAiPlaceholderForTab(t);
    if(!openTabs.includes(t)) openTabs.push(t);
    tabGroupMap[t]=sg.id;
    added.push(t);
  });
  if(!added.length) return;
  tabGroups.push({
    id:sg.id,
    title:sg.title,
    color:sg.color,
    collapsed:false,
    autoSession:!!sg.autoSession
  });
  normalizeTabGroupsOrder();
  openPage(added[0],true);
}
function hideTabGroupToHub(gid){
  const g=getTabGroup(gid);
  if(!g) return;
  syncTabGroupsStore({immediate:true});
  const members=getGroupTabs(gid);
  if(members.includes(active)) saveMainScroll();
  members.forEach(id=>{
    delete tabGroupMap[id];
    unlockedNotes.delete(id);
    noteDomCache.delete(id);
  if(noteCache[id]&&noteCache[id]._blobUrl){
    try{ URL.revokeObjectURL(noteCache[id]._blobUrl); }catch(_){}
    delete noteCache[id]._blobUrl;
  }
    removePdfSlot(id);
    if(id.startsWith('note:')&&/\.(pptx?|ppsx)$/i.test(id)) evictPptxPdf(id.slice(5));
  });
  const mSet=new Set(members);
  openTabs=openTabs.filter(t=>!mSet.has(t));
  tabGroups=tabGroups.filter(x=>x.id!==gid);
  pruneUnlockedNotes();
  if(!openTabs.length) openTabs=['kasalar'];
  if(mSet.has(active)||!openTabs.includes(active)||isTabCollapsed(active)){
    active=pickFallbackActiveTab(0);
  }
  if(active==='kasalar') layoutMode('kasalar');
  else if(isAI(active)) layoutMode('ai');
  else if(active==='cal') layoutMode('plan');
  else if(active==='studychat') layoutMode('study');
  else if(curMode==='ai') layoutMode('write');
  renderTabs();
  syncTreeActiveHighlight();
  renderSessions();
  if(typeof renderAiDrawer==='function') renderAiDrawer();
  renderMain();
  updateSideAiCtx();
  updateRightProps();
  syncPdfFocusMode();
  saveSessionTabs();
  scheduleRecordNavState();
}
function openGroupInNewWindow(gid,screenX,screenY){
  const openG=getTabGroup(gid);
  const savedG=readSavedGroupsStore().find(x=>x.id===gid);
  const grp=openG||savedG;
  if(!grp) return;
  const tabs=(openG?getGroupTabs(gid):(savedG?savedG.tabs:[])).filter(t=>t&&t!=='kasalar');
  if(!tabs.length) return;
  syncTabGroupsStore({immediate:true});
  if(openG&&tabs.includes(active)){
    saveMainScroll();
    if(typeof flushNotionSave==='function') flushNotionSave();
  }
  const token=Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  const aiDataMap={};
  tabs.forEach(t=>{ if(isAI(t)&&ai[t]) aiDataMap[t]=ai[t]; });
  const handoff={
    tabId:tabs[0],
    currentSpace,
    currentKasa,
    aiData:(isAI(tabs[0])&&ai[tabs[0]])?ai[tabs[0]]:null,
    aiDataMap,
    restore:{
      openTabs:[...tabs],
      active:tabs[0],
      tabGroups:[{id:grp.id,title:grp.title||'',color:grp.color||'blue',collapsed:false,autoSession:!!grp.autoSession}],
      tabGroupMap:Object.fromEntries(tabs.map(t=>[t,grp.id])),
      currentSpace,
      currentKasa,
      theme:curTheme
    }
  };
  try{ localStorage.setItem('agy_detach_'+token,JSON.stringify(handoff)); }catch(e){}
  if(openG){
    hideTabGroupToHub(gid);
  }
  const dpr=window.devicePixelRatio||1;
  const winW=Math.round(Math.min(window.outerWidth||1180,1240)*dpr);
  const winH=Math.round(Math.min(window.outerHeight||780,820)*dpr);
  const baseX=Number.isFinite(screenX)?(screenX-180):((window.screenX||120)+40);
  const baseY=Number.isFinite(screenY)?(screenY-24):((window.screenY||80)+40);
  const winX=Math.round(baseX*dpr);
  const winY=Math.round(baseY*dpr);
  if(window.ipc&&typeof window.ipc.postMessage==='function'){
    window.ipc.postMessage('detach:'+JSON.stringify({tab:tabs[0],token,x:winX,y:winY,w:winW,h:winH,phys:true}));
  }else{
    const u=`${window.location.pathname}?detach_tab=${encodeURIComponent(tabs[0])}&detach_token=${encodeURIComponent(token)}`;
    window.open(u,'_blank',`width=${Math.round(winW/dpr)},height=${Math.round(winH/dpr)},left=${Math.round(baseX)},top=${Math.round(baseY)}`);
  }
}
function createTabGroup(tabIds,opts={}){
  const clean=(Array.isArray(tabIds)?tabIds:[tabIds]).filter(t=>t&&t!=='kasalar'&&openTabs.includes(t));
  if(!clean.length) return null;
  const allExisting=getAllKnownGroups();
  const usedCols=new Set(allExisting.map(g=>g.color));
  const pickCol=opts.color||(TAB_GROUP_COLORS.find(c=>!usedCols.has(c.id))||TAB_GROUP_COLORS[allExisting.length%TAB_GROUP_COLORS.length]).id;
  const gid='grp_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,6);
  const grp={id:gid,title:typeof opts.title==='string'?opts.title:'',color:pickCol,collapsed:!!opts.collapsed,autoSession:!!opts.autoSession};
  tabGroups.push(grp);
  clean.forEach(t=>{ tabGroupMap[t]=gid; });
  normalizeTabGroupsOrder();
  renderTabs();
  syncTabGroupsStore({immediate:true});
  saveSessionTabs();
  return grp;
}
function addTabToGroup(tabId,gid){
  let g=getTabGroup(gid);
  if(!g){
    const sg=readSavedGroupsStore().find(x=>x.id===gid);
    if(!sg||!tabId||tabId==='kasalar'||!openTabs.includes(tabId)) return;
    if(!sg.tabs.includes(tabId)) sg.tabs.push(tabId);
    const store=readSavedGroupsStore().map(x=>x.id===gid?sg:x);
    writeSavedGroupsStore(store,true);
    closeTab(tabId,{silentUndo:true});
    return;
  }
  if(!tabId||tabId==='kasalar'||!openTabs.includes(tabId)) return;
  const oldGid=tabGroupMap[tabId];
  tabGroupMap[tabId]=gid;
  if(active===tabId&&g.collapsed) g.collapsed=false;
  const removeIds=(oldGid&&oldGid!==gid&&!getGroupTabs(oldGid).length)?[oldGid]:[];
  normalizeTabGroupsOrder();
  renderTabs();
  syncTabGroupsStore({removeIds,immediate:true});
  saveSessionTabs();
}
function removeTabFromGroup(tabId){
  if(!tabId||!tabGroupMap[tabId]) return;
  const oldGid=tabGroupMap[tabId];
  delete tabGroupMap[tabId];
  const gTabs=getGroupTabs(oldGid);
  if(gTabs.length){
    const lastGIdx=openTabs.lastIndexOf(gTabs[gTabs.length-1]);
    const curIdx=openTabs.indexOf(tabId);
    if(curIdx!==-1&&lastGIdx!==-1&&curIdx<lastGIdx){
      openTabs.splice(curIdx,1);
      openTabs.splice(openTabs.lastIndexOf(gTabs[gTabs.length-1])+1,0,tabId);
    }
  }
  const removeIds=gTabs.length?[]:[oldGid];
  normalizeTabGroupsOrder();
  renderTabs();
  syncTabGroupsStore({removeIds,immediate:true});
  saveSessionTabs();
}
function toggleTabGroupCollapse(gid){
  const g=getTabGroup(gid);
  if(!g) return;
  g.collapsed=!g.collapsed;
  if(g.collapsed&&tabGroupMap[active]===gid){
    saveMainScroll();
    const next=pickFallbackActiveTab(openTabs.indexOf(active));
    openPage(next,true);
    return;
  }
  renderTabs();
  saveSessionTabs();
}
function ungroupTabGroup(gid){
  const g=getTabGroup(gid);
  if(!g) return;
  Object.keys(tabGroupMap).forEach(k=>{ if(tabGroupMap[k]===gid) delete tabGroupMap[k]; });
  tabGroups=tabGroups.filter(x=>x.id!==gid);
  renderTabs();
  syncTabGroupsStore({removeIds:[gid],immediate:true});
  saveSessionTabs();
}
function closeTabGroup(gid){
  const g=getTabGroup(gid);
  if(!g){
    syncTabGroupsStore({removeIds:[gid],immediate:true});
    renderTabs();
    return;
  }
  const members=getGroupTabs(gid);
  if(members.includes(active)) saveMainScroll();
  members.forEach(id=>{
    delete tabGroupMap[id];
    unlockedNotes.delete(id);
    noteDomCache.delete(id);
  if(noteCache[id]&&noteCache[id]._blobUrl){
    try{ URL.revokeObjectURL(noteCache[id]._blobUrl); }catch(_){}
    delete noteCache[id]._blobUrl;
  }
    removePdfSlot(id);
    if(id.startsWith('note:')&&/\.(pptx?|ppsx)$/i.test(id)) evictPptxPdf(id.slice(5));
  });
  const mSet=new Set(members);
  openTabs=openTabs.filter(t=>!mSet.has(t));
  tabGroups=tabGroups.filter(x=>x.id!==gid);
  pruneUnlockedNotes();
  if(!openTabs.length) openTabs=['kasalar'];
  if(mSet.has(active)||!openTabs.includes(active)||isTabCollapsed(active)){
    active=pickFallbackActiveTab(0);
  }
  if(active==='kasalar') layoutMode('kasalar');
  else if(isAI(active)) layoutMode('ai');
  else if(active==='cal') layoutMode('plan');
  else if(active==='studychat') layoutMode('study');
  else if(curMode==='ai') layoutMode('write');
  renderTabs();
  syncTreeActiveHighlight();
  renderSessions();
  if(typeof renderAiDrawer==='function') renderAiDrawer();
  renderMain();
  updateSideAiCtx();
  updateRightProps();
  syncPdfFocusMode();
  syncTabGroupsStore({removeIds:[gid],immediate:true});
  saveSessionTabs();
  scheduleRecordNavState();
}

let _sstTimer=null;
function saveSessionTabs(isClosing=false){
  if(_restoringSession||window.__IS_MD_READER) return;
  if(!isClosing){ if(_sstTimer) return; _sstTimer=setTimeout(()=>{ _sstTimer=null; _saveSessionTabsNow(false); },300); return; }
  if(_sstTimer){ clearTimeout(_sstTimer); _sstTimer=null; }
  _saveSessionTabsNow(true);
}
function _saveSessionTabsNow(isClosing){
  if(_restoringSession||window.__IS_MD_READER) return;
  try{
    normalizeTabGroupsOrder();
    const curRt=document.querySelector('.rt.on');
    const payload={
      openTabs:[...openTabs],
      active,
      tabGroups:tabGroups.map(g=>({...g})),
      tabGroupMap:{...tabGroupMap},
      cleanClosed:!!isClosing,
      curMode:typeof curMode!=='undefined'?curMode:'kasalar',
      currentSpace,
      currentKasa,
      treeOpen:{...TREE_OPEN},
      noLeft:app?app.classList.contains('no-left'):false,
      writeNoLeft:typeof writeNoLeft==='boolean'?writeNoLeft:false,
      noRight:app?app.classList.contains('no-right'):false,
      writeNoRight:typeof writeNoRight==='boolean'?writeNoRight:true,
      studyNoLeft:typeof studyNoLeft==='boolean'?studyNoLeft:false,
      studyNoRight:typeof studyNoRight==='boolean'?studyNoRight:false,
      aiNoLeft:typeof aiNoLeft==='boolean'?aiNoLeft:false,
      aiNoRight:typeof aiNoRight==='boolean'?aiNoRight:true,
      leftPct:typeof leftPct==='number'&&Number.isFinite(leftPct)?Math.round(leftPct*10000)/10000:LEFT_PCT_DEF,
      rightPct:typeof rightPct==='number'&&Number.isFinite(rightPct)?Math.round(rightPct*10000)/10000:RIGHT_PCT_DEF,
      paneSizesByMode:typeof serializePaneSizesByMode==='function'?serializePaneSizesByMode():undefined,
      viewerRightPct:(typeof viewerRightPct==='number'&&Number.isFinite(viewerRightPct)&&viewerRightPct>0)?Math.round(clampRightPct(viewerRightPct)*10000)/10000:null,
      leftW:typeof leftW==='number'?leftW:248,
      rightW:typeof rightW==='number'?rightW:340,
      rightTab:curRt?curRt.dataset.rt:'ai',
      theme:curTheme
    };
    const raw=JSON.stringify(payload);
    try{ sessionStorage.setItem(TAB_STORE_KEY,raw); }catch(e){}
    if(isClosing){
      // Ctrl+R durumunda geri alabilmek için kapanış öncesi grup deposunu sakla
      try{ sessionStorage.setItem('agy_pre_reload_groups',localStorage.getItem(TAB_GROUPS_KEY)||''); }catch(e){}
      syncTabGroupsStore({includeUngroupedAsPrev:!window.__IS_DETACHED_WIN,immediate:false});
      try{ localStorage.setItem(LAST_CLOSED_WIN_KEY,raw); }catch(e){}
      persistUiState({[LAST_CLOSED_WIN_KEY]:raw},false);
    }
    if(!window.__IS_DETACHED_WIN){
      localStorage.setItem(TAB_STORE_KEY,raw);
      persistUiState({[TAB_STORE_KEY]:raw},false);
    }
  }catch(e){}
}
function restoreSessionTabs(){
  try{
    const urlParams=new URLSearchParams(window.location.search||'');
    const isMdReaderParam=urlParams.get('md_reader')==='1';
    const openExtPath=urlParams.get('open_ext');
    if(isMdReaderParam||sessionStorage.getItem('agy_md_reader')==='1'){
      window.__IS_MD_READER=true;
      try{ sessionStorage.setItem('agy_md_reader','1'); }catch(_){}
      if(app) app.classList.add('md-reader');
      _restoringSession=true;
      openTabs=['reader_empty'];
      active='reader_empty';
      tabGroups=[];
      tabGroupMap={};
      renderTabs();
      renderMain();
      _restoringSession=false;
      if(openExtPath){
        try{
          const cleanUrl=new URL(window.location.href);
          cleanUrl.searchParams.delete('open_ext');
          history.replaceState(null,'',cleanUrl.pathname+cleanUrl.search);
        }catch(_){}
        setTimeout(()=>{ openExternalMdFromPath(openExtPath); },40);
      }
      startMdReaderPoll();
      return true;
    }
    if(openExtPath){
      try{
        const cleanUrl=new URL(window.location.href);
        cleanUrl.searchParams.delete('open_ext');
        history.replaceState(null,'',cleanUrl.pathname+cleanUrl.search);
      }catch(_){}
      setTimeout(()=>{ openExternalMdFromPath(openExtPath); },60);
    }
    const detachTab=urlParams.get('detach_tab');
    const detachToken=urlParams.get('detach_token');
    if(sessionStorage.getItem('agy_detached_win')==='1'){
      window.__IS_DETACHED_WIN=true;
    }
    if(detachTab){
      window.__IS_DETACHED_WIN=true;
      try{ sessionStorage.setItem('agy_detached_win','1'); }catch(e){}
      let handoff=null;
      if(detachToken){
        try{
          const hRaw=localStorage.getItem('agy_detach_'+detachToken);
          if(hRaw){ handoff=JSON.parse(hRaw); localStorage.removeItem('agy_detach_'+detachToken); }
        }catch(e){}
      }
      _restoringSession=true;
      if(handoff){
        if(typeof handoff.currentSpace==='string'&&handoff.currentSpace) currentSpace=handoff.currentSpace;
        if(typeof handoff.currentKasa==='string'&&handoff.currentKasa) currentKasa=handoff.currentKasa;
        if(handoff.aiData&&detachTab.startsWith('ai')){
          const num=parseInt(detachTab.slice(2),10);
          if(Number.isFinite(num)&&num>aiN) aiN=num;
          ai[detachTab]=handoff.aiData;
        }
        if(handoff.aiDataMap&&typeof handoff.aiDataMap==='object'){
          Object.entries(handoff.aiDataMap).forEach(([k,v])=>{
            if(k&&k.startsWith('ai')&&v){
              const num=parseInt(k.slice(2),10);
              if(Number.isFinite(num)&&num>aiN) aiN=num;
              ai[k]=v;
            }
          });
        }
      }
      if(detachTab.startsWith('blank:')){
        const num=parseInt(detachTab.slice(6),10);
        if(Number.isFinite(num)&&num>blankN) blankN=num;
      }else if(detachTab.startsWith('ai')&&detachTab!=='side_ai'&&!ai[detachTab]){
        ensureAiPlaceholderForTab(detachTab);
      }
      openTabs=[detachTab];
      active=detachTab;
      tabGroups=[];
      tabGroupMap={};
      const rs=handoff&&handoff.restore;
      if(rs&&Array.isArray(rs.openTabs)){
        const cl=[];
        rs.openTabs.forEach(t=>{
          if(typeof t!=='string'||!t||cl.includes(t)) return;
          if(t.startsWith('note:')) t='note:'+normalizeVaultAssetRel(t.slice(5),'');
          if(cl.includes(t)) return;
          if(t.startsWith('blank:')){ const n=parseInt(t.slice(6),10); if(Number.isFinite(n)&&n>blankN) blankN=n; }
          else if(t.startsWith('ai')&&t!=='side_ai'){ ensureAiPlaceholderForTab(t); }
          cl.push(t);
        });
        if(typeof rs.theme==='string'&&rs.theme){ try{ sessionStorage.setItem('agydesk_win_theme',rs.theme); }catch(e){} applyTheme(rs.theme,false); }
        if(cl.length){
          openTabs=cl;
          active=(typeof rs.active==='string'&&cl.includes(rs.active))?rs.active:cl[0];
          if(typeof rs.currentSpace==='string'&&rs.currentSpace) currentSpace=rs.currentSpace;
          if(typeof rs.currentKasa==='string'&&rs.currentKasa) currentKasa=rs.currentKasa;
          if(Array.isArray(rs.tabGroups)){
            tabGroups=rs.tabGroups.filter(g=>g&&typeof g.id==='string').map(g=>({
              id:g.id,title:String(g.title||''),color:TAB_GROUP_COLORS.some(c=>c.id===g.color)?g.color:'blue',collapsed:!!g.collapsed,autoSession:!!g.autoSession
            }));
          }
          if(rs.tabGroupMap&&typeof rs.tabGroupMap==='object'){
            Object.entries(rs.tabGroupMap).forEach(([k,gid])=>{
              const nk=normTabIdForGroup(k);
              if(nk&&nk!=='kasalar'&&openTabs.includes(nk)&&getTabGroup(gid)) tabGroupMap[nk]=gid;
            });
          }
          normalizeTabGroupsOrder();
        }
      }
      const targetMode=active==='kasalar'?'kasalar':(isAI(active)?'ai':(active==='cal'?'plan':(active==='studychat'?'study':'write')));
      layoutMode(targetMode);
      syncPdfSlotsWithTabs();
      renderTabs();
      renderTree();
      renderSessions();
      renderMain();
      updateSideAiCtx();
      updateRightProps();
      syncPdfFocusMode();
      _restoringSession=false;
      saveSessionTabs();
      try{ history.replaceState(null,'',window.location.pathname); }catch(e){}
      return true;
    }
    let winRaw=null;
    try{ winRaw=sessionStorage.getItem(TAB_STORE_KEY); }catch(e){}
    const isFreshWindow=!winRaw;
    if(isFreshWindow){
      // Yeni pencere açılışı: her zaman sade Çalışma Alanları ekranıyla başla; kayıtlı gruplar & Önceki Oturum üst çubukta daraltılmış olarak bekler
      _restoringSession=true;
      let prefs=null;
      try{ prefs=JSON.parse(localStorage.getItem(TAB_STORE_KEY)||'null'); }catch(e){}
      if(prefs&&typeof prefs==='object'){
        if(prefs.treeOpen&&typeof prefs.treeOpen==='object') Object.assign(TREE_OPEN,prefs.treeOpen);
        if(typeof prefs.writeNoLeft==='boolean') writeNoLeft=prefs.writeNoLeft;
        if(typeof prefs.writeNoRight==='boolean') writeNoRight=prefs.writeNoRight;
        if(typeof prefs.studyNoLeft==='boolean') studyNoLeft=prefs.studyNoLeft;
        if(typeof prefs.studyNoRight==='boolean') studyNoRight=prefs.studyNoRight;
        if(typeof prefs.aiNoLeft==='boolean') aiNoLeft=prefs.aiNoLeft;
        restorePaneSizesFromSaved(prefs);
      }
      currentSpace='all';
      currentKasa='all';
      openTabs=['kasalar'];
      active='kasalar';
      tabGroups=[];
      tabGroupMap={};
      loadFreshTabGroupsFromStorage();
      layoutMode('kasalar');
      applyPaneWidths();
      syncPaneBtns();
      renderTabs();
      renderMain();
      syncPdfFocusMode();
      _restoringSession=false;
      saveSessionTabs(false);
      return true;
    }
    let saved=JSON.parse(winRaw);
    if(!saved||!Array.isArray(saved.openTabs)||!saved.openTabs.length) return false;
    _restoringSession=true;
    if(saved.treeOpen&&typeof saved.treeOpen==='object'){
      Object.assign(TREE_OPEN,saved.treeOpen);
    }
    if(typeof saved.currentSpace==='string'&&saved.currentSpace) currentSpace=saved.currentSpace;
    if(typeof saved.currentKasa==='string'&&saved.currentKasa) currentKasa=saved.currentKasa;
    const cleaned=[];
    saved.openTabs.forEach(t=>{
      if(typeof t!=='string'||!t) return;
      if(t.startsWith('note:')) t='note:'+normalizeVaultAssetRel(t.slice(5),'');
      if(cleaned.includes(t)) return;
      if(t.startsWith('blank:')){
        const num=parseInt(t.slice(6),10);
        if(Number.isFinite(num)&&num>blankN) blankN=num;
      }else if(t.startsWith('ai')&&t!=='side_ai'){
        const num=parseInt(t.slice(2),10);
        if(Number.isFinite(num)&&num>aiN) aiN=num;
        if(!ai[t]) ai[t]={title:'Yeni Sohbet',msgs:[],sources:[],running:false,unread:false,step:'',mode:'y',allow:{},checkpoints:0,timers:[],pending:null,attachments:[]};
      }
      cleaned.push(t);
    });
    if(!cleaned.length){ _restoringSession=false; return false; }
    if(typeof saved.theme==='string'&&saved.theme){ try{ sessionStorage.setItem('agydesk_win_theme',saved.theme); }catch(e){} applyTheme(saved.theme,false); }
    openTabs=cleaned;
    tabGroups=Array.isArray(saved.tabGroups)?saved.tabGroups.filter(g=>g&&typeof g.id==='string').map(g=>({
      id:g.id,
      title:String(g.title||''),
      color:TAB_GROUP_COLORS.some(c=>c.id===g.color)?g.color:'blue',
      collapsed:!!g.collapsed,
      autoSession:!!g.autoSession
    })):[];
    tabGroupMap={};
    if(saved.tabGroupMap&&typeof saved.tabGroupMap==='object'){
      Object.entries(saved.tabGroupMap).forEach(([k,gid])=>{
        const nk=normTabIdForGroup(k);
        if(nk&&nk!=='kasalar'&&openTabs.includes(nk)&&getTabGroup(gid)) tabGroupMap[nk]=gid;
      });
    }
    normalizeTabGroupsOrder();
    if(typeof saved.active==='string'&&saved.active.startsWith('note:')) saved.active='note:'+normalizeVaultAssetRel(saved.active.slice(5),'');
    active=(typeof saved.active==='string'&&openTabs.includes(saved.active))?saved.active:pickFallbackActiveTab(0);
    const actGrp=getGroupOfTab(active);
    if(actGrp&&actGrp.collapsed) actGrp.collapsed=false;
    const targetMode=saved.curMode||(active==='kasalar'?'kasalar':(isAI(active)?'ai':(active==='cal'?'plan':(active==='studychat'?'study':'write'))));
    writeNoLeft=typeof saved.writeNoLeft==='boolean'?saved.writeNoLeft:(targetMode==='write'&&typeof saved.noLeft==='boolean'?saved.noLeft:false);
    writeNoRight=typeof saved.writeNoRight==='boolean'?saved.writeNoRight:(targetMode==='write'&&typeof saved.noRight==='boolean'?saved.noRight:true);
    studyNoLeft=typeof saved.studyNoLeft==='boolean'?saved.studyNoLeft:(targetMode==='study'&&typeof saved.noLeft==='boolean'?saved.noLeft:false);
    studyNoRight=typeof saved.studyNoRight==='boolean'?saved.studyNoRight:(targetMode==='study'&&typeof saved.noRight==='boolean'?saved.noRight:false);
    aiNoLeft=typeof saved.aiNoLeft==='boolean'?saved.aiNoLeft:(targetMode==='ai'&&typeof saved.noLeft==='boolean'?saved.noLeft:aiNoLeft);
    aiNoRight=typeof saved.aiNoRight==='boolean'?saved.aiNoRight:(targetMode==='ai'&&typeof saved.noRight==='boolean'?saved.noRight:true);
    restorePaneSizesFromSaved(saved,targetMode);
    layoutMode(targetMode);
    if(typeof saved.noLeft==='boolean') app.classList.toggle('no-left',saved.noLeft);
    if(typeof saved.noRight==='boolean') app.classList.toggle('no-right',saved.noRight);
    syncPanePctsFromMode(targetMode);
    applyPaneWidths();
    if(typeof saved.rightTab==='string'&&saved.rightTab&&!viewerPrev){
      const rtKey=(targetMode==='ai'&&saved.rightTab==='ai')?'saved':((targetMode==='study'&&saved.rightTab==='ai')?'studio':saved.rightTab);
      const rtEl=document.querySelector(`.rt[data-rt="${rtKey}"]`);
      if(rtEl&&rtEl.style.display!=='none'){
        $$('.rt').forEach(x=>x.classList.toggle('on',x===rtEl));
        $$('.rbody').forEach(b=>b.classList.toggle('on',b.id==='rb-'+rtKey));
      }
    }
    syncPaneBtns();
    renderTabs();
    renderMain();
    syncPdfFocusMode();
    _restoringSession=false;
    // Ctrl+R öncesi beforeunload'un geçici Önceki Oturum katlamasını geri al
    try{
      const preRaw=sessionStorage.getItem('agy_pre_reload_groups');
      if(preRaw!==null){
        sessionStorage.removeItem('agy_pre_reload_groups');
        if(preRaw) writeSavedGroupsStore(JSON.parse(preRaw),true);
      }
    }catch(e){}
    return true;
  }catch(e){
    _restoringSession=false;
    return false;
  }
}

function scopedSources(){
  if(currentKasa!=='all') return allSources.filter(s=>s.kasa===currentKasa);
  if(currentSpace!=='all') return allSources.filter(s=>s.space===currentSpace);
  return allSources;
}
function getCheckedSources(){
  if(currentKasa!=='all'||currentSpace!=='all'){
    const allowed=new Set(scopedSources().map(s=>s.rel));
    return [...checkedSources].filter(r=>allowed.has(r));
  }
  return [...checkedSources];
}
function updateSideAiCtx(){
  const el=$('#sideAiCtx'); if(!el)return;
  const n=getCheckedSources().length;
  const hasNote=String(active).startsWith('note:');
  const spObj=getSpaceObj(currentSpace);
  const kObj=kasalarData.find(k=>k.key===currentKasa);
  const kName=kObj?kObj.title:(spObj?spObj.title:'Tüm Alanlar');
  el.textContent=`📚 ${kName} · ${n} kaynak${hasNote?' + aktif not':''}`;
  const s1=$('#scSrc'); if(s1) s1.textContent=`📚 ${kName}`;
  const scSel=$('#scSrcSel');
  if(scSel){
    const optHtml=renderKasaGroupOptions(currentKasa==='all'?'':currentKasa,`Tüm Kasalar (${kasalarData.length})`).replace('value=""','value="all"');
    if(scSel._lastOptHtml!==optHtml){ scSel._lastOptHtml=optHtml; scSel.innerHTML=optHtml; }
    scSel.value=(currentKasa!=='all'&&kasalarData.some(k=>k.key===currentKasa))?currentKasa:'all';
  }
  const s2=$('#scN'); if(s2) s2.textContent=n+' kaynak';
  const stK=$('#stKasa');
  if(stK){
    const visKasas=currentSpace==='all'?kasalarData:kasalarData.filter(k=>k.space===currentSpace);
    stK.textContent=`Alan: ${kName} (${visKasas.reduce((a,k)=>a+(k.counts?k.counts.total:0),0)} dosya)`;
  }
}
function renderSpaceSidebar(){
  const host=$('#spaceSwitchWrap');
  if(!host) return;
  const ic=$('#spaceDropIc'), lbl=$('#spaceDropLbl'), cnt=$('#spaceDropCnt');
  const sp=getSpaceObj(currentSpace);
  if(sp){
    host.style.setProperty('--sp-acc',sp.accent||'var(--cu)');
    if(ic){ ic.textContent=sp.icon||'🗂'; ic.style.color=''; }
    if(lbl) lbl.textContent=sp.title||'Çalışma Alanı';
    if(cnt) cnt.textContent=String(sp.count_kasas||0);
  }else{
    host.style.removeProperty('--sp-acc');
    if(ic){ ic.textContent='❖'; ic.style.color='var(--cu)'; }
    if(lbl) lbl.textContent='Tüm Alanlar';
    if(cnt) cnt.textContent=String(kasalarData.length);
  }
  if(_agyDropKind==='space') renderAgyDropMenu('space');
}
let _agyDropKind=null;
function closeAgyDrop(){
  const pop=$('#agyDropMenu');
  if(pop){ pop.classList.remove('show'); pop.innerHTML=''; }
  ['spaceSwitchWrap','kasaSwitchWrap'].forEach(id=>{ const el=document.getElementById(id); if(el) el.classList.remove('open'); });
  ['spaceDropBtn','kasaDropBtn'].forEach(id=>{ const el=document.getElementById(id); if(el) el.setAttribute('aria-expanded','false'); });
  _agyDropKind=null;
}
function renderAgyDropMenu(kind){
  const pop=$('#agyDropMenu');
  if(!pop) return;
  if(kind==='space'){
    const allOn=currentSpace==='all';
    const items=[
      `<div class="agydrop-hd">Çalışma Alanları</div>`,
      `<button type="button" class="agydrop-item ${allOn?'on':''}" onclick="closeAgyDrop();selectSpaceFilter('all')" ondragover="handleSpaceDragOver(event,this)" ondragleave="handleSpaceDragLeave(this)" ondrop="handleSpaceDrop(event,'all')">
        <span class="agydrop-item-ic" style="color:var(--cu)">❖</span>
        <span class="agydrop-item-nm">Tüm Alanlar</span>
        <span class="agydrop-item-cnt">${kasalarData.length}</span>
        ${allOn?'<span class="agydrop-chk">✓</span>':''}
      </button>`,
      ...spacesData.map(sp=>{
        const on=currentSpace===sp.id;
        return `<button type="button" class="agydrop-item ${on?'on':''}" style="--sp-acc:${escHtml(sp.accent||'var(--cu)')}" onclick="closeAgyDrop();selectSpaceFilter('${escHtml(sp.id)}')" ondragover="handleSpaceDragOver(event,this)" ondragleave="handleSpaceDragLeave(this)" ondrop="handleSpaceDrop(event,'${escHtml(sp.id)}')">
          <span class="agydrop-item-ic">${escHtml(sp.icon||'🗂')}</span>
          <span class="agydrop-item-nm">${escHtml(sp.title)}</span>
          <span class="agydrop-item-cnt">${sp.count_kasas||0}</span>
          ${on?'<span class="agydrop-chk">✓</span>':''}
        </button>`;
      }),
      `<div class="agydrop-sep"></div>`,
      `<button type="button" class="agydrop-act" onclick="closeAgyDrop();openSpaceModal()"><span>＋</span><span>Yeni Çalışma Alanı</span></button>`
    ];
    pop.innerHTML=items.join('');
    return;
  }
  const spObj=getSpaceObj(currentSpace);
  const visKasas=currentSpace==='all'?kasalarData:kasalarData.filter(k=>k.space===currentSpace);
  const allOn=currentKasa==='all';
  const allIcon=spObj?(spObj.icon||'🗂'):'❖';
  const allText=spObj?`${spObj.title} (Tümü)`:'Tüm Kasalar';
  const html=[
    `<div class="agydrop-hd">Kasalar</div>`,
    `<button type="button" class="agydrop-item ${allOn?'on':''}" onclick="closeAgyDrop();selectKasaFilter('all')">
      <span class="agydrop-item-ic" ${spObj?'':'style="color:var(--cu)"'}>${escHtml(allIcon)}</span>
      <span class="agydrop-item-nm">${escHtml(allText)}</span>
      <span class="agydrop-item-cnt">${visKasas.length}</span>
      ${allOn?'<span class="agydrop-chk">✓</span>':''}
    </button>`
  ];
  const renderKasaItem=(k,sub)=>{
    const on=currentKasa===k.key;
    const cnt=k.counts?k.counts.total:0;
    return `<button type="button" class="agydrop-item ${sub?'sub':''} ${on?'on':''}" onclick="closeAgyDrop();selectKasaFilter('${escHtml(k.key)}')">
      <span class="agydrop-item-ic">${escHtml(k.icon||'📁')}</span>
      <span class="agydrop-item-nm">${escHtml(k.title)}</span>
      <span class="agydrop-item-cnt">${cnt}</span>
      ${on?'<span class="agydrop-chk">✓</span>':''}
    </button>`;
  };
  if(currentSpace!=='all'){
    visKasas.forEach(k=>html.push(renderKasaItem(k,false)));
  }else{
    const visibleSpaces=(spacesData&&spacesData.length)?spacesData:[{id:'_all',icon:'❖',title:'Kasalar'}];
    visibleSpaces.forEach(sp=>{
      const items=kasalarData.filter(k=>sp.id==='_all'||k.space===sp.id);
      if(!items.length) return;
      if(sp.id!=='_all') html.push(`<div class="agydrop-grp"><span>${escHtml(sp.icon||'🗂')}</span><span>${escHtml(sp.title)}</span></div>`);
      items.forEach(k=>html.push(renderKasaItem(k,sp.id!=='_all')));
    });
    const orphan=kasalarData.filter(k=>!visibleSpaces.some(sp=>sp.id==='_all'||sp.id===k.space));
    if(orphan.length){
      html.push(`<div class="agydrop-grp"><span>📁</span><span>Diğer Kasalar</span></div>`);
      orphan.forEach(k=>html.push(renderKasaItem(k,true)));
    }
  }
  pop.innerHTML=html.join('');
}
function toggleAgyDrop(kind,ev){
  if(ev){ ev.stopPropagation(); ev.preventDefault(); }
  if(_agyDropKind===kind){ closeAgyDrop(); return; }
  closeAgyDrop();
  const pop=$('#agyDropMenu');
  const wrap=document.getElementById(kind==='space'?'spaceSwitchWrap':'kasaSwitchWrap');
  const btn=document.getElementById(kind==='space'?'spaceDropBtn':'kasaDropBtn');
  if(!pop||!wrap||!btn) return;
  _agyDropKind=kind;
  renderAgyDropMenu(kind);
  wrap.classList.add('open');
  btn.setAttribute('aria-expanded','true');
  const r=wrap.getBoundingClientRect();
  const w=Math.max(Math.round(r.width),232);
  pop.style.width=Math.min(w,292)+'px';
  pop.classList.add('show');
  const popW=pop.offsetWidth||w;
  const popH=pop.offsetHeight||240;
  let left=r.left;
  if(left+popW>window.innerWidth-10) left=Math.max(10,window.innerWidth-popW-10);
  let top=r.bottom+6;
  if(top+popH>window.innerHeight-10) top=Math.max(10,r.top-popH-6);
  pop.style.left=Math.round(left)+'px';
  pop.style.top=Math.round(top)+'px';
}
document.addEventListener('click',e=>{
  if(!_agyDropKind) return;
  if(e.target.closest('#agyDropMenu,#spaceSwitchWrap,#kasaSwitchWrap')) return;
  closeAgyDrop();
});
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&_agyDropKind) closeAgyDrop(); });
window.addEventListener('resize',()=>{ if(_agyDropKind) closeAgyDrop(); });
setTimeout(()=>{ const lb=$('#leftBody'); if(lb) lb.addEventListener('scroll',()=>{ if(_agyDropKind==='kasa') closeAgyDrop(); },{passive:true}); },0);
function rebuildTreeAndSources(){
  renderSpaceSidebar();
  const lt=$('#leftTitle');
  if(lt&&typeof curMode!=='undefined'&&curMode!=='ai'&&curMode!=='study'&&curMode!=='plan'){
    const sp=getSpaceObj(currentSpace);
    lt.textContent=sp?`${sp.icon} ${sp.title}`:'Alanlar & Kasalar';
  }
  let topGroups=[];
  if(currentKasa!=='all'){
    topGroups=vaultTree.filter(g=>g.kasa===currentKasa).map(g=>({...g,open:true}));
  }else if(currentSpace!=='all'){
    topGroups=vaultTree.filter(g=>g.space===currentSpace).map(g=>({...g}));
  }else if(spacesData.length){
    topGroups=spacesData.map(sp=>{
      const spKasas=vaultTree.filter(g=>g.space===sp.id);
      const spScopedRoots=rootDocsData.filter(d=>rootDocOnlyInSpace(d,sp.id));
      const spKids=[...spKasas];
      if(spScopedRoots.length){
        spKids.push({
          n:`Ortak Belgeler (${spScopedRoots.length})`,
          i:'📌',
          rel:`_root_docs:${sp.id}`,
          open:false,
          k:spScopedRoots.map(d=>({n:d.title,i:d.icon,id:d.id,rel:d.rel}))
        });
      }
      const sk='space:'+sp.id;
      const isOpen=(sk in TREE_OPEN)?TREE_OPEN[sk]:(sp.id==='donem_7'||(spKasas.length>0&&spKasas.length<=3));
      return {
        n:`${sp.title} (${spKasas.length})`,
        i:sp.icon||'🗂',
        spaceId:sp.id,
        accent:sp.accent||'#e0a458',
        open:isOpen,
        k:spKids
      };
    });
    const orphan=vaultTree.filter(g=>!spacesData.some(sp=>sp.id===g.space));
    if(orphan.length) topGroups.push(...orphan);
  }else{
    topGroups=vaultTree.map(g=>({...g}));
  }
  const visRoots=(currentKasa==='all')
    ?(currentSpace==='all'
        ?rootDocsData.filter(d=>isRootDocGlobal(d))
        :rootDocsData.filter(d=>rootDocMatchesSpace(d,currentSpace)))
    :[];
  if(visRoots.length){
    topGroups.push({
      n:`Ortak Belgeler (${visRoots.length})`,
      i:'📌',
      rel:'_root_docs',
      open:false,
      k:visRoots.map(d=>({n:d.title,i:d.icon,id:d.id,rel:d.rel}))
    });
  }
  tree=[
    ...topGroups,
    {n:'Mühendislik Araçları',i:'⚡',open:currentKasa==='all'&&currentSpace==='all',k:[
      {n:'Kasalar & Çalışma Alanları',id:'kasalar',i:'❖'},
      {n:'Trafo Lab Analizörü',id:'trafo',i:'⚡'},
      {n:'RC Filtre Bode Simülatörü',id:'sim',i:'∿'},
      {n:'AgyCal · Akıllı Takvim',id:'cal',i:'▦'}
    ]}
  ];
  const sh=$('#sources');
  if(sh){
    const prevScroll=sh.scrollTop;
    const srcs=scopedSources();
    const chkCount=srcs.filter(s=>checkedSources.has(s.rel)).length;
    const allChk=srcs.length>0&&chkCount===srcs.length;
    const someChk=chkCount>0&&chkCount<srcs.length;
    const MAX_SOURCES_RENDER=250;
    const capped=srcs.length>MAX_SOURCES_RENDER?srcs.slice(0,MAX_SOURCES_RENDER):srcs;
    sh.innerHTML=`<div class="ph"><span>Kasadan Kaynaklar</span><span>${chkCount}/${srcs.length} seçili</span></div>`+
      `<div class="src-bar"><button class="hb" style="border-color:color-mix(in srgb,var(--cu) 45%,transparent);color:var(--cu)" onclick="triggerAssetUpload()">📎 Dosya Ekle</button><button class="hb" onclick="openNewNoteModal()">＋ Yeni Not</button><label class="src-all${srcs.length?'':' disabled'}" title="Tüm kaynakları seç / seçimleri kaldır"><span>Tümü</span><input type="checkbox" id="srcAllChk"></label></div>`;
    const masterChk=sh.querySelector('#srcAllChk');
    if(masterChk){
      masterChk.checked=allChk;
      masterChk.indeterminate=someChk;
      masterChk.disabled=!srcs.length;
      masterChk.onchange=()=>toggleAllSources(masterChk.checked);
    }
    capped.forEach(s=>{
      const side=isSideDoc(s.rel||s.id);
      const isChk=checkedSources.has(s.rel);
      const lbl=currentKasa==='all'?s.title:(s.short_title||s.title);
      const row=document.createElement('div');
      row.className='src';
      if(s.rel) row.dataset.rel=s.rel;
      if(s.title) row.dataset.lbl=s.title;
      row.style.cssText='cursor:pointer;gap:6px';
      row.title=`${s.title}${side?' (Tıkla: Sağda önizle · Orta tuş veya ⤢: Sekmede aç)':' (Tıkla: Aç · Orta tuş: Yeni sekmede aç)'}`;
      const span=document.createElement('span');
      span.className='src-lbl';
      const sFt=fileTypeKey(s.rel||s.id);
      span.innerHTML=`${sFt?fileTypeSvg(sFt,true):`<span class="fic">${svgIcon(s.icon)}</span>`}<span class="src-nm">${escHtml(lbl)}</span>`;
      row.appendChild(span);
      if(side){
        const tb=document.createElement('button');
        tb.type='button';
        tb.className='ph-btn';
        tb.dataset.tabbtn='1';
        tb.style.cssText='width:18px;height:18px;font-size:10.5px;margin-left:auto;margin-right:4px';
        tb.title='AgyDesk içinde yeni sekmede tam ekran aç';
        tb.textContent='⤢';
        tb.onclick=e=>{
          e.preventDefault();
          e.stopPropagation();
          openPage(s.id,true,{newTab:true});
        };
        row.appendChild(tb);
      }
      const del=document.createElement('button');
      del.type='button';
      del.className='ph-btn ti-del';
      del.style.cssText=`width:18px;height:18px;font-size:11px;margin-right:4px${side?'':';margin-left:auto'}`;
      del.title='Kasadan sil';
      del.textContent='🗑';
      del.onclick=e=>{
        e.preventDefault();
        e.stopPropagation();
        deleteActiveNote(s.id);
      };
      row.appendChild(del);
      const chk=document.createElement('input');
      chk.type='checkbox';
      chk.dataset.src=s.rel;
      chk.checked=isChk;
      chk.onclick=e=>e.stopPropagation();
      chk.onchange=()=>onSourceCheck(s.rel,chk.checked);
      row.appendChild(chk);
      row.onclick=e=>{
        if(e.target.closest('input,button')) return;
        if(side){
          openRightViewer(s.rel,s.title);
        }else{
          e.preventDefault();
          openPage(s.id);
        }
      };
      row.onmousedown=e=>{ if(e.button===1) e.preventDefault(); };
      row.onauxclick=e=>{
        if(e.button===1&&!e.target.closest('.ti-del,input')){
          e.preventDefault();
          e.stopPropagation();
          openPage(s.id,true,{newTab:true});
        }
      };
      sh.appendChild(row);
    });
    if(srcs.length>MAX_SOURCES_RENDER){
      const more=document.createElement('div');
      more.style.cssText='padding:6px 10px;font-size:11.5px;color:var(--mut);text-align:center';
      more.textContent=`+${srcs.length-MAX_SOURCES_RENDER} kaynak daha (daraltmak için kasa seçin)`;
      sh.appendChild(more);
    }
    sh.scrollTop=prevScroll;
  }
  updateSideAiCtx();
}
function syncSourcesSelectionHeader(){
  const sh=$('#sources');
  if(!sh) return;
  const srcs=scopedSources();
  const chkCount=srcs.filter(s=>checkedSources.has(s.rel)).length;
  const allChk=srcs.length>0&&chkCount===srcs.length;
  const someChk=chkCount>0&&chkCount<srcs.length;
  const phSpans=sh.querySelectorAll('.ph span');
  if(phSpans&&phSpans[1]) phSpans[1].textContent=`${chkCount}/${srcs.length} seçili`;
  const masterChk=sh.querySelector('#srcAllChk');
  if(masterChk){
    masterChk.checked=allChk;
    masterChk.indeterminate=someChk;
  }
}
function onSourceCheck(rel,chk){
  if(chk) checkedSources.add(rel); else checkedSources.delete(rel);
  syncSourcesSelectionHeader();
  updateSideAiCtx();
}
function toggleAllSources(chk){
  const srcs=scopedSources();
  srcs.forEach(s=>{ if(chk) checkedSources.add(s.rel); else checkedSources.delete(s.rel); });
  const sh=$('#sources');
  if(sh) sh.querySelectorAll('input[type="checkbox"][data-src]').forEach(el=>{ el.checked=!!chk; });
  syncSourcesSelectionHeader();
  updateSideAiCtx();
}
function renderKasaFilterSelect(){
  const sel=$('#kasaSelect');
  const spObj=getSpaceObj(currentSpace);
  const visKasas=currentSpace==='all'?kasalarData:kasalarData.filter(k=>k.space===currentSpace);
  const allLabel=spObj?`${spObj.icon} ${spObj.title} (${visKasas.length})`:`Tüm Kasalar (${kasalarData.length})`;
  const validVal=(currentKasa!=='all'&&visKasas.some(k=>k.key===currentKasa))?currentKasa:'all';
  if(sel){
    if(currentSpace!=='all'){
      sel.innerHTML=`<option value="all">${escHtml(allLabel)}</option>`+
        visKasas.map(k=>`<option value="${escHtml(k.key)}" ${validVal===k.key?'selected':''}>${escHtml(k.icon+' '+k.title)} (${k.counts?k.counts.total:0})</option>`).join('');
    }else{
      sel.innerHTML=renderKasaGroupOptions(validVal==='all'?'':validVal, allLabel).replace('value=""','value="all"');
    }
    sel.value=validVal;
  }
  const ic=$('#kasaDropIc'), lbl=$('#kasaDropLbl'), cnt=$('#kasaDropCnt');
  if(validVal!=='all'){
    const kObj=visKasas.find(k=>k.key===validVal);
    if(kObj){
      if(ic){ ic.textContent=kObj.icon||'📁'; ic.style.color=''; }
      if(lbl) lbl.textContent=kObj.title;
      if(cnt) cnt.textContent=String(kObj.counts?kObj.counts.total:0);
    }
  }else if(spObj){
    if(ic){ ic.textContent=spObj.icon||'🗂'; ic.style.color=''; }
    if(lbl) lbl.textContent=`${spObj.title} (Tümü)`;
    if(cnt) cnt.textContent=String(visKasas.length);
  }else{
    if(ic){ ic.textContent='❖'; ic.style.color='var(--cu)'; }
    if(lbl) lbl.textContent='Tüm Kasalar';
    if(cnt) cnt.textContent=String(kasalarData.length);
  }
  if(_agyDropKind==='kasa') renderAgyDropMenu('kasa');
}
function selectSpaceFilter(spaceId,openHome=false){
  currentSpace=spaceId||'all';
  if(currentSpace!=='all'&&!getSpaceObj(currentSpace)) currentSpace='all';
  if(currentKasa!=='all'){
    const kObj=kasalarData.find(k=>k.key===currentKasa);
    if(!kObj||(currentSpace!=='all'&&kObj.space!==currentSpace)) currentKasa='all';
  }
  renderKasaFilterSelect();
  rebuildTreeAndSources();
  renderTree();
  updateRightProps();
  updateSideAiCtx();
  renderStudio();
  if(active==='studychat'&&$('#main')) renderStudyChat($('#main'));
  saveSessionTabs();
  if(openHome){
    layoutMode('kasalar');
    openPage('kasalar');
  }else if(active==='kasalar'){
    renderMain();
  }
  scheduleRecordNavState();
}
function enterSpace(spaceId){
  kasaSearchQ='';
  currentKasa='all';
  selectSpaceFilter(spaceId,true);
}
function setKasaViewMode(mode){
  kasaViewMode=mode==='list'?'list':'grid';
  persistUiState({agydesk_kview:kasaViewMode});
  if(active==='kasalar') renderMain();
}
function selectKasaFilter(val){
  currentKasa=val||'all';
  if(currentKasa!=='all'){
    const kObj=kasalarData.find(k=>k.key===currentKasa);
    if(kObj&&kObj.space&&currentSpace!=='all'&&kObj.space!==currentSpace) currentSpace=kObj.space;
  }
  renderKasaFilterSelect();
  rebuildTreeAndSources();
  renderTree();
  updateRightProps();
  updateSideAiCtx();
  renderStudio();
  if(active==='studychat'&&$('#main')) renderStudyChat($('#main'));
  saveSessionTabs();
  scheduleRecordNavState();
}
function openKasalarHome(resetSpace=true){
  if(resetSpace){
    currentSpace='all';
    currentKasa='all';
    kasaSearchQ='';
    renderKasaFilterSelect();
    rebuildTreeAndSources();
    renderTree();
  }
  layoutMode('kasalar');
  openPage('kasalar');
  if(active==='kasalar') renderMain();
  saveSessionTabs();
}
function enterKasa(kasaKey,targetMode='write'){
  currentKasa=kasaKey;
  const kObj=kasalarData.find(x=>x.key===kasaKey);
  if(kObj&&kObj.space) currentSpace=kObj.space;
  renderKasaFilterSelect();
  allSources.forEach(s=>{
    if(s.kasa===kasaKey && (s.rel.includes('00_')||s.rel.includes('TEK_PARCA')||s.ext==='.md')) checkedSources.add(s.rel);
  });
  rebuildTreeAndSources();
  layoutMode(targetMode);
  if(kObj&&kObj.index_id){
    openPage(kObj.index_id);
  }else{
    renderTree(); renderTabs(); renderMain(); saveSessionTabs();
  }
}
function handleSpaceDragStart(ev,kasaKey){
  draggedKasaKey=kasaKey;
  if(ev.dataTransfer){ ev.dataTransfer.effectAllowed='move'; ev.dataTransfer.setData('text/plain',kasaKey); }
  const card=ev.currentTarget;
  if(card&&card.classList) setTimeout(()=>card.classList.add('dragging'),0);
}
function handleSpaceDragEnd(ev){
  draggedKasaKey=null;
  if(ev.currentTarget&&ev.currentTarget.classList) ev.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.drag-over').forEach(x=>x.classList.remove('drag-over'));
}
function handleSpaceDragOver(ev,el){
  if(!draggedKasaKey&&!(ev.dataTransfer&&ev.dataTransfer.types&&[...ev.dataTransfer.types].includes('text/plain'))) return;
  ev.preventDefault();
  if(ev.dataTransfer) ev.dataTransfer.dropEffect='move';
  if(el&&el.classList) el.classList.add('drag-over');
}
function handleSpaceDragLeave(el){
  if(el&&el.classList) el.classList.remove('drag-over');
}
async function handleSpaceDrop(ev,targetSpaceId){
  ev.preventDefault();
  document.querySelectorAll('.drag-over').forEach(x=>x.classList.remove('drag-over'));
  const kasaKey=draggedKasaKey||(ev.dataTransfer?ev.dataTransfer.getData('text/plain'):'');
  draggedKasaKey=null;
  if(!kasaKey||!targetSpaceId||targetSpaceId==='all') return;
  await moveKasaToSpace(kasaKey,targetSpaceId);
}
async function moveKasaToSpace(kasaKey,targetSpaceId){
  const kObj=kasalarData.find(k=>k.key===kasaKey);
  const spObj=getSpaceObj(targetSpaceId);
  if(!kObj||!spObj) return;
  const prevSpace=kObj.space;
  if(prevSpace===targetSpaceId){ toast(`"${kObj.title}" zaten "${spObj.title}" alanında`); return; }
  try{
    await api('/api/kasa/update',{key:kasaKey,space:targetSpaceId});
    await loadVault();
    pushAppUndo({
      label:`"${kObj.title}" → ${spObj.title} taşıma`,
      undo:async()=>{ await api('/api/kasa/update',{key:kasaKey,space:prevSpace}); await loadVault(); },
      redo:async()=>{ await api('/api/kasa/update',{key:kasaKey,space:targetSpaceId}); await loadVault(); }
    });
    toast(`📦 "${kObj.title}" → ${spObj.icon} ${spObj.title} alanına taşındı (Ctrl+Z: Geri al)`);
  }catch(e){ alert('Kasa taşınamadı: '+e.message); }
}

async function loadVaultSummary(){
  try{
    const v=await api('/api/vault/summary');
    if(_vaultFullLoaded||!v) return;
    const prevKasaByKey=new Map((kasalarData||[]).map(k=>[k.key,k]));
    const prevSpaceById=new Map((spacesData||[]).map(s=>[s.id,s]));
    const nextKasas=(v.kasalar||[]).map(k=>{
      const prev=prevKasaByKey.get(k.key);
      if(prev&&prev.counts&&prev.counts.total>0&&(!k.counts||!k.counts.total)){
        return {...k,counts:prev.counts,previews:prev.previews||k.previews,index_id:prev.index_id||k.index_id,mtime:prev.mtime||k.mtime};
      }
      return k;
    });
    const nextSpaces=(v.spaces||[]).map(s=>{
      const prev=prevSpaceById.get(s.id);
      if(prev&&prev.counts&&prev.counts.total>0&&(!s.counts||!s.counts.total)){
        return {...s,counts:prev.counts,mtime:prev.mtime||s.mtime};
      }
      return s;
    });
    kasalarData=nextKasas;
    spacesData=nextSpaces;
    window.kasalarData=kasalarData;
    window.spacesData=spacesData;
    _vaultSummaryLoaded=true;
    if(currentSpace!=='all'&&!spacesData.some(s=>s.id===currentSpace)) currentSpace='all';
    if(currentKasa!=='all'&&!kasalarData.some(k=>k.key===currentKasa)) currentKasa='all';
    renderKasaFilterSelect();
    renderTabs();
    if(active==='kasalar') renderMain();
  }catch(e){ console.error('loadVaultSummary error:',e); }
}

async function loadVault(){
  try{
    const v=await api('/api/vault');
    if(v&&v.pages){
      Object.keys(pages).forEach(k=>{ if(k.startsWith('note:')&&!(pages[k]&&pages[k].isLocalAbs&&openTabs.includes(k))) delete pages[k]; });
      Object.assign(pages,v.pages);
      Object.keys(pages).forEach(k=>{ if(k.startsWith('note:')&&VIDEO_EXT_RE.test((pages[k]&&pages[k].ext)||k)) pages[k].i='🎬'; });
      const valid=openTabs.filter(t=>!String(t).startsWith('note:')||Boolean(pages[t]));
      if(valid.length!==openTabs.length){
        openTabs=valid.length?valid:['kasalar'];
        normalizeTabGroupsOrder();
        if(!openTabs.includes(active)||isTabCollapsed(active)) active=pickFallbackActiveTab(0);
        syncPdfSlotsWithTabs();
      }
    }
    Object.assign(WIKI_MAP,v.wikimap||{});
    vaultTree=v.tree||[];
    kasalarData=v.kasalar||[];
    spacesData=v.spaces||[];
    rootDocsData=v.root_docs||[];
    window.kasalarData=kasalarData;
    window.spacesData=spacesData;
    _vaultSummaryLoaded=true;
    _vaultFullLoaded=true;
    saveVaultSummaryCache(spacesData,kasalarData,rootDocsData);
    if(currentSpace!=='all'&&!spacesData.some(s=>s.id===currentSpace)) currentSpace='all';
    if(currentKasa!=='all'&&!kasalarData.some(k=>k.key===currentKasa)) currentKasa='all';
    if(currentSpace!=='all'&&currentKasa!=='all'){
      const ko=kasalarData.find(k=>k.key===currentKasa);
      if(!ko||ko.space!==currentSpace) currentKasa='all';
    }
    allSources=v.sources||[];
    backlinksMap=v.backlinks||{};
    if(!checkedSources.size){
      allSources.forEach(s=>{ if(s.checked) checkedSources.add(s.rel); });
    }
    renderKasaFilterSelect();
    rebuildTreeAndSources();
    const sameNoteMounted=String(active).startsWith('note:')&&Boolean($('#doc'))&&notionState.noteId===active;
    const sameStudyMounted=active==='studychat'&&Boolean($('#scChat'));
    const sameAiMounted=isAI(active)&&Boolean($('#aichat'));
    renderTree(); renderTabs();
    if(!sameNoteMounted&&!sameStudyMounted&&!sameAiMounted) renderMain();
    else if(sameStudyMounted) renderStudyChatBody();
    updateRightProps(); updateSideAiCtx(); saveSessionTabs();
  }catch(e){ console.error('loadVault error:',e); }
}

let lastHealthData={agy:true,ollama:false,git_checkpoints:false,auth_needed:false,auth_running:false};
function renderHealthBar(h){
  const el=$('#stHealth');
  if(!el||!h) return;
  const parts=[];
  if(h.auth_running){
    parts.push('<span style="color:var(--cu);font-weight:600">🔑 Chrome girişi bekleniyor…</span>');
  }else if(h.auth_needed){
    parts.push('<a href="#" onclick="event.preventDefault();triggerAgyLogin()" style="color:var(--cu);font-weight:600;text-decoration:underline">🔑 agy oturumu kapalı (Giriş Yap)</a>');
  }else if(h.agy){
    parts.push('agy CLI: aktif');
  }
  if(h.ollama) parts.push('Ollama: aktif');
  if(h.git_checkpoints) parts.push('Git Checkpoint: açık');
  el.innerHTML=parts.length?parts.join(' · '):'Sağlayıcı hazır';
}
async function loadHealth(){
  try{
    const h=await api('/api/health');
    lastHealthData=h;
    renderHealthBar(h);
    if(h.running){
      Object.entries(h.running).forEach(([sid,st])=>{
        if(ai[sid]){ ai[sid].running=true; ai[sid].step=st; aiRefresh(sid); }
      });
    }
  }catch(e){}
}

/* ---------- İkonlar & Ağaç ---------- */
const CHEV_SVG='<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4l4 4-4 4"/></svg>';
function fileTypeKey(pathOrId){
  const raw=String(pathOrId||'').replace(/^note:/i,'').split(/[?#]/)[0].trim().toLowerCase();
  const dot=raw.lastIndexOf('.');
  if(dot===-1) return '';
  const ext=raw.slice(dot);
  if(/^\.(pptx?|ppsx)$/.test(ext)) return 'ppt';
  if(/^\.(docx?|rtf)$/.test(ext)) return 'doc';
  if(/^\.(xlsx?|xlsm|csv)$/.test(ext)) return 'xls';
  if(ext==='.pdf') return 'pdf';
  if(/^\.(png|jpe?g|gif|webp|bmp|svg|avif|jfif)$/.test(ext)) return 'img';
  if(VIDEO_EXT_RE.test(ext)) return 'vid';
  if(/^\.(html?|xhtml)$/.test(ext)) return 'html';
  if(ext==='.txt') return 'txt';
  if(ext==='.md') return 'md';
  return '';
}
function fileTypeSvg(kind,colored=false){
  const k=kind||'md';
  let svg='';
  if(k==='ppt'){
    svg='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect class="fic-bg" x="1.8" y="2.4" width="12.4" height="8.2" rx="1.4"/><path d="M1.2 2.4h13.6M8 10.6v2.8M5.4 13.4h5.2"/><circle cx="5.8" cy="6.5" r="1.7"/><path d="M5.8 4.8v1.7h1.7M9.3 5.4h2.7M9.3 7.6h2.1"/></svg>';
  }else if(k==='doc'){
    svg='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path class="fic-bg" d="M3.2 1.8h6.2L12.8 5.2v8.8a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1Z"/><path d="M9.2 1.8v3.5h3.5"/><path d="M4.5 7.6l1.1 4.1 1.2-2.9 1.2 2.9 1.1-4.1" stroke-width="1.45"/></svg>';
  }else if(k==='xls'){
    svg='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect class="fic-bg" x="2" y="2.2" width="12" height="11.6" rx="1.5"/><path class="fic-hdr" d="M2 5.6h12"/><path d="M2 9.4h12M6.1 5.6v8.2M10.1 5.6v8.2"/></svg>';
  }else if(k==='pdf'){
    svg='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path class="fic-bg" d="M3.6 1.8h5.8L12.6 5v9a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1Z"/><path d="M9.2 1.8V5h3.3"/><rect class="fic-tag" x="1.6" y="7.3" width="12.8" height="4.9" rx="1.2" fill="currentColor" stroke="none"/><text x="8" y="11.1" text-anchor="middle" class="fic-tag-txt" font-size="4.4" font-weight="800" font-family="var(--mono)" stroke="none">PDF</text></svg>';
  }else if(k==='img'){
    svg='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect class="fic-bg" x="2.2" y="2.6" width="11.6" height="10.8" rx="1.6"/><circle cx="5.7" cy="6" r="1.1"/><path d="m3.4 11.8 3.2-3.2 2.2 2.1 1.6-1.5 2.4 2.6"/></svg>';
  }else if(k==='vid'){
    svg='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect class="fic-bg" x="2" y="2.8" width="12" height="10.4" rx="1.6"/><path d="M2 6h12M5.2 2.8 3.8 6M9.2 2.8 7.8 6M13 2.8 11.6 6"/><path d="M6.8 7.8 10.2 9.6 6.8 11.4Z" fill="currentColor" stroke="none"/></svg>';
  }else if(k==='html'){
    svg='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5.4 4.5 2 8l3.4 3.5M10.6 4.5 14 8l-3.4 3.5M9.1 3.6 6.9 12.4"/></svg>';
  }else if(k==='txt'){
    svg='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect class="fic-bg" x="2.6" y="2" width="10.8" height="12" rx="1.4"/><path d="M5 5.4h6M5 8h6M5 10.6h4"/></svg>';
  }else{
    svg='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path class="fic-bg" d="M3.8 2.1h5.6L12.6 5v8.9a1 1 0 0 1-1 1H3.8a1 1 0 0 1-1-1V3.1a1 1 0 0 1 1-1Z"/><path d="M9.2 2.1v3h3.3M5.4 8h5.2M5.4 10.6h3.6"/></svg>';
  }
  return `<span class="fic fic-${k}${colored?' colored':''}">${svg}</span>`;
}
function svgIcon(raw){
  if(raw==='❖') return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>';
  if(raw==='📁') return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h2.9l1.4 1.6h5.3A1.2 1.2 0 0 1 14 5.8v6A1.2 1.2 0 0 1 12.8 13H3.2A1.2 1.2 0 0 1 2 11.8Z"/></svg>';
  if(raw==='📘') return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.8A1.3 1.3 0 0 1 4.3 1.5h8.2v11.3H4.3A1.3 1.3 0 0 0 3 14.1V2.8Z"/><path d="M4.3 12.8h8.2v1.7H4.3a1.3 1.3 0 0 1-1.3-1.3"/><path d="M6 4.8h4.5"/></svg>';
  if(raw==='🖼') return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1.6"/><circle cx="5.7" cy="6" r="1.1"/><path d="m3.4 11.8 3.2-3.2 2.2 2.1 1.6-1.5 2.4 2.6"/></svg>';
  if(raw==='🎬') return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.8" width="12" height="10.4" rx="1.6"/><path d="M2 6h12M5.2 2.8 3.8 6M9.2 2.8 7.8 6M13 2.8 11.6 6"/><path d="M6.8 7.8 10.2 9.6 6.8 11.4Z" fill="currentColor" stroke="none"/></svg>';
  if(raw==='⚡'||raw==='🌩') return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8.8 2 3.5 9h4.1l-.4 5 5.3-7H8.4Z"/></svg>';
  if(raw==='🌐'||raw==='🛰') return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.8"/><path d="M2.4 8h11.2M8 2.2c1.6 1.6 2.4 3.6 2.4 5.8S9.6 12.2 8 13.8c-1.6-1.6-2.4-3.6-2.4-5.8S6.4 3.8 8 2.2Z"/></svg>';
  if(raw==='∿') return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M1.8 8c1.5-4.5 3.1-4.5 4.6 0s3.1 4.5 4.6 0 2.2-2.2 3.2 0"/></svg>';
  if(raw==='▦') return `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.8" width="12" height="11.4" rx="2"/><path d="M2 5.8h12M5.2 1.6v2.2M10.8 1.6v2.2"/><text x="8" y="12.1" text-anchor="middle" fill="currentColor" stroke="none" font-size="6.2" font-weight="800" font-family="var(--mono)">${new Date().getDate()}</text></svg>`;
  if(raw==='◆') return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M8 2.2 13.8 8 8 13.8 2.2 8Z"/></svg>';
  if(raw&&raw!=='📝'&&raw!=='📄'&&raw!=='🗒') return `<span style="font-size:13px;line-height:1">${escHtml(raw)}</span>`;
  return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.2h5.5L12.5 5v8.8a1 1 0 0 1-1 1h-7.5a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z"/><path d="M9.2 2.2V5.2h3.2M5.5 8h5M5.5 10.6h3.5"/></svg>';
}
function firstVaultTab(){
  const walk=arr=>{
    for(const item of (arr||[])){
      if(item.id) return item.id;
      if(item.k){ const sub=walk(item.k); if(sub) return sub; }
    }
    return null;
  };
  return walk(tree)||'kasalar';
}
const TREE_OPEN={};
let activeNotionMenuBtn=null;
function closeNotionTreeMenu(){
  const menu=$('#notionTreeMenu');
  if(menu){ menu.classList.remove('show'); menu.innerHTML=''; }
  if(activeNotionMenuBtn){ activeNotionMenuBtn.classList.remove('open'); activeNotionMenuBtn=null; }
}
document.addEventListener('click',e=>{
  const menu=$('#notionTreeMenu');
  if(menu&&menu.classList.contains('show')&&!menu.contains(e.target)&&!e.target.closest('.ti-more,.kcard-more,.scard-act-btn')) closeNotionTreeMenu();
});
function flattenFolderTargets(nodes=vaultTree,depth=0,out=[]){
  (nodes||[]).forEach(n=>{
    if(!n||!n.k) return;
    const rel=n.rel||n.kasa||'';
    const base=rel.split('/').pop()||'';
    if(rel&&base!=='_gorseller'){
      const cleanName=String(n.n||'').replace(/^📎\s*|^🖼\s*|^📁\s*/,'').replace(/\s*\(\d+\)$/,'');
      out.push({rel,label:cleanName||rel,depth,isKasa:!rel.includes('/'),kasa:n.kasa||rel.split('/')[0]});
    }
    if(n.k&&n.k.length) flattenFolderTargets(n.k,depth+1,out);
  });
  return out;
}
function showTreeMenuItems(ev,label,items){
  ev.stopPropagation();
  const menu=$('#notionTreeMenu');
  if(!menu) return;
  const trigger=ev.currentTarget;
  if(menu.classList.contains('show')&&activeNotionMenuBtn===trigger){ closeNotionTreeMenu(); return; }
  closeNotionTreeMenu();
  activeNotionMenuBtn=trigger;
  if(trigger&&trigger.classList) trigger.classList.add('open');

  menu.innerHTML=`<div class="notion-tmenu-hdr"></div>`;
  menu.firstChild.textContent=label;
  menu.firstChild.title=label;
  items.forEach(it=>{
    if(it.sep){ const sep=document.createElement('div'); sep.className='notion-tmenu-sep'; menu.appendChild(sep); return; }
    const b=document.createElement('button');
    b.type='button';
    b.className='notion-tmenu-item';
    if(it.danger) b.style.color='var(--err,#f85149)';
    b.innerHTML=`<span class="mi">${it.icon}</span><span>${escHtml(it.text)}</span>`;
    b.onclick=e=>{ e.stopPropagation(); it.fn(); };
    menu.appendChild(b);
  });

  menu.classList.add('show');
  const rect=trigger&&trigger.getBoundingClientRect?trigger.getBoundingClientRect():{left:ev.clientX,right:ev.clientX,top:ev.clientY,bottom:ev.clientY};
  const mw=menu.offsetWidth||240, mh=menu.offsetHeight||230;
  let left=Math.min(window.innerWidth-mw-10,Math.max(8,rect.right+6));
  if(rect.right+6+mw>window.innerWidth-8) left=Math.max(8,rect.left-mw-4);
  let top=Math.min(window.innerHeight-mh-10,Math.max(8,rect.top));
  menu.style.left=left+'px';
  menu.style.top=top+'px';
}
function openNotionTreeMenu(ev,target={}){
  const resolvedRel=(target.rel||(target.kasa&&target.kasa!=='all'?target.kasa:'')||(kasalarData[0]?kasalarData[0].key:''));
  const resolvedKasa=target.kasa&&target.kasa!=='all'?target.kasa:(resolvedRel?resolvedRel.split('/')[0]:(kasalarData[0]?kasalarData[0].key:''));
  const kObj=kasalarData.find(k=>k.key===resolvedKasa);
  const label=target.label||(kObj?kObj.title:'Çalışma Alanı');
  const items=[];
  if(resolvedRel){
    items.push({icon:'📝',text:'Yeni Sayfa / Not Oluştur',fn:()=>{ closeNotionTreeMenu(); openNewNoteModal(resolvedRel); }});
    items.push({icon:'📁',text:'Yeni Alt Klasör Oluştur',fn:()=>{ closeNotionTreeMenu(); openNewFolderModal(resolvedRel,label); }});
    items.push({icon:'📎',text:'Belge / Fotoğraf Yükle',fn:()=>{ closeNotionTreeMenu(); triggerAssetUpload(resolvedRel); }});
    if(target.isKasa&&resolvedKasa){
      items.push({icon:'📖',text:'Kasa Ana İndeksini Aç',fn:()=>{ closeNotionTreeMenu(); enterKasa(resolvedKasa,'write'); }});
      items.push({icon:'✎',text:'Kasa Ayarları / Alan Değiştir',fn:()=>{ closeNotionTreeMenu(); openEditKasaModal(resolvedKasa); }});
    }
    items.push({sep:true});
  }
  items.push({icon:'❖',text:'Yeni Çalışma Kasası Oluştur',fn:()=>{ closeNotionTreeMenu(); openNewKasaModal(); }});
  items.push({icon:'🗂',text:'Yeni Çalışma Alanı Oluştur',fn:()=>{ closeNotionTreeMenu(); openSpaceModal(); }});
  showTreeMenuItems(ev,label,items);
}
function openSpaceCardMenu(ev,spaceId){
  const sp=getSpaceObj(spaceId);
  if(!sp) return;
  const items=[
    {icon:'📂',text:'Bu Alanı Aç',fn:()=>{ closeNotionTreeMenu(); enterSpace(spaceId); }},
    {icon:'❖',text:'Bu Alana Yeni Kasa Ekle',fn:()=>{ closeNotionTreeMenu(); openNewKasaModal(spaceId); }},
    {icon:'✎',text:'Alanı Düzenle (Ad / İkon / Renk)',fn:()=>{ closeNotionTreeMenu(); openSpaceModal(spaceId); }},
    {sep:true}
  ];
  if(spacesData.length>1){
    items.push({icon:'🗑',text:'Alanı Sil (Kasalar Korunur)',danger:true,fn:()=>{ closeNotionTreeMenu(); deleteSpaceConfirm(spaceId); }});
  }
  showTreeMenuItems(ev,`${sp.icon} ${sp.title}`,items);
}
function openKasaCardMenu(ev,kasaKey){
  const kObj=kasalarData.find(k=>k.key===kasaKey);
  if(!kObj) return;
  const items=[
    {icon:'📖',text:'Kasayı Aç (Yaz & Düzenle)',fn:()=>{ closeNotionTreeMenu(); enterKasa(kasaKey,'write'); }},
    {icon:'◈',text:'NotebookLM Çalışma Modu',fn:()=>{ closeNotionTreeMenu(); enterKasa(kasaKey,'study'); }},
    {icon:'✎',text:'Kasayı Düzenle (Ad / İkon / Renk)',fn:()=>{ closeNotionTreeMenu(); openEditKasaModal(kasaKey); }},
    {sep:true}
  ];
  spacesData.filter(sp=>sp.id!==kObj.space).forEach(sp=>{
    items.push({icon:sp.icon||'🗂',text:`Taşı → ${sp.title}`,fn:()=>{ closeNotionTreeMenu(); moveKasaToSpace(kasaKey,sp.id); }});
  });
  if(spacesData.length>1) items.push({sep:true});
  items.push({icon:'📎',text:'Bu Kasaya Dosya / Fotoğraf Yükle',fn:()=>{ closeNotionTreeMenu(); triggerAssetUpload(kasaKey); }});
  items.push({icon:'📝',text:'Bu Kasaya Yeni Not Ekle',fn:()=>{ closeNotionTreeMenu(); openNewNoteModal(kasaKey); }});
  showTreeMenuItems(ev,`${kObj.icon} ${kObj.title}`,items);
}
let draggedTreeItem=null;
let isTreeDragging=false;
let _treeExpandTimer=null;
let _treeExpandKey='';
function clearTreeDragVisuals(keepTimer=false){
  document.querySelectorAll('#tree .ti.drag-over-into,#tree .ti.drag-over-top,#tree .ti.drag-over-bot,#tree .ti.drag-over').forEach(el=>{
    el.classList.remove('drag-over-into','drag-over-top','drag-over-bot','drag-over');
  });
  const root=$('#tree');
  if(root) root.classList.remove('drag-over-root');
  if(!keepTimer){
    if(_treeExpandTimer){ clearTimeout(_treeExpandTimer); _treeExpandTimer=null; }
    _treeExpandKey='';
  }
}
function scheduleTreeAutoExpand(el,node,tk){
  if(!node||!node.k||!el||el.classList.contains('open')){
    if(_treeExpandTimer){ clearTimeout(_treeExpandTimer); _treeExpandTimer=null; _treeExpandKey=''; }
    return;
  }
  if(_treeExpandKey===tk) return;
  if(_treeExpandTimer){ clearTimeout(_treeExpandTimer); _treeExpandTimer=null; }
  _treeExpandKey=tk;
  _treeExpandTimer=setTimeout(()=>{
    _treeExpandTimer=null;
    _treeExpandKey='';
    if(!el.isConnected||el.classList.contains('open')) return;
    el.classList.add('open');
    const kidsEl=el.nextElementSibling;
    if(kidsEl&&kidsEl.classList.contains('kids')){
      if(typeof kidsEl._ensureBuilt==='function') kidsEl._ensureBuilt();
      kidsEl.classList.add('show');
    }
    node.open=true;
    TREE_OPEN[tk]=true;
    saveSessionTabs();
  },550);
}
function remapRelValue(rel,oldRel,newRel){
  if(!rel) return rel;
  if(rel===oldRel) return newRel;
  if(rel.startsWith(oldRel+'/')) return newRel+rel.slice(oldRel.length);
  return rel;
}
function remapMovedState(oldRel,newRel){
  const remapId=id=>{
    const s=String(id||'');
    return s.startsWith('note:')?('note:'+remapRelValue(s.slice(5),oldRel,newRel)):id;
  };
  openTabs=openTabs.map(remapId);
  active=remapId(active);
  const nextGrpMap={};
  Object.entries(tabGroupMap).forEach(([k,v])=>{ nextGrpMap[remapId(k)]=v; });
  tabGroupMap=nextGrpMap;
  Object.keys(noteCache).forEach(k=>{
    const nk=remapId(k);
    if(nk!==k){
      noteCache[nk]={...noteCache[k],rel:nk.slice(5)};
      delete noteCache[k];
    }
  });
  const nextUnlocked=new Set();
  unlockedNotes.forEach(id=>nextUnlocked.add(remapId(id)));
  unlockedNotes.clear();
  nextUnlocked.forEach(id=>unlockedNotes.add(id));
  if(typeof notionState!=='undefined'&&notionState&&notionState.noteId){
    notionState.noteId=remapId(notionState.noteId);
  }
  const nextChecked=new Set();
  checkedSources.forEach(r=>nextChecked.add(remapRelValue(r,oldRel,newRel)));
  checkedSources.clear();
  nextChecked.forEach(r=>checkedSources.add(r));
  Object.keys(TREE_OPEN).forEach(k=>{
    const nk=remapRelValue(k,oldRel,newRel);
    if(nk!==k){
      TREE_OPEN[nk]=TREE_OPEN[k];
      delete TREE_OPEN[k];
    }
  });
  const parts=newRel.split('/');
  for(let i=1;i<parts.length;i++){
    TREE_OPEN[parts.slice(0,i).join('/')]=true;
  }
  if(typeof rvCurrentRel==='string'&&rvCurrentRel){
    rvCurrentRel=remapRelValue(rvCurrentRel,oldRel,newRel);
  }
  if(typeof pdfState!=='undefined'){
    Object.keys(pdfState).forEach(k=>{
      const nk=remapId(k);
      if(nk!==k){ pdfState[nk]=pdfState[k]; delete pdfState[k]; }
    });
  }
  if(typeof pdfInfoCache!=='undefined'){
    Object.keys(pdfInfoCache).forEach(k=>{
      const nk=remapId(k);
      if(nk!==k) delete pdfInfoCache[k];
    });
  }
  if(typeof pdfSlotMap!=='undefined'){
    for(const [k,slot] of [...pdfSlotMap.entries()]){
      const nk=remapId(k);
      if(nk!==k){ disposePdfSlot(slot); pdfSlotMap.delete(k); }
    }
  }
  if(typeof noteDomCache!=='undefined'){
    for(const k of [...noteDomCache.keys()]){
      const nk=remapId(k);
      if(nk!==k) noteDomCache.delete(k);
    }
  }
}
function resolveTreeDropMode(ev,el,src,targetNode,flags){
  if(!src||!src.rel||!targetNode) return null;
  if(targetNode.rel&&targetNode.rel===src.rel) return null;
  if(src.kind==='folder'&&targetNode.rel&&targetNode.rel.startsWith(src.rel+'/')) return null;
  const {isSpace,isRootKasa,isSubfolder,isVaultFile,isRootDocsBucket}=flags;
  if(src.kind==='kasa'){
    if(isSpace) return null;
    if(isRootKasa){
      const rect=el.getBoundingClientRect();
      const pos=(ev.clientY-rect.top)<rect.height/2?'before':'after';
      return {position:pos,targetRel:targetNode.rel};
    }
    return null;
  }
  if(isRootKasa){
    return {position:'into',targetRel:targetNode.rel};
  }
  if(isRootDocsBucket){
    return src.kind==='file'?{position:'into',targetRel:targetNode.rel||'_root_docs'}:null;
  }
  if(isSubfolder){
    const rect=el.getBoundingClientRect();
    const ratio=(ev.clientY-rect.top)/Math.max(1,rect.height);
    if(ratio<0.25) return {position:'before',targetRel:targetNode.rel};
    if(ratio>0.75) return {position:'after',targetRel:targetNode.rel};
    return {position:'into',targetRel:targetNode.rel};
  }
  if(isVaultFile){
    if(src.kind==='folder'&&!String(targetNode.rel).includes('/')) return null;
    const rect=el.getBoundingClientRect();
    const pos=(ev.clientY-rect.top)<rect.height/2?'before':'after';
    return {position:pos,targetRel:targetNode.rel};
  }
  return null;
}
async function moveTreeItem(srcRel,targetRel,position='into',opts={}){
  try{
    const res=await api('/api/vault/move',{src:srcRel,target:targetRel,position});
    if(res.already_here){
      toast('Öğe zaten bu klasörde');
      return;
    }
    if(res.moved&&res.old_rel&&res.new_rel&&res.old_rel!==res.new_rel){
      remapMovedState(res.old_rel,res.new_rel);
      if(!opts.skipUndo){
        const oldParent=res.old_rel.includes('/')?res.old_rel.slice(0,res.old_rel.lastIndexOf('/')):'_root_docs';
        pushAppUndo({
          label:`"${res.new_rel.split('/').pop()}" taşıma`,
          undo:async()=>{ await moveTreeItem(res.new_rel,oldParent,'into',{skipUndo:true}); },
          redo:async()=>{ await moveTreeItem(res.old_rel,targetRel,position,{skipUndo:true}); }
        });
      }
    }
    await loadVault();
    if(res.moved){
      const name=res.new_rel.split('/').pop();
      toast(`📦 "${name}" taşındı${opts.skipUndo?'':' (Ctrl+Z: Geri al)'}`);
    }else if(res.scope_updated){
      toast('📌 Ortak belge çalışma alanı kapsamı güncellendi');
    }else if(res.reordered){
      toast('↕ Sıralama güncellendi');
    }
  }catch(e){
    toast('⚠️ '+(e.message||'Taşıma başarısız'));
  }
}
async function renameVaultFile(rel,newName,opts={}){
  const res=await api('/api/vault/rename',{rel,new_name:newName});
  if(res.unchanged) return res;
  if(res.renamed&&res.old_rel&&res.new_rel&&res.old_rel!==res.new_rel){
    remapMovedState(res.old_rel,res.new_rel);
    if(!opts.skipUndo){
      const oldName=res.old_name||res.old_rel.split('/').pop();
      pushAppUndo({
        label:`"${res.new_name}" yeniden adlandırma`,
        undo:async()=>{ await renameVaultFile(res.new_rel,oldName,{skipUndo:true}); },
        redo:async()=>{ await renameVaultFile(res.old_rel,res.new_name,{skipUndo:true}); }
      });
    }
    await loadVault();
    renderTabs();
    renderMain();
    toast(`✏️ "${res.title||res.new_name}" olarak yeniden adlandırıldı${opts.skipUndo?'':' (Ctrl+Z: Geri al)'}`);
  }
  return res;
}
function startInlineFileRename(el,rel){
  if(!el||!rel||el.dataset.renaming==='1') return;
  const origText=el.textContent||'';
  el.dataset.renaming='1';
  const inp=document.createElement('input');
  inp.type='text';
  inp.className='inline-rename-inp';
  inp.value=origText;
  inp.spellcheck=false;
  const w=Math.max(140,Math.min(340,(el.offsetWidth||160)+48));
  inp.style.width=w+'px';
  el.style.display='none';
  el.parentNode.insertBefore(inp,el.nextSibling);
  inp.focus();
  inp.select();
  let done=false;
  const restore=()=>{
    if(inp.parentNode) inp.remove();
    el.style.display='';
    delete el.dataset.renaming;
  };
  const cancel=()=>{
    if(done) return;
    done=true;
    restore();
  };
  const commit=async()=>{
    if(done) return;
    done=true;
    const val=inp.value.trim();
    if(!val||val===origText){
      restore();
      return;
    }
    inp.disabled=true;
    try{
      await renameVaultFile(rel,val);
    }catch(e){
      toast('⚠️ '+(e.message||'Yeniden adlandırma başarısız'));
      restore();
    }
  };
  inp.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.key==='Enter'){ e.preventDefault(); commit(); }
    else if(e.key==='Escape'){ e.preventDefault(); cancel(); }
  });
  inp.addEventListener('blur',()=>{ commit(); });
  inp.addEventListener('click',e=>e.stopPropagation());
}
function renderTree(){
  const root=$('#tree'); root.innerHTML='';
  root.ondragover=e=>{
    if(e.target&&e.target.closest&&e.target.closest('.ti')) return;
    if(hasFiles(e)&&(currentKasa!=='all'||currentSpace!=='all')){
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect='copy';
      clearTreeDragVisuals(true);
      root.classList.add('drag-over-root');
    }else if(draggedTreeItem&&draggedTreeItem.kind!=='kasa'&&currentKasa!=='all'){
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect='move';
      clearTreeDragVisuals(true);
      root.classList.add('drag-over-root');
    }
  };
  root.ondragleave=e=>{
    if(!root.contains(e.relatedTarget)) clearTreeDragVisuals();
  };
  root.ondrop=async e=>{
    if(e.target&&e.target.closest&&e.target.closest('.ti')) return;
    clearTreeDragVisuals();
    if(hasFiles(e)&&(currentKasa!=='all'||currentSpace!=='all')){
      e.preventDefault();
      e.stopPropagation();
      const files=[...(e.dataTransfer.files||[])];
      if(!files.length) return;
      if(currentKasa!=='all'){ pendingUploadTarget=currentKasa; pendingSpaceUpload=null; }
      else{ pendingSpaceUpload=currentSpace; pendingUploadTarget=null; }
      await handleGlobalUpload(files);
      return;
    }
    if(draggedTreeItem&&draggedTreeItem.kind!=='kasa'&&currentKasa!=='all'){
      e.preventDefault();
      e.stopPropagation();
      const srcRel=draggedTreeItem.rel;
      draggedTreeItem=null;
      await moveTreeItem(srcRel,currentKasa,'into');
    }
  };
  const build=(arr,host)=>arr.forEach(x=>{
    const d=document.createElement('div');
    const side=x.id&&isSideDoc(x.id);
    const tk=x.spaceId?('space:'+x.spaceId):(x.rel||((x.id||'')+'|'+x.n));
    if(x.k&&(tk in TREE_OPEN)) x.open=TREE_OPEN[tk];
    const isSpace=Boolean(x.spaceId);
    const isRootDocsBucket=x.rel==='_root_docs'||String(x.rel||'').startsWith('_root_docs:');
    const isRootKasa=Boolean(!isSpace&&x.k&&x.rel&&!String(x.rel).includes('/')&&!isRootDocsBucket);
    const isSubfolder=Boolean(!isSpace&&x.k&&x.rel&&String(x.rel).includes('/'));
    const isVaultFile=Boolean(!isSpace&&!x.k&&x.rel&&String(x.id||'').startsWith('note:'));
    const flags={isSpace,isRootKasa,isSubfolder,isVaultFile,isRootDocsBucket};
    const isDraggableItem=isRootKasa||isSubfolder||isVaultFile;
    d.className='ti'+(x.k?' folder':'')+(isSpace?' space-node':'')+(isRootKasa?' root-kasa':'')+(x.open?' open':'')+(x.id===active?' on':'');
    if(x.id) d.dataset.treeId=x.id;
    if(!isSpace&&!isRootDocsBucket&&x.rel){
      d.dataset.rel=x.rel;
      if(x.n) d.dataset.lbl=x.n;
    }
    if(isSpace&&x.accent) d.style.setProperty('--sp-acc',x.accent);
    if(isDraggableItem){
      d.draggable=true;
      d.ondragstart=e=>{
        e.stopPropagation();
        isTreeDragging=true;
        const kind=isRootKasa?'kasa':(isSubfolder?'folder':'file');
        draggedTreeItem={kind,rel:x.rel,kasa:x.kasa||'',id:x.id||'',label:x.n};
        if(isRootKasa&&x.kasa) draggedKasaKey=x.kasa;
        if(e.dataTransfer){
          e.dataTransfer.effectAllowed='copyMove';
          e.dataTransfer.setData('application/x-agydesk-tree',JSON.stringify(draggedTreeItem));
          e.dataTransfer.setData('text/plain',isRootKasa&&x.kasa?x.kasa:x.rel);
        }
        setTimeout(()=>d.classList.add('dragging'),0);
      };
      d.ondragend=()=>{
        setTimeout(()=>{ isTreeDragging=false; },60);
        draggedTreeItem=null;
        draggedKasaKey=null;
        d.classList.remove('dragging');
        clearTreeDragVisuals();
      };
    }
    const osUploadDir=isRootKasa||isSubfolder?x.rel:(isVaultFile&&x.rel.includes('/')?x.rel.slice(0,x.rel.lastIndexOf('/')):'');
    d.ondragover=e=>{
      if(hasFiles(e)&&(isSpace||osUploadDir)){
        e.preventDefault();
        e.stopPropagation();
        if(e.dataTransfer) e.dataTransfer.dropEffect='copy';
        clearTreeDragVisuals(true);
        d.classList.add('drag-over-into');
        if(x.k) scheduleTreeAutoExpand(d,x,tk);
        return;
      }
      if(isSpace){
        handleSpaceDragOver(e,d);
        return;
      }
      if(draggedTreeItem){
        const dropInfo=resolveTreeDropMode(e,d,draggedTreeItem,x,flags);
        if(!dropInfo) return;
        e.preventDefault();
        e.stopPropagation();
        if(e.dataTransfer) e.dataTransfer.dropEffect='move';
        clearTreeDragVisuals(dropInfo.position==='into');
        d.classList.add(dropInfo.position==='before'?'drag-over-top':(dropInfo.position==='after'?'drag-over-bot':'drag-over-into'));
        if(dropInfo.position==='into'&&x.k) scheduleTreeAutoExpand(d,x,tk);
      }
    };
    d.ondragleave=e=>{
      if(!d.contains(e.relatedTarget)){
        d.classList.remove('drag-over-into','drag-over-top','drag-over-bot','drag-over');
      }
    };
    d.ondrop=async e=>{
      if(hasFiles(e)&&(isSpace||osUploadDir)){
        e.preventDefault();
        e.stopPropagation();
        clearTreeDragVisuals();
        const files=[...(e.dataTransfer.files||[])];
        if(!files.length) return;
        if(isSpace){
          pendingSpaceUpload=x.spaceId;
          pendingUploadTarget=null;
        }else{
          pendingUploadTarget=osUploadDir;
          pendingSpaceUpload=null;
        }
        await handleGlobalUpload(files);
        return;
      }
      if(isSpace){
        clearTreeDragVisuals();
        await handleSpaceDrop(e,x.spaceId);
        return;
      }
      if(draggedTreeItem){
        const dropInfo=resolveTreeDropMode(e,d,draggedTreeItem,x,flags);
        clearTreeDragVisuals();
        if(!dropInfo) return;
        e.preventDefault();
        e.stopPropagation();
        const srcRel=draggedTreeItem.rel;
        draggedTreeItem=null;
        draggedKasaKey=null;
        await moveTreeItem(srcRel,dropInfo.targetRel,dropInfo.position);
      }
    };
    d.title=side?`${x.n} (Tıkla: Sağda önizle · Çift tıkla: Sekmede aç · Sürükle: Taşı/Sırala)`:(isRootKasa?`${x.n} · Sürükleyerek sırala veya başka alana taşı`:(isDraggableItem?`${x.n} · Sürükleyerek taşı veya sırala`:x.n));
    const treeFt=!x.k?fileTypeKey(x.rel||x.id):'';
    const treeIc=(x.id&&VIDEO_EXT_RE.test(x.id))?'🎬':x.i;
    d.innerHTML=`<span class="car">${x.k?CHEV_SVG:''}</span><span class="tic">${treeFt?fileTypeSvg(treeFt,false):svgIcon(treeIc)}</span><span class="tn">${escHtml(x.n)}</span><span class="ti-act"></span>`;
    const act=d.querySelector('.ti-act');
    if(isSpace){
      const more=document.createElement('button');
      more.type='button';
      more.className='ph-btn ti-more';
      more.textContent='⋯';
      more.title='Çalışma Alanı Seçenekleri';
      more.onclick=e=>openSpaceCardMenu(e,x.spaceId);
      act.appendChild(more);
    }else if(x.k&&(x.rel||x.kasa)&&!isRootDocsBucket){
      const more=document.createElement('button');
      more.type='button';
      more.className='ph-btn ti-more';
      more.textContent='⋯';
      more.title='Seçenekler: Yeni sayfa, yeni klasör, belge yükle';
      const targetRel=x.rel||x.kasa;
      const cleanLbl=String(x.n||'').replace(/^📎\s*|^🖼\s*|^📁\s*/,'').replace(/\s*\(\d+\)$/,'');
      more.onclick=e=>openNotionTreeMenu(e,{rel:targetRel,kasa:x.kasa,label:cleanLbl,isKasa:isRootKasa});
      act.appendChild(more);
    }else{
      if(side){
        const maxBtn=document.createElement('button');
        maxBtn.type='button';
        maxBtn.className='ph-btn ti-hover-btn';
        maxBtn.textContent='⤢';
        maxBtn.title='AgyDesk içinde yeni sekmede tam ekran aç';
        maxBtn.onclick=e=>{ e.stopPropagation(); openPage(x.id,true); };
        act.appendChild(maxBtn);
      }
      if(!x.k&&String(x.id||'').startsWith('note:')){
        if(x.rel&&!String(x.rel).includes('/')){
          const scBtn=document.createElement('button');
          scBtn.type='button';
          scBtn.className='ph-btn ti-hover-btn';
          scBtn.textContent='⋯';
          scBtn.title='Çalışma alanı kapsamını değiştir (Dönem / Global)';
          scBtn.onclick=e=>openRootDocScopeMenu(e,x.rel);
          act.appendChild(scBtn);
        }
        const delBtn=document.createElement('button');
        delBtn.type='button';
        delBtn.className='ph-btn ti-hover-btn ti-del';
        delBtn.textContent='🗑';
        delBtn.title='Kasadan sil';
        delBtn.onclick=e=>{ e.stopPropagation(); deleteActiveNote(x.id); };
        act.appendChild(delBtn);
      }
    }
    host.appendChild(d);
    let kids;
    if(x.k){
      kids=document.createElement('div');
      kids.className='kids'+(x.open?' show':'');
      host.appendChild(kids);
      let kidsBuilt=false;
      const ensureKidsBuilt=()=>{ if(kidsBuilt) return; kidsBuilt=true; build(x.k,kids); };
      kids._ensureBuilt=ensureKidsBuilt;
      if(x.open) ensureKidsBuilt();
    }
    d.onclick=e=>{
      if(isTreeDragging) return;
      if(x.k){
        const opening=!d.classList.contains('open');
        if(opening&&kids&&typeof kids._ensureBuilt==='function') kids._ensureBuilt();
        d.classList.toggle('open');kids.classList.toggle('show');x.open=d.classList.contains('open');TREE_OPEN[tk]=x.open;saveSessionTabs();
      }
      if(x.id&&(e.ctrlKey||e.metaKey)){ openPage(x.id,true,{newTab:true}); return; }
      if(x.id&&!side)openPage(x.id,false,{replace:true});
      if(x.id&&side){
        if(isBlank(active)){ openPage(x.id,true,{replace:true}); return; }
        const p=pages[x.id];
        openRightViewer(p?p.rel:x.id.slice(5),p?p.t:x.n);
      }
    };
    if(x.id){
      d.onmousedown=e=>{ if(e.button===1) e.preventDefault(); };
      d.onauxclick=e=>{ if(e.button===1){ e.preventDefault(); e.stopPropagation(); openPage(x.id,true,{newTab:true}); } };
    }
    if(x.id&&side){
      d.ondblclick=e=>{ e.stopPropagation(); openPage(x.id,true,{replace:true}); };
    }
  });
  build(tree,root);
}
const VIDEO_EXT_RE=/\.(mp4|webm|mov|m4v|mkv|ogv|avi)$/i;
const SIDE_EXT=['.pdf','.docx','.doc','.pptx','.ppsx','.ppt','.xlsx','.xlsm','.xls','.csv','.png','.jpg','.jpeg','.gif','.webp','.bmp','.svg','.avif','.mp4','.webm','.mov','.m4v','.mkv','.ogv','.avi'];
function isSideDoc(relOrId){
  const s=String(relOrId||'').toLowerCase();
  if(SIDE_EXT.some(e=>s.endsWith(e)))return true;
  const p=pages[relOrId];
  return !!(p&&p.ext&&SIDE_EXT.includes(p.ext));
}
const RAIL_W=52;
const LEFT_MIN=200, RIGHT_MIN=280, CENTER_MIN=420;
const LEFT_PCT_DEF=0.17, RIGHT_PCT_DEF=0.24, VIEWER_PCT_MIN=0.34;
const LEFT_PCT_MIN=0.04, LEFT_PCT_MAX=0.38, RIGHT_PCT_MIN=0.06, RIGHT_PCT_MAX=0.50;
const PANE_MODES=['write','study','ai'];
const paneSizesByMode={
  write:{leftPct:LEFT_PCT_DEF,rightPct:RIGHT_PCT_DEF},
  study:{leftPct:LEFT_PCT_DEF,rightPct:RIGHT_PCT_DEF},
  ai:{leftPct:LEFT_PCT_DEF,rightPct:RIGHT_PCT_DEF}
};
let leftPct=LEFT_PCT_DEF, rightPct=RIGHT_PCT_DEF;
let viewerRightPct=null;
let leftW=248, rightW=340, viewerPrev=null;
function getViewerRightPct(){
  if(typeof viewerRightPct==='number'&&Number.isFinite(viewerRightPct)&&viewerRightPct>0){
    return clampRightPct(viewerRightPct);
  }
  return clampRightPct(Math.max(VIEWER_PCT_MIN,500/paneAvailW()));
}
function setViewerRightPct(pct){
  const v=clampRightPct(pct);
  viewerRightPct=v;
  if(viewerPrev) viewerPrev.viewerPct=v;
  rightPct=v;
  return v;
}
function getPaneModeKey(m=typeof curMode!=='undefined'?curMode:'write'){
  return (m==='study'||m==='ai')?m:'write';
}
function syncPanePctsFromMode(m=typeof curMode!=='undefined'?curMode:'write'){
  const cfg=paneSizesByMode[getPaneModeKey(m)];
  if(!cfg) return;
  leftPct=clampLeftPct(cfg.leftPct);
  rightPct=clampRightPct(cfg.rightPct);
}
function setModePanePct(side,pct,m=typeof curMode!=='undefined'?curMode:'write'){
  const k=getPaneModeKey(m);
  if(side==='left'){
    const v=clampLeftPct(pct);
    leftPct=v;
    paneSizesByMode[k].leftPct=v;
  }else{
    const v=clampRightPct(pct);
    rightPct=v;
    paneSizesByMode[k].rightPct=v;
  }
}
function serializePaneSizesByMode(){
  const out={};
  for(const k of PANE_MODES){
    const c=paneSizesByMode[k]||{leftPct:LEFT_PCT_DEF,rightPct:RIGHT_PCT_DEF};
    out[k]={
      leftPct:Math.round(clampLeftPct(c.leftPct)*10000)/10000,
      rightPct:Math.round(clampRightPct(c.rightPct)*10000)/10000
    };
  }
  return out;
}
function restorePaneSizesFromSaved(src,activeMode=null){
  if(!src||typeof src!=='object') return;
  const avail=paneAvailW();
  let legacyL=null, legacyR=null;
  if(typeof src.leftPct==='number'&&Number.isFinite(src.leftPct)&&src.leftPct>0) legacyL=clampLeftPct(src.leftPct);
  else if(typeof src.leftW==='number'&&Number.isFinite(src.leftW)&&src.leftW>0) legacyL=clampLeftPct(src.leftW/avail);
  if(typeof src.rightPct==='number'&&Number.isFinite(src.rightPct)&&src.rightPct>0) legacyR=clampRightPct(src.rightPct);
  else if(typeof src.rightW==='number'&&Number.isFinite(src.rightW)&&src.rightW>0) legacyR=clampRightPct(src.rightW/avail);
  const byM=src.paneSizesByMode;
  if(byM&&typeof byM==='object'){
    for(const k of PANE_MODES){
      const c=byM[k];
      if(c&&typeof c==='object'){
        if(typeof c.leftPct==='number'&&Number.isFinite(c.leftPct)&&c.leftPct>0) paneSizesByMode[k].leftPct=clampLeftPct(c.leftPct);
        if(typeof c.rightPct==='number'&&Number.isFinite(c.rightPct)&&c.rightPct>0) paneSizesByMode[k].rightPct=clampRightPct(c.rightPct);
      }
    }
  }else if(legacyL!==null||legacyR!==null){
    const mk=activeMode?getPaneModeKey(activeMode):null;
    for(const k of PANE_MODES){
      if(!mk||k===mk){
        if(legacyL!==null) paneSizesByMode[k].leftPct=legacyL;
        if(legacyR!==null) paneSizesByMode[k].rightPct=legacyR;
      }
    }
  }
  if(typeof src.viewerRightPct==='number'&&Number.isFinite(src.viewerRightPct)&&src.viewerRightPct>0){
    viewerRightPct=clampRightPct(src.viewerRightPct);
  }
  syncPanePctsFromMode(activeMode||curMode);
}
function paneAvailW(){
  const w=(app&&app.clientWidth)||window.innerWidth||document.documentElement.clientWidth||1440;
  return Math.max(1,w-RAIL_W);
}
function clampLeftPct(p){
  return Math.max(LEFT_PCT_MIN,Math.min(LEFT_PCT_MAX,p));
}
function clampRightPct(p){
  return Math.max(RIGHT_PCT_MIN,Math.min(RIGHT_PCT_MAX,p));
}
function effCenterMin(avail){
  return Math.min(CENTER_MIN,Math.max(240,Math.floor(avail*0.38)));
}
function clampLeft(w){
  const avail=paneAvailW();
  const rOpen=!app.classList.contains('no-right');
  const maxByCenter=avail-(rOpen?rightW:0)-effCenterMin(avail);
  const hi=Math.max(LEFT_MIN,Math.min(Math.floor(avail*LEFT_PCT_MAX),maxByCenter));
  return Math.max(LEFT_MIN,Math.min(hi,Math.round(w)));
}
function clampRight(w){
  const avail=paneAvailW();
  const lOpen=!app.classList.contains('no-left');
  const maxByCenter=avail-(lOpen?leftW:0)-effCenterMin(avail);
  const hi=Math.max(RIGHT_MIN,Math.min(Math.floor(avail*RIGHT_PCT_MAX),maxByCenter));
  return Math.max(RIGHT_MIN,Math.min(hi,Math.round(w)));
}
function applyPaneWidths(){
  if(!app) return;
  const avail=paneAvailW();
  const lOpen=!app.classList.contains('no-left');
  const rOpen=!app.classList.contains('no-right');
  const maxSum=Math.max(0,avail-effCenterMin(avail));
  let l=Math.max(LEFT_MIN,Math.min(Math.max(LEFT_MIN,Math.floor(avail*LEFT_PCT_MAX)),Math.round(avail*leftPct)));
  let r=Math.max(RIGHT_MIN,Math.min(Math.max(RIGHT_MIN,Math.floor(avail*RIGHT_PCT_MAX)),Math.round(avail*rightPct)));
  if(lOpen&&rOpen&&l+r>maxSum){
    const over=l+r-maxSum;
    const flexL=Math.max(0,l-LEFT_MIN);
    const flexR=Math.max(0,r-RIGHT_MIN);
    const flexSum=flexL+flexR;
    if(flexSum>0){
      const cutL=Math.min(flexL,Math.round(over*(flexL/flexSum)));
      const cutR=Math.min(flexR,over-cutL);
      l-=cutL;
      r-=cutR;
      const rem=l+r-maxSum;
      if(rem>0) l=Math.max(LEFT_MIN,l-rem);
    }else{
      l=LEFT_MIN;
      r=RIGHT_MIN;
    }
  }else if(lOpen&&!rOpen){
    l=Math.max(LEFT_MIN,Math.min(l,Math.max(LEFT_MIN,maxSum)));
  }else if(!lOpen&&rOpen){
    r=Math.max(RIGHT_MIN,Math.min(r,Math.max(RIGHT_MIN,maxSum)));
  }
  leftW=l;
  rightW=r;
  app.style.setProperty('--left',leftW+'px');
  app.style.setProperty('--right',rightW+'px');
  if(typeof _resizeLockAnchor!=='undefined'&&_resizeLockAnchor&&_resizeLockAnchor.el&&_resizeLockAnchor.el.isConnected){
    applyCenterAnchor(_resizeLockAnchor);
  }
}
let rvCurrentRel='', rvCurrentTitle='', rvMode='sepia';
let rvNight=false;
const RV_MODES={
  normal:{ic:'☀',lbl:'Orijinal',filt:'none'},
  night:{ic:'🌙',lbl:'Gece',filt:'invert(0.90) hue-rotate(180deg) contrast(0.96)'},
  sepia:{ic:'📜',lbl:'Sepya',filt:'sepia(0.38) brightness(0.95) contrast(0.95)'}
};
function syncRightViewerModeBtn(){
  const nb=$('#rvNightBtn');
  if(!nb) return;
  const m=RV_MODES[rvMode]||RV_MODES.sepia;
  const active=rvMode!=='normal';
  nb.textContent=m.ic;
  nb.title=`Okuma Modu: ${m.lbl} (tıkla: Orijinal / Gece / Sepya)`;
  nb.classList.toggle('on',active);
  nb.style.borderColor=active?'var(--cu)':'';
  nb.style.color=active?'var(--cu)':'';
}
function toggleRightViewerNight(){
  const order=['normal','night','sepia'];
  rvMode=order[(order.indexOf(rvMode)+1)%order.length];
  rvNight=rvMode==='night';
  syncRightViewerModeBtn();
  const fr=$('#rvBody iframe');
  if(fr) fr.style.filter=(RV_MODES[rvMode]||RV_MODES.sepia).filt;
}
function openDocInTab(relOrUrl,title,opts={}){
  let raw=String(relOrUrl||'').trim();
  if(raw.startsWith('note:')) raw=raw.slice(5);
  if(!raw) return;
  const isAbs=isLocalAbsPathOrUri(raw);
  const cleanRel=normalizeVaultAssetRel(raw,typeof notionState!=='undefined'?notionState.baseDir:'');
  const vaultId=findVaultNoteIdForTarget(raw,cleanRel);
  const useAbs=isAbs&&!vaultId;
  const keyRel=vaultId?vaultId.slice(5):(useAbs?cleanLocalPathTarget(raw):cleanRel);
  if(!keyRel) return;
  const id='note:'+keyRel;
  if(!pages[id]){
    const ext=(keyRel.includes('.')?keyRel.slice(keyRel.lastIndexOf('.')):'').toLowerCase();
    const ic=ext==='.pdf'?'📄':(/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(ext)?'🖼':(VIDEO_EXT_RE.test(ext)?'🎬':(/\.(pptx?|ppsx)$/i.test(ext)?'📊':(/\.(xlsx?|xlsm|csv)$/i.test(ext)?'📗':(/\.(docx?)$/i.test(ext)?'📘':'📄')))));
    const normSlash=keyRel.replace(/\\/g,'/');
    const fKey=(!useAbs&&normSlash.includes('/'))?normSlash.split('/')[0]:'';
    const kObj=fKey?kasalarData.find(k=>k.key===fKey):null;
    pages[id]={t:title||decodeURIComponent(normSlash.split('/').pop()||keyRel),i:ic,rel:keyRel,folder:useAbs?'Yerel Dosya':(kObj?kObj.title:(fKey||'Obsidian Kasası')),kasa:fKey,ext:ext||'.pdf',isLocalAbs:useAbs};
  }
  if(viewerPrev){
    if(window._rvPptxRel&&window._rvPptxRel===keyRel) window._rvPptxRel=null;
    closeRightViewer();
  }
  openPage(id,true,opts);
}
let rvCurrentRawTarget='';
async function openDocxAsRamPdf(rel,stageEl,btnEl,nightMode){
  if(!stageEl) return;
  if(btnEl){ btnEl.disabled=true; btnEl.textContent='⏳ Word RAM PDF hazırlanıyor…'; }
  stageEl.innerHTML=`<div style="padding:36px;color:var(--mut);text-align:center"><span class="spin"></span> Word belgesi PDF'e dönüştürülüyor (RAM)…</div>`;
  try{
    const resp=await fetch('/api/docx_pdf?rel='+encodeURIComponent(rel));
    if(!resp.ok){
      const msg=await resp.text();
      throw new Error(msg||('HTTP '+resp.status));
    }
    const blob=await resp.blob();
    const blobUrl=URL.createObjectURL(blob);
    const filt=nightMode?'filter:invert(0.90) hue-rotate(180deg) contrast(0.96);':'';
    stageEl.style.padding='0';
    stageEl.innerHTML=`<iframe src="${blobUrl}#view=FitH" style="flex:1;width:100%;height:100%;min-height:70vh;border:0;background:#fff;${filt}"></iframe>`;
    if(btnEl){ btnEl.disabled=false; btnEl.textContent='📘 Metin Görünümüne Dön'; }
  }catch(e){
    stageEl.innerHTML=`<div style="padding:20px;color:var(--err)"><b>PDF Dönüştürme Hatası</b><p>${escHtml(e.message)}</p></div>`;
    if(btnEl){ btnEl.disabled=false; btnEl.textContent='📄 Tam Görünüm (RAM PDF)'; }
  }
}
async function openRightViewer(relOrUrl,title){
  let raw=String(relOrUrl||'').trim();
  if(raw.startsWith('note:'))raw=raw.slice(5);
  rvCurrentRawTarget=raw;
  const isHttp=/^https?:\/\//i.test(raw)&&!raw.includes('/api/raw/');
  const isLocalAbs=!isHttp&&isLocalAbsPathOrUri(raw);
  const cleanAbs=isLocalAbs?cleanLocalPathTarget(raw):'';
  const cleanRel=isHttp?raw:normalizeVaultAssetRel(raw,typeof notionState!=='undefined'?notionState.baseDir:'');
  const vaultNoteId=!isHttp?findVaultNoteIdForTarget(raw,cleanRel):null;
  const apiTarget=(isLocalAbs&&!vaultNoteId)?cleanAbs:(vaultNoteId?vaultNoteId.slice(5):cleanRel);
  const url=isHttp?raw:rawUrlForRel(apiTarget);
  const low=apiTarget.split('#')[0].split('?')[0].toLowerCase();
  const name=title||decodeURIComponent(apiTarget.replace(/\\/g,'/').split('/').pop()||'Dosya');
  rvCurrentRel=vaultNoteId?vaultNoteId.slice(5):''; rvCurrentTitle=name;
  $('#rvTitle').textContent=name;
  const extBtn=$('#rvExtOpen');
  if(extBtn){
    extBtn.style.display='';
    extBtn.onclick=e=>{ e.preventDefault(); openExternalTarget(null,rvCurrentRawTarget||apiTarget); };
  }
  const op=$('#rvOpen');
  if(op){
    const canOpenTab=!isHttp;
    op.style.display=canOpenTab?'':'none';
    op.onclick=e=>{ e.preventDefault(); openDocInTab(apiTarget,name); };
  }
  const delBtn=$('#rvDel');
  if(delBtn) delBtn.style.display=rvCurrentRel?'':'none';
  const nb=$('#rvNightBtn');
  if(nb){
    nb.style.display=(low.endsWith('.pdf')||/\.(pptx?|ppsx)$/i.test(low))?'':'none';
    syncRightViewerModeBtn();
  }
  const b=$('#rvBody');
  const mk=getPaneModeKey(curMode);
  const nextViewerPct=getViewerRightPct();
  if(!viewerPrev){
    const curRt=$('.rt.on');
    viewerPrev={mode:mk,wasClosed:app.classList.contains('no-right'),rt:curRt?curRt.dataset.rt:'ai',pct:paneSizesByMode[mk].rightPct,w:rightW,viewerPct:nextViewerPct,parked:false};
  }else{
    viewerPrev.mode=mk;
    viewerPrev.parked=false;
    viewerPrev.viewerPct=nextViewerPct;
  }
  if(typeof lockResizeAnchor==='function') lockResizeAnchor();
  rightPct=nextViewerPct;
  applyPaneWidths();
  $('#rtabsBar').style.display='none';
  $$('.rbody').forEach(el=>el.classList.toggle('on',el.id==='rb-viewer'));
  app.classList.remove('no-right');
  syncRightViewerControls();
  syncPaneBtns();
  if(/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(low)){
    const safeRel=escAttr(apiTarget), safeName=escAttr(name);
    b.innerHTML=`<div style="padding:14px;display:flex;flex-direction:column;align-items:center;gap:10px"><img src="${url}" data-rel="${safeRel}" data-title="${safeName}" style="max-width:100%;height:auto;border-radius:8px;border:1px solid var(--line);background:#fff;cursor:zoom-in" onclick="if(!isLocalAbsPathOrUri(this.dataset.rel))openDocInTab(this.dataset.rel,this.dataset.title)" title="Önizleme"><div class="mono" style="font-size:11px;color:var(--mut)">${escHtml(apiTarget)}</div></div>`;
  }else if(VIDEO_EXT_RE.test(low)){
    b.innerHTML=`<div style="padding:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;flex:1;min-height:0;background:radial-gradient(circle at center,var(--bg3) 0%,var(--bg) 100%)"><video controls preload="metadata" playsinline src="${escAttr(url)}" style="max-width:100%;max-height:100%;border-radius:8px;border:1px solid var(--line);background:#000;outline:none"></video><div class="mono" style="font-size:11px;color:var(--mut);word-break:break-all">${escHtml(apiTarget)}</div></div>`;
  }else if(low.endsWith('.pdf')){
    const f=(RV_MODES[rvMode]||RV_MODES.normal).filt;
    const filt=f!=='none'?`filter:${f};`:'';
    b.innerHTML=`<iframe src="${url}#view=FitH" style="flex:1;width:100%;height:100%;border:0;background:#fff;transition:filter .2s;${filt}"></iframe>`;
  }else if(/\.(pptx?|ppsx)$/i.test(low)){
    if(window._rvPptxRel && window._rvPptxRel!==apiTarget) evictPptxPdf(window._rvPptxRel);
    window._rvPptxRel=apiTarget;
    b.innerHTML=`<div class="pptx-rv-bar"><span class="mono" style="color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(name)}</span><button class="hb" id="rvPptxPdfBtn">⚡ Hızlı Slaytlar</button></div><div id="rvPptxStage" class="rview-pptx" style="flex:1;overflow:auto"><div style="padding:20px;color:var(--mut)"><span class="spin"></span> Sunum tam görünüm (RAM PDF) hazırlanıyor: ${escHtml(name)}…</div></div>`;
    const rvStage=b.querySelector('#rvPptxStage');
    const rvBtn=b.querySelector('#rvPptxPdfBtn');
    let rvPptxMode='pdf', rvPptxData=null;
    const loadFastSlides=async ()=>{
      if(!rvPptxData) rvPptxData=await api('/api/pptx?rel='+encodeURIComponent(apiTarget));
      if(rvStage){ rvStage.style.padding=''; rvStage.style.overflow='auto'; rvStage.innerHTML=renderPptxSlidesHtml(rvPptxData); }
      if(rvBtn) rvBtn.textContent='📄 Tam Görünüm (RAM PDF)';
    };
    if(rvBtn) rvBtn.onclick=async ()=>{
      if(rvPptxMode==='pdf'){
        rvPptxMode='fast';
        try{ await loadFastSlides(); }catch(e){ if(rvStage) rvStage.innerHTML=`<div style="padding:20px;color:var(--err)">Sunum okunamadı: ${escHtml(e.message)}</div>`; }
      }else{
        rvPptxMode='pdf';
        const ok=await openPptxAsRamPdf(apiTarget,rvStage,rvBtn,rvMode);
        if(ok&&rvBtn) rvBtn.textContent='⚡ Hızlı Slaytlar';
      }
    };
    const okPdf=await openPptxAsRamPdf(apiTarget,rvStage,rvBtn,rvMode);
    if(okPdf){
      if(rvBtn) rvBtn.textContent='⚡ Hızlı Slaytlar';
    }else{
      rvPptxMode='fast';
      try{ await loadFastSlides(); }catch(e){ if(rvStage) rvStage.innerHTML=`<div style="padding:20px;color:var(--err)">Sunum okunamadı: ${escHtml(e.message)}</div>`; }
    }
  }else if(/\.(xlsx?|xlsm|csv)$/i.test(low)){
    if(window._rvPptxRel && window._rvPptxRel!==apiTarget) evictPptxPdf(window._rvPptxRel);
    window._rvPptxRel=apiTarget;
    b.innerHTML=`<div class="pptx-rv-bar"><span class="mono" style="color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(name)}</span><button class="hb" id="rvXlsxPdfBtn" title="Excel ile yatay sığdırılmış RAM PDF görünümü">📄 Tam Görünüm (RAM PDF)</button></div><div id="rvXlsxStage" class="xlsx-stage" style="flex:1;min-height:0"><div style="padding:20px;color:var(--mut)"><span class="spin"></span> Tablo hazırlanıyor: ${escHtml(name)}…</div></div>`;
    const rvStage=b.querySelector('#rvXlsxStage');
    const rvBtn=b.querySelector('#rvXlsxPdfBtn');
    let rvXlsxMode='grid', rvXlsxData=null;
    if(rvBtn) rvBtn.onclick=async ()=>{
      if(rvXlsxMode==='pdf'&&rvXlsxData){
        rvXlsxMode='grid';
        mountXlsxViewer(rvStage,rvXlsxData);
        rvBtn.textContent='📄 Tam Görünüm (RAM PDF)';
        evictXlsxPdf(apiTarget);
      }else{
        rvXlsxMode='pdf';
        await openXlsxAsRamPdf(apiTarget,rvStage,rvBtn,rvNight);
      }
    };
    try{
      const d=await api('/api/xlsx?rel='+encodeURIComponent(apiTarget));
      rvXlsxData=d;
      if(d&&d.is_legacy_xls){
        rvXlsxMode='pdf';
        openXlsxAsRamPdf(apiTarget,rvStage,rvBtn,rvNight);
      }else if(rvStage){
        mountXlsxViewer(rvStage,d);
      }
    }catch(e){
      if(rvStage) rvStage.innerHTML=`<div style="padding:20px;color:var(--err)">Tablo okunamadı: ${escHtml(e.message)}</div>`;
    }
  }else if(/\.(docx?)$/i.test(low)){
    b.innerHTML=`<div class="pptx-rv-bar"><span class="mono" style="color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(name)}</span><button class="hb" id="rvDocxPdfBtn">📄 Tam Görünüm (RAM PDF)</button></div><div id="rvDocxStage" style="flex:1;overflow:auto;display:flex;flex-direction:column"><div style="padding:20px;color:var(--mut)"><span class="spin"></span> Word belgesi okunuyor: ${escHtml(name)}…</div></div>`;
    const rvStage=b.querySelector('#rvDocxStage');
    const rvBtn=b.querySelector('#rvDocxPdfBtn');
    let rvDocxMode='html', rvDocxHtml='';
    if(rvBtn) rvBtn.onclick=async ()=>{
      if(rvDocxMode==='pdf'&&rvDocxHtml){
        rvDocxMode='html';
        rvStage.style.padding='';
        rvStage.innerHTML=`<div class="rview-docx">${rvDocxHtml}</div>`;
        rvBtn.textContent='📄 Tam Görünüm (RAM PDF)';
      }else{
        rvDocxMode='pdf';
        await openDocxAsRamPdf(apiTarget,rvStage,rvBtn,rvNight);
      }
    };
    try{
      const d=await api('/api/docx?rel='+encodeURIComponent(apiTarget));
      rvDocxHtml=d.html||'';
      if(d&&d.is_legacy_doc){
        rvDocxMode='pdf';
        openDocxAsRamPdf(apiTarget,rvStage,rvBtn,rvNight);
      }else if(rvStage){
        rvStage.innerHTML=`<div class="rview-docx">${rvDocxHtml}</div>`;
      }
    }catch(e){
      if(rvStage) rvStage.innerHTML=`<div style="padding:20px;color:var(--err)">Belge okunamadı: ${escHtml(e.message)}</div>`;
    }
  }else if(/\.(md|txt|json|csv|log|py|js|ts|rs|css|yml|yaml|toml|xml)$/i.test(low)){
    b.innerHTML=`<div style="padding:20px;color:var(--mut)"><span class="spin"></span> Dosya okunuyor: ${escHtml(name)}…</div>`;
    try{
      const d=await api('/api/local_text?path='+encodeURIComponent(apiTarget));
      if(low.endsWith('.md')) b.innerHTML=`<div class="rview-docx">${mdToHtml(d.content||'')}</div>`;
      else b.innerHTML=`<pre style="margin:0;padding:16px;overflow:auto;font-family:var(--mono);font-size:12px;line-height:1.5;white-space:pre-wrap;color:var(--txt)">${escHtml(d.content||'')}</pre>`;
    }catch(e){
      b.innerHTML=`<div style="padding:20px;color:var(--err)">Dosya okunamadı: ${escHtml(e.message)}</div>`;
    }
  }else{
    b.innerHTML=`<iframe src="${url}" style="flex:1;width:100%;height:100%;border:0;background:#fff"></iframe>`;
  }
}
function isRightViewerShown(){
  return Boolean(viewerPrev&&$('#rb-viewer')&&$('#rb-viewer').classList.contains('on')&&!app.classList.contains('no-right'));
}
function syncRightViewerControls(){
  const aiBtn=$('#rvAiBtn');
  if(aiBtn) aiBtn.style.display=(curMode==='write')?'':'none';
  const ret=$('#rtViewerReturn');
  if(ret){
    const showRet=Boolean(viewerPrev&&viewerPrev.parked&&getPaneModeKey(curMode)===viewerPrev.mode);
    ret.style.display=showRet?'':'none';
    if(showRet){
      const shortName=(rvCurrentTitle||'Belge').replace(/\.[^.]+$/,'');
      ret.textContent='📄 '+(shortName.length>16?shortName.slice(0,15)+'…':shortName);
      ret.title=`${rvCurrentTitle||'Belge'} önizlemesine dön (sayfa korunur)`;
    }
  }
}
function showRightViewerPane(){
  if(!viewerPrev) return;
  viewerPrev.parked=false;
  if(typeof lockResizeAnchor==='function') lockResizeAnchor();
  rightPct=getViewerRightPct();
  viewerPrev.viewerPct=rightPct;
  applyPaneWidths();
  $('#rtabsBar').style.display='none';
  $$('.rbody').forEach(el=>el.classList.toggle('on',el.id==='rb-viewer'));
  app.classList.remove('no-right');
  syncRightViewerControls();
  syncPaneBtns();
}
function parkRightViewerToTab(n){
  if(viewerPrev&&isRightViewerShown()) setViewerRightPct(rightPct);
  if(viewerPrev) viewerPrev.parked=true;
  syncPanePctsFromMode(curMode);
  applyPaneWidths();
  rtab(n,{preserveViewer:true});
  syncRightViewerControls();
}
function closeRightViewer(){
  $('#rvBody')?.querySelectorAll('video,audio').forEach(el=>{ try{ el.pause(); }catch(e){} });
  if(window._rvPptxRel){ evictPptxPdf(window._rvPptxRel); window._rvPptxRel=null; }
  $('#rtabsBar').style.display='';
  const prev=viewerPrev;
  viewerPrev=null;
  rvCurrentRel=''; rvCurrentTitle=''; rvCurrentRawTarget='';
  syncRightViewerControls();
  if(typeof lockResizeAnchor==='function') lockResizeAnchor();
  if(prev){
    syncPanePctsFromMode(curMode);
    applyPaneWidths();
    const prt=(curMode==='study'&&prev.rt==='ai')?'studio':prev.rt;
    const t=$(`.rt[data-rt=${prt}]`)||$('.rt[data-rt=ai]');
    if(t){
      $$('.rt').forEach(x=>x.classList.toggle('on',x===t));
      $$('.rbody').forEach(b=>b.classList.toggle('on',b.id==='rb-'+t.dataset.rt));
    }
    if(prev.wasClosed) app.classList.add('no-right');
  }else{
    app.classList.add('no-right');
  }
  syncPaneBtns();
}
const isBlank=id=>String(id).startsWith('blank:');
let blankN=0;
function newBlankTab(){
  blankN++;
  const id='blank:'+blankN;
  openTabs.push(id);
  openPage(id);
}
function syncTreeActiveHighlight(){
  const root=$('#tree');
  if(!root||!root.children.length){ renderTree(); return; }
  root.querySelectorAll('.ti.on').forEach(el=>el.classList.remove('on'));
  if(active){
    root.querySelectorAll('.ti[data-tree-id]').forEach(el=>{
      if(el.dataset.treeId===active) el.classList.add('on');
    });
  }
}
/* opts.replace: aktif sekmenin içeriğini değiştir (Obsidian tıklama) · opts.newTab: her zaman yeni sekme (orta tık) */
function openPage(id,forceTab=false,opts={}){
  if(isAI(id)&&!ai[id])return;
  if(active!==id) saveMainScroll();
  const p=pages[id];
  if(!forceTab&&!isBlank(active)&&!openTabs.includes(id)&&((p&&p.ext&&SIDE_EXT.includes(p.ext))||(String(id).startsWith('note:')&&isSideDoc(id)))){
    openRightViewer(p?p.rel:id.slice(5),p?p.t:'');
    return;
  }
  if(!openTabs.includes(id)){
    const ai_=openTabs.indexOf(active);
    const activeGrp=tabGroupMap[active]||null;
    const canReplace=(opts.replace||isBlank(active))&&(!opts.newTab||isBlank(active))&&ai_!==-1&&!isAI(active)&&active!=='kasalar'&&!isAI(id);
    if(canReplace){
      const oldActive=openTabs[ai_];
      openTabs[ai_]=id;
      if(activeGrp&&id!=='kasalar'){ delete tabGroupMap[oldActive]; tabGroupMap[id]=activeGrp; }
      else if(oldActive) delete tabGroupMap[oldActive];
    }else if(opts.newTab&&ai_!==-1){
      openTabs.splice(ai_+1,0,id);
      if(activeGrp&&id!=='kasalar') tabGroupMap[id]=activeGrp;
    }else{
      openTabs.push(id);
    }
    if(opts.groupId&&id!=='kasalar'&&getTabGroup(opts.groupId)) tabGroupMap[id]=opts.groupId;
    pruneUnlockedNotes();
  }else if(isBlank(active)&&!isBlank(id)&&active!==id){
    const bi=openTabs.indexOf(active);
    const blankGrp=tabGroupMap[active]||null;
    if(bi!==-1){
      delete tabGroupMap[active];
      openTabs.splice(bi,1);
    }
    if(blankGrp&&id!=='kasalar'&&getTabGroup(blankGrp)){
      tabGroupMap[id]=blankGrp;
      normalizeTabGroupsOrder();
      syncTabGroupsStore({immediate:true});
    }
  }
  const targetGrp=getGroupOfTab(id);
  if(targetGrp&&targetGrp.collapsed) targetGrp.collapsed=false;
  active=id;
  let kasaChanged=false;
  if(p&&p.kasa&&currentKasa!=='all'&&currentKasa!==p.kasa){
    currentKasa=p.kasa;
    renderKasaFilterSelect();
    rebuildTreeAndSources();
    kasaChanged=true;
  }
  if(id==='kasalar'&&curMode!=='kasalar') layoutMode('kasalar');
  else if(isAI(id)&&curMode!=='ai') layoutMode('ai');
  else if(id==='cal'){
    if(curMode!=='plan') layoutMode('plan');
    else{
      app.classList.add('no-left','no-right');
      $$('.rbtn[data-mode]').forEach(b=>b.classList.toggle('on',b.dataset.mode==='plan'));
      syncPaneBtns();
    }
  }
  else if(id==='studychat'){const ss=getStudySess();if(ss)ss.unread=false;if(curMode!=='study') layoutMode('study');}
  else if(id!=='kasalar'&&id!=='studychat'&&id!=='cal'&&!isAI(id)&&curMode!=='write') layoutMode('write');
  syncPdfSlotsWithTabs();
  renderTabs();
  if(kasaChanged) renderTree(); else syncTreeActiveHighlight();
  if(curMode==='ai') renderSessions();
  renderMain(); updateSideAiCtx(); updateRightProps(); syncPdfFocusMode(); saveSessionTabs();
  if(typeof renderGuardBanners==='function') renderGuardBanners();
  scheduleRecordNavState();
}
let _tabWidthLocked=false, _lockedTabW=0, _tabUnlockTimer=null;
function ensureTabBarHoverListeners(){
  const t=$('#tabs');
  if(!t||t.dataset.chromeTabHooked) return;
  t.dataset.chromeTabHooked='1';
  t.addEventListener('mouseleave',()=>{
    if(_tabWidthLocked) unlockTabWidths(true);
  });
  window.addEventListener('resize',()=>{
    if(_tabWidthLocked) unlockTabWidths(false);
  });
}
function maybeLockTabWidthsBeforeClose(){
  const t=$('#tabs');
  if(!t||openTabs.length<=1) return;
  if(!t.matches(':hover')) return;
  const firstTab=t.querySelector('.tab');
  if(!firstTab) return;
  const w=_tabWidthLocked&&_lockedTabW>0?_lockedTabW:firstTab.getBoundingClientRect().width;
  if(!w||w<=0) return;
  if(_tabUnlockTimer){ clearTimeout(_tabUnlockTimer); _tabUnlockTimer=null; }
  _tabWidthLocked=true;
  _lockedTabW=w;
  t.classList.add('width-locked');
  t.style.setProperty('--tab-lock-w',w.toFixed(2)+'px');
}
function unlockTabWidths(animate){
  const t=$('#tabs');
  if(!_tabWidthLocked){
    if(t){ t.classList.remove('width-locked'); t.style.removeProperty('--tab-lock-w'); }
    return;
  }
  const oldW=_lockedTabW;
  _tabWidthLocked=false;
  _lockedTabW=0;
  if(!t) return;
  if(_tabUnlockTimer){ clearTimeout(_tabUnlockTimer); _tabUnlockTimer=null; }
  const tabs=[...t.querySelectorAll('.tab')];
  t.classList.remove('width-locked');
  t.style.removeProperty('--tab-lock-w');
  if(!animate||!tabs.length||oldW<=0) return;
  const targetW=tabs[0].getBoundingClientRect().width;
  if(Math.abs(targetW-oldW)<1) return;
  tabs.forEach(el=>{
    el.style.transition='none';
    el.style.flex=`0 0 ${oldW.toFixed(2)}px`;
    el.style.maxWidth=`${oldW.toFixed(2)}px`;
  });
  void t.offsetWidth;
  tabs.forEach(el=>{
    el.style.transition='flex-basis .18s cubic-bezier(.2,0,0,1), max-width .18s cubic-bezier(.2,0,0,1)';
    el.style.flex=`0 0 ${targetW.toFixed(2)}px`;
    el.style.maxWidth=`${targetW.toFixed(2)}px`;
  });
  _tabUnlockTimer=setTimeout(()=>{
    tabs.forEach(el=>{
      el.style.transition='';
      el.style.flex='';
      el.style.maxWidth='';
    });
    _tabUnlockTimer=null;
  },195);
}
const TAB_DOCK_WIN_ID='w_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,6);
const tabDockBC=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('agydesk_tab_dock'):null;
const otherWinRects=new Map();
function getTabBarScreenRect(){
  const t=$('#tabs');
  if(!t) return null;
  const r=t.getBoundingClientRect();
  const sx=typeof window.screenX==='number'?window.screenX:0;
  const sy=typeof window.screenY==='number'?window.screenY:0;
  return { left:sx+r.left, top:sy+r.top, right:sx+r.right, bottom:sy+r.bottom };
}
function acceptDockedTab(payload){
  if(!payload||!payload.tabId) return;
  const id=payload.tabId;
  if(payload.aiData&&isAI(id)){
    const num=parseInt(id.slice(2),10);
    if(Number.isFinite(num)&&num>aiN) aiN=num;
    ai[id]=payload.aiData;
  }
  const t=$('#tabs');
  let insertIdx=openTabs.length;
  if(t&&Number.isFinite(payload.dropScreenX)){
    const sx=typeof window.screenX==='number'?window.screenX:0;
    const localX=payload.dropScreenX-sx;
    const els=[...t.querySelectorAll('.tab')];
    for(let i=0;i<els.length;i++){
      const r=els[i].getBoundingClientRect();
      if(localX<r.left+r.width/2){ const oi=openTabs.indexOf(els[i].dataset.tabId); insertIdx=oi!==-1?oi:i; break; }
    }
  }
  const existingIdx=openTabs.indexOf(id);
  if(existingIdx!==-1){
    openTabs.splice(existingIdx,1);
    if(existingIdx<insertIdx) insertIdx=Math.max(0,insertIdx-1);
  }
  openTabs.splice(Math.min(insertIdx,openTabs.length),0,id);
  openPage(id,true);
  try{ window.focus(); }catch(e){}
}
function dockTabToWindow(id,targetWinId,dropScreenX){
  if(!id||!tabDockBC) return false;
  if(active===id) saveMainScroll();
  if(typeof flushNotionSave==='function'&&active===id) flushNotionSave();
  const idx=openTabs.indexOf(id);
  const payload={tabId:id,dropScreenX,fromWin:TAB_DOCK_WIN_ID};
  if(isAI(id)&&ai[id]) payload.aiData=ai[id];
  tabDockBC.postMessage({type:'dock-drop',target:targetWinId,payload});
  openTabs=openTabs.filter(t=>t!==id);
  delete tabGroupMap[id];
  normalizeTabGroupsOrder();
  removePdfSlot(id);
  if(id.startsWith('note:')&&/\.(pptx?|ppsx)$/i.test(id)) evictPptxPdf(id.slice(5));
  if(!openTabs.length){
    try{ sessionStorage.removeItem(TAB_STORE_KEY); sessionStorage.removeItem('agy_detached_win'); }catch(e){}
    winAct('close',true);
    return true;
  }
  if(active===id) active=pickFallbackActiveTab(idx);
  if(active==='kasalar') layoutMode('kasalar');
  else if(isAI(active)) layoutMode('ai');
  else if(active==='cal') layoutMode('plan');
  else if(active==='studychat') layoutMode('study');
  else layoutMode('write');
  renderTabs();
  syncTreeActiveHighlight();
  renderSessions();
  renderMain();
  updateSideAiCtx();
  updateRightProps();
  syncPdfFocusMode();
  saveSessionTabs();
  scheduleRecordNavState();
  return true;
}
if(tabDockBC){
  tabDockBC.onmessage=e=>{
    const msg=e.data;
    if(!msg||typeof msg!=='object') return;
    if(msg.type==='ping-rects'&&msg.from!==TAB_DOCK_WIN_ID){
      const tb=getTabBarScreenRect();
      if(tb) tabDockBC.postMessage({type:'rect',winId:TAB_DOCK_WIN_ID,isDetached:!!window.__IS_DETACHED_WIN,tabBar:tb,ts:Date.now()});
    }else if(msg.type==='rect'&&msg.winId!==TAB_DOCK_WIN_ID){
      otherWinRects.set(msg.winId,{isDetached:msg.isDetached,tabBar:msg.tabBar,ts:msg.ts});
    }else if(msg.type==='dock-hover'){
      const t=$('#tabs');
      if(!t) return;
      if(msg.target===TAB_DOCK_WIN_ID&&msg.active) t.classList.add('tab-dock-target');
      else t.classList.remove('tab-dock-target');
    }else if(msg.type==='dock-drop'&&msg.target===TAB_DOCK_WIN_ID){
      const t=$('#tabs');
      if(t) t.classList.remove('tab-dock-target');
      acceptDockedTab(msg.payload);
    }else if(msg.type==='win-closed'&&msg.winId){
      otherWinRects.delete(msg.winId);
    }else if(msg.type==='tab-groups-sync'&&msg.from!==TAB_DOCK_WIN_ID){
      renderTabs();
    }
  };
  window.addEventListener('beforeunload',()=>{
    try{ tabDockBC.postMessage({type:'win-closed',winId:TAB_DOCK_WIN_ID}); }catch(e){}
  });
}

function detachTabToWindow(id,screenX,screenY){
  if(!id||openTabs.length<=1) return;
  if(active===id) saveMainScroll();
  if(typeof flushNotionSave==='function'&&active===id) flushNotionSave();
  const idx=openTabs.indexOf(id);
  const token=Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  try{
    const handoff={tabId:id,currentSpace,currentKasa};
    if(isAI(id)&&ai[id]) handoff.aiData=ai[id];
    localStorage.setItem('agy_detach_'+token,JSON.stringify(handoff));
  }catch(e){}
  openTabs=openTabs.filter(t=>t!==id);
  delete tabGroupMap[id];
  normalizeTabGroupsOrder();
  if(!openTabs.length) openTabs=['kasalar'];
  if(active===id) active=pickFallbackActiveTab(idx);
  if(active==='kasalar') layoutMode('kasalar');
  else if(isAI(active)) layoutMode('ai');
  else if(active==='cal') layoutMode('plan');
  else if(active==='studychat') layoutMode('study');
  else layoutMode('write');
  removePdfSlot(id);
  if(id.startsWith('note:')&&/\.(pptx?|ppsx)$/i.test(id)) evictPptxPdf(id.slice(5));
  renderTabs();
  syncTreeActiveHighlight();
  renderSessions();
  renderMain();
  updateSideAiCtx();
  updateRightProps();
  syncPdfFocusMode();
  saveSessionTabs();
  scheduleRecordNavState();
  const dpr=window.devicePixelRatio||1;
  const winW=Math.round(Math.min(window.outerWidth||1180,1240)*dpr);
  const winH=Math.round(Math.min(window.outerHeight||780,820)*dpr);
  const baseX=Number.isFinite(screenX)?(screenX-180):((window.screenX||120)+40);
  const baseY=Number.isFinite(screenY)?(screenY-24):((window.screenY||80)+40);
  const winX=Math.round(baseX*dpr);
  const winY=Math.round(baseY*dpr);
  if(window.ipc&&typeof window.ipc.postMessage==='function'){
    window.ipc.postMessage('detach:'+JSON.stringify({tab:id,token,x:winX,y:winY,w:winW,h:winH,phys:true}));
  }else{
    const u=`${window.location.pathname}?detach_tab=${encodeURIComponent(id)}&detach_token=${encodeURIComponent(token)}`;
    window.open(u,'_blank',`width=${Math.round(winW/dpr)},height=${Math.round(winH/dpr)},left=${Math.round(baseX)},top=${Math.round(baseY)}`);
  }
}
function closeTab(id,opts={}){
  if(!opts.skipWidthLock) maybeLockTabWidthsBeforeClose();
  if(active===id) saveMainScroll();
  const idx=openTabs.indexOf(id);
  const closedGroupId=tabGroupMap[id]||null;
  const pgTitle=(typeof pg==='function'?pg(id).t:id);
  const closingAi=isAI(id);
  const aiSnap=closingAi&&ai[id]?{...ai[id],running:false}:null;
  openTabs=openTabs.filter(t=>t!==id);
  delete tabGroupMap[id];
  normalizeTabGroupsOrder();
  unlockedNotes.delete(id);
  pruneUnlockedNotes();
  noteDomCache.delete(id);
  if(noteCache[id]&&noteCache[id]._blobUrl){
    try{ URL.revokeObjectURL(noteCache[id]._blobUrl); }catch(_){}
    delete noteCache[id]._blobUrl;
  }
  if(closingAi&&ai[id]&&!hasChatActivity(ai[id])&&!ai[id].running&&!ai[id].pending){
    // Boş taslak oturumu bellekten temizle; kayıtlı sohbetlere ASLA dokunma!
    delete ai[id];
  }
  if(!openTabs.length)openTabs=[window.__IS_MD_READER?'reader_empty':'kasalar'];
  if(active===id)active=pickFallbackActiveTab(idx);
  if(active==='reader_empty'){}
  else if(active==='kasalar') layoutMode('kasalar');
  else if(isAI(active)) layoutMode('ai');
  else if(active==='cal') layoutMode('plan');
  else if(active==='studychat') layoutMode('study');
  else if(curMode==='ai') layoutMode('write');
  removePdfSlot(id);
  if(id.startsWith('note:')&&/\.(pptx?|ppsx)$/i.test(id)) evictPptxPdf(id.slice(5));
  if(!opts.silentUndo&&idx!==-1&&id!=='kasalar'&&!isBlank(id)&&(!closingAi||hasChatActivity(aiSnap))){
    CLOSED_TABS.push({id,idx,aiSnap:closingAi?aiSnap:null});
    if(CLOSED_TABS.length>30) CLOSED_TABS.shift();
    saveClosedTabs();
    pushAppUndo({
      label:`"${pgTitle}" sekmesi`,
      undo:async()=>{
        const ci=CLOSED_TABS.findLastIndex(x=>x&&x.id===id);
        if(ci!==-1){ CLOSED_TABS.splice(ci,1); saveClosedTabs(); }
        if(closingAi&&!ai[id]&&aiSnap) ai[id]=aiSnap;
        if(!openTabs.includes(id)) openTabs.splice(Math.min(idx,openTabs.length),0,id);
        if(closedGroupId&&getTabGroup(closedGroupId)) tabGroupMap[id]=closedGroupId;
        openPage(id,true);
      },
      redo:async()=>{ closeTab(id,{silentUndo:true}); }
    });
  }
  renderTabs();syncTreeActiveHighlight();renderSessions();if(typeof renderAiDrawer==='function')renderAiDrawer();renderMain();updateSideAiCtx();updateRightProps();syncPdfFocusMode();if(closedGroupId){ const emptyClosed=!getGroupTabs(closedGroupId).length; syncTabGroupsStore({removeIds:emptyClosed?[closedGroupId]:[],immediate:true}); }saveSessionTabs();
  scheduleRecordNavState();
}
const isAI=id=>id.startsWith('ai');
pages.studychat={t:'Sohbet',i:'❖'};
pages.reader_empty={t:'Yeni Sekme',i:'📄'};
const pg=id=>isAI(id)?{t:(typeof getAiSessionTitle==='function'?getAiSessionTitle(id):(ai[id]?ai[id].title:'Yeni Sohbet')),i:'◆'}:(isBlank(id)?{t:'Yeni sekme',i:'📄'}:(pages[id]||{t:id,i:'📝'}));
let draggedTabId=null, isTabDragging=false;
function moveActiveTab(dir){
  const idx=openTabs.indexOf(active);
  if(idx===-1) return;
  const newIdx=idx+dir;
  if(newIdx<0||newIdx>=openTabs.length) return;
  const [moved]=openTabs.splice(idx,1);
  openTabs.splice(newIdx,0,moved);
  renderTabs();
  saveSessionTabs();
}
function syncWindowTitle(){
  if(typeof GCAL!=='undefined'&&GCAL.pomo&&GCAL.pomo.running&&GCAL.pomo.sec>0) return;
  if(document.title.startsWith('🔔')) return;
  const info=typeof active!=='undefined'?pg(active):null;
  const tabName=(info&&info.t?String(info.t).trim():'');
  const nextTitle=window.__IS_MD_READER
    ? ((tabName&&active!=='reader_empty')?`${tabName} — AgyDesk Reader`:'AgyDesk Reader')
    : (tabName?`AgyDesk - ${tabName}`:'AgyDesk');
  if(document.title!==nextTitle){
    document.title=nextTitle;
    try{ if(window.ipc&&typeof window.ipc.postMessage==='function') window.ipc.postMessage('title:'+nextTitle); }catch(e){}
  }
}

function closeTabGroupPopovers(){
  let closed=false;
  ['#tabCtxMenu','#tabGrpPop','#tabGrpHub'].forEach(sel=>{
    const el=$(sel);
    if(el&&el.classList.contains('show')){ el.classList.remove('show'); closed=true; }
  });
  return closed;
}
function ensureTabPopoverDismiss(){
  if(window.__tabPopDismissHooked) return;
  window.__tabPopDismissHooked=true;
  document.addEventListener('mousedown',e=>{
    const cm=$('#tabCtxMenu'), gp=$('#tabGrpPop'), gh=$('#tabGrpHub');
    if(cm&&cm.classList.contains('show')&&!cm.contains(e.target)) cm.classList.remove('show');
    if(gp&&gp.classList.contains('show')&&!gp.contains(e.target)&&!e.target.closest('.tab-grp-chip')) gp.classList.remove('show');
    if(gh&&gh.classList.contains('show')&&!gh.contains(e.target)&&!e.target.closest('.tab-grp-hub-btn')) gh.classList.remove('show');
  });
  window.addEventListener('blur',()=>closeTabGroupPopovers());
}
function tabGroupPreviewNames(tabs){
  const list=(tabs||[]).slice(0,3).map(t=>{
    try{
      const info=pg(t);
      let lbl=(info&&info.t)?String(info.t):t;
      if(lbl===t&&t.startsWith('note:')) lbl=t.slice(5).split('/').pop().replace(/\.md$/i,'');
      return lbl;
    }catch(e){ return t; }
  });
  const extra=(tabs||[]).length-list.length;
  return list.join(', ')+(extra>0?` +${extra}`:'');
}
function openTabGroupsHub(anchorEl){
  ensureTabPopoverDismiss();
  const prevHub=$('#tabGrpHub');
  if(prevHub&&prevHub.classList.contains('show')){ prevHub.classList.remove('show'); return; }
  closeTabGroupPopovers();
  let hub=prevHub;
  if(!hub){
    hub=document.createElement('div');
    hub.id='tabGrpHub';
    hub.className='tab-grp-hub';
    document.body.appendChild(hub);
  }
  const allGrps=getAllKnownGroups();
  const canCreateNew=openTabs.some(t=>t!=='kasalar'&&!tabGroupMap[t]);
  const rowsHtml=allGrps.length?allGrps.map(g=>{
    const hex=tabGroupColorHex(g.color);
    const preview=tabGroupPreviewNames(g.tabs);
    return `<div class="tgh-row ${g.isOpen?'is-open':''}" data-gid="${escAttr(g.id)}">
      <button type="button" class="tgh-main" data-hact="open" title="Bu pencerede aç / odakla">
        <span class="tgh-dot" style="background:${hex}"></span>
        <span class="tgh-info">
          <span class="tgh-top"><span class="tgh-name">${escHtml(g.title||'Grup')}</span><span class="tgh-cnt">${g.tabs.length}</span>${g.isOpen?'<span class="tgh-tag">Açık</span>':''}</span>
          <span class="tgh-sub">${escHtml(preview)}</span>
        </span>
      </button>
      <div class="tgh-btns">
        <button type="button" class="tgh-ib" data-hact="newwin" title="Grubu yeni pencerede aç">↗</button>
        ${g.isOpen?`<button type="button" class="tgh-ib" data-hact="hide" title="Grubu kapat (kayıtlı kalır)">⊟</button>`:''}
        <button type="button" class="tgh-ib danger" data-hact="del" title="Grubu sil">✕</button>
      </div>
    </div>`;
  }).join(''):`<div class="tgh-empty">Henüz sekme grubun yok.<br>Bir sekmeye sağ tıklayıp <b>Yeni gruba ekle</b> diyebilirsin.</div>`;
  hub.innerHTML=`
    <div class="tgh-head">
      <span class="tgh-htitle">Sekme Grupları</span>
      ${canCreateNew?`<button type="button" class="tgh-new" id="tghNewBtn">＋ Yeni Grup</button>`:''}
    </div>
    <div class="tgh-list">${rowsHtml}</div>`;
  const newBtn=hub.querySelector('#tghNewBtn');
  if(newBtn){
    newBtn.onclick=e=>{
      e.stopPropagation();
      closeTabGroupPopovers();
      const seed=(active&&active!=='kasalar'&&!tabGroupMap[active])?active:openTabs.find(t=>t!=='kasalar'&&!tabGroupMap[t]);
      if(!seed) return;
      const g=createTabGroup([seed],{title:''});
      if(g){
        const chip=document.querySelector(`.tab-grp-chip[data-group-id="${g.id}"]`);
        if(chip) openTabGroupEditor(g.id,chip);
      }
    };
  }
  hub.querySelectorAll('.tgh-row').forEach(row=>{
    const gid=row.dataset.gid;
    row.querySelectorAll('[data-hact]').forEach(btn=>{
      btn.onclick=e=>{
        e.stopPropagation();
        const act=btn.dataset.hact;
        closeTabGroupPopovers();
        if(act==='open') openSavedGroupInCurrentWindow(gid);
        else if(act==='newwin') openGroupInNewWindow(gid,e.screenX,e.screenY);
        else if(act==='hide') hideTabGroupToHub(gid);
        else if(act==='del') closeTabGroup(gid);
      };
    });
  });
  hub.classList.add('show');
  const ar=anchorEl?anchorEl.getBoundingClientRect():{left:12,bottom:40};
  const hw=hub.offsetWidth||286, hh=hub.offsetHeight||220;
  const x=Math.max(8,Math.min(ar.left,window.innerWidth-hw-8));
  const y=Math.max(8,Math.min(ar.bottom+6,window.innerHeight-hh-8));
  hub.style.left=x+'px';
  hub.style.top=y+'px';
}
function openTabContextMenu(ev,tabId){
  ensureTabPopoverDismiss();
  closeTabGroupPopovers();
  let menu=$('#tabCtxMenu');
  if(!menu){
    menu=document.createElement('div');
    menu.id='tabCtxMenu';
    menu.className='tab-ctx-menu';
    document.body.appendChild(menu);
  }
  const curGrp=getGroupOfTab(tabId);
  const canGroup=tabId!=='kasalar';
  const otherGroups=getAllKnownGroups().filter(g=>!curGrp||g.id!==curGrp.id);
  const visTabs=getVisibleTabs();
  const rows=[];
  if(canGroup){
    rows.push(`<button type="button" class="tcm-it" data-act="new-grp"><span class="tcm-ic">＋</span><span>Yeni gruba ekle</span></button>`);
    if(otherGroups.length){
      rows.push(`<div class="tcm-lbl">Gruba ekle</div>`);
      otherGroups.forEach(g=>{
        const hex=tabGroupColorHex(g.color);
        rows.push(`<button type="button" class="tcm-it" data-act="add-grp" data-gid="${escAttr(g.id)}"><span class="tcm-dot" style="background:${hex}"></span><span class="tcm-txt">${escHtml(g.title||'Grup')}</span><span class="tcm-cnt">${g.tabs.length}</span></button>`);
      });
    }
    if(curGrp){
      rows.push(`<button type="button" class="tcm-it" data-act="edit-grp" data-gid="${escAttr(curGrp.id)}"><span class="tcm-ic">✎</span><span>Grubu düzenle…</span></button>`);
      rows.push(`<button type="button" class="tcm-it" data-act="grp-newwin" data-gid="${escAttr(curGrp.id)}"><span class="tcm-ic">↗</span><span>Grubu yeni pencerede aç</span></button>`);
      rows.push(`<button type="button" class="tcm-it" data-act="rm-grp"><span class="tcm-ic">⊖</span><span>Gruptan çıkar</span></button>`);
    }
    rows.push(`<div class="tcm-sep"></div>`);
  }
  if(openTabs.length>1){
    rows.push(`<button type="button" class="tcm-it" data-act="detach"><span class="tcm-ic">↗</span><span>Sekmeyi yeni pencereye ayır</span></button>`);
  }
  rows.push(`<button type="button" class="tcm-it" data-act="close"><span class="tcm-ic">✕</span><span>Sekmeyi kapat</span><span class="tcm-k">Ctrl+W</span></button>`);
  if(visTabs.filter(t=>t!==tabId&&t!=='kasalar').length>0){
    rows.push(`<button type="button" class="tcm-it" data-act="close-others"><span class="tcm-ic">⊘</span><span>Diğer sekmeleri kapat</span></button>`);
  }
  menu.innerHTML=rows.join('');
  menu.querySelectorAll('.tcm-it').forEach(btn=>{
    btn.onclick=e=>{
      e.stopPropagation();
      const act=btn.dataset.act;
      const gid=btn.dataset.gid;
      closeTabGroupPopovers();
      if(act==='new-grp'){
        const g=createTabGroup([tabId],{title:''});
        if(g){
          const chip=document.querySelector(`.tab-grp-chip[data-group-id="${g.id}"]`);
          if(chip) openTabGroupEditor(g.id,chip);
        }
      }else if(act==='add-grp'&&gid){
        addTabToGroup(tabId,gid);
      }else if(act==='edit-grp'&&gid){
        const chip=document.querySelector(`.tab-grp-chip[data-group-id="${gid}"]`);
        if(chip) openTabGroupEditor(gid,chip);
      }else if(act==='grp-newwin'&&gid){
        openGroupInNewWindow(gid,ev.screenX,ev.screenY);
      }else if(act==='rm-grp'){
        removeTabFromGroup(tabId);
      }else if(act==='detach'){
        detachTabToWindow(tabId,ev.screenX,ev.screenY);
      }else if(act==='close'){
        closeTab(tabId);
      }else if(act==='close-others'){
        const toClose=getVisibleTabs().filter(t=>t!==tabId&&t!=='kasalar');
        toClose.forEach(t=>closeTab(t,{skipWidthLock:true}));
      }
    };
  });
  menu.classList.add('show');
  menu.style.left='-9999px';
  menu.style.top='-9999px';
  const mw=menu.offsetWidth||228, mh=menu.offsetHeight||220;
  const x=Math.max(8,Math.min(ev.clientX,window.innerWidth-mw-8));
  const y=Math.max(8,Math.min(ev.clientY,window.innerHeight-mh-8));
  menu.style.left=x+'px';
  menu.style.top=y+'px';
}
function openTabGroupEditor(gid,anchorEl){
  const g=getTabGroup(gid);
  if(!g) return;
  ensureTabPopoverDismiss();
  closeTabGroupPopovers();
  let pop=$('#tabGrpPop');
  if(!pop){
    pop=document.createElement('div');
    pop.id='tabGrpPop';
    pop.className='tab-grp-pop';
    document.body.appendChild(pop);
  }
  const colorBtns=TAB_GROUP_COLORS.map(c=>`
    <button type="button" class="tgp-col ${g.color===c.id?'on':''}" data-col="${c.id}" title="${c.name}" style="--c:${c.hex}"></button>
  `).join('');
  const buildTabPickerHtml=()=>{
    const candidates=openTabs.filter(t=>t!=='kasalar');
    if(candidates.length<=1) return '';
    const items=candidates.map(t=>{
      const inG=tabGroupMap[t]===gid;
      const otherG=(!inG&&tabGroupMap[t])?getTabGroup(tabGroupMap[t]):null;
      const info=pg(t);
      return `<label class="tgp-pick-it ${inG?'on':''}" data-tid="${escAttr(t)}">
        <input type="checkbox" ${inG?'checked':''}>
        <span class="tgp-pick-t">${escHtml(info.t||t)}</span>
        ${otherG?`<span class="tgp-pick-dot" style="background:${tabGroupColorHex(otherG.color)}" title="${escAttr(otherG.title||'Grup')}"></span>`:''}
      </label>`;
    }).join('');
    return `<div class="tgp-sep"></div><div class="tgp-plbl">Gruptaki sekmeler</div><div class="tgp-pick">${items}</div>`;
  };
  pop.innerHTML=`
    <input type="text" class="tgp-in" id="tgpNameIn" placeholder="Bu gruba ad ver…" value="${escAttr(g.title||'')}" maxlength="40">
    <div class="tgp-colors">${colorBtns}</div>
    ${buildTabPickerHtml()}
    <div class="tgp-sep"></div>
    <button type="button" class="tgp-act" data-gact="newwin"><span class="tgp-ic">↗</span><span>Yeni pencerede aç</span></button>
    <button type="button" class="tgp-act" data-gact="hide"><span class="tgp-ic">⊟</span><span>Grubu kapat</span></button>
    <button type="button" class="tgp-act" data-gact="toggle"><span class="tgp-ic">${g.collapsed?'▸':'▾'}</span><span>${g.collapsed?'Grubu genişlet':'Grubu daralt'}</span></button>
    <button type="button" class="tgp-act" data-gact="new-tab"><span class="tgp-ic">＋</span><span>Gruba yeni boş sekme ekle</span></button>
    <button type="button" class="tgp-act" data-gact="ungroup"><span class="tgp-ic">⊘</span><span>Grubu çöz</span></button>
    <button type="button" class="tgp-act danger" data-gact="close"><span class="tgp-ic">✕</span><span>Grubu sil</span></button>`;
  const inp=pop.querySelector('#tgpNameIn');
  let nameTimer=null;
  const commitName=()=>{
    g.title=inp.value;
    g.autoSession=false;
    syncTabGroupsStore({immediate:true});
    saveSessionTabs();
  };
  inp.oninput=()=>{
    g.title=inp.value;
    g.autoSession=false;
    const chip=document.querySelector(`.tab-grp-chip[data-group-id="${gid}"]`);
    if(chip){
      const lbl=chip.querySelector('.tgc-lbl');
      const hasTxt=Boolean((g.title||'').trim());
      if(lbl) lbl.textContent=hasTxt?g.title.trim():'';
      chip.classList.toggle('no-title',!hasTxt);
    }
    clearTimeout(nameTimer);
    nameTimer=setTimeout(commitName,200);
  };
  inp.onblur=()=>{ clearTimeout(nameTimer); commitName(); };
  inp.onkeydown=e=>{
    if(e.key==='Enter'){ e.preventDefault(); clearTimeout(nameTimer); commitName(); closeTabGroupPopovers(); }
    else if(e.key==='Escape'){ e.preventDefault(); clearTimeout(nameTimer); commitName(); closeTabGroupPopovers(); }
  };
  pop.querySelectorAll('.tgp-col').forEach(btn=>{
    btn.onclick=e=>{
      e.stopPropagation();
      const cid=btn.dataset.col;
      g.color=cid;
      g.autoSession=false;
      pop.querySelectorAll('.tgp-col').forEach(x=>x.classList.toggle('on',x===btn));
      const hex=tabGroupColorHex(cid);
      const chip=document.querySelector(`.tab-grp-chip[data-group-id="${gid}"]`);
      if(chip) chip.style.setProperty('--grp-c',hex);
      document.querySelectorAll(`.tab[data-group-id="${gid}"]`).forEach(el=>el.style.setProperty('--grp-c',hex));
      syncTabGroupsStore({immediate:true});
      saveSessionTabs();
    };
  });
  pop.querySelectorAll('.tgp-pick-it input').forEach(cb=>{
    cb.onchange=e=>{
      e.stopPropagation();
      const row=cb.closest('.tgp-pick-it');
      const tid=row?row.dataset.tid:'';
      if(!tid) return;
      if(cb.checked){
        addTabToGroup(tid,gid);
        row.classList.add('on');
        const dot=row.querySelector('.tgp-pick-dot'); if(dot) dot.remove();
      }else{
        const curMembers=getGroupTabs(gid);
        if(curMembers.length<=1){
          cb.checked=true;
          return;
        }
        removeTabFromGroup(tid);
        row.classList.remove('on');
      }
    };
  });
  pop.querySelectorAll('.tgp-act').forEach(btn=>{
    btn.onclick=e=>{
      e.stopPropagation();
      const act=btn.dataset.gact;
      clearTimeout(nameTimer);
      closeTabGroupPopovers();
      if(act==='newwin') openGroupInNewWindow(gid,e.screenX,e.screenY);
      else if(act==='hide') hideTabGroupToHub(gid);
      else if(act==='toggle') toggleTabGroupCollapse(gid);
      else if(act==='new-tab'){
        if(g.collapsed) g.collapsed=false;
        blankN++;
        const bid='blank:'+blankN;
        openTabs.push(bid);
        tabGroupMap[bid]=gid;
        normalizeTabGroupsOrder();
        openPage(bid,true);
      }else if(act==='ungroup') ungroupTabGroup(gid);
      else if(act==='close') closeTabGroup(gid);
    };
  });
  pop.classList.add('show');
  const ar=anchorEl?anchorEl.getBoundingClientRect():{left:80,bottom:40};
  const pw=pop.offsetWidth||252, ph=pop.offsetHeight||280;
  const x=Math.max(8,Math.min(ar.left,window.innerWidth-pw-8));
  const y=Math.max(8,Math.min(ar.bottom+6,window.innerHeight-ph-8));
  pop.style.left=x+'px';
  pop.style.top=y+'px';
  setTimeout(()=>{ inp.focus(); inp.select(); },20);
}

function refreshTabGroupEnds(container){
  if(!container) return;
  const tabs=[...container.querySelectorAll('.tab')];
  tabs.forEach(el=>{
    el.classList.remove('grp-end');
    if(!el.classList.contains('in-group')) return;
    const nx=el.nextElementSibling;
    if(!nx||!nx.classList.contains('tab')||!nx.classList.contains('in-group')||nx.dataset.groupId!==el.dataset.groupId){
      el.classList.add('grp-end');
    }
  });
}
function renderTabs(){
  syncWindowTitle();
  ensureTabBarHoverListeners();
  normalizeTabGroupsOrder();
  const t=$('#tabs'); t.innerHTML='';
  if(_tabWidthLocked&&_lockedTabW>0){
    t.classList.add('width-locked');
    t.style.setProperty('--tab-lock-w',_lockedTabW.toFixed(2)+'px');
  }else{
    t.classList.remove('width-locked');
    t.style.removeProperty('--tab-lock-w');
  }
  t.ondragover=null;
  t.ondrop=null;
  // Sol üstte 24×24 canlı renk-mozaik ⊞ Sekme Grupları butonu (4 kare gerçek grup renkleriyle dolar, sıfır yatay şişkinlik)
  const allGrps=getAllKnownGroups();
  if(allGrps.length||openTabs.some(x=>x!=='kasalar')){
    const hubBtn=document.createElement('button');
    hubBtn.type='button';
    hubBtn.className='tab-grp-hub-btn'+(allGrps.length?' has-grps':'');
    const grpNames=allGrps.slice(0,5).map(g=>String(g.title||'Adsız').trim()||'Adsız').join(', ');
    hubBtn.title=allGrps.length?`Sekme Grupları (${allGrps.length}): ${grpNames}${allGrps.length>5?'…':''} · Tıkla: Yönet`:'Sekme Grupları · Yeni grup oluştur';
    const cells=[[1.5,1.5],[9,1.5],[1.5,9],[9,9]];
    const mosaicRects=cells.map(([x,y],i)=>{
      if(!allGrps.length){
        return `<rect x="${x}" y="${y}" width="5.5" height="5.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.45"/>`;
      }
      const g=allGrps[i];
      return g
        ? `<rect x="${x}" y="${y}" width="5.5" height="5.5" rx="1.6" fill="${tabGroupColorHex(g.color)}"/>`
        : `<rect x="${x}" y="${y}" width="5.5" height="5.5" rx="1.6" fill="currentColor" opacity="0.22"/>`;
    }).join('');
    const overflowBadge=allGrps.length>4?`<span class="tghb-badge">${allGrps.length}</span>`:'';
    hubBtn.innerHTML=`<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">${mosaicRects}</svg>${overflowBadge}`;
    hubBtn.onclick=e=>{
      e.stopPropagation();
      openTabGroupsHub(hubBtn);
    };
    t.appendChild(hubBtn);
  }
  const visTabs=getVisibleTabs();
  const renderedGroups=new Set();
  openTabs.forEach((id)=>{
    const gid=tabGroupMap[id]||null;
    const grp=gid?getTabGroup(gid):null;
    if(grp&&!renderedGroups.has(grp.id)){
      renderedGroups.add(grp.id);
      const gTabs=getGroupTabs(grp.id);
      const hex=tabGroupColorHex(grp.color);
      const chip=document.createElement('div');
      const titleStr=String(grp.title||'').trim();
      chip.className='tab-grp-chip'+(grp.collapsed?' collapsed':'')+(gTabs.includes(active)?' has-active':'')+(!titleStr?' no-title':'');
      chip.dataset.groupId=grp.id;
      chip.style.setProperty('--grp-c',hex);
      chip.title=`${titleStr||'Sekme Grubu'} (${gTabs.length} sekme) · Tıkla: ${grp.collapsed?'Genişlet':'Daralt'} · Sağ tık: Düzenle · Aşağı çek: Yeni pencere`;
      chip.innerHTML=`<span class="tgc-dot"></span><span class="tgc-lbl">${escHtml(titleStr)}</span>${grp.collapsed?`<span class="tgc-cnt">${gTabs.length}</span>`:''}`;
      let chipDragged=false;
      chip.onpointerdown=e=>{
        if(e.button!==0) return;
        const pid=e.pointerId, sx=e.clientX, sy=e.clientY;
        let tearing=false, prevEl=null;
        chipDragged=false;
        const hidePrev=()=>{ if(prevEl){ prevEl.remove(); prevEl=null; } };
        const onCMove=ev=>{
          if(ev.pointerId!==pid) return;
          const dy=ev.clientY-sy, dx=ev.clientX-sx;
          if(!chipDragged&&Math.abs(dy)<8&&Math.abs(dx)<8) return;
          const tabsRect=t.getBoundingClientRect();
          const out=ev.clientY>tabsRect.bottom+32||ev.clientY<tabsRect.top-32;
          if(out){
            chipDragged=true;
            tearing=true;
            document.body.classList.add('tab-drag-no-select');
            chip.classList.add('tab-tearing');
            if(!prevEl){
              prevEl=document.createElement('div');
              prevEl.className='tab-tear-preview';
              prevEl.innerHTML=`<div class="ttp-bar"><span class="tgc-dot" style="width:9px;height:9px;border-radius:50%;background:${hex};flex-shrink:0"></span><span class="tt">${escHtml(titleStr||'Sekme Grubu')} (${gTabs.length} sekme)</span></div><div class="ttp-hint"><span class="ttp-msg">Grubu yeni pencereye ayır</span><span class="ttp-ico">↗</span></div>`;
              document.body.appendChild(prevEl);
            }
            prevEl.style.left=ev.clientX+'px';
            prevEl.style.top=ev.clientY+'px';
          }else if(tearing){
            tearing=false;
            chip.classList.remove('tab-tearing');
            hidePrev();
          }
        };
        const onCUp=ev=>{
          if(ev.pointerId!==undefined&&ev.pointerId!==pid) return;
          window.removeEventListener('pointermove',onCMove);
          window.removeEventListener('pointerup',onCUp);
          window.removeEventListener('pointercancel',onCUp);
          hidePrev();
          document.body.classList.remove('tab-drag-no-select');
          chip.classList.remove('tab-tearing');
          if(tearing){
            openGroupInNewWindow(grp.id,ev.screenX,ev.screenY);
            setTimeout(()=>{ chipDragged=false; },80);
          }
        };
        window.addEventListener('pointermove',onCMove);
        window.addEventListener('pointerup',onCUp);
        window.addEventListener('pointercancel',onCUp);
      };
      chip.onclick=e=>{
        e.stopPropagation();
        if(chipDragged) return;
        closeTabGroupPopovers();
        toggleTabGroupCollapse(grp.id);
      };
      chip.oncontextmenu=e=>{
        e.preventDefault();
        e.stopPropagation();
        openTabGroupEditor(grp.id,chip);
      };
      t.appendChild(chip);
    }
    if(grp&&grp.collapsed) return;
    const visIdx=visTabs.indexOf(id);
    const d=document.createElement('div');
    d.className='tab'+(id===active?' on':'')+(grp?' in-group':'');
    d.draggable=false;
    d.dataset.tabId=id;
    if(grp){
      d.dataset.groupId=grp.id;
      d.style.setProperty('--grp-c',tabGroupColorHex(grp.color));
    }
    const s=isAI(id)?ai[id]:(id==='studychat'?getStudySess():null);
    const info=pg(id);
    const shortcutHint=visIdx>=0?(visIdx<8?` (Ctrl+${visIdx+1})`:(visIdx===visTabs.length-1?' (Ctrl+9)':'')):'';
    d.title=info.t+shortcutHint+' · Sağ tık: Grupla · Sürükle: Sırala / Yeni pencereye ayır';
    let calBadge='';
    if(id==='cal'&&typeof GCAL!=='undefined'){
      if(GCAL.pomo&&GCAL.pomo.running){
        calBadge=`<span class="acal-tab-pill pomo" id="acalTabPomo">⏱ ${gcalPad(Math.floor(GCAL.pomo.sec/60))}:${gcalPad(GCAL.pomo.sec%60)}</span>`;
      }else if(typeof calEvents!=='undefined'&&calEvents.length){
        const todayIso=gcalTodayISO();
        const nx=calEvents.filter(e=>!e.done&&e.kind==='exam'&&gcalDiffDays(e.date,todayIso)>=0).sort((a,b)=>a.date.localeCompare(b.date))[0];
        if(nx){ const df=gcalDiffDays(nx.date,todayIso); calBadge=`<span class="acal-tab-pill exam" title="Yaklaşan Sınav: ${nx.title}">${df===0?'BUGÜN':'🔥 '+df+'g'}</span>`; }
      }
    }
    const stateBadge=s?(s.running?'<span class="spin"></span>':(s.pending?'<span class="udot" style="background:var(--cu)"></span>':(s.unread?'<span class="udot"></span>':''))):'';
    const badge=s?(isAI(id)?`<span class="md ${s.mode}" title="${MODES[s.mode].n}"></span>`:'')+stateBadge:calBadge;
    const tabFt=String(id||'').startsWith('note:')?fileTypeKey((info&&info.rel)||id):'';
    const tabIcHtml=tabFt?fileTypeSvg(tabFt,false):svgIcon(info.i);
    d.innerHTML=`<span class="tic">${tabIcHtml}</span><span class="tt">${info.t}</span>${badge}<span class="x" data-x="${id}" title="Sekmeyi kapat (Ctrl+W)">✕</span>`;
    d.oncontextmenu=e=>{
      e.preventDefault();
      e.stopPropagation();
      openTabContextMenu(e,id);
    };
    d.onpointerdown=e=>{
      if(e.button!==0||e.target.closest('.x')) return;
      const pointerId=e.pointerId;
      const startX=e.clientX, startY=e.clientY;
      let dragBaseX=e.clientX;
      let dragging=false, tearOut=false, dockTargetWinId=null, previewEl=null, hoverChipGid=null;
      const clearChipHover=()=>{
        t.querySelectorAll('.tab-grp-chip.drop-hot').forEach(el=>el.classList.remove('drop-hot'));
        hoverChipGid=null;
      };
      const showPreview=(cx,cy,dockWinId)=>{
        if(!previewEl){
          previewEl=document.createElement('div');
          previewEl.id='tabTearPreview';
          previewEl.className='tab-tear-preview';
          previewEl.innerHTML=`<div class="ttp-bar"><span class="tic">${tabIcHtml}</span><span class="tt">${escHtml(info.t)}</span></div><div class="ttp-hint"><span class="ttp-msg">Yeni pencereye ayır</span><span class="ttp-ico">↗</span></div>`;
          document.body.appendChild(previewEl);
        }
        previewEl.classList.toggle('dock-ready',Boolean(dockWinId));
        const msgEl=previewEl.querySelector('.ttp-msg');
        const icoEl=previewEl.querySelector('.ttp-ico');
        if(msgEl) msgEl.textContent=dockWinId?'Bu pencereye birleştir':(openTabs.length>1?'Yeni pencereye ayır':'Tek başına pencere');
        if(icoEl) icoEl.textContent=dockWinId?'↙':(openTabs.length>1?'↗':'▢');
        previewEl.style.left=cx+'px';
        previewEl.style.top=cy+'px';
      };
      const hidePreview=()=>{
        if(previewEl){ previewEl.remove(); previewEl=null; }
      };
      const setDockHover=(nextWinId)=>{
        if(dockTargetWinId&&dockTargetWinId!==nextWinId&&tabDockBC){
          tabDockBC.postMessage({type:'dock-hover',target:dockTargetWinId,active:false});
        }
        dockTargetWinId=nextWinId||null;
        if(dockTargetWinId&&tabDockBC){
          tabDockBC.postMessage({type:'dock-hover',target:dockTargetWinId,active:true});
        }
      };
      const findDockTarget=(sx,sy)=>{
        const selfL=typeof window.screenX==='number'?window.screenX:0;
        const selfT=typeof window.screenY==='number'?window.screenY:0;
        const selfR=selfL+(window.outerWidth||window.innerWidth||0);
        const selfB=selfT+(window.outerHeight||window.innerHeight||0);
        if(sx>=selfL&&sx<=selfR&&sy>=selfT&&sy<=selfB) return null;
        for(const [wId,wInfo] of otherWinRects.entries()){
          const r=wInfo.tabBar;
          if(!r) continue;
          if(sx>=r.left-12&&sx<=r.right+48&&sy>=r.top-18&&sy<=r.bottom+26){
            return wId;
          }
        }
        return null;
      };
      const onMove=ev=>{
        if(ev.pointerId!==pointerId) return;
        const dx=ev.clientX-startX, dy=ev.clientY-startY;
        if(!dragging){
          if(Math.abs(dx)<5&&Math.abs(dy)<5) return;
          dragging=true;
          isTabDragging=true;
          draggedTabId=id;
          closeTabGroupPopovers();
          document.body.classList.add('tab-drag-no-select');
          d.classList.add('tab-dragging-el');
          try{ d.setPointerCapture(pointerId); }catch(err){}
          if(tabDockBC){
            otherWinRects.clear();
            tabDockBC.postMessage({type:'ping-rects',from:TAB_DOCK_WIN_ID});
          }
        }
        const tabsRect=t.getBoundingClientRect();
        const outsideOwnTabBar=ev.clientY>tabsRect.bottom+38||ev.clientY<tabsRect.top-38;
        const hitDockWin=outsideOwnTabBar?findDockTarget(ev.screenX,ev.screenY):null;
        const nextTear=outsideOwnTabBar;
        if(nextTear){
          clearChipHover();
          tearOut=true;
          d.classList.add('tab-tearing');
          d.style.transform='';
          setDockHover(hitDockWin);
          showPreview(ev.clientX,ev.clientY,hitDockWin);
          return;
        }
        setDockHover(null);
        if(tearOut){
          tearOut=false;
          d.classList.remove('tab-tearing');
          hidePreview();
        }
        const curDx=ev.clientX-dragBaseX;
        d.style.transform=`translateX(${curDx}px)`;
        // Grup hapı üzerine sürükleme (tüm sekme çubuğu yüksekliğinde toleranslı)
        if(id!=='kasalar'&&ev.clientY>=tabsRect.top-12&&ev.clientY<=tabsRect.bottom+12){
          let hitChip=null;
          t.querySelectorAll('.tab-grp-chip').forEach(ch=>{
            const cr=ch.getBoundingClientRect();
            if(ev.clientX>=cr.left-10&&ev.clientX<=cr.right+10){
              if(ch.dataset.groupId!==tabGroupMap[id]) hitChip=ch;
            }
          });
          t.querySelectorAll('.tab-grp-chip.drop-hot').forEach(ch=>{ if(ch!==hitChip) ch.classList.remove('drop-hot'); });
          if(hitChip){
            hitChip.classList.add('drop-hot');
            hoverChipGid=hitChip.dataset.groupId;
            return;
          }
          hoverChipGid=null;
        }
        const dRect=d.getBoundingClientRect();
        const dCenter=dRect.left+dRect.width/2;
        const tabEls=[...t.querySelectorAll('.tab')];
        const curDomIdx=tabEls.indexOf(d);
        if(curDomIdx===-1) return;
        let swapTarget=null, swapDir=0;
        if(curDomIdx<tabEls.length-1){
          const rightEl=tabEls[curDomIdx+1];
          const rRect=rightEl.getBoundingClientRect();
          if(dCenter>rRect.left+rRect.width/2){ swapTarget=rightEl; swapDir=1; }
        }
        if(!swapTarget&&curDomIdx>0){
          const leftEl=tabEls[curDomIdx-1];
          const lRect=leftEl.getBoundingClientRect();
          if(dCenter<lRect.left+lRect.width/2){ swapTarget=leftEl; swapDir=-1; }
        }
        if(swapTarget){
          const siblings=tabEls.filter(el=>el!==d);
          const oldLefts=new Map(siblings.map(el=>[el,el.getBoundingClientRect().left]));
          const oldSelfOffset=d.offsetLeft;
          const srcIdx=openTabs.indexOf(id);
          const tgtId=swapTarget.dataset.tabId;
          const tgtIdx=openTabs.indexOf(tgtId);
          if(srcIdx!==-1&&tgtIdx!==-1){
            const [moved]=openTabs.splice(srcIdx,1);
            openTabs.splice(tgtIdx,0,moved);
            if(id!=='kasalar'){
              const tgtGid=tabGroupMap[tgtId]||null;
              if(tgtGid){
                tabGroupMap[id]=tgtGid;
                const tg=getTabGroup(tgtGid);
                if(tg){ d.classList.add('in-group'); d.dataset.groupId=tgtGid; d.style.setProperty('--grp-c',tabGroupColorHex(tg.color)); }
              }else if(tabGroupMap[id]){
                delete tabGroupMap[id];
                d.classList.remove('in-group');
                delete d.dataset.groupId;
                d.style.removeProperty('--grp-c');
              }
            }
          }
          if(swapDir>0){
            t.insertBefore(d,swapTarget.nextSibling);
          }else{
            t.insertBefore(d,swapTarget);
          }
          refreshTabGroupEnds(t);
          const offsetDelta=d.offsetLeft-oldSelfOffset;
          dragBaseX+=offsetDelta;
          d.style.transform=`translateX(${ev.clientX-dragBaseX}px)`;
          siblings.forEach(el=>{
            const oldL=oldLefts.get(el);
            const newL=el.getBoundingClientRect().left;
            const delta=oldL-newL;
            if(Math.abs(delta)>0.5){
              el.style.transition='none';
              el.style.transform=`translateX(${delta}px)`;
              void el.offsetWidth;
              el.style.transition='transform 160ms cubic-bezier(.2,0,0,1)';
              el.style.transform='translateX(0)';
            }
          });
        }
      };
      const onUp=ev=>{
        if(ev.pointerId!==undefined&&ev.pointerId!==pointerId) return;
        window.removeEventListener('pointermove',onMove);
        window.removeEventListener('pointerup',onUp);
        window.removeEventListener('pointercancel',onUp);
        window.removeEventListener('blur',onUp);
        try{ if(d.hasPointerCapture(pointerId)) d.releasePointerCapture(pointerId); }catch(err){}
        hidePreview();
        const dropGroupId=hoverChipGid;
        clearChipHover();
        const finalDockWin=tearOut?(dockTargetWinId||findDockTarget(ev.screenX,ev.screenY)):null;
        setDockHover(null);
        document.body.classList.remove('tab-drag-no-select');
        d.classList.remove('tab-tearing');
        if(!dragging){
          draggedTabId=null;
          return;
        }
        const wasTear=tearOut;
        draggedTabId=null;
        setTimeout(()=>{ isTabDragging=false; },60);
        if(finalDockWin){
          d.classList.remove('tab-dragging-el');
          dockTabToWindow(id,finalDockWin,ev.screenX);
          return;
        }
        if(wasTear&&openTabs.length>1){
          d.classList.remove('tab-dragging-el');
          detachTabToWindow(id,ev.screenX,ev.screenY);
          return;
        }
        if(dropGroupId&&id!=='kasalar'){
          d.classList.remove('tab-dragging-el');
          addTabToGroup(id,dropGroupId);
          return;
        }
        d.style.transition='transform 140ms cubic-bezier(.2,0,0,1)';
        d.style.transform='translateX(0)';
        setTimeout(()=>{
          d.classList.remove('tab-dragging-el');
          normalizeTabGroupsOrder();
          renderTabs();
          syncTabGroupsStore({immediate:true});
          saveSessionTabs();
        },145);
      };
      window.addEventListener('pointermove',onMove);
      window.addEventListener('pointerup',onUp);
      window.addEventListener('pointercancel',onUp);
      window.addEventListener('blur',onUp);
    };
    d.onclick=e=>{
      if(isTabDragging) return;
      if(e.target.dataset.x){closeTab(id);return;}
      openPage(id);
    };
    d.onauxclick=e=>{ if(e.button===1){e.preventDefault();closeTab(id);} };
    t.appendChild(d);
  });
  refreshTabGroupEnds(t);
  const a=document.createElement('div');a.className='tab-add';
  if(window.__IS_MD_READER){
    a.title='Harici .md dosyası aç (Ctrl+O)';
    a.textContent='＋';
    a.onclick=()=>{ openExternalMdFile(); };
  }else{
    a.title='Yeni boş sekme (Ctrl+T)';
    a.textContent='＋';
    a.onclick=()=>{ newBlankTab(); };
  }
  t.appendChild(a);
  const n=Object.values(ai).filter(s=>s.running).length;
  $('#bgStat').innerHTML=n?`<span class="spin"></span> ${n} AI görevi çalışıyor`:'<i class="dot"></i>Yönlendirici hazır';
  saveSessionTabs();
}

/* ---------- AI oturumları ---------- */
const DEFAULT_AI_WELCOME='Merhaba, bu sekme tam ekran AI çalışma alanı. Aktif kasa kaynakların ve notların otomatik bağlıdır. Uzun bir görev verip başka sekmeye geçebilirsin.';
const SIDE_IDS=['side_ai','src_ai'];
function isStudySessId(id){ return id==='src_ai'||String(id||'').startsWith('src_ai__'); }
function isSideId(id){ return id==='side_ai'||isStudySessId(id); }
function getStudyKasaKey(sid){ return String(sid||'').startsWith('src_ai__')?String(sid).slice(8):'all'; }
function getStudySessId(kasaKey=currentKasa){ const k=(kasaKey&&kasaKey!=='all')?String(kasaKey):''; return k?'src_ai__'+k:'src_ai'; }
function ensureStudySession(sid){
  if(!ai[sid]) ai[sid]={title:'Kaynaklarla Çalış AI',msgs:[],running:false,unread:false,step:'',mode:'y',allow:{},checkpoints:0,timers:[],pending:null,attachments:[]};
  return ai[sid];
}
function getStudySess(){ return ensureStudySession(getStudySessId()); }
const ai={
  src_ai:{title:'Kaynaklarla Çalış AI',msgs:[],running:false,unread:false,step:'',mode:'y',allow:{},checkpoints:0,timers:[],pending:null,attachments:[]},
  ai1:{title:'Yeni Sohbet',msgs:[],sources:[],running:false,unread:false,step:'',mode:'y',allow:{},checkpoints:0,timers:[],pending:null,attachments:[]},
  side_ai:{title:'Sağ Panel AI',msgs:[{w:'a',h:'Merhaba! Açık olan notun ve sol panelde işaretli <b>Kasa kaynaklarının</b> gerçek içeriğine bağlıyım. Soru sorabilir, özet/sınav föyü isteyebilir veya sağdan bir <b>Skill</b> çalıştırabilirsin.'}],running:false,unread:false,step:'',mode:'y',allow:{},checkpoints:0,timers:[],pending:null,attachments:[]}
};
let aiN=1;
function makeUniqueAiId(){
  return 'ai_'+WIN_ID.slice(-4)+'_'+Date.now().toString(36).slice(-4)+'_'+Math.random().toString(36).slice(2,5);
}
let aiMeta=(()=>{
  try{
    const raw=localStorage.getItem(AI_META_KEY);
    const parsed=raw?JSON.parse(raw):null;
    if(parsed&&typeof parsed==='object') return {lastActive:parsed.lastActive||null,items:(parsed.items&&typeof parsed.items==='object')?parsed.items:{}};
  }catch(e){}
  return {lastActive:null,items:{}};
})();
let aiDrawerOpen=(()=>{
  try{
    const v=localStorage.getItem(AI_DRAWER_KEY);
    if(v==='0') return false;
    if(v==='1') return true;
  }catch(e){}
  return window.innerWidth>=860;
})();
let aiSearchQuery='';
let _aiDelConfirmId=null;
let _aiDelConfirmTimer=null;
let _aiRenamingId=null;

function saveAiMeta(){
  try{ persistUiState({[AI_META_KEY]:JSON.stringify(aiMeta)},false); }catch(e){}
}
function hasUserMsgs(s){
  return Boolean(s&&Array.isArray(s.msgs)&&s.msgs.some(m=>m&&m.w==='me'));
}
function isCompactMsg(m){
  if(!m) return false;
  if(m.compact) return true;
  const txt=stripHtmlCompact(m.h||'');
  return txt.startsWith('🗜 Bağlam sıkıştırıldı')||txt.startsWith('⏳ Bağlam sıkıştırılıyor');
}
function hasCompactSummary(s){
  return Boolean(s&&Array.isArray(s.msgs)&&s.msgs.some(isCompactMsg));
}
function hasChatActivity(s){
  return hasUserMsgs(s)||hasCompactSummary(s);
}
function isSavedAiSession(id){
  if(!id||isSideId(id)||!isAI(id)) return false;
  const s=ai[id];
  return Boolean(s&&(hasChatActivity(s)||s.running||s.pending));
}
function stripHtmlCompact(html){
  return String(html||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
}
function deriveAiTitle(s){
  if(!s||!Array.isArray(s.msgs)) return 'Yeni Sohbet';
  const firstMe=s.msgs.find(m=>m&&m.w==='me');
  if(!firstMe) return 'Yeni Sohbet';
  const txt=stripHtmlCompact(firstMe.raw||firstMe.h).replace(/^Skill:\s*/i,'');
  if(!txt) return 'Görsel analizi';
  return txt.length>46?txt.slice(0,45).trimEnd()+'…':txt;
}
function getAiSessionTitle(id){
  const m=aiMeta.items[id];
  if(m&&m.customTitle&&m.title) return m.title;
  const s=ai[id];
  if(m&&m.title&&m.title!=='Yeni Sohbet'&&!m.title.startsWith('AI Oturumu')&&hasCompactSummary(s)) return m.title;
  if(s&&hasUserMsgs(s)) return deriveAiTitle(s);
  const raw=(m&&m.title)||(s&&s.title)||'';
  if(!raw||raw.startsWith('AI Oturumu')) return 'Yeni Sohbet';
  return raw;
}
function getAiSessionPreview(id){
  const s=ai[id];
  if(!s||!Array.isArray(s.msgs)||!s.msgs.length) return 'Henüz mesaj yok';
  for(let i=s.msgs.length-1;i>=0;i--){
    const msg=s.msgs[i];
    if(!msg||msg.ap) continue;
    const raw=msg.raw||stripHtmlCompact(msg.h);
    if(!raw) continue;
    if(i===0&&msg.w==='a'&&raw.includes('AgyDesk')) continue;
    return raw.length>68?raw.slice(0,67).trimEnd()+'…':raw;
  }
  return 'Yeni sohbet başlat…';
}
function getAiMsgCount(id){
  const s=ai[id];
  if(!s||!Array.isArray(s.msgs)) return 0;
  return s.msgs.filter((m,i)=>m&&!m.ap&&!(i===0&&m.w==='a'&&String(m.h||'').includes('AgyDesk'))).length;
}
function touchAiMeta(id,patch={}){
  if(!id||isSideId(id)||!isAI(id)) return;
  const prev=aiMeta.items[id]||{};
  const next={...prev,...patch};
  if(!next.updatedAt) next.updatedAt=Math.floor(Date.now()/1000);
  const keepCompactedTitle=Boolean(next.title&&next.title!=='Yeni Sohbet'&&!next.title.startsWith('AI Oturumu')&&hasCompactSummary(ai[id]));
  if(!next.customTitle&&!keepCompactedTitle&&ai[id]&&hasUserMsgs(ai[id])) next.title=deriveAiTitle(ai[id]);
  aiMeta.items[id]=next;
  if(ai[id]&&next.title) ai[id].title=next.title;
  if(patch.setLastActive!==false&&hasChatActivity(ai[id])) aiMeta.lastActive=id;
  saveAiMeta();
}
function getSortedAiSessions(includeActiveDraft=true){
  const ids=Object.keys(ai).filter(id=>{
    if(isSideId(id)||!isAI(id)) return false;
    if(isSavedAiSession(id)) return true;
    return includeActiveDraft&&id===active;
  });
  return ids.sort((a,b)=>{
    const ma=aiMeta.items[a]||{}, mb=aiMeta.items[b]||{};
    if(Boolean(ma.pinned)!==Boolean(mb.pinned)) return ma.pinned?-1:1;
    const sa=ai[a]||{}, sb=ai[b]||{};
    if(Boolean(sa.running)!==Boolean(sb.running)) return sa.running?-1:1;
    return (mb.updatedAt||0)-(ma.updatedAt||0);
  });
}
function pruneEmptyDraftSessions(keepId=null){
  Object.keys(ai).forEach(k=>{
    if(isSideId(k)||!isAI(k)||k===keepId||k===active||openTabs.includes(k)) return;
    if(!hasChatActivity(ai[k])&&!ai[k].running&&!ai[k].pending) delete ai[k];
  });
}
function createFreshAiDraft(){
  aiN++;
  let id=makeUniqueAiId();
  while(ai[id]) id=makeUniqueAiId();
  ai[id]={title:'Yeni Sohbet',msgs:[],sources:[],running:false,unread:false,step:'',mode:'y',allow:{},checkpoints:0,timers:[],pending:null,attachments:[]};
  return id;
}
function ensureWindowAiSession(){
  const existingOpen=openTabs.find(t=>isAI(t)&&ai[t]);
  if(existingOpen) return existingOpen;
  if(aiMeta.lastActive&&ai[aiMeta.lastActive]&&isSavedAiSession(aiMeta.lastActive)) return aiMeta.lastActive;
  const saved=getSortedAiSessions(false);
  if(saved.length) return saved[0];
  return createFreshAiDraft();
}
function switchAiSession(id,opts={}){
  if(!id||!ai[id]) return;
  if(opts.newTab){
    openPage(id,true,{newTab:true});
    if(isSavedAiSession(id)){ aiMeta.lastActive=id; saveAiMeta(); }
    return;
  }
  if(openTabs.includes(id)){
    openPage(id);
    if(isSavedAiSession(id)){ aiMeta.lastActive=id; saveAiMeta(); }
    return;
  }
  const slotIdx=isAI(active)?openTabs.indexOf(active):openTabs.findIndex(isAI);
  if(slotIdx!==-1){
    const prevId=openTabs[slotIdx];
    if(active===prevId) saveMainScroll();
    openTabs[slotIdx]=id;
    if(prevId!==id&&ai[prevId]&&!hasChatActivity(ai[prevId])&&!ai[prevId].running&&!ai[prevId].pending){
      delete ai[prevId];
    }
    active=id;
    if(isSavedAiSession(id)){ aiMeta.lastActive=id; saveAiMeta(); }
    if(curMode!=='ai') layoutMode('ai');
    renderTabs();
    renderSessions();
    renderAiDrawer();
    renderMain();
    updateSideAiCtx();
    updateRightProps();
    syncPdfFocusMode();
    saveSessionTabs();
    scheduleRecordNavState();
    return;
  }
  openPage(id);
  if(isSavedAiSession(id)){ aiMeta.lastActive=id; saveAiMeta(); }
}
function newSession(opts={}){
  const useNewTab=opts.newTab!==false;
  if(!useNewTab&&isAI(active)&&ai[active]&&!hasChatActivity(ai[active])&&!ai[active].running&&!ai[active].pending){
    const inp=$('#aiInput');
    if(inp) inp.focus();
    toast('Zaten yeni bir sohbettesin');
    return;
  }
  const id=createFreshAiDraft();
  switchAiSession(id,{...opts,newTab:useNewTab});
  if(aiNoLeft) peekAiLeftDrawer();
  requestAnimationFrame(()=>{ const inp=$('#aiInput'); if(inp) inp.focus(); });
}
function toggleAiDrawer(){
  togglePane('left');
  const btn=$('#aiDrawerTog');
  if(btn) btn.classList.toggle('on',!app.classList.contains('no-left'));
}
function onAiSearchInput(val){
  aiSearchQuery=String(val||'');
  const clr=$('#aiSearchClr');
  if(clr) clr.style.display=aiSearchQuery?'grid':'none';
  renderSessions();
}
function clearAiSearch(){
  aiSearchQuery='';
  const inp=$('#aiSearchIn'), clr=$('#aiSearchClr');
  if(inp){ inp.value=''; inp.focus(); }
  if(clr) clr.style.display='none';
  renderSessions();
}
function togglePinAiSession(id,ev){
  if(ev) ev.stopPropagation();
  if(!ai[id]) return;
  const cur=Boolean(aiMeta.items[id]&&aiMeta.items[id].pinned);
  touchAiMeta(id,{pinned:!cur,setLastActive:false});
  renderAiDrawer();
  renderSessions();
  toast(cur?'Sabitleme kaldırıldı':'Sohbet sabitlendi');
}
function startRenameAiSession(id,ev){
  if(ev) ev.stopPropagation();
  if(!ai[id]) return;
  _aiRenamingId=id;
  renderAiDrawer();
  requestAnimationFrame(()=>{
    const inp=$(`.ai-rename-in[data-rid="${id}"]`);
    if(inp){ inp.focus(); inp.select(); }
  });
}
function commitRenameAiSession(id,val){
  _aiRenamingId=null;
  const clean=String(val||'').trim().slice(0,80);
  if(clean&&ai[id]){
    touchAiMeta(id,{title:clean,customTitle:true,setLastActive:false});
    ai[id].title=clean;
  }
  renderAiDrawer();
  renderSessions();
  renderTabs();
  if(active===id) aiHead(id);
}
function deleteAiSession(id,ev){
  if(ev) ev.stopPropagation();
  if(isSideId(id)||!ai[id]) return;
  if(_aiDelConfirmId!==id){
    _aiDelConfirmId=id;
    if(_aiDelConfirmTimer) clearTimeout(_aiDelConfirmTimer);
    _aiDelConfirmTimer=setTimeout(()=>{ _aiDelConfirmId=null; renderAiDrawer(); renderSessions(); },3500);
    renderAiDrawer();
    renderSessions();
    return;
  }
  _aiDelConfirmId=null;
  if(_aiDelConfirmTimer){ clearTimeout(_aiDelConfirmTimer); _aiDelConfirmTimer=null; }
  const s=ai[id];
  const title=getAiSessionTitle(id);
  if(s&&s.running) api('/api/stop',{session:id}).catch(()=>{});
  api('/api/clear',{session:id}).catch(()=>{});
  delete ai[id];
  delete aiMeta.items[id];
  if(aiMeta.lastActive===id) aiMeta.lastActive=null;
  saveAiMeta();
  const removedSaved=aiSavedPurgeSession(id);
  const tabIdx=openTabs.indexOf(id);
  const wasActive=(active===id);
  if(tabIdx!==-1){
    const nextSaved=getSortedAiSessions(false)[0];
    if(wasActive&&curMode==='ai'){
      const repl=nextSaved||createFreshAiDraft();
      openTabs[tabIdx]=repl;
      active=repl;
    }else{
      openTabs=openTabs.filter(t=>t!==id);
      if(!openTabs.length) openTabs=['kasalar'];
      if(wasActive) active=openTabs[Math.min(Math.max(0,tabIdx),openTabs.length-1)];
    }
  }
  toast(removedSaved>0?`🗑 "${title}" ve ${removedSaved} kaydı silindi`:`🗑 "${title}" kalıcı olarak silindi`);
  renderAiDrawer(); renderSessions(); renderTabs(); renderMain(); renderAiSaved(); saveSessionTabs();
}
function closeSession(id,ev){
  // Geriye dönük uyumluluk: sekme kapatma sohbeti silmez, kalıcı silme deleteAiSession ile yapılır
  deleteAiSession(id,ev);
}
function aiMatchesSearch(id,q){
  if(!q) return true;
  const lq=q.toLowerCase();
  if(getAiSessionTitle(id).toLowerCase().includes(lq)) return true;
  const s=ai[id];
  if(!s||!Array.isArray(s.msgs)) return false;
  return s.msgs.some(m=>m&&stripHtmlCompact(m.raw||m.h).toLowerCase().includes(lq));
}
function renderSessions(){
  const list=$('#sessions');
  const q=aiSearchQuery.trim();
  const allSaved=getSortedAiSessions(false);
  const headCnt=$('#aiHeadCount');
  if(headCnt){
    headCnt.textContent=allSaved.length?String(allSaved.length):'';
    headCnt.style.display=allSaved.length?'':'none';
  }
  if(!list) return;
  const filtered=allSaved.filter(id=>aiMatchesSearch(id,q));
  const pinned=filtered.filter(id=>aiMeta.items[id]&&aiMeta.items[id].pinned);
  const recent=filtered.filter(id=>!(aiMeta.items[id]&&aiMeta.items[id].pinned));
  const renderItem=id=>{
    const s=ai[id];
    const meta=aiMeta.items[id]||{};
    const isOn=(id===active);
    const isDel=(_aiDelConfirmId===id);
    const isRen=(_aiRenamingId===id);
    const title=getAiSessionTitle(id);
    const cnt=getAiMsgCount(id);
    const rel=meta.updatedAt?fmtRelTime(meta.updatedAt):'';
    const stateHtml=s.running?'<span class="spin"></span> yanıtlıyor':(s.unread?'<span class="ai-dot"></span> yeni yanıt':`${cnt} mesaj${rel?' · '+rel:''}`);
    return `<div class="ai-hist-item${isOn?' on':''}${meta.pinned?' pinned':''}" data-sid="${escAttr(id)}">
      <div class="ai-hist-top">
        ${isRen
          ? `<input class="ai-rename-in" data-rid="${escAttr(id)}" value="${escAttr(title)}" onkeydown="if(event.key==='Enter'){event.preventDefault();commitRenameAiSession('${escAttr(id)}',this.value)}else if(event.key==='Escape'){_aiRenamingId=null;renderSessions()}" onblur="commitRenameAiSession('${escAttr(id)}',this.value)" onclick="event.stopPropagation()">`
          : `<span class="ai-hist-title" title="${escAttr(title)} · Tıkla: Geç · Ctrl+Tık: Yeni sekme">${meta.pinned?'<span class="ai-pin-ic">★</span>':''}${escHtml(title)}</span>`
        }
        <div class="ai-hist-acts${isDel?' show':''}">
          <button class="ai-act-btn${meta.pinned?' on':''}" title="${meta.pinned?'Sabitlemeyi kaldır':'Sabitle'}" onclick="togglePinAiSession('${escAttr(id)}',event)">★</button>
          <button class="ai-act-btn" title="Yeniden adlandır" onclick="startRenameAiSession('${escAttr(id)}',event)">✎</button>
          <button class="ai-act-btn" title="Yeni sekmede aç" onclick="event.stopPropagation();switchAiSession('${escAttr(id)}',{newTab:true})">↗</button>
          <button class="ai-act-btn ai-hist-del${isDel?' confirm':''}" title="${isDel?'Kalıcı silmek için tekrar tıkla':'Sohbeti kalıcı sil'}" onclick="deleteAiSession('${escAttr(id)}',event)">${isDel?'Sil?':'✕'}</button>
        </div>
      </div>
      <div class="ai-hist-meta">${stateHtml}</div>
    </div>`;
  };
  if(!filtered.length){
    list.innerHTML=`<div class="ai-drawer-empty">${q?'Eşleşen sohbet yok.':'Kayıtlı sohbet yok.<br>Yazdığında otomatik kaydedilir.'}</div>`;
    return;
  }
  let html='';
  if(pinned.length){
    html+=`<div class="ai-hist-sec">Sabitlenenler</div>`+pinned.map(renderItem).join('');
  }
  if(recent.length){
    if(pinned.length) html+=`<div class="ai-hist-sec">Son Sohbetler</div>`;
    html+=recent.map(renderItem).join('');
  }
  list.innerHTML=html;
  list.querySelectorAll('.ai-hist-item').forEach(el=>{
    const sid=el.dataset.sid;
    el.onclick=e=>{
      if(e.target.closest('.ai-hist-acts')||e.target.closest('.ai-rename-in')) return;
      switchAiSession(sid,{newTab:e.ctrlKey||e.metaKey});
    };
    el.onauxclick=e=>{
      if(e.button===1){ e.preventDefault(); switchAiSession(sid,{newTab:true}); }
    };
    el.ondblclick=e=>{
      if(e.target.closest('.ai-hist-acts')||e.target.closest('.ai-rename-in')) return;
      startRenameAiSession(sid,e);
    };
  });
}
function renderAiDrawer(){ renderSessions(); }
const MSG_ICONS={
  copy:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
  edit:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  retry:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  note:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M12 18v-6M9 15h6"/></svg>',
  pin:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z"/></svg>',
  bookmark:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
  speak:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
  print:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>'
};
function flashMsgBtn(btn){
  if(!btn) return;
  const old=btn.innerHTML;
  btn.innerHTML=MSG_ICONS.check;
  btn.classList.add('ok');
  setTimeout(()=>{ if(btn.isConnected){ btn.innerHTML=old; btn.classList.remove('ok'); } },1400);
}
function extractMsgCleanHtml(m){
  const d=document.createElement('div');
  d.innerHTML=m&&m.h?m.h:'';
  d.querySelectorAll('.route,.ctool,.cdrag,.emb-x,.msg-act,.sc-act,.msg-time,.msg-foot').forEach(el=>el.remove());
  return d;
}
function extractMsgText(sessId,idx){
  const s=ai[sessId], m=s&&s.msgs&&s.msgs[idx];
  if(!m) return '';
  if(typeof m.raw==='string'&&m.raw.trim()) return m.raw.trim();
  const d=extractMsgCleanHtml(m);
  return (d.innerText||d.textContent||'').replace(/\n{3,}/g,'\n\n').trim();
}
function copyTextSafe(txt){
  if(!txt) return Promise.reject();
  if(navigator.clipboard&&navigator.clipboard.writeText) return navigator.clipboard.writeText(txt);
  const ta=document.createElement('textarea');
  ta.value=txt; ta.style.cssText='position:fixed;left:-9999px;top:0';
  document.body.appendChild(ta); ta.select();
  try{ document.execCommand('copy'); } finally{ ta.remove(); }
  return Promise.resolve();
}
function copyChatMsg(sessId,idx,btn){
  const txt=extractMsgText(sessId,idx);
  if(!txt){ toast('Kopyalanacak metin bulunamadı'); return; }
  copyTextSafe(txt).then(()=>flashMsgBtn(btn)).catch(()=>toast('Kopyalama başarısız'));
}
function activeInputForSession(sessId){
  if(isStudySessId(sessId)) return $('#scIn');
  if(sessId==='side_ai') return $('#chatIn');
  return $('#aiInput');
}
function editChatMsg(sessId,idx){
  const txt=extractMsgText(sessId,idx);
  const inp=activeInputForSession(sessId);
  if(!inp){ toast('Giriş kutusu bulunamadı'); return; }
  inp.value=txt;
  autoGrow(inp);
  syncGemBoxState(inp);
  inp.focus();
  inp.setSelectionRange(inp.value.length,inp.value.length);
}
function resendChatMsg(sessId,idx){
  const txt=extractMsgText(sessId,idx);
  if(!txt) return;
  aiSend(sessId,txt);
}
function regenChatMsg(sessId,idx){
  const s=ai[sessId]; if(!s) return;
  if(s.running||s.pending){ toast('Bu oturum şu an çalışıyor'); return; }
  for(let j=idx-1;j>=0;j--){
    if(s.msgs[j]&&s.msgs[j].w==='me'){
      const pTxt=extractMsgText(sessId,j);
      if(pTxt){ aiSend(sessId,pTxt,null,false,false,[],{skipUserMsg:true}); return; }
    }
  }
  if(s.lastReq) retryLastAi(sessId,false);
  else toast('Yeniden üretilecek önceki istem bulunamadı');
}
async function appendMarkdownToNoteId(noteId,raw,btn,openAfter=false){
  if(!noteId||!String(noteId).startsWith('note:')||!raw) return;
  const rel=noteId.slice(5);
  try{
    let n=noteCache[noteId];
    if(!n) n=await api('/api/note?rel='+encodeURIComponent(rel));
    noteCache[noteId]=await api('/api/note',{rel,content:(n.content||'').replace(/\s*$/,'')+'\n\n---\n\n'+raw+'\n'});
    invalidateNoteDomCache(noteId);
    if(active===noteId) renderMain();
    else if(openAfter) openPage(noteId);
    if(btn) flashMsgBtn(btn);
    toast('💾 Yanıt nota eklendi ve kaydedildi',noteId);
  }catch(e){ toast('⚠ Nota eklenemedi: '+e.message); }
}
let _pendingAppendPayload=null;
function openAppendToNotePicker(raw,btn){
  if(!raw) return;
  _pendingAppendPayload={raw,btn};
  const box=$('#kasaModalBox');
  if(!box){ toast('📝 Önce bir not aç'); return; }
  const openNoteIds=new Set(openTabs.filter(t=>String(t).startsWith('note:')));
  const allNotes=Object.keys(pages).filter(id=>id.startsWith('note:')).map(id=>{
    const p=pages[id]||{};
    const rel=id.slice(5);
    return {id,title:p.t||rel.split('/').pop(),folder:p.folder||p.kasa||rel.split('/')[0]||'',open:openNoteIds.has(id)};
  }).sort((a,b)=>(b.open-a.open)||a.title.localeCompare(b.title,'tr'));
  const targets=flattenFolderTargets();
  const defTarget=defaultTargetInScope()||(targets[0]?targets[0].rel:'');
  const opts=targets.length
    ? targets.map(t=>`<option value="${t.rel}" ${t.rel===defTarget?'selected':''}>${'  '.repeat(t.depth)}${t.depth?'└─ 📁 ':'❖ '}${escHtml(t.label)}</option>`).join('')
    : kasalarData.map(k=>`<option value="${k.key}">${k.icon} ${escHtml(k.title)}</option>`).join('');
  const suggestTitle=(raw.replace(/^#+\s*/,'').split('\n').find(l=>l.trim())||'AI Notu').replace(/[*_`>#]/g,'').trim().slice(0,56);

  box.innerHTML=`
    <h3>📝 Yanıtı Nota Ekle</h3>
    <div style="display:flex;gap:6px;margin-bottom:4px">
      <button type="button" class="btn" id="apTabPick" style="flex:1;padding:6px 10px" onclick="switchAppendTab('pick')">📄 Mevcut Nota Ekle</button>
      <button type="button" class="hb" id="apTabNew" style="flex:1;padding:6px 10px" onclick="switchAppendTab('new')">＋ Yeni Not Oluştur</button>
    </div>
    <div id="apPanePick">
      <input id="apSearch" placeholder="Not veya kasa ara…" oninput="filterAppendNotes(this.value)" style="margin-bottom:6px">
      <div id="apList" style="max-height:240px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;padding-right:2px"></div>
      <label style="display:flex;flex-direction:row;align-items:center;gap:7px;margin-top:8px;font-size:12px;cursor:pointer">
        <input type="checkbox" id="apOpenAfter" style="width:auto"> Ekledikten sonra notu aç
      </label>
    </div>
    <div id="apPaneNew" style="display:none">
      <label>Hedef Kasa / Klasör
        <select id="apKasa">${opts}</select>
      </label>
      <label>Yeni Not Başlığı
        <input id="apNewTitle" value="${escAttr(suggestTitle)}" placeholder="Not başlığı…">
      </label>
      <label style="display:flex;flex-direction:row;align-items:center;gap:7px;margin-top:4px;font-size:12px;cursor:pointer">
        <input type="checkbox" id="apNewOpenAfter" checked style="width:auto"> Oluşturduktan sonra notu aç
      </label>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px">
        <button type="button" class="hb" onclick="closeKasaModal()">İptal</button>
        <button type="button" class="btn" style="padding:7px 14px" onclick="submitAppendNewNote()">Oluştur ve Ekle</button>
      </div>
    </div>`;
  window._apAllNotes=allNotes;
  filterAppendNotes('');
  $('#kasaModal').classList.add('show');
  bindKasaModalEnter(()=>{ if($('#apPaneNew')&&$('#apPaneNew').style.display!=='none') submitAppendNewNote(); });
  setTimeout(()=>$('#apSearch')?.focus(),40);
}
function switchAppendTab(mode){
  const isPick=mode==='pick';
  $('#apPanePick').style.display=isPick?'':'none';
  $('#apPaneNew').style.display=isPick?'none':'';
  $('#apTabPick').className=isPick?'btn':'hb';
  $('#apTabNew').className=isPick?'hb':'btn';
  if(!isPick) setTimeout(()=>$('#apNewTitle')?.focus(),40);
}
function filterAppendNotes(q){
  const list=$('#apList'); if(!list) return;
  const s=(q||'').trim().toLowerCase();
  const rows=(window._apAllNotes||[]).filter(n=>!s||n.title.toLowerCase().includes(s)||n.folder.toLowerCase().includes(s));
  if(!rows.length){
    list.innerHTML=`<div style="padding:14px;text-align:center;color:var(--mut);font-size:12px">Eşleşen not bulunamadı — "＋ Yeni Not Oluştur" sekmesini kullanabilirsin.</div>`;
    return;
  }
  list.innerHTML=rows.slice(0,60).map(n=>`
    <button type="button" class="hb" style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:7px 10px;text-align:left" onclick="pickAppendNote('${escAttr(n.id)}')">
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${n.open?'⭐ ':'📄 '}${escHtml(n.title)}</span>
      <span style="font:10.5px var(--mono);color:var(--mut);flex-shrink:0">${escHtml(n.folder)}</span>
    </button>`).join('');
}
async function pickAppendNote(noteId){
  const payload=_pendingAppendPayload; _pendingAppendPayload=null;
  const openAfter=!!$('#apOpenAfter')?.checked;
  closeKasaModal();
  if(!payload) return;
  await appendMarkdownToNoteId(noteId,payload.raw,payload.btn,openAfter);
}
async function submitAppendNewNote(){
  const payload=_pendingAppendPayload;
  const target=$('#apKasa')?.value;
  const title=($('#apNewTitle')?.value||'').trim();
  const openAfter=!!$('#apNewOpenAfter')?.checked;
  if(!title){ $('#apNewTitle')?.focus(); return; }
  _pendingAppendPayload=null;
  closeKasaModal();
  if(!payload) return;
  try{
    const res=await api('/api/note/create',{kasa:target,title,content:payload.raw+'\n'});
    await loadVault();
    if(openAfter){ unlockedNotes.add(res.id); openPage(res.id); }
    if(payload.btn) flashMsgBtn(payload.btn);
    toast(`📝 "${title}" oluşturuldu ve yanıt eklendi`,res.id);
  }catch(e){ toast('⚠ Not oluşturulamadı: '+e.message); }
}
async function appendChatMsgToNote(sessId,idx,btn){
  const raw=extractMsgText(sessId,idx);
  if(!raw) return;
  if(!String(active).startsWith('note:')){
    openAppendToNotePicker(raw,btn);
    return;
  }
  await appendMarkdownToNoteId(active,raw,btn,false);
}
function saveChatMsgToStudio(sessId,idx,btn){
  const s=ai[sessId], m=s&&s.msgs&&s.msgs[idx];
  if(!m) return;
  const d=extractMsgCleanHtml(m);
  const txt=extractMsgText(sessId,idx);
  studioAdd((txt.split('\n')[0]||txt).slice(0,48)||'Not',txt,d.innerHTML);
  flashMsgBtn(btn);
  toast('📌 Studio notlarına kaydedildi');
}
function saveChatMsgToNotebook(sessId,idx,btn){
  const s=ai[sessId], m=s&&s.msgs&&s.msgs[idx];
  if(!m) return;
  const d=extractMsgCleanHtml(m);
  const txt=extractMsgText(sessId,idx);
  const firstLine=(txt.split('\n').find(l=>l.trim())||txt).replace(/^[#>*\-\s]+/,'').trim();
  const title=firstLine.slice(0,56)||'Kayıt';
  const sessTitle=isAI(sessId)?getAiSessionTitle(sessId):(sessId==='side_ai'?'Yan AI':'AgyStudy');
  aiSavedAdd(title,txt,d.innerHTML,isAI(sessId)?sessId:'',sessTitle);
  flashMsgBtn(btn);
  if(curMode==='ai') rtab('saved');
  toast('🔖 Kayıtlara kaydedildi');
}
let _speakingBtn=null;
let _ttsAudio=null;
let _ttsAbort=null;
let _ttsRunId=0;
function stopChatSpeech(){
  _ttsRunId++;
  if(_ttsAbort){ try{ _ttsAbort.abort(); }catch(_){} _ttsAbort=null; }
  if(_ttsAudio){
    try{ _ttsAudio.pause(); _ttsAudio.removeAttribute('src'); _ttsAudio.load(); }catch(_){}
    if(_ttsAudio._blobUrl){ try{ URL.revokeObjectURL(_ttsAudio._blobUrl); }catch(_){} }
    _ttsAudio=null;
  }
  if('speechSynthesis' in window){ try{ window.speechSynthesis.cancel(); }catch(_){} }
  if(_speakingBtn){ _speakingBtn.classList.remove('on','loading'); _speakingBtn=null; }
}
const TTS_VOICES=[
  {id:'tr-TR-AhmetNeural',label:'Ahmet (Türkçe · Net)'},
  {id:'tr-TR-EmelNeural',label:'Emel (Türkçe · Kadın)'},
  {id:'en-US-AndrewMultilingualNeural',label:'Andrew (Çok Dilli · TR+EN)'},
  {id:'en-US-AvaMultilingualNeural',label:'Ava (Çok Dilli · TR+EN)'}
];
const TTS_RATES=[
  {id:'-10%',label:'0.90x (Yavaş)'},
  {id:'-5%',label:'0.95x (Net)'},
  {id:'+0%',label:'1.00x (Normal)'},
  {id:'+10%',label:'1.10x (Hızlı)'}
];
function getTtsVoice(){
  try{
    const v=localStorage.getItem('agydesk_tts_voice');
    if(v&&TTS_VOICES.some(x=>x.id===v)) return v;
  }catch(_){}
  return 'tr-TR-AhmetNeural';
}
function getTtsRate(){
  try{
    const r=localStorage.getItem('agydesk_tts_rate');
    if(r&&TTS_RATES.some(x=>x.id===r)) return r;
  }catch(_){}
  return '-5%';
}
function closeTtsVoiceMenu(){
  const old=document.getElementById('ttsVoiceMenu');
  if(old) old.remove();
}
function openTtsVoiceMenu(ev,btn){
  if(ev){ ev.preventDefault(); ev.stopPropagation(); }
  closeTtsVoiceMenu();
  const curV=getTtsVoice(), curR=getTtsRate();
  const menu=document.createElement('div');
  menu.id='ttsVoiceMenu';
  menu.style.cssText='position:fixed;z-index:99999;min-width:220px;background:var(--bg2,var(--bg));border:1px solid var(--bd);border-radius:10px;box-shadow:0 10px 28px rgba(0,0,0,.28);padding:6px;font:12px var(--sans);color:var(--fg)';
  const mkHdr=(t)=>`<div style="font-size:10.5px;font-weight:700;color:var(--mut);padding:4px 8px 3px;text-transform:uppercase;letter-spacing:.04em">${t}</div>`;
  const vRows=TTS_VOICES.map(v=>`<button type="button" data-v="${v.id}" style="display:flex;align-items:center;justify-content:space-between;width:100%;border:0;background:${v.id===curV?'var(--acc-bg,rgba(128,128,128,.16))':'transparent'};color:inherit;padding:6px 8px;border-radius:6px;cursor:pointer;text-align:left;font:inherit"><span>${v.label}</span><span>${v.id===curV?'✓':''}</span></button>`).join('');
  const rRows=TTS_RATES.map(r=>`<button type="button" data-r="${r.id}" style="flex:1;border:1px solid ${r.id===curR?'var(--acc,currentColor)':'var(--bd)'};background:${r.id===curR?'var(--acc-bg,rgba(128,128,128,.16))':'transparent'};color:inherit;padding:4px 6px;border-radius:6px;cursor:pointer;font-size:11px">${r.label.split(' ')[0]}</button>`).join('');
  menu.innerHTML=`${mkHdr('Sesli Okuma Motoru')}${vRows}<div style="height:1px;background:var(--bd);margin:5px 4px"></div>${mkHdr('Konuşma Hızı')}<div style="display:flex;gap:4px;padding:3px 4px 4px">${rRows}</div>`;
  document.body.appendChild(menu);
  const rc=(btn||ev?.target)?.getBoundingClientRect?.()||{left:ev?.clientX||100,top:ev?.clientY||100,bottom:ev?.clientY||100};
  const mw=menu.offsetWidth||220, mh=menu.offsetHeight||200;
  const left=Math.max(8,Math.min(window.innerWidth-mw-8,rc.left));
  const top=(rc.top-mh-6>8)?(rc.top-mh-6):Math.min(window.innerHeight-mh-8,rc.bottom+6);
  menu.style.left=left+'px';
  menu.style.top=top+'px';
  menu.addEventListener('click',(e)=>{
    const vb=e.target.closest('button[data-v]');
    if(vb){
      const id=vb.dataset.v;
      try{ localStorage.setItem('agydesk_tts_voice',id); }catch(_){}
      const found=TTS_VOICES.find(x=>x.id===id);
      toast('🔊 Ses motoru: '+(found?found.label:id));
      closeTtsVoiceMenu();
      return;
    }
    const rb=e.target.closest('button[data-r]');
    if(rb){
      const id=rb.dataset.r;
      try{ localStorage.setItem('agydesk_tts_rate',id); }catch(_){}
      const found=TTS_RATES.find(x=>x.id===id);
      toast('⚡ Okuma hızı: '+(found?found.label:id));
      closeTtsVoiceMenu();
    }
  });
  setTimeout(()=>{
    const onDoc=(e)=>{ if(!menu.contains(e.target)){ closeTtsVoiceMenu(); document.removeEventListener('mousedown',onDoc,true); } };
    document.addEventListener('mousedown',onDoc,true);
  },0);
}
function extractSpeechText(sessId,idx){
  const s=ai[sessId], m=s&&s.msgs&&s.msgs[idx];
  if(!m) return '';
  if(m.h&&typeof m.h==='string'){
    const d=extractMsgCleanHtml(m);
    d.querySelectorAll('pre,style,script,svg,button,.katex-mathml,.code-hd,.copy-btn,.msg-act,.sc-act,.msg-time,.msg-foot').forEach(el=>el.remove());
    d.querySelectorAll('.katex,.katex-display').forEach(el=>el.replaceWith(document.createTextNode(' ')));
    d.querySelectorAll('code').forEach(el=>{
      const t=(el.textContent||'').trim();
      if(!t){ el.remove(); return; }
      if(t.length>42||/[\\/]/.test(t)||/^\[.*\]$/.test(t)||/\([^)]*\)/.test(t)){
        el.replaceWith(document.createTextNode(' '));
      }else{
        el.replaceWith(document.createTextNode(' '+t.replace(/_/g,' ')+' '));
      }
    });
    const BLOCK=new Set(['P','DIV','H1','H2','H3','H4','H5','H6','LI','BLOCKQUOTE','TR','SECTION','ARTICLE','HEADER','FOOTER','UL','OL','TABLE','THEAD','TBODY']);
    const walk=(node)=>{
      if(node.nodeType===3) return node.nodeValue||'';
      if(node.nodeType!==1) return '';
      const tag=node.tagName;
      if(tag==='BR'||tag==='HR') return '\n';
      let out='';
      for(let c=node.firstChild;c;c=c.nextSibling) out+=walk(c);
      if(tag==='TD'||tag==='TH') return out.trim()?(out.trim()+', '):'';
      if(BLOCK.has(tag)) return '\n'+out+'\n';
      return out;
    };
    const htmlTxt=walk(d).trim();
    if(htmlTxt) return htmlTxt;
  }
  return extractMsgText(sessId,idx);
}
function cleanTextForSpeech(raw){
  return String(raw||'')
    .replace(/```[\s\S]*?```/g,'\n')
    .replace(/\[([^\]]+)\]\([^)]+\)/g,'$1')
    .replace(/https?:\/\/\S+/g,' ')
    .replace(/file:\/\/\/\S+/g,' ')
    .replace(/[A-Za-z]:\\[^\s,.;:)]+/g,' ')
    .replace(/(?:^|\s)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+){2,}/g,' ')
    .replace(/\$\$[\s\S]*?\$\$/g,' ')
    .replace(/\$[^$\n]+\$/g,' ')
    .replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm,' ')
    .replace(/\|/g,', ')
    .replace(/^[ \t]*#{1,6}\s+/gm,'')
    .replace(/^[ \t]*[-*+•▪▸►]\s+/gm,'')
    .replace(/(\d+)\s*[×xX]\s*(\d+)/g,'$1 çarpı $2')
    .replace(/%(\d+(?:[.,]\d+)?)/g,'yüzde $1')
    .replace(/\b([A-Za-zÇĞİÖŞÜçğıöşü0-9]+)_([A-Za-zÇĞİÖŞÜçğıöşü0-9_]+)\b/g,(_,a,b)=>a+' '+b.replace(/_/g,' '))
    .replace(/\s*(?:→|←|↔|⇒|⇐|->)\s*/g,', ')
    .replace(/\s*=\s*/g,' eşittir ')
    .replace(/[*_`~>#\[\]{}]/g,' ')
    .replace(/[✓✗✕✔✦✨📌📋📎📄📊📘📗🖼🎬🔍✎⚡↗◐🔒🔓🗑🔖🖨🗜]/g,' ')
    .replace(/([A-Za-zÇĞİÖŞÜçğıöşü0-9])\.([A-Za-zÇĞİÖŞÜçğıöşü])/g,'$1. $2')
    .replace(/([,:;!?])([^\s\d.,:;!?])/g,'$1 $2')
    .split(/\r?\n+/)
    .map(l=>l.trim())
    .filter(Boolean)
    .map(l=>/[.!?…:;]$/.test(l)?l:(l+'.'))
    .join(' ')
    .replace(/[:;]\./g,':')
    .replace(/,\./g,'.')
    .replace(/\.{2,}/g,'.')
    .replace(/\s+([,.;:!?])/g,'$1')
    .replace(/\s{2,}/g,' ')
    .trim();
}
function splitTtsChunks(text,maxLen=300,firstMax=110){
  const sents=text.split(/(?<=[.!?…])\s+/).map(s=>s.trim()).filter(Boolean);
  const chunks=[];
  let cur='';
  let limit=firstMax;
  for(const s of sents){
    if(s.length>limit){
      if(cur){ chunks.push(cur); cur=''; limit=maxLen; }
      const parts=s.split(/(?<=[,;:])\s+/);
      let sub='';
      for(const p of parts){
        if((sub+' '+p).trim().length>limit){
          if(sub){ chunks.push(sub.trim()); limit=maxLen; }
          sub=p;
        }else sub=(sub?sub+' ':'')+p;
      }
      if(sub){
        if(chunks.length===0){ chunks.push(sub.trim()); limit=maxLen; }
        else cur=sub.trim();
      }
      continue;
    }
    if(chunks.length===0){
      chunks.push(s);
      limit=maxLen;
      continue;
    }
    if((cur+' '+s).trim().length>limit){
      if(cur) chunks.push(cur);
      cur=s;
    }else{
      cur=cur?(cur+' '+s):s;
    }
  }
  if(cur) chunks.push(cur);
  return chunks;
}
function buildTtsStreamUrl(text){
  const q=new URLSearchParams({text,voice:getTtsVoice(),rate:getTtsRate()});
  return '/api/tts/stream?'+q.toString();
}
async function fetchTtsBlobUrl(text,signal){
  const r=await fetch('/api/tts',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({text,voice:getTtsVoice(),rate:getTtsRate()}),
    signal
  });
  if(!r.ok) throw new Error('TTS HTTP '+r.status);
  const blob=await r.blob();
  return URL.createObjectURL(blob);
}
async function speakChatMsg(sessId,idx,btn){
  const wasOn=btn&&btn.classList.contains('on');
  stopChatSpeech();
  if(wasOn) return;
  const clean=cleanTextForSpeech(extractSpeechText(sessId,idx));
  if(!clean){ toast('Okunacak metin bulunamadı'); return; }
  const chunks=splitTtsChunks(clean,300,110);
  if(!chunks.length) return;
  const runId=_ttsRunId;
  const ac=new AbortController();
  _ttsAbort=ac;
  if(btn){ btn.classList.add('on','loading'); _speakingBtn=btn; }

  const playUrl=(url,isBlob=true)=>new Promise((resolve,reject)=>{
    if(runId!==_ttsRunId){ if(isBlob) URL.revokeObjectURL(url); resolve(false); return; }
    const a=new Audio();
    a.preload='auto';
    if(isBlob) a._blobUrl=url;
    _ttsAudio=a;
    const cleanup=()=>{
      if(a._blobUrl){ try{ URL.revokeObjectURL(a._blobUrl); }catch(_){} a._blobUrl=null; }
      if(_ttsAudio===a) _ttsAudio=null;
    };
    a.onplaying=()=>{ if(btn&&runId===_ttsRunId) btn.classList.remove('loading'); };
    a.onended=()=>{ cleanup(); resolve(true); };
    a.onerror=()=>{ cleanup(); reject(new Error('Ses oynatılamadı')); };
    a.src=url;
    a.play().catch(err=>{ cleanup(); reject(err); });
  });

  try{
    let nextPromise=(chunks.length>1)?fetchTtsBlobUrl(chunks[1],ac.signal):null;
    const ok0=await playUrl(buildTtsStreamUrl(chunks[0]),false);
    if(!ok0||runId!==_ttsRunId) return;
    for(let i=1;i<chunks.length;i++){
      if(runId!==_ttsRunId) return;
      const url=await nextPromise;
      if(runId!==_ttsRunId){ URL.revokeObjectURL(url); return; }
      nextPromise=(i+1<chunks.length)?fetchTtsBlobUrl(chunks[i+1],ac.signal):null;
      const ok=await playUrl(url,true);
      if(!ok) return;
    }
    if(runId===_ttsRunId) stopChatSpeech();
  }catch(e){
    if(runId!==_ttsRunId||e?.name==='AbortError') return;
    stopChatSpeech();
    if('speechSynthesis' in window){
      const voices=window.speechSynthesis.getVoices()||[];
      const trVoice=voices.find(v=>/^tr/i.test(v.lang||''));
      if(!trVoice){
        toast('⚠️ Türkçe nöral ses şu an erişilemiyor (çevrimdışı veya sunucu yeniden başlatılmadı)');
        return;
      }
      const u=new SpeechSynthesisUtterance(clean);
      u.voice=trVoice; u.lang='tr-TR'; u.rate=0.95;
      u.onend=u.onerror=()=>stopChatSpeech();
      if(btn){ btn.classList.add('on'); _speakingBtn=btn; }
      window.speechSynthesis.speak(u);
    }else{
      toast('⚠️ Sesli okuma başlatılamadı');
    }
  }
}
function printChatMsg(sessId,idx){
  const s=ai[sessId], m=s&&s.msgs&&s.msgs[idx];
  if(!m) return;
  const d=extractMsgCleanHtml(m);
  const frame=document.createElement('iframe');
  frame.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc=frame.contentDocument||frame.contentWindow.document;
  doc.open();
  doc.write(`<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>AgyDesk Çıktısı</title>
<link rel="stylesheet" href="/vendor/katex/katex.min.css">
<style>@page{size:A4 portrait;margin:14mm}body{font:11pt/1.55 'Instrument Sans',system-ui,sans-serif;color:#111;background:#fff;margin:0}h1,h2,h3{margin:12px 0 6px;break-after:avoid}pre{background:#f5f5f5;border:1px solid #ddd;padding:10px;border-radius:6px;white-space:pre-wrap;font:9.5pt/1.45 Consolas,monospace}table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #ccc;padding:5px 7px;text-align:left}th{background:#f2f2f2}blockquote{border-left:3px solid #888;margin:8px 0;padding:4px 10px;color:#333}</style>
</head><body>${d.innerHTML}</body></html>`);
  doc.close();
  setTimeout(()=>{ try{ frame.contentWindow.focus(); frame.contentWindow.print(); } finally{ setTimeout(()=>frame.remove(),1500); } },250);
}
function upgradeLegacyHeadings(html,sessId=''){
  if(!html) return html;
  let out=String(html);
  if(out.includes('####')){
    out=out.replace(/<p>\s*(#{4,6})\s+([\s\S]*?)<\/p>/g,(_,hs,t)=>`<h${hs.length}>${t}</h${hs.length}>`);
  }
  if(out.includes('Uygulamada/tarayıcıda aç')){
    out=out.replace(/Sol tık: Sağ panelde önizle · Orta tık \(scroll\): Uygulamada\/tarayıcıda aç · Sağ tık: Klasörde göster/g,'Sol tık: Sağ panelde önizle · Orta tık (scroll): Yeni sekmede aç · Sağ tık: Seçenekler');
  }
  if(out.includes('Orta tık (scroll): Uygulamada aç')){
    out=out.replace(/Orta tık \(scroll\): Uygulamada aç · Çift tıkla: Sekmede tam ekran aç/g,'Orta tık (scroll): Yeni sekmede aç · Sağ tık: Seçenekler');
  }
  if(out.includes('<img')&&out.includes('/api/raw/')){
    const base=(sessId&&sessId.startsWith('src_ai__'))?sessId.slice(8):'';
    out=out.replace(/<img\b[^>]*>/gi,tag=>{
      const sm=tag.match(/\bsrc="([^"]+)"/i);
      if(!sm||!sm[1].includes('/api/raw/')||sm[1].includes('/api/raw/.chat_images/')) return tag;
      const rawSrc=sm[1].replace(/&amp;/g,'&');
      const rel=normalizeVaultAssetRel(rawSrc,base);
      if(!rel) return tag;
      const nextUrl=rawUrlForRel(rel);
      const safeUrl=escAttr(nextUrl), safeRel=escAttr(rel);
      let next=tag.replace(/\bsrc="[^"]*"/i,`src="${safeUrl}"`);
      if(/\bdata-rel="[^"]*"/i.test(next)) next=next.replace(/\bdata-rel="[^"]*"/i,`data-rel="${safeRel}"`);
      if(/\bdata-alt="[^"]*"/i.test(next)) next=next.replace(/\bdata-alt="[^"]*"/i,`data-alt="${safeUrl}"`);
      return next;
    });
  }
  if((out.includes('\\dddot')||out.includes('\\ddddot'))&&typeof window!=='undefined'&&window.katex&&typeof document!=='undefined'){
    const tmp=document.createElement('div');
    tmp.innerHTML=out;
    let changed=false;
    tmp.querySelectorAll('.katex-display, .katex').forEach(el=>{
      if(el.classList.contains('katex')&&el.parentElement&&el.parentElement.classList.contains('katex-display')) return;
      const ann=el.querySelector('annotation[encoding="application/x-tex"]');
      if(!ann) return;
      const tex=ann.textContent||'';
      if(!tex.includes('\\dddot')&&!tex.includes('\\ddddot')) return;
      const isDisp=el.classList.contains('katex-display');
      try{
        const wrap=document.createElement('span');
        wrap.innerHTML=katex.renderToString(tex,{displayMode:isDisp,throwOnError:false,macros:KATEX_MACROS});
        if(wrap.firstChild){ el.replaceWith(wrap.firstChild); changed=true; }
      }catch(e){}
    });
    if(changed) out=tmp.innerHTML;
  }
  return out;
}
const TR_MONTHS_SHORT=['Oca','Şub','Mar','Nis','May','Haz','Tem','Ağu','Eyl','Eki','Kas','Ara'];
function nowMsgTs(){ return Date.now()/1000; }
function formatMsgTime(ts){
  const n=Number(ts);
  if(!n||!Number.isFinite(n)) return null;
  const d=new Date(n>1e12?n:n*1000);
  if(Number.isNaN(d.getTime())) return null;
  const pad=v=>String(v).padStart(2,'0');
  const hhmm=`${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const now=new Date();
  const sameDay=(a,b)=>a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();
  let label=hhmm;
  if(!sameDay(d,now)){
    const yest=new Date(now.getFullYear(),now.getMonth(),now.getDate()-1);
    if(sameDay(d,yest)) label=`Dün ${hhmm}`;
    else if(d.getFullYear()===now.getFullYear()) label=`${d.getDate()} ${TR_MONTHS_SHORT[d.getMonth()]} ${hhmm}`;
    else label=`${pad(d.getDate())}.${pad(d.getMonth()+1)}.${d.getFullYear()} ${hhmm}`;
  }
  const title=d.toLocaleString('tr-TR',{day:'2-digit',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  return {label,title};
}
function renderMsgRowHtml(sessId,x,i,isStudy){
  const sid=escAttr(sessId);
  const clsMe=isStudy?'sc-msg me':'msg me';
  const clsAi=isStudy?'sc-msg a':'msg';
  const rowBase=isStudy?'msg-row sc-row':'msg-row';
  if(x.ap||x.authCard) return `<div class="${rowBase} a"><div class="${clsAi}">${x.h}</div></div>`;
  const tInfo=formatMsgTime(x.ts);
  const timeHtml=tInfo?`<span class="msg-time" title="${escAttr(tInfo.title)}">${escHtml(tInfo.label)}</span>`:'';
  if(x.w==='me'){
    const actHtml=`<div class="msg-act"><button type="button" class="mact" onclick="copyChatMsg('${sid}',${i},this)" title="İstem metnini kopyala">${MSG_ICONS.copy}</button><button type="button" class="mact" onclick="editChatMsg('${sid}',${i})" title="Düzenlemek için kutuya al">${MSG_ICONS.edit}</button><button type="button" class="mact" onclick="resendChatMsg('${sid}',${i})" title="Bu istemi tekrar gönder">${MSG_ICONS.retry}</button></div>`;
    return `<div class="${rowBase} me" data-sess="${sid}" data-idx="${i}"><div class="${clsMe}">${x.h}</div><div class="msg-foot">${actHtml}${timeHtml}</div></div>`;
  }
  const actHtml=`<div class="msg-act"><button type="button" class="mact" onclick="copyChatMsg('${sid}',${i},this)" title="Yanıtı kopyala">${MSG_ICONS.copy}</button><button type="button" class="mact" onclick="regenChatMsg('${sid}',${i})" title="Yanıtı yeniden üret">${MSG_ICONS.retry}</button><button type="button" class="mact" onclick="appendChatMsgToNote('${sid}',${i},this)" title="Açık olan nota ekle">${MSG_ICONS.note}</button><button type="button" class="mact" onclick="saveChatMsgToStudio('${sid}',${i},this)" title="Studio notlarına sabitle">${MSG_ICONS.pin}</button><button type="button" class="mact" onclick="saveChatMsgToNotebook('${sid}',${i},this)" title="Kayıtlara kaydet">${MSG_ICONS.bookmark}</button><button type="button" class="mact" onclick="speakChatMsg('${sid}',${i},this)" oncontextmenu="openTtsVoiceMenu(event,this)" title="Sesli oku / durdur (Sağ tık: ses motoru ve hız)">${MSG_ICONS.speak}</button><button type="button" class="mact" onclick="printChatMsg('${sid}',${i})" title="A4 yazdır">${MSG_ICONS.print}</button></div>`;
  return `<div class="${rowBase} a" data-sess="${sid}" data-idx="${i}"><div class="${clsAi}">${upgradeLegacyHeadings(x.h,sessId)}</div><div class="msg-foot">${timeHtml}${actHtml}</div></div>`;
}
function currentEffortLabel(){
  const found=EFFORTS.find(e=>e.id===curEffort);
  return found?found.label:'Low';
}
function currentModelPrefLabel(){
  const found=MODEL_PREFS.find(m=>m.id===curModelPref);
  return found?found.short:'Oto';
}
function syncUnifiedModelPills(){
  const effTxt=currentModelPrefLabel()+' · '+currentEffortLabel();
  $$('.gem-unified-pill').forEach(btn=>{
    const sid=btn.dataset.msess;
    const m=(ai[sid]&&ai[sid].mode)||'y';
    const eEl=btn.querySelector('.gem-u-eff');
    const mEl=btn.querySelector('.gem-u-mode');
    if(eEl) eEl.textContent=effTxt;
    if(mEl){
      mEl.textContent=(MODES[m]&&MODES[m].n)||'Akıllı';
      mEl.className='gem-u-mode mode-'+m;
    }
    btn.title=btn.dataset.showmode==='0'
      ? `Model & Düşünme Derinliği: ${effTxt}`
      : `Model: ${effTxt} · İzin: ${(MODES[m]&&MODES[m].d)||''} (Shift+Tab)`;
  });
}
function closeGemModelMenu(){
  const m=$('#gemModelMenu');
  if(m) m.remove();
}
function toggleGemModelMenu(btn,sid,showMode=true){
  const existing=$('#gemModelMenu');
  if(existing){
    const same=existing.dataset.sid===sid&&existing.dataset.sm===(showMode?'1':'0');
    existing.remove();
    if(same) return;
  }
  const curM=(ai[sid]&&ai[sid].mode)||'y';
  const menu=document.createElement('div');
  menu.id='gemModelMenu';
  menu.className='gem-model-menu';
  menu.dataset.sid=sid;
  menu.dataset.sm=showMode?'1':'0';
  menu.innerHTML=`
    <div class="gmm-sec">Model</div>
    ${MODEL_PREFS.map(mp=>`<button type="button" class="gmm-item${mp.id===curModelPref?' on':''}" onclick="setModelPref('${mp.id}');closeGemModelMenu()">
      <span class="gmm-main">${mp.label}</span>
      <span class="gmm-sub">${mp.tip}</span>
      <span class="gmm-chk">${mp.id===curModelPref?'✓':''}</span>
    </button>`).join('')}
    <div class="gmm-div"></div>
    <div class="gmm-sec">Düşünme Derinliği</div>
    ${EFFORTS.map(e=>`<button type="button" class="gmm-item${e.id===curEffort?' on':''}" onclick="setEffort('${e.id}');closeGemModelMenu()">
      <span class="gmm-main">${currentModelPrefLabel()} · ${e.label}</span>
      <span class="gmm-sub">${e.tip}</span>
      <span class="gmm-chk">${e.id===curEffort?'✓':''}</span>
    </button>`).join('')}
    ${showMode?`<div class="gmm-div"></div>
    <div class="gmm-sec">İzin Modu</div>
    ${Object.entries(MODES).map(([k,m])=>`<button type="button" class="gmm-item${k===curM?' on':''}" onclick="setMode2('${escAttr(sid)}','${k}');closeGemModelMenu()">
      <span class="gmm-main mode-${k}">${m.n}</span>
      <span class="gmm-sub">${m.d}</span>
      <span class="gmm-chk mode-${k}">${k===curM?'✓':''}</span>
    </button>`).join('')}`:''}
  `;
  document.body.appendChild(menu);
  const r=btn.getBoundingClientRect();
  const mw=menu.offsetWidth||256, mh=menu.offsetHeight||200;
  const left=Math.max(10,Math.min(window.innerWidth-mw-10,r.right-mw));
  const top=Math.max(10,r.top-mh-8);
  menu.style.left=left+'px';
  menu.style.top=top+'px';
  setTimeout(()=>{
    const onDoc=ev=>{
      if(!menu.isConnected){ document.removeEventListener('mousedown',onDoc); document.removeEventListener('keydown',onKey); return; }
      if(!menu.contains(ev.target)&&ev.target!==btn&&!btn.contains(ev.target)){ closeGemModelMenu(); document.removeEventListener('mousedown',onDoc); document.removeEventListener('keydown',onKey); }
    };
    const onKey=ev=>{
      if(ev.key==='Escape'){ closeGemModelMenu(); document.removeEventListener('mousedown',onDoc); document.removeEventListener('keydown',onKey); }
    };
    document.addEventListener('mousedown',onDoc);
    document.addEventListener('keydown',onKey);
  },0);
}
let memoryEnabled=true;
try{ memoryEnabled=localStorage.getItem('agydesk_memory_enabled')!=='0'; }catch(e){}
function syncMemoryTogglePills(){
  $$('.mem-toggle').forEach(btn=>{
    btn.classList.toggle('on',memoryEnabled);
    btn.title=memoryEnabled
      ?'İkinci Beyin Hafızası AÇIK (Tıkla: Kapatıp 0 token harca)'
      :'İkinci Beyin Hafızası KAPALI (Tıkla: Aç)';
  });
}
function toggleMemoryEnabled(e){
  if(e) e.stopPropagation();
  memoryEnabled=!memoryEnabled;
  try{ localStorage.setItem('agydesk_memory_enabled',memoryEnabled?'1':'0'); }catch(err){}
  syncMemoryTogglePills();
  toast(memoryEnabled?'🧠 İkinci Beyin hafızası açıldı':'🧠 İkinci Beyin hafızası kapatıldı (0 hafıza tokenı)');
}
function openNoteFromMem(rel,title){
  closeMemoryModal();
  if(typeof openDocInTab==='function') openDocInTab(rel,title||rel.split('/').pop());
}
const MEM_REJ_KEY='agydesk_mem_rejected';
function memHash(s){ let h=5381; s=String(s||''); for(let i=0;i<s.length;i++){ h=((h<<5)+h+s.charCodeAt(i))|0; } return (h>>>0).toString(36)+s.length.toString(36); }
function memRejList(){
  try{ const a=JSON.parse(localStorage.getItem(MEM_REJ_KEY)||'[]'); return Array.isArray(a)?a:[]; }catch(_){ return []; }
}
// Bar kimliği: başlık metni + tüm chip geri bildirim verileri (kayıtlı HTML'de de aynı kalır)
function memBarSig(bar){
  const head=(bar.querySelector('span')||{}).textContent||'';
  const fbs=[...new Set([...bar.querySelectorAll('[data-fb]')].map(b=>b.dataset.fb))].join('|');
  return memHash(bar.className+'#'+head+'#'+fbs);
}
function memItemRejKey(el){
  const bar=el.closest('.mem-chip-bar, .mem-suggest-bar'); if(!bar) return '';
  const wrap=el.closest('.mem-chip-wrap, .mem-sug-item'); if(!wrap) return '';
  const b=wrap.querySelector('[data-fb]'); if(!b) return '';
  return memBarSig(bar)+'::'+memHash(b.dataset.fb);
}
function memRejPersist(el){
  const k=memItemRejKey(el); if(!k) return;
  try{
    const a=memRejList(); if(!a.includes(k)) a.push(k);
    localStorage.setItem(MEM_REJ_KEY,JSON.stringify(a.slice(-800)));
  }catch(_){}
}
function memApplyRejected(root){
  const set=new Set(memRejList());
  (root||document).querySelectorAll('.mem-chip-wrap, .mem-sug-item').forEach(w=>{
    if(w.dataset.memRejChecked) return;
    w.dataset.memRejChecked='1';
    const b=w.querySelector('[data-fb]'); if(!b) return;
    if(w.classList.contains('mem-chip-rejected') && w.classList.contains('mem-chip-wrap')){ memMarkUndo(w); return; }
    if(!set.has(memItemRejKey(b))) return;
    w.classList.add('mem-chip-rejected');
    if(w.classList.contains('mem-sug-item')) w.style.display='none'; else memMarkUndo(w);
  });
}
function memRejRemove(el){
  const k=memItemRejKey(el); if(!k) return;
  try{ localStorage.setItem(MEM_REJ_KEY,JSON.stringify(memRejList().filter(x=>x!==k))); }catch(_){}
}
// Reddedilmiş chip'te × yerine ↶ (geri al) düğmesi göster
function memMarkUndo(w){
  const x=w.querySelector('.mem-chip-x'); if(!x) return;
  x.textContent='↶';
  x.title='İlgisiz işaretini geri al';
  x.setAttribute('onclick',"memUndoReject(event,this)");
  x.style.pointerEvents='auto';
  x.style.opacity='1';
  x.style.textDecoration='none';
}
async function memUndoReject(ev, el){
  if(ev) ev.stopPropagation();
  let p={};
  try{ p=JSON.parse(decodeURIComponent(el.dataset.fb||'')); }catch(_){}
  let note='';
  try{
    p.signal='undo_reject';
    let r=null;
    try{ r=await api('/api/memory/feedback', p); }catch(e){ r={ok:false,error:String(e&&e.message||e)}; }
    if(r&&r.ok===false){
      const er=String(r.error||'');
      if(er.indexOf('Geçersiz sinyal')>=0){
        // eski sürüm sunucu: yaklaşık geri alma (onay)
        p.signal='confirm';
        await api('/api/memory/feedback', p);
        note=' (yaklaşık)';
      }else if(er.indexOf('ret kayd')>=0){
        note=' (sunucuda ret kaydı yoktu)';
      }else{ throw new Error(er||'geri alınamadı'); }
    }
    memRejRemove(el);
    const wrap=el.closest('.mem-chip-wrap');
    if(wrap){
      wrap.classList.remove('mem-chip-rejected');
      wrap.dataset.memRejChecked='1';
    }
    el.textContent='×';
    el.title='Bu öğe konuyla ilgisizdi';
    el.setAttribute('onclick',"sendMemFeedbackEl(event,this,'reject',false)");
    el.style.pointerEvents=''; el.style.opacity=''; el.style.textDecoration='';
    toast('↶ İlgisiz işareti geri alındı'+note);
  }catch(e){ toast('⚠ '+e.message); }
}
(function(){
  let pend=false;
  const run=()=>{ pend=false; try{ memApplyRejected(document); }catch(_){} };
  const start=()=>{
    new MutationObserver(()=>{ if(!pend){ pend=true; requestAnimationFrame(run); } })
      .observe(document.body,{childList:true,subtree:true});
    run();
  };
  if(document.body) start(); else document.addEventListener('DOMContentLoaded',start);
})();
function encodeMemFbAttr(obj){
  return encodeURIComponent(JSON.stringify(obj||{}));
}
async function sendMemFeedbackEl(ev, el, signal, openAfter){
  if(ev) ev.stopPropagation();
  let p={};
  try{ p=JSON.parse(decodeURIComponent(el.dataset.fb||'')); }catch(_){}
  p.signal=signal;
  try{
    const r=await api('/api/memory/feedback', p);
    if(signal==='reject') memRejPersist(el);
    const wrap=el.closest('.mem-chip-wrap, .mem-sug-item');
    if(wrap){
      if(signal==='reject'){
        wrap.classList.add('mem-chip-rejected');
        if(wrap.classList.contains('mem-sug-item')) wrap.style.display='none'; else memMarkUndo(wrap);
      }else{
        wrap.classList.add('mem-sug-confirmed');
        el.disabled=true;
      }
    }
    const autoTxt=r&&r.auto_action?(r.auto_action==='pair_blocked'?' (çift otomatik bloklandı)':' (otomatik ayıklandı)'):'';
    toast(signal==='reject'?`✓ İlgisiz işaretlendi${autoTxt} · ↶ ile geri alınır`:'✓ Onaylandı · bağ güçlendi');
    if(openAfter&&p.item_kind==='node'&&p.item_key&&typeof openDocInTab==='function'){
      openDocInTab(p.item_key, p.title||p.item_key.split('/').pop());
    }else if(openAfter&&p.item_kind==='pin'){
      openMemoryModal('recent');
    }
  }catch(e){ toast('⚠ '+e.message); }
}
function renderMemoryHitChipsHtml(mh){
  if(!mh||(!Array.isArray(mh.nodes)&&!Array.isArray(mh.memories)&&!Array.isArray(mh.pinned))) return '';
  const nodes=Array.isArray(mh.nodes)?mh.nodes:[];
  const mems=Array.isArray(mh.memories)?mh.memories:[];
  const pins=Array.isArray(mh.pinned)?mh.pinned:[];
  const total=nodes.length+mems.length+pins.length;
  if(!total) return '';
  const surf=mh.surface||'agydesk_ai';
  const chips=[];
  pins.forEach(p=>{
    const fb=encodeMemFbAttr({surface:surf,area:p.scope||'',concept:'',item_kind:'pin',item_key:String(p.id||p.topic||''),reason:'chip'});
    chips.push(`<span class="mem-chip-wrap"><span class="mem-chip" onclick="openMemoryModal('recent')" title="Kalıcı hafıza">📌 ${escHtml(p.topic||'Kalıcı')}</span><button type="button" class="mem-chip-x" data-fb="${fb}" onclick="sendMemFeedbackEl(event,this,'reject',false)" title="Bu kalıcı hafıza konuyla ilgisizdi">×</button></span>`);
  });
  nodes.forEach(n=>{
    const r=escAttr(n.path||''), t=escAttr(n.title||'Not');
    const hopTag=n.hop>0?`<small style="opacity:.7">${n.hop}·</small>`:'';
    const rsn=n.hop>=2?'hop2':((nodes[0]&&nodes[0].path&&nodes[0].path!==n.path&&n.domain!==nodes[0].domain)?`pair:${nodes[0].path}::${n.path}`:'chip');
    const fb=encodeMemFbAttr({surface:surf,area:n.domain||'',concept:n.via||'',item_kind:'node',item_key:n.path||'',reason:rsn});
    chips.push(`<span class="mem-chip-wrap"><button type="button" class="mem-chip" onclick="openNoteFromMem('${r}','${t}')" title="${escAttr(n.path||'')} (skor ${n.score||0})">🔗 ${hopTag}${escHtml(n.title||n.path)}</button><button type="button" class="mem-chip-x" data-fb="${fb}" onclick="sendMemFeedbackEl(event,this,'reject',false)" title="Bu not konuyla ilgisizdi">×</button></span>`);
  });
  mems.forEach(m=>{
    const fb=encodeMemFbAttr({surface:surf,area:'',concept:'',item_kind:'mem',item_key:String(m.id||''),reason:'chip'});
    chips.push(`<span class="mem-chip-wrap"><span class="mem-chip" onclick="openMemoryModal('recent')" title="${escAttr(m.summary||'')}">💬 ${escHtml(m.session||'Geçmiş')}</span><button type="button" class="mem-chip-x" data-fb="${fb}" onclick="sendMemFeedbackEl(event,this,'reject',false)" title="Bu geçmiş konuşma ilgisizdi">×</button></span>`);
  });
  return `<div class="mem-chip-bar" title="Bu yanıtta modele verilen hafıza bağlamı (× ilgisiz bildir)"><span>🧠 ~${mh.est_tokens||0} tok · ${mh.latency_ms||0} ms</span>${chips.join('')}</div>`;
}
function renderMemorySuggestHtml(ms){
  if(!ms||!Array.isArray(ms.suggestions)||!ms.suggestions.length) return '';
  const surf=ms.surface||'agydesk_ai';
  const items=ms.suggestions.slice(0,2).map(sg=>{
    const rsn=sg.hop>=2?'hop2':(sg.reason||'gray_zone');
    const fb=encodeMemFbAttr({surface:surf,area:sg.area||'',concept:sg.via||'',item_kind:sg.kind||'node',item_key:sg.key||sg.path||'',title:sg.title||'',reason:rsn});
    const openFn=sg.kind==='pin'?"openMemoryModal('recent')":`openNoteFromMem('${escAttr(sg.path||'')}','${escAttr(sg.title||'Not')}')`;
    const tag=sg.reason==='conflict'?'⚖ çakışma':'❓ gri bölge';
    return `<span class="mem-sug-item"><button type="button" class="mem-chip" onclick="${openFn}" title="${escAttr(sg.path||sg.area||'')} · skor ${sg.score||0} (${tag})">${sg.kind==='pin'?'📌':'📄'} ${escHtml(sg.title||sg.key)}</button><button type="button" class="mem-sug-btn ok" data-fb="${fb}" onclick="sendMemFeedbackEl(event,this,'confirm',true)" title="İlgili bağlam — onayla ve aç">Evet ✓</button><button type="button" class="mem-sug-btn no" data-fb="${fb}" onclick="sendMemFeedbackEl(event,this,'reject',false)" title="İlgisiz — zayıflat">İlgisiz ×</button></span>`;
  }).join('');
  return `<div class="mem-suggest-bar" title="Eşik altı belirsiz öneri (ekstra token yakmaz)"><span>🧭 İlgili bağlam mı?</span>${items}</div>`;
}
function gemComposerHtml(opts){
  const sid=escAttr(opts.sessId);
  const cls='gem-box'+(opts.compact?' exp gem-compact':'');
  const att=opts.attachId?`<div class="chat-att-bar gem-att-bar" id="${escAttr(opts.attachId)}"></div>`:'';
  const curM=(ai[opts.sessId]&&ai[opts.sessId].mode)||'y';
  const showMode=Boolean(opts.showMode);
  const effControl=`<button type="button" class="gem-eff-pill gem-unified-pill" data-msess="${sid}" data-showmode="${showMode?'1':'0'}" onclick="toggleGemModelMenu(this,'${sid}',${showMode})" title="${showMode?'Model, düşünme derinliği & İzin modu (Shift+Tab)':'Model & Düşünme Derinliği (Effort)'}"><span class="gem-u-eff">${currentModelPrefLabel()} · ${currentEffortLabel()}</span>${showMode?`<span class="gem-u-sep">·</span><span class="gem-u-mode mode-${curM}">${(MODES[curM]&&MODES[curM].n)||'Akıllı'}</span>`:''}<svg class="gem-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button>`;
  return `<div class="gem-wrap"><div class="${cls}" data-gem-sess="${sid}">
    ${att}
    <textarea id="${opts.inputId}" rows="1" placeholder="${escAttr(opts.placeholder||"AgyDesk'e sorun…")}"></textarea>
    <button class="gem-ic gem-plus" type="button" title="Ekle: Görsel, Skill veya Bağlam" onclick="toggleGemPlusMenu(this,'${sid}','${opts.inputId}')"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></button>
    <div class="gem-right">
      ${effControl}
      <button class="gem-ic mem-toggle${memoryEnabled?' on':''}" type="button" title="İkinci Beyin Hafızası (açık/kapalı)" onclick="toggleMemoryEnabled(event)">🧠</button>
      <button class="gem-ic gem-mic" type="button" title="Sesle yaz (Türkçe dikte)" onclick="toggleGemMic(this,'${opts.inputId}')"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4M8 21h8"/></svg></button>
      <button class="gem-send" id="${opts.sendId}" type="button" title="Gönder (Enter)"><svg class="ic-up" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg><svg class="ic-stop" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="display:none"><rect x="5" y="5" width="14" height="14" rx="2.5"/></svg></button>
    </div>
  </div>${opts.showDisclaimer?`<div class="gem-note">${opts.disclaimer||'AgyDesk yerel not ve kaynaklarla çalışır · Ctrl+V görsel · / komut'}</div>`:''}</div>`;
}
let _gemMeasureCtx=null;
function measureGemTextWidth(inputEl,text){
  if(!text) return 0;
  if(!_gemMeasureCtx){
    const c=document.createElement('canvas');
    _gemMeasureCtx=c.getContext('2d');
  }
  if(!_gemMeasureCtx) return text.length*8;
  const cs=getComputedStyle(inputEl);
  _gemMeasureCtx.font=`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return _gemMeasureCtx.measureText(text).width;
}
function syncGemBoxState(inputEl){
  if(!inputEl) return;
  const box=inputEl.closest('.gem-box'); if(!box) return;
  const sid=box.dataset.gemSess, s=ai[sid];
  const hasAtt=Boolean(s&&((s.attachments&&s.attachments.length)||(s.sources&&s.sources.length)));
  const val=inputEl.value||'';
  const hasVal=val.trim().length>0||hasAtt;
  const isCompact=box.classList.contains('gem-compact');
  const wasExp=box.classList.contains('exp');
  let isMulti=isCompact||hasAtt||val.includes('\n');
  if(!isMulti&&val.length>0){
    const plusEl=box.querySelector('.gem-plus');
    const rightEl=box.querySelector('.gem-right');
    const singleAvailW=wasExp
      ? Math.max(80,box.clientWidth-20-(plusEl?plusEl.offsetWidth:34)-(rightEl?rightEl.offsetWidth:180)-12-8)
      : Math.max(80,inputEl.clientWidth-8);
    const textW=measureGemTextWidth(inputEl,val);
    const threshold=wasExp?singleAvailW-36:singleAvailW-24;
    isMulti=textW>=threshold||(!wasExp&&inputEl.scrollHeight>42);
  }
  box.classList.toggle('has-val',hasVal);
  box.classList.toggle('exp',isMulti);
  if(wasExp!==isMulti) autoGrow(inputEl);
  const running=Boolean(s&&(s.running||s.pending));
  box.classList.toggle('is-running',running);
  const sendBtn=box.querySelector('.gem-send');
  if(sendBtn) sendBtn.title=running?'Durdur':'Gönder (Enter)';
}
function syncAllGemBoxes(){
  $$('.gem-box textarea').forEach(syncGemBoxState);
}
let _gemPlusMenu=null;
function closeGemPlusMenu(){
  if(_gemPlusMenu){ _gemPlusMenu.remove(); _gemPlusMenu=null; }
}
function toggleGemPlusMenu(btn,sessId,inputId){
  if(_gemPlusMenu){ closeGemPlusMenu(); return; }
  const menu=document.createElement('div');
  menu.className='gem-plus-menu';
  const hasNote=String(active).startsWith('note:');
  menu.innerHTML=`
    <button type="button" class="gem-pm-item" data-act="img">🖼 Görsel ekle</button>
    <button type="button" class="gem-pm-item" data-act="slash">⚡ Skill / komut ekle (/)</button>
    ${hasNote?'<button type="button" class="gem-pm-item" data-act="note">📄 Açık notu soruya bağla</button>':''}
    <div class="gem-pm-sep"></div>
    <button type="button" class="gem-pm-item" data-act="ozet">☰ Kaynakları özetle</button>
    <button type="button" class="gem-pm-item" data-act="fisle">▤ A4 sınav föyü üret</button>
  `;
  document.body.appendChild(menu);
  const r=btn.getBoundingClientRect();
  const mh=menu.offsetHeight||180, mw=menu.offsetWidth||210;
  menu.style.left=Math.max(8,Math.min(r.left,innerWidth-mw-8))+'px';
  menu.style.top=Math.max(8,r.top-mh-8)+'px';
  _gemPlusMenu=menu;
  menu.onclick=e=>{
    const it=e.target.closest('.gem-pm-item'); if(!it) return;
    const act=it.dataset.act, inp=$('#'+inputId);
    closeGemPlusMenu();
    if(act==='img'){ pickChatImages(sessId); return; }
    if(act==='slash'&&inp){ inp.value=(inp.value?inp.value+' ':'')+'/'; autoGrow(inp); syncGemBoxState(inp); inp.focus(); inp.setSelectionRange(inp.value.length,inp.value.length); syncAiSlash(inp); return; }
    if(act==='note'&&inp&&hasNote){ const t=(noteCache[active]&&noteCache[active].title)||active.slice(5); inp.value=`"${t}" notuma göre: `+(inp.value||''); autoGrow(inp); syncGemBoxState(inp); inp.focus(); return; }
    if((act==='ozet'||act==='fisle')&&SK[act]){ aiSend(sessId,SK[act].prompt||('/'+act),act); }
  };
  setTimeout(()=>{
    const onDoc=ev=>{ if(!menu.contains(ev.target)&&ev.target!==btn){ closeGemPlusMenu(); document.removeEventListener('mousedown',onDoc); } };
    document.addEventListener('mousedown',onDoc);
  },0);
}
let _gemRec=null, _gemRecBtn=null;
function toggleGemMic(btn,inputId){
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SR){ toast('🎙 Bu tarayıcı sesli dikteyi desteklemiyor'); return; }
  if(_gemRec){
    try{ _gemRec.stop(); }catch(e){}
    return;
  }
  const inp=$('#'+inputId); if(!inp) return;
  const rec=new SR();
  rec.lang='tr-TR'; rec.continuous=false; rec.interimResults=false;
  _gemRec=rec; _gemRecBtn=btn;
  btn.classList.add('recording');
  rec.onresult=e=>{
    const transcript=[...e.results].map(r=>r[0]&&r[0].transcript||'').join(' ').trim();
    if(transcript){
      inp.value=(inp.value?inp.value.trimEnd()+' ':'')+transcript;
      autoGrow(inp); syncGemBoxState(inp); inp.focus();
    }
  };
  rec.onerror=ev=>{ if(ev.error!=='aborted') toast('🎙 Mikrofon hatası: '+ev.error); };
  rec.onend=()=>{
    if(_gemRecBtn) _gemRecBtn.classList.remove('recording');
    _gemRec=null; _gemRecBtn=null;
  };
  try{ rec.start(); }catch(e){ btn.classList.remove('recording'); _gemRec=null; _gemRecBtn=null; }
}
function isEmptyAiWelcome(id){
  if(!id||isSideId(id)||!isAI(id)) return false;
  const s=ai[id];
  return Boolean(s&&!hasChatActivity(s)&&!s.running&&!s.pending);
}
function aiHeroHtml(){
  return `<div class="ai-hero">
    <div class="ai-hero-mark" aria-hidden="true">◆</div>
    <h1 class="ai-hero-title">Tekrar hoş geldin, Cavit</h1>
    <p class="ai-hero-sub">CLI çalışma alanı · Kaynak eklemek için sol panelden dosya sürükleyip bırak</p>
  </div>`;
}
function aiBody(id){
  const s=ai[id];
  if(isEmptyAiWelcome(id)) return aiHeroHtml();
  const live=(s.running&&s.streamText)?`<div class="msg-row a"><div class="msg a live-stream" data-sid="${escAttr(id)}">${escHtml(s.streamText)}</div></div>`:'';
  return (s.caveman?'<div class="mchip">🪨 caveman modu açık</div>':'')+s.msgs.map((x,i)=>renderMsgRowHtml(id,x,i,false)).join('')+live+
    (s.running?`<div class="run" data-run-sid="${escAttr(id)}"><span class="spin"></span> <span data-step-sid="${escAttr(id)}">${escHtml(s.step||'Çalışıyor…')}</span></div>`:'');
}
function updateChatStepInPlace(sid,stepText){
  const els=$$('[data-step-sid]').filter(el=>el.dataset.stepSid===sid);
  if(!els.length) return false;
  els.forEach(el=>{ el.textContent=stepText||'Çalışıyor…'; });
  return true;
}
function updateChatDeltaInPlace(sid,streamText){
  let liveEls=$$('.live-stream').filter(el=>el.dataset.sid===sid);
  if(!liveEls.length){
    const runEls=$$('[data-run-sid]').filter(el=>el.dataset.runSid===sid);
    if(!runEls.length) return false;
    runEls.forEach(runEl=>{
      if(runEl.closest('#scChat')){
        const d=document.createElement('div');
        d.className='sc-msg a live-stream';
        d.dataset.sid=sid;
        runEl.parentNode.insertBefore(d,runEl);
      }else{
        const row=document.createElement('div');
        row.className='msg-row a';
        const d=document.createElement('div');
        d.className='msg a live-stream';
        d.dataset.sid=sid;
        row.appendChild(d);
        runEl.parentNode.insertBefore(row,runEl);
      }
    });
    liveEls=$$('.live-stream').filter(el=>el.dataset.sid===sid);
  }
  if(!liveEls.length) return false;
  liveEls.forEach(el=>{
    const sc=el.closest('#aichat, #chat, #scChat');
    const atBottom=!sc||(sc.scrollHeight-sc.clientHeight-sc.scrollTop)<120;
    el.textContent=streamText;
    if(sc&&atBottom) sc.scrollTop=sc.scrollHeight;
  });
  return true;
}
function scrollChatToLastReply(c,s){
  if(!c||!s||!s._scrollToLastReply) return false;
  const rows=c.querySelectorAll('.msg-row.a');
  const last=rows.length?rows[rows.length-1]:null;
  s._scrollToLastReply=false;
  if(!last) return false;
  const cRect=c.getBoundingClientRect();
  const rRect=last.getBoundingClientRect();
  c.scrollTop=Math.max(0,c.scrollTop+(rRect.top-cRect.top)-10);
  return true;
}
function renderSideAi(){
  const c=$('#chat'), s=ai.side_ai;
  if(!c||!s) return;
  const prevLen=c.dataset.msgCount?+c.dataset.msgCount:-1;
  const prevScroll=c.scrollTop;
  const nearBottom=prevLen<0||(c.scrollHeight-c.clientHeight-c.scrollTop)<80;
  c.innerHTML=aiBody('side_ai');
  c.dataset.msgCount=String(s.msgs.length);
  let pinBottom=false;
  if(scrollChatToLastReply(c,s)){
    pinBottom=false;
  }else if(s.msgs.length!==prevLen||nearBottom){
    c.scrollTop=c.scrollHeight;
    pinBottom=true;
  }else{
    c.scrollTop=prevScroll;
  }
  const stBtn=$('#sideAiStop');
  if(stBtn) stBtn.style.display=(s.running||s.pending)?'inline-flex':'none';
  syncAllGemBoxes();
  runMermaid('#chat .mermaid',false,pinBottom?()=>{ if($('#chat')) $('#chat').scrollTop=$('#chat').scrollHeight; }:null);
  if(active==='studychat'&&$('#scChat')) renderStudyChatBody();
}
function clearSideAi(){
  api('/api/clear',{session:'side_ai'}).catch(()=>{});
  ai.side_ai.msgs=[{w:'a',h:'🧹 Sohbet bağlamı sıfırlandı. Seçili kaynaklarınla yeni bir soru sorabilirsin.'}];
  ai.side_ai.running=false; ai.side_ai.streamText=''; ai.side_ai.pending=null; ai.side_ai.attachments=[];
  renderChatAttachments('side_ai');
  renderSideAi();
}
function clearSrcAi(){
  const sid=getStudySessId();
  const s=ensureStudySession(sid);
  delete chatScrollMap['studychat:'+sid];
  api('/api/clear',{session:sid}).catch(()=>{});
  s.msgs=[{w:'a',h:'🧹 Sohbet bağlamı sıfırlandı. Seçili kaynaklarınla yeni bir soru sorabilirsin.'}];
  s.running=false; s.streamText=''; s.unread=false; s.pending=null; s.attachments=[];
  renderChatAttachments(sid);
  renderStudyChatBody();
  renderTabs();
}
function escAttr(v){
  return String(v||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
const isChatImageFile=f=>f&&((f.type&&f.type.startsWith('image/'))||/\.(png|jpe?g|jfif|gif|webp|bmp|svg|avif)$/i.test(f.name||''));
function normalizedChatImgName(f){
  const raw=(f&&f.name)||'';
  if(/\.(png|jpe?g|jfif|gif|webp|bmp|svg|avif)$/i.test(raw)) return raw;
  const extMap={'image/jpeg':'.jpg','image/jpg':'.jpg','image/webp':'.webp','image/gif':'.gif','image/bmp':'.bmp','image/svg+xml':'.svg','image/avif':'.avif'};
  const ext=extMap[(f&&f.type||'').toLowerCase()]||'.png';
  const base=raw.replace(/\.[^.]+$/,'')||'ekran_goruntusu';
  return base+ext;
}
let chatImgTarget=null;
function pickChatImages(sessionId){
  chatImgTarget=sessionId||'side_ai';
  const inp=$('#chatImgIn');
  if(inp){ inp.value=''; inp.click(); }
}
function handleChatImgSelect(files){
  const target=chatImgTarget||'side_ai';
  chatImgTarget=null;
  if(files&&files.length) attachChatImages(target,files);
}
const MAX_UPLOAD_BYTES=100*1024*1024;
async function uploadAssetFile(file,name,noteTarget){
  if(!file) throw new Error('Dosya seçilmedi');
  if(typeof file.size==='number'){
    if(file.size===0) throw new Error('Seçilen dosya boş (0 bayt)');
    if(file.size>MAX_UPLOAD_BYTES) throw new Error('Dosya 100 MB sınırını aşıyor');
  }
  let buf;
  try{
    buf=await file.arrayBuffer();
  }catch(e){
    throw new Error('Dosya okunamadı (OneDrive çevrimiçi dosya veya erişim engeli olabilir)');
  }
  if(!buf||!buf.byteLength) throw new Error('Dosya içeriği boş');
  const url=`/api/upload?name=${encodeURIComponent(name)}&note=${encodeURIComponent(noteTarget||'')}`;
  let r;
  try{
    r=await fetch(url,{
      method:'POST',
      headers:{'Content-Type':(file.type||'application/octet-stream')},
      body:buf
    });
  }catch(err){
    let alive=false;
    try{ const p=await fetch('/api/ping',{cache:'no-store'}); alive=p.ok; }catch(_){}
    if(!alive) throw new Error('AgyDesk yerel sunucusuna (127.0.0.1:8780) ulaşılamıyor — uygulamayı yeniden açın');
    throw new Error((err&&err.message)||'Ağ yükleme hatası');
  }
  if(!r.ok){
    let m=r.statusText||('HTTP '+r.status);
    try{
      const txt=await r.text();
      if(txt){
        try{ const j=JSON.parse(txt); m=j.detail||j.error||m; }
        catch(_){ m=txt.slice(0,220); }
      }
    }catch(_){}
    if(r.status===413) m='Dosya boyutu sunucu sınırını aşıyor (maks. 100 MB)';
    throw new Error(m);
  }
  return await r.json();
}
async function attachChatImages(sessionId,fileList){
  const s=ai[sessionId]; if(!s) return;
  if(!s.attachments) s.attachments=[];
  const imgs=[...(fileList||[])].filter(isChatImageFile);
  if(!imgs.length){ toast('Yalnızca görsel dosyaları (PNG, JPG, WebP, GIF) eklenebilir'); return; }
  const left=Math.max(0,8-s.attachments.length);
  if(!left){ toast('Tek mesajda en fazla 8 görsel gönderilebilir'); return; }
  if(imgs.length>left) toast('İlk '+left+' görsel eklendi (maksimum 8)');
  for(const f of imgs.slice(0,left)){
    try{
      const u=await uploadAssetFile(f,normalizedChatImgName(f),'.chat_images');
      s.attachments.push({rel:u.rel,name:u.name,url:'/api/raw/'+encodeURI(u.rel)});
    }catch(e){ toast('⚠ Görsel yüklenemedi: '+e.message); }
  }
  renderChatAttachments(sessionId);
}
function addChatSource(sessionId,item){
  const s=ai[sessionId]; if(!s||!item) return;
  if(!Array.isArray(s.sources)) s.sources=[];
  const addOne=(rel,label)=>{
    if(!rel) return false;
    if(s.sources.some(x=>x.rel===rel)) return false;
    s.sources.push({rel,label:label||rel.split('/').pop()});
    return true;
  };
  let added=0;
  if(item.kind==='file'&&item.rel){
    if(addOne(item.rel,item.label)) added=1;
  }else if((item.kind==='folder'||item.kind==='kasa')&&item.rel){
    const prefix=item.rel.replace(/\/+$/,'')+'/';
    const matches=Object.values(pages).filter(p=>p&&p.rel&&(p.rel===item.rel||p.rel.startsWith(prefix))).slice(0,25);
    matches.forEach(p=>{ if(addOne(p.rel,p.t||p.rel.split('/').pop())) added++; });
  }
  renderChatAttachments(sessionId);
  if(added>1) toast(`📎 ${added} kaynak sohbete eklendi`);
  else if(added===1) toast(`📎 "${item.label||item.rel.split('/').pop()}" sohbete eklendi`);
  else toast('Bu kaynak zaten sohbete bağlı');
}
function removeChatSource(sessionId,idx){
  const s=ai[sessionId]; if(!s||!Array.isArray(s.sources)) return;
  s.sources.splice(idx,1);
  renderChatAttachments(sessionId);
}
function removeChatAttachment(sessionId,idx){
  const s=ai[sessionId]; if(!s||!s.attachments) return;
  s.attachments.splice(idx,1);
  renderChatAttachments(sessionId);
}
function renderChatAttachments(sessionId){
  const s=ai[sessionId];
  const list=(s&&s.attachments)||[];
  const srcs=(s&&Array.isArray(s.sources))?s.sources:[];
  const imgHtml=list.map((im,i)=>{
    const sn=escAttr(im.name||'Görsel');
    const sr=escAttr(im.rel||'');
    const su=escAttr(im.url||('/api/raw/'+encodeURI(im.rel||'')));
    return `<div class="att-chip"><img src="${su}" alt="${sn}" title="Önizle: ${sn}" data-rel="${sr}" data-name="${sn}" onclick="openRightViewer(this.dataset.rel,this.dataset.name)" ondblclick="openDocInTab(this.dataset.rel,this.dataset.name)"><button class="att-x" type="button" data-sess="${escAttr(sessionId)}" onclick="removeChatAttachment(this.dataset.sess,${i})" title="Görseli kaldır">✕</button></div>`;
  }).join('');
  const srcHtml=srcs.map((sc,i)=>{
    const nm=escHtml(sc.label||sc.rel.split('/').pop());
    const sr=escAttr(sc.rel);
    const sn=escAttr(sc.label||sc.rel.split('/').pop());
    return `<div class="att-src-chip" title="Bağlı kaynak: ${sr} · Tıkla: Önizle"><span class="att-src-ic">📄</span><span class="att-src-nm" data-rel="${sr}" data-name="${sn}" onclick="openRightViewer(this.dataset.rel,this.dataset.name)">${nm}</span><button class="att-src-x" type="button" data-sess="${escAttr(sessionId)}" onclick="removeChatSource(this.dataset.sess,${i})" title="Kaynağı kaldır">✕</button></div>`;
  }).join('');
  const html=srcHtml+imgHtml;
  if(sessionId==='side_ai'){
    const a=$('#sideAttach'); if(a) a.innerHTML=html;
  }else if(isStudySessId(sessionId)){
    if(sessionId===getStudySessId()){ const b=$('#scAttach'); if(b) b.innerHTML=html; }
  }else if(active===sessionId){
    const c=$('#aiAttach'); if(c) c.innerHTML=html;
  }
  syncAllGemBoxes();
}
function wireChatDrop(el,getSessionId,onSkill){
  if(!el) return;
  const isTreeOk=ev=>(typeof isTreeDragging!=='undefined'&&isTreeDragging&&draggedTreeItem)||(ev.dataTransfer&&[...ev.dataTransfer.types].includes('application/x-agydesk-tree'));
  const isSkillOk=ev=>onSkill&&!hasFiles(ev)&&!isTreeOk(ev)&&ev.dataTransfer&&[...ev.dataTransfer.types].includes('text/plain');
  ['dragenter','dragover'].forEach(evName=>el.addEventListener(evName,ev=>{
    if(!hasFiles(ev)&&!isTreeOk(ev)&&!isSkillOk(ev)) return;
    ev.preventDefault();
    if(isTreeOk(ev)&&ev.dataTransfer) ev.dataTransfer.dropEffect='copy';
    el.classList.add('chat-hot');
    if(el.id==='aidrop') el.classList.add('hot');
  }));
  el.addEventListener('dragleave',ev=>{
    if(ev.target===el||!el.contains(ev.relatedTarget)){
      el.classList.remove('chat-hot','hot');
    }
  });
  el.addEventListener('drop',ev=>{
    el.classList.remove('chat-hot','hot');
    if(isTreeOk(ev)){
      ev.preventDefault(); ev.stopPropagation();
      let item=draggedTreeItem;
      if(!item&&ev.dataTransfer){
        try{ const raw=ev.dataTransfer.getData('application/x-agydesk-tree'); if(raw) item=JSON.parse(raw); }catch(e){}
      }
      if(item) addChatSource(getSessionId(),item);
      return;
    }
    if(hasFiles(ev)){
      ev.preventDefault(); ev.stopPropagation();
      const imgs=[...(ev.dataTransfer.files||[])].filter(isChatImageFile);
      if(imgs.length) attachChatImages(getSessionId(),imgs);
      else toast('Sohbete görsel veya sol panelden kasa dosyası bırakabilirsin');
      return;
    }
    if(isSkillOk(ev)){
      ev.preventDefault();
      onSkill(ev.dataTransfer.getData('text/plain'));
    }
  });
}
let _lastMermaidTheme='';
function runMermaid(sel,force=false,onDone=null){
  if(!window.mermaid)return;
  const els=$$(sel).filter(el=>el.offsetParent!==null);
  if(!els.length)return;
  const mTheme=(typeof isLightTheme==='function'&&isLightTheme())?'neutral':'dark';
  const todo=[];
  els.forEach(el=>{
    if(!el.dataset.msrc) el.dataset.msrc=el.textContent;
    if(force||(el.getAttribute('data-processed')&&el.dataset.mtheme&&el.dataset.mtheme!==mTheme)){
      el.removeAttribute('data-processed');
      el.textContent=el.dataset.msrc;
    }
    if(!el.getAttribute('data-processed')){
      el.dataset.mtheme=mTheme;
      todo.push(el);
    }
  });
  if(!todo.length)return;
  try{
    if(_lastMermaidTheme!==mTheme){
      mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:mTheme});
      _lastMermaidTheme=mTheme;
    }
    const p=mermaid.run({nodes:todo});
    if(p&&typeof p.then==='function'){
      p.then(()=>{ if(typeof onDone==='function') onDone(); }).catch(()=>{});
    }else if(typeof onDone==='function'){
      onDone();
    }
  }catch(e){}
}
function aiRefresh(id){
  if(isStudySessId(id)){ if(id===getStudySessId()) renderStudyChatBody(); renderTabs(); return; }
  if(id==='side_ai'){ renderSideAi(); renderTabs(); return; }
  if(active===id&&$('#aichat')){
    const mainEl=$('#aiMain');
    if(mainEl) mainEl.classList.toggle('ai-empty',isEmptyAiWelcome(id));
    const c=$('#aichat'), s=ai[id];
    const prevLen=c.dataset.msgCount?+c.dataset.msgCount:-1;
    const prevScroll=c.scrollTop;
    const nearBottom=prevLen<0||(c.scrollHeight-c.clientHeight-c.scrollTop)<80;
    if(typeof invalidateResizeAnchor==='function') invalidateResizeAnchor(c);
    c.firstChild.innerHTML=aiBody(id);
    c.dataset.msgCount=String(s.msgs.length);
    let pinBottom=false;
    if(scrollChatToLastReply(c,s)){
      pinBottom=false;
    }else if(s.msgs.length!==prevLen||nearBottom){
      c.scrollTop=c.scrollHeight;
      pinBottom=true;
    }else{
      c.scrollTop=prevScroll;
    }
    saveChatScroll(id);aiHead(id);
    if(typeof syncMainResizeAnchorTarget==='function') syncMainResizeAnchorTarget(true);
    runMermaid('#aichat .mermaid',false,pinBottom?()=>{ if(active===id&&$('#aichat')){ $('#aichat').scrollTop=$('#aichat').scrollHeight; saveChatScroll(id); } }:null);
  }
  syncAllGemBoxes();
  renderTabs(); renderSessions(); renderAiDrawer();
}
/* ---------- İzin modları ---------- */
const MODES={g:{n:'Onaylı',i:'🟢',d:'Her yazma/silme/komut için sorar'},y:{n:'Akıllı',i:'🟡',d:'Güvenli işleri sormadan yapar, riskli işte durur'},r:{n:'Tam otomatik',i:'🔴',d:'Hiçbir şey sormaz (agya)'}};
const RISKY=/\bsil|force|push|yazdır|gönder|drop|reset|rm -rf/i, WRITE=/yaz\b|oluştur|düzenle|kaydet|çalıştır|\bkod|pcb|refactor|patch|kur\b|ekle/i;
const WRITE_SK=['surgical-patch','safe-refactor','lean-build','pcb','replica-skill','fisle'];
function classify(text,skill){ if(RISKY.test(text))return 'risky'; if((skill&&WRITE_SK.includes(skill))||WRITE.test(text))return 'write'; return 'safe'; }
const api=async(url,body,method)=>{const r=await fetch(url,body||method?{method:method||'POST',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined}:undefined);if(!r.ok){let m=r.statusText;try{m=(await r.json()).detail||m}catch(e){}throw new Error(m)}return r.json()};
function logAct(id,msg,kind){ api('/api/log',{session:id,msg,kind:kind||''}).catch(()=>{}); }
async function loadLog(){
  try{ const rows=await api('/api/log'); const l=$('#logList'); if(!l)return;
    l.innerHTML=rows.length?rows.map(e=>`<div class="lg ${e.kind}"><span>${new Date(e.ts*1000).toLocaleTimeString('tr-TR',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}</span><div>${e.msg.replace(/</g,'&lt;')}<small>${ai[e.session]?ai[e.session].title:e.session}</small></div></div>`).join(''):'<div style="color:var(--mut);font-size:12.5px">Henüz etkinlik yok.</div>';
  }catch(e){}
}
const renderLog=loadLog;
const MODEL_PREFS=[
  {id:'auto',short:'Oto',label:'Otomatik (Akıllı)',tip:'AgyNote/Study: Hydrogen & Neon · AgyAI: tam yönlendirme'},
  {id:'gemini-neon',short:'Neon',label:'Gemini 4 Neon',tip:'Güçlü akıl yürütme ve analiz (Gemini kotası)'},
  {id:'gemini-hydrogen',short:'Hydrogen',label:'Gemini 4 Hydrogen',tip:'Hızlı ve ekonomik günlük model (Gemini kotası)'}
];
let curModelPref=localStorage.getItem('agydesk_model_pref')||'auto';
if(!MODEL_PREFS.some(m=>m.id===curModelPref)) curModelPref='auto';
function setModelPref(val){
  if(!MODEL_PREFS.some(m=>m.id===val)) return;
  curModelPref=val;
  localStorage.setItem('agydesk_model_pref',val);
  persistUiState({agydesk_model_pref:val});
  syncUnifiedModelPills();
}
const EFFORTS=[
  {id:'low',label:'Low',tip:'Hızlı yanıt (varsayılan)'},
  {id:'medium',label:'Medium',tip:'Dengeli hız ve analiz'},
  {id:'high',label:'High',tip:'Yüksek akıl yürütme'},
  {id:'xhigh',label:'XHigh',tip:'Maksimum derinlik (Hydrogen & Neon)'}
];
let curEffort=localStorage.getItem('agydesk_effort')||'low';
if(!EFFORTS.some(e=>e.id===curEffort)) curEffort='low';
function effortOptionsHtml(){
  return EFFORTS.map(e=>`<option value="${e.id}" title="${e.tip}"${e.id===curEffort?' selected':''}>Hydrogen · ${e.label}</option>`).join('');
}
function effortSelectHtml(){
  return `<select class="eff-sel" onchange="setEffort(this.value)" title="Model düşünme derinliği (Effort)">${effortOptionsHtml()}</select>`;
}
function syncEffortSelects(){
  $$('.eff-sel').forEach(el=>{
    if(!el.options.length) el.innerHTML=effortOptionsHtml();
    el.value=curEffort;
  });
  syncUnifiedModelPills();
}
function setEffort(val){
  if(!EFFORTS.some(e=>e.id===val)) return;
  curEffort=val;
  persistUiState({agydesk_effort:val});
  syncEffortSelects();
}
function setMode2(id,m){
  if(!ai[id]||!MODES[m]) return;
  ai[id].mode=m;
  logAct(id,`İzin modu → ${MODES[m].n}`,'m');
  syncUnifiedModelPills();
  aiHead(id);
  renderTabs();
}
function cycleMode(id){ const o=['g','y','r']; setMode2(id,o[(o.indexOf(ai[id].mode)+1)%3]); }
function aiHead(id){
  const h=$('#aihead'); if(!h)return; const s=ai[id]; if(!s) return;
  const savedCnt=getSortedAiSessions(false).length;
  const title=getAiSessionTitle(id);
  const leftOpen=!app.classList.contains('no-left');
  h.innerHTML=`<button class="hb ai-drawer-tog${leftOpen?' on':''}" id="aiDrawerTog" onclick="toggleAiDrawer()" title="Sol paneli (sohbetler & notlar) aç/kapat (Ctrl+B)">
     <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path class="pane-fill" d="M5.5 4H9.5V20H5.5A2.5 2.5 0 0 1 3 17.5V6.5A2.5 2.5 0 0 1 5.5 4Z" fill="currentColor" stroke="none"/><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="9.5" y1="4" x2="9.5" y2="20"/></svg>
     <span>Sohbetler</span>${savedCnt?`<span class="ai-cnt-pill" id="aiHeadCount">${savedCnt}</span>`:`<span class="ai-cnt-pill" id="aiHeadCount" style="display:none"></span>`}
   </button>
   <button class="ai-title-btn" onclick="if(app.classList.contains('no-left'))toggleAiDrawer();startRenameAiSession('${escAttr(id)}',event)" title="Sohbet başlığını düzenle">${escHtml(title)}</button>
   <span style="flex:1"></span>
   ${s.checkpoints?`<button class="hb" onclick="aiUndo('${id}')">↶ Geri al (${s.checkpoints})</button>`:''}
   ${(s.running||s.pending)?`<button class="hb stop" onclick="aiStop('${id}')">■ Dur</button>`:''}
   <button class="hb" onclick="newSession()" title="Yeni sohbet başlat">＋ Yeni</button>`;
}
async function aiUndo(id){ const s=ai[id]; if(!s.checkpoints)return;
  try{ const r=await api('/api/undo',{session:id}); s.checkpoints=0; s.msgs.push({w:'a',ts:nowMsgTs(),h:`↶ ${r.undone} checkpoint geri alındı. İzlenen dosyalar önceki duruma döndü.`}); }
  catch(e){ s.msgs.push({w:'a',ts:nowMsgTs(),h:'⚠ Geri alma başarısız: '+e.message}); }
  aiRefresh(id); }
async function aiStop(id){ const s=ai[id]; try{await api('/api/stop',{session:id});}catch(e){} s.pending=null; s.msgs=s.msgs.filter(m=>!m.ap&&!m.guardId); s.running=false; s.streamText=''; s.msgs.push({w:'a',ts:nowMsgTs(),h:'■ Durduruldu. Çalışan iş kesildi.'}); aiRefresh(id); }
function guardDecide(sessId,reqId,rootKey,allow){
  const s=ai[sessId];
  const cb=document.getElementById('galw-'+reqId);
  const remember=!!(allow&&cb&&cb.checked);
  if(s){ s.msgs=s.msgs.filter(m=>m.guardId!==reqId); aiRefresh(sessId); }
  if(typeof removeGuardApproval==='function') removeGuardApproval(reqId);
  api('/api/guard/decide',{id:reqId,session:sessId,allow,remember,root_key:rootKey}).catch(()=>{});
  const kind=rootKey==='shell'?'Terminal komutu':(rootKey==='browser'?'Chrome tarayıcı erişimi':'Klasör erişimi');
  logAct(sessId, allow?`✓ ${kind} onaylandı (${rootKey}${remember?' · oturum boyunca':''})`:`✗ ${kind} reddedildi (${rootKey})`, allow?'ok':'w');
}
function approve(id,yes){
  const s=ai[id],p=s.pending; if(!p)return;
  const alw=document.getElementById('alw-'+id); if(yes&&alw&&alw.checked){s.allow[p.risk]=true;}
  s.msgs=s.msgs.filter(m=>!m.ap); s.pending=null;
  if(yes){logAct(id,`✓ Onaylandı: ${p.text||'[Görsel]'}`,'ok'); aiSend(id,p.text,p.skill,true,true,p.images||[]);}
  else{s.msgs.push({w:'a',ts:nowMsgTs(),h:'✗ Reddedildi. İşlem yapılmadı.'}); logAct(id,`✗ Reddedildi: ${p.text||'[Görsel]'}`,'w'); aiRefresh(id);}
}
function getVisibleApprovalSession(){
  const candidates=[];
  if(active==='studychat') candidates.push(getStudySessId());
  else if(isAI(active)) candidates.push(active);
  if(!app.classList.contains('no-right')&&$('#rb-ai.on')) candidates.push('side_ai');
  for(const sid of candidates){
    const s=ai[sid];
    if(!s) continue;
    if(s.msgs&&s.msgs.some(m=>m.guardId)) return sid;
    if(s.pending) return sid;
  }
  return null;
}
function triggerActiveApproval(sessId,allow){
  const sid=sessId||getVisibleApprovalSession();
  const s=sid&&ai[sid]; if(!s) return false;
  for(let idx=(s.msgs||[]).length-1;idx>=0;idx--){
    const m=s.msgs[idx];
    if(m&&m.guardId){
      guardDecide(sid,m.guardId,m.guardRootKey||'',allow);
      return true;
    }
  }
  if(s.pending){
    approve(sid,allow);
    return true;
  }
  return false;
}
const chatDrafts={};
function renderAI(m){
  const s=ai[active]; if(!s) return; s.unread=false;
  const prevInp=$('#aiInput');
  if(prevInp&&prevInp.dataset&&prevInp.dataset.sessId&&prevInp.value) chatDrafts[prevInp.dataset.sessId]=prevInp.value;
  m.scrollTop=0;
  m.innerHTML=`<div class="aiwrap ai-shell">
    <div class="ai-main${isEmptyAiWelcome(active)?' ai-empty':''}" id="aiMain">
      <div class="aihead" id="aihead"></div>
      <div class="aichat" id="aichat"><div class="col">${aiBody(active)}</div></div>
      <div class="aiin" id="aidrop"><div class="col">
      ${gemComposerHtml({sessId:active,inputId:'aiInput',sendId:'aiSend',attachId:'aiAttach',placeholder:"AgyDesk'e sorun…",compact:false,showMode:true,showDisclaimer:true,disclaimer:'Sadece sol panelden sürüklediğin kaynaklar bağlanır · Ctrl+V görsel · / komut'})}</div></div>
    </div>
  </div>`;
  aiHead(active);
  renderSessions();
  const inp=$('#aiInput'),go=()=>{
    const cur=ai[active];
    if(cur&&(cur.running||cur.pending)){ aiStop(active); return; }
    const v=inp.value;
    if(!v.trim()&&!(cur&&cur.attachments&&cur.attachments.length))return;
    delete chatDrafts[active];
    inp.value='';autoGrow(inp);syncGemBoxState(inp);aiSend(active,v);
  };
  if(inp){ inp.dataset.sessId=active; if(chatDrafts[active]){ inp.value=chatDrafts[active]; autoGrow(inp); syncGemBoxState(inp); } }
  $('#aiSend').onclick=go; inp.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();e.stopPropagation();if(!inp.value.trim()&&triggerActiveApproval(active,true))return;go()}}; inp.oninput=()=>{chatDrafts[active]=inp.value;autoGrow(inp);syncGemBoxState(inp);}; wireAiSlash(inp); inp.focus();
  wireChatDrop($('#aidrop'),()=>active,k=>{if(SK[k])aiSend(active,SK[k].prompt||('Skill: '+SK[k].h),k);});
  wireChatDrop($('#aichat'),()=>active);
  renderChatAttachments(active);
  syncAllGemBoxes();
  const c=$('#aichat');
  const sessId=active;
  c.addEventListener('scroll',()=>saveChatScroll(sessId),{passive:true});
  const saved=chatScrollMap[sessId];
  if(scrollChatToLastReply(c,s)){
    saveChatScroll(sessId);
  }else if(saved&&!saved.atBottom){
    c.scrollTop=saved.top;
    requestAnimationFrame(()=>{ if(active===sessId&&$('#aichat')){ $('#aichat').scrollTop=saved.top; if(typeof syncMainResizeAnchorTarget==='function') syncMainResizeAnchorTarget(true); } });
  }else{
    c.scrollTop=c.scrollHeight;
  }
  if(typeof syncMainResizeAnchorTarget==='function') syncMainResizeAnchorTarget(true);
  renderSessions(); renderTabs(); renderAiSaved(); runMermaid('#aichat .mermaid');
}
async function triggerAgyLogin(){
  try{
    const r=await api('/api/auth/login',{});
    lastHealthData.auth_running=true;
    renderHealthBar(lastHealthData);
    toast(r.status==='running'?'🔑 Giriş penceresi zaten açık, Chrome’u tamamla':'🔑 Chrome’da Google girişi başlatılıyor…');
  }catch(e){ toast('⚠ Giriş başlatılamadı: '+e.message); }
}
function retryLastAi(id,forceLocal){
  const s=ai[id]; if(!s||!s.lastReq) return;
  if(s.running||s.pending){ toast('Bu oturum şu an meşgul'); return; }
  s.msgs=s.msgs.filter(m=>!m.authCard);
  const req=s.lastReq;
  aiSend(id,req.text,req.skill,false,false,req.images||[],{skipUserMsg:true,force_provider:forceLocal?'local':null});
}
async function aiSend(id,text,skill,ok,resume,explicitImgs,extraOpts){
  const s=ai[id]; if(!s) return;
  const skipUser=Boolean(extraOpts&&extraOpts.skipUserMsg);
  const rawText=String(text||'').trim();
  if(!skill&&rawText.startsWith('/')){const k=rawText.slice(1).split(' ')[0]; if(SK[k])skill=k;}
  if(skill&&SK[skill]&&(SK[skill].kind==='cmd'||SK[skill].kind==='mode')){s.msgs.push({w:'me',ts:nowMsgTs(),h:'/'+skill});aiInstant(id,skill);return;}
  if(s.running||s.pending){s.msgs.push({w:'a',ts:nowMsgTs(),h:'Bu oturum meşgul veya onay bekliyor. Onayla ya da ■ Dur butonuna bas.'});aiRefresh(id);return;}
  const imgs=(ok||skipUser)?(explicitImgs||[]):[...(s.attachments||[])];
  if(!rawText&&!imgs.length) return;
  s.lastReq={text:rawText,skill:skill||null,images:imgs};
  if(!ok&&!skipUser){
    s.attachments=[];
    renderChatAttachments(id);
    const escTxt=rawText.replace(/</g,'&lt;').replace(/\n/g,'<br>');
    const imgHtml=imgs.length?`<div class="chat-imgs">${imgs.map(im=>{
      const sn=escAttr(im.name||'Görsel');
      const sr=escAttr(im.rel||'');
      const su=escAttr(im.url||('/api/raw/'+encodeURI(im.rel||'')));
      return `<img class="chat-img" src="${su}" alt="${sn}" title="Tıkla: Sağda önizle · Çift tıkla: Sekmede aç" data-rel="${sr}" data-name="${sn}" onclick="openRightViewer(this.dataset.rel,this.dataset.name)" ondblclick="openDocInTab(this.dataset.rel,this.dataset.name)">`;
    }).join('')}</div>`:'';
    const msgHtml=imgHtml+(escTxt?`<div>${escTxt}</div>`:'');
    s.msgs.push({w:'me',ts:nowMsgTs(),h:msgHtml,raw:rawText});
    api('/api/chats',{session:id,w:'me',h:msgHtml}).catch(()=>{});
  }
  if(!isSideId(id)){
    const meta=aiMeta.items[id];
    if(!(meta&&meta.customTitle)&&(s.title==='Yeni Sohbet'||s.title.startsWith('AI Oturumu'))){
      s.title=deriveAiTitle(s);
    }
    touchAiMeta(id,{updatedAt:Math.floor(Date.now()/1000)});
  }
  const isAgyCli=!isSideId(id);
  const actNote=isAgyCli?null:(String(active).startsWith('note:')?active.slice(5):null);
  const reqSources=isAgyCli
    ? (Array.isArray(s.sources)?s.sources.map(x=>x.rel).filter(Boolean):[])
    : getCheckedSources();
  s._scrollToLastReply=false;
  s.running=true;
  s.streamText='';
  s.step='İstek gönderiliyor…';
  aiRefresh(id);
  let res;
  try{
    res=await api('/api/run',{
      session:id,
      text:rawText,
      images:imgs.map(im=>im.rel),
      skill:skill||null,
      mode:s.mode,
      effort:curEffort,
      allow:s.allow,
      approved:!!ok,
      sources:reqSources,
      active_note:actNote,
      memory_enabled:memoryEnabled,
      force_provider:(extraOpts&&extraOpts.force_provider)||(curModelPref!=='auto'?curModelPref:null),
      win_id:WIN_ID
    });
  }catch(e){ s.running=false; s.msgs.push({w:'a',ts:nowMsgTs(),h:'⚠ Backend hatası: '+e.message}); aiRefresh(id); return; }
  if(res.status==='approval'){
    s.running=false;
    s.pending={text:rawText,skill,risk:res.risk,images:imgs};
    const why=res.risk==='risky'?'Riskli işlem (silme / dış gönderim / geri alınamaz)':'Dosya yazma / komut çalıştırma';
    s.msgs.push({w:'a',ap:true,h:`<div class="appr"><b>⚠ Onay gerekli</b><div>${why}:<br><code>${(rawText||'[Görsel analizi]').replace(/</g,'&lt;')}</code></div><label><input type="checkbox" id="alw-${id}"> Bu oturumda bu tür işlemlere hep izin ver</label><div class="ab"><button type="button" class="btn" data-appr-allow="1" onclick="approve('${id}',true)">İzin ver (Enter)</button><button type="button" class="hb" data-appr-deny="1" onclick="approve('${id}',false)">Reddet</button></div></div>`});
    aiRefresh(id); return;
  }
  s._scrollToLastReply=false;
  s.running=true; s.checkpoints=res.checkpoints; s.step='Yönlendiriliyor → '+res.route.label;
  if(!updateChatStepInPlace(id,s.step)) aiRefresh(id);
}
async function autoOpenTouchedFiles(touched){
  if(!Array.isArray(touched)||!touched.length) return;
  await loadVault();
  const f=touched[0];
  if(!f) return;
  if(f.in_vault&&f.rel){
    const noteId='note:'+f.rel;
    if(typeof removePdfSlot==='function'&&String(f.ext||'').toLowerCase()==='.pdf') removePdfSlot(noteId);
    if(curMode==='ai'){
      writeNoRight=false;
      layoutMode('write');
      rtab('ai');
    }
    openDocInTab(f.rel,f.name||f.rel.split('/').pop());
  }else if(f.path){
    if(typeof openRightViewer==='function') await openRightViewer(f.path,f.name);
  }
}
/* ---------- Kalıcı İzin Onayı Bildirimi (Sekme + Pencere + Geri Sayım) ---------- */
const activeGuardApprovals=new Map();
let _guardTickTimer=null;
function fmtGuardCountdown(remSec){
  const s=Math.max(0,Math.ceil(remSec));
  if(s>=60){
    const m=Math.floor(s/60), r=s%60;
    return `${String(m).padStart(2,'0')}:${String(r).padStart(2,'0')} kaldı`;
  }
  return `${s} sn kaldı`;
}
function isGuardInlineVisible(item){
  if(!item) return false;
  if(document.visibilityState!=='visible') return false;
  if(isStudySessId(item.session)){
    return active==='studychat'&&getStudySessId()===item.session;
  }
  if(item.session==='side_ai'){
    return curMode==='write'&&!app.classList.contains('no-right')&&$('#rb-ai')&&$('#rb-ai').style.display!=='none';
  }
  return active===item.session;
}
function openGuardSession(sessId){
  if(isStudySessId(sessId)){
    const kKey=getStudyKasaKey(sessId);
    if(kKey&&kKey!==currentKasa&&typeof selectKasa==='function'){
      try{ selectKasa(kKey); }catch(_){}
    }
    openPage('studychat');
    return;
  }
  if(sessId==='side_ai'){
    if(curMode==='ai') layoutMode('write');
    writeNoRight=false;
    app.classList.remove('no-right');
    rtab('ai');
    return;
  }
  if(ai[sessId]) openPage(sessId);
}
function ensureGuardBannerHost(){
  let host=document.getElementById('guardBannerHost');
  if(!host){
    host=document.createElement('div');
    host.id='guardBannerHost';
    document.body.appendChild(host);
  }
  return host;
}
function renderGuardBanners(){
  const host=document.getElementById('guardBannerHost')||(activeGuardApprovals.size?ensureGuardBannerHost():null);
  if(!host) return;
  const now=Date.now();
  const visibleItems=[];
  for(const [id,item] of activeGuardApprovals.entries()){
    if(item.expires_at<=now){
      activeGuardApprovals.delete(id);
      continue;
    }
    if(!isGuardInlineVisible(item)) visibleItems.push(item);
  }
  if(!visibleItems.length){
    host.innerHTML='';
    return;
  }
  const wantedIds=new Set(visibleItems.map(x=>x.id));
  Array.from(host.children).forEach(el=>{
    if(!wantedIds.has(el.dataset.gid)) el.remove();
  });
  for(const item of visibleItems){
    let card=host.querySelector(`.guard-banner[data-gid="${CSS.escape(item.id)}"]`);
    if(!card){
      const isShell=item.root_key==='shell';
      const isBrowser=item.root_key==='browser';
      const ico=isBrowser?'🌐':'🔐';
      const title=isShell?'AgyStudy · Terminal Komutu Onayı':(isBrowser?'AgyStudy · Chrome Erişim Onayı':`AgyStudy · Erişim Onayı (${item.root_label||item.root_key||'Klasör'})`);
      const actTxt=item.action||(isShell?'Terminal Komutu':(isBrowser?'Chrome Tarayıcı Erişimi':'Erişim'));
      const pathTxt=item.path?(item.dst_path?`${item.path} → ${item.dst_path}`:item.path):'';
      const sidA=escAttr(item.session), idA=escAttr(item.id), rkA=escAttr(item.root_key||'');
      card=document.createElement('div');
      card.className='guard-banner';
      card.dataset.gid=item.id;
      card.innerHTML=`
        <div class="gb-hd">
          <div class="gb-title" title="${escAttr(title)}">${ico} ${escHtml(title)}</div>
          <span class="gb-cd" data-cd="${idA}"></span>
        </div>
        <div class="gb-act">${escHtml(actTxt)}</div>
        ${pathTxt?`<code title="${escAttr(pathTxt)}">${escHtml(pathTxt)}</code>`:''}
        <div class="gb-btns">
          <button type="button" class="btn" onclick="guardDecide('${sidA}','${idA}','${rkA}',true)">İzin ver</button>
          <button type="button" class="hb" onclick="guardDecide('${sidA}','${idA}','${rkA}',false)">Reddet</button>
          <span style="flex:1"></span>
          <button type="button" class="hb" onclick="openGuardSession('${sidA}')">Sekmeye git ↗</button>
        </div>
        <div class="gb-bar"><i data-bar="${idA}" style="width:100%"></i></div>`;
      host.appendChild(card);
    }
  }
  tickGuardCountdowns();
}
function tickGuardCountdowns(){
  const now=Date.now();
  let removed=false;
  for(const [id,item] of activeGuardApprovals.entries()){
    const remMs=item.expires_at-now;
    if(remMs<=0){
      activeGuardApprovals.delete(id);
      removed=true;
      continue;
    }
    const remSec=remMs/1000;
    const totalSec=Math.max(1,item.timeout_sec||120);
    const pct=Math.max(0,Math.min(100,(remSec/totalSec)*100));
    const txt=fmtGuardCountdown(remSec);
    const cls=remSec<=15?'urg':(remSec<=35?'warn':'');
    document.querySelectorAll(`[data-cd="${CSS.escape(id)}"]`).forEach(el=>{
      el.textContent=txt;
      el.classList.toggle('warn',cls==='warn');
      el.classList.toggle('urg',cls==='urg');
    });
    document.querySelectorAll(`[data-bar="${CSS.escape(id)}"]`).forEach(el=>{
      el.style.width=pct.toFixed(1)+'%';
      el.classList.toggle('urg',cls==='urg');
    });
  }
  if(removed) renderGuardBanners();
  if(!activeGuardApprovals.size&&_guardTickTimer){
    clearInterval(_guardTickTimer);
    _guardTickTimer=null;
  }
}
function upsertGuardApproval(d){
  if(!d||!d.id) return;
  const timeoutSec=Number(d.timeout_sec)||120;
  const expiresAt=Number(d.expires_at)||(Date.now()+timeoutSec*1000);
  if(expiresAt<=Date.now()) return;
  activeGuardApprovals.set(d.id,{...d,timeout_sec:timeoutSec,expires_at:expiresAt});
  renderGuardBanners();
  if(!_guardTickTimer){
    _guardTickTimer=setInterval(tickGuardCountdowns,500);
  }
}
function removeGuardApproval(id){
  if(!id) return;
  if(activeGuardApprovals.delete(id)){
    renderGuardBanners();
  }
  if(!activeGuardApprovals.size&&_guardTickTimer){
    clearInterval(_guardTickTimer);
    _guardTickTimer=null;
  }
}
async function syncPendingGuardApprovals(){
  try{
    const r=await fetch('/api/guard/pending');
    if(!r.ok) return;
    const data=await r.json();
    const items=Array.isArray(data.items)?data.items:[];
    const alive=new Set(items.map(x=>x.id));
    for(const id of Array.from(activeGuardApprovals.keys())){
      if(!alive.has(id)) activeGuardApprovals.delete(id);
    }
    items.forEach(item=>upsertGuardApproval(item));
    renderGuardBanners();
  }catch(_){}
}
let _lastClientFocus=null;
let _lastClientFocusSentAt=0;
function reportClientFocus(forceVal){
  const focused=typeof forceVal==='boolean'?forceVal:(document.visibilityState==='visible'&&document.hasFocus());
  const now=Date.now();
  if(focused===_lastClientFocus&&(!focused||now-_lastClientFocusSentAt<15000)) return;
  _lastClientFocus=focused;
  _lastClientFocusSentAt=now;
  try{
    fetch('/api/client/focus',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({win_id:WIN_ID,focused}),
      keepalive:true
    }).catch(()=>{});
  }catch(_){}
}
window.addEventListener('focus',()=>reportClientFocus(true));
window.addEventListener('blur',()=>setTimeout(()=>reportClientFocus(),60));
window.addEventListener('pagehide',()=>reportClientFocus(false));
window.addEventListener('beforeunload',()=>reportClientFocus(false));
document.addEventListener('visibilitychange',()=>{
  reportClientFocus();
  if(activeGuardApprovals.size) renderGuardBanners();
});
setInterval(()=>{ reportClientFocus(); },2000);
/* ---------- Sunucu olayları (SSE) ---------- */
function startEvents(){
  if(window._agyEs){ try{window._agyEs.close();}catch(_){} }
  const es=new EventSource('/api/events');
  window._agyEs=es;
  es.onopen=()=>{ reportClientFocus(); syncPendingGuardApprovals(); };
  reportClientFocus();
  syncPendingGuardApprovals();
  es.onmessage=e=>{
    const d=JSON.parse(e.data), s=ai[d.session];
    if(d.win_id&&d.win_id!==WIN_ID) return;
    if(d.event==='quota'){ if(d.quota)applyQuota(d.quota); }
    else if(d.event==='delta'&&s){
      s.streamText=(s.streamText||'')+(d.delta||'');
      if(!updateChatDeltaInPlace(d.session,s.streamText)) aiRefresh(d.session);
    }
    else if(d.event==='step'&&s){
      s.step=d.step;
      if(!updateChatStepInPlace(d.session,d.step)) aiRefresh(d.session);
    }
    else if(d.event==='memory_hit'&&s){
      s._lastMemHit=d;
    }
    else if(d.event==='memory_suggest'&&s){
      s._lastMemSuggest=d;
    }
    else if(d.event==='guard_approval'){
      const isShell=d.root_key==='shell';
      const isBrowser=d.root_key==='browser';
      const actEsc=escHtml(d.action||(isShell?'Terminal Komutu':(isBrowser?'Chrome Tarayıcı Erişimi':'Erişim')));
      const lblEsc=escHtml(d.root_label||d.root_key||'Kişisel Klasör');
      const pathEsc=escHtml(d.path||'');
      const dstHtml=d.dst_path?` → <code>${escHtml(d.dst_path)}</code>`:'';
      const sidA=escAttr(d.session), idA=escAttr(d.id), rkA=escAttr(d.root_key||'');
      const titleHtml=isShell?`🔐 Terminal Komutu Onayı · AgyStudy`:(isBrowser?`🌐 Chrome Tarayıcı Erişim Onayı · Açık Pencere`:`🔐 Klasör Erişim Onayı · ${lblEsc}`);
      const rememberTxt=isShell?`Bu oturumda terminal komutlarına hep izin ver`:(isBrowser?`Bu oturumda Chrome tarayıcı erişimine hep izin ver`:`Bu oturumda "${lblEsc}" klasörüne hep izin ver`);
      if(s){
        s.msgs=s.msgs.filter(m=>m.guardId!==d.id);
        s.msgs.push({w:'a',guardId:d.id,guardRootKey:d.root_key||'',h:`<div class="appr"><div class="appr-hd"><b>${titleHtml}</b><span class="appr-cd" data-cd="${idA}"></span></div><div>${actEsc}:<br><code>${pathEsc}</code>${dstHtml}</div><label><input type="checkbox" id="galw-${idA}"> ${rememberTxt}</label><div class="ab"><button type="button" class="btn" data-appr-allow="1" onclick="guardDecide('${sidA}','${idA}','${rkA}',true)">İzin ver (Enter)</button><button type="button" class="hb" data-appr-deny="1" onclick="guardDecide('${sidA}','${idA}','${rkA}',false)">Reddet</button></div></div>`});
        aiRefresh(d.session);
      }
      upsertGuardApproval(d);
    }
    else if(d.event==='guard_approval_done'){
      if(s){
        const before=s.msgs.length;
        s.msgs=s.msgs.filter(m=>m.guardId!==d.id);
        if(s.msgs.length!==before) aiRefresh(d.session);
      }
      removeGuardApproval(d.id);
    }
    else if(d.event==='done'&&s){
      const wasRunning=!!s.running;
      s.running=false; s.streamText=''; if(d.quota)applyQuota(d.quota);
      const prevMsg=s.msgs[s.msgs.length-1];
      if(prevMsg&&prevMsg.w==='a'&&prevMsg.raw===d.reply){ aiRefresh(d.session); return; }
      linkifyAndOpen(d.reply);
      const r=d.route, c=r.provider==='local'?'l':'c', safe=mdToHtml(d.reply);
      const effChip=d.effort?`<span class="chip">${d.effort}</span>`:'';
      const tok=d.tokens?`<span class="chip">${d.tokens} token</span>`:'';
      const badge=d.real?(r.provider==='local'?'':'<span class="chip c">agy CLI</span>'):'<span class="chip">Yerel</span>';
      const printBtn=`<button class="hb" style="padding:1px 7px;font-size:10.5px" onclick="window.print()" title="Canon G3080 A4 Çift Yüz Renkli Yazdır">🖨 Yazdır</button>`;
      const memHtml=renderMemoryHitChipsHtml(s._lastMemHit)+renderMemorySuggestHtml(s._lastMemSuggest);
      s._lastMemHit=null;
      s._lastMemSuggest=null;
      const h=`${safe}<div class="route"><span class="chip ${c}">${r.label}</span>${effChip}<span>${r.reason}</span>${badge}${tok}${printBtn}</div>${memHtml}`;
      s.msgs.push({w:'a',ts:nowMsgTs(),h,raw:d.reply});
      s._scrollToLastReply=true;
      if(isStudySessId(d.session)&&studioPendingTitle){ studioAdd(studioPendingTitle,d.reply,safe,getStudyKasaKey(d.session)); studioPendingTitle=null; }
      if(wasRunning) api('/api/chats',{session:d.session,w:'a',h}).catch(()=>{});
      if(!isSideId(d.session)&&isAI(d.session)) touchAiMeta(d.session,{updatedAt:Math.floor(Date.now()/1000),setLastActive:d.session===active});
      if(d.session==='side_ai' && $('#outs')){
        const outBox=document.createElement('div'); outBox.className='out';
        outBox.innerHTML=`<div class="oh"><span>◆ AI Çıktısı · ${r.label}</span><span><button class="hb" style="padding:1px 7px;font-size:10.5px" onclick="appendReplyToNote(this)" data-md="${encodeURIComponent(d.reply)}">📝 Nota Ekle</button> <button class="hb" style="padding:1px 7px;font-size:10.5px" onclick="window.print()">🖨 Canon A4 Yazdır</button></span></div><div class="ob">${safe}</div>`;
        $('#outs').appendChild(outBox);
        runMermaid('#outs .mermaid');
      }
      if(isStudySessId(d.session)&&active!=='studychat'){s.unread=true;toast(`✓ "${s.title}" tamamlandı`,'studychat');}
      else if(!isSideId(d.session)&&active!==d.session){s.unread=true;toast(`✓ "${s.title}" tamamlandı`,d.session);}
      aiRefresh(d.session);
      if(Array.isArray(d.touched_files)&&d.touched_files.length) autoOpenTouchedFiles(d.touched_files);
      else loadVault();
    }
    else if(d.event==='auth'){
      lastHealthData.auth_running=d.status==='pending';
      lastHealthData.auth_needed=d.status==='failed';
      renderHealthBar(lastHealthData);
      if(d.status==='ok'){ toast('✓ agy oturumu açıldı — soruyu tekrar gönderebilirsin'); }
      else if(d.status==='failed'){ toast('⚠ Oturum açılamadı: '+(d.error||'Zaman aşımı')); }
    }
    else if(d.event==='error'&&s){
      s.running=false; s.streamText=''; if(d.quota)applyQuota(d.quota);
      const errEsc=String(d.error).replace(/</g,'&lt;');
      if(d.code==='auth_required'){
        lastHealthData.auth_needed=true; renderHealthBar(lastHealthData);
        const sidAttr=escAttr(d.session);
        const locBtn=d.ollama_available?`<button class="hb" onclick="retryLastAi('${sidAttr}',true)">⚡ Yerel Ollama ile Yanıtla</button>`:'';
        s.msgs.push({w:'a',authCard:true,h:`<div class="appr"><b>🔑 Google / agy Oturumu Gerekli</b><div>Tarayıcıdaki oturum açma tamamlanmadı veya süresi doldu:<br><code>${errEsc}</code></div><div class="ab" style="margin-top:8px;flex-wrap:wrap"><button class="btn" onclick="triggerAgyLogin()">🔑 Chrome'da Oturum Aç</button><button class="hb" onclick="retryLastAi('${sidAttr}',false)">↻ Tekrar Gönder</button>${locBtn}</div></div>`});
      }else{
        s.msgs.push({w:'a',ts:nowMsgTs(),h:'⚠ Sağlayıcı hatası: '+errEsc});
      }
      aiRefresh(d.session);
    }
    else if(d.event==='log'){ loadLog(); }
  };
  let _sseRecoveryTimer=null;
  es.onerror=()=>{
    if(_sseRecoveryTimer) clearTimeout(_sseRecoveryTimer);
    _sseRecoveryTimer=setTimeout(()=>{ _sseRecoveryTimer=null; loadChats(); loadVault(); loadHealth(); }, 2500);
  };
}
async function appendReplyToNote(btn){
  const raw=decodeURIComponent(btn.dataset.md||'');
  if(!raw) return;
  if(!String(active).startsWith('note:')){
    openAppendToNotePicker(raw,btn);
    return;
  }
  await appendMarkdownToNoteId(active,raw,btn,false);
}
async function loadChats(){
  try{
    const all=await api('/api/chats');
    let changed=false;
    let activeChanged=false;
    const nowSec=Math.floor(Date.now()/1000);
    const entries=Object.entries(all);
    entries.forEach(([sid,msgs],idx)=>{
      if(!ai[sid]){
        if(isStudySessId(sid)){ ensureStudySession(sid); changed=true; }
        else{ aiN++; ai[sid]={title:'Yeni Sohbet',msgs:[],running:false,unread:false,step:'',mode:'y',allow:{},checkpoints:0,timers:[],pending:null,attachments:[]}; changed=true; }
      }
      if(ai[sid].running||ai[sid].pending) return;
      if(msgs&&msgs.length){
        const mapped=msgs.map(m=>{
          const rawH=String(m.h||'');
          const alreadyHtml=/^\s*(?:<|🗜\s*<b>|⏳\s*<b>)/.test(rawH);
          const h=(m.w==='a'&&rawH&&!alreadyHtml)?mdToHtml(rawH):rawH;
          const obj={w:m.w,h};
          if(typeof m.ts==='number'&&m.ts>0) obj.ts=m.ts;
          if(isCompactMsg(obj)) obj.compact=true;
          return obj;
        });
        const cur=ai[sid].msgs||[];
        const sameLen=cur.length===mapped.length;
        const sameTail=sameLen&&(cur.length===0||(cur[cur.length-1].w===mapped[mapped.length-1].w&&cur[cur.length-1].h===mapped[mapped.length-1].h));
        if(!sameTail){
          ai[sid].msgs=mapped;
          changed=true;
          if(sid===active) activeChanged=true;
        }else if(sameLen){
          let tsUpdated=false;
          for(let k=0;k<cur.length;k++){
            if(mapped[k].ts&&!cur[k].ts){ cur[k].ts=mapped[k].ts; tsUpdated=true; }
          }
          if(tsUpdated){ changed=true; if(sid===active) activeChanged=true; }
        }
        if(!isSideId(sid)){
          const meta=aiMeta.items[sid]||{};
          if(!meta.updatedAt){
            aiMeta.items[sid]={...meta,updatedAt:nowSec-(entries.length-idx)*60};
          }
          const nextTitle=getAiSessionTitle(sid);
          if(ai[sid].title!==nextTitle){ ai[sid].title=nextTitle; changed=true; }
        }
      }
    });
    if(ai.ai1&&!hasChatActivity(ai.ai1)&&!openTabs.includes('ai1')&&active!=='ai1'&&getSortedAiSessions(false).length){
      delete ai.ai1;
      changed=true;
    }
    if(!changed) return;
    renderSessions(); renderAiDrawer(); renderTabs(); renderSideAi();
    if(isAI(active)&&activeChanged){
      if($('#aichat')) aiRefresh(active);
      else renderMain();
    }else if(active==='studychat'&&$('#scChat')){
      renderStudyChatBody();
    }
  }catch(e){}
}
function toast(t,id){
  const d=document.createElement('div'); d.className='toast'; d.textContent=t; d.onclick=()=>{if(id)openPage(id);d.remove()};
  document.body.appendChild(d); setTimeout(()=>d.remove(),6000);
}

/* ---------- NotebookLM Tarzı Kasalar Ana Ekranı & Modallar ---------- */
function fmtRelTime(ts){
  if(!ts) return '';
  const now=new Date();
  const d=new Date(ts*1000);
  const diff=Math.max(0,Math.floor(now.getTime()/1000-ts));
  if(diff<60) return 'Az önce';
  if(diff<3600) return `${Math.floor(diff/60)} dk önce`;
  const hhmm=d.toLocaleTimeString('tr-TR',{hour:'2-digit',minute:'2-digit'});
  const todayStart=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
  const targetStart=new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime();
  const dayDiff=Math.round((todayStart-targetStart)/86400000);
  if(dayDiff===0) return `Bugün ${hhmm}`;
  if(dayDiff===1) return `Dün ${hhmm}`;
  return d.toLocaleDateString('tr-TR',{day:'numeric',month:'short'});
}
function renderToolsGridHtml(){
  return `<div class="ksect-hd" style="margin-top:34px">
      <h2>⚡ Mühendislik Araçları &amp; Çalışma İstasyonları</h2>
      <span class="ksect-sub">Anında geçiş</span>
    </div>
    <div class="ktools">
      <div class="ktool" onclick="openPage('trafo')">
        <div class="ic">⚡</div>
        <div><b>Trafo Lab Analizörü</b><small>Boşta &amp; kısa devre hesabı, canlı fazör</small></div>
      </div>
      <div class="ktool" onclick="openPage('sim')">
        <div class="ic">∿</div>
        <div><b>RC Filtre Simülatörü</b><small>Canlı Bode genlik eğrisi &amp; kesim frekansı</small></div>
      </div>
      <div class="ktool" onclick="setMode('plan')">
        <div class="ic">▦</div>
        <div><b>AgyCal</b><small>Akıllı takvim, doğal dil komutu &amp; sınav radarı</small></div>
      </div>
      <div class="ktool" onclick="setMode('ai')">
        <div class="ic">◆</div>
        <div><b>Tam Ekran AI İstasyonu</b><small>Çoklu oturum, agy CLI &amp; yerel modeller</small></div>
      </div>
    </div>`;
}
function renderRootDocsHtml(docs){
  if(!docs||!docs.length) return '';
  return `<div class="ksect-hd">
      <h2>📌 Ortak Kök Belgeler</h2>
      <span class="ksect-sub">${docs.length} dosya</span>
    </div>
    <div class="rdocs">
      ${docs.map(d=>{
        const badge=rootDocScopeBadge(d);
        const relJs=escHtml(d.rel).replace(/'/g,"\\'");
        return `<div class="rdoc-chip" oncontextmenu="openRootDocScopeMenu(event,'${relJs}')">
          <button type="button" class="rdoc" onclick="openPage('${escHtml(d.id)}')" title="${escHtml(d.rel)} · ${escHtml(badge.title)}">
            ${fileTypeKey(d.rel||d.id)?fileTypeSvg(fileTypeKey(d.rel||d.id),false):`<span>${escHtml(d.icon||'📄')}</span>`}
            <span>${escHtml(d.title)}</span>
          </button>
          <button type="button" class="rdoc-sp-btn${badge.global?' global':''}" onclick="openRootDocScopeMenu(event,'${relJs}')" title="${escHtml(badge.title)} · Değiştirmek için tıkla">${escHtml(badge.text)}</button>
        </div>`;
      }).join('')}
    </div>`;
}
function renderKasaCardHtml(k,showSpaceBadge=false){
  const sp=showSpaceBadge?getSpaceObj(k.space):null;
  const counts=k.counts||{total:0,notes:0,docs:0,images:0};
  return `<div class="kcard" draggable="true" ondragstart="handleSpaceDragStart(event,'${k.key}')" ondragend="handleSpaceDragEnd(event)" style="--kacc:${escHtml(k.accent||'#e0a458')}" onclick="enterKasa('${k.key}','write')">
    <div class="kcard-top">
      <div class="kcard-ic">${escHtml(k.icon||'📘')}</div>
      <div class="kcard-head-actions">
        ${sp?`<span class="kcard-space-pill" title="Bağlı Çalışma Alanı">${escHtml(sp.icon)} ${escHtml(sp.title)}</span>`:''}
        <span class="kcard-tag">${escHtml(k.tag||'Çalışma Kasası')}</span>
        <button type="button" class="kcard-more" title="Kasa seçenekleri, düzenle veya taşı" onclick="event.stopPropagation();openKasaCardMenu(event,'${k.key}')">⋯</button>
      </div>
    </div>
    <div>
      <h3>${escHtml(k.title)}</h3>
      <div class="kcard-desc" style="margin-top:4px">${escHtml(k.desc||'')}</div>
    </div>
    <div class="kcard-previews">
      ${(k.previews||[]).slice(0,3).map(p=>`
        <div class="kprev" onclick="event.stopPropagation();currentKasa='${k.key}';${k.space?`currentSpace='${k.space}';`:''}rebuildTreeAndSources();openPage('${escHtml(p.id)}')" title="${escHtml(p.title)}">
          ${fileTypeKey(p.rel||p.id)?fileTypeSvg(fileTypeKey(p.rel||p.id),false):`<span>${escHtml(p.icon||'📄')}</span>`}<span style="overflow:hidden;text-overflow:ellipsis">${escHtml(p.title)}</span>
        </div>
      `).join('')||'<div class="kprev" style="color:var(--mut)">Henüz not yok — tıklayıp ekle</div>'}
    </div>
    <div class="kcard-foot">
      <span><b>${counts.total} kaynak</b> (${counts.notes} not${counts.docs?`, ${counts.docs} belge`:''}${counts.images?`, ${counts.images} görsel`:''}) · ${fmtRelTime(k.mtime)}</span>
      <div class="kcard-acts" onclick="event.stopPropagation()">
        <button onclick="triggerAssetUpload('${k.key}')" title="Bu kasaya bilgisayardan belge veya fotoğraf yükle">📎 Ekle</button>
        <button onclick="openNewNoteModal('${k.key}')" title="Bu kasaya yeni not ekle">＋ Not</button>
        <button onclick="enterKasa('${k.key}','study')" title="NotebookLM Çalışma Modunda Aç">◈ Çalış</button>
      </div>
    </div>
  </div>`;
}
function renderKasaRowHtml(k,showSpaceBadge=false){
  const sp=showSpaceBadge?getSpaceObj(k.space):null;
  const counts=k.counts||{total:0,notes:0,docs:0,images:0};
  return `<div class="krow" draggable="true" ondragstart="handleSpaceDragStart(event,'${k.key}')" ondragend="handleSpaceDragEnd(event)" style="--kacc:${escHtml(k.accent||'#e0a458')}" onclick="enterKasa('${k.key}','write')">
    <div class="krow-ico">${escHtml(k.icon||'📘')}</div>
    <div class="krow-main">
      <div style="display:flex;align-items:center;gap:8px;min-width:0">
        <span class="krow-title">${escHtml(k.title)}</span>
        ${sp?`<span class="kcard-space-pill">${escHtml(sp.icon)} ${escHtml(sp.title)}</span>`:''}
        <span class="kcard-tag">${escHtml(k.tag||'Kasa')}</span>
      </div>
      <div class="krow-sub">${escHtml(k.desc||'')}</div>
    </div>
    <div class="krow-stats">
      <span>${counts.notes} not · ${counts.docs+counts.images} dosya</span>
      <span>${fmtRelTime(k.mtime)}</span>
    </div>
    <div class="kcard-acts" onclick="event.stopPropagation()">
      <button onclick="openNewNoteModal('${k.key}')" title="Yeni not ekle">＋ Not</button>
      <button onclick="enterKasa('${k.key}','study')" title="Çalışma Modunda Aç">◈ Çalış</button>
      <button class="kcard-more" onclick="openKasaCardMenu(event,'${k.key}')" title="Seçenekler">⋯</button>
    </div>
  </div>`;
}
function renderKasalarBody(bodyEl){
  if(!bodyEl) return;
  const rawQ=kasaSearchQ.trim();
  const q=rawQ.toLowerCase();
  const activeSpaceObj=currentSpace!=='all'?getSpaceObj(currentSpace):null;

  if(q){
    const kMatches=kasalarData.filter(k=>{
      if(activeSpaceObj&&k.space!==activeSpaceObj.id) return false;
      return k.title.toLowerCase().includes(q)
        ||(k.desc||'').toLowerCase().includes(q)
        ||(k.tag||'').toLowerCase().includes(q)
        ||(k.previews||[]).some(p=>p.title.toLowerCase().includes(q));
    });
    const otherMatches=activeSpaceObj?kasalarData.filter(k=>k.space!==activeSpaceObj.id&&(
      k.title.toLowerCase().includes(q)||(k.desc||'').toLowerCase().includes(q)||(k.tag||'').toLowerCase().includes(q)||(k.previews||[]).some(p=>p.title.toLowerCase().includes(q))
    )):[];
    const pageHits=Object.entries(pages)
      .filter(([id,p])=>id.startsWith('note:')&&p&&(!activeSpaceObj||(!p.kasa?rootDocMatchesSpace(p,activeSpaceObj.id):p.space===activeSpaceObj.id))&&((p.t||'').toLowerCase().includes(q)||(p.rel||'').toLowerCase().includes(q)))
      .slice(0,10);

    bodyEl.innerHTML=`
      <div class="ksrch-summary">
        <span><span style="color:var(--cu)">🔎</span> "<b>${escHtml(rawQ)}</b>" için ${activeSpaceObj?`<b>${escHtml(activeSpaceObj.title)}</b> alanında`:'tüm alanlarda'} <b>${kMatches.length} kasa</b>, <b>${pageHits.length} doğrudan not/belge</b> bulundu.</span>
        ${activeSpaceObj?`<button type="button" class="hb" style="padding:4px 10px;font-size:12px" onclick="selectSpaceFilter('all')">Tüm Alanlarda Ara</button>`:''}
      </div>
      ${kMatches.length?`<div class="ksect-hd"><h2>❖ Eşleşen Kasalar</h2><span class="ksect-sub">${kMatches.length}</span></div>
        <div class="kgrid">${kMatches.map(k=>renderKasaCardHtml(k,true)).join('')}</div>`
      :`<div class="scard-empty" style="margin-bottom:24px"><span>Bu alanda "${escHtml(rawQ)}" ile eşleşen kasa yok.</span>${activeSpaceObj?`<button class="hb" onclick="selectSpaceFilter('all')">Tüm Alanlarda Ara</button>`:''}</div>`}
      ${pageHits.length?`<div class="ksect-hd"><h2>📄 Doğrudan Eşleşen Not &amp; Belgeler</h2><span class="ksect-sub">${pageHits.length}</span></div>
        <div class="rdocs">${pageHits.map(([id,p])=>`<button type="button" class="rdoc" onclick="${p.kasa?`currentKasa='${p.kasa}';${p.space?`currentSpace='${p.space}';`:''}rebuildTreeAndSources();`:''}openPage('${escHtml(id)}')"><span>${escHtml(p.i||'📄')}</span><span>${escHtml(p.t||id)}</span><span class="rdoc-sp">${escHtml(p.folder||'Ortak')}</span></button>`).join('')}</div>`:''}
      ${otherMatches.length?`<div class="ksect-hd"><h2>🗂 Diğer Alanlardaki Eşleşmeler</h2><span class="ksect-sub">${otherMatches.length}</span></div>
        <div class="kgrid">${otherMatches.map(k=>renderKasaCardHtml(k,true)).join('')}</div>`:''}
    `;
    return;
  }

  if(!activeSpaceObj){
    const globalRoots=rootDocsData.filter(d=>isRootDocGlobal(d));
    const isInitialLoading=!spacesData.length&&!_vaultSummaryLoaded&&!_vaultFullLoaded;
    bodyEl.innerHTML=`
      <div class="ksect-hd">
        <h2>🗂 Çalışma Alanların (${isInitialLoading?'…':spacesData.length})</h2>
        <span class="kdrag-hint">${isInitialLoading?'Alanlar yükleniyor…':'Alan kartına tıkla → içindeki kasaları gör'}</span>
      </div>
      <div class="sgrid">
        ${spacesData.map(sp=>{
          const spKasas=kasalarData.filter(k=>k.space===sp.id);
          const spScopedRoots=rootDocsData.filter(d=>rootDocOnlyInSpace(d,sp.id));
          const sc=sp.counts||{total:0,notes:0,docs:0,images:0};
          const chipsHtml=spKasas.length
            ? spKasas.slice(0,5).map(k=>`
                <button type="button" class="skchip" style="--kchip-acc:${escHtml(k.accent||sp.accent||'#e0a458')}" onclick="event.stopPropagation();enterKasa('${k.key}','write')" title="${escHtml(k.title)} (${k.counts?k.counts.total:0} kaynak)">
                  <span>${escHtml(k.icon||'📘')}</span>
                  <span>${escHtml(k.title)}</span>
                </button>
              `).join('') + (spKasas.length>5?`<span class="skchip-more">+${spKasas.length-5} kasa daha</span>`:'')
            : `<div class="scard-empty"><span>Henüz kasa eklenmemiş</span><button type="button" class="hb" style="padding:3px 9px;font-size:11px" onclick="event.stopPropagation();openNewKasaModal('${escHtml(sp.id)}')">＋ Kasa Ekle</button></div>`;
          return `<div class="scard" style="--sp-acc:${escHtml(sp.accent||'#e0a458')}" onclick="enterSpace('${escHtml(sp.id)}')" ondragover="handleSpaceDragOver(event,this)" ondragleave="handleSpaceDragLeave(this)" ondrop="handleSpaceDrop(event,'${escHtml(sp.id)}')">
            <div class="scard-top">
              <div class="scard-id">
                <div class="scard-ico">${escHtml(sp.icon||'🗂')}</div>
                <div class="scard-titles">
                  <div class="scard-tag">${escHtml(sp.tag||'Çalışma Alanı')}</div>
                  <div class="scard-title">${escHtml(sp.title)}</div>
                </div>
              </div>
              <button type="button" class="scard-act-btn" title="Alan seçenekleri (Düzenle / Kasa Ekle)" onclick="event.stopPropagation();openSpaceCardMenu(event,'${escHtml(sp.id)}')">⋯</button>
            </div>
            <div class="scard-desc">${escHtml(sp.desc||'')}</div>
            <div class="scard-chips">${chipsHtml}</div>
            <div class="scard-foot">
              <div class="scard-stat">
                <span><b>${spKasas.length}</b> kasa</span>
                <span>·</span>
                <span><b>${sc.notes}</b> not</span>
                ${(sc.docs+sc.images)?`<span>·</span><span><b>${sc.docs+sc.images}</b> kaynak</span>`:''}
                ${spScopedRoots.length?`<span>·</span><span><b>${spScopedRoots.length}</b> ortak</span>`:''}
              </div>
              <span class="scard-go">Alana Gir →</span>
            </div>
          </div>`;
        }).join('')}
        <div class="scard new-card" onclick="openSpaceModal()">
          <div style="font-size:26px;margin-bottom:4px;color:var(--cu)">＋</div>
          <b style="font-size:15px;color:var(--txt)">Yeni Çalışma Alanı Ekle</b>
          <span style="font-size:12.5px;color:var(--mut);max-width:230px">Örn. Dönem 8, Staj Dosyaları, Bitirme Projesi veya Sertifikalar</span>
        </div>
      </div>

      ${renderRootDocsHtml(globalRoots)}
      ${renderToolsGridHtml()}
    `;
    return;
  }

  const sp=activeSpaceObj;
  const spKasas=kasalarData.filter(k=>k.space===sp.id);
  const spRoots=rootDocsData.filter(d=>rootDocMatchesSpace(d,sp.id));

  const cardsHtml=spKasas.length
    ? (kasaViewMode==='list'
        ? `<div class="klist">${spKasas.map(k=>renderKasaRowHtml(k,false)).join('')}</div>`
        : `<div class="kgrid">
            ${spKasas.map(k=>renderKasaCardHtml(k,false)).join('')}
            <div class="kcard new-card" onclick="openNewKasaModal('${escHtml(sp.id)}')">
              <div style="font-size:28px;margin-bottom:4px">＋</div>
              <b style="font-size:15px;color:var(--txt)">${escHtml(sp.title)} Alanına Kasa Ekle</b>
              <span style="font-size:12.5px;max-width:220px">Yeni ders, laboratuvar, proje veya belge kasası oluştur</span>
            </div>
          </div>`)
    : `<div class="scard" style="--sp-acc:${escHtml(sp.accent||'#e0a458')};align-items:center;text-align:center;padding:38px 24px;margin-bottom:28px;cursor:default">
        <div class="scard-ico" style="width:56px;height:56px;font-size:28px">${escHtml(sp.icon||'🗂')}</div>
        <div>
          <div style="font-size:18px;font-weight:650;color:var(--txt)">${escHtml(sp.title)} henüz boş</div>
          <div style="color:var(--mut);font-size:13px;max-width:440px;margin-top:6px">Buraya yeni bir kasa ekleyebilir, başka bir alandaki kasayı yukarıdaki haplardan bu alana taşıyabilir veya doğrudan belge yükleyebilirsin.</div>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:6px">
          <button type="button" class="btn" style="padding:8px 16px" onclick="openNewKasaModal('${escHtml(sp.id)}')">＋ Bu Alana İlk Kasayı Ekle</button>
          <button type="button" class="hb" onclick="triggerSpaceUpload('${escHtml(sp.id)}')">📎 Doğrudan Belge / Görsel Ekle</button>
        </div>
      </div>`;

  bodyEl.innerHTML=`
    <div class="ksect-hd">
      <h2>❖ Kasalar (${spKasas.length})</h2>
      ${spKasas.length?`<span class="kdrag-hint">İpucu: Kartı üstteki başka bir alan hapına sürükleyerek taşıyabilirsin</span>`:''}
    </div>
    ${cardsHtml}
    ${renderRootDocsHtml(spRoots)}
    ${renderToolsGridHtml()}
  `;
}

function renderKasalarHome(m){
  const activeSpaceObj=currentSpace!=='all'?getSpaceObj(currentSpace):null;
  const totalKasas=kasalarData.length;
  const totalNotes=kasalarData.reduce((a,k)=>a+(k.counts?k.counts.notes:0),0);
  const totalDocs=kasalarData.reduce((a,k)=>a+(k.counts?k.counts.docs+k.counts.images:0),0);
  const hasQ=kasaSearchQ.length>0;

  if(!activeSpaceObj){
    /* ---- SEVİYE 1: ÇALIŞMA ALANLARI ---- */
    const loadingHero=!spacesData.length&&!_vaultSummaryLoaded&&!_vaultFullLoaded;
    const partialCounts=!_vaultFullLoaded&&totalNotes===0&&totalDocs===0;
    const heroStats=loadingHero
      ? 'Çalışma alanların yükleniyor…'
      : `<b>${spacesData.length} alan</b>, <b>${totalKasas} kasa</b>, <b>${partialCounts?'…':totalNotes} not</b>, <b>${partialCounts?'…':totalDocs} kaynak</b>.`;
    m.innerHTML=`<div class="khome">
      <div class="khero">
        <div>
          <h1><span style="color:var(--cu)">❖</span> Çalışma Alanları</h1>
          <p>Derslerini ve belgelerini dönem ve türe göre düzenli tut · ${heroStats}</p>
        </div>
        <div class="kbar">
          <div class="ksrch-wrap">
            <input class="ksrch" id="kasaSrchIn" placeholder="Alan, kasa veya ders notu ara…" value="${escHtml(kasaSearchQ)}">
            <button type="button" class="ksrch-clr ${hasQ?'show':''}" id="kasaSrchClr" title="Aramayı temizle">✕</button>
          </div>
          <button class="btn" style="padding:8px 14px" onclick="openSpaceModal()">＋ Yeni Alan</button>
          <button class="hb" onclick="openNewKasaModal()">＋ Yeni Kasa</button>
          <button class="hb" onclick="triggerAssetUpload()" title="Aktif kasaya belge/fotoğraf yükle">📎 Belge Ekle</button>
        </div>
      </div>
      <div id="kasaHomeBody"></div>
    </div>`;
  }else{
    /* ---- SEVİYE 2: SEÇİLİ ÇALIŞMA ALANI İÇİNDEKİ KASALAR ---- */
    const sp=activeSpaceObj;
    const spKasas=kasalarData.filter(k=>k.space===sp.id);
    const spNotes=spKasas.reduce((a,k)=>a+(k.counts?k.counts.notes:0),0);
    const spDocs=spKasas.reduce((a,k)=>a+(k.counts?k.counts.docs+k.counts.images:0),0);

    const pillsHtml=spacesData.map(s=>`
      <button type="button" class="spill ${s.id===sp.id?'on':''}" style="--sp-acc:${escHtml(s.accent||'#e0a458')}" onclick="enterSpace('${escHtml(s.id)}')" ondragover="handleSpaceDragOver(event,this)" ondragleave="handleSpaceDragLeave(this)" ondrop="handleSpaceDrop(event,'${escHtml(s.id)}')" title="${escHtml(s.title)} · Kasayı buraya sürükleyip taşıyabilirsin">
        <span>${escHtml(s.icon||'🗂')}</span>
        <span>${escHtml(s.title)}</span>
        <span class="spill-cnt">${s.count_kasas||0}</span>
      </button>
    `).join('')+`<button type="button" class="spill" onclick="openSpaceModal()" title="Yeni Çalışma Alanı Oluştur">＋ Yeni Alan</button>`;

    m.innerHTML=`<div class="khome">
      <div class="snav">
        <div class="snav-left">
          <button type="button" class="snav-back" onclick="selectSpaceFilter('all',true)">← Tüm Alanlar</button>
          <div class="snav-pills">${pillsHtml}</div>
        </div>
        <div class="vmode" title="Görünüm Modu">
          <button type="button" class="${kasaViewMode!=='list'?'on':''}" onclick="setKasaViewMode('grid')">⊞ Kart</button>
          <button type="button" class="${kasaViewMode==='list'?'on':''}" onclick="setKasaViewMode('list')">☰ Liste</button>
        </div>
      </div>

      <div class="khero">
        <div>
          <h1><span>${escHtml(sp.icon||'🗂')}</span> ${escHtml(sp.title)} <span class="scard-tag" style="--sp-acc:${escHtml(sp.accent||'#e0a458')};margin:0;vertical-align:middle">${escHtml(sp.tag||'Alan')}</span></h1>
          <p>${escHtml(sp.desc||'')} · <b>${spKasas.length} kasa</b>, <b>${spNotes} not</b>, <b>${spDocs} PDF/görsel kaynak</b>.</p>
        </div>
        <div class="kbar">
          <div class="ksrch-wrap">
            <input class="ksrch" id="kasaSrchIn" placeholder="Bu alanda kasa veya not ara…" value="${escHtml(kasaSearchQ)}">
            <button type="button" class="ksrch-clr ${hasQ?'show':''}" id="kasaSrchClr" title="Aramayı temizle">✕</button>
          </div>
          <button class="hb" onclick="openSpaceModal('${escHtml(sp.id)}')">✎ Alanı Düzenle</button>
          <button class="hb" onclick="triggerSpaceUpload('${escHtml(sp.id)}')">📎 Belge Ekle</button>
          <button class="btn" style="padding:8px 14px" onclick="openNewKasaModal('${escHtml(sp.id)}')">＋ Yeni Kasa</button>
        </div>
      </div>
      <div id="kasaHomeBody"></div>
    </div>`;
  }

  const bodyEl=$('#kasaHomeBody');
  renderKasalarBody(bodyEl);

  const sIn=$('#kasaSrchIn');
  const sClr=$('#kasaSrchClr');
  let lastTrimQ=kasaSearchQ.trim().toLowerCase();
  if(sIn){
    sIn.oninput=e=>{
      kasaSearchQ=e.target.value;
      if(sClr) sClr.classList.toggle('show',kasaSearchQ.length>0);
      const nextTrimQ=kasaSearchQ.trim().toLowerCase();
      if(nextTrimQ!==lastTrimQ){
        lastTrimQ=nextTrimQ;
        renderKasalarBody(bodyEl);
      }
    };
    sIn.onkeydown=e=>{
      if(e.key==='Escape'&&kasaSearchQ){
        e.preventDefault();
        kasaSearchQ='';
        sIn.value='';
        if(sClr) sClr.classList.remove('show');
        lastTrimQ='';
        renderKasalarBody(bodyEl);
      }
    };
  }
  if(sClr){
    sClr.onclick=()=>{
      kasaSearchQ='';
      if(sIn){ sIn.value=''; sIn.focus(); }
      sClr.classList.remove('show');
      lastTrimQ='';
      renderKasalarBody(bodyEl);
    };
  }
}

function closeKasaModal(){ $('#kasaModal').classList.remove('show'); }
$('#kasaModal').onclick=e=>{ if(e.target.id==='kasaModal') closeKasaModal(); };
function bindKasaModalEnter(submitFn){
  const box=$('#kasaModalBox');
  if(!box) return;
  box.onkeydown=e=>{
    if(e.key==='Escape'){ e.preventDefault(); closeKasaModal(); return; }
    if(e.key!=='Enter'||e.isComposing) return;
    const tag=(e.target.tagName||'').toUpperCase();
    if(tag==='BUTTON'||tag==='A') return;
    if(tag==='TEXTAREA'){
      if(e.ctrlKey||e.metaKey){ e.preventDefault(); submitFn(); }
      return;
    }
    if(tag==='INPUT'&&(e.target.type==='file'||e.target.type==='button'||e.target.type==='submit')) return;
    e.preventDefault();
    submitFn();
  };
}

function openSpaceModal(spaceId=null){
  const existing=spaceId?getSpaceObj(spaceId):null;
  const box=$('#kasaModalBox');
  box.innerHTML=`
    <h3>${existing?`✎ Çalışma Alanını Düzenle · ${escHtml(existing.title)}`:'🗂 Yeni Çalışma Alanı Oluştur'}</h3>
    <label>Alan Adı
      <input id="msTitle" placeholder="ör. Dönem 8, Staj & Başvuru, Bitirme Projesi" value="${escHtml(existing?existing.title:'')}">
    </label>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <label>İkon Seç
        <select id="msIcon">${renderIconOptions(existing?existing.icon:'🗂')}</select>
      </label>
      <label>Kısa Etiket
        <input id="msTag" placeholder="ör. EEM · 8. Dönem" value="${escHtml(existing?existing.tag:'Çalışma Alanı')}">
      </label>
    </div>
    <label>Vurgu Rengi
      ${renderAccentSwatches('msAccent',existing?existing.accent:'#79c0ff')}
    </label>
    <label>Kısa Açıklama
      <textarea id="msDesc" rows="2" placeholder="Bu alanda toplanacak ders kasaları veya belge türleri…">${escHtml(existing?existing.desc:'')}</textarea>
    </label>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:6px">
      ${(existing&&spacesData.length>1)?`<button class="hb" style="color:var(--err,#f85149);border-color:color-mix(in srgb,var(--err,#f85149) 40%,var(--line))" onclick="deleteSpaceConfirm('${escHtml(existing.id)}')">🗑 Alanı Sil</button>`:'<span></span>'}
      <div style="display:flex;gap:8px">
        <button class="hb" onclick="closeKasaModal()">İptal</button>
        <button class="btn" style="padding:7px 16px" onclick="submitSpace(${existing?`'${escHtml(existing.id)}'`:'null'})">${existing?'Değişiklikleri Kaydet':'Alanı Oluştur'}</button>
      </div>
    </div>`;
  $('#kasaModal').classList.add('show');
  bindKasaModalEnter(()=>submitSpace(existing?existing.id:null));
  setTimeout(()=>$('#msTitle')?.focus(),50);
}
async function submitSpace(spaceId=null){
  const title=$('#msTitle').value.trim();
  const icon=$('#msIcon').value;
  const tag=$('#msTag').value.trim();
  const accent=$('#msAccent').value.trim()||'#e0a458';
  const desc=$('#msDesc').value.trim();
  if(!title){ $('#msTitle').focus(); return; }
  const prev=spaceId?getSpaceObj(spaceId):null;
  const prevCopy=prev?{id:prev.id,title:prev.title,icon:prev.icon,accent:prev.accent,tag:prev.tag,desc:prev.desc}:null;
  try{
    const res=await api('/api/space',{id:spaceId||undefined,title,icon,accent,tag,desc});
    let activeId=res.id;
    pushAppUndo({
      label:prevCopy?`"${prevCopy.title}" alan düzenlemesi`:`"${res.title}" alanını oluşturma`,
      undo:async()=>{
        if(prevCopy){
          await api('/api/space',prevCopy);
        }else{
          await api('/api/space?id='+encodeURIComponent(activeId),null,'DELETE');
          if(currentSpace===activeId) currentSpace='all';
        }
        await loadVault();
      },
      redo:async()=>{
        const saved=await api('/api/space',{id:prevCopy?prevCopy.id:undefined,title,icon,accent,tag,desc});
        activeId=saved.id;
        await loadVault();
      }
    });
    closeKasaModal();
    await loadVault();
    enterSpace(res.id);
    toast(`🗂 "${res.title}" çalışma alanı kaydedildi`);
  }catch(e){ alert('Çalışma alanı kaydedilemedi: '+e.message); }
}
async function deleteSpaceConfirm(spaceId){
  const sp=getSpaceObj(spaceId);
  if(!sp) return;
  if(!confirm(`"${sp.title}" çalışma alanı kaldırılsın mı?\n\nBu alandaki kasalar ve dosyalar ASLA silinmez; varsayılan başka bir alana güvenle aktarılır.`)) return;
  const spCopy={title:sp.title,icon:sp.icon,accent:sp.accent,tag:sp.tag,desc:sp.desc};
  const affectedKeys=kasalarData.filter(k=>k.space===spaceId).map(k=>k.key);
  try{
    const res=await api('/api/space?id='+encodeURIComponent(spaceId),null,'DELETE');
    let restoredId=null;
    pushAppUndo({
      label:`"${spCopy.title}" alanını geri alma`,
      undo:async()=>{
        const created=await api('/api/space',spCopy);
        restoredId=created.id;
        for(const key of affectedKeys){
          await api('/api/kasa/update',{key,space:restoredId});
        }
        await loadVault();
        enterSpace(restoredId);
      },
      redo:async()=>{
        const delId=restoredId||spaceId;
        await api('/api/space?id='+encodeURIComponent(delId),null,'DELETE');
        if(currentSpace===delId) currentSpace='all';
        await loadVault();
      }
    });
    closeKasaModal();
    if(currentSpace===spaceId) currentSpace=res.fallback||'all';
    await loadVault();
    toast(`🗂 "${sp.title}" kaldırıldı (Ctrl+Z: Geri al)`);
  }catch(e){ alert('Alan silinemedi: '+e.message); }
}

function openNewKasaModal(defaultSpaceId=null){
  const prefSpace=defaultSpaceId||(currentSpace!=='all'?currentSpace:(spacesData[0]?spacesData[0].id:'belgeler'));
  const box=$('#kasaModalBox');
  box.innerHTML=`
    <h3>❖ Yeni Çalışma Kasası Oluştur</h3>
    <label>Bağlı Çalışma Alanı
      <select id="mkSpace">
        ${spacesData.map(sp=>`<option value="${escHtml(sp.id)}" ${sp.id===prefSpace?'selected':''}>${escHtml(sp.icon||'🗂')} ${escHtml(sp.title)}</option>`).join('')}
      </select>
    </label>
    <label>Kasa / Ders / Belge Grubu Adı
      <input id="mkTitle" placeholder="ör. Güç Elektroniği, Bitirme Projesi veya Sertifikalar">
    </label>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <label>İkon Seç
        <select id="mkIcon">${renderIconOptions('📘')}</select>
      </label>
      <label>Etiket (Kısa Kategori)
        <input id="mkTag" placeholder="ör. EEM · Dönem 8" value="Çalışma Kasası">
      </label>
    </div>
    <label>Kart Rengi
      ${renderAccentSwatches('mkAccent',(getSpaceObj(prefSpace)||{}).accent||'#e0a458')}
    </label>
    <label>Kısa Açıklama
      <textarea id="mkDesc" rows="2" placeholder="Bu kasada tutulacak ders notları, deney föyleri ve kaynaklar…"></textarea>
    </label>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
      <button class="hb" onclick="closeKasaModal()">İptal</button>
      <button class="btn" style="padding:7px 16px" onclick="submitNewKasa()">Oluştur ve Aç</button>
    </div>`;
  $('#kasaModal').classList.add('show');
  bindKasaModalEnter(submitNewKasa);
  setTimeout(()=>$('#mkTitle').focus(),50);
}
async function submitNewKasa(){
  const title=$('#mkTitle').value.trim();
  const tag=$('#mkTag').value.trim();
  const icon=$('#mkIcon').value;
  const desc=$('#mkDesc').value.trim();
  const space=$('#mkSpace')?$('#mkSpace').value:'';
  const accent=$('#mkAccent')?$('#mkAccent').value:'#e0a458';
  if(!title){ $('#mkTitle').focus(); return; }
  try{
    const res=await api('/api/kasa',{title,tag,icon,desc,space,accent});
    closeKasaModal();
    await loadVault();
    enterKasa(res.key,'write');
    toast(`❖ "${title}" kasası oluşturuldu`,res.index_id);
  }catch(e){ alert('Kasa oluşturulamadı: '+e.message); }
}

function openEditKasaModal(kasaKey){
  const kObj=kasalarData.find(k=>k.key===kasaKey);
  if(!kObj) return;
  const box=$('#kasaModalBox');
  box.innerHTML=`
    <h3>✎ Kasayı Düzenle · ${escHtml(kObj.title)}</h3>
    <label>Çalışma Alanı (Kasa Taşıma)
      <select id="ekSpace">
        ${spacesData.map(sp=>`<option value="${escHtml(sp.id)}" ${sp.id===kObj.space?'selected':''}>${escHtml(sp.icon||'🗂')} ${escHtml(sp.title)}</option>`).join('')}
      </select>
    </label>
    <label>Görünen Kasa Adı
      <input id="ekTitle" value="${escHtml(kObj.title)}">
    </label>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <label>İkon Seç
        <select id="ekIcon">${renderIconOptions(kObj.icon||'📘')}</select>
      </label>
      <label>Etiket
        <input id="ekTag" value="${escHtml(kObj.tag||'')}">
      </label>
    </div>
    <label>Kart Rengi
      ${renderAccentSwatches('ekAccent',kObj.accent||'#e0a458')}
    </label>
    <label>Kısa Açıklama
      <textarea id="ekDesc" rows="2">${escHtml(kObj.desc||'')}</textarea>
    </label>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
      <button class="hb" onclick="closeKasaModal()">İptal</button>
      <button class="btn" style="padding:7px 16px" onclick="submitEditKasa('${kasaKey}')">Kaydet</button>
    </div>`;
  $('#kasaModal').classList.add('show');
  bindKasaModalEnter(()=>submitEditKasa(kasaKey));
  setTimeout(()=>$('#ekTitle').focus(),50);
}
async function submitEditKasa(kasaKey){
  const title=$('#ekTitle').value.trim();
  const space=$('#ekSpace').value;
  const icon=$('#ekIcon').value;
  const tag=$('#ekTag').value.trim();
  const accent=$('#ekAccent').value.trim();
  const desc=$('#ekDesc').value.trim();
  if(!title){ $('#ekTitle').focus(); return; }
  const prevObj=kasalarData.find(k=>k.key===kasaKey);
  const prevMeta=prevObj?{key:kasaKey,title:prevObj.title,space:prevObj.space,icon:prevObj.icon,tag:prevObj.tag,accent:prevObj.accent,desc:prevObj.desc}:null;
  const nextMeta={key:kasaKey,title,space,icon,tag,accent,desc};
  try{
    await api('/api/kasa/update',nextMeta);
    if(prevMeta){
      pushAppUndo({
        label:`"${prevMeta.title}" kasa düzenlemesi`,
        undo:async()=>{ await api('/api/kasa/update',prevMeta); await loadVault(); },
        redo:async()=>{ await api('/api/kasa/update',nextMeta); await loadVault(); }
      });
    }
    closeKasaModal();
    await loadVault();
    toast(`❖ "${title}" güncellendi (Ctrl+Z: Geri al)`);
  }catch(e){ alert('Kasa güncellenemedi: '+e.message); }
}

function defaultTargetInScope(){
  if(currentKasa!=='all') return currentKasa;
  if(currentSpace!=='all'){
    const spKasa=kasalarData.find(k=>k.space===currentSpace);
    if(spKasa) return spKasa.key;
  }
  return '';
}
function openNewFolderModal(defaultParent,parentLabel){
  const targets=flattenFolderTargets();
  const fallbackParent=defaultParent||defaultTargetInScope()||(targets[0]?targets[0].rel:'Elektrik_Makineleri_Lab');
  const box=$('#kasaModalBox');
  box.innerHTML=`
    <h3>📁 Yeni Açılır Klasör Oluştur</h3>
    <label>Üst Kasa / Klasör
      <select id="mfParent">
        ${targets.map(t=>`<option value="${t.rel}" ${t.rel===fallbackParent?'selected':''}>${'  '.repeat(t.depth)}${t.depth?'└─ ':'❖ '}${escHtml(t.label)}</option>`).join('')}
      </select>
    </label>
    <label>Klasör Adı
      <input id="mfName" placeholder="ör. Çalışma Kağıtları, Vize Soruları, Ödevler…">
    </label>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
      <button class="hb" onclick="closeKasaModal()">İptal</button>
      <button class="btn" style="padding:7px 16px" onclick="submitNewFolder()">Klasör Oluştur</button>
    </div>`;
  $('#kasaModal').classList.add('show');
  bindKasaModalEnter(submitNewFolder);
  setTimeout(()=>$('#mfName')?.focus(),50);
}
async function submitNewFolder(){
  const parent=$('#mfParent').value;
  const name=$('#mfName').value.trim();
  if(!name){ $('#mfName').focus(); return; }
  try{
    const res=await api('/api/folder',{parent,name});
    closeKasaModal();
    const topKasa=res.kasa||parent.split('/')[0];
    TREE_OPEN[topKasa]=true;
    TREE_OPEN[parent]=true;
    if(res.rel) TREE_OPEN[res.rel]=true;
    if(currentKasa!=='all'&&currentKasa!==topKasa) currentKasa=topKasa;
    await loadVault();
    saveSessionTabs();
    toast(`📁 "${res.name}" klasörü oluşturuldu`);
  }catch(e){ alert('Klasör oluşturulamadı: '+e.message); }
}

function openNewNoteModal(defaultTarget){
  const targets=flattenFolderTargets();
  const targetRel=defaultTarget||defaultTargetInScope()||(targets[0]?targets[0].rel:'Elektrik_Makineleri_Lab');
  const box=$('#kasaModalBox');
  const opts=targets.length
    ? targets.map(t=>`<option value="${t.rel}" ${t.rel===targetRel?'selected':''}>${'  '.repeat(t.depth)}${t.depth?'└─ 📁 ':'❖ '}${escHtml(t.label)}</option>`).join('')
    : kasalarData.map(k=>`<option value="${k.key}" ${k.key===targetRel?'selected':''}>${k.icon} ${k.title}</option>`).join('');
  box.innerHTML=`
    <h3>📝 Kasaya / Klasöre Yeni Not &amp; Belge/Fotoğraf Ekle</h3>
    <label>Hedef Kasa / Klasör
      <select id="mnKasa">${opts}</select>
    </label>
    <label>📎 Bilgisayardan Belge / Fotoğraf Seç (PDF, Word, Görsel, MD, TXT)
      <input type="file" id="mnFiles" multiple accept=".md,.txt,.html,.pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.csv,image/*" style="cursor:pointer" onchange="if(this.files.length&&!$('#mnTitle').value.trim()){$('#mnTitle').value=this.files[0].name.replace(/\\.[^.]+$/,'').replace(/[_-]+/g,' ');}">
    </label>
    <label>Not Başlığı (Sadece dosya yüklüyorsan boş bırakabilirsin)
      <input id="mnTitle" placeholder="ör. Deney 4 — Asenkron Motor Hız Kontrolü">
    </label>
    <label>İlk İçerik (Markdown / LaTeX)
      <textarea id="mnBody" rows="4" placeholder="# Başlık\n\nNot içeriğini buraya yazabilir veya yukarıdan belge/fotoğraf seçebilirsin…"></textarea>
    </label>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
      <button class="hb" onclick="closeKasaModal()">İptal</button>
      <button class="btn" style="padding:7px 16px" onclick="submitNewNote()">Ekle ve Aç</button>
    </div>`;
  $('#kasaModal').classList.add('show');
  bindKasaModalEnter(submitNewNote);
  setTimeout(()=>$('#mnTitle').focus(),50);
}
async function submitNewNote(){
  const target=$('#mnKasa').value;
  const topKasa=target.split('/')[0];
  const title=$('#mnTitle').value.trim();
  const content=$('#mnBody').value;
  const filesEl=$('#mnFiles');
  const files=filesEl&&filesEl.files?[...filesEl.files]:[];
  if(!title&&!files.length){ $('#mnTitle').focus(); return; }
  try{
    closeKasaModal();
    if(currentKasa!=='all') currentKasa=topKasa;
    TREE_OPEN[topKasa]=true;
    TREE_OPEN[target]=true;
    if(title){
      const res=await api('/api/note/create',{kasa:target,title,content});
      if(files.length){
        await dropImagesToNote(res.id,files);
      }
      await loadVault();
      unlockedNotes.add(res.id);
      openPage(res.id);
      toast(`📝 "${title}"${files.length?` (+${files.length} ek dosya)`:''} oluşturuldu`,res.id);
    }else if(files.length){
      pendingUploadTarget=target;
      await handleGlobalUpload(files);
    }
  }catch(e){ alert('İşlem hatası: '+e.message); }
}

let pendingUploadTarget=null;
let pendingSpaceUpload=null;
function triggerAssetUpload(targetKasaOrRel){
  if(String(targetKasaOrRel||'').startsWith('note:')&&targetKasaOrRel===notionState.noteId&&notionState.locked){
    toast('🔒 Düzenleme kilitli — ek yüklemek için önce "🔒 Kilitli" butonuna tıklayın',targetKasaOrRel);
    return;
  }
  pendingUploadTarget=targetKasaOrRel||null;
  pendingSpaceUpload=null;
  const inp=$('#hiddenFileIn');
  if(inp){ inp.value=''; inp.click(); }
}
function triggerSpaceUpload(spaceId){
  pendingSpaceUpload=spaceId||null;
  pendingUploadTarget=null;
  const inp=$('#hiddenFileIn');
  if(inp){ inp.value=''; inp.click(); }
}
async function handleGlobalUpload(fileList){
  if(!fileList||!fileList.length) return;
  const explicitTarget=pendingUploadTarget;
  const spaceUploadId=pendingSpaceUpload;
  pendingUploadTarget=null;
  pendingSpaceUpload=null;
  try{
    let targetRel='';
    const attachToNote=explicitTarget
      ?(String(explicitTarget).startsWith('note:')?explicitTarget:null)
      :(!spaceUploadId&&String(active).startsWith('note:')?active:null);
    if(attachToNote){
      await dropImagesToNote(attachToNote,[...fileList]);
      return;
    }
    if(explicitTarget){
      targetRel=explicitTarget;
    }else if(spaceUploadId){
      const existingKasa=kasalarData.find(k=>k.space===spaceUploadId);
      if(existingKasa){
        targetRel=existingKasa.key;
      }else{
        const sp=getSpaceObj(spaceUploadId);
        const defTitle=spaceUploadId==='belgeler'?'Genel Belgeler':`${sp?sp.title:spaceUploadId} Belgeleri`;
        const created=await api('/api/kasa',{
          title:defTitle,
          tag:sp?sp.tag:'Çalışma Kasası',
          icon:sp?sp.icon:'🗂',
          accent:sp?sp.accent:'#7bc47f',
          space:spaceUploadId,
          desc:`${sp?sp.title:'Çalışma alanı'} belgeleri ve kaynakları.`
        });
        targetRel=created.key;
      }
    }else{
      targetRel=defaultTargetInScope()||(kasalarData[0]?kasalarData[0].key:'');
    }
    const uploaded=[];
    for(const f of fileList){
      uploaded.push(await uploadAssetFile(f,f.name,targetRel));
    }
    if(targetRel){
      TREE_OPEN[targetRel.split('/')[0]]=true;
      TREE_OPEN[targetRel]=true;
    }
    await loadVault();
    if(uploaded.length===1){
      const u=uploaded[0];
      if(isSideDoc(u.rel||u.id)){
        openRightViewer(u.rel,u.name);
      }else{
        openPage(u.id);
      }
    }else{
      renderMain();
    }
    toast(`📎 ${uploaded.length} belge/fotoğraf kasaya eklendi`,uploaded[0]?uploaded[0].id:undefined);
  }catch(e){ alert('Yükleme hatası: '+e.message); }
}

async function removeEmbed(fileRef){
  const id=active; if(!String(id).startsWith('note:')) return;
  if(notionState.locked){ toast('🔒 Not kilitli — ek kaldırmak için önce düzenleme kilidini açın',id); return; }
  const noteRel=id.slice(5); const n=noteCache[id]; if(!n) return;
  const base=String(fileRef).split('/').pop().split('\\').pop();
  const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const b=esc(base);
  const re=new RegExp('[ \\t]*!?\\[\\[[^\\]\\n]*'+b+'[^\\]\\n]*\\]\\][ \\t]*\\n?|[ \\t]*!?\\[[^\\]\\n]*\\]\\([^)\\n]*'+b+'[^)\\n]*\\)[ \\t]*\\n?','gi');
  if(!re.test(n.content)){ alert('Not metninde bu ek bulunamadı.'); return; }
  re.lastIndex=0;
  if(!confirm('"'+base+'" eki bu nottan kaldırılsın mı?')) return;
  const content=n.content.replace(re,'');
  try{
    noteCache[id]=await api('/api/note',{rel:noteRel,content});
    await loadVault(); renderMain();
    toast('Ek nottan kaldırıldı');
    const fileRel=String(fileRef).includes('/')?String(fileRef):(noteRel.split('/')[0]+'/'+base);
    if(pages['note:'+fileRel]&&confirm('Dosya kasada duruyor. Tamamen silinsin mi?')) deleteActiveNote('note:'+fileRel);
  }catch(e){ alert('Kaldırılamadı: '+e.message); }
}
async function deleteActiveNote(id){
  if(!String(id).startsWith('note:')||isExtNoteId(id)) return;
  const rel=id.slice(5);
  if(!confirm(`"${rel}" dosyasını kasadan silmek istediğine emin misin?`)) return;
  const ext=rel.includes('.')?rel.slice(rel.lastIndexOf('.')).toLowerCase():'';
  const restorableText=['.md','.txt','.html','.csv'].includes(ext);
  let backupContent=null;
  if(restorableText){
    if(noteCache[id]&&typeof noteCache[id].content==='string'){
      backupContent=noteCache[id].content;
    }else{
      try{
        const loaded=await api('/api/note?rel='+encodeURIComponent(rel));
        if(loaded&&typeof loaded.content==='string') backupContent=loaded.content;
      }catch(e){}
    }
  }
  try{
    await api('/api/note?rel='+encodeURIComponent(rel),null,'DELETE');
    delete noteCache[id];
    invalidateNoteDomCache(id);
    delete pages[id];
    checkedSources.delete(rel);
    closeTab(id,{silentUndo:true});
    if(typeof rvCurrentRel!=='undefined'&&rvCurrentRel===rel&&viewerPrev) closeRightViewer();
    await loadVault();
    renderTree();
    if(String(active).startsWith('note:')||openTabs.length) try{renderMain()}catch(e){}
    if(restorableText&&backupContent!==null){
      pushAppUndo({
        label:`"${rel.split('/').pop()}" dosyasını geri yükle`,
        undo:async()=>{
          noteCache[id]=await api('/api/note',{rel,content:backupContent});
          await loadVault();
          openPage(id);
        },
        redo:async()=>{
          await api('/api/note?rel='+encodeURIComponent(rel),null,'DELETE');
          delete noteCache[id];
          delete pages[id];
          closeTab(id,{silentUndo:true});
          await loadVault();
        }
      });
      toast(`🗑 Silindi: ${rel} (Ctrl+Z: Geri yükle)`);
    }else{
      toast(`🗑 Silindi: ${rel}`);
    }
  }catch(e){ alert('Silinemedi: '+e.message); }
}

/* ---------- Sağ Panel: Gerçek Sayfa & Kasa Özellikleri ---------- */
function updateRightProps(){
  const host=$('#propsContent'); if(!host) return;
  if(String(active).startsWith('note:')){
    const rel=active.slice(5);
    const p=pages[active]||{t:rel,folder:'Kasa',ext:'.md'};
    if((p.ext||'').toLowerCase()==='.pdf'){
      const info=pdfInfoCache[active];
      const inLinks=backlinksMap[active]||[];
      host.innerHTML=`
        <div class="src" style="margin:0"><span>Kasa</span><b class="mono" style="color:var(--cu)">${p.folder||'—'}</b></div>
        <div class="src" style="margin:0"><span>PDF Dosyası</span><b class="mono" style="font-size:11px">${rel}</b></div>
        <div class="src" style="margin:0"><span>Boyut &amp; Sayfa</span><b class="mono">${info?`${info.pages} sayfa · ${info.size_kb} KB`:'Okunuyor…'}</b></div>
        <div style="display:flex;gap:6px;margin-top:4px">
          <button class="hb" style="flex:1" onclick="togglePdfDrawer('${active}','text')">🔍 Metin &amp; OCR</button>
          <button class="hb" style="flex:1" onclick="togglePdfDrawer('${active}','scratch')">✎ Not Tut</button>
        </div>
        <div style="display:flex;gap:6px;margin-top:4px">
          <button class="hb" style="flex:1" onclick="dockDocToRightAndReturn('${active}')">📌 Sağ Panele Al</button>
          <button class="hb" style="flex:1" onclick="printPdfFrame('${rel}')">🖨 Yazdır</button>
        </div>
        <div class="ph" style="padding:10px 0 2px"><span>Buraya Bağlananlar (${inLinks.length})</span></div>
        ${inLinks.length?inLinks.map(x=>`<div class="ti" onclick="openPage('${x.id}')">↖ ${x.title}</div>`).join(''):'<div style="color:var(--mut);font-size:12px;padding:2px 6px">Geri bağlantı yok</div>'}
      `;
      return;
    }
    const n=noteCache[active];
    const txt=n&&n.content?n.content:'';
    const words=txt.trim()?txt.trim().split(/\s+/).length:0;
    const lines=txt?txt.split('\n').length:0;
    const readMin=Math.max(1,Math.ceil(words/180));
    const headings=[...txt.matchAll(/^(#{1,3})\s+(.+)$/gm)].map(m=>({lvl:m[1].length,t:m[2].replace(/[*_`]/g,'').trim()}));
    const outLinks=[...txt.matchAll(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g)].map(m=>resolveWiki(m[0].slice(2,-2))).filter(x=>x.id);
    const uniqOut=[]; outLinks.forEach(x=>{if(!uniqOut.some(u=>u.id===x.id))uniqOut.push(x);});
    const inLinks=backlinksMap[active]||[];

    const isRootFile=!rel.includes('/');
    const rootScopeRow=isRootFile?(()=>{
      const badge=rootDocScopeBadge(n||p);
      const relJs=escHtml(rel).replace(/'/g,"\\'");
      return `<div class="src" style="margin:0;cursor:pointer" onclick="openRootDocScopeMenu(event,'${relJs}')" title="${escHtml(badge.title)} · Değiştirmek için tıkla"><span>Kapsam</span><b class="mono" style="color:var(--cu)">${escHtml(badge.text)} ▾</b></div>`;
    })():'';

    host.innerHTML=`
      <div class="src" style="margin:0"><span>Kasa</span><b class="mono" style="color:var(--cu)">${p.folder||'—'}</b></div>
      ${rootScopeRow}
      <div class="src" style="margin:0"><span>Dosya</span><b class="mono" style="font-size:11px">${rel}</b></div>
      <div class="src" style="margin:0"><span>İstatistik</span><b class="mono">${words} kelime · ${lines} satır (~${readMin} dk)</b></div>
      <div style="display:flex;gap:6px;margin-top:4px">
        <button class="hb" style="flex:1" onclick="window.print()">🖨 A4 Yazdır</button>
        <button class="hb" style="flex:1" onclick="openNewNoteModal('${p.kasa||''}')">＋ Yeni Not</button>
      </div>
      ${headings.length?`<div class="ph" style="padding:10px 0 2px"><span>İçindekiler (${headings.length})</span></div>`+
        headings.slice(0,14).map(h=>`<div class="ti" style="padding-left:${(h.lvl-1)*10+6}px;font-size:12px" onclick="scrollToHeading('${h.t.replace(/'/g,"\\'")}')">§ ${h.t}</div>`).join(''):''}
      <div class="ph" style="padding:10px 0 2px"><span>Not İçi Bağlantılar (${uniqOut.length})</span></div>
      ${uniqOut.length?uniqOut.map(x=>`<div class="ti" onclick="openPage('${x.id}')">↗ ${x.label}</div>`).join(''):'<div style="color:var(--mut);font-size:12px;padding:2px 6px">Bağlantı yok</div>'}
      <div class="ph" style="padding:10px 0 2px"><span>Buraya Bağlananlar (${inLinks.length})</span></div>
      ${inLinks.length?inLinks.map(x=>`<div class="ti" onclick="openPage('${x.id}')">↖ ${x.title}</div>`).join(''):'<div style="color:var(--mut);font-size:12px;padding:2px 6px">Geri bağlantı yok</div>'}
    `;
  }else{
    const kObj=kasalarData.find(k=>k.key===currentKasa);
    const spObj=getSpaceObj(currentSpace)||(kObj?getSpaceObj(kObj.space):null);
    const visKasas=currentSpace==='all'?kasalarData:kasalarData.filter(k=>k.space===currentSpace);
    host.innerHTML=`
      <div class="src" style="margin:0"><span>Görünüm</span><b class="mono">${escHtml(pg(active).t)}</b></div>
      <div class="src" style="margin:0"><span>Çalışma Alanı</span><b class="mono">${spObj?`${escHtml(spObj.icon)} ${escHtml(spObj.title)}`:'Tüm Alanlar'}</b></div>
      <div class="src" style="margin:0"><span>Aktif Kasa</span><b class="mono" style="color:var(--cu)">${kObj?escHtml(kObj.title):'Tüm Kasalar'}</b></div>
      <div class="src" style="margin:0"><span>Seçili Kaynak</span><b class="mono">${getCheckedSources().length} kaynak AI'a bağlı</b></div>
      <div class="ph" style="padding:10px 0 2px"><span>Hızlı Kasa Geçişi (${visKasas.length})</span></div>
      ${visKasas.map(k=>`<div class="ti" onclick="enterKasa('${k.key}','write')">${escHtml(k.icon)} ${escHtml(k.title)} <small style="margin-left:auto;color:var(--mut)">${k.counts.total}</small></div>`).join('')}
    `;
  }
}
function scrollToHeading(text){
  const view=$('#mdView'); if(!view) return;
  const els=[...view.querySelectorAll('.nblock-h1,.nblock-h2,.nblock-h3,h1,h2,h3')];
  const hit=els.find(el=>el.textContent.trim().toLowerCase().includes(text.toLowerCase()));
  if(hit) hit.scrollIntoView({behavior:'smooth',block:'start'});
}

/* ---------- Ana alan & PDF/Belge Stüdyosu ---------- */
const pdfState={};
const pdfInfoCache={};
const pdfSlotMap=new Map();
const noteDomCache=new Map();
const NOTE_DOM_CACHE_LIMIT=6;
let _pdfNavSeq=0;
function invalidateNoteDomCache(id){
  if(id) noteDomCache.delete(id);
}
function getPdfSlot(id){
  return pdfSlotMap.get(id)||null;
}
function disposePdfSlot(slot){
  if(!slot) return;
  slot.querySelectorAll('video,audio').forEach(el=>{ try{ el.pause(); el.removeAttribute('src'); el.load(); }catch(e){} });
  if(slot.dataset&&slot.dataset.blobUrl){
    try{ URL.revokeObjectURL(slot.dataset.blobUrl); }catch(e){}
    delete slot.dataset.blobUrl;
  }
  slot.remove();
}
function removePdfSlot(id){
  const slot=pdfSlotMap.get(id);
  if(slot){ disposePdfSlot(slot); pdfSlotMap.delete(id); }
}
function syncPdfSlotsWithTabs(){
  const keep=new Set(openTabs);
  for(const [id,slot] of pdfSlotMap.entries()){
    if(!keep.has(id)){ disposePdfSlot(slot); pdfSlotMap.delete(id); }
  }
  for(const id of noteDomCache.keys()){
    if(!keep.has(id)) noteDomCache.delete(id);
  }
}
const PDF_SLOT_LIMIT=4;
function activatePdfCache(id){
  if(pdfSlotMap.has(id)){ const s0=pdfSlotMap.get(id); pdfSlotMap.delete(id); pdfSlotMap.set(id,s0); }
  while(pdfSlotMap.size>PDF_SLOT_LIMIT){ const k=pdfSlotMap.keys().next().value; if(k===id) break; const sl=pdfSlotMap.get(k); pdfSlotMap.delete(k); disposePdfSlot(sl); }
  const stage=$('#pdfCacheStage');
  const m=$('#main');
  if(stage) stage.classList.add('active');
  if(m){ m.style.visibility='hidden'; m.style.pointerEvents='none'; }
  for(const [k,slot] of pdfSlotMap.entries()){
    slot.classList.toggle('active',k===id);
  }
}
function deactivatePdfCache(){
  const stage=$('#pdfCacheStage');
  const m=$('#main');
  if(stage) stage.classList.remove('active');
  if(m){ m.style.visibility=''; m.style.pointerEvents=''; }
  for(const slot of pdfSlotMap.values()) slot.classList.remove('active');
}
function fitImgStudio(img,rot){
  if(!img||!img.naturalWidth||!img.naturalHeight) return;
  const box=img.parentElement;
  const wrap=img.closest('.img-studio');
  if(!box||!wrap) return;
  const r=((rot%360)+360)%360;
  const swapped=(r===90||r===270);
  const cw=Math.max(200,(wrap.clientWidth||window.innerWidth)-48);
  const nw=img.naturalWidth,nh=img.naturalHeight;
  const visW=swapped?nh:nw;
  const visH=swapped?nw:nh;
  const scale=Math.min(1,cw/visW);
  const w=Math.round(nw*scale);
  const h=Math.round(nh*scale);
  img.style.maxWidth='none';
  img.style.width=w+'px';
  img.style.height=h+'px';
  box.style.width=Math.round(visW*scale)+'px';
  box.style.height=Math.round(visH*scale)+'px';
}
function getSavedImgRot(id){
  try{
    const m=JSON.parse(localStorage.getItem(IMG_ROT_KEY)||'{}');
    return (m&&typeof m[id]==='number')?m[id]:0;
  }catch(e){ return 0; }
}
function saveImgRot(id,rot){
  try{
    const m=JSON.parse(localStorage.getItem(IMG_ROT_KEY)||'{}')||{};
    const norm=((rot%360)+360)%360;
    if(norm===0) delete m[id];
    else m[id]=norm;
    persistUiState({[IMG_ROT_KEY]:JSON.stringify(m)});
  }catch(e){}
}
function getPdfState(id){
  if(!pdfState[id]){
    const savedFlt=localStorage.getItem('agydesk_pdf_filter');
    const initFlt=(savedFlt==='normal'||savedFlt==='night'||savedFlt==='sepia')?savedFlt:'sepia';
    pdfState[id]={page:1,totalPages:0,zoom:'FitH',filter:initFlt,drawer:null,scratch:localStorage.getItem('agydesk_scratch_'+id)||''};
  }
  return pdfState[id];
}
function buildPdfUrl(rel,st,bust=false){
  const z=st.zoom||'FitH';
  const zoomParam=(z==='FitH'||z==='Fit')?`view=${z}`:`zoom=${z}`;
  const q=bust?`_pv=${++_pdfNavSeq}`:'';
  return `${rawUrlForRel(rel,q)}#page=${st.page||1}&${zoomParam}`;
}
function updatePdfFrame(id,reloadHash=false){
  const st=getPdfState(id);
  const slot=getPdfSlot(id);
  const root=slot||document;
  const wrap=slot?slot.querySelector('.pdf-frame-wrap, .pptx-stage, .xlsx-stage, .img-studio'):$('#pdfFrameWrap');
  if(wrap){
    wrap.classList.toggle('night',st.filter==='night');
    wrap.classList.toggle('sepia',st.filter==='sepia');
    const ifr=wrap.querySelector('iframe');
    if(ifr&&ifr.style.filter) ifr.style.filter='';
  }
  root.querySelectorAll('.pdf-flt-btn').forEach(b=>b.classList.toggle('on',b.dataset.flt===st.filter));
  root.querySelectorAll('.pdf-dd[title="Okuma Modu"]').forEach(dd=>{
    const m={normal:'☀ Orijinal',night:'🌙 Gece',sepia:'📜 Sepya'}[st.filter||'normal']||'☀ Orijinal';
    const btn=dd.firstElementChild;
    if(btn) btn.textContent=m+' ▾';
    dd.querySelectorAll('.pdf-dd-menu button').forEach(b=>{
      const flt=b.dataset.flt;
      b.classList.toggle('on',flt?flt===st.filter:Boolean(b.getAttribute('onclick')?.includes(`'${st.filter}'`)));
    });
  });
  root.querySelectorAll('.pdf-zm-btn').forEach(b=>b.classList.toggle('on',b.dataset.zm===String(st.zoom)));
  const pgIn=slot?slot.querySelector('.pg-in'):$('#pdfPgIn');
  if(pgIn&&document.activeElement!==pgIn) pgIn.value=st.page;
  if(reloadHash){
    const rel=id.slice(5);
    const fr=slot?slot.querySelector('iframe.pdf-main-frame'):$('#pdfMainFrame');
    if(fr){
      // Chromium/WebView2 PDFium ignores hash-only (#page= / #view=) updates on an existing iframe;
      // replacing the iframe with a fresh query-busted URL forces PDFium to jump to the target page & zoom.
      const nextUrl=buildPdfUrl(rel,st,true);
      const clone=fr.cloneNode(false);
      clone.src=nextUrl;
      fr.replaceWith(clone);
    }
  }
}
function closePdfDds(){
  document.querySelectorAll('.pdf-dd.open').forEach(d=>d.classList.remove('open'));
}
function togglePdfDd(btn){
  const dd=btn?.closest('.pdf-dd');
  if(!dd) return;
  const was=dd.classList.contains('open');
  closePdfDds();
  if(!was) dd.classList.add('open');
}
document.addEventListener('click',e=>{
  if(!e.target.closest?.('.pdf-dd')) closePdfDds();
});

function setPdfFilter(id,flt){
  const targetId=id||active;
  const st=getPdfState(targetId);
  st.filter=(flt==='night'||flt==='sepia'||flt==='normal')?flt:'normal';
  persistUiState({agydesk_pdf_filter:st.filter});
  updatePdfFrame(targetId,false);
}
function setPdfZoom(id,zm){
  const st=getPdfState(id);
  st.zoom=zm;
  updatePdfFrame(id,true);
}
function stepPdfZoom(id,dir){
  const st=getPdfState(id);
  const steps=[75,90,100,115,125,150,175,200];
  let cur=typeof st.zoom==='number'?st.zoom:100;
  let idx=steps.findIndex(x=>x>=cur);
  if(idx===-1) idx=steps.length-1;
  idx=Math.max(0,Math.min(steps.length-1,idx+dir));
  st.zoom=steps[idx];
  updatePdfFrame(id,true);
}
function stepPdfPage(id,delta){
  const st=getPdfState(id);
  const maxP=st.totalPages||999;
  st.page=Math.max(1,Math.min(maxP,(st.page||1)+delta));
  updatePdfFrame(id,true);
}
function jumpPdfPage(id,val){
  const st=getPdfState(id);
  const maxP=st.totalPages||999;
  const n=parseInt(val,10);
  if(!isNaN(n)&&n>=1){
    st.page=Math.min(maxP,n);
    updatePdfFrame(id,true);
  }
}
function togglePdfDrawer(id,mode){
  const st=getPdfState(id);
  st.drawer=(st.drawer===mode)?null:mode;
  renderPdfDrawer(id);
}
function renderPdfDrawer(id){
  const st=getPdfState(id);
  const slot=getPdfSlot(id);
  const root=slot||document;
  const dr=slot?slot.querySelector('.pdf-side-drawer'):$('#pdfDrawer');
  if(!dr) return;
  root.querySelectorAll('.pdf-drw-btn').forEach(b=>b.classList.toggle('on',b.dataset.drw===st.drawer));
  if(!st.drawer){
    dr.classList.remove('open');
    return;
  }
  dr.classList.add('open');
  const rel=id.slice(5);
  const p=pages[id]||{t:rel,kasa:''};
  const info=pdfInfoCache[id];
  if(st.drawer==='text'){
    const pgs=info&&info.pages_text?info.pages_text:[];
    dr.innerHTML=`
      <div class="pdf-drawer-head">
        <span>🔍 PDF Metin &amp; Formül İnceleyici</span>
        <div style="display:flex;gap:4px">
          ${info&&info.full_text?`<button class="hb" style="padding:2px 7px;font-size:10.5px" onclick="convertPdfToMdNote('${id}')" title="Çıkarılan metni yeni bir Markdown ders notuna dönüştür">📝 Nota Dönüştür</button>`:''}
          <button class="hb" style="padding:2px 6px;font-size:10.5px" onclick="togglePdfDrawer('${id}',null)">✕</button>
        </div>
      </div>
      <div class="pdf-drawer-body">
        ${!info?`<div style="color:var(--mut)"><span class="spin"></span> PDF sayfaları taranıyor…</div>`:
          (info.scanned?`<div class="pdf-pg-card">⚠ Bu PDF taranmış görsel (el yazısı / kamera taraması) içeriyor. Doğrudan metin katmanı bulunamadı ancak sağdaki <b>AI Asistanı</b> veya <b>Skill</b> araçlarıyla analiz edebilirsin.</div>`:
          pgs.filter(x=>x.text).map(x=>`
            <div class="pdf-pg-card">
              <div class="phdr">
                <span style="cursor:pointer" onclick="jumpPdfPage('${id}',${x.page})" title="PDF'de bu sayfaya git">📄 Sayfa ${x.page} ↗</span>
                <div style="display:flex;gap:4px">
                  <button class="hb" style="padding:1px 6px;font-size:10px" onclick="navigator.clipboard.writeText(decodeURIComponent('${encodeURIComponent(x.text)}'));toast('✓ Sayfa ${x.page} metni kopyalandı')">⧉ Kopyala</button>
                  <button class="hb" style="padding:1px 6px;font-size:10px" onclick="askAiAboutPdfPage('${id}',${x.page})">◆ AI'a Sor</button>
                </div>
              </div>
              <div style="white-space:pre-wrap;font-family:var(--sans);max-height:180px;overflow:auto">${x.text.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</div>
            </div>
          `).join(''))}
      </div>`;
  }else if(st.drawer==='scratch'){
    dr.innerHTML=`
      <div class="pdf-drawer-head">
        <span>✎ Hızlı Çalışma &amp; Okuma Notu</span>
        <div style="display:flex;gap:4px">
          <button class="btn" style="padding:2px 8px;font-size:10.5px" onclick="savePdfScratchAsNote('${id}')" title="Bu çalışma notunu kasaya gerçek Markdown notu olarak kaydet">💾 Kasaya Not Olarak Kaydet</button>
          <button class="hb" style="padding:2px 6px;font-size:10.5px" onclick="togglePdfDrawer('${id}',null)">✕</button>
        </div>
      </div>
      <div class="pdf-drawer-body">
        <div style="font-size:11.5px;color:var(--mut)">PDF'i okurken çıkardığın formülleri, önemli noktaları veya soruları buraya not al (otomatik saklanır):</div>
        <textarea class="pdf-scratch" placeholder="# ${p.t} — Çalışma Notlarım\n\n- Kritik formül: $...$\n- Hoca vurgusu: ...">${(st.scratch||'').replace(/&/g,'&amp;').replace(/</g,'&lt;')}</textarea>
      </div>`;
    const ta=dr.querySelector('.pdf-scratch');
    if(ta){
      ta.oninput=e=>{
        st.scratch=e.target.value;
        localStorage.setItem('agydesk_scratch_'+id,st.scratch);
      };
      ta.focus();
    }
  }
}
async function convertPdfToMdNote(id){
  const rel=id.slice(5);
  const p=pages[id]||{t:rel,kasa:''};
  const info=pdfInfoCache[id];
  if(!info||!info.full_text){ toast('⚠ Bu PDF dosyasında metin katmanı bulunamadı'); return; }
  const kasa=p.kasa||(rel.includes('/')?rel.split('/')[0]:(currentKasa!=='all'?currentKasa:'Difransiyel_Denklemler'));
  const title=`${p.t.replace(/\.pdf$/i,'')} (Çıkarılmış Not)`;
  const content=`# ${title}\n\n> [!NOTE] **Kaynak PDF Bağlantısı**\n> Bu not ![[${rel}]] dosyasından AgyDesk PDF Stüdyosu ile çıkarılmıştır.\n\n${info.full_text}\n`;
  try{
    const res=await api('/api/note/create',{kasa,title,content});
    await loadVault();
    unlockedNotes.add(res.id);
    openPage(res.id);
    toast(`📝 "${title}" oluşturuldu ve açıldı`,res.id);
  }catch(e){ alert('Not oluşturulamadı: '+e.message); }
}
async function savePdfScratchAsNote(id){
  const st=getPdfState(id);
  const rel=id.slice(5);
  const p=pages[id]||{t:rel,kasa:''};
  const txt=(st.scratch||'').trim();
  if(!txt){ toast('⚠ Kaydedilecek not metni boş'); return; }
  const kasa=p.kasa||(rel.includes('/')?rel.split('/')[0]:(currentKasa!=='all'?currentKasa:'Difransiyel_Denklemler'));
  const baseTitle=p.t.replace(/\.[^.]+$/,'');
  const title=`${baseTitle} — Okuma Notları`;
  const content=`# ${title}\n\n> **İlgili Kaynak:** ![[${rel}]]\n\n${txt}\n`;
  try{
    const res=await api('/api/note/create',{kasa,title,content});
    await loadVault();
    openRightViewer(rel,p.t);
    unlockedNotes.add(res.id);
    openPage(res.id);
    toast(`💾 Çalışma notun kasaya kaydedildi (PDF sağ panele alındı!)`,res.id);
  }catch(e){ alert('Kaydedilemedi: '+e.message); }
}
function askAiAboutPdfPage(id,pgNum){
  const info=pdfInfoCache[id];
  const pgObj=info&&info.pages_text?info.pages_text.find(x=>x.page===pgNum):null;
  const snippet=pgObj&&pgObj.text?pgObj.text.slice(0,1500):'';
  rtab('ai');
  aiSend('side_ai',`Açık olan PDF'in ${pgNum}. sayfasındaki şu içeriği adım adım açıkla ve sınav için kritik noktalarını vurgula:\n\n${snippet}`);
}
function dockDocToRightAndReturn(id){
  const rel=id.slice(5);
  const p=pages[id]||{t:rel};
  const otherTab=openTabs.find(t=>t!==id&&t!=='kasalar')||firstVaultTab();
  openTabs=openTabs.filter(t=>t!==id);
  unlockedNotes.delete(id);
  pruneUnlockedNotes();
  if(!openTabs.length) openTabs=[otherTab];
  active=openTabs[openTabs.length-1];
  removePdfSlot(id);
  if(id.startsWith('note:')&&/\.(pptx?|ppsx)$/i.test(id)) evictPptxPdf(id.slice(5));
  renderTabs(); renderTree(); renderMain();
  openRightViewer(rel,p.t);
  toast('📌 Belge sağ panele sabitlendi, sol/orta alanda notunla yan yana çalışabilirsin');
}
function printPdfFrame(rel){
  const slot=getPdfSlot(active);
  const fr=(slot&&slot.querySelector('iframe.pdf-main-frame'))||$('#pdfMainFrame');
  if(fr&&fr.contentWindow){
    try{ fr.contentWindow.focus(); fr.contentWindow.print(); return; }catch(e){}
  }
  window.print();
}

function evictPptxPdf(rel){
  if(!rel) return;
  fetch('/api/pptx_pdf?rel='+encodeURIComponent(rel),{method:'DELETE'}).catch(()=>{});
}
function evictXlsxPdf(rel){
  if(!rel) return;
  fetch('/api/xlsx_pdf?rel='+encodeURIComponent(rel),{method:'DELETE'}).catch(()=>{});
}
async function openXlsxAsRamPdf(rel,stageEl,btnEl,nightMode){
  if(!stageEl) return;
  if(btnEl){ btnEl.disabled=true; btnEl.textContent='⏳ Excel RAM PDF hazırlanıyor…'; }
  stageEl.style.padding='0';
  stageEl.innerHTML=`<div style="padding:40px;color:var(--mut);text-align:center"><span class="spin"></span> Tablo yatay sayfaya sığdırılıp PDF'e dönüştürülüyor (diskte tutulmaz, kapanınca RAM'den silinir)…</div>`;
  try{
    const url='/api/xlsx_pdf?rel='+encodeURIComponent(rel);
    const resp=await fetch(url);
    if(!resp.ok){
      const msg=await resp.text();
      throw new Error(msg||('HTTP '+resp.status));
    }
    const blob=await resp.blob();
    const blobUrl=URL.createObjectURL(blob);
    const useCssFilter=stageEl.classList.contains('xlsx-stage')&&stageEl.id==='pdfFrameWrap';
    const filt=(!useCssFilter&&nightMode)?'filter:invert(0.90) hue-rotate(180deg) contrast(0.96);':'';
    stageEl.innerHTML=`<iframe src="${blobUrl}#view=FitH" style="flex:1;width:100%;height:100%;min-height:70vh;border:0;background:#fff;${filt}"></iframe>`;
    if(btnEl){ btnEl.disabled=false; btnEl.textContent='⊞ Tablo Görünümüne Dön'; }
  }catch(e){
    stageEl.style.padding='';
    stageEl.innerHTML=`<div style="padding:24px;color:var(--err)"><b>PDF Dönüştürme Hatası</b><p>${escHtml(e.message)}</p></div>`;
    if(btnEl){ btnEl.disabled=false; btnEl.textContent='📄 Tam Görünüm (RAM PDF)'; }
  }
}
function xlsxColLetter(idx){
  let s='', n=idx;
  while(n>=0){ s=String.fromCharCode(65+(n%26))+s; n=Math.floor(n/26)-1; }
  return s;
}
function mountXlsxViewer(stageEl,d){
  if(!stageEl) return;
  const sheets=(d&&d.sheets)||[];
  if(!sheets.length){
    stageEl.innerHTML=`<div style="padding:24px;color:var(--mut)">${escHtml((d&&d.note)||'Bu dosyada okunabilir sayfa bulunamadı.')}</div>`;
    return;
  }
  let curIdx=0, filterQ='';
  const render=()=>{
    const sh=sheets[curIdx]||sheets[0];
    const colCount=Math.max(1,sh.col_count||0);
    const allRows=sh.rows||[];
    const q=filterQ.trim().toLowerCase();
    const visible=[];
    allRows.forEach((r,i)=>{
      if(!q || i===0 || r.some(c=>String(c||'').toLowerCase().includes(q))){
        visible.push({idx:i+1, cells:r});
      }
    });
    const tabsHtml=sheets.map((s,i)=>`<button class="xlsx-tab${i===curIdx?' on':''}" data-si="${i}">${escHtml(s.name)}</button>`).join('');
    let th='<tr><th class="xlsx-rn">#</th>';
    for(let c=0;c<colCount;c++) th+=`<th>${xlsxColLetter(c)}</th>`;
    th+='</tr>';
    const tbody=visible.map(({idx,cells})=>{
      let tds=`<td class="xlsx-rn">${idx}</td>`;
      for(let c=0;c<colCount;c++){
        const raw=cells[c]!=null?String(cells[c]):'';
        const isNum=raw!=='' && /^[+-]?\d+([.,]\d+)?(%|₺|\$|€)?$/.test(raw.trim());
        tds+=`<td class="${isNum?'num':''}" title="${escAttr(raw)}">${escHtml(raw)}</td>`;
      }
      return `<tr class="${idx===1?'xlsx-first-row':''}">${tds}</tr>`;
    }).join('');
    const meta=`${visible.length}/${allRows.length} satır · ${colCount} sütun${sh.truncated?' · (kısmi)':''}`;
    stageEl.innerHTML=`
      <div class="xlsx-toolbar">
        <div class="xlsx-tabs">${tabsHtml}</div>
        <div class="xlsx-tools-r">
          <input type="text" class="xlsx-search" placeholder="Tabloda ara…" value="${escAttr(filterQ)}">
          <span class="xlsx-meta mono">${meta}</span>
        </div>
      </div>
      <div class="xlsx-grid-wrap">
        <table class="xlsx-table"><thead>${th}</thead><tbody>${tbody}</tbody></table>
      </div>`;
    stageEl.querySelectorAll('.xlsx-tab').forEach(btn=>{
      btn.onclick=()=>{ curIdx=parseInt(btn.dataset.si,10)||0; render(); };
    });
    const inp=stageEl.querySelector('.xlsx-search');
    if(inp){
      inp.oninput=(ev)=>{
        const pos=ev.target.selectionStart;
        filterQ=ev.target.value;
        render();
        const ni=stageEl.querySelector('.xlsx-search');
        if(ni){ ni.focus(); ni.setSelectionRange(pos,pos); }
      };
    }
  };
  render();
}
async function openPptxAsRamPdf(rel,stageEl,btnEl,filterMode){
  if(!stageEl) return false;
  if(btnEl){ btnEl.disabled=true; btnEl.textContent='⏳ PowerPoint RAM PDF hazırlanıyor…'; }
  stageEl.style.padding='0';
  stageEl.style.overflow='hidden';
  stageEl.innerHTML=`<div style="padding:40px;color:#ccc;text-align:center"><span class="spin"></span> Sunum arka planda PDF'e dönüştürülüyor (diskte dosya tutulmaz, kapanınca RAM'den silinir)…</div>`;
  try{
    const url='/api/pptx_pdf?rel='+encodeURIComponent(rel);
    const resp=await fetch(url);
    if(!resp.ok){
      const msg=await resp.text();
      throw new Error(msg||('HTTP '+resp.status));
    }
    const blob=await resp.blob();
    const blobUrl=URL.createObjectURL(blob);
    const slot=stageEl.closest?.('.pdf-tab-slot');
    if(slot){
      if(slot.dataset.blobUrl){
        try{ URL.revokeObjectURL(slot.dataset.blobUrl); }catch(e){}
      }
      slot.dataset.blobUrl=blobUrl;
    }
    const useCssFilter=stageEl.classList.contains('pptx-stage');
    let filt='';
    if(!useCssFilter){
      const mode=(typeof filterMode==='string')?filterMode:(filterMode?'night':'normal');
      const f=(RV_MODES[mode]||RV_MODES.normal).filt;
      if(f&&f!=='none') filt=`filter:${f};`;
    }
    stageEl.innerHTML=`<iframe class="pdf-main-frame" src="${blobUrl}#view=FitH" style="flex:1;width:100%;height:100%;min-height:0;border:0;background:#fff;transition:filter .2s;${filt}"></iframe>`;
    if(btnEl){ btnEl.disabled=false; btnEl.textContent='⚡ Hızlı Slaytlar'; }
    return true;
  }catch(e){
    stageEl.style.padding='';
    stageEl.style.overflow='auto';
    stageEl.innerHTML=`<div class="pptx-slide"><div class="pptx-slide-head"><h2 class="pptx-slide-title">PDF Dönüştürme Hatası</h2></div><div class="pptx-slide-body"><p>${escHtml(e.message)}</p></div></div>`;
    if(btnEl){ btnEl.disabled=false; btnEl.textContent='📄 Tam Görünüm (RAM PDF)'; }
    return false;
  }
}
function renderPptxSlidesHtml(d){
  if(d&&d.note) return `<div class="pptx-slide"><div class="pptx-slide-head"><h2 class="pptx-slide-title">${escHtml(d.title||'Sunum')}</h2><span class="pptx-slide-num">Bilgi</span></div><div class="pptx-slide-body"><p>${escHtml(d.note)}</p></div></div>`;
  const slides=(d&&d.slides)||[];
  if(!slides.length) return `<div class="pptx-slide"><div class="pptx-slide-head"><h2 class="pptx-slide-title">${escHtml((d&&d.title)||'Sunum')}</h2></div><div class="pptx-slide-body"><p>Bu sunumda okunabilir metin veya görsel slayt bulunamadı.</p></div></div>`;
  const sw=(d&&d.slide_w)||9144000, sh=(d&&d.slide_h)||6858000;
  return slides.map(s=>{
    const els=s.elements||[];
    if(els.length){
      const inner=els.map(el=>{
        const st=`left:${el.x.toFixed(2)}%;top:${el.y.toFixed(2)}%;width:${el.w.toFixed(2)}%;height:${el.h.toFixed(2)}%;`;
        if(el.kind==='pic'){
          return `<img class="pptx-el-pic" src="${el.src}" style="${st}" loading="lazy">`;
        }
        const prst=el.prst||'rect';
        if(prst==='line'||prst.includes('Arrow')||prst.includes('Connector')){
          const col=el.stroke||'#334155';
          return `<svg style="position:absolute;${st}pointer-events:none;overflow:visible" viewBox="0 0 100 100" preserveAspectRatio="none"><line x1="0" y1="50" x2="96" y2="50" stroke="${col}" stroke-width="3"/><polygon points="92,35 100,50 92,65" fill="${col}"/></svg>`;
        }
        const bg=el.fill?`background:${el.fill};`:'';
        const bd=el.stroke?`border:1.5px solid ${el.stroke};`:'';
        const rad=prst==='ellipse'?'border-radius:50%;':(prst==='roundRect'?'border-radius:10px;':'');
        const ps=(el.paras||[]).map(t=>`<p>${escHtml(t)}</p>`).join('');
        return `<div class="pptx-el-shape${el.is_title?' is-title':''}" style="${st}${bg}${bd}${rad}">${ps}</div>`;
      }).join('');
      return `<section class="pptx-canvas-wrap" id="slide-${s.num}"><div class="pptx-canvas" style="aspect-ratio:${sw}/${sh}">${inner}<span class="pptx-canvas-badge">${s.num} / ${slides.length}</span></div></section>`;
    }
    const imgs=(s.images&&s.images.length)?`<div class="pptx-slide-imgs">${s.images.map(src=>`<img src="${src}" loading="lazy">`).join('')}</div>`:'';
    const body=(s.lines&&s.lines.length)?`<div class="pptx-slide-body">${s.lines.map(ln=>`<p>${escHtml(ln)}</p>`).join('')}</div>`:'';
    return `<section class="pptx-slide" id="slide-${s.num}">
      <div class="pptx-slide-head">
        <h2 class="pptx-slide-title">${escHtml(s.title||('Slayt '+s.num))}</h2>
        <span class="pptx-slide-num">Slayt ${s.num} / ${slides.length}</span>
      </div>
      ${body}
      ${imgs}
    </section>`;
  }).join('');
}

async function renderVaultNote(m,id){
  const rel=id.slice(5);
  const p=pages[id]||{t:decodeURIComponent(rel.split('/').pop()||rel),folder:'Obsidian Kasası',ext:(rel.includes('.')?rel.slice(rel.lastIndexOf('.')).toLowerCase():'.md')};
  const ext=(p.ext||(rel.includes('.')?rel.slice(rel.lastIndexOf('.')).toLowerCase():'.md')).toLowerCase();

  if(isExtNoteId(id)&&noteCache[id]){
    const nc=noteCache[id];
    const kind=nc._extKind||getExtKindFromName(nc._fileName||rel);
    const rawUrl=getExtRawUrl(nc);
    if(kind==='pdf'){
      const st=getPdfState(id);
      const filtCls=st.filter==='night'?'night':(st.filter==='sepia'?'sepia':'');
      const stage=$('#pdfCacheStage');
      let slot=getPdfSlot(id);
      if(slot&&stage&&slot.parentElement===stage){
        activatePdfCache(id);
        updatePdfFrame(id,false);
        return;
      }
      if(slot){ slot.remove(); pdfSlotMap.delete(id); }
      const modeMeta={normal:{ic:'☀',lbl:'Orijinal'},night:{ic:'🌙',lbl:'Gece'},sepia:{ic:'📜',lbl:'Sepya'}}[st.filter||'normal']||{ic:'☀',lbl:'Orijinal'};
      slot=document.createElement('div');
      slot.className='pdf-tab-slot active';
      slot.dataset.pdfId=id;
      const openSysBtn=nc._extPath?`<button class="hb" onclick="openExternalTarget(null,'${escAttr(nc._extPath)}')" title="Varsayılan uygulamada aç">↗ Sistemde Aç</button>`:'';
      slot.innerHTML=`<div class="pdf-studio">
        <div class="pdf-bar">
          <div class="pdf-title-wrap" title="${escAttr(nc._extPath||nc._fileName||p.t)}">
            <span>📄</span><b>${escHtml(p.t)}</b>
          </div>
          <span class="pdf-badge">${nc._sizeKb?`${nc._sizeKb} KB · `:''}Harici PDF</span>
          <span style="flex:1"></span>
          <div class="pdf-dd" title="Okuma Modu">
            <button class="hb" onclick="event.stopPropagation();togglePdfDd(this)">${modeMeta.ic} ${modeMeta.lbl} ▾</button>
            <div class="pdf-dd-menu">
              <button data-flt="normal" class="${st.filter==='normal'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'normal');closePdfDds()">☀ Orijinal</button>
              <button data-flt="night" class="${st.filter==='night'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'night');closePdfDds()">🌙 Gece</button>
              <button data-flt="sepia" class="${st.filter==='sepia'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'sepia');closePdfDds()">📜 Sepya</button>
            </div>
          </div>
          ${openSysBtn}
        </div>
        <div class="pdf-stage">
          <div class="pdf-frame-wrap ${filtCls}">
            <iframe class="pdf-main-frame" src="${escAttr(rawUrl)}"></iframe>
          </div>
        </div>
      </div>`;
      if(stage){ stage.appendChild(slot); pdfSlotMap.set(id,slot); activatePdfCache(id); }
      else{ m.innerHTML=''; m.appendChild(slot); pdfSlotMap.set(id,slot); }
      return;
    }
    if(kind==='html'){
      const stage=$('#pdfCacheStage');
      let slot=getPdfSlot(id);
      if(slot&&stage&&slot.parentElement===stage){
        activatePdfCache(id);
        return;
      }
      if(slot){ slot.remove(); pdfSlotMap.delete(id); }
      slot=document.createElement('div');
      slot.className='pdf-tab-slot active';
      slot.dataset.pdfId=id;
      const openSysBtn=nc._extPath?`<button class="hb" onclick="openExternalTarget(null,'${escAttr(nc._extPath)}')" title="Tarayıcıda aç">↗ Tarayıcıda Aç</button>`:'';
      slot.innerHTML=`<div class="pdf-studio">
        <div class="pdf-bar">
          <div class="pdf-title-wrap" title="${escAttr(nc._extPath||nc._fileName||p.t)}">
            <span>🌐</span><b>${escHtml(p.t)}</b>
          </div>
          <span class="pdf-badge">${nc._sizeKb?`${nc._sizeKb} KB · `:''}Harici HTML</span>
          <span style="flex:1"></span>
          <button class="hb" onclick="const f=this.closest('.pdf-studio')?.querySelector('iframe');if(f)f.src=f.src;" title="Yenile">↻ Yenile</button>
          ${openSysBtn}
        </div>
        <div class="pdf-stage">
          <div class="pdf-frame-wrap" style="background:#fff">
            <iframe class="pdf-main-frame" style="background:#fff" sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-same-origin" src="${escAttr(rawUrl)}"></iframe>
          </div>
        </div>
      </div>`;
      if(stage){ stage.appendChild(slot); pdfSlotMap.set(id,slot); activatePdfCache(id); }
      else{ m.innerHTML=''; m.appendChild(slot); pdfSlotMap.set(id,slot); }
      return;
    }
    if(kind==='image'){
      const openSysBtn=nc._extPath?`<button class="hb" onclick="openExternalTarget(null,'${escAttr(nc._extPath)}')" title="Varsayılan uygulamada aç">↗ Sistemde Aç</button>`:'';
      m.innerHTML=`<div class="pdf-studio" style="height:calc(100vh - 44px)">
        <div class="pdf-bar">
          <div class="pdf-title-wrap" title="${escAttr(nc._extPath||nc._fileName||p.t)}">
            <span>🖼</span><b>${escHtml(p.t)}</b>
          </div>
          <span class="pdf-badge">${nc._sizeKb?`${nc._sizeKb} KB · `:''}Harici Görsel</span>
          <span style="flex:1"></span>
          <button class="hb" onclick="const i=document.getElementById('extImgEl');if(i){const z=Math.max(25,(parseInt(i.dataset.z||'100',10)-20));i.dataset.z=z;i.style.width=z+'%';}" title="Küçült">−</button>
          <button class="hb" onclick="const i=document.getElementById('extImgEl');if(i){i.dataset.z='100';i.style.width='';}" title="Sıfırla">100%</button>
          <button class="hb" onclick="const i=document.getElementById('extImgEl');if(i){const z=Math.min(300,(parseInt(i.dataset.z||'100',10)+20));i.dataset.z=z;i.style.width=z+'%';}" title="Büyüt">＋</button>
          ${openSysBtn}
        </div>
        <div style="flex:1;overflow:auto;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--bg)">
          <img id="extImgEl" data-z="100" src="${escAttr(rawUrl)}" alt="${escAttr(p.t)}" style="max-width:100%;max-height:100%;object-fit:contain;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.22)">
        </div>
      </div>`;
      return;
    }
  }

  if(ext==='.pdf'){
    const st=getPdfState(id);
    const isSrcChecked=checkedSources.has(rel);
    const filtCls=st.filter==='night'?'night':(st.filter==='sepia'?'sepia':'');
    const stage=$('#pdfCacheStage');
    let slot=getPdfSlot(id);
    if(slot&&stage&&slot.parentElement===stage){
      activatePdfCache(id);
      const aiBtn=slot.querySelector('.pdf-ai-btn');
      if(aiBtn){
        aiBtn.style.borderColor=isSrcChecked?'var(--ok)':'';
        aiBtn.style.color=isSrcChecked?'var(--ok)':'';
        aiBtn.textContent=isSrcChecked?'✓ AI Kaynağı':'＋ AI\'a Bağla';
      }
      updatePdfFrame(id,false);
      updateRightProps();
      return;
    }
    if(slot){ slot.remove(); pdfSlotMap.delete(id); }

    const modeMeta={normal:{ic:'☀',lbl:'Orijinal'},night:{ic:'🌙',lbl:'Gece'},sepia:{ic:'📜',lbl:'Sepya'}}[st.filter||'normal']||{ic:'☀',lbl:'Orijinal'};
    slot=document.createElement('div');
    slot.className='pdf-tab-slot active';
    slot.dataset.pdfId=id;
    slot.innerHTML=`<div class="pdf-studio">
      <div class="pdf-bar">
        <div class="pdf-title-wrap" title="${escAttr((p.folder||'')+' · '+rel)}">
          <span>📄</span><b class="doc-title-edit" title="İsmi değiştirmek için tıkla" onclick="startInlineFileRename(this,'${escAttr(rel)}')">${escHtml(p.t)}</b>
        </div>
        <span class="pdf-badge pdf-meta-badge">${st.totalPages?`${st.totalPages} sayfa`:'PDF Stüdyosu'}</span>

        <span style="flex:1"></span>

        <div class="pdf-dd" title="Okuma Modu">
          <button class="hb" onclick="event.stopPropagation();togglePdfDd(this)">${modeMeta.ic} ${modeMeta.lbl} ▾</button>
          <div class="pdf-dd-menu">
            <button data-flt="normal" class="${st.filter==='normal'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'normal');closePdfDds()">☀ Orijinal</button>
            <button data-flt="night" class="${st.filter==='night'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'night');closePdfDds()">🌙 Gece</button>
            <button data-flt="sepia" class="${st.filter==='sepia'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'sepia');closePdfDds()">📜 Sepya</button>
          </div>
        </div>

        <div class="pdf-grp">
          <button class="pdf-drw-btn ${st.drawer==='text'?'on':''}" data-drw="text" onclick="togglePdfDrawer('${id}','text')" title="PDF içindeki metinleri ve formülleri sayfa sayfa incele / kopyala">🔍 Metin &amp; OCR</button>
          <button class="pdf-drw-btn ${st.drawer==='scratch'?'on':''}" data-drw="scratch" onclick="togglePdfDrawer('${id}','scratch')" title="PDF okurken yan tarafta hızlı çalışma notu tut">✎ Not Tut</button>
        </div>

        <div class="pdf-dd">
          <button class="hb pdf-ai-btn" style="${isSrcChecked?'border-color:var(--ok);color:var(--ok)':'border-color:var(--cu);color:var(--cu)'}" onclick="event.stopPropagation();togglePdfDd(this)" title="AI Araçları">✨ AI ▾</button>
          <div class="pdf-dd-menu">
            <button class="${isSrcChecked?'on':''}" onclick="onSourceCheck('${rel}',!checkedSources.has('${rel}'));closePdfDds();renderMain()">${isSrcChecked?'✓ AI Kaynağı (Çıkar)':'＋ AI Kaynağına Bağla'}</button>
            <button onclick="checkedSources.add('${rel}');rebuildTreeAndSources();closePdfDds();runSkill('ozet')">✨ AI ile Özetle</button>
            <button onclick="checkedSources.add('${rel}');rebuildTreeAndSources();closePdfDds();runSkill('fisle')">▤ A4 Sınav Föyü Çıkar</button>
          </div>
        </div>

        <button class="hb" onclick="dockDocToRightAndReturn('${id}')" title="Bu PDF'i sağ panele sabitleyip not sekmene geri dön (Yan Yana Çalışma)">📌 Sağ Panele Al</button>
      </div>
      <div class="pdf-stage">
        <div class="pdf-frame-wrap ${filtCls}">
          <iframe class="pdf-main-frame" src="${buildPdfUrl(rel,st)}"></iframe>
        </div>
        <div class="pdf-side-drawer ${st.drawer?'open':''}"></div>
      </div>
    </div>`;
    if(stage){
      stage.appendChild(slot);
      pdfSlotMap.set(id,slot);
      activatePdfCache(id);
    }else{
      m.innerHTML='';
      m.appendChild(slot);
      pdfSlotMap.set(id,slot);
    }
    if(st.drawer) renderPdfDrawer(id);
    if(!pdfInfoCache[id]){
      api('/api/pdf_info?rel='+encodeURIComponent(rel)).then(info=>{
        pdfInfoCache[id]=info;
        st.totalPages=info.pages||0;
        const b=slot.querySelector('.pdf-meta-badge');
        if(b) b.textContent=`${info.pages||'?'} sayfa · ${info.size_kb} KB${info.scanned?' · Taranmış':''}`;
        if(st.drawer==='text') renderPdfDrawer(id);
        updateRightProps();
      }).catch(()=>{});
    }else{
      const info=pdfInfoCache[id];
      st.totalPages=info.pages||0;
      const b=slot.querySelector('.pdf-meta-badge');
      if(b) b.textContent=`${info.pages||'?'} sayfa · ${info.size_kb} KB${info.scanned?' · Taranmış':''}`;
    }
    updateRightProps();
    return;
  }

  if(/\.(pptx?|ppsx)$/i.test(ext)){
    const st=getPdfState(id);
    const isSrcChecked=checkedSources.has(rel);
    const filtCls=st.filter==='night'?'night':(st.filter==='sepia'?'sepia':'');
    const cacheStage=$('#pdfCacheStage');
    let slot=getPdfSlot(id);
    if(slot&&cacheStage&&slot.parentElement===cacheStage){
      activatePdfCache(id);
      const aiBtn=slot.querySelector('.pdf-ai-btn');
      if(aiBtn){
        aiBtn.style.borderColor=isSrcChecked?'var(--ok)':'var(--cu)';
        aiBtn.style.color=isSrcChecked?'var(--ok)':'var(--cu)';
      }
      updatePdfFrame(id,false);
      updateRightProps();
      return;
    }
    if(slot){ disposePdfSlot(slot); pdfSlotMap.delete(id); }

    const modeMeta={normal:{ic:'☀',lbl:'Orijinal'},night:{ic:'🌙',lbl:'Gece'},sepia:{ic:'📜',lbl:'Sepya'}}[st.filter||'normal']||{ic:'☀',lbl:'Orijinal'};
    slot=document.createElement('div');
    slot.className='pdf-tab-slot active';
    slot.dataset.pdfId=id;
    slot.innerHTML=`<div class="pdf-studio">
      <div class="pdf-bar">
        <div class="pdf-title-wrap" title="${escAttr((p.folder||'')+' · '+rel)}"><span>📊</span><b class="doc-title-edit" title="İsmi değiştirmek için tıkla" onclick="startInlineFileRename(this,'${escAttr(rel)}')">${escHtml(p.t)}</b></div>
        <span class="pdf-badge pptx-meta-badge">Sunum · PDF Görünümü</span>
        <span style="flex:1"></span>
        <div class="pdf-dd" title="Okuma Modu">
          <button class="hb" onclick="event.stopPropagation();togglePdfDd(this)">${modeMeta.ic} ${modeMeta.lbl} ▾</button>
          <div class="pdf-dd-menu">
            <button data-flt="normal" class="${st.filter==='normal'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'normal');closePdfDds()">☀ Orijinal</button>
            <button data-flt="night" class="${st.filter==='night'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'night');closePdfDds()">🌙 Gece</button>
            <button data-flt="sepia" class="${st.filter==='sepia'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'sepia');closePdfDds()">📜 Sepya</button>
          </div>
        </div>
        <div class="pdf-dd">
          <button class="hb pdf-ai-btn" style="${isSrcChecked?'border-color:var(--ok);color:var(--ok)':'border-color:var(--cu);color:var(--cu)'}" onclick="event.stopPropagation();togglePdfDd(this)" title="AI Araçları">✨ AI ▾</button>
          <div class="pdf-dd-menu">
            <button class="${isSrcChecked?'on':''}" onclick="onSourceCheck('${escAttr(rel)}',!checkedSources.has('${escAttr(rel)}'));closePdfDds();renderMain()">${isSrcChecked?'✓ AI Kaynağı (Çıkar)':'＋ AI Kaynağına Bağla'}</button>
            <button onclick="checkedSources.add('${escAttr(rel)}');rebuildTreeAndSources();closePdfDds();runSkill('ozet')">✨ AI ile Özetle</button>
            <button onclick="checkedSources.add('${escAttr(rel)}');rebuildTreeAndSources();closePdfDds();runSkill('fisle')">▤ A4 Sınav Föyü Çıkar</button>
          </div>
        </div>
        <button class="hb pptx-ram-btn" style="border-color:var(--cu);color:var(--cu)" title="Tam Görünüm (RAM PDF) ile Hızlı Slaytlar arasında geçiş yap">⚡ Hızlı Slaytlar</button>
        <button class="hb" onclick="openExternalTarget(null,'${escAttr(rel)}')" title="PowerPoint uygulamasında aç">↗ Uygulamada Aç</button>
        <button class="hb" onclick="dockDocToRightAndReturn(this.closest('.pdf-tab-slot')?.dataset.pdfId||active)">📌 Sağ Panele Al</button>
        <button class="hb" onclick="printPdfFrame('${escAttr(rel)}')" title="Sunumu PDF olarak kaydet / A4 Yazdır">🖨</button>
      </div>
      <div class="pptx-stage ${filtCls}">
        <div style="padding:40px;color:#ccc"><span class="spin"></span> Sunum tam görünüm (RAM PDF) hazırlanıyor…</div>
      </div>
    </div>`;
    if(cacheStage){
      cacheStage.appendChild(slot);
      pdfSlotMap.set(id,slot);
      activatePdfCache(id);
    }else{
      m.innerHTML='';
      m.appendChild(slot);
      pdfSlotMap.set(id,slot);
    }
    let pptxMode='pdf', pptxData=null;
    const ramBtn=slot.querySelector('.pptx-ram-btn');
    const stage=slot.querySelector('.pptx-stage');
    const b=slot.querySelector('.pptx-meta-badge');
    const showFastSlides=async ()=>{
      if(!pptxData) pptxData=await api('/api/pptx?rel='+encodeURIComponent(rel));
      if(stage){ stage.style.padding=''; stage.style.overflow='auto'; stage.innerHTML=renderPptxSlidesHtml(pptxData); }
      if(ramBtn) ramBtn.textContent='📄 Tam Görünüm (RAM PDF)';
      if(b) b.textContent=`${pptxData.count||0} slayt · Hızlı Görünüm`;
    };
    if(ramBtn) ramBtn.onclick=async ()=>{
      if(pptxMode==='pdf'){
        pptxMode='fast';
        try{ await showFastSlides(); }catch(e){ if(stage) stage.innerHTML=`<div class="pptx-slide"><div class="pptx-slide-head"><h2 class="pptx-slide-title">Sunum okunamadı</h2></div><div class="pptx-slide-body"><p>${escHtml(e.message)}</p></div></div>`; }
      }else{
        pptxMode='pdf';
        const ok=await openPptxAsRamPdf(rel,stage,ramBtn,st.filter);
        if(ok&&b) b.textContent='RAM PDF · Tam Görünüm';
      }
    };
    const okPdf=await openPptxAsRamPdf(rel,stage,ramBtn,st.filter);
    if(okPdf){
      if(b) b.textContent='RAM PDF · Tam Görünüm';
    }else{
      pptxMode='fast';
      try{
        await showFastSlides();
      }catch(e){
        if(stage) stage.innerHTML=`<div class="pptx-slide"><div class="pptx-slide-head"><h2 class="pptx-slide-title">Sunum okunamadı</h2></div><div class="pptx-slide-body"><p>${escHtml(e.message)}</p></div></div>`;
      }
    }
    updateRightProps();
    return;
  }

  if(/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(ext)){
    const st=getPdfState(id);
    if(typeof st.imgZoom!=='number') st.imgZoom=100;
    if(typeof st.imgRot!=='number') st.imgRot=getSavedImgRot(id);
    if(typeof st.imgInv!=='boolean') st.imgInv=false;
    const filtCls=st.filter==='night'?'night':(st.filter==='sepia'?'sepia':'');
    m.innerHTML=`<div class="pdf-studio">
      <div class="pdf-bar">
        <div class="pdf-title-wrap" title="${escAttr((p.folder||'')+' · '+rel)}"><span>🖼</span><b class="doc-title-edit" title="İsmi değiştirmek için tıkla" onclick="startInlineFileRename(this,'${escAttr(rel)}')">${escHtml(p.t)}</b></div>
        <span class="pdf-badge">${p.folder||''}</span>
        <div class="pdf-grp">
          <button onclick="const s=getPdfState('${id}');s.imgZoom=Math.max(25,(s.imgZoom||100)-25);renderMain()">−</button>
          <span>%${st.imgZoom}</span>
          <button onclick="const s=getPdfState('${id}');s.imgZoom=Math.min(400,(s.imgZoom||100)+25);renderMain()">＋</button>
          <button onclick="const s=getPdfState('${id}');s.imgZoom=100;s.imgRot=0;s.imgInv=false;saveImgRot('${id}',0);renderMain()">Sıfırla</button>
        </div>
        <div class="pdf-grp">
          <button onclick="const s=getPdfState('${id}');s.imgRot=((s.imgRot||0)-90)%360;saveImgRot('${id}',s.imgRot);renderMain()" title="Sola Döndür">↺ 90°</button>
          <button onclick="const s=getPdfState('${id}');s.imgRot=((s.imgRot||0)+90)%360;saveImgRot('${id}',s.imgRot);renderMain()" title="Sağa Döndür">↻ 90°</button>
          <button class="${st.imgInv?'on':''}" onclick="const s=getPdfState('${id}');s.imgInv=!s.imgInv;renderMain()" title="Renkleri Ters Çevir (Şema/Tahta İnceleme)">◑ Kontrast</button>
        </div>
        <div class="pdf-grp" title="Okuma Modu">
          <button class="pdf-flt-btn ${st.filter==='normal'?'on':''}" data-flt="normal" onclick="setPdfFilter(active,'normal')">☀</button>
          <button class="pdf-flt-btn ${st.filter==='night'?'on':''}" data-flt="night" onclick="setPdfFilter(active,'night')">🌙</button>
          <button class="pdf-flt-btn ${st.filter==='sepia'?'on':''}" data-flt="sepia" onclick="setPdfFilter(active,'sepia')">📜</button>
        </div>
        <span style="flex:1"></span>
        <button class="hb" onclick="dockDocToRightAndReturn('${id}')" title="Görseli sağ panele sabitleyip nota dön">📌 Sağ Panele Al</button>
        <button class="hb" onclick="window.print()" title="A4 Yazdır">🖨</button>
      </div>
      <div class="img-studio ${filtCls}" id="pdfFrameWrap">
        <div class="img-rot-box" style="zoom:${(st.imgZoom||100)/100}">
          <img src="${rawUrlForRel(rel)}" onload="fitImgStudio(this,${st.imgRot||0})" style="transform:rotate(${st.imgRot||0}deg);${st.imgInv?'filter:invert(0.92) hue-rotate(180deg)':''}">
        </div>
      </div>
    </div>`;
    const imgEl=m.querySelector('.img-studio img');
    if(imgEl&&imgEl.complete) fitImgStudio(imgEl,st.imgRot||0);
    updateRightProps();
    return;
  }

  if(VIDEO_EXT_RE.test(ext)){
    const stage=$('#pdfCacheStage');
    let slot=getPdfSlot(id);
    if(slot&&stage&&slot.parentElement===stage){
      activatePdfCache(id);
      updateRightProps();
      return;
    }
    if(slot){ disposePdfSlot(slot); pdfSlotMap.delete(id); }
    const videoUrl=rawUrlForRel(rel);
    const safeRel=escAttr(rel);
    const safeId=escAttr(id);
    slot=document.createElement('div');
    slot.className='pdf-tab-slot active';
    slot.dataset.pdfId=id;
    slot.innerHTML=`<div class="pdf-studio">
      <div class="pdf-bar">
        <div class="pdf-title-wrap" title="${escAttr((p.folder||'')+' · '+rel)}"><span style="display:inline-flex;align-items:center;color:var(--cu)">${svgIcon('🎬')}</span><b class="doc-title-edit" title="İsmi değiştirmek için tıkla" onclick="startInlineFileRename(this,'${safeRel}')">${escHtml(p.t)}</b></div>
        <span class="pdf-badge">${escHtml(p.folder||'Video')}</span>
        <span style="flex:1"></span>
        <button class="hb" onclick="openExternalTarget(null,'${safeRel}')" title="Varsayılan video oynatıcıda aç">↗ Uygulamada Aç</button>
        <button class="hb" onclick="dockDocToRightAndReturn('${safeId}')" title="Videoyu sağ panele sabitleyip nota dön">📌 Sağ Panele Al</button>
        <button class="hb" onclick="toggleZen()" title="Odak modu">◐ Odak</button>
      </div>
      <div class="video-studio">
        <video controls preload="metadata" playsinline src="${escAttr(videoUrl)}"></video>
      </div>
    </div>`;
    if(stage){
      stage.appendChild(slot);
      pdfSlotMap.set(id,slot);
      activatePdfCache(id);
    }else{
      m.innerHTML='';
      m.appendChild(slot);
      pdfSlotMap.set(id,slot);
    }
    updateRightProps();
    return;
  }

  if(/\.(xlsx?|xlsm|csv)$/i.test(ext)){
    const st=getPdfState(id);
    const isSrcChecked=checkedSources.has(rel);
    const filtCls=st.filter==='night'?'night':(st.filter==='sepia'?'sepia':'');
    const modeMeta={normal:{ic:'☀',lbl:'Orijinal'},night:{ic:'🌙',lbl:'Gece'},sepia:{ic:'📜',lbl:'Sepya'}}[st.filter||'normal']||{ic:'☀',lbl:'Orijinal'};
    m.innerHTML=`<div class="pdf-studio">
      <div class="pdf-bar">
        <div class="pdf-title-wrap" title="${escAttr((p.folder||'')+' · '+rel)}"><span>📗</span><b class="doc-title-edit" title="İsmi değiştirmek için tıkla" onclick="startInlineFileRename(this,'${escAttr(rel)}')">${escHtml(p.t)}</b></div>
        <span class="pdf-badge" id="xlsxMetaBadge">Excel · Tablo Görünümü</span>
        <span style="flex:1"></span>
        <div class="pdf-dd" title="Okuma Modu">
          <button class="hb" onclick="event.stopPropagation();togglePdfDd(this)">${modeMeta.ic} ${modeMeta.lbl} ▾</button>
          <div class="pdf-dd-menu">
            <button data-flt="normal" class="${st.filter==='normal'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'normal');closePdfDds()">☀ Orijinal</button>
            <button data-flt="night" class="${st.filter==='night'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'night');closePdfDds()">🌙 Gece</button>
            <button data-flt="sepia" class="${st.filter==='sepia'?'on':''}" onclick="setPdfFilter(this.closest('.pdf-tab-slot')?.dataset.pdfId||active,'sepia');closePdfDds()">📜 Sepya</button>
          </div>
        </div>
        <div class="pdf-dd">
          <button class="hb" style="${isSrcChecked?'border-color:var(--ok);color:var(--ok)':'border-color:var(--cu);color:var(--cu)'}" onclick="event.stopPropagation();togglePdfDd(this)" title="AI Araçları">✨ AI ▾</button>
          <div class="pdf-dd-menu">
            <button class="${isSrcChecked?'on':''}" onclick="onSourceCheck('${rel}',!checkedSources.has('${rel}'));closePdfDds();renderMain()">${isSrcChecked?'✓ AI Kaynağı (Çıkar)':'＋ AI Kaynağına Bağla'}</button>
            <button onclick="checkedSources.add('${rel}');rebuildTreeAndSources();closePdfDds();runSkill('ozet')">✨ AI ile Özetle</button>
          </div>
        </div>
        <button class="hb" id="xlsxRamPdfBtn" style="border-color:var(--cu);color:var(--cu)" title="Excel ile yatay sığdırılmış RAM PDF görünümü aç (diske kaydetmez)">📄 Tam Görünüm</button>
        <button class="hb" onclick="dockDocToRightAndReturn('${id}')">📌 Sağ Panele Al</button>
        <button class="hb" onclick="window.print()" title="A4 Yazdır">🖨</button>
      </div>
      <div class="xlsx-stage ${filtCls}" id="pdfFrameWrap">
        <div style="padding:40px;color:var(--mut)"><span class="spin"></span> Tablo yükleniyor…</div>
      </div>
    </div>`;
    let xlsxMode='grid', xlsxData=null;
    const ramBtn=$('#xlsxRamPdfBtn');
    const stage=$('#pdfFrameWrap');
    const b=$('#xlsxMetaBadge');
    if(ramBtn) ramBtn.onclick=async ()=>{
      if(xlsxMode==='pdf'&&xlsxData){
        xlsxMode='grid';
        mountXlsxViewer(stage,xlsxData);
        ramBtn.textContent='📄 Tam Görünüm (RAM PDF)';
        if(b) b.textContent=`${(xlsxData.sheets||[]).length} sayfa · Tablo Görünümü`;
        evictXlsxPdf(rel);
      }else{
        xlsxMode='pdf';
        await openXlsxAsRamPdf(rel,stage,ramBtn,st.filter==='night');
        if(b) b.textContent='RAM PDF · Yatay Sığdırılmış';
      }
    };
    try{
      const d=await api('/api/xlsx?rel='+encodeURIComponent(rel));
      xlsxData=d;
      if(d&&d.is_legacy_xls){
        xlsxMode='pdf';
        await openXlsxAsRamPdf(rel,stage,ramBtn,st.filter==='night');
        if(b) b.textContent='RAM PDF · Eski .xls';
      }else{
        mountXlsxViewer(stage,d);
        if(b) b.textContent=`${(d.sheets||[]).length} sayfa · Tablo Görünümü`;
      }
    }catch(e){
      if(stage) stage.innerHTML=`<div style="padding:24px;color:var(--err)"><b>Tablo okunamadı</b><p>${escHtml(e.message)}</p></div>`;
    }
    updateRightProps();
    return;
  }

  if(/\.(docx?)$/i.test(ext)){
    m.innerHTML=`<div class="pdf-studio">
      <div class="pdf-bar">
        <div class="pdf-title-wrap" title="${escAttr((p.folder||'')+' · '+rel)}"><span>📘</span><b class="doc-title-edit" title="İsmi değiştirmek için tıkla" onclick="startInlineFileRename(this,'${escAttr(rel)}')">${escHtml(p.t)}</b></div>
        <span class="pdf-badge" id="docxMetaBadge">Word Belgesi · ${p.folder||''}</span>
        <span style="flex:1"></span>
        <button class="hb" id="docxRamPdfBtn" style="border-color:var(--cu);color:var(--cu)" title="Word belgesini RAM üzerinde birebir PDF görünümünde aç">📄 Tam Görünüm (RAM PDF)</button>
        <button class="hb" onclick="openExternalTarget(null,'${escAttr(rel)}')" title="Word uygulamasında aç">↗ Uygulamada Aç</button>
        <button class="hb" style="border-color:var(--cu);color:var(--cu)" onclick="checkedSources.add('${rel}');rebuildTreeAndSources();runSkill('ozet')">✨ AI Özetle</button>
        <button class="hb" onclick="dockDocToRightAndReturn('${id}')">📌 Sağ Panele Al</button>
        <button class="hb" onclick="window.print()">🖨 A4 Yazdır</button>
      </div>
      <div id="docxMainStage" style="flex:1;overflow:auto;display:flex;flex-direction:column;padding:8px 0"><div class="doc" id="docxMainBody"><span class="spin"></span> Word belgesi okunuyor…</div></div>
    </div>`;
    let docxMode='html', docxHtml='';
    const ramBtn=$('#docxRamPdfBtn');
    const stage=$('#docxMainStage');
    const renderDocxHtml=()=>{
      if(!stage) return;
      stage.style.padding='8px 0';
      stage.innerHTML=`<div class="doc" id="docxMainBody"><h1>${p.t}</h1><div class="meta"><span>📘 ${p.folder||''}</span><span>·</span><span>${rel}</span></div><div class="rview-docx" style="padding:0">${docxHtml}</div></div>`;
    };
    if(ramBtn) ramBtn.onclick=async ()=>{
      if(docxMode==='pdf'&&docxHtml){
        docxMode='html';
        renderDocxHtml();
        ramBtn.textContent='📄 Tam Görünüm (RAM PDF)';
      }else{
        docxMode='pdf';
        await openDocxAsRamPdf(rel,stage,ramBtn,false);
      }
    };
    try{
      const d=await api('/api/docx?rel='+encodeURIComponent(rel));
      docxHtml=d.html||'';
      if(d&&d.is_legacy_doc){
        docxMode='pdf';
        await openDocxAsRamPdf(rel,stage,ramBtn,false);
      }else{
        renderDocxHtml();
      }
    }catch(e){
      const host=$('#docxMainBody');
      if(host) host.innerHTML=`<h1>Belge okunamadı</h1><p>${e.message}</p>`;
    }
    updateRightProps();
    return;
  }

  if(ext==='.html'||ext==='.htm'){
    const stage=$('#pdfCacheStage');
    let slot=getPdfSlot(id);
    if(slot&&slot.isConnected){
      activatePdfCache(id);
      updateRightProps();
      return;
    }
    if(slot){ slot.remove(); pdfSlotMap.delete(id); }
    slot=document.createElement('div');
    slot.className='pdf-tab-slot active';
    slot.dataset.pdfId=id;
    slot.innerHTML=`<div class="pdf-studio">
      <div class="pdf-bar">
        <div class="pdf-title-wrap" title="${escAttr((p.folder||'')+' · '+rel)}"><span>${p.i||'🌐'}</span><b class="doc-title-edit" title="İsmi değiştirmek için tıkla" onclick="startInlineFileRename(this,'${escAttr(rel)}')">${escHtml(p.t)}</b></div>
        <span class="pdf-badge">${p.folder||''} · ${rel}</span>
        <span style="flex:1"></span>
        <button class="hb" onclick="const s=getPdfSlot('${id}');const f=s&&s.querySelector('iframe.html-main-frame');if(f){f.src=rawUrlForRel('${escAttr(rel)}','_t='+Date.now());}" title="HTML sayfasını baştan yükle (sıfırla)">↻ Yenile</button>
        <button class="hb" onclick="dockDocToRightAndReturn('${id}')">📌 Sağ Panele Al</button>
        <button class="hb" onclick="toggleZen()">◐ Odak</button>
      </div>
      <iframe class="html-main-frame" src="${rawUrlForRel(rel)}" style="flex:1;border:0;width:100%;background:#fff"></iframe>
    </div>`;
    if(stage){
      stage.appendChild(slot);
      pdfSlotMap.set(id,slot);
      activatePdfCache(id);
    }else{
      m.innerHTML='';
      m.appendChild(slot);
      pdfSlotMap.set(id,slot);
    }
    updateRightProps();
    return;
  }
  if(notionState.saveTimer&&notionState.noteId&&notionState.noteId!==id){
    flushNotionSave(notionState.noteId,false);
  }
  if(!noteCache[id]){
    m.innerHTML=`<div class="doc notion-doc"><div class="notion-topbar"><span class="spin"></span> Not yükleniyor: ${rel}…</div></div>`;
    try{ noteCache[id]=await api('/api/note?rel='+encodeURIComponent(rel)); }
    catch(e){ m.innerHTML=`<div class="doc notion-doc"><h1>Not okunamadı</h1><p>${e.message}</p></div>`; return; }
  }
  const n=noteCache[id];
  updateRightProps();
  const baseDir=n.rel.includes('/')?n.rel.slice(0,n.rel.lastIndexOf('/')):'';
  const isDiffNote=notionState.noteId!==id;
  if(isDiffNote){
    editMode=false;
    notionState.openEditorSet.clear();
  }
  notionState.noteId=id;
  notionState.baseDir=baseDir;
  notionState.frontmatter=splitLeadingFrontmatter(n.content||'').frontmatter;
  notionState.locked=!unlockedNotes.has(id);
  if(notionState.locked) editMode=false;
  const cachedDom=noteDomCache.get(id);
  if(!editMode&&cachedDom&&cachedDom.content===(n.content||'')&&cachedDom.locked===!!notionState.locked){
    noteDomCache.delete(id);
  if(noteCache[id]&&noteCache[id]._blobUrl){
    try{ URL.revokeObjectURL(noteCache[id]._blobUrl); }catch(_){}
    delete noteCache[id]._blobUrl;
  }
    notionState.blocks=cachedDom.blocks;
    notionUndoInit(id,notionState.blocks);
    m.replaceChildren(cachedDom.node);
    ensureNotionOverlays();
    renderNotionMinimap();
    _mountedNoteScrollId=id;
    restoreMainScroll(id);
    wireDrop();
    wireNoteImages(m,id);
    return;
  }
  notionState.blocks=parseNoteBlocks(n.content||'');
  notionUndoInit(id,notionState.blocks);

  const bodyHtml=editMode
    ?`<div style="margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-radius:8px;background:var(--bg);border:1px solid var(--line);font:12px var(--mono);color:var(--mut)">
        <span></> Ham Markdown Kaynak Kodu Modu</span>
        <div style="display:flex;gap:6px">
          <button class="notion-btn on" onclick="saveActiveNote('${id}')">✨ Notion Tuvaline Dön & Kaydet (Ctrl+S)</button>
        </div>
      </div>
      <textarea class="md-ed" id="mdEd" oninput="scheduleRawMdAutoSave('${id}')">${n.content.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</textarea>`
    :`<div id="mdView" class="notion-canvas ${notionState.locked?'locked':''}"></div>
      <div class="notion-tail" onclick="notionAppendBottomBlock('${id}')">
        <span style="color:var(--cu);font-weight:700">＋</span>
        <span>Yeni blok eklemek için tıkla veya herhangi bir satırda <code style="color:var(--cu);background:var(--bg);padding:1px 5px;border-radius:4px">/</code> tuşuna bas…</span>
      </div>`;

  const isExt=isExtNoteId(id);
  const extSaveLabel=(n._fileHandle||n._extPath)?'✓ Orijinal dosyaya hazır':'👁 Geçici · Kasaya kaydedilmez';
  m.innerHTML=`<div class="doc notion-doc ${notionState.locked?'locked':''}" id="doc">
    <div class="notion-topbar">
      <div class="notion-crumb">
        ${isExt
          ?`<span class="nc-item" style="cursor:default;color:var(--cu)">📂 Harici Dosya (Kasaya kaydedilmez)</span>
            <span>/</span>
            <span class="nc-cur">${escHtml(n._fileName||p.t||'Harici.md')}</span>`
          :`<span class="nc-item" onclick="openKasalarHome(true)" title="Çalışma Alanlarına Dön">❖ Çalışma Alanları</span>
            <span>/</span>
            ${(n.kasa||p.kasa)
              ?`<span class="nc-item" onclick="enterKasa('${n.kasa||p.kasa||''}','write')">📘 ${n.folder}</span>`
              :`<span class="nc-item" onclick="${(!isRootDocGlobal(n)&&n.space)?`enterSpace('${escHtml(n.space)}')`:'openKasalarHome(true)'}" title="Ortak Kök Belge çalışma alanına git">📌 ${n.folder}</span>`}
            <span>/</span>
            <span class="nc-cur doc-title-edit" title="İsmi değiştirmek için tıkla" onclick="startInlineFileRename(this,'${escAttr(n.rel)}')">${escHtml(p.t||n.rel.split('/').pop())}</span>`}
      </div>
      <span class="notion-lock-pill ${notionState.locked?'locked':''}" id="notionLockPill" onclick="toggleNotionLock('${id}')" title="Notion tarzı kilitle / düzenlemeyi aç">
        ${notionState.locked?'🔒 Kilitli (Salt Okunur)':'🔓 Doğrudan Düzenleme Açık'}
      </span>
      <span class="notion-save-pill saved" id="notionSavePill" onclick="flushNotionSave('${id}',true)" style="cursor:pointer" title="${isExt?((n._fileHandle||n._extPath)?'Orijinal harici dosyaya kaydeder (Kasaya eklenmez)':'Kasaya kaydedilmez; Ctrl+S veya tıkla ile indir/farklı kaydet'):'Değişiklikler anında otomatik kaydedilir (Tıkla veya Ctrl+S: Şimdi kaydet)'}">${isExt?extSaveLabel:'✓ Kaydedildi'}</span>
      <div class="notion-actions">
        <button class="notion-btn notion-edit-btn" onclick="openSlashFromTop('${id}')" title="Yeni blok ekle (Başlık, Callout, Matematik, Tablo, Mermaid, AI)">＋ Blok Ekle <small style="opacity:.65">/</small></button>
        ${isExt
          ?`<button class="notion-btn" onclick="openExternalMdFile()" title="Başka bir harici .md dosyası aç (Ctrl+O)">📂 Başka .md Aç</button>
            <button class="notion-btn" onclick="downloadExternalMd('${id}')" title="Düzenlenen içeriği .md olarak kaydet/indir">⬇ Dışa Aktar</button>`
          :`<button class="notion-btn notion-edit-btn" onclick="triggerAssetUpload('${id}')" title="Bilgisayardan belge (PDF, Word) veya fotoğraf ekle">📎 Ek Yükle</button>
            <button class="notion-btn" onclick="openNewNoteModal('${n.kasa||p.kasa||''}')" title="Bu kasaya yeni not ekle (Alt+N)">＋ Yeni Not</button>`}
        <button class="notion-btn notion-edit-btn ${editMode?'on':''}" onclick="toggleEditNote('${id}')" title="Notion Görsel Tuval ile Ham Markdown kodu arasında geçiş yap">${editMode?'✨ Notion Tuval':'</> Markdown'}</button>
        <button class="notion-btn" onclick="window.print()" title="Canon G3080 A4 Yazdır">🖨 A4 Yazdır</button>
        ${isExt?'':`<button class="notion-btn danger" onclick="deleteActiveNote('${id}')" title="Notu Sil">🗑</button>`}
      </div>
    </div>
    ${bodyHtml}
    ${isExt?'':`<div class="drop" id="drop" onclick="triggerAssetUpload('${id}')" style="cursor:pointer">📎 <b>Bilgisayardan Belge / Fotoğraf Ekle (Tıkla veya Sürükle-Bırak)</b> · PDF, Word, Görsel veya sağdaki <b>Skill</b> kartlarını buraya bırak</div>`}
    <div id="outs"></div>
  </div>`;
  ensureNotionOverlays();
  if(!editMode){
    _notionLoadingNote=true;
    try{ renderNotionCanvasDOM(); }finally{ _notionLoadingNote=false; }
  }else{
    const mm=$('#notionMinimap'); if(mm) mm.style.display='none';
  }
  _mountedNoteScrollId=id;
  restoreMainScroll(id);
  wireDrop();
  wireNoteImages(m,id);
}

/* ============================================================================
   AGYDESK NOTION BLOCK & LIVE WYSIWYG EDITOR ENGINE
   ============================================================================ */
const notionState={
  noteId:null,
  baseDir:'',
  locked:true,
  blocks:[],
  saveTimer:null,
  slashOpen:false,
  slashBlockIdx:-1,
  slashFilter:'',
  slashSelIdx:0,
  slashMode:'slash', // 'slash' | 'gutter' | 'menu'
  dragIdx:null,
  activeMathChip:null,
  openEditorSet:new Set()
};

const notionUndoStacks=new Map();
let _notionUndoApplying=false;
let _notionLoadingNote=false;
let _notionSnapTimer=null;
let lastNotionEditAt=0;

function cloneNotionBlocks(blocks){
  return JSON.parse(JSON.stringify(blocks||[]));
}
function notionFocusBlockIdx(){
  const ae=document.activeElement;
  const blk=ae&&ae.closest?ae.closest('.nblock'):null;
  if(!blk) return null;
  const n=Number(blk.dataset.bidx);
  return Number.isFinite(n)?n:null;
}
function notionUndoInit(noteId,blocks){
  if(!noteId) return;
  const ser=serializeNoteBlocks(blocks||[]);
  const cur=notionUndoStacks.get(noteId);
  if(cur&&cur.stack.length&&cur.stack[cur.idx]&&cur.stack[cur.idx].ser===ser) return;
  notionUndoStacks.set(noteId,{stack:[{blocks:cloneNotionBlocks(blocks),ser,focusIdx:null}],idx:0});
}
function notionRecordSnapshot(noteId=notionState.noteId,focusIdx=null){
  if(!noteId||_notionUndoApplying||_notionLoadingNote) return;
  if(_notionSnapTimer){ clearTimeout(_notionSnapTimer); _notionSnapTimer=null; }
  const ser=serializeNoteBlocks(notionState.blocks||[]);
  let st=notionUndoStacks.get(noteId);
  if(!st){
    st={stack:[{blocks:cloneNotionBlocks(notionState.blocks),ser,focusIdx}],idx:0};
    notionUndoStacks.set(noteId,st);
    return;
  }
  const cur=st.stack[st.idx];
  if(cur&&cur.ser===ser) return;
  st.stack=st.stack.slice(0,st.idx+1);
  st.stack.push({blocks:cloneNotionBlocks(notionState.blocks),ser,focusIdx});
  if(st.stack.length>60) st.stack.shift();
  st.idx=st.stack.length-1;
  lastNotionEditAt=Date.now();
}
function scheduleNotionUndoSnapshot(delay=340){
  if(_notionUndoApplying||_notionLoadingNote||!notionState.noteId) return;
  const nid=notionState.noteId;
  if(_notionSnapTimer) clearTimeout(_notionSnapTimer);
  _notionSnapTimer=setTimeout(()=>{
    _notionSnapTimer=null;
    if(notionState.noteId===nid) notionRecordSnapshot(nid,notionFocusBlockIdx());
  },delay);
}
function notionUndo(){
  const nid=notionState.noteId;
  if(!nid||notionState.locked||editMode) return false;
  syncAllNotionBlocksFromDOM();
  let st=notionUndoStacks.get(nid);
  if(!st||!st.stack.length) return false;
  const liveSer=serializeNoteBlocks(notionState.blocks||[]);
  if(st.stack[st.idx]&&st.stack[st.idx].ser!==liveSer){
    st.stack=st.stack.slice(0,st.idx+1);
    st.stack.push({blocks:cloneNotionBlocks(notionState.blocks),ser:liveSer,focusIdx:notionFocusBlockIdx()});
    st.idx=st.stack.length-1;
  }
  if(st.idx<=0) return false;
  st.idx--;
  const snap=st.stack[st.idx];
  _notionUndoApplying=true;
  try{
    notionState.blocks=cloneNotionBlocks(snap.blocks);
    const fIdx=snap.focusIdx!==null?Math.min(snap.focusIdx,Math.max(0,notionState.blocks.length-1)):null;
    renderNotionCanvasDOM(fIdx,true);
    scheduleNotionAutoSave(nid);
    toast('↶ Not düzenlemesi geri alındı');
    return true;
  }finally{
    _notionUndoApplying=false;
  }
}
function notionRedo(){
  const nid=notionState.noteId;
  if(!nid||notionState.locked||editMode) return false;
  const st=notionUndoStacks.get(nid);
  if(!st||st.idx>=st.stack.length-1) return false;
  st.idx++;
  const snap=st.stack[st.idx];
  _notionUndoApplying=true;
  try{
    notionState.blocks=cloneNotionBlocks(snap.blocks);
    const fIdx=snap.focusIdx!==null?Math.min(snap.focusIdx,Math.max(0,notionState.blocks.length-1)):null;
    renderNotionCanvasDOM(fIdx,true);
    scheduleNotionAutoSave(nid);
    toast('↷ Not düzenlemesi ileri alındı');
    return true;
  }finally{
    _notionUndoApplying=false;
  }
}

const CALLOUT_TYPES={
  NOTE:{label:'BİLGİ',icon:'📘',title:'Kaynak ve Ders Bilgisi'},
  IMPORTANT:{label:'ÖNEMLİ',icon:'🔥',title:'Kritik Tanım & Kural'},
  WARNING:{label:'UYARI',icon:'⚠️',title:'Hoca Tuzağı & Dikkat'},
  TIP:{label:'İPUCU',icon:'💡',title:'Pratik Çözüm Yolu'},
  CAUTION:{label:'DİKKAT',icon:'🚨',title:'Kritik Uyarı'}
};
const CALLOUT_KEYS=Object.keys(CALLOUT_TYPES);

const NOTION_SLASH_ITEMS=[
  {id:'p',cat:'Temel Bloklar',ic:'¶',t:'Düz Metin / Paragraf',d:'Standart ders notu paragrafı',kbd:'Metin',kw:'metin paragraf text p'},
  {id:'h1',cat:'Temel Bloklar',ic:'H1',t:'Ana Başlık 1',d:'Büyük sayfa veya ünite başlığı',kbd:'#',kw:'baslik 1 h1 heading title'},
  {id:'h2',cat:'Temel Bloklar',ic:'H2',t:'Bölüm Başlığı 2',d:'Alt çizgili ana konu başlığı',kbd:'##',kw:'baslik 2 h2 bolum'},
  {id:'h3',cat:'Temel Bloklar',ic:'H3',t:'Alt Başlık 3',d:'Vurgulu alt konu veya örnek başlığı',kbd:'###',kw:'baslik 3 h3 ornek'},
  {id:'ul',cat:'Temel Bloklar',ic:'•',t:'Madde İşaretli Liste',d:'Sırasız madde listesi oluştur',kbd:'-',kw:'liste madde bullet ul'},
  {id:'ol',cat:'Temel Bloklar',ic:'1.',t:'Numaralı Liste',d:'Adım adım sıralı liste oluştur',kbd:'1.',kw:'numarali liste sirali ol'},
  {id:'todo',cat:'Temel Bloklar',ic:'☑',t:'Yapılacaklar (Checklist)',d:'İşaretlenebilir çalışma/görev kutusu',kbd:'[]',kw:'todo checklist gorev kutu'},
  {id:'callout_NOTE',cat:'Bilgi Kutuları (Callout)',ic:'📘',t:'Bilgi Kutusu [!NOTE]',d:'Ders bilgisi, kaynak veya açıklama kartı',kbd:'!note',kw:'bilgi kutusu note callout'},
  {id:'callout_IMPORTANT',cat:'Bilgi Kutuları (Callout)',ic:'🔥',t:'Önemli Tanım [!IMPORTANT]',d:'Teorem, kanun veya sınav tanım kutusu',kbd:'!imp',kw:'onemli tanim important teorem'},
  {id:'callout_WARNING',cat:'Bilgi Kutuları (Callout)',ic:'⚠️',t:'Hoca Tuzağı / Uyarı [!WARNING]',d:'Sınavlarda sık yapılan hatalar ve tuzaklar',kbd:'!warn',kw:'uyari hoca tuzagi warning dikkat'},
  {id:'callout_TIP',cat:'Bilgi Kutuları (Callout)',ic:'💡',t:'Pratik İpucu [!TIP]',d:'Kısa yol ve mühendislik pratiği',kbd:'!tip',kw:'ipucu tip pratik'},
  {id:'math',cat:'Mühendislik & Akademik',ic:'∑',t:'Matematik Denklemi (LaTeX)',d:'Canlı KaTeX önizlemeli blok denklem ($$)',kbd:'$$',kw:'matematik denklem latex formül katex math'},
  {id:'table',cat:'Mühendislik & Akademik',ic:'▦',t:'Tablo (Canlı Düzenlenebilir)',d:'Satır ve sütunları doğrudan düzenlenen tablo',kbd:'| |',kw:'tablo table karsilastirma'},
  {id:'mermaid',cat:'Mühendislik & Akademik',ic:'◈',t:'Mermaid Akış / Blok Diyagramı',d:'Canlı çizilen akış şeması veya blok diyagram',kbd:'```m',kw:'mermaid diyagram sema akis'},
  {id:'code',cat:'Mühendislik & Akademik',ic:'</>',t:'Kod Bloğu (C / STM32 / Python)',d:'Renklendirilmiş gömülü sistem & analiz kodu',kbd:'```',kw:'kod code c stm32 python matlab'},
  {id:'quote',cat:'Mühendislik & Akademik',ic:'❝',t:'Alıntı Bloğu',d:'Kitap veya referans alıntısı',kbd:'>',kw:'alinti quote'},
  {id:'hr',cat:'Mühendislik & Akademik',ic:'―',t:'Ayırıcı Çizgi',d:'Bölümler arası yatay çizgi',kbd:'---',kw:'cizgi ayirici divider hr'},
  {id:'upload',cat:'Medya & AI',ic:'📎',t:'Belge / Fotoğraf Yükle',d:'Bilgisayardan PDF, Word veya görsel göm',kbd:'Ek',kw:'belge fotograf pdf resim yukle'},
  {id:'ai_expand',cat:'Medya & AI',ic:'✨',t:'AI ile Konuyu Genişlet & Örnekle',d:'Bu konuya sınav sorusu ve detaylı açıklama üret',kbd:'AI',kw:'ai yapay zeka ornek soru acikla'}
];

let _blkUid=1;
const nextBlkId=()=>'nb_'+(++_blkUid)+'_'+Math.random().toString(36).slice(2,6);
const escHtml=s=>String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

function splitLeadingFrontmatter(md){
  const norm=String(md||'').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  if(!norm.startsWith('---\n')) return {frontmatter:'',body:norm};
  const lines=norm.split('\n');
  let hasKv=false;
  const maxLines=Math.min(lines.length,65);
  for(let idx=1;idx<maxLines;idx++){
    const tr=lines[idx].trim();
    if(tr==='---'||tr==='...'){
      if(!hasKv) return {frontmatter:'',body:norm};
      return {
        frontmatter:lines.slice(0,idx+1).join('\n'),
        body:lines.slice(idx+1).join('\n').replace(/^\n+/,'')
      };
    }
    if(tr&&!tr.startsWith('#')&&tr.includes(':')) hasKv=true;
  }
  return {frontmatter:'',body:norm};
}

function parseNoteBlocks(md){
  const fmSplit=splitLeadingFrontmatter(md);
  const lines=fmSplit.body.split('\n');
  const blocks=[];
  let i=0;
  while(i<lines.length){
    const ln=lines[i];
    const trimmed=ln.trim();
    if(!trimmed){ i++; continue; }

    // 1. Fenced code / mermaid / sema
    const fenceM=ln.match(/^\s*```(\w*)(?:[ \t]+([^\n]*))?$/);
    if(fenceM){
      const lang=(fenceM[1]||'').toLowerCase();
      const extra=(fenceM[2]||'').trim();
      const body=[];
      i++;
      while(i<lines.length&&!/^\s*```\s*$/.test(lines[i])){ body.push(lines[i]); i++; }
      if(i<lines.length) i++;
      if(lang==='mermaid') blocks.push({id:nextBlkId(),type:'mermaid',code:body.join('\n')});
      else if(lang==='sema') blocks.push({id:nextBlkId(),type:'sema',name:extra||'rc-lowpass',code:body.join('\n')});
      else blocks.push({id:nextBlkId(),type:'code',lang:lang||'c',code:body.join('\n')});
      continue;
    }

    // 2. Display Math $$ ... $$ (single-line or multi-line, including indented)
    if(/^\s*\$\$/.test(ln)){
      const indent=/^\s{2,}/.test(ln)?1:0;
      const singleM=trimmed.match(/^\$\$([\s\S]+?)\$\$$/);
      if(singleM&&trimmed!=='$$'){
        blocks.push({id:nextBlkId(),type:'math',tex:singleM[1].trim(),indent});
        i++; continue;
      }
      const texLines=[];
      const firstAfter=trimmed.slice(2).trim();
      if(firstAfter) texLines.push(firstAfter);
      i++;
      while(i<lines.length){
        const cur=lines[i].trim();
        if(cur.endsWith('$$')){
          const before=cur.slice(0,-2).trim();
          if(before) texLines.push(before);
          i++; break;
        }
        texLines.push(lines[i]);
        i++;
      }
      blocks.push({id:nextBlkId(),type:'math',tex:texLines.join('\n').trim(),indent});
      continue;
    }

    // 3. Callout or Blockquote (> ...)
    if(/^\s*>\s?/.test(ln)){
      const qLines=[];
      while(i<lines.length&&/^\s*>\s?/.test(lines[i])){
        qLines.push(lines[i].replace(/^\s*>\s?/,''));
        i++;
      }
      const first=qLines[0]||'';
      const coM=first.match(/^\[!(\w+)\]\s*(.*)/);
      if(coM){
        const kind=coM[1].toUpperCase();
        const title=coM[2].trim();
        const bodyLines=qLines.slice(1);
        blocks.push({
          id:nextBlkId(),
          type:'callout',
          kind:CALLOUT_TYPES[kind]?kind:'NOTE',
          title:title||CALLOUT_TYPES[kind]?.title||'Not',
          lines:bodyLines.length?bodyLines:['']
        });
      }else{
        blocks.push({id:nextBlkId(),type:'quote',text:qLines.join('\n')});
      }
      continue;
    }

    // 4. Table (| ... |)
    if(/^\|(.+)\|$/.test(trimmed)){
      const tLines=[];
      while(i<lines.length&&/^\|(.+)\|$/.test(lines[i].trim())){
        tLines.push(lines[i].trim());
        i++;
      }
      const parseRow=r=>r.slice(1,-1).split('|').map(c=>c.trim());
      const headers=parseRow(tLines[0]);
      let aligns=headers.map(()=>':---');
      let startRow=1;
      if(tLines.length>1){
        const cand=parseRow(tLines[1]);
        if(cand.every(c=>/^:?-{2,}:?$/.test(c))){
          aligns=cand;
          startRow=2;
        }
      }
      const rows=tLines.slice(startRow).map(r=>{
        const cells=parseRow(r);
        while(cells.length<headers.length) cells.push('');
        return cells.slice(0,headers.length);
      });
      if(!rows.length) rows.push(headers.map(()=>''));
      blocks.push({id:nextBlkId(),type:'table',headers,aligns,rows});
      continue;
    }

    // 5. Horizontal Rule
    if(/^---+$|^\*\*\*+$/.test(trimmed)){
      blocks.push({id:nextBlkId(),type:'hr'});
      i++; continue;
    }

    // 6. Headings
    if(/^#\s+(.+)/.test(ln)){ blocks.push({id:nextBlkId(),type:'h1',text:RegExp.$1.trim()}); i++; continue; }
    if(/^##\s+(.+)/.test(ln)){ blocks.push({id:nextBlkId(),type:'h2',text:RegExp.$1.trim()}); i++; continue; }
    if(/^###\s+(.+)/.test(ln)){ blocks.push({id:nextBlkId(),type:'h3',text:RegExp.$1.trim()}); i++; continue; }

    // 7. Standalone Embed (![[...]] or ![...](...))
    if(/^!\[\[[^\]]+\]\]$/.test(trimmed)||/^!\[[^\]]*\]\([^)]+\)$/.test(trimmed)){
      blocks.push({id:nextBlkId(),type:'embed',raw:trimmed});
      i++; continue;
    }

    // 8. Checklist / Todo (- [ ] or - [x])
    const todoM=ln.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)/);
    if(todoM){
      blocks.push({id:nextBlkId(),type:'todo',checked:todoM[2].toLowerCase()==='x',text:todoM[3],indent:todoM[1].length>=2?1:0});
      i++; continue;
    }

    // 9. Bullet List (- or *)
    const ulM=ln.match(/^(\s*)[-*]\s+(.*)/);
    if(ulM){
      blocks.push({id:nextBlkId(),type:'ul',text:ulM[2],indent:ulM[1].length>=2?1:0});
      i++; continue;
    }

    // 10. Numbered List (1. ...)
    const olM=ln.match(/^(\s*)(\d+)\.\s+(.*)/);
    if(olM){
      blocks.push({id:nextBlkId(),type:'ol',num:Number(olM[2])||1,text:olM[3],indent:olM[1].length>=2?1:0});
      i++; continue;
    }

    // 11. Paragraph
    blocks.push({id:nextBlkId(),type:'p',text:ln});
    i++;
  }
  if(!blocks.length){
    blocks.push({id:nextBlkId(),type:'h1',text:''});
    blocks.push({id:nextBlkId(),type:'p',text:''});
  }
  return blocks;
}

function serializeNoteBlocks(blocks,frontmatter){
  const out=[];
  let olCounter=0;
  for(let i=0;i<blocks.length;i++){
    const b=blocks[i];
    const prev=blocks[i-1];
    const next=blocks[i+1];
    if(b.type!=='ol'&&!b.indent) olCounter=0;

    if(b.type==='h1') out.push(`# ${b.text||''}`);
    else if(b.type==='h2') out.push(`## ${b.text||''}`);
    else if(b.type==='h3') out.push(`### ${b.text||''}`);
    else if(b.type==='hr') out.push(`---`);
    else if(b.type==='p') out.push(b.text||'');
    else if(b.type==='todo'){
      const pad=b.indent?'   ':'';
      out.push(`${pad}- [${b.checked?'x':' '}] ${b.text||''}`);
    }else if(b.type==='ul'){
      const pad=b.indent?'   ':'';
      out.push(`${pad}- ${b.text||''}`);
    }else if(b.type==='ol'){
      olCounter=b.indent?1:(olCounter+1);
      const num=b.num||olCounter;
      const pad=b.indent?'   ':'';
      out.push(`${pad}${num}. ${b.text||''}`);
    }else if(b.type==='callout'){
      const head=`> [!${b.kind||'NOTE'}] ${b.title||''}`.trimEnd();
      const body=(b.lines||[]).map(l=>`> ${l}`);
      out.push([head,...body].join('\n'));
    }else if(b.type==='quote'){
      out.push(String(b.text||'').split('\n').map(l=>`> ${l}`).join('\n'));
    }else if(b.type==='math'){
      const pad=b.indent?'   ':'';
      if(String(b.tex||'').includes('\n')) out.push(`${pad}$$\n${b.tex}\n${pad}$$`);
      else out.push(`${pad}$$${b.tex||''}$$`);
    }else if(b.type==='mermaid'){
      out.push('```mermaid\n'+(b.code||'')+'\n```');
    }else if(b.type==='sema'){
      out.push('```sema '+(b.name||'rc-lowpass')+'\n'+(b.code||'')+'\n```');
    }else if(b.type==='code'){
      out.push('```'+(b.lang||'')+'\n'+(b.code||'')+'\n```');
    }else if(b.type==='embed'){
      out.push(b.raw||'');
    }else if(b.type==='table'){
      const hdr=`| ${(b.headers||[]).join(' | ')} |`;
      const alg=`| ${(b.headers||[]).map((_, idx)=>(b.aligns&&b.aligns[idx])||':---').join(' | ')} |`;
      const rws=(b.rows||[]).map(r=>`| ${r.map(c=>String(c||'').replace(/\|/g,'\\|')).join(' | ')} |`);
      out.push([hdr,alg,...rws].join('\n'));
    }

    // Blank line spacing rules for clean Markdown output
    if(next){
      const sameList=(['ul','ol','todo'].includes(b.type)&&['ul','ol','todo'].includes(next.type))
        ||(['ul','ol','todo'].includes(b.type)&&next.type==='math'&&next.indent)
        ||(b.type==='math'&&b.indent&&['ul','ol','todo'].includes(next.type));
      if(!sameList) out.push('');
    }
  }
  const body=out.join('\n')+'\n';
  const fm=(frontmatter!==undefined)?frontmatter:(typeof notionState!=='undefined'&&notionState?notionState.frontmatter:'');
  return fm?(fm+'\n\n'+body):body;
}

/* ---------- Inline Markdown <-> Editable DOM (With Lossless KaTeX & WikiLink Chips) ---------- */
function renderKatexSafe(tex,displayMode=false){
  if(window.katex){
    try{ return katex.renderToString(String(tex||'').trim(),{displayMode,throwOnError:false,macros:KATEX_MACROS}); }catch(e){}
  }
  return `<code style="color:var(--cu)">${escHtml(tex)}</code>`;
}

function inlineMdToEditableHtml(md,base){
  const tokens=[];
  const stash=html=>`@@NTOK_${tokens.push(html)-1}@@`;
  let s=String(md||'');

  // 1. Inline Display Math $$...$$
  s=s.replace(/\$\$([^\n]+?)\$\$/g,(_,tex)=>{
    const clean=tex.trim();
    return stash(`<span class="n-math-chip" contenteditable="false" data-tex="${escAttr(clean)}" data-display="1" onclick="openInlineMathPop(this,event)" title="LaTeX formülünü düzenlemek için tıkla: $$${escAttr(clean)}$$">${renderKatexSafe(clean,false)}</span>`);
  });
  // 2. Inline Math $...$
  s=s.replace(/\$([^\$\n]+?)\$/g,(_,tex)=>{
    const clean=tex.trim();
    return stash(`<span class="n-math-chip" contenteditable="false" data-tex="${escAttr(clean)}" data-display="0" onclick="openInlineMathPop(this,event)" title="LaTeX formülünü düzenlemek için tıkla: $${escAttr(clean)}$">${renderKatexSafe(clean,false)}</span>`);
  });
  // 3. WikiLinks & Inline Embeds ![[...]] or [[...]]
  s=s.replace(/(!?\[\[([^\]]+)\]\])/g,(_,raw,inner)=>{
    const isBang=raw.startsWith('!');
    const parts=inner.split('|');
    const target=parts[0].trim();
    const label=(parts[1]||target.split('/').pop()).trim();
    const resolveRel=t=>normalizeVaultAssetRel(t,base);
    if(/\.(pdf|docx?|pptx?|xlsx?|csv|txt|png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(target)){
      const rel=resolveRel(target);
      const safeLbl=label.replace(/'/g,'');
      const ext=target.slice(target.lastIndexOf('.')).toLowerCase();
      const ic=ext==='.pdf'?'📄':(/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(ext)?'🖼':'📘');
      return stash(`<span class="n-wiki-chip" contenteditable="false" data-raw="${escAttr(raw)}" data-rel="${escAttr(rel)}" data-lbl="${escAttr(safeLbl)}" onclick="openRightViewer(this.dataset.rel,this.dataset.lbl)" ondblclick="openDocInTab(this.dataset.rel,this.dataset.lbl)" title="Tıkla: Sağda önizle · Çift tıkla: Sekmede aç (${escAttr(rel)})">${ic} ${escHtml(label)}</span>`);
    }
    const {id,label:wLbl}=resolveWiki(inner);
    return stash(`<span class="n-wiki-chip" contenteditable="false" data-raw="${escAttr(raw)}" onclick="${id?`openPage('${escAttr(id)}')`:''}" title=" Bağlantıyı aç: ${escAttr(wLbl)}">📄 ${escHtml(wLbl)}</span>`);
  });

  // 4. Escape HTML
  s=s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

  // 5. Inline code `...`
  s=s.replace(/`([^`\n]+)`/g,(_,c)=>stash(`<code>${c}</code>`));

  // 6. Standard inline styles
  s=s.replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>');
  s=s.replace(/\*([^*\n]+)\*/g,'<i>$1</i>');
  s=s.replace(/~~([^~\n]+)~~/g,'<s>$1</s>');
  s=s.replace(/==([^=\n]+)==/g,'<mark>$1</mark>');
  s=s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,'<a href="$2" data-mdlink="$2" onclick="if(event.ctrlKey||notionState.locked){return openTargetLink(event,this.dataset.mdlink);}">$1</a>');

  s=s.replace(/@@NTOK_(\d+)@@/g,(_,idx)=>tokens[+idx]);
  return s;
}

function editableDomToInlineMd(root){
  if(!root) return '';
  const walk=node=>{
    if(node.nodeType===Node.TEXT_NODE){
      return (node.nodeValue||'').replace(/\u00A0/g,' ');
    }
    if(node.nodeType!==Node.ELEMENT_NODE) return '';
    const el=node;
    if(el.dataset){
      if(el.dataset.tex!==undefined){
        return el.dataset.display==='1'?`$$${el.dataset.tex}$$`:`$${el.dataset.tex}$`;
      }
      if(el.dataset.raw!==undefined){
        return el.dataset.raw;
      }
    }
    const tag=el.tagName.toUpperCase();
    if(tag==='BR') return '';
    let inner='';
    for(const ch of el.childNodes) inner+=walk(ch);
    if(!inner&&tag!=='IMG') return '';
    if(tag==='B'||tag==='STRONG') return `**${inner}**`;
    if(tag==='I'||tag==='EM') return `*${inner}*`;
    if(tag==='S'||tag==='STRIKE'||tag==='DEL') return `~~${inner}~~`;
    if(tag==='U') return `<u>${inner}</u>`;
    if(tag==='MARK') return `==${inner}==`;
    if(tag==='CODE') return `\`${el.textContent||''}\``;
    if(tag==='A') return `[${inner}](${el.getAttribute('data-mdlink')||el.getAttribute('href')||''})`;
    return inner;
  };
  let res='';
  for(const ch of root.childNodes) res+=walk(ch);
  return res.replace(/\n+/g,' ').trimEnd();
}

function syncBlockFromDOM(idx){
  const b=notionState.blocks[idx];
  const view=$('#mdView');
  if(!b||!view) return;
  const blkEl=view.querySelector(`.nblock[data-bidx="${idx}"]`);
  if(!blkEl) return;

  if(['h1','h2','h3','p','ul','ol','todo','quote'].includes(b.type)){
    const ed=blkEl.querySelector('.n-ed');
    if(ed) b.text=editableDomToInlineMd(ed);
  }else if(b.type==='callout'){
    const tEl=blkEl.querySelector('.n-callout-title');
    if(tEl) b.title=editableDomToInlineMd(tEl);
    const lEls=[...blkEl.querySelectorAll('.n-callout-line')];
    if(lEls.length) b.lines=lEls.map(el=>editableDomToInlineMd(el));
  }else if(b.type==='table'){
    const hEls=[...blkEl.querySelectorAll('thead .n-table-cell')];
    if(hEls.length) b.headers=hEls.map(el=>editableDomToInlineMd(el));
    const rEls=[...blkEl.querySelectorAll('tbody tr')];
    if(rEls.length){
      b.rows=rEls.map(tr=>[...tr.querySelectorAll('.n-table-cell')].map(el=>editableDomToInlineMd(el)));
    }
  }
}

function syncAllNotionBlocksFromDOM(){
  for(let i=0;i<notionState.blocks.length;i++) syncBlockFromDOM(i);
}

function setSavePillState(state,text){
  const pill=$('#notionSavePill');
  if(!pill) return;
  pill.className='notion-save-pill '+state;
  pill.textContent=text;
}

function scheduleNotionAutoSave(noteId){
  const id=noteId||notionState.noteId;
  if(!id||!String(id).startsWith('note:')) return;
  if(!_notionUndoApplying) scheduleNotionUndoSnapshot(650);
  setSavePillState('saving','● Kaydediliyor…');
  if(notionState.saveTimer) clearTimeout(notionState.saveTimer);
  notionState.saveTimer=setTimeout(()=>flushNotionSave(id,false),650);
}

function isExtNoteId(id){
  return !!(id&&(String(id).startsWith('note:__ext__/')||(noteCache[id]&&noteCache[id]._ext)));
}
const EXT_READER_RE=/\.(md|markdown|txt|pdf|html|htm|png|jpe?g|webp|gif|svg|bmp|json|csv|xml|ya?ml|log|ini|toml|py|js|ts|css|rs|c|cpp|h|hpp|java|sql|sh|ps1|bat)$/i;
const isMdFileObj=f=>!!(f&&EXT_READER_RE.test(f.name||''));
function getExtKindFromName(name){
  const low=String(name||'').toLowerCase();
  if(low.endsWith('.pdf')) return 'pdf';
  if(low.endsWith('.html')||low.endsWith('.htm')) return 'html';
  if(/\.(png|jpe?g|webp|gif|svg|bmp)$/.test(low)) return 'image';
  if(/\.(md|markdown)$/.test(low)) return 'md';
  return 'code';
}
function getExtIconForKind(kind){
  if(kind==='pdf') return '📄';
  if(kind==='html') return '🌐';
  if(kind==='image') return '🖼';
  if(kind==='code') return '⌘';
  return '📝';
}
function getExtRawUrl(nc){
  if(!nc) return '';
  if(nc._extPath) return '/api/ext/raw?path='+encodeURIComponent(nc._extPath);
  return nc._blobUrl||'';
}
let _mdReaderPollTimer=null;
function startMdReaderPoll(){
  if(_mdReaderPollTimer||!window.__IS_MD_READER) return;
  const pollNow=async()=>{
    if(!window.__IS_MD_READER) return;
    try{
      const r=await api('/api/ext/reader/poll');
      if(r&&Array.isArray(r.paths)&&r.paths.length){
        for(const p of r.paths){
          if(p) await openExternalMdFromPath(p);
        }
      }
    }catch(_){}
  };
  _mdReaderPollTimer=setInterval(pollNow,450);
  window.addEventListener('focus',pollNow);
}
async function openExternalMdFromPath(filePath){
  if(!filePath) return;
  const normKey=String(filePath).trim().replace(/^"|"$/g,'').replace(/\//g,'\\').toLowerCase();
  const existingId=openTabs.find(t=>noteCache[t]&&noteCache[t]._ext&&noteCache[t]._extPath&&String(noteCache[t]._extPath).replace(/\//g,'\\').toLowerCase()===normKey);
  if(existingId){
    openPage(existingId,true);
    return;
  }
  try{
    const res=await api('/api/ext/md?path='+encodeURIComponent(filePath));
    const resolvedPath=res.path||filePath;
    const normResolved=String(resolvedPath).replace(/\//g,'\\').toLowerCase();
    const existingResolved=openTabs.find(t=>noteCache[t]&&noteCache[t]._ext&&noteCache[t]._extPath&&String(noteCache[t]._extPath).replace(/\//g,'\\').toLowerCase()===normResolved);
    if(existingResolved){
      noteCache[existingResolved].content=res.content||'';
      openPage(existingResolved,true);
      return;
    }
    const name=res.name||filePath.split(/[\\/]/).pop()||'harici';
    const ext=(res.ext||(name.includes('.')?name.slice(name.lastIndexOf('.')).toLowerCase():'.md')).toLowerCase();
    const kind=res.kind||getExtKindFromName(name);
    const id='note:__ext__/'+Date.now()+'/'+name;
    const title=name.replace(/\.(md|markdown|txt)$/i,'')||name;
    noteCache[id]={
      rel:'__ext__/'+name,
      title,
      folder:'Harici Dosya',
      kasa:'',
      content:res.content||'',
      _ext:true,
      _extPath:resolvedPath,
      _extKind:kind,
      _sizeKb:res.size_kb||0,
      _fileHandle:null,
      _fileName:name
    };
    pages[id]={id,t:title,i:getExtIconForKind(kind),rel:'__ext__/'+name,ext,kasa:'',folder:'Harici Dosya',kind:'note',_ext:true};
    if(window.__IS_MD_READER){
      openTabs=openTabs.filter(t=>t!=='reader_empty');
      openPage(id,true,{newTab:true});
    }else{
      setMode('write');
      openPage(id,true,{newTab:true});
      toast(`📂 Harici dosya açıldı (kasaya kaydedilmez): ${name}`,id);
    }
  }catch(e){
    toast('⚠ Harici dosya açılamadı: '+(e&&e.message?e.message:e));
  }
}
async function openExternalMdFromFile(file,handle=null){
  if(!file) return;
  const kind=getExtKindFromName(file.name);
  const ext=(file.name.includes('.')?file.name.slice(file.name.lastIndexOf('.')).toLowerCase():'.md');
  const isText=(kind==='md'||kind==='code');
  const text=isText?(await file.text()):'';
  const blobUrl=isText?null:URL.createObjectURL(file);
  const id='note:__ext__/'+Date.now()+'/'+file.name;
  const title=file.name.replace(/\.(md|markdown|txt)$/i,'')||file.name;
  noteCache[id]={
    rel:'__ext__/'+file.name,
    title,
    folder:'Harici Dosya',
    kasa:'',
    content:text,
    _ext:true,
    _extKind:kind,
    _blobUrl:blobUrl,
    _sizeKb:Math.max(1,Math.round((file.size||0)/1024)),
    _fileHandle:handle||null,
    _fileName:file.name
  };
  pages[id]={id,t:title,i:getExtIconForKind(kind),rel:'__ext__/'+file.name,ext,kasa:'',folder:'Harici Dosya',kind:'note',_ext:true};
  if(window.__IS_MD_READER){
    openTabs=openTabs.filter(t=>t!=='reader_empty');
    openPage(id,true,{newTab:true});
  }else{
    setMode('write');
    openPage(id,true,{newTab:true});
    toast(`📂 Harici dosya açıldı (kasaya kaydedilmez): ${file.name}`,id);
  }
}
async function openExternalMdFile(){
  if(typeof window.showOpenFilePicker==='function'){
    try{
      const [handle]=await window.showOpenFilePicker({
        multiple:false,
        types:[{
          description:'Belgeler (.md, .pdf, .html, görsel, metin)',
          accept:{
            'text/markdown':['.md','.markdown'],
            'application/pdf':['.pdf'],
            'text/html':['.html','.htm'],
            'image/*':['.png','.jpg','.jpeg','.webp','.gif','.svg','.bmp'],
            'text/plain':['.txt','.json','.csv','.xml','.yaml','.yml','.log','.py','.js','.ts','.css','.rs','.c','.cpp','.h']
          }
        }]
      });
      if(!handle) return;
      const file=await handle.getFile();
      await openExternalMdFromFile(file,handle);
      return;
    }catch(e){
      if(e&&e.name==='AbortError') return;
    }
  }
  const inp=document.createElement('input');
  inp.type='file';
  inp.accept='.md,.markdown,.pdf,.html,.htm,.txt,.png,.jpg,.jpeg,.webp,.gif,.svg,.bmp,.json,.csv,.xml,.yaml,.yml,.log,.py,.js,.ts,.css,.rs,.c,.cpp,.h';
  inp.onchange=async()=>{
    const f=inp.files&&inp.files[0];
    if(f) await openExternalMdFromFile(f,null);
  };
  inp.click();
}
async function saveExternalMd(id,md,manual=false){
  const n=noteCache[id];
  if(!n) return;
  n.content=md;
  invalidateNoteDomCache(id);
  if(n._extPath){
    try{
      setSavePillState('saving','● Orijinal dosyaya yazılıyor…');
      await api('/api/ext/md',{path:n._extPath,content:md});
      setSavePillState('saved','✓ Orijinal dosyaya kaydedildi');
      if(manual) toast('💾 Orijinal harici dosyaya kaydedildi: '+n._fileName,id);
      return;
    }catch(e){
      setSavePillState('saving','⚠ Orijinal dosyaya yazılamadı');
      if(manual) alert('Harici dosya kaydedilemedi: '+e.message);
      return;
    }
  }
  if(n._fileHandle&&typeof n._fileHandle.createWritable==='function'){
    try{
      setSavePillState('saving','● Orijinal dosyaya yazılıyor…');
      const w=await n._fileHandle.createWritable();
      await w.write(md);
      await w.close();
      setSavePillState('saved','✓ Orijinal dosyaya kaydedildi');
      if(manual) toast('💾 Orijinal harici dosyaya kaydedildi: '+n._fileName,id);
      return;
    }catch(e){
      setSavePillState('saving','⚠ Orijinal dosyaya yazılamadı');
      if(manual) alert('Harici dosya kaydedilemedi: '+e.message);
      return;
    }
  }
  setSavePillState('saved','● Geçici (Kasaya kaydedilmez)');
  if(manual) downloadExternalMd(id);
}
function downloadExternalMd(id){
  const n=noteCache[id];
  if(!n) return;
  const blob=new Blob([n.content||''],{type:'text/markdown;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=n._fileName||'harici.md';
  document.body.appendChild(a);
  a.click();
  setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },500);
  toast('⬇ İndirildi (kasaya eklenmedi): '+a.download,id);
}

function scheduleRawMdAutoSave(id){
  setSavePillState('saving','● Kaydediliyor…');
  if(notionState.saveTimer) clearTimeout(notionState.saveTimer);
  notionState.saveTimer=setTimeout(()=>{
    const ed=$('#mdEd');
    if(!ed||!noteCache[id]) return;
    if(isExtNoteId(id)){ saveExternalMd(id,ed.value,false); return; }
    const rel=id.slice(5);
    noteCache[id].content=ed.value;
  invalidateNoteDomCache(id);
    api('/api/note',{rel,content:ed.value}).then(saved=>{
      const prevScope=JSON.stringify(rootDocSpacesList(pages[id]||noteCache[id]));
      noteCache[id]=saved;
      setSavePillState('saved','✓ Kaydedildi');
      updateRightProps();
      if(!rel.includes('/')&&JSON.stringify(rootDocSpacesList(saved))!==prevScope){ loadVault(); }
    }).catch(()=>{ setSavePillState('saving','⚠ Kayıt hatası'); });
  },700);
}

async function flushNotionSave(noteId,manual=false){
  const id=noteId||notionState.noteId;
  if(!id||!String(id).startsWith('note:')) return;
  if(manual&&notionState.locked&&!notionState.saveTimer&&id===notionState.noteId){
    toast('🔒 Sayfa kilitli (Değişiklik yok)',id);
    return;
  }
  if(notionState.saveTimer){ clearTimeout(notionState.saveTimer); notionState.saveTimer=null; }
  const rel=id.slice(5);
  let md='';
  if(editMode&&$('#mdEd')){
    md=$('#mdEd').value;
  }else{
    syncAllNotionBlocksFromDOM();
    md=serializeNoteBlocks(notionState.blocks);
  }
  if(isExtNoteId(id)){
    await saveExternalMd(id,md,manual);
    renderNotionMinimap();
    return;
  }
  if(noteCache[id]) noteCache[id].content=md;
  invalidateNoteDomCache(id);
  setSavePillState('saving','● Kaydediliyor…');
  try{
    const prevScope=JSON.stringify(rootDocSpacesList(pages[id]||noteCache[id]));
    const saved=await api('/api/note',{rel,content:md});
    noteCache[id]=saved;
  invalidateNoteDomCache(id);
    setSavePillState('saved','✓ Kaydedildi');
    updateRightProps();
    renderNotionMinimap();
    if(!rel.includes('/')&&JSON.stringify(rootDocSpacesList(saved))!==prevScope){ loadVault(); }
    if(manual) toast('💾 Not diske kaydedildi: '+rel, id);
  }catch(e){
    setSavePillState('saving','⚠ Kaydedilemedi');
    if(manual) alert('Kaydetme hatası: '+e.message);
  }
}

function renderSingleBlockInnerHTML(b,idx,olSeq){
  const ce=notionState.locked?'false':'true';
  const base=notionState.baseDir;
  const gutter=`<div class="nblock-gutter" contenteditable="false">
    <button class="ng-btn" type="button" onclick="openSlashForBlock(${idx},event)" title="Altına yeni blok ekle (veya '/' yaz)">＋</button>
    <button class="ng-btn drag" type="button" draggable="true" ondragstart="onNotionBlockDragStart(event,${idx})" onclick="openBlockActionMenu(${idx},event)" title="Sürükle: Taşı · Tıkla: Blok Menüsü (Dönüştür, Çoğalt, Sil)">⋮⋮</button>
  </div>`;

  if(b.type==='h1'){
    return `${gutter}<div class="n-ed" contenteditable="${ce}" data-ph="Ana Başlık 1…">${inlineMdToEditableHtml(b.text,base)}</div>`;
  }
  if(b.type==='h2'){
    return `${gutter}<div class="n-ed" contenteditable="${ce}" data-ph="Bölüm Başlığı 2…">${inlineMdToEditableHtml(b.text,base)}</div>`;
  }
  if(b.type==='h3'){
    return `${gutter}<div class="n-ed" contenteditable="${ce}" data-ph="Alt Başlık 3…">${inlineMdToEditableHtml(b.text,base)}</div>`;
  }
  if(b.type==='p'){
    return `${gutter}<div class="n-ed" contenteditable="${ce}" data-ph="Not yazmaya başla veya komutlar için '/' tuşuna bas…">${inlineMdToEditableHtml(b.text,base)}</div>`;
  }
  if(b.type==='ul'){
    return `${gutter}<span class="n-bullet" contenteditable="false">•</span><div class="n-ed" contenteditable="${ce}" data-ph="Liste maddesi…">${inlineMdToEditableHtml(b.text,base)}</div>`;
  }
  if(b.type==='ol'){
    return `${gutter}<span class="n-ol-num" contenteditable="false">${olSeq}.</span><div class="n-ed" contenteditable="${ce}" data-ph="Sıralı madde…">${inlineMdToEditableHtml(b.text,base)}</div>`;
  }
  if(b.type==='todo'){
    return `${gutter}<input type="checkbox" class="n-todo-chk" ${b.checked?'checked':''} ${notionState.locked?'disabled':''} onchange="toggleNotionTodo(${idx},this.checked)"><div class="n-ed" contenteditable="${ce}" data-ph="Yapılacak görev…">${inlineMdToEditableHtml(b.text,base)}</div>`;
  }
  if(b.type==='hr'){
    return `${gutter}<hr style="margin:12px 0;border:0;border-top:1px solid var(--line)">`;
  }
  if(b.type==='quote'){
    return `${gutter}<blockquote><div class="n-ed" contenteditable="${ce}" data-ph="Alıntı metni…">${inlineMdToEditableHtml(b.text,base)}</div></blockquote>`;
  }
  if(b.type==='callout'){
    const meta=CALLOUT_TYPES[b.kind]||CALLOUT_TYPES.NOTE;
    const linesHtml=(b.lines&&b.lines.length?b.lines:['']).map((ln,lIdx)=>
      `<div class="n-callout-line" contenteditable="${ce}" data-lidx="${lIdx}" data-ph="Bilgi satırı ekle…">${inlineMdToEditableHtml(ln,base)}</div>`
    ).join('');
    return `${gutter}<div class="n-callout" data-kind="${b.kind||'NOTE'}">
      <div class="n-callout-head">
        <button type="button" class="n-callout-ic" onclick="cycleCalloutKind(${idx})" title="Kutu türünü değiştir (Bilgi / Önemli / Uyarı / İpucu)">${meta.icon}</button>
        <span class="n-callout-badge" onclick="cycleCalloutKind(${idx})" title="Tıkla: Türü değiştir">${meta.label}</span>
        <div class="n-callout-title" contenteditable="${ce}" data-ph="Kutu başlığı…">${inlineMdToEditableHtml(b.title,base)}</div>
      </div>
      <div class="n-callout-body">${linesHtml}</div>
    </div>`;
  }
  if(b.type==='math'){
    const isOpen=notionState.openEditorSet.has(b.id);
    const syms=['\\frac{a}{b}','\\frac{d^2 y}{dx^2}','\\frac{\\partial u}{\\partial x}','\\sqrt{x}','\\int_{a}^{b}','\\sum_{n=1}^{\\infty}','\\implies','\\alpha','\\theta','\\omega'];
    return `${gutter}<div class="n-math-block ${b.indent?'ind-1':''}" onclick="toggleBlockSubEditor('${b.id}',event)">
      <span class="n-mb-hint">∑ LaTeX Denklemini Düzenle</span>
      <div class="n-math-render" id="mrend_${b.id}">${renderKatexSafe(b.tex,true)}</div>
      <div class="n-block-editor ${isOpen?'open':''}" id="bed_${b.id}" onclick="event.stopPropagation()">
        <div class="n-math-syms">
          ${syms.map(s=>`<button type="button" onclick="insertMathSym('${b.id}','${s.replace(/\\/g,'\\\\')}')">$${s.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/,'$1/$2').replace(/\\/g,'')}$</button>`).join('')}
        </div>
        <textarea id="mta_${b.id}" placeholder="LaTeX denklemi yazın (ör. \\frac{d^2y}{dx^2} + y = 0)" oninput="onBlockMathInput(${idx},'${b.id}',this.value)">${escHtml(b.tex)}</textarea>
      </div>
    </div>`;
  }
  if(b.type==='mermaid'){
    const isOpen=notionState.openEditorSet.has(b.id);
    return `${gutter}<div class="cbox" style="margin:8px 0">
      <div class="ctool">
        <span class="clang">◈ Mermaid Diyagramı</span>
        <span class="csep"></span>
        <button type="button" onclick="toggleBlockSubEditor('${b.id}',event)">✎ ${isOpen?'Kapat':'Diyagram Kodu'}</button>
      </div>
      <div class="mermaid" id="merm_${b.id}" style="background:var(--bg);padding:16px;border-radius:10px;border:1px solid var(--line)">${escHtml((b.code||'').trim())}</div>
      <div class="n-block-editor ${isOpen?'open':''}" id="bed_${b.id}" style="background:var(--bg);padding:10px;border:1px solid var(--line);border-top:0;border-radius:0 0 10px 10px">
        <textarea id="mta_${b.id}" style="min-height:110px" oninput="onBlockMermaidInput(${idx},'${b.id}',this.value)">${escHtml(b.code)}</textarea>
      </div>
    </div>`;
  }
  if(b.type==='code'){
    const isOpen=notionState.openEditorSet.has(b.id);
    const key=(b.lang||'c').toLowerCase();
    const lbl=LANG_NAMES[key]||(key?key.toUpperCase():'Kod');
    const esc=escHtml(b.code||'');
    return `${gutter}<div class="cbox" style="margin:8px 0">
      <div class="ctool">
        <span class="clang">${lbl}</span>
        <span class="csep"></span>
        <button type="button" onclick="toggleBlockSubEditor('${b.id}',event)" title="Kodu düzenle">✎ Düzenle</button>
        <button type="button" onclick="copyBlock(this)" title="Kodu kopyala">⧉</button>
        <button type="button" onclick="wrapBlock(this)" title="Satır kaydırma">↵</button>
      </div>
      <pre onclick="if(!notionState.locked)toggleBlockSubEditor('${b.id}',event)"><code id="chl_${b.id}">${hlCode(esc,key)}</code></pre>
      <div class="n-block-editor ${isOpen?'open':''}" id="bed_${b.id}" style="background:var(--bg);padding:10px;border:1px solid var(--line);border-top:0;border-radius:0 0 10px 10px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <span style="font:11px var(--mono);color:var(--mut)">Dil:</span>
          <select class="nb-sel" onchange="onBlockCodeLang(${idx},'${b.id}',this.value)">
            ${['c','cpp','py','matlab','js','bash','spice','vhdl','txt'].map(l=>`<option value="${l}" ${l===key?'selected':''}>${LANG_NAMES[l]||l.toUpperCase()}</option>`).join('')}
          </select>
        </div>
        <textarea id="mta_${b.id}" style="min-height:120px" oninput="onBlockCodeInput(${idx},'${b.id}',this.value)">${escHtml(b.code)}</textarea>
      </div>
    </div>`;
  }
  if(b.type==='sema'){
    return `${gutter}${wrapWindow(`<div class="sema">${semaSvg(b.name)}</div>`,'Devre Şeması · '+b.name,false)}`;
  }
  if(b.type==='embed'){
    return `${gutter}<div>${mdToHtml(b.raw,base)}</div>`;
  }
  if(b.type==='table'){
    const ths=(b.headers||[]).map((h,cIdx)=>`<th><div class="n-table-cell" contenteditable="${ce}" data-r="-1" data-c="${cIdx}">${inlineMdToEditableHtml(h,base)}</div></th>`).join('');
    const trs=(b.rows||[]).map((r,rIdx)=>`<tr>${r.map((cell,cIdx)=>`<td><div class="n-table-cell" contenteditable="${ce}" data-r="${rIdx}" data-c="${cIdx}">${inlineMdToEditableHtml(cell,base)}</div></td>`).join('')}</tr>`).join('');
    return `${gutter}<div class="n-table-wrap">
      <table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>
      <div class="n-table-bar" contenteditable="false">
        <button type="button" class="n-tbtn" onclick="notionTableAddRow(${idx})">＋ Satır Ekle</button>
        <button type="button" class="n-tbtn" onclick="notionTableAddCol(${idx})">＋ Sütun Ekle</button>
        ${(b.rows||[]).length>1?`<button type="button" class="n-tbtn" onclick="notionTableDelRow(${idx})">− Son Satırı Sil</button>`:''}
        ${(b.headers||[]).length>1?`<button type="button" class="n-tbtn" onclick="notionTableDelCol(${idx})">− Son Sütunu Sil</button>`:''}
      </div>
    </div>`;
  }
  return `${gutter}<div class="n-ed" contenteditable="${ce}">${inlineMdToEditableHtml(b.text||'',base)}</div>`;
}

function blockClassFor(b){
  if(b.type==='h1') return 'nblock nblock-h1';
  if(b.type==='h2') return 'nblock nblock-h2';
  if(b.type==='h3') return 'nblock nblock-h3';
  if(b.type==='p') return 'nblock nblock-p';
  if(b.type==='ul'||b.type==='ol') return `nblock nblock-list ${b.indent?'ind-1':''}`;
  if(b.type==='todo') return `nblock nblock-list nblock-todo ${b.checked?'done':''} ${b.indent?'ind-1':''}`;
  if(b.type==='quote') return 'nblock nblock-quote';
  return `nblock nblock-${b.type}`;
}

function renderNotionCanvasDOM(focusIdx=null,caretAtEnd=true){
  const view=$('#mdView');
  if(!view) return;
  view.classList.toggle('locked',!!notionState.locked);
  let olSeq=0;
  const html=notionState.blocks.map((b,idx)=>{
    if(b.type==='ol') olSeq=b.indent?1:(olSeq+1);
    else if(!b.indent) olSeq=0;
    return `<div class="${blockClassFor(b)}" data-bidx="${idx}" data-bid="${b.id}" ondragover="onNotionBlockDragOver(event,${idx})" ondragleave="onNotionBlockDragLeave(event)" ondrop="onNotionBlockDrop(event,${idx})">${renderSingleBlockInnerHTML(b,idx,b.num||olSeq)}</div>`;
  }).join('');
  view.innerHTML=html;
  wireNotionCanvasEvents(view);
  renderNotionMinimap();
  if(window.mermaid) runMermaid('#mdView .mermaid');
  if(!_notionUndoApplying&&!_notionLoadingNote&&notionState.noteId){
    notionRecordSnapshot(notionState.noteId,focusIdx!==null?focusIdx:notionFocusBlockIdx());
  }
  if(focusIdx!==null&&focusIdx>=0&&focusIdx<notionState.blocks.length){
    focusNotionBlock(focusIdx,caretAtEnd);
  }
}

function focusNotionBlock(idx,toEnd=true){
  const view=$('#mdView'); if(!view) return;
  const blk=view.querySelector(`.nblock[data-bidx="${idx}"]`);
  if(!blk) return;
  const target=blk.querySelector('.n-ed, .n-callout-title, .n-callout-line, .n-table-cell, textarea');
  if(!target) return;
  target.focus();
  if(target.tagName==='TEXTAREA'){
    const len=target.value.length;
    target.setSelectionRange(toEnd?len:0,toEnd?len:0);
    return;
  }
  const sel=window.getSelection();
  const range=document.createRange();
  range.selectNodeContents(target);
  range.collapse(!toEnd);
  sel.removeAllRanges();
  sel.addRange(range);
}

function getCaretTextOffset(el){
  const sel=window.getSelection();
  if(!sel||!sel.rangeCount) return 0;
  const r=sel.getRangeAt(0);
  const pre=r.cloneRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer,r.startOffset);
  return pre.toString().length;
}

function wireNotionCanvasEvents(view){
  let gutterHideTimer=null;
  let hoveredBlk=null;
  const clearGutterTimer=()=>{ if(gutterHideTimer){ clearTimeout(gutterHideTimer); gutterHideTimer=null; } };
  view.onmouseover=e=>{
    const blk=e.target.closest('.nblock');
    if(!blk||!view.contains(blk)) return;
    clearGutterTimer();
    if(hoveredBlk&&hoveredBlk!==blk) hoveredBlk.classList.remove('gutter-open');
    hoveredBlk=blk;
    blk.classList.add('gutter-open');
  };
  view.onmouseleave=()=>{
    clearGutterTimer();
    gutterHideTimer=setTimeout(()=>{
      if(hoveredBlk){ hoveredBlk.classList.remove('gutter-open'); hoveredBlk=null; }
    },240);
  };
  view.onfocusin=e=>{
    view.querySelectorAll('.nblock.focused').forEach(x=>x.classList.remove('focused'));
    const blk=e.target.closest('.nblock');
    if(blk) blk.classList.add('focused');
  };

  view.oninput=e=>{
    if(notionState.locked) return;
    const t=e.target;
    const blkEl=t.closest('.nblock');
    if(!blkEl) return;
    const idx=Number(blkEl.dataset.bidx);
    const b=notionState.blocks[idx];
    if(!b) return;

    // Check live Markdown auto-shortcuts at start of .n-ed
    if(t.classList.contains('n-ed')){
      const rawTxt=(t.textContent||'').replace(/\u00A0/g,' ');

      // 1) Block-level prefixes (# , ## , ### , - , 1. , [] , > , --- , $$, ```)
      const turnMap=[
        {re:/^#\s(.*)$/,type:'h1'},
        {re:/^##\s(.*)$/,type:'h2'},
        {re:/^###\s(.*)$/,type:'h3'},
        {re:/^[-*]\s\[([ xX])\]\s(.*)$/,type:'todo'},
        {re:/^\[\]\s(.*)$/,type:'todo_empty'},
        {re:/^[-*]\s(.*)$/,type:'ul'},
        {re:/^(\d+)\.\s(.*)$/,type:'ol'},
        {re:/^>\s(.*)$/,type:'quote'},
        {re:/^!note\s(.*)$/i,type:'callout_NOTE'},
        {re:/^!warn\s(.*)$/i,type:'callout_WARNING'},
        {re:/^!imp\s(.*)$/i,type:'callout_IMPORTANT'}
      ];
      for(const rule of turnMap){
        const m=rawTxt.match(rule.re);
        if(m){
          if(rule.type==='todo'){ b.type='todo'; b.checked=m[1].toLowerCase()==='x'; b.text=m[2]; }
          else if(rule.type==='todo_empty'){ b.type='todo'; b.checked=false; b.text=m[1]; }
          else if(rule.type==='ol'){ b.type='ol'; b.num=Number(m[1])||1; b.text=m[2]; }
          else if(rule.type.startsWith('callout_')){
            b.type='callout'; b.kind=rule.type.split('_')[1]; b.title=m[1]||CALLOUT_TYPES[b.kind].title; b.lines=[''];
          }else{
            b.type=rule.type; b.text=m[1];
          }
          renderNotionCanvasDOM(idx,true);
          scheduleNotionAutoSave();
          return;
        }
      }
      if(rawTxt.trim()==='---'){
        b.type='hr'; delete b.text;
        notionState.blocks.splice(idx+1,0,{id:nextBlkId(),type:'p',text:''});
        renderNotionCanvasDOM(idx+1,false);
        scheduleNotionAutoSave();
        return;
      }
      if(rawTxt.trim()==='$$'){
        b.type='math'; b.tex=''; delete b.text;
        notionState.openEditorSet.add(b.id);
        renderNotionCanvasDOM(idx,true);
        scheduleNotionAutoSave();
        return;
      }
      if(/^```\w*\s*$/.test(rawTxt.trim())){
        const lang=rawTxt.trim().slice(3).trim()||'c';
        if(lang==='mermaid'){ b.type='mermaid'; b.code='flowchart LR\n    A["Giriş"] --> B["Çıkış"]'; }
        else { b.type='code'; b.lang=lang; b.code=''; }
        delete b.text;
        notionState.openEditorSet.add(b.id);
        renderNotionCanvasDOM(idx,true);
        scheduleNotionAutoSave();
        return;
      }

      // 2) Live inline $math$ conversion when closing $ is typed
      const inlineMathMatch=rawTxt.match(/\$([^$\n]{1,80})\$\s$/);
      if(inlineMathMatch){
        b.text=editableDomToInlineMd(t);
        renderNotionCanvasDOM(idx,true);
        scheduleNotionAutoSave();
        return;
      }

      // 3) Slash '/' Command Trigger
      const slashM=rawTxt.match(/(?:^|\s)\/([a-zA-Z0-9ğüşöçıİĞÜŞÖÇ_]*)$/);
      if(slashM){
        openSlashMenuAtCaret(idx,slashM[1]||'');
      }else if(notionState.slashOpen&&notionState.slashMode==='slash'){
        closeNotionSlash();
      }
    }

    syncBlockFromDOM(idx);
    scheduleNotionAutoSave();
  };

  view.onkeydown=e=>{
    if(notionState.locked) return;
    const t=e.target;
    const blkEl=t.closest('.nblock');
    if(!blkEl) return;
    const idx=Number(blkEl.dataset.bidx);
    const b=notionState.blocks[idx];
    if(!b) return;

    // Navigate Slash Menu if open
    if(notionState.slashOpen){
      const items=getFilteredSlashItems();
      if(e.key==='ArrowDown'){ e.preventDefault(); notionState.slashSelIdx=(notionState.slashSelIdx+1)%Math.max(1,items.length); renderSlashMenuDOM(); return; }
      if(e.key==='ArrowUp'){ e.preventDefault(); notionState.slashSelIdx=(notionState.slashSelIdx-1+Math.max(1,items.length))%Math.max(1,items.length); renderSlashMenuDOM(); return; }
      if(e.key==='Enter'||e.key==='Tab'){
        if(items[notionState.slashSelIdx]){
          e.preventDefault();
          applySlashCommand(items[notionState.slashSelIdx].id);
          return;
        }
      }
      if(e.key==='Escape'){ e.preventDefault(); closeNotionSlash(); return; }
    }

    // Inside Callout lines
    if(t.classList.contains('n-callout-line')||t.classList.contains('n-callout-title')){
      if(e.key==='Enter'&&!e.shiftKey){
        e.preventDefault();
        syncBlockFromDOM(idx);
        const lIdx=t.classList.contains('n-callout-title')?-1:Number(t.dataset.lidx||0);
        if(!b.lines) b.lines=[''];
        b.lines.splice(lIdx+1,0,'');
        renderNotionCanvasDOM();
        const newLine=$('#mdView')?.querySelector(`.nblock[data-bidx="${idx}"] .n-callout-line[data-lidx="${lIdx+1}"]`);
        if(newLine) newLine.focus();
        scheduleNotionAutoSave();
        return;
      }
      if(e.key==='Backspace'&&t.classList.contains('n-callout-line')&&!(t.textContent||'').trim()){
        const lIdx=Number(t.dataset.lidx||0);
        if((b.lines||[]).length>1){
          e.preventDefault();
          syncBlockFromDOM(idx);
          b.lines.splice(lIdx,1);
          renderNotionCanvasDOM();
          const prevLine=$('#mdView')?.querySelector(`.nblock[data-bidx="${idx}"] .n-callout-line[data-lidx="${Math.max(0,lIdx-1)}"]`);
          if(prevLine) prevLine.focus();
          scheduleNotionAutoSave();
          return;
        }
      }
      return;
    }

    // Inside Table cells
    if(t.classList.contains('n-table-cell')){
      if(e.key==='Tab'){
        e.preventDefault();
        const cells=[...blkEl.querySelectorAll('.n-table-cell')];
        const curPos=cells.indexOf(t);
        const nextPos=e.shiftKey?curPos-1:curPos+1;
        if(cells[nextPos]) cells[nextPos].focus();
        else if(!e.shiftKey) notionTableAddRow(idx);
        return;
      }
      return;
    }

    if(!t.classList.contains('n-ed')) return;

    // Tab / Shift+Tab indentation for lists & todos
    if(e.key==='Tab'&&['ul','ol','todo'].includes(b.type)){
      e.preventDefault();
      syncBlockFromDOM(idx);
      b.indent=e.shiftKey?0:1;
      renderNotionCanvasDOM(idx,true);
      scheduleNotionAutoSave();
      return;
    }

    // Enter key inside text blocks
    if(e.key==='Enter'&&!e.shiftKey){
      e.preventDefault();
      syncBlockFromDOM(idx);
      const rawTxt=(t.textContent||'').trim();
      // Empty list/todo/quote -> convert to normal paragraph
      if(!rawTxt&&['ul','ol','todo','quote'].includes(b.type)){
        b.type='p'; b.indent=0;
        renderNotionCanvasDOM(idx,false);
        scheduleNotionAutoSave();
        return;
      }
      const nextType=['ul','ol','todo'].includes(b.type)?b.type:'p';
      const nextBlk={id:nextBlkId(),type:nextType,text:'',indent:b.indent||0};
      if(nextType==='todo') nextBlk.checked=false;
      notionState.blocks.splice(idx+1,0,nextBlk);
      renderNotionCanvasDOM(idx+1,false);
      scheduleNotionAutoSave();
      return;
    }

    // Backspace at start of block
    if(e.key==='Backspace'){
      const offset=getCaretTextOffset(t);
      const rawTxt=(t.textContent||'').trim();
      if(offset===0){
        if(['h1','h2','h3','ul','ol','todo','quote'].includes(b.type)){
          e.preventDefault();
          syncBlockFromDOM(idx);
          b.type='p'; b.indent=0;
          renderNotionCanvasDOM(idx,false);
          scheduleNotionAutoSave();
          return;
        }
        if(!rawTxt&&notionState.blocks.length>1){
          e.preventDefault();
          notionState.blocks.splice(idx,1);
          renderNotionCanvasDOM(Math.max(0,idx-1),true);
          scheduleNotionAutoSave();
          return;
        }
      }
    }

    // Up / Down arrow between blocks
    if(e.key==='ArrowUp'&&getCaretTextOffset(t)===0&&idx>0){
      e.preventDefault();
      focusNotionBlock(idx-1,true);
    }else if(e.key==='ArrowDown'&&getCaretTextOffset(t)>=(t.textContent||'').length&&idx<notionState.blocks.length-1){
      e.preventDefault();
      focusNotionBlock(idx+1,false);
    }
  };
}

/* ---------- Block Actions, Callout Cycling, Todo & Table Helpers ---------- */
async function toggleNotionLock(id){
  if(notionState.locked){
    unlockedNotes.add(id);
  invalidateNoteDomCache(id);
    notionState.locked=false;
    renderMain();
    toast('🔓 Doğrudan Notion düzenleme açıldı',id);
  }else{
    unlockedNotes.delete(id);
    notionState.locked=true;
    if(editMode){
      await saveActiveNote(id);
      toast('🔒 Değişiklikler kaydedildi ve sayfa kilitlendi',id);
      return;
    }
    renderMain();
    toast('🔒 Sayfa kilitlendi (Salt okunur mod)',id);
  }
}

function toggleNotionTodo(idx,checked){
  if(notionState.locked) return;
  const b=notionState.blocks[idx];
  if(!b) return;
  b.checked=!!checked;
  const blkEl=$('#mdView')?.querySelector(`.nblock[data-bidx="${idx}"]`);
  if(blkEl) blkEl.classList.toggle('done',!!checked);
  scheduleNotionAutoSave();
}

function cycleCalloutKind(idx){
  if(notionState.locked) return;
  syncBlockFromDOM(idx);
  const b=notionState.blocks[idx];
  if(!b||b.type!=='callout') return;
  const cur=CALLOUT_KEYS.indexOf(b.kind||'NOTE');
  b.kind=CALLOUT_KEYS[(cur+1)%CALLOUT_KEYS.length];
  renderNotionCanvasDOM(idx,true);
  scheduleNotionAutoSave();
}

function toggleBlockSubEditor(bid,ev){
  if(ev) ev.stopPropagation();
  if(notionState.locked) return;
  if(notionState.openEditorSet.has(bid)) notionState.openEditorSet.delete(bid);
  else notionState.openEditorSet.add(bid);
  const box=document.getElementById('bed_'+bid);
  if(box){
    box.classList.toggle('open',notionState.openEditorSet.has(bid));
    const ta=document.getElementById('mta_'+bid);
    if(ta&&notionState.openEditorSet.has(bid)) ta.focus();
  }
}

function onBlockMathInput(idx,bid,val){
  const b=notionState.blocks[idx]; if(!b) return;
  b.tex=val;
  const r=document.getElementById('mrend_'+bid);
  if(r) r.innerHTML=renderKatexSafe(val,true);
  scheduleNotionAutoSave();
}

function insertMathSym(bid,sym){
  const ta=document.getElementById('mta_'+bid);
  if(!ta) return;
  const s=ta.selectionStart||0, e=ta.selectionEnd||0;
  ta.setRangeText(sym,s,e,'end');
  ta.dispatchEvent(new Event('input'));
  ta.focus();
}

let _mermaidTimer=null;
function onBlockMermaidInput(idx,bid,val){
  const b=notionState.blocks[idx]; if(!b) return;
  b.code=val;
  scheduleNotionAutoSave();
  if(_mermaidTimer) clearTimeout(_mermaidTimer);
  _mermaidTimer=setTimeout(()=>{
    const host=document.getElementById('merm_'+bid);
    if(host&&window.mermaid){
      host.removeAttribute('data-processed');
      host.textContent=val.trim();
      runMermaid('#merm_'+bid);
    }
  },350);
}

function onBlockCodeInput(idx,bid,val){
  const b=notionState.blocks[idx]; if(!b) return;
  b.code=val;
  const chl=document.getElementById('chl_'+bid);
  if(chl) chl.innerHTML=hlCode(escHtml(val),b.lang||'c');
  scheduleNotionAutoSave();
}

function onBlockCodeLang(idx,bid,lang){
  const b=notionState.blocks[idx]; if(!b) return;
  b.lang=lang;
  renderNotionCanvasDOM();
  scheduleNotionAutoSave();
}

function notionTableAddRow(idx){
  syncBlockFromDOM(idx);
  const b=notionState.blocks[idx]; if(!b||b.type!=='table') return;
  b.rows.push((b.headers||['']).map(()=>''));
  renderNotionCanvasDOM();
  const lastCell=$('#mdView')?.querySelector(`.nblock[data-bidx="${idx}"] tbody tr:last-child .n-table-cell`);
  if(lastCell) lastCell.focus();
  scheduleNotionAutoSave();
}

function notionTableAddCol(idx){
  syncBlockFromDOM(idx);
  const b=notionState.blocks[idx]; if(!b||b.type!=='table') return;
  b.headers.push('Yeni Sütun');
  if(b.aligns) b.aligns.push(':---');
  b.rows.forEach(r=>r.push(''));
  renderNotionCanvasDOM();
  scheduleNotionAutoSave();
}

function notionTableDelRow(idx){
  syncBlockFromDOM(idx);
  const b=notionState.blocks[idx]; if(!b||b.type!=='table'||b.rows.length<=1) return;
  b.rows.pop();
  renderNotionCanvasDOM();
  scheduleNotionAutoSave();
}

function notionTableDelCol(idx){
  syncBlockFromDOM(idx);
  const b=notionState.blocks[idx]; if(!b||b.type!=='table'||b.headers.length<=1) return;
  b.headers.pop();
  if(b.aligns) b.aligns.pop();
  b.rows.forEach(r=>r.pop());
  renderNotionCanvasDOM();
  scheduleNotionAutoSave();
}

function notionAppendBottomBlock(){
  if(notionState.locked) return;
  syncAllNotionBlocksFromDOM();
  notionState.blocks.push({id:nextBlkId(),type:'p',text:''});
  renderNotionCanvasDOM(notionState.blocks.length-1,false);
  scheduleNotionAutoSave();
}

/* ---------- Drag & Drop Block Reordering ---------- */
function onNotionBlockDragStart(ev,idx){
  syncAllNotionBlocksFromDOM();
  notionState.dragIdx=idx;
  ev.dataTransfer.effectAllowed='move';
  ev.dataTransfer.setData('text/plain',String(idx));
}
function onNotionBlockDragOver(ev,idx){
  if(notionState.dragIdx===null||notionState.dragIdx===idx) return;
  ev.preventDefault();
  const blk=ev.currentTarget;
  const rect=blk.getBoundingClientRect();
  const topHalf=(ev.clientY-rect.top)<rect.height/2;
  blk.classList.toggle('drag-over-top',topHalf);
  blk.classList.toggle('drag-over-bot',!topHalf);
}
function onNotionBlockDragLeave(ev){
  ev.currentTarget.classList.remove('drag-over-top','drag-over-bot');
}
function onNotionBlockDrop(ev,targetIdx){
  ev.currentTarget.classList.remove('drag-over-top','drag-over-bot');
  const from=notionState.dragIdx;
  notionState.dragIdx=null;
  if(from===null||from===targetIdx) return;
  ev.preventDefault();
  const rect=ev.currentTarget.getBoundingClientRect();
  const after=(ev.clientY-rect.top)>=rect.height/2;
  const [moved]=notionState.blocks.splice(from,1);
  let dest=targetIdx+(after?1:0);
  if(from<dest) dest--;
  notionState.blocks.splice(Math.max(0,dest),0,moved);
  renderNotionCanvasDOM(Math.max(0,dest),true);
  scheduleNotionAutoSave();
}

/* ---------- Floating Overlays: Slash Menu, Bubble Toolbar & Inline Math Popover ---------- */
function ensureNotionOverlays(){
  if(!$('#notionSlashMenu')){
    const sm=document.createElement('div');
    sm.id='notionSlashMenu';
    sm.className='notion-slash';
    document.body.appendChild(sm);
  }
  if(!$('#notionBubble')){
    const bb=document.createElement('div');
    bb.id='notionBubble';
    bb.className='notion-bubble';
    bb.onmousedown=e=>e.preventDefault(); // Keep text selection active!
    bb.innerHTML=`
      <select class="nb-sel" id="nbTurnSel" onchange="notionBubbleTurnInto(this.value)" title="Bloğu dönüştür">
        <option value="">Dönüştür…</option>
        <option value="p">¶ Metin</option>
        <option value="h1">H1 Başlık 1</option>
        <option value="h2">H2 Başlık 2</option>
        <option value="h3">H3 Başlık 3</option>
        <option value="ul">• Madde Listesi</option>
        <option value="ol">1. Numaralı Liste</option>
        <option value="todo">☑ Yapılacaklar</option>
        <option value="callout_NOTE">📘 Bilgi Kutusu</option>
        <option value="callout_IMPORTANT">🔥 Önemli Kutusu</option>
        <option value="callout_WARNING">⚠️ Uyarı Kutusu</option>
        <option value="quote">❝ Alıntı</option>
      </select>
      <span class="nb-sep"></span>
      <button type="button" class="nb-btn" onclick="notionFormat('bold')" title="Kalın (Ctrl+B)"><b>B</b></button>
      <button type="button" class="nb-btn" onclick="notionFormat('italic')" title="İtalik (Ctrl+I)"><i>I</i></button>
      <button type="button" class="nb-btn" onclick="notionFormat('underline')" title="Altı Çizili (Ctrl+U)"><u>U</u></button>
      <button type="button" class="nb-btn" onclick="notionFormat('strikeThrough')" title="Üstü Çizili"><s>S</s></button>
      <button type="button" class="nb-btn" onclick="notionWrapSelection('code')" title="Satır İçi Kod (Ctrl+E)">&lt;/&gt;</button>
      <button type="button" class="nb-btn" onclick="notionWrapSelection('mark')" title="Fosforlu Vurgula">🖍</button>
      <button type="button" class="nb-btn" onclick="notionWrapSelection('math')" title="Seçili ifadeyi LaTeX Matematik Formülüne ($...$) çevir">∑ Formül</button>
      <span class="nb-sep"></span>
      <button type="button" class="nb-btn" style="color:var(--cu)" onclick="notionAskAiSelection()" title="Seçili kısmı AI ile açıkla veya soru çöz">✨ AI</button>
    `;
    document.body.appendChild(bb);
  }
  if(!$('#notionMathPop')){
    const mp=document.createElement('div');
    mp.id='notionMathPop';
    mp.className='notion-math-pop';
    mp.innerHTML=`
      <div style="display:flex;align-items:center;justify-content:space-between;font:600 11px var(--mono);color:var(--cu)">
        <span>∑ Satır İçi LaTeX Formül Düzenleyici</span>
        <button type="button" class="nb-btn" onclick="closeInlineMathPop()" style="height:20px">✕</button>
      </div>
      <input type="text" class="nmp-in" id="nmpInput" placeholder="Örn: \\frac{d^2y}{dx^2} + 2y = 0" oninput="onInlineMathPopInput(this.value)" onkeydown="if(event.key==='Enter'||event.key==='Escape'){event.preventDefault();closeInlineMathPop();}">
      <div class="n-math-syms">
        ${['\\frac{a}{b}','x^{2}','y_{n}','\\sqrt{x}','\\partial','\\int','\\implies','\\neq','\\leq','\\geq','\\infty'].map(s=>`<button type="button" onclick="insertInlinePopSym('${s.replace(/\\/g,'\\\\')}')">${s.replace(/\\/g,'')}</button>`).join('')}
      </div>
      <div class="nmp-prev" id="nmpPrev"></div>
    `;
    document.body.appendChild(mp);
  }
}

function getFilteredSlashItems(){
  const q=(notionState.slashFilter||'').toLowerCase().trim();
  if(!q) return NOTION_SLASH_ITEMS;
  return NOTION_SLASH_ITEMS.filter(it=>
    it.t.toLowerCase().includes(q)||it.d.toLowerCase().includes(q)||it.kw.includes(q)||it.id.toLowerCase().includes(q)
  );
}

function renderSlashMenuDOM(){
  const sm=$('#notionSlashMenu'); if(!sm) return;
  const items=getFilteredSlashItems();
  if(!items.length){
    sm.innerHTML=`<div style="padding:12px;color:var(--mut);font-size:12px;text-align:center">Komut bulunamadı: "/${escHtml(notionState.slashFilter)}"</div>`;
    return;
  }
  let curCat='';
  let html='';
  items.forEach((it,idx)=>{
    if(it.cat!==curCat){
      curCat=it.cat;
      html+=`<div class="ns-head"><span>${curCat}</span>${idx===0?'<span>↑↓ Seç · Enter</span>':''}</div>`;
    }
    html+=`<div class="ns-item ${idx===notionState.slashSelIdx?'act':''}" onmousedown="event.preventDefault();applySlashCommand('${it.id}')">
      <div class="ns-ic">${it.ic}</div>
      <div class="ns-info"><div class="ns-title">${it.t}</div><div class="ns-desc">${it.d}</div></div>
      <span class="ns-kbd">${it.kbd}</span>
    </div>`;
  });
  sm.innerHTML=html;
  const actEl=sm.querySelector('.ns-item.act');
  if(actEl) actEl.scrollIntoView({block:'nearest'});
}

function positionPopupNearRect(el,rect,w=310,h=340){
  const x=Math.max(16,Math.min(window.innerWidth-w-16,rect.left));
  const spaceBelow=window.innerHeight-rect.bottom;
  const y=spaceBelow>h||spaceBelow>rect.top
    ?Math.min(window.innerHeight-h-12,rect.bottom+6)
    :Math.max(12,rect.top-h-6);
  el.style.left=x+'px';
  el.style.top=y+'px';
}

function openSlashMenuAtCaret(idx,filterStr=''){
  ensureNotionOverlays();
  notionState.slashOpen=true;
  notionState.slashMode='slash';
  notionState.slashBlockIdx=idx;
  notionState.slashFilter=filterStr;
  notionState.slashSelIdx=0;
  const sm=$('#notionSlashMenu');
  renderSlashMenuDOM();
  sm.classList.add('show');
  const sel=window.getSelection();
  if(sel&&sel.rangeCount){
    const r=sel.getRangeAt(0).getBoundingClientRect();
    if(r.width||r.height){ positionPopupNearRect(sm,r); return; }
  }
  const blk=$('#mdView')?.querySelector(`.nblock[data-bidx="${idx}"]`);
  if(blk) positionPopupNearRect(sm,blk.getBoundingClientRect());
}

function openSlashForBlock(idx,ev){
  if(ev) ev.stopPropagation();
  syncAllNotionBlocksFromDOM();
  notionState.blocks.splice(idx+1,0,{id:nextBlkId(),type:'p',text:''});
  renderNotionCanvasDOM(idx+1,false);
  const blk=$('#mdView')?.querySelector(`.nblock[data-bidx="${idx+1}"]`);
  ensureNotionOverlays();
  notionState.slashOpen=true;
  notionState.slashMode='gutter';
  notionState.slashBlockIdx=idx+1;
  notionState.slashFilter='';
  notionState.slashSelIdx=0;
  const sm=$('#notionSlashMenu');
  renderSlashMenuDOM();
  sm.classList.add('show');
  if(blk) positionPopupNearRect(sm,blk.getBoundingClientRect());
}

function openSlashFromTop(id){
  if(notionState.locked){ toast('🔒 Düzenleme kilitli — önce "🔒 Kilitli" butonuna tıklayın',id); return; }
  if(editMode) toggleEditNote(id);
  openSlashForBlock(notionState.blocks.length-1);
}

function openBlockActionMenu(idx,ev){
  if(ev) ev.stopPropagation();
  syncAllNotionBlocksFromDOM();
  ensureNotionOverlays();
  notionState.slashOpen=true;
  notionState.slashMode='menu';
  notionState.slashBlockIdx=idx;
  const sm=$('#notionSlashMenu');
  sm.innerHTML=`
    <div class="ns-head"><span>Blok İşlemleri (#${idx+1})</span></div>
    <div class="ns-item" onmousedown="event.preventDefault();blockMenuAction(${idx},'dup')"><div class="ns-ic">⧉</div><div class="ns-info"><div class="ns-title">Bloğu Çoğalt</div><div class="ns-desc">Aynı bloğun kopyasını altına ekle</div></div></div>
    <div class="ns-item" onmousedown="event.preventDefault();blockMenuAction(${idx},'up')"><div class="ns-ic">↑</div><div class="ns-info"><div class="ns-title">Yukarı Taşı</div><div class="ns-desc">Bloğu bir üst sıraya al</div></div></div>
    <div class="ns-item" onmousedown="event.preventDefault();blockMenuAction(${idx},'down')"><div class="ns-ic">↓</div><div class="ns-info"><div class="ns-title">Aşağı Taşı</div><div class="ns-desc">Bloğu bir alt sıraya al</div></div></div>
    <div class="ns-item" onmousedown="event.preventDefault();blockMenuAction(${idx},'ai')"><div class="ns-ic">✨</div><div class="ns-info"><div class="ns-title">AI ile Açıkla & Genişlet</div><div class="ns-desc">Bu bloğu sağdaki AI asistanına gönder</div></div></div>
    <div class="ns-item" onmousedown="event.preventDefault();blockMenuAction(${idx},'del')"><div class="ns-ic" style="color:var(--bad)">🗑</div><div class="ns-info"><div class="ns-title" style="color:var(--bad)">Bloğu Sil</div><div class="ns-desc">Bu bloğu sayfadan kaldır</div></div></div>
    <div class="ns-head" style="margin-top:4px"><span>Başka Bloğa Dönüştür</span></div>
    ${NOTION_SLASH_ITEMS.slice(0,12).map(it=>`<div class="ns-item" onmousedown="event.preventDefault();applySlashCommand('${it.id}',true)"><div class="ns-ic">${it.ic}</div><div class="ns-info"><div class="ns-title">${it.t}</div></div></div>`).join('')}
  `;
  sm.classList.add('show');
  if(ev&&ev.currentTarget) positionPopupNearRect(sm,ev.currentTarget.getBoundingClientRect());
}

function blockMenuAction(idx,act){
  closeNotionSlash();
  const b=notionState.blocks[idx]; if(!b) return;
  if(act==='dup'){
    const clone=JSON.parse(JSON.stringify(b));
    clone.id=nextBlkId();
    notionState.blocks.splice(idx+1,0,clone);
    renderNotionCanvasDOM(idx+1,true);
  }else if(act==='up'&&idx>0){
    const [it]=notionState.blocks.splice(idx,1);
    notionState.blocks.splice(idx-1,0,it);
    renderNotionCanvasDOM(idx-1,true);
  }else if(act==='down'&&idx<notionState.blocks.length-1){
    const [it]=notionState.blocks.splice(idx,1);
    notionState.blocks.splice(idx+1,0,it);
    renderNotionCanvasDOM(idx+1,true);
  }else if(act==='del'){
    if(notionState.blocks.length<=1){ notionState.blocks=[{id:nextBlkId(),type:'p',text:''}]; }
    else notionState.blocks.splice(idx,1);
    renderNotionCanvasDOM(Math.max(0,idx-1),true);
  }else if(act==='ai'){
    const md=serializeNoteBlocks([b],'').trim();
    rtab('ai');
    aiSend('side_ai',`Notumdaki şu bloğu detaylıca açıkla ve sınav düzeyinde bir örnek ekle:\n\n${md}`);
    return;
  }
  scheduleNotionAutoSave();
}

function closeNotionSlash(){
  notionState.slashOpen=false;
  const sm=$('#notionSlashMenu');
  if(sm) sm.classList.remove('show');
}

function applySlashCommand(cmdId,keepText=false){
  const idx=notionState.slashBlockIdx;
  closeNotionSlash();
  if(idx<0||idx>=notionState.blocks.length) return;
  syncAllNotionBlocksFromDOM();
  const b=notionState.blocks[idx];
  // Strip trailing /filter if triggered by typing '/'
  let cleanText=b.text||'';
  if(!keepText&&notionState.slashMode==='slash'){
    cleanText=cleanText.replace(/(?:^|\s)\/[a-zA-Z0-9ğüşöçıİĞÜŞÖÇ_]*$/,'').trim();
  }
  if(cmdId==='upload'){
    triggerAssetUpload(notionState.noteId);
    return;
  }
  if(cmdId==='ai_expand'){
    rtab('ai');
    aiSend('side_ai',`Açık olan "${pg(notionState.noteId).t}" notu için bu bölüme uygun çözümlü bir sınav sorusu ve özet tablo hazırla.`);
    return;
  }
  const replaceOrInsert=(newBlk)=>{
    if(cleanText&&!keepText){
      b.text=cleanText;
      notionState.blocks.splice(idx+1,0,newBlk);
      return idx+1;
    }else{
      const keepContent=cleanText||b.title||(b.lines&&b.lines.join(' '))||'';
      Object.keys(b).forEach(k=>{if(k!=='id')delete b[k];});
      Object.assign(b,newBlk);
      if(keepText&&keepContent&&['p','h1','h2','h3','ul','ol','todo','quote'].includes(b.type)) b.text=keepContent;
      return idx;
    }
  };

  let targetIdx=idx;
  if(['p','h1','h2','h3','ul','ol','quote'].includes(cmdId)){
    targetIdx=replaceOrInsert({type:cmdId,text:keepText?cleanText:''});
  }else if(cmdId==='todo'){
    targetIdx=replaceOrInsert({type:'todo',checked:false,text:keepText?cleanText:''});
  }else if(cmdId.startsWith('callout_')){
    const kind=cmdId.split('_')[1];
    targetIdx=replaceOrInsert({type:'callout',kind,title:CALLOUT_TYPES[kind].title,lines:[keepText&&cleanText?cleanText:'']});
  }else if(cmdId==='math'){
    targetIdx=replaceOrInsert({type:'math',tex:'\\frac{d^2 y}{dx^2} + \\omega_0^2 y = 0'});
    notionState.openEditorSet.add(notionState.blocks[targetIdx].id);
  }else if(cmdId==='table'){
    targetIdx=replaceOrInsert({type:'table',headers:['Kavram / Parametre','Formül & Sembol','Birim / Açıklama'],aligns:[':---',':---:',':---'],rows:[['','',''],['','','']]});
  }else if(cmdId==='mermaid'){
    targetIdx=replaceOrInsert({type:'mermaid',code:'flowchart LR\n    G["Giriş X(s)"] --> H["Sistem H(s)"] --> Y["Çıkış Y(s)"]'});
    notionState.openEditorSet.add(notionState.blocks[targetIdx].id);
  }else if(cmdId==='code'){
    targetIdx=replaceOrInsert({type:'code',lang:'c',code:'// STM32 / Mühendislik Kodu\nvoid EXTI0_IRQHandler(void) {\n    EXTI->PR |= (1U << 0);\n}'});
    notionState.openEditorSet.add(notionState.blocks[targetIdx].id);
  }else if(cmdId==='hr'){
    targetIdx=replaceOrInsert({type:'hr'});
    notionState.blocks.splice(targetIdx+1,0,{id:nextBlkId(),type:'p',text:''});
    targetIdx++;
  }
  renderNotionCanvasDOM(targetIdx,true);
  scheduleNotionAutoSave();
}

/* ---------- Bubble Toolbar & Inline Formatting ---------- */
let _selBubbleRaf=0;
document.addEventListener('selectionchange',()=>{
  const bb=$('#notionBubble'); if(!bb) return;
  if(notionState.locked||editMode){ bb.classList.remove('show'); return; }
  const sel=window.getSelection();
  if(!sel||sel.isCollapsed){ bb.classList.remove('show'); return; }
  if(_selBubbleRaf) return;
  _selBubbleRaf=requestAnimationFrame(()=>{
    _selBubbleRaf=0;
    const s=window.getSelection();
    if(!s||s.isCollapsed||!s.toString().trim()){ bb.classList.remove('show'); return; }
    const anchor=s.anchorNode?(s.anchorNode.nodeType===1?s.anchorNode:s.anchorNode.parentElement):null;
    if(!anchor||!anchor.closest||!anchor.closest('#mdView')){ bb.classList.remove('show'); return; }
    const r=s.getRangeAt(0).getBoundingClientRect();
    if(!r.width&&!r.height){ bb.classList.remove('show'); return; }
    const selEl=$('#nbTurnSel');
    if(selEl) selEl.value='';
    bb.classList.add('show');
    const x=Math.max(12,Math.min(window.innerWidth-390,r.left+r.width/2-180));
    const y=Math.max(10,r.top-42);
    bb.style.left=x+'px';
    bb.style.top=y+'px';
  });
});

function notionFormat(cmd){
  document.execCommand(cmd,false,null);
  const sel=window.getSelection();
  const blk=sel&&sel.anchorNode?(sel.anchorNode.nodeType===1?sel.anchorNode:sel.anchorNode.parentElement)?.closest('.nblock'):null;
  if(blk){
    syncBlockFromDOM(Number(blk.dataset.bidx));
    scheduleNotionAutoSave();
  }
}

function notionWrapSelection(kind){
  const sel=window.getSelection();
  if(!sel||sel.isCollapsed) return;
  const txt=sel.toString();
  const blk=(sel.anchorNode.nodeType===1?sel.anchorNode:sel.anchorNode.parentElement)?.closest('.nblock');
  if(!blk) return;
  const idx=Number(blk.dataset.bidx);
  if(kind==='math'){
    const clean=txt.replace(/^\$+|\$+$/g,'').trim();
    const chipHtml=`<span class="n-math-chip" contenteditable="false" data-tex="${escAttr(clean)}" data-display="0" onclick="openInlineMathPop(this,event)">${renderKatexSafe(clean,false)}</span>&nbsp;`;
    document.execCommand('insertHTML',false,chipHtml);
  }else if(kind==='code'){
    document.execCommand('insertHTML',false,`<code>${escHtml(txt)}</code>`);
  }else if(kind==='mark'){
    document.execCommand('insertHTML',false,`<mark>${escHtml(txt)}</mark>`);
  }
  syncBlockFromDOM(idx);
  scheduleNotionAutoSave();
  $('#notionBubble')?.classList.remove('show');
}

function notionBubbleTurnInto(val){
  if(!val) return;
  const sel=window.getSelection();
  const blk=sel&&sel.anchorNode?(sel.anchorNode.nodeType===1?sel.anchorNode:sel.anchorNode.parentElement)?.closest('.nblock'):null;
  if(!blk) return;
  notionState.slashBlockIdx=Number(blk.dataset.bidx);
  applySlashCommand(val,true);
  $('#notionBubble')?.classList.remove('show');
}

function notionAskAiSelection(){
  const sel=window.getSelection();
  const txt=sel?sel.toString().trim():'';
  if(!txt) return;
  $('#notionBubble')?.classList.remove('show');
  rtab('ai');
  aiSend('side_ai',`Notumda seçtiğim şu ifadeyi/denklemi açıkla:\n\n> ${txt}`);
}

/* ---------- Inline Math Chip Live Popover ---------- */
function openInlineMathPop(chipEl,ev){
  if(ev) ev.stopPropagation();
  if(notionState.locked) return;
  ensureNotionOverlays();
  document.querySelectorAll('.n-math-chip.editing').forEach(x=>x.classList.remove('editing'));
  chipEl.classList.add('editing');
  notionState.activeMathChip=chipEl;
  const pop=$('#notionMathPop');
  const inp=$('#nmpInput');
  const prev=$('#nmpPrev');
  const tex=chipEl.dataset.tex||'';
  inp.value=tex;
  prev.innerHTML=renderKatexSafe(tex,true);
  pop.classList.add('show');
  positionPopupNearRect(pop,chipEl.getBoundingClientRect(),360,160);
  setTimeout(()=>{ inp.focus(); inp.select(); },20);
}

function onInlineMathPopInput(val){
  const chip=notionState.activeMathChip;
  const prev=$('#nmpPrev');
  if(prev) prev.innerHTML=renderKatexSafe(val,true);
  if(chip){
    chip.dataset.tex=val;
    chip.innerHTML=renderKatexSafe(val,false);
    const blk=chip.closest('.nblock');
    if(blk){
      syncBlockFromDOM(Number(blk.dataset.bidx));
      scheduleNotionAutoSave();
    }
  }
}

function insertInlinePopSym(sym){
  const inp=$('#nmpInput'); if(!inp) return;
  const s=inp.selectionStart||0, e=inp.selectionEnd||0;
  inp.setRangeText(sym,s,e,'end');
  onInlineMathPopInput(inp.value);
  inp.focus();
}

function closeInlineMathPop(){
  document.querySelectorAll('.n-math-chip.editing').forEach(x=>x.classList.remove('editing'));
  notionState.activeMathChip=null;
  $('#notionMathPop')?.classList.remove('show');
}

document.addEventListener('mousedown',e=>{
  if(notionState.slashOpen&&!e.target.closest('#notionSlashMenu')&&!e.target.closest('.ng-btn')){
    closeNotionSlash();
  }
  if(notionState.activeMathChip&&!e.target.closest('#notionMathPop')&&!e.target.closest('.n-math-chip')){
    closeInlineMathPop();
  }
});

/* ---------- Right-Edge Notion Outline Minimap ---------- */
let _mmEntries=[];
let _mmActiveIdx=-999;
let _floatLockSig='';
function buildMinimapEntries(){
  const mm=$('#notionMinimap'), view=$('#mdView');
  if(!mm||!view){ _mmEntries=[]; return; }
  const ticks=[...mm.querySelectorAll('.nm-tick')];
  const links=new Map();
  mm.querySelectorAll('.nm-link').forEach(l=>links.set(Number(l.dataset.bidx),l));
  const blks=new Map();
  view.querySelectorAll('.nblock[data-bidx]').forEach(b=>blks.set(Number(b.dataset.bidx),b));
  _mmEntries=ticks.map(t=>{
    const bidx=Number(t.dataset.bidx);
    return {bidx,tick:t,link:links.get(bidx)||null,blk:blks.get(bidx)||null};
  });
}
function renderNotionMinimap(){
  const mm=$('#notionMinimap'); if(!mm) return;
  _mmActiveIdx=-999;
  const headings=[];
  notionState.blocks.forEach((b,idx)=>{
    if(b.type==='h1'||b.type==='h2'||b.type==='h3'){
      const lvl=Number(b.type.slice(1));
      const clean=(b.text||'').replace(/[*_`~=$]/g,'').trim();
      if(clean) headings.push({idx,lvl,text:clean});
    }
  });
  if(headings.length<2){ mm.style.display='none'; _mmEntries=[]; return; }
  mm.style.display='flex';
  mm.innerHTML=headings.map(h=>`<div class="nm-tick lvl-${h.lvl}" data-bidx="${h.idx}" onclick="scrollToNotionBlock(${h.idx})" title="${escAttr(h.text)}"></div>`).join('')+
    `<div class="nm-card">
      <div class="nm-head">İçindekiler (${headings.length} başlık)</div>
      ${headings.map(h=>`<div class="nm-link lvl-${h.lvl}" data-bidx="${h.idx}" onclick="scrollToNotionBlock(${h.idx})">${escHtml(h.text)}</div>`).join('')}
    </div>`;
  buildMinimapEntries();
  requestAnimationFrame(()=>{ syncNotionMinimapActive(); });
}

function setMinimapActiveIdx(idx){
  if(idx===_mmActiveIdx) return;
  for(const ent of _mmEntries){
    const on=ent.bidx===idx;
    if(ent.tick) ent.tick.classList.toggle('on',on);
    if(ent.link) ent.link.classList.toggle('on',on);
  }
  _mmActiveIdx=idx;
}

function syncNotionMinimapActive(){
  const mm=$('#notionMinimap'), view=$('#mdView'), sc=$('#main');
  if(!mm||!view||!sc||mm.style.display==='none') return;
  if(_mmClickLock){
    if(Date.now()<_mmClickLock.until){
      setMinimapActiveIdx(_mmClickLock.idx);
      return;
    }
    _mmClickLock=null;
  }
  if(!_mmEntries.length||(_mmEntries[0].blk&&!_mmEntries[0].blk.isConnected)) buildMinimapEntries();
  if(!_mmEntries.length) return;
  const scRect=sc.getBoundingClientRect();
  const threshold=scRect.top+96;
  const atBottom=(sc.scrollTop+sc.clientHeight)>=sc.scrollHeight-6;
  let activeIdx=_mmEntries[0].bidx;
  if(atBottom){
    const botLimit=scRect.bottom-24;
    for(const ent of _mmEntries){
      if(ent.blk&&ent.blk.getBoundingClientRect().top<=botLimit) activeIdx=ent.bidx;
    }
  }else{
    for(const ent of _mmEntries){
      if(!ent.blk) continue;
      if(ent.blk.getBoundingClientRect().top<=threshold) activeIdx=ent.bidx;
      else break;
    }
  }
  setMinimapActiveIdx(activeIdx);
}
function syncNotionFloatLock(){
  const fl=$('#notionFloatLock'), m=$('#main'), doc=$('#doc'), pill=$('#notionLockPill');
  const pdfStage=$('#pdfCacheStage');
  if(!fl||!m||!doc||!pill||!String(active).startsWith('note:')||(pdfStage&&pdfStage.classList.contains('active'))){
    if(fl&&(_floatLockSig!=='hide'||fl.style.display!=='none')){ fl.style.display='none'; _floatLockSig='hide'; }
    return;
  }
  const mRect=m.getBoundingClientRect();
  const pRect=pill.getBoundingClientRect();
  if(pRect.bottom>mRect.top+6){
    if(_floatLockSig!=='hide'||fl.style.display!=='none'){ fl.style.display='none'; _floatLockSig='hide'; }
    return;
  }
  const sig='show|'+(notionState.locked?'1':'0');
  if(sig===_floatLockSig&&fl.style.display==='inline-flex') return;
  _floatLockSig=sig;
  fl.style.display='inline-flex';
  fl.classList.toggle('locked',!!notionState.locked);
  fl.textContent=notionState.locked?'🔒':'🔓';
  fl.title=notionState.locked
    ?'Salt okunur (Düzenlemeyi açmak için tıkla)'
    :'Düzenleme açık (Kilitlemek için tıkla)';
}
window.addEventListener('resize',()=>requestAnimationFrame(syncNotionFloatLock));

function scrollToNotionBlock(idx){
  const el=$('#mdView')?.querySelector(`.nblock[data-bidx="${idx}"]`);
  if(el){
    _mmClickLock={idx,until:Date.now()+600};
    setMinimapActiveIdx(idx);
    el.scrollIntoView({behavior:'smooth',block:'start'});
  }
}

/* ---------- Not içine görsel / PDF / DOCX sürükle-bırak & yapıştır ---------- */
const isUploadable=f=>f&&(f.type.startsWith('image/')||/\.(pdf|docx?|pptx?|xlsx?|csv|txt|md|html|png|jpe?g|jfif|gif|webp|bmp|svg|avif)$/i.test(f.name||''));
async function uploadImages(files,rel){
  const out=[];
  for(const f of files){
    if(!isUploadable(f))continue;
    out.push(await uploadAssetFile(f,f.name||'gorsel.png',rel));
  }
  return out;
}
async function dropImagesToNote(id,files){
  if(id===notionState.noteId&&notionState.locked){
    toast('🔒 Not kilitli — dosya eklemek için önce düzenleme kilidini açın',id);
    return;
  }
  const rel=id.slice(5);
  try{
    const items=await uploadImages(files,rel); if(!items.length)return;
    const embeds=items.map(x=>x.embed);
    const block='\n\n'+embeds.join('\n\n')+'\n\n';
    if(editMode&&$('#mdEd')){ const ed=$('#mdEd'),p=ed.selectionStart; ed.setRangeText(block,p,p,'end'); ed.focus(); scheduleRawMdAutoSave(id); toast(`📎 ${embeds.length} dosya eklendi`,id); }
    else{
      syncAllNotionBlocksFromDOM();
      embeds.forEach(em=>notionState.blocks.push({id:nextBlkId(),type:'embed',raw:em}));
      const md=serializeNoteBlocks(notionState.blocks);
      noteCache[id]=await api('/api/note',{rel,content:md});
  invalidateNoteDomCache(id);
      await loadVault(); renderMain();
      toast(`📎 ${embeds.length} dosya nota blok olarak eklendi`,id);
    }
  }catch(e){ alert('Dosya eklenemedi: '+e.message); }
}
const hasFiles=e=>e.dataTransfer&&[...e.dataTransfer.types].includes('Files');
function wireNoteImages(m,id){
  m.ondragover=e=>{ if(hasFiles(e)){e.preventDefault();m.classList.add('imgdrop');} };
  m.ondragleave=e=>{ if(e.target===m)m.classList.remove('imgdrop'); };
  m.ondrop=e=>{
    m.classList.remove('imgdrop');
    if(!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const files=[...e.dataTransfer.files];
    if(files.length&&files.every(isMdFileObj)){
      files.forEach(f=>openExternalMdFromFile(f,null));
      return;
    }
    if(isExtNoteId(id)){
      toast('📂 Harici dosya kasada değil — ek dosya yüklenemez',id);
      return;
    }
    dropImagesToNote(id,files);
  };
}
window.addEventListener('dragover',e=>{ if(hasFiles(e))e.preventDefault(); });
window.addEventListener('drop',e=>{
  if(!hasFiles(e)) return;
  e.preventDefault();
  if(e.target&&e.target.closest&&e.target.closest('#drop,#rb-ai,.sc-wrap,.aiwrap')) return;
  const files=[...e.dataTransfer.files].filter(isMdFileObj);
  if(files.length) files.forEach(f=>openExternalMdFromFile(f,null));
});
window.addEventListener('paste',e=>{
  const cd=e.clipboardData; if(!cd) return;
  const files=[];
  if(cd.files&&cd.files.length){
    for(const f of cd.files) if(f.type&&f.type.startsWith('image/')) files.push(f);
  }else if(cd.items&&cd.items.length){
    for(const it of cd.items){
      if(it.kind==='file'&&it.type&&it.type.startsWith('image/')){ const f=it.getAsFile(); if(f) files.push(f); }
    }
  }
  if(!files.length) return;
  const ae=document.activeElement;
  const aid=ae?ae.id:'';
  if(aid==='chatIn'||(ae&&ae.closest&&ae.closest('#rb-ai'))){
    e.preventDefault(); attachChatImages('side_ai',files); return;
  }
  if(aid==='scIn'||(ae&&ae.closest&&ae.closest('.sc-wrap'))){
    e.preventDefault(); attachChatImages(getStudySessId(),files); return;
  }
  if(aid==='aiInput'||(ae&&ae.closest&&ae.closest('.aiwrap'))){
    e.preventDefault(); attachChatImages(active,files); return;
  }
  if(active==='studychat'){ e.preventDefault(); attachChatImages(getStudySessId(),files); return; }
  if(isAI(active)){ e.preventDefault(); attachChatImages(active,files); return; }
  if(String(active).startsWith('note:')){ e.preventDefault(); dropImagesToNote(active,files); }
});
async function toggleEditNote(id){
  if(!editMode&&notionState.locked){
    toast('🔒 Düzenleme kilitli — önce "🔒 Kilitli" butonuna tıklayın',id);
    return;
  }
  saveMainScroll(id);
  if(!editMode){
    syncAllNotionBlocksFromDOM();
    if(noteCache[id]) noteCache[id].content=serializeNoteBlocks(notionState.blocks);
    editMode=true;
    renderMain();
  }else{
    await saveActiveNote(id);
  }
}
async function saveActiveNote(id){
  saveMainScroll(id);
  const ed=$('#mdEd');
  const rel=id.slice(5);
  try{
    const content=ed?ed.value:(syncAllNotionBlocksFromDOM(),serializeNoteBlocks(notionState.blocks));
    noteCache[id]=await api('/api/note',{rel,content});
  invalidateNoteDomCache(id);
    editMode=false;
    await loadVault();
    toast('💾 Not kaydedildi: '+rel, id);
    renderMain();
  }catch(e){ alert('Kaydetme hatası: '+e.message); }
}
function renderBlankTab(m){
  const lk='display:block;color:var(--cu);cursor:pointer;padding:5px 0;font-size:14px';
  m.innerHTML=`<div style="height:100%;min-height:60vh;display:flex;align-items:center;justify-content:center">
    <div style="text-align:left;min-width:240px">
      <div style="font-size:12px;color:var(--mut);margin-bottom:10px">Sol panelden bir dosya seç · orta tık: yeni sekme</div>
      <span style="${lk}" onclick="openNewNoteModal()">Yeni not oluştur (Alt+N)</span>
      <span style="${lk}" onclick="openPage('kasalar')">Kasalar ana ekranı</span>
      <span style="${lk}" onclick="closeTab(active)">Sekmeyi kapat (Ctrl+W)</span>
    </div></div>`;
}
function stashActiveNoteDom(m){
  const prevId=_mountedNoteScrollId;
  if(!prevId||!m) return;
  if(prevId===active){
    noteDomCache.delete(active);
    return;
  }
  if(editMode||notionState.saveTimer||notionState.noteId!==prevId) return;
  const cachedNote=noteCache[prevId];
  if(!cachedNote) return;
  const docEl=m.querySelector('#doc');
  if(!docEl||!docEl.querySelector('#mdView')) return;
  docEl.remove();
  noteDomCache.delete(prevId);
  noteDomCache.set(prevId,{
    node:docEl,
    content:cachedNote.content||'',
    locked:!!notionState.locked,
    blocks:notionState.blocks,
    baseDir:notionState.baseDir
  });
  while(noteDomCache.size>NOTE_DOM_CACHE_LIMIT){
    const oldest=noteDomCache.keys().next().value;
    noteDomCache.delete(oldest);
  }
}
let _studyChatDomStash=null;
function stashActiveStudyChatDom(m){
  if(!m||active==='studychat') return;
  const wrap=m.querySelector('.sc-wrap');
  const chatEl=wrap&&wrap.querySelector('#scChat');
  if(!wrap||!chatEl) return;
  const prevSc=wrap.querySelector('#scIn');
  if(prevSc&&prevSc.dataset&&prevSc.dataset.sessId&&prevSc.value) chatDrafts[prevSc.dataset.sessId]=prevSc.value;
  wrap.remove();
  _studyChatDomStash={node:wrap,sid:chatEl.dataset.rendered||''};
}
function renderMain(){
  const m=$('#main');
  const mm=$('#notionMinimap'); if(mm) mm.style.display='none';
  const fl=$('#notionFloatLock'); if(fl){ fl.style.display='none'; _floatLockSig='hide'; }
  saveMainScroll();
  stashActiveNoteDom(m);
  stashActiveStudyChatDom(m);
  if(!active.startsWith('note:')){
    _mountedNoteScrollId=null;
    m.ondragover=null; m.ondragleave=null; m.ondrop=null;
  }
  if(!isCachedFrameTab(active)) deactivatePdfCache();
  if(active==='reader_empty'){
    m.innerHTML=`<div class="reader-empty"><h2>AgyDesk Reader</h2><p>Bilgisayarındaki <b>.md, .pdf, .html, görsel</b> veya <b>metin/kod</b> dosyalarını kasaya kaydetmeden burada sekme olarak açabilirsin.</p><button type="button" class="reader-empty-btn" onclick="openExternalMdFile()">📂 Dosya Aç (Ctrl+O)</button><p style="font-size:12px;opacity:.75">Veya dosyaları doğrudan bu pencereye sürükleyip bırak.</p></div>`;
  }
  else if(active==='kasalar') renderKasalarHome(m);
  else if(isBlank(active)) renderBlankTab(m);
  else if(active.startsWith('note:')) renderVaultNote(m,active);
  else if(active==='studychat') renderStudyChat(m);
  else if(active==='cal') renderCal(m,!calLoaded);
  else if(active==='trafo') renderTrafoLab(m);
  else if(isAI(active)) renderAI(m);
  else renderSim(m);
  syncPdfFocusMode();
  syncNotionFloatLock();
}

const SK={
 ozet:{h:'Özet Çıkar',prompt:'Açık olan notu ve seçili kaynakları maddeler halinde, sınavda çıkabilecek kritik formülleri ve kavramları vurgulayarak özetle.',r:['yerel/hızlı','özet']},
 fisle:{h:'Sınav Föyü Hazırla (A4)',prompt:'Açık olan nottan A4 iki sütun sığacak yoğunlukta, tüm temel formülleri, birimleri ve hoca tuzak sorularını içeren eksiksiz bir Sınav Çalışma Föyü hazırla.',r:['sınav föyü','A4 çift yüz']},
 spice:{h:'Devre → SPICE & Analiz',prompt:'Açık olan nottaki devreyi analiz et, eşdeğer devre parametrelerini, transfer fonksiyonunu ve SPICE netlist taslağını çıkar.',r:['devre','SPICE']},
 teardown:{h:'Sistem & Mekanizma Analizi',prompt:'Bu konudaki fiziksel/elektriksel yapıyı katmanlarına ayırarak çalışma prensibini ve arıza/kayıp mekanizmalarını açıkla.',r:['derin analiz','mimari']},
 whisper:{h:'Ders Notu Yapılandır',prompt:'Bu ham ders/deney içeriğini temiz başlıklar, tablolar ve LaTeX formüllerle yapılandırılmış ders notuna dönüştür.',r:['yapılandırma','not']},
 pcb:{h:'Donanım & Шema Taslağı',prompt:'Bu devre/sistem için gerekli donanım bloklarını, pin/bağlantı kurallarını ve koruma elemanlarını listele.',r:['donanım','şema']}
};
function runSkill(k){
  const s=SK[k]; if(!s)return;
  if(curMode==='study'){ studioPendingTitle=s.h; if(active!=='studychat') openPage('studychat'); }
  rtab('ai');
  const promptText=s.prompt||(`/${k} — aktif not ve seçili kaynaklar üzerinde uygula.`);
  aiSend(curMode==='study'?getStudySessId():'side_ai',promptText,k);
}
function wireDrop(){
  const dz=$('#drop'); if(!dz)return;
  ['dragenter','dragover'].forEach(e=>dz.addEventListener(e,ev=>{ev.preventDefault();dz.classList.add('hot')}));
  dz.addEventListener('dragleave',()=>dz.classList.remove('hot'));
  dz.addEventListener('drop',ev=>{if(ev.dataTransfer.files.length)return;ev.preventDefault();dz.classList.remove('hot');runSkill(ev.dataTransfer.getData('text/plain'));});
}

/* ---------- Google Takvim Esinli Akademik Takvim & Planlama Stüdyosu ---------- */
let calEvents=[];
let calLoaded=false;
const GCAL_MONTHS=['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
const GCAL_MONTHS_SHORT=['Oca','Şub','Mar','Nis','May','Haz','Tem','Ağu','Eyl','Eki','Kas','Ara'];
const GCAL_DAYS=['Pzt','Sal','Çar','Per','Cum','Cmt','Paz'];
const GCAL_DAYS_FULL=['Pazar','Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi'];

const GCAL_KINDS={
  exam:{id:'exam',label:'Sınav / Vize / Quiz',icon:'🔴',solid:'#d93025',color:'#ff6b6b',bg:'#ff6b6b22',bd:'#ff6b6b88'},
  lab:{id:'lab',label:'Lab & Deney',icon:'⚡',solid:'#188038',color:'#52b788',bg:'#52b78824',bd:'#52b78888'},
  task:{id:'task',label:'Ödev & Proje Teslimi',icon:'📘',solid:'#e37400',color:'#e0a458',bg:'#e0a45824',bd:'#e0a45888'},
  study:{id:'study',label:'Derin Çalışma / Pomodoro',icon:'🎯',solid:'#1a73e8',color:'#7aa2f7',bg:'#7aa2f724',bd:'#7aa2f788'},
  lecture:{id:'lecture',label:'Ders / Amfi',icon:'🏛',solid:'#8e24aa',color:'#bb9af7',bg:'#bb9af720',bd:'#bb9af788'},
  event:{id:'event',label:'Paddock & Etkinlik',icon:'🏁',solid:'#db2777',color:'#f472b6',bg:'#f472b624',bd:'#f472b688'}
};
const isLightTheme=()=>{
  if(typeof curTheme==='undefined') return false;
  if(typeof THEMES!=='undefined'){
    const t=THEMES.find(x=>x.id===curTheme);
    if(t) return t.cat==='light';
  }
  return curTheme==='mono-light'||curTheme==='eink'||curTheme==='sepia'||curTheme.startsWith('ergo-paper')||curTheme.startsWith('ergo-sage')||curTheme.startsWith('ergo-nordday')||curTheme.startsWith('ergo-eink');
};
const gcalInk=k=>(isLightTheme()?k.solid:k.color);

// Sabit Haftalık EEM Ders Programı (Pzt=1 .. Cum=5)
const EEM_WEEKLY_SCHEDULE=[
  {dow:1,start:'13:00',end:'14:00',title:'Egzersiz ve Beslenme (ÜSD)',kasa:'Universite_Secmeli_Beslenme',loc:'Çevrimiçi',desc:'Doç. Dr. Halil İbrahim CEYLAN · Online ÜSD'},
  {dow:2,start:'12:00',end:'15:00',title:'Yüksek Gerilim Tekniği ve Tesisi (MEL407)',kasa:'Yuksek_Gerilim_Teknigi',loc:'D5',desc:'Doç. Dr. Muhammed Fatih ÇORAPSIZ'},
  {dow:3,start:'09:00',end:'11:00',title:'Katıhal Elektroniği (MEL451)',kasa:'Katihal_Elektronigi',loc:'D11',desc:'Prof. Dr. Hasan EFEOĞLU'},
  {dow:3,start:'14:00',end:'17:00',title:'Kontrol Sistemlerine Giriş (MEL303)',kasa:'Kontrol_Sistemlerine_Giris',loc:'D4',desc:'Dr. Öğr. Üyesi Kaan CAN'},
  {dow:4,start:'08:00',end:'11:00',title:'Seçmeli Tasarım I (MUH107)',kasa:'Secmeli_Tasarim',loc:'Çevrimiçi',desc:'Doç. Dr. Muhammed Fatih ÇORAPSIZ'},
  {dow:4,start:'12:00',end:'15:00',title:'Mikrodalga Tekniği (MEL401)',kasa:'Mikrodalga',loc:'D3',desc:'Doç. Dr. Gökhan ÖZTÜRK'},
  {dow:5,start:'09:00',end:'12:00',title:'Diferansiyel Denklemler (FMT171-H)',kasa:'Difransiyel_Denklemler',loc:'OBS (Mühendislik)',desc:'Doç. Dr. Sıdıka Şule ŞENER KILIÇ'},
  {dow:5,start:'10:00',end:'12:00',title:'İş Sağlığı ve Güvenliği I (ISG101-B)',kasa:'Is_Sagligi_ve_Guvenligi',loc:'Çevrimiçi',desc:'Doç. Dr. Yunus Emre BENKLİ (FMT171 ile çakışıyor)'}
];

const SEED_META_DEFAULTS={
  3:{start:'19:00',end:'21:00',loc:'Çalışma Masası',desc:'Blok diyagram indirgeme, Mason kazanç formülü ve Routh-Hurwitz soru çözümü.'},
  6:{start:'13:30',end:'16:00',loc:'Elektrik Makineleri Lab',desc:'3 fazlı transformatör bağlantı grupları (Dy11/Yy0), boşta ve kısa devre deney föyü.'},
  9:{start:'15:00',end:'17:00',loc:'Proje Atölyesi',desc:'İHA itki sistemi, BLDC motor-ESC seçimi ve güç bütçesi ara raporu teslimi.'},
  12:{start:'14:00',end:'16:00',loc:'D-204 / Kütüphane',desc:'Townsend & Streamer mekanizmaları, Paschen yasası ve kısmi deşarj (PD) not tekrarı.'},
  18:{start:'10:00',end:'12:00',loc:'Amfi B-102',desc:'VİZE SINAVI: Transfer fonksiyonu, Routh-Hurwitz kararlılık kriteri, kararlı hal hatası ve köklerin yer eğrisi.'},
  20:{start:'14:00',end:'16:00',loc:'Amfi A-201',desc:'VİZE SINAVI: Gazlarda/sıvılarda/katılarda delinme, küre elektrotlar, darbe gerilimi üreteçleri.'},
  24:{start:'10:30',end:'12:00',loc:'EM Laboratuvarı',desc:'Tek fazlı ve 3 fazlı transformatör eşdeğer devre, fazör diyagramı ve verim/regülasyon sözlü sınavı.'}
};

const GCAL={
  view:localStorage.getItem('agydesk_gcal_view')||'month', // 'day' | 'week' | 'month' | 'agenda' | 'semester'
  cursor:gcalTodayISO(), // YYYY-MM-DD
  miniMonth:null, // Date object for mini calendar month
  sideOpen:localStorage.getItem('agydesk_gcal_side')!=='0',
  showSchedule:localStorage.getItem('agydesk_gcal_sched')!=='0',
  search:'',
  agendaFilter:'all', // 'all' | 'exam' | 'pending' | 'done'
  kasaFilter:'all',
  kinds:{exam:true,lab:true,task:true,study:true,lecture:true,event:true},
  editingId:null,
  pomo:{sec:25*60,total:25*60,running:false,timer:null,endAt:null,mode:'25 dk Odak',taskTitle:'',customTitle:false}
};

function gcalPad(n){ return String(n).padStart(2,'0'); }
function gcalToISO(d){ return `${d.getFullYear()}-${gcalPad(d.getMonth()+1)}-${gcalPad(d.getDate())}`; }
function gcalFromISO(s){
  const [y,m,d]=(s||'2026-11-12').split('-').map(Number);
  return new Date(y||2026,(m||11)-1,d||12,12,0,0);
}
function gcalTodayISO(){
  const now=new Date();
  return gcalToISO(now);
}
function gcalDowMon(d){
  // Pazartesi=0 .. Pazar=6
  return (d.getDay()+6)%7;
}
function gcalStartOfWeek(d){
  const c=new Date(d.getFullYear(),d.getMonth(),d.getDate(),12,0,0);
  c.setDate(c.getDate()-gcalDowMon(c));
  return c;
}
function gcalAddDays(d,n){
  const c=new Date(d.getFullYear(),d.getMonth(),d.getDate(),12,0,0);
  c.setDate(c.getDate()+n);
  return c;
}
function gcalMin(hhmm){
  if(!hhmm||!hhmm.includes(':')) return 9*60;
  const [h,m]=hhmm.split(':').map(Number);
  return (isNaN(h)?9:h)*60+(isNaN(m)?0:m);
}
function gcalFmtMin(m){
  const c=Math.max(0,Math.min(23*60+59,Math.round(m)));
  return `${gcalPad(Math.floor(c/60))}:${gcalPad(c%60)}`;
}
function gcalDiffDays(isoA,isoB){
  const a=gcalFromISO(isoA), b=gcalFromISO(isoB);
  return Math.round((a-b)/(86400*1000));
}
function gcalFormatEta(ev,nowDate){
  const now=nowDate||new Date();
  if(ev.done) return {text:'✓ Bitti',state:'past',title:'Tamamlandı'};
  const iso=ev.date||gcalTodayISO();
  const [y,mo,da]=iso.split('-').map(Number);
  if(ev.allDay){
    const dd=gcalDiffDays(iso,gcalToISO(now));
    if(dd===0) return {text:'Tüm Gün',state:'now',title:'Bugün tüm gün'};
    if(dd>0) return {text:`${dd} gün`,state:'upcoming',title:`${dd} gün sonra`};
    return {text:'Geçti',state:'past',title:'Geçmiş etkinlik'};
  }
  const sMin=gcalMin(ev.start);
  const eMin=Math.max(sMin+1,gcalMin(ev.end||ev.start));
  const startDt=new Date(y,(mo||1)-1,da||1,Math.floor(sMin/60),sMin%60,0,0);
  const endDt=new Date(y,(mo||1)-1,da||1,Math.floor(eMin/60),eMin%60,0,0);
  if(now<startDt){
    const mins=Math.max(1,Math.ceil((startDt-now)/60000));
    if(mins<60) return {text:`${mins} dk`,state:'soon',title:`Başlamasına ${mins} dakika kaldı`};
    if(mins<1440){
      const h=Math.floor(mins/60), m=mins%60;
      const txt=m?`${h} sa ${m} dk`:`${h} sa`;
      return {text:txt,state:'upcoming',title:`Başlamasına ${txt} kaldı`};
    }
    const days=Math.floor(mins/1440), hrs=Math.floor((mins%1440)/60);
    const txt=hrs?`${days}g ${hrs}sa`:`${days} gün`;
    return {text:txt,state:'upcoming',title:`Başlamasına ${txt} kaldı`};
  }
  if(now<endDt){
    const rem=Math.max(1,Math.ceil((endDt-now)/60000));
    const h=Math.floor(rem/60), m=rem%60;
    const remTxt=h?(m?`${h} sa ${m} dk`:`${h} sa`):`${m} dk`;
    return {text:`Şimdi · ${remTxt}`,state:'now',title:`Devam ediyor · Bitmesine ${remTxt}`};
  }
  return {text:'Bitti',state:'past',title:'Etkinlik sona erdi'};
}
let _lastGcalEtaMin='';
function updateGcalCountdowns(nowDate){
  const now=nowDate||new Date();
  const key=`${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
  if(key===_lastGcalEtaMin) return;
  const nodes=document.querySelectorAll('.gag-eta[data-date]');
  if(!nodes.length) return;
  _lastGcalEtaMin=key;
  nodes.forEach(el=>{
    const eta=gcalFormatEta({
      date:el.dataset.date,
      start:el.dataset.start,
      end:el.dataset.end,
      allDay:el.dataset.allday==='1',
      done:el.dataset.done==='1'
    },now);
    if(el.textContent!==eta.text) el.textContent=eta.text;
    const cls=`gag-eta ${eta.state}`;
    if(el.className!==cls) el.className=cls;
    if(el.title!==eta.title) el.title=eta.title;
  });
}
function gcalKasaTitle(k){
  if(!k||k==='all') return 'Genel Akademik';
  const found=(window.kasalarData||[]).find(x=>x.key===k);
  return found?found.title:k.replace(/_/g,' ');
}

function gcalFmtDateHuman(iso){
  const d=gcalFromISO(iso);
  return `${GCAL_DAYS_FULL[d.getDay()]}, ${d.getDate()} ${GCAL_MONTHS[d.getMonth()]}`;
}

function parseCalEvent(raw){
  let meta={};
  let kasaStr=raw.kasa||'';
  if(kasaStr.trim().startsWith('{')){
    try{ meta=JSON.parse(kasaStr); kasaStr=meta.kasa||''; }catch(e){}
  }
  const dayNum=Math.max(1,Math.min(31,Number(raw.day)||12));
  const seedDef=SEED_META_DEFAULTS[dayNum]||{};
  const kind=GCAL_KINDS[raw.kind]?raw.kind:(GCAL_KINDS[meta.kind]?meta.kind:'task');
  const defStart=kind==='exam'?'10:00':kind==='lab'?'13:30':kind==='study'?'20:00':'15:00';
  const defEnd=kind==='exam'?'12:00':kind==='lab'?'16:00':kind==='study'?'21:30':'16:30';
  const date=meta.date||`2026-11-${gcalPad(dayNum)}`;
  const isAllDay=!!meta.allDay;
  return {
    id:raw.id,
    day:dayNum,
    date,
    title:raw.title||'Etkinlik',
    kind,
    kasa:kasaStr||'',
    start:isAllDay?(meta.start||''):(meta.start||seedDef.start||defStart),
    end:isAllDay?(meta.end||''):(meta.end||seedDef.end||defEnd),
    allDay:isAllDay,
    loc:meta.loc||seedDef.loc||(kind==='exam'?'Sınav Amfisi':kind==='lab'?'Laboratuvar':''),
    desc:meta.desc||seedDef.desc||'',
    guests:meta.guests||'',
    meet:meta.meet||'',
    repeat:meta.repeat||'Yinelenmez',
    notify:meta.notify||'Bir gün önce şu saatte: 5pm bildir',
    done:!!meta.done,
    recurring:false
  };
}

function packCalMeta(ev){
  return JSON.stringify({
    kasa:ev.kasa||'',
    date:ev.date,
    start:ev.allDay?'':(ev.start||'10:00'),
    end:ev.allDay?'':(ev.end||'11:30'),
    allDay:!!ev.allDay,
    loc:ev.loc||'',
    desc:ev.desc||'',
    guests:ev.guests||'',
    meet:ev.meet||'',
    repeat:ev.repeat||'Yinelenmez',
    notify:ev.notify||'Bir gün önce şu saatte: 5pm bildir',
    done:!!ev.done,
    kind:ev.kind||'task'
  });
}

function getAllEventsForDate(isoDate){
  const list=calEvents.filter(e=>e.date===isoDate && GCAL.kinds[e.kind]!==false);
  if(GCAL.showSchedule && GCAL.kinds.lecture!==false && isoDate>='2026-09-28' && isoDate<='2027-01-03' && isoDate!=='2026-10-29' && isoDate!=='2027-01-01'){
    const d=gcalFromISO(isoDate);
    const dow=d.getDay(); // 0=Paz, 1=Pzt..6=Cmt
    // 2026-2027 Güz Eğitim-Öğretim dönemi (28.09.2026 - 03.01.2027, resmi tatiller hariç)
    EEM_WEEKLY_SCHEDULE.filter(s=>s.dow===dow).forEach((s,idx)=>{
      list.push({
        id:`lec_${isoDate}_${idx}`,
        day:d.getDate(),
        date:isoDate,
        title:s.title,
        kind:'lecture',
        kasa:s.kasa,
        start:s.start,
        end:s.end,
        allDay:false,
        loc:s.loc,
        desc:s.desc,
        done:false,
        recurring:true
      });
    });
  }
  return list.filter(e=>{
    if(GCAL.kasaFilter!=='all' && e.kasa!==GCAL.kasaFilter) return false;
    if(GCAL.search){
      const q=GCAL.search.toLowerCase();
      const hay=`${e.title} ${e.loc||''} ${e.desc||''} ${gcalKasaTitle(e.kasa)}`.toLowerCase();
      if(!hay.includes(q)) return false;
    }
    return true;
  }).sort((a,b)=>(a.allDay?-1:0)-(b.allDay?-1:0)||gcalMin(a.start)-gcalMin(b.start));
}

async function loadCalEvents(force=false){
  if(!calLoaded||force){
    try{
      const rows=await api('/api/calendar');
      if(Array.isArray(rows)) calEvents=rows.map(parseCalEvent);
      calLoaded=true;
    }catch(e){
      if(!calEvents.length){ calEvents=[]; }
    }
  }
}

document.addEventListener('click',()=>{const d=document.getElementById('gcalViewDd');if(d)d.classList.remove('open')});
function gcalSetView(v){
  GCAL.view=v;
  localStorage.setItem('agydesk_gcal_view',v);
  renderCal($('#main'),false);
}
function gcalToggleSide(){
  GCAL.sideOpen=!GCAL.sideOpen;
  localStorage.setItem('agydesk_gcal_side',GCAL.sideOpen?'1':'0');
  const el=$('.gcal');
  if(el) el.classList.toggle('no-side',!GCAL.sideOpen);
}
function gcalToggleSchedule(){
  GCAL.showSchedule=!GCAL.showSchedule;
  localStorage.setItem('agydesk_gcal_sched',GCAL.showSchedule?'1':'0');
  renderCal($('#main'),false);
  toast(GCAL.showSchedule?'🎓 Haftalık EEM ders programı katmanı açıldı':'🎓 Haftalık ders programı katmanı gizlendi');
}
function gcalGoToday(){
  GCAL.cursor=gcalTodayISO();
  GCAL.miniMonth=gcalFromISO(GCAL.cursor);
  renderCal($('#main'),false,{scrollToToday:true});
}
function gcalStep(dir){
  const d=gcalFromISO(GCAL.cursor);
  if(GCAL.view==='day') d.setDate(d.getDate()+dir);
  else if(GCAL.view==='week') d.setDate(d.getDate()+dir*7);
  else if(GCAL.view==='month') d.setMonth(d.getMonth()+dir);
  else if(GCAL.view==='schedule') d.setMonth(d.getMonth()+dir);
  else if(GCAL.view==='agenda') d.setMonth(d.getMonth()+dir);
  else if(GCAL.view==='semester') d.setMonth(d.getMonth()+dir*4);
  GCAL.cursor=gcalToISO(d);
  GCAL.miniMonth=new Date(d.getFullYear(),d.getMonth(),1,12,0,0);
  renderCal($('#main'),false);
}
function gcalSelectDate(iso,switchView=null){
  GCAL.cursor=iso;
  GCAL.miniMonth=gcalFromISO(iso);
  if(switchView) GCAL.view=switchView;
  renderCal($('#main'),false);
}
function gcalStepMini(dir){
  const m=GCAL.miniMonth||gcalFromISO(GCAL.cursor);
  GCAL.miniMonth=new Date(m.getFullYear(),m.getMonth()+dir,1,12,0,0);
  renderCal($('#main'),false);
}
function gcalToggleKind(k){
  GCAL.kinds[k]=!(GCAL.kinds[k]!==false);
  const el=document.querySelector(`.gcal-flt[data-kind="${k}"]`);
  if(el){
    el.classList.toggle('off',GCAL.kinds[k]===false);
    renderCalStageOnly();
    return;
  }
  renderCal($('#main'),false);
}
function gcalHeaderTitle(){
  const d=gcalFromISO(GCAL.cursor);
  if(GCAL.view==='day'){
    return `${d.getDate()} ${GCAL_MONTHS[d.getMonth()]} ${d.getFullYear()} · ${GCAL_DAYS_FULL[d.getDay()]}`;
  }
  if(GCAL.view==='week'){
    const s=gcalStartOfWeek(d), e=gcalAddDays(s,6);
    if(s.getMonth()===e.getMonth()) return `${s.getDate()} – ${e.getDate()} ${GCAL_MONTHS[s.getMonth()]} ${s.getFullYear()}`;
    return `${s.getDate()} ${GCAL_MONTHS_SHORT[s.getMonth()]} – ${e.getDate()} ${GCAL_MONTHS_SHORT[e.getMonth()]} ${e.getFullYear()}`;
  }
  if(GCAL.view==='semester'){
    return `Güz – Kış Akademik Dönemi (${d.getFullYear()})`;
  }
  return `${GCAL_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function renderMiniCal(){
  const m=GCAL.miniMonth||gcalFromISO(GCAL.cursor);
  const y=m.getFullYear(), mo=m.getMonth();
  const first=new Date(y,mo,1,12,0,0);
  const startOffset=gcalDowMon(first);
  const startDate=gcalAddDays(first,-startOffset);
  const todayIso=gcalTodayISO();
  let cells='';
  GCAL_DAYS.forEach(dn=>{ cells+=`<div class="gmini-dh">${dn[0]}</div>`; });
  for(let i=0;i<42;i++){
    const cur=gcalAddDays(startDate,i);
    const iso=gcalToISO(cur);
    const isOther=cur.getMonth()!==mo;
    const isToday=iso===todayIso;
    const isSel=iso===GCAL.cursor;
    const dayEvs=calEvents.filter(e=>e.date===iso);
    const dots=dayEvs.slice(0,3).map(e=>`<i style="background:${(GCAL_KINDS[e.kind]||GCAL_KINDS.task).color}"></i>`).join('');
    cells+=`<div class="gmini-d ${isOther?'dim':''} ${isSel?'sel':''} ${isToday?'today':''}" onclick="gcalSelectDate('${iso}')">
      <span>${cur.getDate()}</span>
      ${dots?`<div class="gmini-dots">${dots}</div>`:''}
    </div>`;
  }
  return `<div class="gmini">
    <div class="gmini-hd">
      <span>${GCAL_MONTHS[mo]} ${y}</span>
      <div style="display:flex;gap:2px">
        <button class="gcal-icbtn" style="width:22px;height:22px" onclick="gcalStepMini(-1)" title="Önceki Ay">◀</button>
        <button class="gcal-icbtn" style="width:22px;height:22px" onclick="gcalStepMini(1)" title="Sonraki Ay">▶</button>
      </div>
    </div>
    <div class="gmini-grid">${cells}</div>
  </div>`;
}

function renderExamRadar(){
  const todayIso=gcalTodayISO();
  const upcoming=calEvents
    .filter(e=>!e.done && (e.kind==='exam'||e.kind==='lab'||e.kind==='task') && gcalDiffDays(e.date,todayIso)>=-1)
    .sort((a,b)=>a.date.localeCompare(b.date)||gcalMin(a.start)-gcalMin(b.start))
    .slice(0,5);
  if(!upcoming.length){
    return `<div style="font-size:12px;color:var(--mut);padding:6px 4px">Yaklaşan sınav veya teslim bulunmuyor.</div>`;
  }
  return upcoming.map(e=>{
    const diff=gcalDiffDays(e.date,todayIso);
    const k=GCAL_KINDS[e.kind]||GCAL_KINDS.task;
    const badgeTxt=diff<0?'Dün':diff===0?'BUGÜN!':diff===1?'Yarın':`${diff} gün kaldı`;
    const pct=Math.max(8,Math.min(100,Math.round((14-Math.min(14,Math.max(0,diff)))/14*100)));
    return `<div class="gcal-cd" onclick="openCalModal(${e.id})" title="${e.title} · ${e.date}${e.allDay?' · Tüm Gün':(e.start?' '+e.start:'')}">
      <div class="gcal-cd-top">
        <span>${k.icon} ${e.title}</span>
        <span class="gcal-cd-badge" style="background:${k.solid};color:#fff;border:1px solid ${k.solid}">${badgeTxt}</span>
      </div>
      <div style="display:flex;justify-content:space-between;font:10.5px var(--mono);color:var(--mut)">
        <span>${e.date.split('-').reverse().slice(0,2).join('.')} · ${e.allDay?'Tüm Gün':e.start}</span>
        <span>${gcalKasaTitle(e.kasa).slice(0,18)}</span>
      </div>
      <div class="gcal-cd-bar"><i style="width:${pct}%;background:${k.color}"></i></div>
    </div>`;
  }).join('');
}

function renderMonthStage(){
  const d=gcalFromISO(GCAL.cursor);
  const y=d.getFullYear(), mo=d.getMonth();
  const first=new Date(y,mo,1,12,0,0);
  const startOffset=gcalDowMon(first);
  const startDate=gcalAddDays(first,-startOffset);
  const todayIso=gcalTodayISO();

  let hdr=GCAL_DAYS.map(dn=>`<div>${dn}</div>`).join('');
  let cells='';
  for(let i=0;i<42;i++){
    const cur=gcalAddDays(startDate,i);
    const iso=gcalToISO(cur);
    const isOther=cur.getMonth()!==mo;
    const isToday=iso===todayIso;
    const isWknd=cur.getDay()===0||cur.getDay()===6;
    const evs=getAllEventsForDate(iso);
    const dayLabel=(cur.getDate()===1||i===0)?`${cur.getDate()} ${GCAL_MONTHS_SHORT[cur.getMonth()]}`:cur.getDate();
    cells+=`<div class="gmcell ${isOther?'other':''} ${isWknd?'wknd':''} ${isToday?'today':''}" data-date="${iso}"
      onclick="gcalCellClick(event,'${iso}')"
      ondblclick="openCalModal(null,'${iso}')"
      ondragover="gcalDragOver(event)"
      ondragleave="gcalDragLeave(event)"
      ondrop="gcalDropOnDay(event,'${iso}')">
      <div class="gmcell-top">
        <span class="gmcell-num" onclick="event.stopPropagation();gcalSelectDate('${iso}','day')" title="Günlük görünüme git">${dayLabel}</span>
        ${isToday?`<span style="font:700 9.5px var(--mono);color:var(--cu)">BUGÜN</span>`:(evs.length?`<span style="font:10px var(--mono);opacity:.6">${evs.length}</span>`:'')}
      </div>
      <div class="gmcell-evs">
        ${evs.map(e=>{
          const k=GCAL_KINDS[e.kind]||GCAL_KINDS.task;
          const safeTitle=e.title.replace(/"/g,'&quot;');
          return `<div class="gev-pill ${e.done?'done':''}" draggable="${!e.recurring}"
            ondragstart="gcalDragStart(event,'${e.id}')"
            onclick="event.stopPropagation();openCalModal('${e.id}')"
            style="background:${k.solid};color:#fff;border-left-color:transparent"
            title="${e.allDay?'Tüm Gün':`${e.start}–${e.end}`} · ${safeTitle}${e.loc?' ('+e.loc+')':''}">
            ${e.allDay?`<b>•</b>`:`<b>${e.start}</b>`}<span>${e.title}</span>
          </div>`;
        }).join('')}
      </div>
    </div>`;
  }
  return `<div class="gmonth">
    <div class="gmonth-hdr">${hdr}</div>
    <div class="gmonth-grid">${cells}</div>
  </div>`;
}

function layoutOverlappingEvents(evs){
  // Çakışan saatli etkinlikleri yan yana sütunlara böler (Google Calendar algoritması)
  const sorted=[...evs].sort((a,b)=>gcalMin(a.start)-gcalMin(b.start)||(gcalMin(b.end)-gcalMin(a.end)));
  const clusters=[];
  let curCluster=[], clusterEnd=-1;
  sorted.forEach(e=>{
    const s=gcalMin(e.start), en=Math.max(s+30,gcalMin(e.end));
    if(curCluster.length && s<clusterEnd){
      curCluster.push(e);
      clusterEnd=Math.max(clusterEnd,en);
    }else{
      if(curCluster.length) clusters.push(curCluster);
      curCluster=[e];
      clusterEnd=en;
    }
  });
  if(curCluster.length) clusters.push(curCluster);

  const positioned=[];
  clusters.forEach(cl=>{
    const cols=[];
    cl.forEach(e=>{
      const s=gcalMin(e.start), en=Math.max(s+30,gcalMin(e.end));
      let placed=false;
      for(let c=0;c<cols.length;c++){
        if(cols[c]<=s){
          cols[c]=en;
          positioned.push({ev:e,col:c,totalCols:0});
          placed=true;
          break;
        }
      }
      if(!placed){
        cols.push(en);
        positioned.push({ev:e,col:cols.length-1,totalCols:0});
      }
    });
    const nCols=cols.length;
    positioned.slice(-cl.length).forEach(p=>{ p.totalCols=nCols; });
  });
  return positioned;
}

function renderTimeGrid(daysList,isSingleDay=false){
  const START_H=0, END_H=24; // 00:00 .. 24:00 (24 saat * 60px = 1440px)
  const todayIso=gcalTodayISO();
  const now=new Date();
  const nowMin=now.getHours()*60+now.getMinutes();
  const colCls=isSingleDay?'cols-1':'cols-7';

  let topHdr=`<div class="gw-tz">GMT+3</div>`;
  let allDayCells=`<div class="gw-ad-lbl">TÜM GÜN</div>`;
  daysList.forEach(d=>{
    const iso=gcalToISO(d);
    const isToday=iso===todayIso;
    const dn=GCAL_DAYS[gcalDowMon(d)];
    topHdr+=`<div class="gw-dh ${isToday?'today':''}" onclick="gcalSelectDate('${iso}','day')" title="Günlük görünüme geç">
      <div class="dn">${dn}</div>
      <div class="dd">${d.getDate()}</div>
    </div>`;
    const allEvs=getAllEventsForDate(iso);
    const adEvs=allEvs.filter(e=>e.allDay||e.kind==='exam');
    allDayCells+=`<div class="gw-ad-cell" onclick="openCalModal(null,'${iso}')" title="${iso} — Tüm gün etkinliği ekle">
      ${adEvs.map(e=>{
        const k=GCAL_KINDS[e.kind]||GCAL_KINDS.task;
        return `<div class="gev-pill ${e.done?'done':''}" onclick="event.stopPropagation();openCalModal('${e.id}')" style="background:${k.solid};color:#fff;border-left-color:transparent">
          <span>${k.icon} ${e.title}</span>
        </div>`;
      }).join('')}
    </div>`;
  });

  let timeLabels='';
  for(let h=START_H;h<END_H;h++){
    timeLabels+=`<div class="gw-tlbl">${h===START_H?'':`${gcalPad(h)}:00`}</div>`;
  }

  let colsHtml='';
  daysList.forEach(d=>{
    const iso=gcalToISO(d);
    const isToday=iso===todayIso;
    let slots='';
    for(let h=START_H;h<END_H;h++){
      const hh=`${gcalPad(h)}:00`;
      slots+=`<div class="gw-slot" onclick="openCalModal(null,'${iso}','${hh}')"
        ondragover="gcalDragOver(event)"
        ondragleave="gcalDragLeave(event)"
        ondrop="gcalDropOnSlot(event,'${iso}',${h})"
        title="${iso} ${hh} — Etkinlik eklemek için tıkla"></div>`;
    }
    const evs=getAllEventsForDate(iso).filter(e=>!e.allDay);
    const pos=layoutOverlappingEvents(evs);
    const evBlocks=pos.map(({ev,col,totalCols})=>{
      const k=GCAL_KINDS[ev.kind]||GCAL_KINDS.task;
      const sMin=Math.max(START_H*60,gcalMin(ev.start));
      const eMin=Math.min(END_H*60,Math.max(sMin+35,gcalMin(ev.end)));
      const topPx=Math.max(0,(sMin-START_H*60));
      const heightPx=Math.max(28,(eMin-sMin)-2);
      const widthPct=100/totalCols;
      const leftPct=col*widthPct;
      return `<div class="gw-ev ${ev.recurring?'lec':''} ${ev.done?'done':''}"
        draggable="${!ev.recurring}"
        ondragstart="gcalDragStart(event,'${ev.id}')"
        onclick="event.stopPropagation();openCalModal('${ev.id}')"
        style="top:${topPx}px;height:${heightPx}px;left:calc(${leftPct}% + 2px);width:calc(${widthPct}% - 5px);background:${k.solid};color:#fff;border:1px solid ${k.solid}">
        <div class="et">${ev.start} – ${ev.end}</div>
        <div class="en">${k.icon} ${ev.title}</div>
        ${heightPx>=48&&ev.loc?`<div class="el">📍 ${ev.loc}</div>`:''}
        ${heightPx>=68&&ev.kasa?`<div class="el">❖ ${gcalKasaTitle(ev.kasa)}</div>`:''}
      </div>`;
    }).join('');

    let nowLine='';
    if(isToday && nowMin>=START_H*60 && nowMin<=END_H*60){
      const nowTop=nowMin-START_H*60;
      nowLine=`<div class="gw-now" style="top:${nowTop}px"><span class="gw-now-tag">${gcalPad(now.getHours())}:${gcalPad(now.getMinutes())}</span></div>`;
    }
    colsHtml+=`<div class="gw-col ${isToday?'today':''}">${slots}${evBlocks}${nowLine}</div>`;
  });

  return `<div class="gweek">
    <div class="gweek-scroll" id="gweekScroll">
      <div class="gweek-head">
        <div class="gweek-top ${colCls}">${topHdr}</div>
        <div class="gw-allday ${colCls}">${allDayCells}</div>
      </div>
      <div class="gweek-grid ${colCls}" style="height:${(END_H-START_H)*60}px">
        <div class="gw-times">${timeLabels}</div>
        ${colsHtml}
      </div>
    </div>
  </div>`;
}

function renderWeekStage(){
  const start=gcalStartOfWeek(gcalFromISO(GCAL.cursor));
  const days=Array.from({length:7},(_,i)=>gcalAddDays(start,i));
  return renderTimeGrid(days,false);
}

function renderDayStage(){
  const cur=gcalFromISO(GCAL.cursor);
  const iso=GCAL.cursor;
  const dayEvs=getAllEventsForDate(iso);
  const p=GCAL.pomo;
  const pct=Math.round((p.sec/Math.max(1,p.total))*100);
  const mm=gcalPad(Math.floor(p.sec/60)), ss=gcalPad(p.sec%60);
  const pomoLabel=gcalGetPomoLabel();

  // O günkü ders kasalarına ait notları bul
  const activeKasas=new Set(dayEvs.map(e=>e.kasa).filter(Boolean));
  const relatedNotes=Object.entries(window.pages||{}).filter(([id,pg])=>id.startsWith('note:')&&(activeKasas.size?activeKasas.has(pg.kasa):true)).slice(0,6);

  return `<div class="gday-wrap">
    ${renderTimeGrid([cur],true)}
    <div class="gcal-resizer gcal-resizer-r" onmousedown="gcalStartResize(event,'cockpit')" ondblclick="gcalResetResize('cockpit')" title="Sürükle: Pomodoro / Odak panelini boyutlandır (Çift tık: sıfırla)"></div>
    <div class="gday-cockpit">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <div>
          <div style="font:600 11px var(--mono);color:var(--cu);text-transform:uppercase">GÜNLÜK ODAK KOKPİTİ</div>
          <div style="font-size:16px;font-weight:600">${cur.getDate()} ${GCAL_MONTHS[cur.getMonth()]} ${GCAL_DAYS_FULL[cur.getDay()]}</div>
        </div>
        <button class="gcal-btn pri" onclick="openCalModal(null,'${iso}','14:00')">＋ Saat Ekle</button>
      </div>

      <!-- Pomodoro Odak Sayacı -->
      <div class="gpomo">
        <div class="gpomo-ring" id="gpomoRing" style="--pp:${pct}" onpointerdown="gcalPomoDialDown(event)" title="Halkadan tutup sürükleyerek süreyi ayarla">
          <span class="gpomo-knob" id="gpomoKnob"></span>
          <span class="gpomo-time" id="gpomoTime">${mm}:${ss}</span>
        </div>
        <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px">
          <div id="gpomoMode" style="font:600 11px var(--mono);color:var(--cu)">⏱ POMODORO ÇALIŞMA SAYACI · ${p.mode}</div>
          <div style="font-size:12.5px;font-weight:600;display:flex;align-items:center;gap:6px;min-width:0"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${pomoLabel}">🎯 ${pomoLabel}</span>${p.customTitle?`<button class="gcal-icbtn" title="Aktif kasaya dön" onclick="gcalClearPomoCustom()" style="font-size:11px;padding:0 5px">↺</button>`:''}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;align-items:center">
            <button class="gcal-btn ${p.running?'on':''}" onclick="gcalPomoToggle()">${p.running?'⏸ Duraklat':'▶ Başlat'}</button>
            <button class="gcal-btn" onclick="gcalPomoReset(25,'25 dk Odak')">25 dk</button>
            <button class="gcal-btn" onclick="gcalPomoReset(50,'50 dk Derin')">50 dk</button>
            <button class="gcal-btn" onclick="gcalPomoReset(90,'90 dk Blok')">90 dk</button>
            <button class="gcal-btn" onclick="gcalPomoReset(5,'5 dk Mola')">Mola</button>
          </div>
          <div class="gpomo-prefs">${(()=>{const pr=getPomoPrefs();return `
            <button type="button" class="gpomo-pref ${pr.rail?'on':''}" onclick="togglePomoPref('rail')" title="AgyCal kapalıyken sol kenar çubuğunda geri sayım halkası göster">${pr.rail?'✓':'○'} Sol Rail Halkası</button>
            <button type="button" class="gpomo-pref ${pr.title?'on':''}" onclick="togglePomoPref('title')" title="Sayacı tarayıcı/pencere başlığında göster">${pr.title?'✓':'○'} Pencere Başlığı</button>
          `;})()}</div>
        </div>
      </div>

      <!-- Seçili Günün Görev & Etkinlik Listesi -->
      <div class="gcal-sec">
        <div class="gcal-sec-hd"><span>GÜNÜN PLANI (${dayEvs.length})</span><span style="color:var(--cu);cursor:pointer" onclick="gcalAskAiForDay('${iso}')">✨ AI ile Günü Planla</span></div>
        ${dayEvs.length?dayEvs.map(e=>{
          const k=GCAL_KINDS[e.kind]||GCAL_KINDS.task;
          const eta=gcalFormatEta(e);
          return `<div class="gag-card" style="padding:8px 11px" onclick="openCalModal('${e.id}')">
            ${!e.recurring?`<input type="checkbox" ${e.done?'checked':''} onclick="event.stopPropagation();gcalToggleDone(${e.id})" style="accent-color:var(--cu);cursor:pointer">`:`<span class="gag-dot" style="background:${k.color}"></span>`}
            <div style="flex:1;min-width:0">
              <div style="font-size:12.5px;font-weight:600;${e.done?'text-decoration:line-through;opacity:.55':''}">${k.icon} ${e.title}</div>
              <div style="font:11px var(--mono);color:var(--mut)">${e.allDay?'Tüm Gün':`${e.start}–${e.end}`}${e.loc?' · 📍 '+e.loc:''}</div>
            </div>
            <span class="gag-eta ${eta.state}" data-date="${e.date||iso}" data-start="${e.start||''}" data-end="${e.end||''}" data-allday="${e.allDay?'1':'0'}" data-done="${e.done?'1':'0'}" title="${eta.title}">${eta.text}</span>
            <button class="gcal-icbtn" onclick="event.stopPropagation();gcalStartPomoFor('${e.title.replace(/'/g,"\\'")}')" title="Bu görev için Pomodoro başlat">⏱</button>
          </div>`;
        }).join(''):`<div style="padding:14px;border:1px dashed var(--line);border-radius:10px;color:var(--mut);font-size:12.5px;text-align:center">Bu gün için kayıtlı sınav veya görev yok. Zaman çizelgesinde bir saate tıklayarak ekleyebilirsin.</div>`}
      </div>

      <!-- İlgili Kasa Notları -->
      <div class="gcal-sec">
        <div class="gcal-sec-hd"><span>İLGİLİ DERS NOTLARI &amp; KAYNAKLAR</span></div>
        ${relatedNotes.map(([id,pg])=>`
          <div class="gag-card" style="padding:7px 10px" onclick="openPage('${id}',true,{newTab:true})">
            <span>${pg.i||'📄'}</span>
            <div style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px">${pg.t}</div>
            <span style="font:10px var(--mono);color:var(--cu)">${pg.folder||''} ↗</span>
          </div>
        `).join('')}
      </div>
    </div>
  </div>`;
}

function renderAgendaStage(){
  const todayIso=gcalTodayISO();
  let list=calEvents.filter(e=>GCAL.kinds[e.kind]!==false);
  if(GCAL.kasaFilter!=='all') list=list.filter(e=>e.kasa===GCAL.kasaFilter);
  if(GCAL.agendaFilter==='exam') list=list.filter(e=>e.kind==='exam'||e.kind==='lab');
  if(GCAL.agendaFilter==='pending') list=list.filter(e=>!e.done);
  if(GCAL.agendaFilter==='done') list=list.filter(e=>e.done);
  if(GCAL.search){
    const q=GCAL.search.toLowerCase();
    list=list.filter(e=>`${e.title} ${e.loc||''} ${e.desc||''} ${gcalKasaTitle(e.kasa)}`.toLowerCase().includes(q));
  }
  list.sort((a,b)=>a.date.localeCompare(b.date)||gcalMin(a.start)-gcalMin(b.start));

  const byDate={};
  list.forEach(e=>{ (byDate[e.date]=byDate[e.date]||[]).push(e); });
  const dates=Object.keys(byDate).sort();
  const anchorIso=dates.find(iso=>iso>=todayIso)||dates[dates.length-1]||'';

  return `<div class="gagenda">
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding-bottom:10px;border-bottom:1px solid var(--line)">
      <div>
        <h2 style="font-size:20px;letter-spacing:-.02em">📋 Akademik Planlama &amp; Sınav Ajandası</h2>
        <div style="font-size:12.5px;color:var(--mut)">Tüm vize, lab, proje teslimi ve çalışma bloklarının kronolojik yol haritası</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <div class="gcal-seg">
          <button class="${GCAL.agendaFilter==='all'?'on':''}" onclick="GCAL.agendaFilter='all';renderCal($('#main'),false)">Tümü (${calEvents.length})</button>
          <button class="${GCAL.agendaFilter==='exam'?'on':''}" onclick="GCAL.agendaFilter='exam';renderCal($('#main'),false)">🔴 Sınav &amp; Lab</button>
          <button class="${GCAL.agendaFilter==='pending'?'on':''}" onclick="GCAL.agendaFilter='pending';renderCal($('#main'),false)">⏳ Bekleyenler</button>
          <button class="${GCAL.agendaFilter==='done'?'on':''}" onclick="GCAL.agendaFilter='done';renderCal($('#main'),false)">✓ Tamamlananlar</button>
        </div>
        <button class="gcal-btn" onclick="const a=document.getElementById('gagTodayAnchor');if(a)a.scrollIntoView({behavior:'smooth',block:'start'})">📅 Bugüne Git</button>
        <button class="gcal-btn pri" onclick="gcalAskAiStudyPlan()">✨ AI Çalışma Programı Çıkar</button>
      </div>
    </div>
    ${dates.length?dates.map(iso=>{
      const d=gcalFromISO(iso);
      const diff=gcalDiffDays(iso,todayIso);
      const isToday=diff===0;
      const relTxt=diff===0?'BUGÜN':diff===1?'YARIN':diff===-1?'DÜN':diff>1?`${diff} gün sonra`:`${Math.abs(diff)} gün önce`;
      const anchorAttr=iso===anchorIso?' id="gagTodayAnchor"':'';
      return `<div class="gag-day"${anchorAttr}>
        <div class="gag-date ${isToday?'today':''}">
          <span class="dnum">${d.getDate()}</span>
          <div>
            <div class="dmeta">${GCAL_MONTHS_SHORT[d.getMonth()]} · ${GCAL_DAYS[gcalDowMon(d)]}</div>
            <div style="font:600 10.5px var(--mono);color:${isToday?'var(--cu)':diff>0&&diff<=7?'var(--err)':'var(--mut)'}">${relTxt}</div>
          </div>
        </div>
        <div class="gag-list">
          ${byDate[iso].map(e=>{
            const k=GCAL_KINDS[e.kind]||GCAL_KINDS.task;
            return `<div class="gag-card" onclick="openCalModal('${e.id}')">
              <input type="checkbox" ${e.done?'checked':''} onclick="event.stopPropagation();gcalToggleDone(${e.id})" style="accent-color:var(--cu);width:15px;height:15px;cursor:pointer" title="Tamamlandı olarak işaretle">
              <span class="gag-dot" style="background:${k.color}"></span>
              <span class="gag-time">${e.allDay?'Tüm Gün':`${e.start} – ${e.end}`}</span>
              <div style="flex:1;min-width:0">
                <div style="font-weight:600;font-size:13.5px;${e.done?'text-decoration:line-through;opacity:.55':''}">${k.icon} ${e.title}</div>
                ${e.desc?`<div style="font-size:12px;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${e.desc}</div>`:''}
              </div>
              ${e.loc?`<span style="font:11px var(--mono);color:var(--mut);padding:2px 7px;background:var(--bg2);border-radius:6px;white-space:nowrap">📍 ${e.loc}</span>`:''}
              ${e.kasa?`<span class="pdf-badge" onclick="event.stopPropagation();enterKasa('${e.kasa}','write')" title="Dersin kasasına git">❖ ${gcalKasaTitle(e.kasa)}</span>`:''}
              <button class="gcal-btn" style="padding:3px 8px;font-size:11px" onclick="event.stopPropagation();gcalPrepWithAi(${e.id})" title="AI ile bu sınava/göreve çalış">✨ Hazırlan</button>
            </div>`;
          }).join('')}
        </div>
      </div>`;
    }).join(''):`<div style="padding:40px;text-align:center;color:var(--mut)">Seçili filtreye uygun etkinlik bulunamadı.</div>`}
  </div>`;
}

function gcalIsoWeek(d){
  const t=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()));
  const day=t.getUTCDay()||7;
  t.setUTCDate(t.getUTCDate()+4-day);
  const yStart=new Date(Date.UTC(t.getUTCFullYear(),0,1));
  return Math.ceil((((t-yStart)/86400000)+1)/7);
}

function gprogMonthBanner(m,y){
  const scenes=[
    // 0: Ocak - Karlı yıldızlı gece, dağlar, çamlar, kulübe ve küçük uçak
    {bg:'linear-gradient(160deg,#152238 0%,#1f3354 60%,#2c4870 100%)',svg:`
      <circle cx="310" cy="24" r="14" fill="#fef3c7" opacity=".9"/>
      <circle cx="315" cy="21" r="12" fill="#1f3354"/>
      <circle cx="95" cy="20" r="1.6" fill="#fff" opacity=".8"/><circle cx="155" cy="14" r="1.2" fill="#fff" opacity=".6"/><circle cx="230" cy="26" r="1.5" fill="#fff" opacity=".75"/><circle cx="380" cy="18" r="1.4" fill="#fff" opacity=".7"/><circle cx="430" cy="30" r="1.8" fill="#fff" opacity=".8"/>
      <path d="M0,128 L0,82 L75,48 L155,86 L245,42 L340,84 L430,52 L520,80 L520,128 Z" fill="#2a4060"/>
      <path d="M0,128 L0,96 Q120,76 250,98 T520,88 L520,128 Z" fill="#dbeafe" opacity=".9"/>
      <path d="M0,128 L0,108 Q180,94 350,110 T520,104 L520,128 Z" fill="#f8fafc"/>
      <polygon points="62,102 74,66 86,102" fill="#1e3a2f"/><polygon points="82,104 92,74 102,104" fill="#254b3c"/>
      <polygon points="410,100 424,60 438,100" fill="#1e3a2f"/><polygon points="436,103 448,70 460,103" fill="#254b3c"/>
      <rect x="190" y="84" width="28" height="18" rx="2" fill="#7c2d12"/><polygon points="186,85 204,70 222,85" fill="#9a3412"/><rect x="200" y="90" width="8" height="12" fill="#fde68a"/>
    `},
    // 1: Şubat - Kış tepeleri, buz gölü ve uçan kuşlar
    {bg:'linear-gradient(160deg,#1e3a5f 0%,#3a608f 60%,#7aa6cc 100%)',svg:`
      <circle cx="410" cy="34" r="18" fill="#fde68a" opacity=".85"/>
      <path d="M0,128 L0,78 Q90,46 185,78 T380,66 L520,84 L520,128 Z" fill="#cbd5e1" opacity=".45"/>
      <path d="M0,128 L0,94 Q130,78 270,96 T520,90 L520,128 Z" fill="#e2e8f0"/>
      <path d="M0,128 L0,110 Q200,100 360,112 T520,106 L520,128 Z" fill="#f1f5f9"/>
      <path d="M120,42 Q126,36 132,42 Q138,36 144,42" stroke="#fff" stroke-width="1.8" fill="none" opacity=".8"/>
      <path d="M158,32 Q163,27 168,32 Q173,27 178,32" stroke="#fff" stroke-width="1.5" fill="none" opacity=".7"/>
      <polygon points="330,98 342,64 354,98" fill="#334155"/><polygon points="350,100 360,72 370,100" fill="#475569"/>
    `},
    // 2: Mart - Bahar başlangıcı, kiraz çiçekleri ve rüzgarlı tepe
    {bg:'linear-gradient(160deg,#2d5a4c 0%,#4b8b72 60%,#8fc9a3 100%)',svg:`
      <circle cx="420" cy="32" r="20" fill="#fef08a" opacity=".9"/>
      <path d="M0,128 L0,88 Q120,62 240,90 T520,76 L520,128 Z" fill="#3f7d58"/>
      <path d="M0,128 L0,104 Q170,86 340,104 T520,96 L520,128 Z" fill="#5aa469"/>
      <rect x="86" y="72" width="6" height="36" fill="#5c4033"/>
      <circle cx="89" cy="64" r="20" fill="#fbcfe8"/><circle cx="74" cy="70" r="14" fill="#f9a8d4"/><circle cx="104" cy="70" r="14" fill="#f9a8d4"/>
      <polygon points="310,30 326,42 310,56 294,42" fill="#fb7185"/><path d="M310,56 Q315,74 306,90" stroke="#fff" stroke-width="1.4" fill="none" opacity=".7"/>
    `},
    // 3: Nisan - Yağmur bulutları, gökkuşağı ve filizler
    {bg:'linear-gradient(160deg,#2b4c7e 0%,#4a7ab5 60%,#89b4e0 100%)',svg:`
      <path d="M180,105 A95,95 0 0,1 370,105" stroke="#fca5a5" stroke-width="5" fill="none" opacity=".55"/>
      <path d="M188,105 A87,87 0 0,1 362,105" stroke="#fde047" stroke-width="5" fill="none" opacity=".55"/>
      <path d="M196,105 A79,79 0 0,1 354,105" stroke="#86efac" stroke-width="5" fill="none" opacity=".55"/>
      <path d="M0,128 L0,96 Q140,76 280,98 T520,92 L520,128 Z" fill="#3b7a57"/>
      <path d="M0,128 L0,110 Q200,98 380,112 T520,108 L520,128 Z" fill="#4d9b6a"/>
      <circle cx="110" cy="36" r="16" fill="#fff" opacity=".85"/><circle cx="128" cy="34" r="20" fill="#fff" opacity=".9"/><circle cx="148" cy="38" r="15" fill="#fff" opacity=".85"/>
    `},
    // 4: Mayıs - Çiçekli çayır ve sıcak güneş
    {bg:'linear-gradient(160deg,#1f6f50 0%,#3da36d 55%,#9be29f 100%)',svg:`
      <circle cx="430" cy="34" r="22" fill="#fde047" opacity=".95"/>
      <path d="M0,128 L0,90 Q130,68 260,92 T520,82 L520,128 Z" fill="#2e8b57"/>
      <path d="M0,128 L0,106 Q170,92 340,108 T520,100 L520,128 Z" fill="#43aa68"/>
      <circle cx="80" cy="108" r="4" fill="#fef08a"/><circle cx="135" cy="112" r="4" fill="#f9a8d4"/><circle cx="215" cy="106" r="4" fill="#fff"/><circle cx="290" cy="114" r="4" fill="#fde047"/><circle cx="370" cy="108" r="4" fill="#f9a8d4"/>
    `},
    // 5: Haziran - Deniz, yelkenli ve yaz güneşi
    {bg:'linear-gradient(160deg,#0f4c81 0%,#1f78b4 55%,#67b7dc 100%)',svg:`
      <circle cx="425" cy="32" r="20" fill="#fde047" opacity=".95"/>
      <path d="M0,128 L0,88 Q120,76 260,88 T520,86 L520,128 Z" fill="#0ea5e9"/>
      <path d="M0,128 L0,104 Q140,94 280,104 T520,102 L520,128 Z" fill="#0284c7"/>
      <polygon points="220,84 220,42 252,78" fill="#fff"/><polygon points="216,84 216,50 194,80" fill="#e0f2fe"/>
      <path d="M188,84 L258,84 L248,94 L198,94 Z" fill="#f97316"/>
    `},
    // 6: Temmuz - Dağ kampı, çadır ve yaz gökyüzü
    {bg:'linear-gradient(160deg,#1d4ed8 0%,#3b82f6 55%,#93c5fd 100%)',svg:`
      <circle cx="110" cy="34" r="20" fill="#fef08a"/>
      <path d="M0,128 L0,84 L95,44 L190,88 L295,38 L405,86 L520,56 L520,128 Z" fill="#1e3a8a" opacity=".55"/>
      <path d="M0,128 L0,98 Q180,82 360,102 T520,94 L520,128 Z" fill="#15803d"/>
      <polygon points="270,104 300,68 330,104" fill="#f59e0b"/><polygon points="292,104 300,80 308,104" fill="#78350f"/>
      <polygon points="370,102 384,66 398,102" fill="#14532d"/>
    `},
    // 7: Ağustos - Altın gün batımı ve palmiyeler
    {bg:'linear-gradient(160deg,#7c2d12 0%,#ea580c 55%,#fbbf24 100%)',svg:`
      <circle cx="260" cy="84" r="34" fill="#fef08a" opacity=".92"/>
      <path d="M0,128 L0,94 Q140,80 280,96 T520,90 L520,128 Z" fill="#9a3412"/>
      <path d="M0,128 L0,110 Q200,98 380,112 T520,106 L520,128 Z" fill="#431407"/>
      <path d="M405,108 Q412,76 420,56" stroke="#290d04" stroke-width="5" fill="none"/>
      <path d="M420,56 Q395,48 382,62 M420,56 Q442,46 456,60 M420,56 Q418,36 432,34 M420,56 Q400,66 394,78" stroke="#290d04" stroke-width="3" fill="none"/>
    `},
    // 8: Eylül - Sonbahar tepeleri ve dökülen yapraklar
    {bg:'linear-gradient(160deg,#78350f 0%,#b45309 55%,#f59e0b 100%)',svg:`
      <circle cx="415" cy="36" r="18" fill="#fef3c7" opacity=".9"/>
      <path d="M0,128 L0,88 Q120,62 250,90 T520,80 L520,128 Z" fill="#92400e"/>
      <path d="M0,128 L0,106 Q170,90 340,108 T520,98 L520,128 Z" fill="#78350f"/>
      <circle cx="96" cy="70" r="22" fill="#ea580c"/><circle cx="122" cy="76" r="16" fill="#dc2626"/><rect x="104" y="84" width="6" height="24" fill="#451a03"/>
      <ellipse cx="220" cy="48" rx="5" ry="2.5" fill="#fed7aa" transform="rotate(25 220 48)"/><ellipse cx="275" cy="64" rx="5" ry="2.5" fill="#fca5a5" transform="rotate(-20 275 64)"/>
    `},
    // 9: Ekim - Kızıl orman ve sonbahar sisi
    {bg:'linear-gradient(160deg,#4c1d24 0%,#88292f 55%,#d97706 100%)',svg:`
      <path d="M0,128 L0,84 Q110,56 230,88 T520,76 L520,128 Z" fill="#7f1d1d" opacity=".7"/>
      <path d="M0,128 L0,102 Q160,84 320,104 T520,94 L520,128 Z" fill="#450a0a"/>
      <polygon points="70,104 86,58 102,104" fill="#b45309"/><polygon points="100,106 114,66 128,106" fill="#dc2626"/>
      <polygon points="360,102 376,56 392,102" fill="#b45309"/><polygon points="392,104 406,66 420,104" fill="#991b1b"/>
      <circle cx="240" cy="108" r="7" fill="#f97316"/><circle cx="256" cy="110" r="5" fill="#fb923c"/>
    `},
    // 10: Kasım - Puslu geç sonbahar tepeleri ve rüzgar
    {bg:'linear-gradient(160deg,#2c3e50 0%,#4a607a 55%,#8fa3b8 100%)',svg:`
      <circle cx="385" cy="36" r="18" fill="#fde68a" opacity=".75"/>
      <path d="M0,128 L0,86 Q125,58 260,88 T520,78 L520,128 Z" fill="#3b4d61"/>
      <path d="M0,128 L0,104 Q180,88 350,106 T520,98 L520,128 Z" fill="#2b3a4a"/>
      <path d="M90,104 L90,68 M90,82 L76,70 M90,78 L104,68" stroke="#1e293b" stroke-width="3" fill="none"/>
      <path d="M180,46 Q240,40 295,48" stroke="#e2e8f0" stroke-width="1.5" fill="none" opacity=".45"/>
      <path d="M210,58 Q265,52 325,60" stroke="#e2e8f0" stroke-width="1.2" fill="none" opacity=".35"/>
    `},
    // 11: Aralık - Karlı çam ormanı ve kutup ışıkları
    {bg:'linear-gradient(160deg,#0f172a 0%,#1e3a5f 55%,#2dd4bf 100%)',svg:`
      <path d="M40,48 Q150,12 260,44 T480,26" stroke="#5eead4" stroke-width="16" fill="none" opacity=".22" stroke-linecap="round"/>
      <circle cx="90" cy="22" r="1.5" fill="#fff" opacity=".85"/><circle cx="195" cy="16" r="1.3" fill="#fff" opacity=".7"/><circle cx="330" cy="24" r="1.7" fill="#fff" opacity=".85"/><circle cx="430" cy="18" r="1.4" fill="#fff" opacity=".75"/>
      <path d="M0,128 L0,92 Q140,74 280,94 T520,86 L520,128 Z" fill="#cbd5e1"/>
      <path d="M0,128 L0,108 Q190,96 360,110 T520,104 L520,128 Z" fill="#f1f5f9"/>
      <polygon points="65,108 80,62 95,108" fill="#0f5132"/><polygon points="94,110 107,72 120,110" fill="#146c43"/>
      <polygon points="390,106 406,58 422,106" fill="#0f5132"/><polygon points="420,108 434,68 448,108" fill="#146c43"/>
    `}
  ];
  const sc=scenes[m%12];
  return `<div class="gprog-month" style="background:${sc.bg}">
    <div class="gprog-month-title">${GCAL_MONTHS[m]} ${y}</div>
    <svg class="gprog-month-art" viewBox="0 0 520 128" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${sc.svg}</svg>
  </div>`;
}

let _gprogState=null;

function gprogBuildRange(startDt,endDt,todayIso,st){
  let html='';
  for(let dt=new Date(startDt);dt<=endDt;dt=gcalAddDays(dt,1)){
    const iso=gcalToISO(dt);
    const m=dt.getMonth(), y=dt.getFullYear();
    if(m!==st.curMonth){
      st.curMonth=m;
      html+=gprogMonthBanner(m,y);
    }
    const dow=gcalDowMon(dt);
    const wStart=gcalAddDays(dt,-dow);
    const wEnd=gcalAddDays(wStart,6);
    const wKey=gcalToISO(wStart);
    const evs=getAllEventsForDate(iso);
    const isToday=iso===todayIso;
    const isAnchor=!st.anchorSet&&iso>=todayIso;
    if(isAnchor) st.anchorSet=true;

    if(wKey!==st.lastWeekKey){
      st.lastWeekKey=wKey;
      const wNo=gcalIsoWeek(dt);
      const sameMon=wStart.getMonth()===wEnd.getMonth();
      const rangeTxt=sameMon
        ?`${wStart.getDate()} – ${wEnd.getDate()} ${GCAL_MONTHS_SHORT[wEnd.getMonth()]}`
        :`${wStart.getDate()} ${GCAL_MONTHS_SHORT[wStart.getMonth()]} – ${wEnd.getDate()} ${GCAL_MONTHS_SHORT[wEnd.getMonth()]}`;
      html+=`<div class="gprog-week">${wNo}. Hafta, ${rangeTxt}</div>`;
    }
    if(!evs.length && !isToday) continue;

    const anchorAttr=isAnchor?' id="gprogTodayAnchor"':'';
    const dayAbbr=GCAL_DAYS[dow];
    html+=`<div class="gprog-day ${isToday?'today':''}"${anchorAttr}>
      <div class="gprog-date">
        <span class="dn">${dayAbbr}</span>
        <span class="dd">${dt.getDate()}</span>
      </div>
      <div class="gprog-list">
        ${evs.length?evs.map(e=>{
          const k=GCAL_KINDS[e.kind]||GCAL_KINDS.task;
          const timeTxt=e.allDay?'Tüm Gün':`${e.start}–${e.end}`;
          return `<div class="gprog-ev ${e.done?'done':''}" onclick="openCalModal('${e.id}')" style="background:${k.solid}">
            <div class="gprog-ev-title">${k.icon} ${e.title}</div>
            <div class="gprog-ev-sub">${timeTxt}${e.loc?` · ${e.loc}`:''}</div>
          </div>`;
        }).join(''):`<div class="gprog-empty" onclick="openCalModal(null,'${iso}')">Bugün için etkinlik yok · eklemek için tıkla</div>`}
      </div>
    </div>`;
  }
  return html;
}

function gprogAppendMore(){
  if(!_gprogState||_gprogState.loading) return;
  const inner=document.getElementById('gprogInner');
  if(!inner) return;
  _gprogState.loading=true;
  const nextStart=gcalAddDays(_gprogState.endDt,1);
  const nextEnd=new Date(nextStart.getFullYear(),nextStart.getMonth()+3,0,12,0,0);
  const chunk=gprogBuildRange(nextStart,nextEnd,gcalTodayISO(),_gprogState);
  _gprogState.endDt=nextEnd;
  if(chunk) inner.insertAdjacentHTML('beforeend',chunk);
  _gprogState.loading=false;
}

let _gprogRaf=0;
function gprogUpdateParallax(sc){
  if(!sc) return;
  const sr=sc.getBoundingClientRect();
  const mid=sr.top+sr.height*0.5;
  const updates=[];
  sc.querySelectorAll('.gprog-month').forEach(m=>{
    const r=m.getBoundingClientRect();
    if(r.bottom<sr.top-80||r.top>sr.bottom+80) return;
    const art=m.querySelector('.gprog-month-art');
    if(!art) return;
    const shift=Math.max(-18,Math.min(18,-((r.top+r.bottom)*0.5-mid)*0.07));
    updates.push([art,shift]);
  });
  for(let i=0;i<updates.length;i++){
    updates[i][0].style.transform=`translate3d(0,${updates[i][1].toFixed(1)}px,0) scale(1.18)`;
  }
}

function gprogOnScroll(el){
  if(!el) return;
  if(el.scrollTop+el.clientHeight>=el.scrollHeight-420) gprogAppendMore();
  if(!_gprogRaf){
    _gprogRaf=requestAnimationFrame(()=>{ _gprogRaf=0; gprogUpdateParallax(el); });
  }
}

function gprogInit(){
  const sc=document.querySelector('.gprog');
  if(!sc) return;
  gprogUpdateParallax(sc);
}

function renderScheduleStage(){
  const todayIso=gcalTodayISO();
  const cur=gcalFromISO(GCAL.cursor);
  const start=new Date(cur.getFullYear(),cur.getMonth(),1,12,0,0);
  const end=new Date(cur.getFullYear(),cur.getMonth()+4,0,12,0,0);
  _gprogState={curMonth:-1,lastWeekKey:'',anchorSet:false,endDt:end,loading:false};
  const html=gprogBuildRange(start,end,todayIso,_gprogState);
  return `<div class="gprog" onscroll="gprogOnScroll(this)"><div class="gprog-inner" id="gprogInner">${html}</div></div>`;
}

function renderSemesterStage(){
  const baseYear=gcalFromISO(GCAL.cursor).getFullYear();
  const semMonths=[
    {y:baseYear,m:9},  // Ekim
    {y:baseYear,m:10}, // Kasım
    {y:baseYear,m:11}, // Aralık
    {y:baseYear+1,m:0} // Ocak
  ];
  const exams=calEvents.filter(e=>e.kind==='exam').length;
  const labs=calEvents.filter(e=>e.kind==='lab').length;
  const tasks=calEvents.filter(e=>e.kind==='task'||e.kind==='study').length;
  const doneCount=calEvents.filter(e=>e.done).length;
  const todayIso=gcalTodayISO();

  const monthCards=semMonths.map(({y,m})=>{
    const first=new Date(y,m,1,12,0,0);
    const offset=gcalDowMon(first);
    const start=gcalAddDays(first,-offset);
    let cells=GCAL_DAYS.map(d=>`<div class="gmini-dh">${d[0]}</div>`).join('');
    for(let i=0;i<42;i++){
      const cur=gcalAddDays(start,i);
      const iso=gcalToISO(cur);
      const isOther=cur.getMonth()!==m;
      const evs=calEvents.filter(e=>e.date===iso);
      const hasExam=evs.some(e=>e.kind==='exam');
      const hasLab=evs.some(e=>e.kind==='lab');
      const hasTask=evs.length>0;
      const bg=isOther?'transparent':hasExam?'#ff6b6b38':hasLab?'#52b78838':hasTask?'#e0a45835':'transparent';
      const bd=iso===todayIso?'2px solid var(--cu)':hasExam?'1px solid #ff6b6b':hasLab?'1px solid #52b788':'0';
      cells+=`<div class="gmini-d ${isOther?'dim':''}" style="background:${bg};border:${bd}" onclick="gcalSelectDate('${iso}','month')" title="${iso}${evs.length?' · '+evs.map(x=>x.title).join(', '):''}">${cur.getDate()}</div>`;
    }
    return `<div class="gmini" style="padding:14px">
      <div class="gmini-hd" style="font-size:14px;margin-bottom:10px">
        <span>${GCAL_MONTHS[m]} ${y}</span>
        <span style="font:11px var(--mono);color:var(--cu)">${calEvents.filter(e=>e.date.startsWith(`${y}-${gcalPad(m+1)}`)).length} etkinlik</span>
      </div>
      <div class="gmini-grid" style="gap:4px">${cells}</div>
    </div>`;
  }).join('');

  return `<div class="gsem">
    <div>
      <h2 style="font-size:21px;letter-spacing:-.02em">🎓 Akademik Dönem Haritası &amp; Yoğunluk Radarı</h2>
      <div style="font-size:12.5px;color:var(--mut)">4 aylık Güz/Kış dönemi sınav yoğunluğu ısı haritası — bir güne tıklayarak o aya/güne odaklanabilirsin</div>
    </div>
    <div class="gsem-stats">
      <div class="gsem-stat"><span style="font:11px var(--mono);color:var(--mut)">TOPLAM SINAV / VİZE</span><b style="color:${gcalInk(GCAL_KINDS.exam)}">${exams}</b><small style="color:var(--mut)">Kırmızı işaretli günler</small></div>
      <div class="gsem-stat"><span style="font:11px var(--mono);color:var(--mut)">LAB &amp; DENEY</span><b style="color:${gcalInk(GCAL_KINDS.lab)}">${labs}</b><small style="color:var(--mut)">Yeşil işaretli günler</small></div>
      <div class="gsem-stat"><span style="font:11px var(--mono);color:var(--mut)">ÖDEV &amp; ÇALIŞMA BLOĞU</span><b style="color:${gcalInk(GCAL_KINDS.task)}">${tasks}</b><small style="color:var(--mut)">Kehribar işaretli günler</small></div>
      <div class="gsem-stat"><span style="font:11px var(--mono);color:var(--mut)">TAMAMLAMA ORANI</span><b style="color:var(--ok)">${calEvents.length?Math.round(doneCount/calEvents.length*100):0}%</b><small style="color:var(--mut)">${doneCount}/${calEvents.length} tamamlandı</small></div>
    </div>
    <div class="gsem-months">${monthCards}</div>
  </div>`;
}

function gcalApplySavedWidths(){
  const sw=Number(localStorage.getItem('agydesk_gcal_side_w')||0);
  const cw=Number(localStorage.getItem('agydesk_gcal_cockpit_w')||0);
  if(sw>=180 && sw<=440) document.documentElement.style.setProperty('--gcal-side-w',sw+'px');
  if(cw>=360 && cw<=640) document.documentElement.style.setProperty('--gcal-cockpit-w',cw+'px');
  else if(cw>0 && cw<360){
    document.documentElement.style.setProperty('--gcal-cockpit-w','360px');
    localStorage.setItem('agydesk_gcal_cockpit_w','360');
  }
}
function gcalStartResize(ev,which){
  if(ev.button!==0) return;
  ev.preventDefault();
  const handle=ev.currentTarget;
  handle.classList.add('on');
  document.body.style.cursor='col-resize';
  const startX=ev.clientX;
  const target=which==='side'?$('.gcal-side'):$('.gday-cockpit');
  const startW=target?target.getBoundingClientRect().width:(which==='side'?256:380);
  const onMove=e=>{
    const dx=e.clientX-startX;
    const raw=which==='side'?(startW+dx):(startW-dx);
    const min=which==='side'?180:360, max=which==='side'?440:640;
    const w=Math.round(Math.max(min,Math.min(max,raw)));
    const prop=which==='side'?'--gcal-side-w':'--gcal-cockpit-w';
    const key=which==='side'?'agydesk_gcal_side_w':'agydesk_gcal_cockpit_w';
    document.documentElement.style.setProperty(prop,w+'px');
    localStorage.setItem(key,String(w));
  };
  const onUp=()=>{
    handle.classList.remove('on');
    document.body.style.cursor='';
    window.removeEventListener('mousemove',onMove);
    window.removeEventListener('mouseup',onUp);
  };
  window.addEventListener('mousemove',onMove);
  window.addEventListener('mouseup',onUp);
}
function gcalResetResize(which){
  const prop=which==='side'?'--gcal-side-w':'--gcal-cockpit-w';
  const key=which==='side'?'agydesk_gcal_side_w':'agydesk_gcal_cockpit_w';
  document.documentElement.style.removeProperty(prop);
  localStorage.removeItem(key);
}

async function renderCal(m,fetchApi=true,opts={}){
  if(!m) m=$('#main');
  gcalApplySavedWidths();
  if(fetchApi&&!calLoaded) await loadCalEvents(false);
  if(!GCAL.miniMonth) GCAL.miniMonth=gcalFromISO(GCAL.cursor);
  if(typeof renderTabs==='function') renderTabs();

  const stageHtml=GCAL.view==='day'?renderDayStage()
    :GCAL.view==='week'?renderWeekStage()
    :GCAL.view==='schedule'?renderScheduleStage()
    :GCAL.view==='agenda'?renderAgendaStage()
    :GCAL.view==='semester'?renderSemesterStage()
    :renderMonthStage();

  const p=GCAL.pomo;
  const pomoMm=gcalPad(Math.floor(p.sec/60)), pomoSs=gcalPad(p.sec%60);
  const nowDt=new Date();
  const curMonShort=GCAL_MONTHS[nowDt.getMonth()].slice(0,3).toUpperCase();
  const conflicts=gcalDetectConflicts();
  const prevSideScroll=m.querySelector('.gcal-side')?.scrollTop||0;
  const prevWeekScroll=m.querySelector('#gweekScroll')?.scrollTop;
  const prevAgendaEl=m.querySelector('.gagenda');
  const prevAgendaScroll=prevAgendaEl?prevAgendaEl.scrollTop:null;
  const prevProgEl=m.querySelector('.gprog');
  const prevProgScroll=prevProgEl?prevProgEl.scrollTop:null;

  m.innerHTML=`<div class="gcal ${GCAL.sideOpen?'':'no-side'}">
    <!-- Üst AgyCal Araç Çubuğu -->
    <div class="gcal-top">
      <button class="gcal-icbtn" onclick="gcalToggleSide()" title="Sol Mini Takvim &amp; Filtre Panelini Aç/Kapat">☰</button>
      <div class="gcal-brand">
        <div class="gic">
          <div class="gic-m">${curMonShort}</div>
          <div class="gic-d">${nowDt.getDate()}</div>
        </div>
        <span class="gcal-brand-txt"><b>Agy</b><span>Cal</span></span>
        <span class="gcal-brand-badge">PRO</span>
      </div>
      <div class="gcal-nav">
        <button class="gcal-btn" onclick="gcalGoToday()" title="Bugüne Git (Kısayol: T)">Bugün</button>
        <button class="gcal-icbtn" onclick="gcalStep(-1)" title="Önceki Dönem (Kısayol: ←)">◀</button>
        <button class="gcal-icbtn" onclick="gcalStep(1)" title="Sonraki Dönem (Kısayol: →)">▶</button>
      </div>
      <div class="gcal-title">${gcalHeaderTitle()}</div>

      ${conflicts.length?`<span class="acal-tab-pill exam" style="padding:3px 8px;font-size:11px;cursor:pointer" onclick="gcalSelectDate('${conflicts[0].date}','day')" title="${conflicts.map(c=>c.label).join(' | ')}">⚠️ ${conflicts.length} Saat Çakışması</span>`:''}

      <span style="flex:1"></span>

      <div class="gcal-search">
        <i>🔍</i>
        <input id="gcalSearchIn" value="${GCAL.search.replace(/"/g,'&quot;')}" placeholder="AgyCal'de ara…" oninput="GCAL.search=this.value;renderCalStageOnly()">
      </div>

      <button class="gcal-btn ${GCAL.showSchedule?'on':''}" onclick="gcalToggleSchedule()" title="Haftalık sabit EEM ders programını takvimde göster/gizle">🎓 Ders Programı</button>

      <button class="gcal-btn ${p.running?'on':''}" onclick="gcalSetView('day')" title="Günlük Odak &amp; Pomodoro Sayacı">⏱ <span id="gcalTopPomo">${pomoMm}:${pomoSs}</span></button>

      <button class="gcal-btn" onclick="gcalExportICS()" title="AgyCal takvimini .ics olarak indir (Google/Apple/Telefon Takvimine aktar)">📲 .ics</button>

      <div class="gcal-dd" id="gcalViewDd"><button class="gcal-btn" onclick="event.stopPropagation();const dd=document.getElementById('gcalViewDd');const host=dd.closest('.gcal');const r=dd.getBoundingClientRect();const hr=host?host.getBoundingClientRect():{left:0,right:innerWidth};dd.classList.toggle('align-right',(hr.right-r.left)<180&&(r.right-hr.left)>=180);dd.classList.toggle('open')" title="Görünüm Değiştir (D/W/M/P/A/Y)">${({day:'Gün',week:'Hafta',month:'Ay',schedule:'Program',agenda:'Planlama',semester:'Dönem'})[GCAL.view]||'Ay'} ▾</button><div class="gcal-dd-menu">${[['day','Gün','D'],['week','Hafta','W'],['month','Ay','M'],['schedule','Program','P'],['agenda','Planlama','A'],['semester','Dönem','Y']].map(v=>`<button class="${GCAL.view===v[0]?'on':''}" onclick="gcalSetView('${v[0]}')">${v[1]}<kbd>${v[2]}</kbd></button>`).join('')}</div></div>

      <button class="gcal-btn pri" onclick="openCalModal(null,GCAL.cursor)" title="Yeni Etkinlik / Sınav Oluştur (Kısayol: C)">＋ Oluştur</button>
    </div>

    <!-- AgyCal Doğal Dil Sihirli Komut Çubuğu -->
    <div class="gcal-smartbar">
      <div class="gcal-smart-in">
        <span style="color:var(--cu);font-size:14px">⚡</span>
        <input id="gcalSmartInput" placeholder="AgyCal Sihirli Ekle: &quot;Bugün sunumu bitir #görev&quot; veya &quot;Cuma 14:00 Yüksek Gerilim Lab #lab @D-204&quot; yazıp Enter'a bas (Kısayol: Q)" oninput="gcalSmartPreview(this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();gcalSmartSubmit();}">
        <button class="gcal-btn pri" style="padding:3px 9px;font-size:11.5px" onclick="gcalSmartSubmit()">Ekle ↵</button>
      </div>
      <div class="gcal-smart-prev" id="gcalSmartPrev">
        <span style="color:var(--mut)">Örnek: <u style="cursor:pointer;color:var(--cu)" onclick="const el=$('#gcalSmartInput');el.value='Cuma 14:00–16:00 Trafo Boşta Çalışma Deneyi #lab @D-102';gcalSmartPreview(el.value);el.focus()">Cuma 14:00 Trafo Deneyi #lab @D-102</u></span>
      </div>
    </div>

    <!-- Gövde: Sol Mini Takvim + Ana Görünüm Sahnesi -->
    <div class="gcal-body">
      <aside class="gcal-side">
        <button class="gcal-create-big" onclick="openCalModal(null,GCAL.cursor)">
          <span style="font-size:18px;line-height:1">＋</span>
          <span>Yeni Sınav / Etkinlik</span>
        </button>

        ${renderMiniCal()}

        <div class="gcal-sec">
          <div class="gcal-sec-hd">
            <span>🔥 YAKLAŞAN SINAV RADARI</span>
            <span style="color:var(--ok)">● Canlı</span>
          </div>
          ${renderExamRadar()}
        </div>

        <div class="gcal-sec">
          <div class="gcal-sec-hd"><span>TAKVİMLERİM (KATEGORİLER)</span></div>
          ${Object.values(GCAL_KINDS).map(k=>{
            const on=GCAL.kinds[k.id]!==false;
            const cnt=k.id==='lecture'?EEM_WEEKLY_SCHEDULE.length+' ders/hf':calEvents.filter(e=>e.kind===k.id).length;
            return `<div class="gcal-flt ${on?'':'off'}" data-kind="${k.id}" onclick="gcalToggleKind('${k.id}')">
              <span class="chk" style="background:${k.color}">✓</span>
              <span style="flex:1">${k.icon} ${k.label}</span>
              <small style="font:10.5px var(--mono);color:var(--mut)">${cnt}</small>
            </div>`;
          }).join('')}
        </div>

        <div class="gcal-sec">
          <div class="gcal-sec-hd"><span>DERS KASASI FİLTRESİ</span></div>
          <select class="gmodal-in" style="padding:5px 8px;font-size:12px" onchange="GCAL.kasaFilter=this.value;renderCalStageOnly()">
            ${renderKasaGroupOptions(GCAL.kasaFilter==='all'?'':GCAL.kasaFilter,'❖ Tüm Ders Kasaları').replace('value=""','value="all"')}
          </select>
        </div>

        <button class="gcal-btn" style="width:100%;justify-content:center;border-color:var(--cu);color:var(--cu);margin-top:auto" onclick="gcalAskAiStudyPlan()">
          ✨ Bu Haftayı AI ile Planla
        </button>
      </aside>
      <div class="gcal-resizer gcal-resizer-l" onmousedown="gcalStartResize(event,'side')" ondblclick="gcalResetResize('side')" title="Sürükle: Sol takvim panelini boyutlandır (Çift tık: sıfırla)"></div>

      <div class="gcal-stage" id="gcalStage">
        ${stageHtml}
      </div>
    </div>

    <!-- Etkinlik Oluşturma / Düzenleme / Detay Modalı -->
    <div class="gmodal-bg" id="gcalModalBg" onclick="if(event.target.id==='gcalModalBg')closeCalModal()">
      <div class="gmodal" id="gcalModal"></div>
    </div>
  </div>`;
  const nextSide=m.querySelector('.gcal-side');
  if(nextSide&&prevSideScroll) nextSide.scrollTop=prevSideScroll;
  const nextWeek=m.querySelector('#gweekScroll');
  if(nextWeek){
    if(typeof prevWeekScroll==='number'&&prevWeekScroll>0) nextWeek.scrollTop=prevWeekScroll;
    else requestAnimationFrame(gcalScrollToNow);
  }
  if(GCAL.view==='agenda'||GCAL.view==='schedule'){
    const prevStageScroll=GCAL.view==='agenda'?prevAgendaScroll:prevProgScroll;
    const nextStageEl=m.querySelector(GCAL.view==='agenda'?'.gagenda':'.gprog');
    const shouldJumpToday=!!(opts&&opts.scrollToToday)||prevStageScroll===null;
    if(!shouldJumpToday&&nextStageEl){
      nextStageEl.scrollTop=prevStageScroll;
      if(GCAL.view==='schedule') requestAnimationFrame(gprogInit);
    }else{
      requestAnimationFrame(()=>{
        const a=document.getElementById(GCAL.view==='agenda'?'gagTodayAnchor':'gprogTodayAnchor');
        if(a) a.scrollIntoView({block:'start'});
        if(GCAL.view==='schedule') gprogInit();
      });
    }
  }
}

function gcalScrollToNow(){
  const sc=$('#gweekScroll'); if(!sc) return;
  const now=new Date();
  const nowPx=now.getHours()*60+now.getMinutes();
  const target=Math.max(0,Math.min(sc.scrollHeight-sc.clientHeight,Math.round(nowPx-sc.clientHeight*0.38)));
  sc.scrollTop=target;
}

function renderCalStageOnly(){
  const st=$('#gcalStage');
  if(!st) return;
  const scrollSel=['.gweek-scroll','.gday-cockpit','.gagenda','.gprog','.gsem'];
  const saved=scrollSel.map(sel=>[sel,st.querySelector(sel)?.scrollTop||0]);
  st.innerHTML=GCAL.view==='day'?renderDayStage()
    :GCAL.view==='week'?renderWeekStage()
    :GCAL.view==='schedule'?renderScheduleStage()
    :GCAL.view==='agenda'?renderAgendaStage()
    :GCAL.view==='semester'?renderSemesterStage()
    :renderMonthStage();
  saved.forEach(([sel,top])=>{
    const el=st.querySelector(sel);
    if(el&&top) el.scrollTop=top;
  });
  if(GCAL.view==='schedule') gprogInit();
}

function gcalCellClick(ev,iso){
  GCAL.cursor=iso;
  $$('.gmcell').forEach(c=>c.style.outline=c.dataset.date===iso?'1.5px solid var(--cu)':'');
}

/* --- Sürükle & Bırak (Drag & Drop) ile Etkinlik Taşıma --- */
let gcalDraggedId=null;
function gcalDragStart(ev,id){
  gcalDraggedId=id;
  ev.dataTransfer.setData('text/gcal',String(id));
  ev.dataTransfer.effectAllowed='move';
}
function gcalDragOver(ev){
  ev.preventDefault();
  ev.dataTransfer.dropEffect='move';
  ev.currentTarget.classList.add('drop-hot');
}
function gcalDragLeave(ev){
  ev.currentTarget.classList.remove('drop-hot');
}
async function gcalDropOnDay(ev,targetIso){
  ev.preventDefault();
  ev.currentTarget.classList.remove('drop-hot');
  const id=Number(ev.dataTransfer.getData('text/gcal')||gcalDraggedId);
  const item=calEvents.find(x=>x.id===id);
  if(!item||item.date===targetIso) return;
  item.date=targetIso;
  item.day=gcalFromISO(targetIso).getDate();
  await persistCalEventUpdate(item);
  toast(`▦ "${item.title}" → ${targetIso} tarihine taşındı`);
}
async function gcalDropOnSlot(ev,targetIso,hour){
  ev.preventDefault();
  ev.currentTarget.classList.remove('drop-hot');
  const id=Number(ev.dataTransfer.getData('text/gcal')||gcalDraggedId);
  const item=calEvents.find(x=>x.id===id);
  if(!item) return;
  const dur=item.allDay?60:Math.max(30,gcalMin(item.end)-gcalMin(item.start));
  const newStart=hour*60;
  item.date=targetIso;
  item.day=gcalFromISO(targetIso).getDate();
  item.allDay=false;
  item.start=gcalFmtMin(newStart);
  item.end=gcalFmtMin(newStart+dur);
  await persistCalEventUpdate(item);
  toast(`▦ "${item.title}" → ${targetIso} ${item.start} saatine taşındı`);
}

async function persistCalEventUpdate(item){
  try{
    if(item.id && typeof item.id==='number'){
      await api('/api/calendar/'+item.id,null,'DELETE').catch(()=>{});
    }
    const saved=await api('/api/calendar',{
      day:item.day,
      title:item.title,
      kind:item.kind,
      kasa:packCalMeta(item)
    });
    if(saved&&saved.id) item.id=saved.id;
  }catch(e){}
  renderCal($('#main'),false);
}

/* --- Etkinlik Oluşturma / Düzenleme Modalı (Google Takvim Birebir UI) --- */
function openCalModal(evId=null,defaultDate=null,defaultStart=null){
  const bg=$('#gcalModalBg'), box=$('#gcalModal');
  if(!bg||!box) return;
  box.style.transform='';
  let ev=null;
  if(evId!==null && evId!==undefined){
    ev=calEvents.find(x=>String(x.id)===String(evId));
    if(!ev && String(evId).startsWith('lec_')){
      const parts=String(evId).split('_');
      const iso=parts[1];
      const all=getAllEventsForDate(iso);
      ev=all.find(x=>String(x.id)===String(evId));
    }
  }
  const isRec=ev&&ev.recurring;
  const isEdit=!!(ev&&!isRec);
  GCAL.editingId=isEdit?ev.id:null;

  const dateVal=ev?ev.date:(defaultDate||GCAL.cursor||gcalTodayISO());
  const isAllDay=ev?!!ev.allDay:!defaultStart;
  const startVal=(ev&&ev.start)?ev.start:(defaultStart||'10:00');
  const endVal=(ev&&ev.end)?ev.end:gcalFmtMin(gcalMin(startVal)+60);
  const kindVal=ev?ev.kind:'exam';
  const kasaVal=ev?ev.kasa:(currentKasa!=='all'?currentKasa:'');
  const locVal=ev?(ev.loc||''):'';
  const descVal=ev?(ev.desc||''):'';
  const guestsVal=ev?(ev.guests||''):'';
  const meetVal=ev?(ev.meet||''):'';
  const repeatVal=ev?(ev.repeat||'Yinelenmez'):'Yinelenmez';
  const notifyVal=ev?(ev.notify||'Bir gün önce şu saatte: 5pm bildir'):'Bir gün önce şu saatte: 5pm bildir';
  const titleVal=ev?ev.title:'';
  const humanDate=gcalFmtDateHuman(dateVal);
  const curKindObj=GCAL_KINDS[kindVal]||GCAL_KINDS.exam;

  if(isRec){
    const k=GCAL_KINDS[ev.kind]||GCAL_KINDS.lecture;
    box.innerHTML=`
      <div class="gm-top" onmousedown="gcalStartModalDrag(event)">
        <span class="gm-handle" title="Taşı">＝</span>
        <button class="gm-close" onclick="closeCalModal()" title="Kapat">✕</button>
      </div>
      <div class="gm-title-wrap" style="padding:4px 20px 10px">
        <div style="display:flex;align-items:center;gap:8px;font:600 19px/1.35 var(--sans);color:var(--txt);padding-bottom:8px;border-bottom:2px solid ${k.color}"><span>${k.icon}</span><span>${ev.title}</span></div>
      </div>
      <div class="gm-rows" style="padding:6px 20px 14px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font:12.5px/1.4 var(--mono);color:var(--cu);margin-bottom:8px">
          <span>📅 ${humanDate}</span><span>·</span><span>⏰ ${ev.start} – ${ev.end}</span><span>·</span><span>📍 ${ev.loc||'Amfi'}</span>
        </div>
        <div style="font-size:13.5px;color:var(--txt);line-height:1.55;margin-bottom:10px">${ev.desc||'Haftalık sabit EEM ders programı bloğu.'}</div>
        <div style="display:flex;align-items:flex-start;gap:8px;padding:10px 12px;background:var(--bg);border-radius:10px;font-size:12px;line-height:1.45;color:var(--mut)">
          <span style="flex-shrink:0">💡</span><span>Bu blok haftalık EEM ders programından otomatik yansıtılmaktadır.</span>
        </div>
      </div>
      <div class="gm-foot">
        <button class="gm-more-btn" onclick="closeCalModal();enterKasa('${ev.kasa}','write')">❖ Ders Kasasını Aç</button>
        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
          <button class="gm-pill-btn" onclick="closeCalModal();gcalStartPomoFor('${ev.title.replace(/'/g,"\\'")}')">⏱ Pomodoro</button>
          <button class="gm-save-btn" onclick="closeCalModal();rtab('ai');aiSend('side_ai','${ev.title} dersinin bu haftaki konuları (${ev.desc}) için sınav odaklı özet ve çalışma soruları hazırla.')">✨ AI ile Çalış</button>
        </div>
      </div>`;
    bg.classList.add('show');
    return;
  }

  box.innerHTML=`
    <!-- Üst Sürükleme Çubuğu (= ve ✕) -->
    <div class="gm-top" onmousedown="gcalStartModalDrag(event)">
      <span class="gm-handle" title="Paneli sürükle">＝</span>
      <div style="display:flex;align-items:center;gap:4px">
        ${isEdit?`
          <button class="gm-close" onclick="closeCalModal();gcalPrepWithAi(${ev.id})" title="AI ile Sınava Hazırlan" style="font-size:14px">✨</button>
          <button class="gm-close" onclick="deleteCalFromModal(${ev.id})" title="Etkinliği Sil" style="color:var(--err);font-size:14px">🗑</button>
        `:''}
        <button class="gm-close" onclick="closeCalModal()" title="Kapat (Esc)">✕</button>
      </div>
    </div>

    <!-- Başlık ve Zaman Ekle (Mavi alt çizgili) -->
    <div class="gm-title-wrap">
      <input class="gm-title-in" id="gmTitle" placeholder="Başlık ekle (saat isteğe bağlı)" value="${titleVal.replace(/"/g,'&quot;')}" onkeydown="if(event.key==='Enter')saveCalFromModal()">
    </div>

    <!-- Etkinlik / Görev / Sınav / Lab Sekmeleri -->
    <div class="gm-tabs" id="gmKindWrap">
      <button type="button" class="gm-tab gm-kbtn ${kindVal==='exam'?'on':''}" data-k="exam" onclick="gcalSetModalKind('exam')">Etkinlik / Sınav</button>
      <button type="button" class="gm-tab gm-kbtn ${kindVal==='task'?'on':''}" data-k="task" onclick="gcalSetModalKind('task')">Görev</button>
      <button type="button" class="gm-tab gm-kbtn ${kindVal==='lab'?'on':''}" data-k="lab" onclick="gcalSetModalKind('lab')">Lab Deneyi</button>
      <button type="button" class="gm-tab gm-kbtn ${kindVal==='study'?'on':''}" data-k="study" onclick="gcalSetModalKind('study')">Çalışma</button>
      <button type="button" class="gm-tab gm-kbtn ${kindVal==='event'?'on':''}" data-k="event" onclick="gcalSetModalKind('event')">🏁 Paddock & Etkinlik</button>
    </div>

    <!-- İkonlu Google Calendar Satırları -->
    <div class="gm-rows">
      <!-- 1. Saat / Tarih Satırı -->
      <div class="gm-r align-top" onclick="gcalExpandTimeRow()">
        <div class="gm-ic">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>
        </div>
        <div class="gm-rbody">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span id="gmDateHuman" style="font-weight:500">${humanDate} &nbsp;–&nbsp; ${humanDate}</span>
            <div style="display:flex;align-items:center;gap:8px" onclick="event.stopPropagation()">
              <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--mut);cursor:pointer;user-select:none">
                <input type="checkbox" id="gmAllDay" ${isAllDay?'checked':''} onchange="gcalToggleAllDay(this.checked)" style="accent-color:var(--gblue);cursor:pointer"> Tüm gün
              </label>
              <button type="button" class="gm-pill-btn" id="gmAddTimeBtn" style="display:${isAllDay?'inline-block':'none'}" onclick="gcalExpandTimeRow(true)">Zaman ekle</button>
            </div>
          </div>
          <div class="gm-sub" id="gmRepeatSub">${isAllDay?`Tüm gün · ${repeatVal}`:`${repeatVal} · ${startVal} – ${endVal}`}</div>
          <div id="gmTimeExpand" style="display:${isAllDay?'none':'flex'};flex-wrap:wrap;gap:6px;margin-top:6px;align-items:center" onclick="event.stopPropagation()">
            <input type="date" class="gmodal-in" id="gmDate" value="${dateVal}" style="width:138px" onchange="$('#gmDateHuman').innerHTML=gcalFmtDateHuman(this.value)+' &nbsp;–&nbsp; '+gcalFmtDateHuman(this.value)">
            <span id="gmTimeInputs" style="display:${isAllDay?'none':'inline-flex'};align-items:center;gap:6px">
              <input type="time" class="gmodal-in" id="gmStart" value="${startVal}" style="width:98px" onchange="gcalSyncTimeSub()">
              <span style="color:var(--mut)">–</span>
              <input type="time" class="gmodal-in" id="gmEnd" value="${endVal}" style="width:98px" onchange="gcalSyncTimeSub()">
            </span>
            <select class="gmodal-in" id="gmRepeat" style="width:130px;font-size:12px" onchange="gcalSyncTimeSub()">
              <option value="Yinelenmez" ${repeatVal==='Yinelenmez'?'selected':''}>Yinelenmez</option>
              <option value="Her hafta" ${repeatVal==='Her hafta'?'selected':''}>Her hafta</option>
              <option value="Her gün" ${repeatVal==='Her gün'?'selected':''}>Her gün</option>
              <option value="Sınav haftası boyunca" ${repeatVal==='Sınav haftası boyunca'?'selected':''}>Sınav haftası boyunca</option>
            </select>
          </div>
        </div>
      </div>

      <!-- 2. Davetli / Çalışma Grubu Ekle -->
      <div class="gm-r" onclick="$('#gmGuests')?.focus()">
        <div class="gm-ic">
          <svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        </div>
        <div class="gm-rbody">
          <input class="gm-inline-in" id="gmGuests" placeholder="Davetli ekle" value="${guestsVal.replace(/"/g,'&quot;')}">
        </div>
      </div>

      <!-- 3. Google Meet / Canlı AI Çalışma Görüşmesi Ekle -->
      <div class="gm-r" onclick="gcalToggleMeetRow()">
        <div class="gm-ic">
          <svg viewBox="0 0 24 24" style="stroke:none">
            <rect x="2" y="6" width="13" height="12" rx="2.5" fill="#fbbc04"/>
            <path d="M15 9.5l5-3.5v12l-5-3.5v-5z" fill="#34a853"/>
            <rect x="2" y="6" width="6" height="6" rx="1.5" fill="#ea4335"/>
            <rect x="9" y="12" width="6" height="6" rx="1" fill="#4285f4"/>
          </svg>
        </div>
        <div class="gm-rbody">
          <div id="gmMeetTxt" style="color:${meetVal?'var(--gblue)':'var(--mut)'};font-weight:${meetVal?'500':'400'}">${meetVal||'Google Meet video konferans görüşmesi ekle'}</div>
          <input type="hidden" id="gmMeet" value="${meetVal.replace(/"/g,'&quot;')}">
        </div>
      </div>

      <!-- 4. Konum Ekle -->
      <div class="gm-r" onclick="$('#gmLoc')?.focus()">
        <div class="gm-ic">
          <svg viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
        </div>
        <div class="gm-rbody">
          <input class="gm-inline-in" id="gmLoc" placeholder="konum ekle" value="${locVal.replace(/"/g,'&quot;')}">
        </div>
      </div>

      <!-- 5. Açıklama veya Google Drive / Kasa Eki Ekle -->
      <div class="gm-r align-top" onclick="gcalExpandDescRow()">
        <div class="gm-ic">
          <svg viewBox="0 0 24 24"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="14" y2="12"/><line x1="4" y1="18" x2="18" y2="18"/></svg>
        </div>
        <div class="gm-rbody">
          <input class="gm-inline-in" id="gmDescShort" placeholder="açıklama veya Google Drive eki ekle" value="${descVal.replace(/"/g,'&quot;')}" style="display:${descVal?'none':'block'}" onfocus="gcalExpandDescRow()">
          <div id="gmDescWrap" style="display:${descVal?'flex':'none'};flex-direction:column;gap:6px" onclick="event.stopPropagation()">
            <textarea class="gmodal-in" id="gmDesc" rows="2" placeholder="Açıklama, sınav konuları veya çalışma notu ekle…" style="resize:vertical">${descVal.replace(/</g,'&lt;')}</textarea>
            <div style="display:flex;gap:6px;align-items:center">
              <select class="gmodal-in" style="font-size:11.5px;padding:4px 8px" onchange="if(this.value){const ta=$('#gmDesc');ta.value=(ta.value?ta.value+'\\n':'')+'📎 Ekli Kasa Notu: [['+this.value+']]';this.value='';}">
                <option value="">📎 AgyDesk Kasasından Not / PDF Ekle…</option>
                ${Object.entries(window.pages||{}).filter(([id])=>id.startsWith('note:')).slice(0,25).map(([id,p])=>`<option value="${id.slice(5)}">${p.folder?p.folder+' · ':''}${p.t}</option>`).join('')}
              </select>
            </div>
          </div>
        </div>
      </div>

      <!-- 6. Takvim Sahibi / Kasa & Bildirim Satırı -->
      <div class="gm-r align-top" onclick="gcalExpandKasaRow()">
        <div class="gm-ic">
          <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
        </div>
        <div class="gm-rbody">
          <div style="display:flex;align-items:center;gap:8px">
            <span id="gmOwnerName" style="font-weight:500">Kullanıcı${kasaVal?' · '+gcalKasaTitle(kasaVal):''}</span>
            <span class="gm-dot" id="gmColorDot" style="background:${curKindObj.color}" onclick="event.stopPropagation();gcalCycleModalKind()" title="Renk / Kategori değiştir"></span>
          </div>
          <div class="gm-sub" id="gmNotifySub">Uygun · Varsayılan görünürlük · ${notifyVal}</div>
          <div id="gmKasaExpand" style="display:none;flex-wrap:wrap;gap:6px;margin-top:6px" onclick="event.stopPropagation()">
            <select class="gmodal-in" id="gmKasa" style="flex:1;min-width:150px;font-size:12px" onchange="$('#gmOwnerName').textContent='Kullanıcı'+(this.value?' · '+gcalKasaTitle(this.value):'')">
              ${renderKasaGroupOptions(kasaVal,'Genel Akademik Takvim')}
            </select>
            <select class="gmodal-in" id="gmNotify" style="flex:1;min-width:150px;font-size:12px" onchange="$('#gmNotifySub').textContent='Uygun · Varsayılan görünürlük · '+this.value">
              <option value="Bir gün önce şu saatte: 5pm bildir" ${notifyVal.includes('5pm')?'selected':''}>Bir gün önce: 5pm bildir</option>
              <option value="30 dakika önce bildir" ${notifyVal.includes('30')?'selected':''}>30 dakika önce bildir</option>
              <option value="1 saat önce bildir" ${notifyVal.includes('1 saat')?'selected':''}>1 saat önce bildir</option>
              <option value="Sınav sabahı 08:00 bildir" ${notifyVal.includes('08:00')?'selected':''}>Sınav sabahı 08:00 bildir</option>
            </select>
          </div>
        </div>
      </div>
    </div>

    <!-- Alt Çubuk: Diğer seçenekler & Mavi Kaydet Butonu -->
    <div class="gm-foot">
      ${isEdit && ev.kasa?`<button type="button" class="gm-more-btn" onclick="closeCalModal();enterKasa('${ev.kasa}','write')">❖ Ders Kasası</button>`:'<span></span>'}
      <div style="display:flex;align-items:center;gap:6px;margin-left:auto">
        <button type="button" class="gm-more-btn" onclick="gcalShowAllModalOptions()">Diğer seçenekler</button>
        <button type="button" class="gm-save-btn" onclick="saveCalFromModal()">Kaydet</button>
      </div>
    </div>`;
  bg.classList.add('show');
  setTimeout(()=>$('#gmTitle')?.focus(),40);
}

function gcalSetModalKind(kid){
  $$('.gm-kbtn').forEach(b=>b.classList.toggle('on',b.dataset.k===kid));
  const dot=$('#gmColorDot');
  if(dot && GCAL_KINDS[kid]) dot.style.background=GCAL_KINDS[kid].color;
}
function gcalCycleModalKind(){
  const order=['exam','task','lab','study'];
  const cur=$('.gm-kbtn.on')?.dataset.k||'exam';
  const next=order[(order.indexOf(cur)+1)%order.length];
  gcalSetModalKind(next);
}
function gcalSyncTimeSub(){
  const sub=$('#gmRepeatSub'), rep=$('#gmRepeat')?.value||'Yinelenmez';
  if(!sub) return;
  const allDay=!!$('#gmAllDay')?.checked;
  if(allDay){
    sub.textContent=`Tüm gün · ${rep}`;
  }else{
    const s=$('#gmStart')?.value||'10:00', e=$('#gmEnd')?.value||'11:00';
    sub.textContent=`${rep} · ${s} – ${e}`;
  }
}
function gcalToggleAllDay(checked){
  const ex=$('#gmTimeExpand'), ti=$('#gmTimeInputs'), btn=$('#gmAddTimeBtn');
  if(ti) ti.style.display=checked?'none':'inline-flex';
  if(btn) btn.style.display=checked?'inline-block':'none';
  if(!checked && ex) ex.style.display='flex';
  gcalSyncTimeSub();
  if(!checked) $('#gmStart')?.focus();
}
function gcalExpandTimeRow(focusTime=false){
  const ex=$('#gmTimeExpand'), btn=$('#gmAddTimeBtn'), cb=$('#gmAllDay'), ti=$('#gmTimeInputs');
  if(ex) ex.style.display='flex';
  if(focusTime){
    if(cb) cb.checked=false;
    if(ti) ti.style.display='inline-flex';
    if(btn) btn.style.display='none';
    gcalSyncTimeSub();
    $('#gmStart')?.focus();
  }
}
function gcalExpandDescRow(){
  const s=$('#gmDescShort'), w=$('#gmDescWrap');
  if(s) s.style.display='none';
  if(w){ w.style.display='flex'; $('#gmDesc')?.focus(); }
}
function gcalExpandKasaRow(){
  const ex=$('#gmKasaExpand');
  if(ex) ex.style.display=ex.style.display==='none'?'flex':'none';
}
function gcalToggleMeetRow(){
  const inp=$('#gmMeet'), txt=$('#gmMeetTxt');
  if(!inp||!txt) return;
  if(inp.value){
    inp.value='';
    txt.textContent='Google Meet video konferans görüşmesi ekle';
    txt.style.color='var(--mut)';
    txt.style.fontWeight='400';
  }else{
    const code='agy-'+Math.random().toString(36).slice(2,5)+'-'+Math.random().toString(36).slice(2,6);
    inp.value=`meet.google.com/${code}`;
    txt.textContent=`🎥 ${inp.value} (Canlı Çalışma Odası Eklendi)`;
    txt.style.color='var(--gblue)';
    txt.style.fontWeight='500';
  }
}
function gcalShowAllModalOptions(){
  gcalExpandTimeRow();
  gcalExpandDescRow();
  const ex=$('#gmKasaExpand');
  if(ex) ex.style.display='flex';
}
function gcalStartModalDrag(ev){
  if(ev.target.closest('button')) return;
  const box=$('#gcalModal'); if(!box) return;
  const rect=box.getBoundingClientRect();
  const startX=ev.clientX, startY=ev.clientY;
  const curTx=parseFloat(box.dataset.tx||'0'), curTy=parseFloat(box.dataset.ty||'0');
  const onMove=e=>{
    const nx=curTx+(e.clientX-startX), ny=curTy+(e.clientY-startY);
    box.dataset.tx=nx; box.dataset.ty=ny;
    box.style.transform=`translate(${nx}px, ${ny}px)`;
  };
  const onUp=()=>{
    window.removeEventListener('mousemove',onMove);
    window.removeEventListener('mouseup',onUp);
  };
  window.addEventListener('mousemove',onMove);
  window.addEventListener('mouseup',onUp);
}

function closeCalModal(){
  const box=$('#gcalModal');
  if(box){ box.style.transform=''; box.dataset.tx='0'; box.dataset.ty='0'; }
  $('#gcalModalBg')?.classList.remove('show');
  GCAL.editingId=null;
}

async function saveCalFromModal(){
  const title=($('#gmTitle')?.value||'').trim()||'(Başlıksız etkinlik)';
  const kindBtn=$('.gm-kbtn.on');
  const kind=kindBtn?kindBtn.dataset.k:'exam';
  const date=$('#gmDate')?.value||GCAL.cursor||gcalTodayISO();
  const allDay=!!$('#gmAllDay')?.checked;
  const start=allDay?'':($('#gmStart')?.value||'10:00');
  const end=allDay?'':($('#gmEnd')?.value||'11:00');
  const kasa=$('#gmKasa')?.value||'';
  const loc=($('#gmLoc')?.value||'').trim();
  const desc=(($('#gmDesc')?.value||$('#gmDescShort')?.value)||'').trim();
  const guests=($('#gmGuests')?.value||'').trim();
  const meet=($('#gmMeet')?.value||'').trim();
  const repeat=$('#gmRepeat')?.value||'Yinelenmez';
  const notify=$('#gmNotify')?.value||'Bir gün önce şu saatte: 5pm bildir';
  const day=gcalFromISO(date).getDate();

  let item=GCAL.editingId?calEvents.find(x=>x.id===GCAL.editingId):null;
  if(item){
    Object.assign(item,{title,kind,date,day,start,end,allDay,kasa,loc,desc,guests,meet,repeat,notify});
    await persistCalEventUpdate(item);
    toast(`✓ "${title}" güncellendi`);
  }else{
    const newEv={id:Date.now(),day,date,title,kind,kasa,start,end,allDay,loc,desc,guests,meet,repeat,notify,done:false};
    try{
      const saved=await api('/api/calendar',{day,title,kind,kasa:packCalMeta(newEv)});
      if(saved&&saved.id) newEv.id=saved.id;
    }catch(e){}
    calEvents.push(newEv);
    GCAL.cursor=date;
    renderCal($('#main'),false);
    toast(`▦ Takvime eklendi: ${title}`);
  }
  closeCalModal();
}

async function deleteCalFromModal(id){
  const ev=calEvents.find(x=>x.id===id);
  if(!ev) return;
  try{ await api('/api/calendar/'+id,null,'DELETE'); }catch(e){}
  calEvents=calEvents.filter(x=>x.id!==id);
  closeCalModal();
  renderCal($('#main'),false);
  toast(`🗑 "${ev.title}" silindi`);
}

async function gcalToggleDone(id){
  const ev=calEvents.find(x=>x.id===id);
  if(!ev) return;
  ev.done=!ev.done;
  await persistCalEventUpdate(ev);
  toast(ev.done?`✓ "${ev.title}" tamamlandı!`:`↺ "${ev.title}" tekrar aktif edildi`);
}

/* --- Pomodoro, Doğal Dil Motoru (.ics) & AI Entegrasyonu --- */
function gcalDetectConflicts(){
  const out=[];
  const byDate={};
  calEvents.filter(e=>!e.done && !e.allDay).forEach(e=>{ (byDate[e.date]=byDate[e.date]||[]).push(e); });
  Object.entries(byDate).forEach(([dt,list])=>{
    if(list.length<2) return;
    const sorted=[...list].sort((a,b)=>(a.start||'09:00').localeCompare(b.start||'09:00'));
    for(let i=0;i<sorted.length-1;i++){
      const a=sorted[i], b=sorted[i+1];
      if((a.end||'10:00')>(b.start||'09:00')){
        out.push({date:dt,label:`${dt}: "${a.title}" (${a.start}-${a.end}) ile "${b.title}" (${b.start}-${b.end}) çakışıyor`});
      }
    }
  });
  return out;
}

function gcalParseNaturalLanguage(raw){
  let txt=String(raw||'').trim();
  if(!txt) return null;
  let date=GCAL.cursor||gcalTodayISO();
  let start='', end='', allDay=true, kind='task', loc='', kasa='';
  const now=gcalFromISO(gcalTodayISO());

  // 1) Konum (@D-204 veya @Amfi-2)
  const locM=txt.match(/@([^\s#]+)/);
  if(locM){ loc=locM[1].replace(/_/g,' '); txt=txt.replace(locM[0],'').trim(); }

  // 2) Etiket (#sınav, #lab, #görev, #çalışma)
  const tagM=txt.match(/#(sınav|sinav|vize|quiz|lab|deney|görev|gorev|ödev|odev|çalışma|calisma)/i);
  if(tagM){
    const tg=tagM[1].toLowerCase();
    if(/sınav|sinav|vize|quiz/.test(tg)) kind='exam';
    else if(/lab|deney/.test(tg)) kind='lab';
    else if(/çalışma|calisma/.test(tg)) kind='study';
    else kind='task';
    txt=txt.replace(tagM[0],'').trim();
  }

  // 3) Saat aralığı (14:00-16:00, 14:00) veya doğal Türkçe saat ("akşam saat 5 de", "saat 17", "sabah 9'da")
  const timeM=txt.match(/(?<![\p{L}\p{N}])([01]?\d|2[0-3])[:.]([0-5]\d)(?:\s*[-–—]\s*([01]?\d|2[0-3])[:.]([0-5]\d))?(?:\s*['’]?(?:da|de|ta|te|a|e))?(?![\p{L}\p{N}])/iu);
  if(timeM){
    allDay=false;
    const h1=Number(timeM[1]), m1=timeM[2];
    start=`${gcalPad(h1)}:${m1}`;
    if(timeM[3]!==undefined){
      end=`${gcalPad(Number(timeM[3]))}:${timeM[4]}`;
    }else{
      end=`${gcalPad(Math.min(23,h1+1))}:${m1}`;
    }
    txt=txt.replace(timeM[0],'').trim();
  }else{
    const natM=txt.match(/(?<![\p{L}\p{N}])(?:(sabah|öğle|öğlen|öğleden\s+sonra|akşam|gece)\s+)?(?:saat\s+)?([01]?\d|2[0-3])(?:\s+(buçuk|çeyrek))?(?:\s*['’]?(?:da|de|ta|te|a|e)|\s+(?:da|de|ta|te))(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(sabah|öğle|öğlen|öğleden\s+sonra|akşam|gece)\s+(?:saat\s+)?([01]?\d|2[0-3])(?:\s+(buçuk|çeyrek))?(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])saat\s+([01]?\d|2[0-3])(?:\s+(buçuk|çeyrek))?(?![\p{L}\p{N}])/iu);
    if(natM){
      const hasExplicitPeriod=Boolean(natM[1]||natM[4]||natM[7]);
      const hasSaat= /\bsaat\b/i.test(natM[0]);
      const hasSuffix= /(?:'|’|\s)(?:da|de|ta|te|a|e)$/i.test(natM[0]);
      if(hasExplicitPeriod||hasSaat||hasSuffix){
        allDay=false;
        const period=(natM[1]||natM[4]||'').toLowerCase();
        let h=Number(natM[2]||natM[5]||natM[7]);
        const frac=(natM[3]||natM[6]||'').toLowerCase();
        const mStr=frac==='buçuk'?'30':frac==='çeyrek'?'15':'00';
        if(/akşam|öğleden\s+sonra/.test(period)&&h>=1&&h<=11) h+=12;
        else if(/gece/.test(period)&&h===12) h=0;
        else if(/gece/.test(period)&&h>=8&&h<=11) h+=12;
        start=`${gcalPad(h)}:${mStr}`;
        end=`${gcalPad(Math.min(23,h+1))}:${mStr}`;
        txt=txt.replace(natM[0],'').trim();
      }
    }
  }

  // 4) Tarih ("bugün", "yarın", haftanın günleri [yazım hatası toleranslı], veya "19 Kasım")
  const monthNames=['ocak','şubat','mart','nisan','mayıs','haziran','temmuz','ağustos','eylül','ekim','kasım','aralık'];
  const dmMatch=txt.match(new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})\\s+(${monthNames.join('|')})(?![\\p{L}\\p{N}])`,'iu'));
  if(dmMatch){
    const dNum=Number(dmMatch[1]);
    const mIdx=monthNames.indexOf(dmMatch[2].toLowerCase());
    if(mIdx!==-1) date=`${now.getFullYear()}-${gcalPad(mIdx+1)}-${gcalPad(dNum)}`;
    txt=txt.replace(dmMatch[0],'').trim();
  }else if(/(?<![\p{L}\p{N}])bugün(?![\p{L}\p{N}])/iu.test(txt)){
    date=gcalTodayISO();
    txt=txt.replace(/(?<![\p{L}\p{N}])bugün(?![\p{L}\p{N}])/iu,'').trim();
  }else if(/(?<![\p{L}\p{N}])yarın(?![\p{L}\p{N}])/iu.test(txt)){
    const d=new Date(now); d.setDate(d.getDate()+1); date=gcalToISO(d);
    txt=txt.replace(/(?<![\p{L}\p{N}])yarın(?![\p{L}\p{N}])/iu,'').trim();
  }else{
    const trFold=s=>s.toLocaleLowerCase('tr-TR').replace(/ç/g,'c').replace(/ğ/g,'g').replace(/ı/g,'i').replace(/ö/g,'o').replace(/ş/g,'s').replace(/ü/g,'u').replace(/(.)\1+/g,'$1');
    const lev=(a,b)=>{
      const m=a.length, n=b.length, dp=Array.from({length:m+1},(_,i)=>Array(n+1).fill(0));
      for(let i=0;i<=m;i++) dp[i][0]=i;
      for(let j=0;j<=n;j++) dp[0][j]=j;
      for(let i=1;i<=m;i++) for(let j=1;j<=n;j++)
        dp[i][j]=a[i-1]===b[j-1]?dp[i-1][j-1]:1+Math.min(dp[i-1][j],dp[i][j-1],dp[i-1][j-1]);
      return dp[m][n];
    };
    const dayTargets=[
      ['pazartesi',0,2],['pzt',0,0],
      ['sali',1,0],['sal',1,0],
      ['carsamba',2,2],['car',2,0],
      ['persembe',3,2],['per',3,0],
      ['cuma',4,0],['cum',4,0],
      ['cumartesi',5,2],['cmt',5,0],
      ['pazar',6,1],['paz',6,0]
    ];
    const words=txt.match(/[\p{L}]+(?:\s+günü)?/gu)||[];
    for(const wRaw of words){
      const base=wRaw.replace(/\s+günü$/iu,'');
      const wf=trFold(base);
      let matchedIdx=null;
      for(const [tgt,idx,maxDist] of dayTargets){
        if(wf===tgt||(maxDist>0&&Math.abs(wf.length-tgt.length)<=maxDist&&lev(wf,tgt)<=maxDist)){
          matchedIdx=idx; break;
        }
      }
      if(matchedIdx!==null){
        const curMonIdx=gcalDowMon(now);
        let delta=(matchedIdx-curMonIdx+7)%7;
        if(delta===0) delta=7;
        const d=new Date(now); d.setDate(d.getDate()+delta);
        date=gcalToISO(d);
        const esc=wRaw.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        txt=txt.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`,'iu'),'').trim();
        break;
      }
    }
  }

  // 5) Otomatik Kategori & Ders Kasası Çıkarımı
  const fullLow=(txt+' '+raw).toLowerCase();
  if(!tagM){
    if(/vize|final|quiz|sınav|sözlü/.test(fullLow)) kind='exam';
    else if(/lab|deney|föy/.test(fullLow)) kind='lab';
    else if(/tekrar|pomodoro|çalışma/.test(fullLow)) kind='study';
  }
  if(/makina|trafo|senkron|asenkron/.test(fullLow)) kasa='elektrik-makinalari';
  else if(/kontrol|pid|bode|nyquist|kök/.test(fullLow)) kasa='kontrol-sistemleri';
  else if(/yüksek gerilim|yg|manevra|izolatör|delinme/.test(fullLow)) kasa='yuksek-gerilim';
  else if(/iha|tasarım|seçmeli|otonom/.test(fullLow)) kasa='secmeli-tasarim';
  else if(/güç|bara|yük akışı/.test(fullLow)) kasa='guc-sistemleri';

  const title=txt.replace(/\s+/g,' ').trim()||'(Başlıksız etkinlik)';
  return {title,date,start,end,allDay,kind,loc,kasa};
}

function gcalSmartPreview(val){
  const box=$('#gcalSmartPrev');
  if(!box) return;
  const p=gcalParseNaturalLanguage(val);
  if(!p){
    box.innerHTML=`<span style="color:var(--mut)">Örnek: <u style="cursor:pointer;color:var(--cu)" onclick="const el=$('#gcalSmartInput');el.value='Bugün sunumu bitir #görev';gcalSmartPreview(el.value);el.focus()">Bugün sunumu bitir #görev</u> · <u style="cursor:pointer;color:var(--cu)" onclick="const el=$('#gcalSmartInput');el.value='Cuma 14:00–16:00 Trafo Boşta Çalışma Deneyi #lab @D-102';gcalSmartPreview(el.value);el.focus()">Cuma 14:00 Trafo Deneyi #lab @D-102</u></span>`;
    return;
  }
  const kObj=GCAL_KINDS[p.kind]||GCAL_KINDS.task;
  const kInk=gcalInk(kObj);
  box.innerHTML=`
    <span class="gcal-smart-chip" style="border-color:${kInk}66;color:${kInk}">${kObj.icon} ${kObj.label}</span>
    <span class="gcal-smart-chip">📅 ${p.date}</span>
    ${p.allDay?`<span class="gcal-smart-chip">☀️ Tüm Gün</span>`:`<span class="gcal-smart-chip">🕒 ${p.start}–${p.end}</span>`}
    ${p.loc?`<span class="gcal-smart-chip">📍 ${p.loc}</span>`:''}
    ${p.kasa?`<span class="gcal-smart-chip" style="color:var(--cu)">📘 ${gcalKasaTitle(p.kasa)}</span>`:''}
  `;
}

async function gcalSmartSubmit(){
  const inp=$('#gcalSmartInput');
  if(!inp||!inp.value.trim()) return;
  const p=gcalParseNaturalLanguage(inp.value);
  if(!p) return;
  const day=gcalFromISO(p.date).getDate();
  const newEv={id:Date.now(),day,date:p.date,title:p.title,kind:p.kind,kasa:p.kasa,start:p.start,end:p.end,allDay:!!p.allDay,loc:p.loc,desc:'',guests:'',meet:'',repeat:'Yinelenmez',notify:'Bir gün önce şu saatte: 5pm bildir',done:false};
  try{
    const saved=await api('/api/calendar',{day,title:p.title,kind:p.kind,kasa:packCalMeta(newEv)});
    if(saved&&saved.id) newEv.id=saved.id;
  }catch(e){}
  calEvents.push(newEv);
  GCAL.cursor=p.date;
  inp.value='';
  renderCal($('#main'),false);
  toast(`⚡ AgyCal Sihirli Ekle: "${p.title}" (${p.date}${p.allDay?' · Tüm Gün':' '+p.start})`);
}

function gcalExportICS(){
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//AgyDesk//AgyCal PRO//TR','CALSCALE:GREGORIAN','X-WR-CALNAME:AgyCal Akademik Takvim'];
  const fmtDt=(iso,hm)=>iso.replace(/-/g,'')+'T'+(hm||'09:00').replace(':','')+'00';
  calEvents.forEach(ev=>{
    const dtCompact=(ev.date||'').replace(/-/g,'');
    lines.push(
      'BEGIN:VEVENT',
      `UID:agycal-${ev.id}@agydesk.local`,
      `DTSTAMP:${fmtDt(gcalTodayISO(),'09:00')}`,
      ev.allDay?`DTSTART;VALUE=DATE:${dtCompact}`:`DTSTART:${fmtDt(ev.date,ev.start||'09:00')}`,
      ev.allDay?`DTEND;VALUE=DATE:${dtCompact}`:`DTEND:${fmtDt(ev.date,ev.end||'10:00')}`,
      `SUMMARY:${(ev.title||'').replace(/[,;\\]/g,' ')}`,
      ev.loc?`LOCATION:${ev.loc.replace(/[,;\\]/g,' ')}`:'',
      ev.desc?`DESCRIPTION:${ev.desc.replace(/\n/g,'\\n')}`:'',
      'BEGIN:VALARM','TRIGGER:-PT60M','ACTION:DISPLAY','DESCRIPTION:AgyCal Hatırlatıcı','END:VALARM',
      'END:VEVENT'
    );
  });
  lines.push('END:VCALENDAR');
  const blob=new Blob([lines.filter(Boolean).join('\r\n')],{type:'text/calendar;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=`AgyCal-${gcalTodayISO()}.ics`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('📲 AgyCal .ics takvim dosyası indirildi (Google/Apple Takvim ile uyumlu)');
}

const GCAL_POMO_KEY='agydesk_pomo_state';
let _pomoAudioCtx=null;
function gcalWarmPomoAudio(){
  try{
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC) return null;
    if(!_pomoAudioCtx) _pomoAudioCtx=new AC();
    if(_pomoAudioCtx.state==='suspended') _pomoAudioCtx.resume().catch(()=>{});
    return _pomoAudioCtx;
  }catch(e){ return null; }
}
function gcalPlayPomoBell(){
  const ctx=gcalWarmPomoAudio();
  if(!ctx) return;
  const play=()=>{
    try{
      const notes=[523.25,659.25,783.99,1046.5];
      [0,1.05,2.1].forEach(round=>{
        notes.forEach((freq,idx)=>{
          const t0=ctx.currentTime+round+idx*0.14;
          const osc=ctx.createOscillator();
          const osc2=ctx.createOscillator();
          const gain=ctx.createGain();
          osc.type='triangle';
          osc.frequency.setValueAtTime(freq,t0);
          osc2.type='sine';
          osc2.frequency.setValueAtTime(freq*2,t0);
          const g2=ctx.createGain();
          g2.gain.setValueAtTime(0.18,t0);
          gain.gain.setValueAtTime(0.0001,t0);
          gain.gain.exponentialRampToValueAtTime(0.32,t0+0.025);
          gain.gain.exponentialRampToValueAtTime(0.0001,t0+0.58);
          osc.connect(gain);
          osc2.connect(g2);
          g2.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t0);
          osc2.start(t0);
          osc.stop(t0+0.6);
          osc2.stop(t0+0.6);
        });
      });
    }catch(e){}
  };
  if(ctx.state==='suspended') ctx.resume().then(play).catch(()=>{});
  else play();
}
function gcalShowPomoBanner(taskTitle,mode){
  document.querySelectorAll('.pomo-done-banner').forEach(el=>el.remove());
  const isBreak=/mola/i.test(mode||'');
  const nextMins=isBreak?25:5;
  const nextMode=isBreak?'25 dk Odak':'5 dk Mola';
  const b=document.createElement('div');
  b.className='pomo-done-banner';
  b.innerHTML=`<div class="pomo-done-ic">⏱</div>
    <div class="pomo-done-body">
      <div class="pomo-done-title">Pomodoro Süresi Bitti!</div>
      <div class="pomo-done-sub"></div>
    </div>
    <div class="pomo-done-act">
      <button class="pomo-done-btn" type="button">${nextMode}</button>
      <button class="pomo-done-close" type="button" title="Kapat">✕</button>
    </div>`;
  b.querySelector('.pomo-done-sub').textContent=`${mode||'Odak'} · ${taskTitle||'Odak Oturumu'}`;
  const close=()=>b.remove();
  b.querySelector('.pomo-done-close').onclick=close;
  b.querySelector('.pomo-done-btn').onclick=()=>{
    close();
    gcalPomoReset(nextMins,nextMode);
    gcalPomoToggle();
  };
  document.body.appendChild(b);
  setTimeout(()=>{ if(b.isConnected) b.remove(); },18000);
}
function gcalNotifyPomoDone(taskTitle,mode){
  gcalPlayPomoBell();
  gcalShowPomoBanner(taskTitle,mode);
  try{
    if('Notification' in window&&Notification.permission==='granted'){
      const n=new Notification('⏱ Pomodoro Süresi Bitti!',{
        body:`${mode} · ${taskTitle}`,
        tag:'agydesk-pomo-done',
        renotify:true
      });
      n.onclick=()=>{ window.focus(); n.close(); };
      setTimeout(()=>n.close(),18000);
    }
  }catch(e){}
  const origTitle=document.title;
  let ticks=0;
  let flash=null;
  const stopFlash=()=>{
    if(flash){ clearInterval(flash); flash=null; }
    document.title=origTitle;
    window.removeEventListener('focus',stopFlash);
  };
  window.addEventListener('focus',stopFlash,{once:true});
  flash=setInterval(()=>{
    document.title=ticks%2===0?'🔔 Süre Bitti! · AgyDesk':'⏱ Mola Zamanı · AgyDesk';
    if(++ticks>=14) stopFlash();
  },850);
}
function gcalGetDetectedKasa(){
  try{
    if(!Array.isArray(kasalarData)||!kasalarData.length) return null;
    if(typeof currentKasa!=='undefined'&&currentKasa&&currentKasa!=='all'){
      const k=kasalarData.find(x=>x.key===currentKasa);
      if(k) return k;
    }
    if(typeof active!=='undefined'&&typeof pages!=='undefined'&&pages[active]&&pages[active].kasa){
      const k=kasalarData.find(x=>x.key===pages[active].kasa);
      if(k) return k;
    }
    if(typeof openTabs!=='undefined'&&Array.isArray(openTabs)&&typeof pages!=='undefined'){
      for(let i=openTabs.length-1;i>=0;i--){
        const tid=openTabs[i];
        if(String(tid).startsWith('note:')&&pages[tid]&&pages[tid].kasa){
          const k=kasalarData.find(x=>x.key===pages[tid].kasa);
          if(k) return k;
        }
      }
    }
  }catch(e){}
  return null;
}
function gcalGetActiveKasaTitle(){
  const p=GCAL.pomo;
  const det=gcalGetDetectedKasa();
  const isBreak=/mola/i.test(p.mode||'');
  if(det&&det.title){
    if(isBreak) return `${det.title} · Kısa Mola`;
    return /çalışma(sı)?$/i.test(det.title.trim())?det.title:`${det.title} Çalışması`;
  }
  if(isBreak) return 'Kısa Mola · Zihnini Dinlendir';
  if(/90/.test(p.mode||'')) return 'Tam Akış · Derin Blok';
  if(/50/.test(p.mode||'')) return 'Derin Odak Seansı';
  return 'Odaklanma Zamanı';
}
function gcalGetPomoLabel(){
  const p=GCAL.pomo;
  if(p.customTitle&&p.taskTitle) return p.taskTitle;
  return gcalGetActiveKasaTitle();
}
function gcalClearPomoCustom(){
  GCAL.pomo.customTitle=false;
  GCAL.pomo.taskTitle='';
  gcalSavePomo();
  if($('#main .gcal')) renderCal($('#main'),false);
  if($('#ppop')?.classList.contains('show')){ renderPomoPop(); syncOpenRailPops(); }
}
function gcalSavePomo(){
  try{
    const p=GCAL.pomo;
    localStorage.setItem(GCAL_POMO_KEY,JSON.stringify({
      sec:p.sec,
      total:p.total,
      running:p.running,
      endAt:p.endAt||null,
      mode:p.mode,
      taskTitle:p.taskTitle,
      customTitle:!!p.customTitle
    }));
  }catch(e){}
}
function gcalStartPomoInterval(){
  const p=GCAL.pomo;
  if(p.timer) clearInterval(p.timer);
  p.timer=setInterval(()=>{
    const rem=p.endAt?Math.max(0,Math.ceil((p.endAt-Date.now())/1000)):Math.max(0,p.sec-1);
    p.sec=rem;
    gcalUpdatePomoDom();
    if(rem<=0){
      clearInterval(p.timer); p.timer=null; p.running=false; p.endAt=null;
      gcalSavePomo();
      gcalNotifyPomoDone(gcalGetPomoLabel(),p.mode);
      renderTabs();
      if($('#main .gcal')) renderCal($('#main'),false);
    }
  },1000);
}
function initGcalPomo(){
  try{
    const raw=localStorage.getItem(GCAL_POMO_KEY);
    if(!raw) return;
    const st=JSON.parse(raw);
    if(!st||typeof st!=='object') return;
    const p=GCAL.pomo;
    if(Number.isFinite(st.total)&&st.total>0) p.total=st.total;
    if(typeof st.mode==='string'&&st.mode) p.mode=st.mode;
    if(st.customTitle===true&&typeof st.taskTitle==='string'&&st.taskTitle){
      p.taskTitle=st.taskTitle;
      p.customTitle=true;
    }else{
      p.taskTitle='';
      p.customTitle=false;
    }
    if(st.running&&Number.isFinite(st.endAt)){
      const rem=Math.max(0,Math.ceil((st.endAt-Date.now())/1000));
      if(rem>0){
        p.sec=rem;
        p.running=true;
        p.endAt=st.endAt;
        gcalStartPomoInterval();
      }else{
        p.sec=0;
        p.running=false;
        p.endAt=null;
        gcalSavePomo();
        setTimeout(()=>gcalNotifyPomoDone(gcalGetPomoLabel(),p.mode),400);
      }
    }else if(Number.isFinite(st.sec)&&st.sec>=0){
      p.sec=st.sec;
      p.running=false;
      p.endAt=null;
    }
  }catch(e){}
  gcalUpdatePomoDom();
}
const GCAL_POMO_PREFS_KEY='agydesk_pomo_prefs';
function getPomoPrefs(){
  try{
    const raw=localStorage.getItem(GCAL_POMO_PREFS_KEY);
    const o=raw?JSON.parse(raw):{};
    return {rail:o.rail!==false,title:o.title!==false};
  }catch(e){ return {rail:true,title:true}; }
}
function togglePomoPref(key){
  const prefs=getPomoPrefs();
  prefs[key]=!prefs[key];
  try{ localStorage.setItem(GCAL_POMO_PREFS_KEY,JSON.stringify(prefs)); }catch(e){}
  gcalUpdatePomoDom();
  if($('#main .gcal')) renderCal($('#main'),false);
}
function gcalUpdatePomoDom(){
  const p=GCAL.pomo;
  const prefs=getPomoPrefs();
  const mm=gcalPad(Math.floor(p.sec/60)), ss=gcalPad(p.sec%60);
  const pct=Math.round((p.sec/Math.max(1,p.total))*100);
  const topEl=$('#gcalTopPomo'); if(topEl) topEl.textContent=`${mm}:${ss}`;
  const tabEl=$('#acalTabPomo'); if(tabEl) tabEl.textContent=`⏱ ${mm}:${ss}`;
  const tEl=$('#gpomoTime'); if(tEl) tEl.textContent=`${mm}:${ss}`;
  const rEl=$('#gpomoRing'); if(rEl) rEl.style.setProperty('--pp',pct);
  const railEl=$('#railPomo');
  if(railEl){
    const showRail=prefs.rail&&(p.running||p.sec<p.total);
    railEl.style.display=showRail?'flex':'none';
    railEl.style.setProperty('--p',pct);
    railEl.classList.toggle('paused',!p.running);
    const rMin=$('#railPomoMin'); if(rMin) rMin.textContent=p.sec>=60?Math.ceil(p.sec/60)+'m':p.sec+'s';
    const rTime=$('#railPomoTime'); if(rTime) rTime.textContent=`${mm}:${ss}`;
  }
  const ppop=$('#ppop');
  if(ppop?.classList.contains('show')){
    const pt=$('#ppopTime'); if(pt) pt.textContent=`${mm}:${ss}`;
    const pr=$('#ppopRing'); if(pr) pr.style.setProperty('--pp',pct);
    const pm=$('#ppopMode'); if(pm) pm.textContent=p.mode||'Odak';
    const ps=$('#ppopStatus'); if(ps) ps.textContent=p.running?'Odak aktif':(p.sec<p.total?'Duraklatıldı':'Hazır');
    const pb=$('#ppopToggleBtn');
    if(pb){
      pb.textContent=p.running?'⏸ Duraklat':'▶ Başlat';
      pb.classList.toggle('on',!!p.running);
    }
  }
  syncOpenRailPops();
  const topPomo=$('#topPomo');
  const showTop=Boolean(prefs.title&&(p.running||(p.sec>0&&p.sec<p.total)));
  if(topPomo){
    topPomo.style.display=showTop?'inline-flex':'none';
    if(showTop){
      topPomo.classList.toggle('paused',!p.running);
      topPomo.innerHTML=`<span class="tp-dot"></span><span>${mm}:${ss}</span>`;
      topPomo.title=`${p.mode||'Odak'} · ${p.running?'Çalışıyor':'Duraklatıldı'} · Tıkla: Mini kontrol · Sağ tık: Duraklat/Başlat`;
    }
  }
  if(prefs.title&&p.running&&p.sec>0){
    const nextWinTitle=`⏱ ${mm}:${ss} — AgyDesk`;
    if(document.title!==nextWinTitle){
      document.title=nextWinTitle;
      try{ if(window.ipc&&typeof window.ipc.postMessage==='function') window.ipc.postMessage('title:'+nextWinTitle); }catch(e){}
    }
  }else if(p.sec>0||!prefs.title){
    syncWindowTitle();
  }
}
function gcalPomoToggle(){
  const p=GCAL.pomo;
  if(p.running){
    if(p.endAt) p.sec=Math.max(0,Math.ceil((p.endAt-Date.now())/1000));
    clearInterval(p.timer); p.timer=null; p.running=false; p.endAt=null;
  }else{
    gcalWarmPomoAudio();
    if('Notification' in window&&Notification.permission==='default'){
      Notification.requestPermission().catch(()=>{});
    }
    if(p.sec<=0) p.sec=p.total;
    p.running=true;
    p.endAt=Date.now()+p.sec*1000;
    gcalStartPomoInterval();
  }
  gcalSavePomo();
  gcalUpdatePomoDom();
  renderTabs();
  if($('#main .gcal')) renderCal($('#main'),false);
}
function gcalPomoReset(mins,modeName){
  const p=GCAL.pomo;
  if(p.timer) clearInterval(p.timer);
  const totalSec=Math.max(1,Math.round(mins*60));
  p.running=false; p.timer=null; p.endAt=null;
  p.total=totalSec; p.sec=totalSec; p.mode=modeName;
  gcalSavePomo();
  gcalUpdatePomoDom();
  renderTabs();
  if($('#main .gcal')) renderCal($('#main'),false);
  if($('#ppop')?.classList.contains('show')){ renderPomoPop(); syncOpenRailPops(); }
}
function gcalPomoRestartCurrent(){
  const p=GCAL.pomo;
  const mins=Math.max(1,Math.round(p.total/60));
  gcalPomoReset(mins,p.mode||`${mins} dk Odak`);
}
function gcalPomoDialDown(e,ringEl=null){
  const ring=ringEl||$('#gpomoRing');
  if(!ring) return;
  e.preventDefault();
  ring.classList.add('dragging');
  const p=GCAL.pomo;
  const maxMins=Math.max(1,Math.round(p.total/60));
  let lastDeg=(p.sec/Math.max(1,p.total))*360;
  const applyPointer=ev=>{
    const r=ring.getBoundingClientRect();
    const dx=ev.clientX-(r.left+r.width/2);
    const dy=ev.clientY-(r.top+r.height/2);
    let deg=Math.atan2(dx,-dy)*(180/Math.PI);
    if(deg<0) deg+=360;
    if(lastDeg>270&&deg<90) deg=360;
    else if(lastDeg<90&&deg>270) deg=0;
    lastDeg=deg;
    const mins=Math.max(1,Math.min(maxMins,Math.round((deg/360)*maxMins)));
    p.sec=mins*60;
    if(p.running) p.endAt=Date.now()+p.sec*1000;
    p.mode=`${mins} dk Odak`;
    const mEl=$('#gpomoMode'); if(mEl) mEl.textContent=`⏱ POMODORO ÇALIŞMA SAYACI · ${p.mode}`;
    gcalUpdatePomoDom();
  };
  applyPointer(e);
  const onMove=ev=>applyPointer(ev);
  const onUp=()=>{
    ring.classList.remove('dragging');
    window.removeEventListener('pointermove',onMove);
    window.removeEventListener('pointerup',onUp);
    window.removeEventListener('pointercancel',onUp);
    gcalSavePomo();
  };
  window.addEventListener('pointermove',onMove);
  window.addEventListener('pointerup',onUp);
  window.addEventListener('pointercancel',onUp);
}
function gcalStartPomoFor(title){
  GCAL.pomo.taskTitle=title;
  GCAL.pomo.customTitle=true;
  GCAL.view='day';
  gcalPomoReset(25,'25 dk Odak');
  gcalPomoToggle();
  toast(`⏱ "${title}" için 25 dk Pomodoro başlatıldı`);
}

function gcalPrepWithAi(evId){
  const ev=calEvents.find(x=>x.id===evId);
  if(!ev) return;
  if(ev.kasa && ev.kasa!=='all'){
    currentKasa=ev.kasa;
    rebuildTreeAndSources();
  }
  rtab('ai');
  aiSend('side_ai',`Takvimimdeki şu sınav/görev için (${ev.date} ${ev.start}, ${ev.title}${ev.desc?' — Konular: '+ev.desc:''}) adım adım çalışma planı, kritik formüller ve çıkabilecek 3 klasik sınav sorusu hazırla.`);
}

function gcalAskAiForDay(iso){
  const evs=getAllEventsForDate(iso);
  const summary=evs.map(e=>`- ${e.start}–${e.end}: ${e.title} (${gcalKasaTitle(e.kasa)})`).join('\n')||'Boş gün';
  rtab('ai');
  aiSend('side_ai',`${iso} tarihli günlük programım şöyle:\n${summary}\n\nBu günü en verimli şekilde geçirmem için saatlik Pomodoro çalışma blokları ve tekrar stratejisi öner.`);
}

function gcalAskAiStudyPlan(){
  const upcoming=calEvents.filter(e=>!e.done).sort((a,b)=>a.date.localeCompare(b.date)).map(e=>`- ${e.date} (${e.start}): [${(GCAL_KINDS[e.kind]||GCAL_KINDS.task).label}] ${e.title} (${gcalKasaTitle(e.kasa)})`).join('\n');
  rtab('ai');
  aiSend('side_ai',`Akademik takvimimdeki yaklaşan sınav, lab ve teslimlerim:\n${upcoming}\n\nBana bugünden başlayarak vize ve teslimlere eksiksiz yetişmemi sağlayacak, hangi gün hangi dersin hangi konusuna kaç saat çalışmam gerektiğini gösteren akıllı bir haftalık çalışma tablosu çıkar.`);
}

function getThemeCanvasPal(){
  const cs=getComputedStyle(document.body);
  const g=(v,f)=>cs.getPropertyValue(v).trim()||f;
  return {
    line:g('--line','#272c28'),
    mut:g('--mut','#8c958c'),
    cu:g('--cu','#e0a458'),
    ok:g('--ok','#7bc47f'),
    blue:g('--blue','#79c0ff'),
    txt:g('--txt','#e6e9e4')
  };
}

/* ---------- Filtre simülasyonu ---------- */
function renderSim(m){
  m.innerHTML=`<div class="sim"><h1>Düşük Geçiren Filtre</h1>
  <div style="color:var(--mut)">RC filtre · Bode genlik eğrisi, canlı</div>
  <canvas id="cv" width="860" height="320"></canvas>
  <div class="sl"><span>R</span><input type="range" id="rR" min="100" max="10000" value="1000" step="100"><b id="vR"></b></div>
  <div class="sl"><span>C</span><input type="range" id="rC" min="10" max="1000" value="100" step="10"><b id="vC"></b></div>
  <div class="sl"><span>fc</span><b id="vF" style="margin-left:auto;font-size:15px"></b></div></div>`;
  const draw=()=>{
    const pal=getThemeCanvasPal();
    const R=+$('#rR').value,C=+$('#rC').value*1e-9,fc=1/(2*Math.PI*R*C);
    $('#vR').textContent=R>=1000?(R/1000)+' kΩ':R+' Ω'; $('#vC').textContent=$('#rC').value+' nF'; $('#vF').textContent=(fc>=1000?(fc/1000).toFixed(2)+' kHz':fc.toFixed(0)+' Hz');
    const cv=$('#cv'),g=cv.getContext('2d'),W=cv.width,H=cv.height;
    g.clearRect(0,0,W,H);
    g.strokeStyle=pal.line;g.fillStyle=pal.mut;g.font='11px JetBrains Mono, monospace';
    for(let i=0;i<=6;i++){const x=60+i*(W-80)/6;g.beginPath();g.moveTo(x,10);g.lineTo(x,H-30);g.stroke();g.fillText(['10','100','1k','10k','100k','1M','10M'][i],x-10,H-12);}
    for(let db=0;db>=-60;db-=20){const y=10+(-db)/60*(H-40);g.beginPath();g.moveTo(60,y);g.lineTo(W-20,y);g.stroke();g.fillText(db+' dB',8,y+4);}
    g.strokeStyle=pal.cu;g.lineWidth=2.2;g.beginPath();
    for(let x=0;x<=W-80;x++){const f=Math.pow(10,1+x/(W-80)*6),mag=-10*Math.log10(1+Math.pow(f/fc,2));const y=10+Math.min(60,-mag)/60*(H-40);x?g.lineTo(60+x,y):g.moveTo(60+x,y);}
    g.stroke();
    const fx=60+(Math.log10(fc)-1)/6*(W-80);
    if(fx>60&&fx<W-20){g.setLineDash([4,4]);g.strokeStyle=pal.ok;g.beginPath();g.moveTo(fx,10);g.lineTo(fx,H-30);g.stroke();g.setLineDash([]);g.fillStyle=pal.ok;g.fillText('−3 dB',fx+6,24);}
  };
  ['rR','rC'].forEach(i=>$('#'+i).oninput=draw); draw();
}

/* ---------- Trafo Lab Analizörü (Defter Verileri & Canlı Fazör/Eşdeğer Devre) ---------- */
const TRAFO_STATE={
  Rp:5.6, Rs:1.4, Np:552, Ns:213, ocIdx:4, scIdx:2,
  oc:[
    {V:100, I_mA:17.8, P:1.5},
    {V:132, I_mA:21.15, P:2.0},
    {V:150, I_mA:23.0, P:3.0},
    {V:160, I_mA:24.17, P:3.5},
    {V:190, I_mA:28.0, P:4.0}
  ],
  sc:[
    {V:10.45, I:0.418, P:5.0},
    {V:22.33, I:0.794, P:17.0},
    {V:29.45, I:1.02, P:30.0}
  ]
};
function calcOC(r){
  const I=r.I_mA/1000, S=r.V*I;
  const rawCos=S>0?r.P/S:0, cos=Math.min(1,Math.max(0,rawCos));
  const phi=Math.acos(cos)*180/Math.PI, sin=Math.sqrt(Math.max(0,1-cos*cos));
  const Q=S*sin, Ife=I*cos, Im=I*sin;
  const Rfe=Ife>1e-6?r.V/Ife:0, Xm=Im>1e-6?r.V/Im:0;
  return {I,S,rawCos,cos,phi,sin,Q,Ife_mA:Ife*1000,Im_mA:Im*1000,Rfe,Xm};
}
function calcSC(r){
  const S=r.V*r.I, rawCos=S>0?r.P/S:0, over=rawCos>1;
  const cos=Math.min(1,Math.max(0,rawCos));
  const phi=Math.acos(cos)*180/Math.PI, sin=Math.sqrt(Math.max(0,1-cos*cos));
  const Z=r.I>1e-6?r.V/r.I:0, Res=r.I>1e-6?r.P/(r.I*r.I):0;
  const Xes=Z>Res?Math.sqrt(Z*Z-Res*Res):Z*sin;
  return {S,rawCos,over,cos,phi,sin,Z,Res,Xes};
}
function liveTrafoSvg(st,ocC,scC){
  const a=st.Np/st.Ns, a2=a*a, RsP=a2*st.Rs;
  const Xp=scC.Xes/2, XsP=scC.Xes/2;
  const Y1=78, Y2=202;
  return `<svg viewBox="0 0 740 245" font-family="JetBrains Mono,monospace" style="width:100%;height:auto;background:var(--bg);border:1px solid var(--line);border-radius:10px">`+
    `<rect x="232" y="92" width="126" height="98" rx="6" fill="none" stroke="var(--line)" stroke-dasharray="4 3"/>`+
    svLine(42,Y1,90,Y1)+svCurArrow(42,Y1,90,Y1,`I₀=${st.oc[st.ocIdx].I_mA}mA`,SV.grn,0,-12)+
    svResH(90,Y1,60,`Rₚ=${st.Rp.toFixed(1)}Ω`)+svLine(150,Y1,168,Y1)+
    svIndH(168,Y1,60,`jXₚ≈j${Xp.toFixed(2)}Ω`)+svLine(228,Y1,376,Y1)+
    svDot(260,Y1)+svLine(260,Y1,260,110)+svCurArrow(260,84,260,110,`${ocC.Ife_mA.toFixed(1)}mA`,SV.ln,-22,2)+
    svResV(260,110,62,`R_fe=${Math.round(ocC.Rfe)}Ω`,-12)+svLine(260,172,260,Y2)+svDot(260,Y2)+
    svDot(326,Y1)+svLine(326,Y1,326,110)+svCurArrow(326,84,326,110,`${ocC.Im_mA.toFixed(1)}mA`,SV.acc,22,2)+
    svIndV(326,110,62,`jX_m=j${Math.round(ocC.Xm)}Ω`,12)+svLine(326,172,326,Y2)+svDot(326,Y2)+
    svCurArrow(335,Y1,376,Y1,`I_kd=${st.sc[st.scIdx].I}A`,SV.grn,0,-12)+
    svResH(376,Y1,64,`Rₛ′=${RsP.toFixed(2)}Ω`,`(R_eş,AC=${scC.Res.toFixed(2)}Ω)`)+svLine(440,Y1,462,Y1)+
    svIndH(462,Y1,64,`jXₛ′≈j${XsP.toFixed(2)}Ω`,`(Z_kd=${scC.Z.toFixed(2)}Ω)`)+svLine(526,Y1,655,Y1)+
    svLine(42,Y2,655,Y2)+
    svTerm(38,Y1,'+',-10)+svTerm(38,Y2,'−',18)+svTxt(22,144,`${st.oc[st.ocIdx].V}V`,SV.ln,'middle',12)+
    svTerm(660,Y1,'+',-10)+svTerm(660,Y2,'−',18)+svTxt(695,144,`a=${a.toFixed(2)}`,SV.ln,'middle',11.5)+
    svTxt(295,228,`Seçili Kademe → Boşta #${st.ocIdx+1} (${st.oc[st.ocIdx].V}V, cosφ₀=${ocC.cos.toFixed(3)}) · Kısa Devre #${st.scIdx+1} (${st.sc[st.scIdx].V}V, cosφ_kd=${scC.cos.toFixed(3)})`,SV.dim,'middle',10.8)+
  `</svg>`;
}
async function exportTrafoToNote(){
  const st=TRAFO_STATE, a=st.Np/st.Ns, a2=a*a;
  const ocRows=st.oc.map((r,i)=>{
    const c=calcOC(r);
    return `| **${i+1}** | ${r.V} | ${r.I_mA} | ${r.P} | ${c.S.toFixed(2)} | **${c.cos.toFixed(4)}** | ${c.phi.toFixed(2)}° | ${c.Ife_mA.toFixed(2)} | ${c.Im_mA.toFixed(2)} | ${Math.round(c.Rfe)} | ${Math.round(c.Xm)} |`;
  }).join('\n');
  const scRows=st.sc.map((r,i)=>{
    const c=calcSC(r);
    const cosStr=c.over?`1.000 *(ham: ${c.rawCos.toFixed(2)} ⚠️)*`:`**${c.cos.toFixed(4)}**`;
    return `| **${i+1}** | ${r.V} | ${r.I} | ${r.P} | ${c.S.toFixed(2)} | ${cosStr} | ${c.phi.toFixed(2)}° | ${c.Z.toFixed(2)} | ${c.Res.toFixed(2)} | ${c.Xes.toFixed(2)} |`;
  }).join('\n');
  const mdBlock=`\n\n---\n\n## 📊 Laboratuvar Defteri Ölçüm Sonuçları ve Çözümleri (Otomatik Hesaplandı)\n\n- **DC Sargı Dirençleri ve Sarım Sayıları:** $R_p = ${st.Rp}\\,\\Omega$, $R_s = ${st.Rs}\\,\\Omega$, $N_p = ${st.Np}\\text{ sarım}$, $N_s = ${st.Ns}\\text{ sarım}$\n- **Dönüştürme Oranı:** $$a = \\frac{N_p}{N_s} = \\frac{${st.Np}}{${st.Ns}} = ${a.toFixed(4)}, \\quad a^2 = ${a2.toFixed(4)}, \\quad R_s' = a^2 R_s = ${(a2*st.Rs).toFixed(2)}\\,\\Omega$$\n\n### 1. Boşta Çalışma Deneyi Sonuçları ve $\\cos(\\varphi_0)$ Hesapları\n\n$$\\cos(\\varphi_0) = \\frac{P_0}{V_0 \\cdot I_0}, \\quad I_{fe} = I_0 \\cos(\\varphi_0), \\quad I_m = I_0 \\sin(\\varphi_0), \\quad R_{fe} = \\frac{V_0}{I_{fe}}, \\quad X_m = \\frac{V_0}{I_m}$$\n\n| Kademe | $V_{BÇ}$ (V) | $I_{BÇ}$ (mA) | $P_{BÇ}$ (W) | $S_0$ (VA) | $\\cos(\\varphi_0)$ | $\\varphi_0$ (°) | $I_{fe}$ (mA) | $I_m$ (mA) | $R_{fe}$ ($\\Omega$) | $X_m$ ($\\Omega$) |\n|---|---|---|---|---|---|---|---|---|---|---|\n${ocRows}\n\n### 2. Kısa Devre Deneyi Sonuçları ve $\\cos(\\varphi_{kd})$ Hesapları\n\n$$\\cos(\\varphi_{kd}) = \\frac{P_{kd}}{V_{kd} \\cdot I_{kd}}, \\quad Z_{kd} = \\frac{V_{kd}}{I_{kd}}, \\quad R_{eş} = \\frac{P_{kd}}{I_{kd}^2}, \\quad X_{eş} = \\sqrt{Z_{kd}^2 - R_{eş}^2}$$\n\n| Kademe | $V_{kd}$ (V) | $I_{kd}$ (A) | $P_{kd}$ (W) | $S_{kd}$ (VA) | $\\cos(\\varphi_{kd})$ | $\\varphi_{kd}$ (°) | $Z_{kd}$ ($\\Omega$) | $R_{eş}$ ($\\Omega$) | $X_{eş}$ ($\\Omega$) |\n|---|---|---|---|---|---|---|---|---|---|\n${scRows}\n\n> [!WARNING] 1. Kademe Wattmetre Duyarlılık Yorumu\n> 1. kademede $S_{kd} = 10.45 \\times 0.418 = 4.37\\text{ VA}$ iken analog wattmetrede $P_{kd} = 5\\text{ W}$ okunmuştur (alt skala yuvarlama hatası nedeniyle $P_{kd}/S_{kd} = 1.145 > 1$). Nominal akıma yakın **2. ve 3. kademeler** ($I_{kd} = 0.794\\text{ A}$ ve $1.02\\text{ A}$) baz alındığında $Z_{kd} \\approx 28.87\\,\\Omega$, $R_{eş,AC} \\approx 28.83\\,\\Omega$ ve $\\cos(\\varphi_{kd}) \\approx 0.9987$ elde edilir.\n`;
  const rel='Elektrik_Makineleri_Lab/Deney_2_Tek_Fazli_Transformator.md';
  const id='note:'+rel;
  try{
    const cur=await api('/api/note?rel='+encodeURIComponent(rel));
    const marker='## 📊 Laboratuvar Defteri Ölçüm Sonuçları ve Çözümleri';
    const baseContent=cur.content.includes(marker)?cur.content.slice(0,cur.content.indexOf(marker)).replace(/\n---\s*$/,''):cur.content;
    noteCache[id]=await api('/api/note',{rel,content:baseContent.replace(/\s*$/,'')+mdBlock});
    toast('✅ Defter hesapları Deney 2 notuna aktarıldı!',id);
    openPage(id);
  }catch(e){ alert('Nota aktarma hatası: '+e.message); }
}
function renderTrafoLab(m){
  const st=TRAFO_STATE;
  const a=st.Np/st.Ns, a2=a*a, RsP=a2*st.Rs, Rdc=st.Rp+RsP;
  const ocCalcs=st.oc.map(calcOC), scCalcs=st.sc.map(calcSC);
  const curOC=ocCalcs[st.ocIdx]||ocCalcs[0], curSC=scCalcs[st.scIdx]||scCalcs[0];
  m.innerHTML=`<div class="sim" style="max-width:1020px;padding:24px 28px 90px">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div>
        <h1 style="font-size:24px">⚡ Trafo Lab Analizörü — El Yazısı Defter Verilerin</h1>
        <div style="color:var(--mut);font-size:13px">Sayfa 4–6'daki Boşta Çalışma & Kısa Devre ölçümlerin otomatik çözüldü. Satırlara tıklayarak fazör ve şemayı canlı incele.</div>
      </div>
      <div style="display:flex;gap:8px">
        <button class="hb" onclick="openRightViewer('Elektrik_Makineleri_Lab/_gorseller/IMG20261102121140_120042.jpg','Defter Sayfası')" title="Defter fotoğrafını sağda aç">📷 Defter Fotoğrafı</button>
        <button class="btn" style="padding:7px 14px;font-size:12.5px" onclick="exportTrafoToNote()">📄 Hesapları Deney 2 Notuna Aktar</button>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;background:var(--bg);border:1px solid var(--line);padding:12px;border-radius:10px;font:12px var(--mono)">
      <label style="display:flex;flex-direction:column;gap:3px;color:var(--mut)">Rₚ (Primer DC Ω)<input type="number" step="0.1" value="${st.Rp}" onchange="TRAFO_STATE.Rp=+this.value||0.1;renderTrafoLab($('#main'))" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);padding:5px 8px;border-radius:6px;font:inherit"></label>
      <label style="display:flex;flex-direction:column;gap:3px;color:var(--mut)">Rₛ (Sekonder DC Ω)<input type="number" step="0.1" value="${st.Rs}" onchange="TRAFO_STATE.Rs=+this.value||0.1;renderTrafoLab($('#main'))" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);padding:5px 8px;border-radius:6px;font:inherit"></label>
      <label style="display:flex;flex-direction:column;gap:3px;color:var(--mut)">Nₚ (Primer Sarım)<input type="number" step="1" value="${st.Np}" onchange="TRAFO_STATE.Np=+this.value||1;renderTrafoLab($('#main'))" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);padding:5px 8px;border-radius:6px;font:inherit"></label>
      <label style="display:flex;flex-direction:column;gap:3px;color:var(--mut)">Nₛ (Sekonder Sarım)<input type="number" step="1" value="${st.Ns}" onchange="TRAFO_STATE.Ns=+this.value||1;renderTrafoLab($('#main'))" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);padding:5px 8px;border-radius:6px;font:inherit"></label>
      <div style="display:flex;flex-direction:column;justify-content:center;padding:4px 8px;border-left:2px solid var(--cu)">
        <span style="color:var(--mut)">Dönüştürme Oranı</span>
        <b style="color:var(--cu);font-size:14px">a = ${a.toFixed(4)}</b>
        <small style="color:var(--mut)">a² = ${a2.toFixed(3)} (Düşürücü)</small>
      </div>
      <div style="display:flex;flex-direction:column;justify-content:center;padding:4px 8px;border-left:2px solid var(--ok)">
        <span style="color:var(--mut)">İndirgenmiş DC Direnç</span>
        <b style="color:var(--ok);font-size:14px">R_eş,DC = ${Rdc.toFixed(2)} Ω</b>
        <small style="color:var(--mut)">Rₛ′ = a²Rₛ = ${RsP.toFixed(2)} Ω</small>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:1.35fr 1fr;gap:12px;align-items:stretch">
      <div style="display:flex;flex-direction:column;gap:6px">
        <div class="ph" style="padding:0">Canlı Primere İndirgenmiş Eşdeğer Devre (Kademe #${st.ocIdx+1} & #${st.scIdx+1})</div>
        ${liveTrafoSvg(st,curOC,curSC)}
      </div>
      <div style="display:flex;flex-direction:column;gap:6px">
        <div class="ph" style="padding:0">Canlı Fazör Diyagramı (I₀ = I_fe + jI_m) & Karakteristik Eğri</div>
        <canvas id="trafoCv" width="440" height="245" style="height:100%"></canvas>
      </div>
    </div>

    <div>
      <div class="ph" style="padding:0 0 6px"><span>1. Boşta Çalışma Deneyi Sonuçları (Defterde "cos φ₀ hesaplanacak" Sütunu Çözüldü)</span><span style="color:var(--cu)">Satıra tıkla → şemaya yansıt</span></div>
      <table style="width:100%;border-collapse:collapse;font:12.5px var(--mono);border:1px solid var(--line)">
        <thead><tr style="background:var(--bg);color:var(--cu)">
          <th style="padding:7px">#</th><th>V_BÇ (V)</th><th>I_BÇ (mA)</th><th>P_BÇ (W)</th><th>S₀ (VA)</th>
          <th style="background:var(--cu-d)">cos(φ₀) ★</th><th>φ₀ (°)</th><th>I_fe (mA)</th><th>I_m (mA)</th><th>R_fe (Ω)</th><th>X_m (Ω)</th>
        </tr></thead>
        <tbody>
          ${st.oc.map((r,i)=>{
            const c=ocCalcs[i], sel=i===st.ocIdx;
            return `<tr onclick="TRAFO_STATE.ocIdx=${i};renderTrafoLab($('#main'))" style="cursor:pointer;background:${sel?'var(--cu-d)':(i%2?'var(--bg3)':'transparent')};border-bottom:1px solid var(--line)">
              <td style="padding:6px 8px;color:${sel?'var(--cu)':'var(--mut)'}"><b>${i+1})</b></td>
              <td><input type="number" step="1" value="${r.V}" onclick="event.stopPropagation()" onchange="TRAFO_STATE.oc[${i}].V=+this.value;renderTrafoLab($('#main'))" style="width:62px;background:transparent;border:1px solid var(--line);color:var(--txt);padding:2px 5px;border-radius:4px;font:inherit"></td>
              <td><input type="number" step="0.01" value="${r.I_mA}" onclick="event.stopPropagation()" onchange="TRAFO_STATE.oc[${i}].I_mA=+this.value;renderTrafoLab($('#main'))" style="width:68px;background:transparent;border:1px solid var(--line);color:var(--txt);padding:2px 5px;border-radius:4px;font:inherit"></td>
              <td><input type="number" step="0.1" value="${r.P}" onclick="event.stopPropagation()" onchange="TRAFO_STATE.oc[${i}].P=+this.value;renderTrafoLab($('#main'))" style="width:58px;background:transparent;border:1px solid var(--line);color:var(--txt);padding:2px 5px;border-radius:4px;font:inherit"></td>
              <td style="padding:6px 8px">${c.S.toFixed(2)}</td>
              <td style="padding:6px 8px;color:var(--cu);font-weight:600;background:var(--cu-d)">${c.cos.toFixed(4)}</td>
              <td style="padding:6px 8px">${c.phi.toFixed(1)}°</td>
              <td style="padding:6px 8px;color:var(--cu)">${c.Ife_mA.toFixed(2)}</td>
              <td style="padding:6px 8px;color:var(--blue)">${c.Im_mA.toFixed(2)}</td>
              <td style="padding:6px 8px;color:var(--ok)">${Math.round(c.Rfe)}</td>
              <td style="padding:6px 8px;color:var(--blue)">${Math.round(c.Xm)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>

    <div>
      <div class="ph" style="padding:0 0 6px"><span>2. Kısa Devre Deneyi Sonuçları (Defterde "cos φ_kd hesaplanacak" Sütunu Çözüldü)</span><span style="color:var(--cu)">Satıra tıkla → şemaya yansıt</span></div>
      <table style="width:100%;border-collapse:collapse;font:12.5px var(--mono);border:1px solid var(--line)">
        <thead><tr style="background:var(--bg);color:var(--cu)">
          <th style="padding:7px">#</th><th>V_kd (V)</th><th>I_kd (A)</th><th>P_kd (W)</th><th>S_kd (VA)</th>
          <th style="background:var(--cu-d)">cos(φ_kd) ★</th><th>φ_kd (°)</th><th>Z_kd (Ω)</th><th>R_eş (Ω)</th><th>X_eş (Ω)</th><th>Xₚ ≈ Xₛ′ (Ω)</th>
        </tr></thead>
        <tbody>
          ${st.sc.map((r,i)=>{
            const c=scCalcs[i], sel=i===st.scIdx;
            return `<tr onclick="TRAFO_STATE.scIdx=${i};renderTrafoLab($('#main'))" style="cursor:pointer;background:${sel?'var(--cu-d)':(i%2?'var(--bg3)':'transparent')};border-bottom:1px solid var(--line)">
              <td style="padding:6px 8px;color:${sel?'var(--cu)':'var(--mut)'}"><b>${i+1})</b></td>
              <td><input type="number" step="0.01" value="${r.V}" onclick="event.stopPropagation()" onchange="TRAFO_STATE.sc[${i}].V=+this.value;renderTrafoLab($('#main'))" style="width:68px;background:transparent;border:1px solid var(--line);color:var(--txt);padding:2px 5px;border-radius:4px;font:inherit"></td>
              <td><input type="number" step="0.001" value="${r.I}" onclick="event.stopPropagation()" onchange="TRAFO_STATE.sc[${i}].I=+this.value;renderTrafoLab($('#main'))" style="width:68px;background:transparent;border:1px solid var(--line);color:var(--txt);padding:2px 5px;border-radius:4px;font:inherit"></td>
              <td><input type="number" step="0.5" value="${r.P}" onclick="event.stopPropagation()" onchange="TRAFO_STATE.sc[${i}].P=+this.value;renderTrafoLab($('#main'))" style="width:58px;background:transparent;border:1px solid var(--line);color:var(--txt);padding:2px 5px;border-radius:4px;font:inherit"></td>
              <td style="padding:6px 8px">${c.S.toFixed(2)}</td>
              <td style="padding:6px 8px;color:${c.over?'var(--err)':'var(--cu)'};font-weight:600;background:var(--cu-d)" title="${c.over?'P_kd > V_kd·I_kd (Wattmetre alt skala yuvarlama sapması)':''}">${c.over?`1.000 (ham:${c.rawCos.toFixed(2)}⚠)`:c.cos.toFixed(4)}</td>
              <td style="padding:6px 8px">${c.phi.toFixed(1)}°</td>
              <td style="padding:6px 8px">${c.Z.toFixed(2)}</td>
              <td style="padding:6px 8px;color:var(--ok)">${c.Res.toFixed(2)}</td>
              <td style="padding:6px 8px;color:var(--blue)">${c.Xes.toFixed(2)}</td>
              <td style="padding:6px 8px;color:var(--blue)">${(c.Xes/2).toFixed(2)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
      <div style="margin-top:8px;padding:10px 12px;background:var(--bg);border-left:3px solid var(--cu);border-radius:0 8px 8px 0;font-size:12.5px;color:var(--txt)">
        <b style="color:var(--cu)">💡 Raporda Hoca Puanı Kazandıran Bulgu (Kısa Devre 1. Kademe):</b> Defterindeki 1. kademede <code>V_kd·I_kd = 10.45 × 0.418 = 4.37 VA</code> iken wattmetreden <code>P_kd = 5 W</code> okunmuş (analog wattmetrenin alt skalada ~0.6 W yuvarlama sapması nedeniyle <code>P_kd / S_kd = 1.145 &gt; 1</code> çıkıyor). 2. ve 3. kademelerde (<code>0.794 A</code> ve <code>1.02 A</code>) bu hata kaybolur ve <code>Z_kd ≈ 28.87 Ω</code>, <code>R_eş,AC ≈ 28.83 Ω</code>, <code>cos(φ_kd) = 0.9987</code> bulunur. Ayrıca <code>R_eş,AC (28.8 Ω) &gt; R_eş,DC (15.0 Ω)</code> farkı AC deri etkisi (skin effect) ve kaçak akı ek kayıplarından kaynaklanır.
      </div>
    </div>
  </div>`;

  const cv=$('#trafoCv'); if(!cv)return;
  const pal=getThemeCanvasPal();
  const g=cv.getContext('2d'), W=cv.width, H=cv.height;
  g.clearRect(0,0,W,H);
  g.font='11px JetBrains Mono, monospace';
  // Sol yarı: Fazör Diyagramı (V1, I0, Ife, Im)
  const ox=34, oy=36, len=150;
  g.strokeStyle=pal.line; g.lineWidth=1;
  g.beginPath(); g.moveTo(ox,oy); g.lineTo(ox+len+18,oy); g.moveTo(ox,oy); g.lineTo(ox,oy+len+18); g.stroke();
  g.fillStyle=pal.mut; g.fillText('Fazör (Boşta #'+ (st.ocIdx+1) +')', ox, 20);
  // V1 vektörü (yatay referans)
  g.strokeStyle=pal.cu; g.lineWidth=2.2;
  g.beginPath(); g.moveTo(ox,oy); g.lineTo(ox+len,oy); g.stroke();
  g.fillStyle=pal.cu; g.fillText(`V₁=${st.oc[st.ocIdx].V}V (0°)`, ox+len-52, oy-7);
  // Ife (yatay) ve Im (dikey aşağı - endüktif geri)
  const rad=curOC.phi*Math.PI/180;
  const rI=len*0.88, ix=ox+rI*Math.cos(rad), iy=oy+rI*Math.sin(rad);
  g.setLineDash([4,3]); g.strokeStyle=pal.mut; g.lineWidth=1.1;
  g.beginPath(); g.moveTo(ix,oy); g.lineTo(ix,iy); g.moveTo(ox,iy); g.lineTo(ix,iy); g.stroke();
  g.setLineDash([]);
  // Ife
  g.strokeStyle=pal.ok; g.lineWidth=2;
  g.beginPath(); g.moveTo(ox,oy); g.lineTo(ix,oy); g.stroke();
  g.fillStyle=pal.ok; g.fillText(`I_fe=${curOC.Ife_mA.toFixed(1)}mA`, ox+12, oy+14);
  // Im
  g.strokeStyle=pal.blue; g.lineWidth=2;
  g.beginPath(); g.moveTo(ox,oy); g.lineTo(ox,iy); g.stroke();
  g.fillStyle=pal.blue; g.fillText(`I_m=${curOC.Im_mA.toFixed(1)}mA`, ox+5, Math.min(H-10,iy+14));
  // I0
  g.strokeStyle=pal.txt; g.lineWidth=2.3;
  g.beginPath(); g.moveTo(ox,oy); g.lineTo(ix,iy); g.stroke();
  g.beginPath(); g.arc(ox,oy,34,0,rad); g.strokeStyle=pal.cu; g.lineWidth=1.4; g.stroke();
  g.fillStyle=pal.cu; g.fillText(`φ₀=${curOC.phi.toFixed(1)}°`, ox+38, oy+22);
  g.fillStyle=pal.txt; g.fillText(`I₀=${st.oc[st.ocIdx].I_mA}mA`, ix-28, iy+15);

  // Sağ yarı: Boşta Çalışma Mıknatıslanma Eğrisi (V0 - I0)
  const gx=245, gy=32, gw=175, gh=175;
  g.strokeStyle=pal.line; g.lineWidth=1;
  g.strokeRect(gx,gy,gw,gh);
  g.fillStyle=pal.mut; g.fillText('Mıknatıslanma (V₀–I₀)', gx, 20);
  g.fillText('I₀(mA) →', gx+gw-55, gy+gh+16);
  g.strokeStyle=pal.cu; g.lineWidth=2; g.beginPath();
  st.oc.forEach((p,idx)=>{
    const px=gx+12+(p.I_mA-15)/16*(gw-24);
    const py=gy+gh-12-(p.V-80)/125*(gh-24);
    if(idx===0) g.moveTo(px,py); else g.lineTo(px,py);
  });
  g.stroke();
  st.oc.forEach((p,idx)=>{
    const px=gx+12+(p.I_mA-15)/16*(gw-24);
    const py=gy+gh-12-(p.V-80)/125*(gh-24);
    g.fillStyle=idx===st.ocIdx?pal.ok:pal.cu;
    g.beginPath(); g.arc(px,py,idx===st.ocIdx?5.5:3.5,0,Math.PI*2); g.fill();
    g.fillStyle=idx===st.ocIdx?pal.txt:pal.mut;
    g.fillText(`${p.V}V`, px-12, py-8);
  });
}

/* ---------- NotebookLM tarzı: ortada sohbet, sağda Studio ---------- */
const STUDIO_KEY='agydesk_studio_notes';
let studioNotes=[]; try{ studioNotes=JSON.parse(localStorage.getItem(STUDIO_KEY)||'[]'); }catch(e){}
let studioPendingTitle=null, studioOpenId=null;
const STUDIO_TILES=[['ozet','☰'],['fisle','▤'],['whisper','✎'],['teardown','◈'],['spice','∿'],['pcb','▦']];
function saveStudio(){ try{ localStorage.setItem(STUDIO_KEY,JSON.stringify(studioNotes.slice(0,100))); }catch(e){} }
function getScopedStudioNotes(){
  const k=currentKasa||'all';
  return studioNotes.filter(n=>(n.kasa||'all')===k);
}
function studioAdd(title,md,html,kasaKey=currentKasa){
  studioNotes.unshift({id:'sn'+Date.now(),kasa:(kasaKey||'all'),t:title,md:md||'',h:html||mdToHtml(md||''),ts:Date.now()});
  saveStudio(); renderStudio();
}
function studioSaveMsg(i){
  const m=getStudySess().msgs[i]; if(!m) return;
  const d=document.createElement('div'); d.innerHTML=m.h; d.querySelectorAll('.route').forEach(x=>x.remove());
  const txt=d.textContent.trim();
  studioAdd(txt.slice(0,48)||'Not',txt,d.innerHTML,currentKasa);
  toast('📌 Studio notlarına kaydedildi');
}
function studioDel(id){ studioNotes=studioNotes.filter(n=>n.id!==id); saveStudio(); renderStudio(); }
function studioCopy(id){ const n=studioNotes.find(x=>x.id===id); if(n&&navigator.clipboard) navigator.clipboard.writeText(n.md||n.t); }
function studioToggle(id){ studioOpenId=(studioOpenId===id)?null:id; renderStudio(); }
function renderStudio(){
  const b=$('#rb-studio'); if(!b) return;
  const scoped=getScopedStudioNotes();
  const kObj=kasalarData.find(k=>k.key===currentKasa);
  const kName=kObj?kObj.title:'Tüm Kasalar';
  const html=`<div class="rview-head"><span>✦</span><b>Studio</b><span class="st-kasa-pill" title="${escAttr(kName)}">${escHtml(kName)}</span></div><div class="st-wrap">
    <div class="st-h"><span>Oluştur</span></div>
    <div class="st-grid">${STUDIO_TILES.map(([k,ic])=>`<button class="st-tile" onclick="runSkill('${k}')"><span class="ic">${ic}</span>${SK[k].h}</button>`).join('')}</div>
    <div class="st-h"><span>Notlar</span><span>${scoped.length}</span></div>
    ${scoped.length?scoped.map(n=>`<div class="st-card"><div class="t" onclick="studioToggle('${n.id}')">${studioOpenId===n.id?'▾':'▸'} ${n.t.replace(/</g,'&lt;')}</div>${studioOpenId===n.id?`<div class="full">${n.h}</div>`:`<div class="pv">${(n.md||'').replace(/[<#*]/g,'').slice(0,220)}</div>`}<div class="ft"><span>${new Date(n.ts).toLocaleString('tr-TR',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</span><span style="flex:1"></span><button onclick="studioCopy('${n.id}')" title="Kopyala">⧉</button><button onclick="studioDel('${n.id}')" title="Sil">🗑</button></div></div>`).join(''):`<div class="st-empty"><b>${escHtml(kName)}</b> kasası için oluşturulan çıktılar ve 📌 ile kaydettiğin yanıtlar burada birikir.</div>`}
  </div>`;
  if(b._lastHtml===html) return;
  b._lastHtml=html;
  b.innerHTML=html;
  runMermaid('#rb-studio .mermaid');
}

/* ---------- AgyAI Sağ Panel: Kayıtlar / Not Defteri ---------- */
const AI_SAVED_KEY='agydesk_ai_saved';
let aiSavedNotes=[]; try{ aiSavedNotes=JSON.parse(localStorage.getItem(AI_SAVED_KEY)||'[]'); }catch(e){}
let aiSavedOpenId=null, aiSavedQuery='', aiSavedComposerOpen=false, aiSavedScope='current';
function saveAiSaved(){ try{ localStorage.setItem(AI_SAVED_KEY,JSON.stringify(aiSavedNotes.slice(0,150))); }catch(e){} }
function getActiveAiSavedSessId(){ return isAI(active)?active:''; }
function aiSavedSetScope(scope){
  aiSavedScope=(scope==='all')?'all':'current';
  renderAiSaved();
}
function aiSavedPurgeSession(sessId){
  if(!sessId) return 0;
  const before=aiSavedNotes.length;
  aiSavedNotes=aiSavedNotes.filter(n=>n.sessId!==sessId);
  const removed=before-aiSavedNotes.length;
  if(removed>0){
    if(aiSavedOpenId&&!aiSavedNotes.some(n=>n.id===aiSavedOpenId)) aiSavedOpenId=null;
    saveAiSaved();
  }
  return removed;
}
function aiSavedAdd(title,md,html,sessId='',sessTitle=''){
  const id='sv'+Date.now();
  aiSavedNotes.unshift({id,t:title||'Kayıt',md:md||'',h:html||mdToHtml(md||''),sessId:sessId||'',sessTitle:sessTitle||'',ts:Date.now()});
  aiSavedOpenId=id;
  saveAiSaved(); renderAiSaved();
}
function aiSavedDel(id){
  aiSavedNotes=aiSavedNotes.filter(n=>n.id!==id);
  if(aiSavedOpenId===id) aiSavedOpenId=null;
  saveAiSaved(); renderAiSaved();
}
function aiSavedCopy(id){
  const n=aiSavedNotes.find(x=>x.id===id);
  if(n&&navigator.clipboard){ navigator.clipboard.writeText(n.md||n.t); toast('⧉ Kayıt kopyalandı'); }
}
function aiSavedToNote(id){
  const n=aiSavedNotes.find(x=>x.id===id);
  if(!n) return;
  openAppendToNotePicker(n.md||n.t,null);
}
function aiSavedToggle(id){ aiSavedOpenId=(aiSavedOpenId===id)?null:id; renderAiSaved(); }
function toggleAiSavedComposer(){
  aiSavedComposerOpen=!aiSavedComposerOpen;
  renderAiSaved();
  if(aiSavedComposerOpen) setTimeout(()=>$('#svNewBody')?.focus(),30);
}
function submitAiSavedNote(){
  const body=($('#svNewBody')?.value||'').trim();
  const titleIn=($('#svNewTitle')?.value||'').trim();
  if(!body&&!titleIn){ $('#svNewBody')?.focus(); return; }
  const firstLine=(body.split('\n').find(l=>l.trim())||body).replace(/^[#>*\-\s]+/,'').trim();
  const title=titleIn||firstLine.slice(0,56)||'Not';
  const curSid=getActiveAiSavedSessId();
  const curTitle=curSid?getAiSessionTitle(curSid):'Not';
  aiSavedComposerOpen=false;
  aiSavedAdd(title,body,mdToHtml(body),curSid,curTitle);
  toast('📝 Kayıtlara not eklendi');
}
function aiSavedOpenSess(sessId){
  if(!sessId||!ai[sessId]){ toast('Bu sohbet oturumu artık mevcut değil'); return; }
  switchAiSession(sessId);
}
function renderAiSaved(){
  const b=$('#rb-saved'); if(!b) return;
  const curSid=getActiveAiSavedSessId();
  const effScope=(aiSavedScope==='all'||!curSid)?'all':'current';
  const curCount=curSid?aiSavedNotes.filter(n=>n.sessId===curSid).length:0;
  const allCount=aiSavedNotes.length;
  const scoped=effScope==='current'?aiSavedNotes.filter(n=>n.sessId===curSid):aiSavedNotes;
  const q=aiSavedQuery.trim().toLowerCase();
  const list=q?scoped.filter(n=>{
    const st=(n.sessId&&ai[n.sessId])?getAiSessionTitle(n.sessId):(n.sessTitle||'');
    return ((n.t||'')+' '+(n.md||'')+' '+st).toLowerCase().includes(q);
  }):scoped;
  const searchFocused=document.activeElement&&document.activeElement.id==='svSearchIn';
  const selStart=searchFocused?document.activeElement.selectionStart:null;
  const scopeBarHtml=curSid?`<div class="sv-scope" role="tablist" aria-label="Kayıt kapsamı">
      <button type="button" class="sv-scope-btn${effScope==='current'?' on':''}" onclick="aiSavedSetScope('current')">Bu Sohbet <span>${curCount}</span></button>
      <button type="button" class="sv-scope-btn${effScope==='all'?' on':''}" onclick="aiSavedSetScope('all')">Tümü <span>${allCount}</span></button>
    </div>`:'';
  const emptyHtml=q
    ?'Aramanla eşleşen kayıt bulunamadı.'
    :(effScope==='current'&&allCount>0
      ?`Bu sohbette kayıtlı çıktı yok. Yanıtların altındaki <b>🔖</b> ile ekleyebilir veya <button type="button" class="sv-link" onclick="aiSavedSetScope('all')">Tümü (${allCount})</button> görünümüne geçebilirsin.`
      :'AI yanıtlarının altındaki <b>🔖 Kayıtlara kaydet</b> butonuyla veya yukarıdaki <b>＋ Not</b> ile eklediklerin burada birikir.');
  b.innerHTML=`<div class="rview-head"><span>🔖</span><b>Kayıtlar</b><span class="st-kasa-pill">${scoped.length}</span><button class="hb" style="padding:2px 7px;font-size:11px" onclick="toggleAiSavedComposer()" title="Hızlı not ekle">${aiSavedComposerOpen?'✕ Kapat':'＋ Not'}</button></div><div class="st-wrap">
    ${scopeBarHtml}
    ${aiSavedComposerOpen?`<div class="sv-comp"><input id="svNewTitle" placeholder="Başlık (isteğe bağlı)…"><textarea id="svNewBody" rows="4" placeholder="Notunu veya özetini yaz (Markdown destekler)…"></textarea><div class="sv-comp-act"><button class="hb" style="padding:3px 9px;font-size:11.5px" onclick="toggleAiSavedComposer()">İptal</button><button class="btn" style="padding:4px 11px;font-size:11.5px" onclick="submitAiSavedNote()">Kaydet</button></div></div>`:''}
    ${scoped.length?`<input class="sv-search" id="svSearchIn" value="${escAttr(aiSavedQuery)}" placeholder="${effScope==='current'?'Bu sohbette ara…':'Tüm kayıtlarda ara…'}" oninput="aiSavedQuery=this.value;renderAiSaved()">`:''}
    ${list.length?list.map(n=>{
      const liveTitle=(n.sessId&&ai[n.sessId])?getAiSessionTitle(n.sessId):(n.sessTitle||'');
      const srcHtml=(effScope==='all'&&liveTitle)?(n.sessId&&ai[n.sessId]?`<button class="sv-src" onclick="aiSavedOpenSess('${escAttr(n.sessId)}')" title="Kaynak sohbete git: ${escAttr(liveTitle)}">${escHtml(liveTitle)}</button>`:`<span class="sv-src static" title="${escAttr(liveTitle)}">${escHtml(liveTitle)}</span>`):'';
      return `<div class="st-card"><div class="t" onclick="aiSavedToggle('${n.id}')">${aiSavedOpenId===n.id?'▾':'▸'} ${escHtml(n.t||'Kayıt')}</div>${aiSavedOpenId===n.id?`<div class="full">${n.h}</div>`:`<div class="pv">${escHtml((n.md||'').replace(/[#*`>]/g,'').slice(0,220))}</div>`}<div class="ft"><span>${new Date(n.ts).toLocaleString('tr-TR',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</span>${srcHtml}<span style="flex:1"></span><button onclick="aiSavedToNote('${n.id}')" title="Kasa notuna ekle">📝</button><button onclick="aiSavedCopy('${n.id}')" title="Kopyala">⧉</button><button onclick="aiSavedDel('${n.id}')" title="Sil">🗑</button></div></div>`;
    }).join(''):`<div class="st-empty">${emptyHtml}</div>`}
  </div>`;
  if(searchFocused){
    const inp=$('#svSearchIn');
    if(inp){ inp.focus(); if(selStart!==null) inp.setSelectionRange(selStart,selStart); }
  }
  runMermaid('#rb-saved .mermaid');
}
function studioSend(q){
  q=(q||'').trim();
  const sid=getStudySessId();
  const s=ensureStudySession(sid);
  if(!q&&!(s&&s.attachments&&s.attachments.length)) return;
  studioPendingTitle=null; aiSend(sid,q);
}
function renderStudyChat(m){
  const sid=getStudySessId();
  const s=ensureStudySession(sid);
  s.unread=false;
  const prevSc=$('#scIn');
  if(prevSc&&prevSc.dataset&&prevSc.dataset.sessId&&prevSc.value) chatDrafts[prevSc.dataset.sessId]=prevSc.value;
  m.scrollTop=0;
  if(_studyChatDomStash&&_studyChatDomStash.node){
    const wrap=_studyChatDomStash.node;
    _studyChatDomStash=null;
    const stashedChat=wrap.querySelector('#scChat');
    const saved=chatScrollMap['studychat:'+sid]||{top:0,atBottom:true};
    if(stashedChat) stashedChat._restoringScroll=true;
    m.innerHTML='';
    m.appendChild(wrap);
    if(typeof syncMainResizeAnchorTarget==='function') syncMainResizeAnchorTarget(false);
    const i=$('#scIn');
    if(i){
      i.dataset.sessId=sid;
      const draft=chatDrafts[sid]||'';
      if(i.value!==draft){ i.value=draft; autoGrow(i); syncGemBoxState(i); }
    }
    renderChatAttachments(sid);
    updateSideAiCtx();
    renderStudyChatBody(saved);
    if(i) i.focus({preventScroll:true});
    return;
  }
  m.innerHTML=`<div class="sc-wrap"><div class="sc-head"><b>Sohbet</b><label class="sc-src-wrap" title="Kasa değiştir (her kasa kendi sohbetine ve Studio notlarına sahiptir)">📚 <select class="sc-src-sel" id="scSrcSel" onchange="selectKasaFilter(this.value)"></select><svg class="sc-src-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></label><span style="flex:1"></span><button class="hb" onclick="clearSrcAi()" title="Bu kasanın sohbetini sıfırla">🧹 Temizle</button><button class="hb stop" id="scStop" style="display:none" onclick="aiStop(getStudySessId())">■ Dur</button></div>
    <div class="sc-body" id="scChat"></div>
    <div class="sc-foot"><div class="sc-chips" id="scChips"></div><div class="sc-foot-in">${gemComposerHtml({sessId:sid,inputId:'scIn',sendId:'scGo',attachId:'scAttach',placeholder:"Kaynaklarınıza ve AgyDesk'e sorun…",compact:false,showDisclaimer:true})}</div></div></div>`;
  const i=$('#scIn'), go=()=>{
    const curSid=getStudySessId();
    const cur=ensureStudySession(curSid);
    if(cur&&(cur.running||cur.pending)){ aiStop(curSid); return; }
    const v=i.value;
    if(!v.trim()&&!(cur&&cur.attachments&&cur.attachments.length)) return;
    delete chatDrafts[curSid];
    i.value=''; autoGrow(i); syncGemBoxState(i); studioSend(v);
  };
  if(i){ i.dataset.sessId=sid; if(chatDrafts[sid]){ i.value=chatDrafts[sid]; autoGrow(i); syncGemBoxState(i); } }
  $('#scGo').onclick=go;
  i.onkeydown=e=>{ if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){ e.preventDefault(); e.stopPropagation(); if(!i.value.trim()&&triggerActiveApproval(getStudySessId(),true)) return; go(); } };
  i.oninput=()=>{ chatDrafts[getStudySessId()]=i.value; autoGrow(i); syncGemBoxState(i); };
  wireAiSlash(i);
  wireChatDrop(m.querySelector('.sc-wrap'),()=>getStudySessId());
  renderChatAttachments(sid);
  syncAllGemBoxes();
  if(typeof syncMainResizeAnchorTarget==='function') syncMainResizeAnchorTarget(false);
  updateSideAiCtx(); renderStudyChatBody(); i.focus({preventScroll:true});
}
function applyStudyChatScroll(c,sid,saved,forceBottom=false){
  if(!c) return;
  const goBottom=forceBottom||!saved||saved.atBottom||!Number.isFinite(saved.top);
  const apply=()=>{
    if(active!=='studychat'||$('#scChat')!==c||getStudySessId()!==sid) return;
    if(goBottom){
      c.scrollTop=c.scrollHeight;
    }else{
      c.scrollTop=Math.min(saved.top,Math.max(0,c.scrollHeight-c.clientHeight));
    }
  };
  c._restoringScroll=true;
  apply();
  requestAnimationFrame(()=>{
    apply();
    requestAnimationFrame(()=>{
      apply();
      c._restoringScroll=false;
      saveChatScroll('studychat');
      if(typeof syncMainResizeAnchorTarget==='function') syncMainResizeAnchorTarget(true);
    });
  });
}
function renderStudyChatBody(restoredScroll=null){
  const c=$('#scChat'); if(!c||active!=='studychat') return;
  const sid=getStudySessId();
  const s=ensureStudySession(sid);
  const msgs=s.msgs.map((x,i)=>({x,i})).filter(o=>!(o.i===0&&o.x.w==='a'&&s.msgs.length===1&&!isCompactMsg(o.x)));
  const isInitialMount=c.dataset.rendered!==sid;
  const n=getCheckedSources().length;
  const kObj=kasalarData.find(k=>k.key===currentKasa);
  const kName=kObj?kObj.title:'Tüm Kasalar';
  const lastMsg=s.msgs.length?s.msgs[s.msgs.length-1]:null;
  const fastSig=`${sid}|${s.msgs.length}|${lastMsg?((lastMsg.h||'').length+':'+(lastMsg.w||'')+':'+(lastMsg.ts||'')):''}|${s.running?1:0}|${(s.streamText||'').length}|${s.step||''}|${msgs.length?0:kName+':'+n}|${Object.keys(pages).length}`;
  if(!isInitialMount&&c._lastSig===fastSig){
    const st0=$('#scStop'); if(st0) st0.style.display=(s.running||s.pending)?'inline-flex':'none';
    if(restoredScroll) applyStudyChatScroll(c,sid,restoredScroll,false);
    return;
  }
  const prevLen=c.dataset.msgCount?+c.dataset.msgCount:-1;
  const prevScroll=restoredScroll&&Number.isFinite(restoredScroll.top)?restoredScroll.top:c.scrollTop;
  const nearBottom=restoredScroll?Boolean(restoredScroll.atBottom):(!isInitialMount&&(c.scrollHeight-c.clientHeight-c.scrollTop)<80);
  if(!c.dataset.scrollHooked){
    c.dataset.scrollHooked='1';
    c.addEventListener('scroll',()=>saveChatScroll('studychat'),{passive:true});
  }
  let h='';
  if(!msgs.length&&!s.running){
    h=`<div class="sc-hero"><div class="big">${escHtml(kName)}</div><div class="sub">${n} kaynak seçili · soru sor ya da sağdaki Studio'dan çıktı oluştur</div></div>`;
  }else{
    h=msgs.map(({x,i})=>renderMsgRowHtml(sid,x,i,true)).join('');
    if(s.running&&s.streamText) h+=`<div class="sc-msg a live-stream" data-sid="${escAttr(sid)}">${escHtml(s.streamText)}</div>`;
    if(s.running) h+=`<div class="sc-msg a" data-run-sid="${escAttr(sid)}"><span class="spin"></span> <span data-step-sid="${escAttr(sid)}">${escHtml(s.step||'Çalışıyor…')}</span></div>`;
  }
  const _newInner=`<div class="sc-col">${h}</div>`;
  if(!isInitialMount&&c._lastInner===_newInner){
    c._lastSig=fastSig;
    const st0=$('#scStop'); if(st0) st0.style.display=(s.running||s.pending)?'inline-flex':'none';
    if(restoredScroll) applyStudyChatScroll(c,sid,restoredScroll,false);
    return;
  }
  c._lastSig=fastSig;
  c._lastInner=_newInner;
  if(typeof invalidateResizeAnchor==='function') invalidateResizeAnchor(c);
  c.innerHTML=_newInner;
  c.dataset.rendered=sid;
  c.dataset.msgCount=String(msgs.length);
  let pinBottom=false;
  if(scrollChatToLastReply(c,s)){
    c._restoringScroll=false;
    saveChatScroll('studychat');
  }else if(isInitialMount){
    const saved=restoredScroll||chatScrollMap['studychat:'+sid];
    if(saved&&!saved.atBottom){
      applyStudyChatScroll(c,sid,saved,false);
    }else{
      applyStudyChatScroll(c,sid,saved,true);
      pinBottom=true;
    }
  }else if(msgs.length!==prevLen||nearBottom){
    applyStudyChatScroll(c,sid,null,true);
    pinBottom=true;
  }else{
    applyStudyChatScroll(c,sid,{top:prevScroll,atBottom:false},false);
  }
  const st=$('#scStop'); if(st) st.style.display=(s.running||s.pending)?'inline-flex':'none';
  const ch=$('#scChips');
  if(ch) ch.innerHTML=msgs.length?'':['Bu kaynakları özetle','Kritik formülleri listele','Sınavda çıkabilecek sorular'].map(q=>`<button onclick="studioSend('${q}')">${q}</button>`).join('');
  syncAllGemBoxes();
  runMermaid('#scChat .mermaid',false,pinBottom?()=>{ if(active==='studychat'&&$('#scChat')&&getStudySessId()===sid){ $('#scChat').scrollTop=$('#scChat').scrollHeight; saveChatScroll('studychat'); } }:null);
}
/* ---------- Sohbet / yönlendirici (Sağ Panel Gerçek AI) ---------- */
function chat(who,html){
  ai.side_ai.msgs.push({w:who==='me'?'me':'a',ts:nowMsgTs(),h:html});
  renderSideAi();
}
function autoGrow(el){el.style.height='auto';el.style.height=Math.min(el.scrollHeight+2,Math.round(innerHeight*0.5))+'px'}
function send(){
  const cur=ai.side_ai;
  if(cur&&(cur.running||cur.pending)){ aiStop('side_ai'); return; }
  const i=$('#chatIn'),q=i.value.trim();
  if(!q&&!(cur&&cur.attachments&&cur.attachments.length))return;
  i.value='';autoGrow(i);syncGemBoxState(i);
  aiSend('side_ai',q);
}
$('#send').onclick=send; $('#chatIn').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();e.stopPropagation();if(!e.target.value.trim()&&triggerActiveApproval('side_ai',true))return;send()}}; $('#chatIn').oninput=e=>{autoGrow(e.target);syncGemBoxState(e.target);}; wireAiSlash($('#chatIn'));
wireChatDrop($('#rb-ai'),()=>'side_ai');

/* ---------- Sağ sekmeler & Panel düğmeleri ---------- */
function syncPaneBtns(){
  const l=$('#leftTog'), r=$('#rightTog'), d=$('#aiDrawerTog');
  const leftOpen=!app.classList.contains('no-left');
  if(l) l.classList.toggle('on', leftOpen);
  if(d) d.classList.toggle('on', leftOpen);
  if(r) r.classList.toggle('on', !app.classList.contains('no-right'));
}
function togglePane(side){
  if(typeof lockResizeAnchor==='function') lockResizeAnchor();
  if(app.classList.contains('zen')){
    app.classList.remove('zen','pdf-zen');
    const zb=$('#zenBtn'); if(zb) zb.classList.remove('on');
    applyPaneWidths();
  }
  if(side==='right'&&isRightViewerShown()){
    closeRightViewer();
    return;
  }
  app.classList.toggle(side==='left'?'no-left':'no-right');
  if(side==='left'&&curMode==='write') writeNoLeft=app.classList.contains('no-left');
  if(side==='right'&&curMode==='write') writeNoRight=app.classList.contains('no-right');
  if(side==='left'&&curMode==='study') studyNoLeft=app.classList.contains('no-left');
  if(side==='right'&&curMode==='study') studyNoRight=app.classList.contains('no-right');
  if(side==='left'&&curMode==='ai'){
    cancelAiLeftPeek();
    aiNoLeft=app.classList.contains('no-left');
    try{ localStorage.setItem('agydesk_ai_no_left',aiNoLeft?'1':'0'); }catch(_){}
  }
  if(side==='right'&&curMode==='ai') aiNoRight=app.classList.contains('no-right');
  applyPaneWidths();
  syncPaneBtns();
  syncPdfFocusMode();
  saveSessionTabs();
  if(side==='right'&&!app.classList.contains('no-right')){
    if(curMode==='ai'){
      const onTab=$('.rt.on');
      if(!onTab||onTab.style.display==='none'||$('#rb-ai.on')) rtab('saved');
    }else if(curMode!=='study'&&!$('#rb-ai.on')){
      rtab('ai');
    }
    requestAnimationFrame(()=>{ const inp=$('#chatIn'); if(inp&&$('#rb-ai.on')) inp.focus({preventScroll:true}); });
  }
}
function toggleAllTreeFolders(){
  const folders=[];
  const walk=arr=>arr.forEach(x=>{
    if(x&&Array.isArray(x.k)){
      folders.push(x);
      walk(x.k);
    }
  });
  walk(tree);
  if(!folders.length) return;
  const targetOpen=!folders.some(x=>x.open);
  folders.forEach(x=>{
    x.open=targetOpen;
    const tk=x.spaceId?('space:'+x.spaceId):(x.rel||((x.id||'')+'|'+x.n));
    TREE_OPEN[tk]=targetOpen;
  });
  renderTree();
  syncTreeToggleBtns();
  saveSessionTabs();
}
function syncTreeToggleBtns(){
  let anyOpen=false;
  const walk=arr=>arr.forEach(x=>{
    if(x&&Array.isArray(x.k)){
      if(x.open) anyOpen=true;
      walk(x.k);
    }
  });
  walk(tree);
  const tip=anyOpen?'Tüm klasörleri kapat':'Tüm klasörleri aç';
  const aiBtn=$('#aiTreeTogBtn');
  if(aiBtn) aiBtn.title=tip;
  const act=$('#leftActBtn');
  if(act&&curMode!=='ai') act.title=tip;
}
function leftHeaderAct(){
  if(curMode==='ai'){ newSession(); return; }
  toggleAllTreeFolders();
}
function selectRightTab(t,opts={}){
  if(!t||!t.dataset||!t.dataset.rt) return;
  $('#rtabsBar').style.display='';
  if(viewerPrev&&!opts.preserveViewer){
    if(getPaneModeKey(curMode)===viewerPrev.mode){
      if(isRightViewerShown()) viewerPrev.viewerPct=rightPct;
      viewerPrev.parked=true;
    }
  }
  $$('.rt[data-rt]').forEach(x=>x.classList.toggle('on',x===t));
  $$('.rbody').forEach(b=>b.classList.toggle('on',b.id==='rb-'+t.dataset.rt));
  if(t.dataset.rt==='props') updateRightProps();
  if(t.dataset.rt==='studio') runMermaid('#rb-studio .mermaid');
  if(t.dataset.rt==='saved') renderAiSaved();
  syncRightViewerControls();
  if(!opts.silent) saveSessionTabs();
}
$$('.rt[data-rt]').forEach(t=>t.onclick=()=>selectRightTab(t));
function rtab(n,opts={}){
  if(typeof lockResizeAnchor==='function') lockResizeAnchor();
  if(n==='ai'&&curMode==='study') n='studio';
  if(n==='ai'&&curMode==='ai') n='saved';
  $('#rtabsBar').style.display='';
  const el=$(`.rt[data-rt=${n}]`);
  if(el) selectRightTab(el,{preserveViewer:Boolean(opts.preserveViewer),silent:true});
  app.classList.remove('no-right');
  if(curMode==='write') writeNoRight=false;
  if(curMode==='study') studyNoRight=false;
  if(curMode==='ai') aiNoRight=false;
  if(!isRightViewerShown()){ syncPanePctsFromMode(curMode); applyPaneWidths(); }
  syncRightViewerControls();
  syncPaneBtns();
  if(!opts.silent) saveSessionTabs();
}
function initResizers(){
  const rl=$('#resLeft'), rr=$('#resRight');
  const bind=(el,side)=>{
    if(!el)return;
    el.addEventListener('mousedown',ev=>{
      if(ev.button!==0)return;
      ev.preventDefault();
      if(typeof lockResizeAnchor==='function') lockResizeAnchor(true);
      el.classList.add('on');
      app.classList.add('resizing');
      const onMove=e=>{
        const avail=paneAvailW();
        if(side==='left'){
          const target=clampLeft(e.clientX-RAIL_W);
          setModePanePct('left',target/avail);
        }else{
          const target=clampRight(window.innerWidth-e.clientX);
          if(isRightViewerShown()){
            setViewerRightPct(target/avail);
          }else setModePanePct('right',target/avail);
        }
        applyPaneWidths();
      };
      const onUp=()=>{
        el.classList.remove('on');
        app.classList.remove('resizing');
        window.removeEventListener('mousemove',onMove);
        window.removeEventListener('mouseup',onUp);
        if(typeof unlockResizeAnchorAfterDrag==='function') unlockResizeAnchorAfterDrag();
        saveSessionTabs();
      };
      window.addEventListener('mousemove',onMove);
      window.addEventListener('mouseup',onUp);
    });
    el.addEventListener('dblclick',()=>{
      if(typeof lockResizeAnchor==='function') lockResizeAnchor();
      if(side==='left') setModePanePct('left',LEFT_PCT_DEF);
      else if(isRightViewerShown()){
        setViewerRightPct(Math.max(VIEWER_PCT_MIN,500/paneAvailW()));
      }
      else setModePanePct('right',RIGHT_PCT_DEF);
      applyPaneWidths();
      saveSessionTabs();
    });
  };
  bind(rl,'left');
  bind(rr,'right');
  let lastAppW=0;
  const syncOnResize=()=>{
    const w=app?app.clientWidth:window.innerWidth;
    if(w===lastAppW) return;
    lastAppW=w;
    applyPaneWidths();
  };
  window.addEventListener('resize',syncOnResize);
  if(typeof ResizeObserver!=='undefined'&&app){
    new ResizeObserver(syncOnResize).observe(app);
  }
  applyPaneWidths();
}
initResizers();

var _hostWinMax=null;
window.__setWinMaximized=function(flag){
  _hostWinMax=Boolean(flag);
  syncWinMaxIcon();
};
function syncWinMaxIcon(){
  const isMax=(_hostWinMax!==null ? _hostWinMax : (window.outerWidth>=screen.availWidth-4 && window.outerHeight>=screen.availHeight-4))
    || Boolean(document.fullscreenElement);
  document.body.classList.toggle('win-maximized',isMax);
  const btn=$('#winMaxBtn');
  if(!btn) return;
  btn.title=isMax?'Önceki boyut':'Ekranı kapla';
  btn.setAttribute('aria-label',btn.title);
  btn.innerHTML=isMax
    ? '<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M3 3V1.5h5.5V7H7" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/><rect x="1.5" y="3" width="5.5" height="5.5" rx=".6" stroke="currentColor" stroke-width="1.15"/></svg>'
    : '<svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="1.5" y="1.5" width="7" height="7" rx=".8" stroke="currentColor" stroke-width="1.2"/></svg>';
}
window.addEventListener('resize',()=>{ _hostWinMax=null; syncWinMaxIcon(); });
document.addEventListener('fullscreenchange',syncWinMaxIcon);
syncWinMaxIcon();

(function initWindowResizeHandles(){
  if(!(window.ipc && typeof window.ipc.postMessage==='function')) return;
  const dirs=['n','s','w','e','nw','ne','sw','se'];
  const frag=document.createDocumentFragment();
  for(const d of dirs){
    const el=document.createElement('div');
    el.className=`win-rz win-rz-${d}`;
    el.setAttribute('aria-hidden','true');
    el.addEventListener('mousedown',(ev)=>{
      if(ev.button!==0) return;
      ev.preventDefault();
      ev.stopPropagation();
      window.ipc.postMessage('resize:'+d);
    });
    frag.appendChild(el);
  }
  document.body.appendChild(frag);
})();

function winAct(cmd,skipSessionSave=false){
  if(cmd==='close'&&!skipSessionSave){
    try{ saveMainScroll(); saveSessionTabs(true); flushUiStateRemote(true); }catch(e){}
  }
  if(window.ipc && typeof window.ipc.postMessage==='function'){
    window.ipc.postMessage(cmd);
    if(cmd==='max') setTimeout(syncWinMaxIcon,80);
  }else if(cmd==='close'){
    window.close();
  }
}
(function initWindowBarDrag(){
  const tb=$('#topbar');
  if(!tb) return;
  const isInteractive=(el)=>Boolean(el&&el.closest('button,.tab,.tab-add,.tab-grp-chip,.tab-grp-hub-btn,.win-btn,.win-ctrls,input,select,textarea,a'));
  tb.addEventListener('mousedown',(e)=>{
    if(e.button!==0 || isInteractive(e.target)) return;
    const sx=e.screenX, sy=e.screenY;
    let moved=false;
    const onMove=(ev)=>{
      if(moved) return;
      if(Math.abs(ev.screenX-sx)>3 || Math.abs(ev.screenY-sy)>3){
        moved=true;
        cleanup();
        winAct('drag');
      }
    };
    const cleanup=()=>{
      window.removeEventListener('mousemove',onMove);
      window.removeEventListener('mouseup',cleanup);
    };
    window.addEventListener('mousemove',onMove);
    window.addEventListener('mouseup',cleanup);
  });
  tb.addEventListener('dblclick',(e)=>{
    if(isInteractive(e.target)) return;
    winAct('max');
  });
})();

/* ---------- Modlar ---------- */
let curMode='kasalar';
let writeNoLeft=false;
let writeNoRight=true;
let studyNoLeft=false;
let studyNoRight=false;
let aiNoLeft=(()=>{ try{ return localStorage.getItem('agydesk_ai_no_left')==='1'; }catch(_){ return false; } })();
let aiNoRight=true;
let _aiFirstEntered=false;
let _aiPeekTimer=null;
function cancelAiLeftPeek(){
  if(_aiPeekTimer){ clearTimeout(_aiPeekTimer); _aiPeekTimer=null; }
}
function peekAiLeftDrawer(ms=850){
  cancelAiLeftPeek();
  if(curMode!=='ai'||!aiNoLeft||!app) return;
  requestAnimationFrame(()=>{
    if(curMode!=='ai'||!aiNoLeft||!app) return;
    if(typeof lockResizeAnchor==='function') lockResizeAnchor();
    app.classList.remove('no-left');
    applyPaneWidths();
    syncPaneBtns();
    _aiPeekTimer=setTimeout(()=>{
      _aiPeekTimer=null;
      if(curMode==='ai'&&aiNoLeft&&app){
        if(typeof lockResizeAnchor==='function') lockResizeAnchor();
        app.classList.add('no-left');
        applyPaneWidths();
        syncPaneBtns();
      }
    },ms);
  });
}
function layoutMode(m){
  const prevMode=curMode;
  if(viewerPrev&&viewerPrev.mode===getPaneModeKey(prevMode)&&isRightViewerShown()){
    viewerPrev.viewerPct=rightPct;
  }
  if(m!=='ai') cancelAiLeftPeek();
  curMode=m;
  if(app){ app.dataset.mode=m; app.classList.toggle('mode-ai',m==='ai'); }
  $$('.rbtn[data-mode]').forEach(b=>b.classList.toggle('on',b.dataset.mode===m));
  const logo=$('.rail .logo');
  if(logo) logo.classList.toggle('on',m==='kasalar');
  const show=(treeVis,src,sess,title)=>{
    $('#tree').style.display=treeVis?'':'none';
    $('#sources').style.display=src?'block':'none';
    $('#sessWrap').style.display=sess?'flex':'none';
    $('#leftTitle').textContent=title;
    const act=$('#leftActBtn');
    if(act){ act.textContent=sess?'＋':'↕'; act.title=sess?'Yeni AI oturumu':'Klasörleri daralt/genişlet'; }
  };
  $('.rt[data-rt=ai]').style.display=(m==='ai'||m==='study')?'none':'';
  $('.rt[data-rt=studio]').style.display=(m==='study')?'':'none';
  $('.rt[data-rt=saved]').style.display=(m==='ai')?'':'none';
  const restoreViewerHere=Boolean(viewerPrev&&!viewerPrev.parked&&viewerPrev.mode===getPaneModeKey(m)&&(m==='write'||m==='study'||m==='ai'));
  if(!restoreViewerHere){
    $('#rtabsBar').style.display='';
    if(m!=='study'&&m!=='ai'&&($('.rt[data-rt=studio].on')||$('.rt[data-rt=saved].on')||prevMode==='ai'||$('#rb-viewer.on'))){
      const a=$('.rt[data-rt=ai]'); if(a) selectRightTab(a,{preserveViewer:true,silent:true});
    }
  }
  if(m==='kasalar'){app.classList.add('no-left','no-right');show(1,0,0,'Kasa Notları');}
  if(m==='write'){app.classList.toggle('no-left',!!writeNoLeft);app.classList.toggle('no-right',!!writeNoRight);show(1,0,0,'Kasa Notları');}
  if(m==='study'){show(0,1,0,'Kaynaklar');renderStudio();if(!restoreViewerHere){const stEl=$('.rt[data-rt=studio]');if(stEl)selectRightTab(stEl,{preserveViewer:true,silent:true});}app.classList.toggle('no-left',!!studyNoLeft);app.classList.toggle('no-right',!!studyNoRight);}
  if(m==='plan'){app.classList.add('no-left','no-right');show(1,0,0,'Kasa Notları');}
  if(m==='ai'){
    app.classList.toggle('no-left',!!aiNoLeft);
    app.classList.toggle('no-right',!!aiNoRight);
    show(1,0,1,'AI Oturumları');
    renderAiSaved();
    if(!restoreViewerHere){const el=$('.rt[data-rt=saved]');if(el)selectRightTab(el,{preserveViewer:true,silent:true});}
    renderSessions();
    if(!_aiFirstEntered){
      _aiFirstEntered=true;
      if(aiNoLeft) peekAiLeftDrawer();
    }
  }
  if(restoreViewerHere){
    showRightViewerPane();
  }else{
    syncPanePctsFromMode(m);
    applyPaneWidths();
    syncRightViewerControls();
    syncPaneBtns();
  }
  saveSessionTabs();
  scheduleRecordNavState();
}
function setMode(m){
  if(app.classList.contains('zen')){
    app.classList.remove('zen','pdf-zen');
    const zb=$('#zenBtn'); if(zb) zb.classList.remove('on');
  }
  layoutMode(m);
  if(m==='kasalar')openPage('kasalar');
  if(m==='plan')openPage('cal');
  if(m==='ai'){ newSession({newTab:true}); }
  if(m==='study') openPage('studychat');
  else if(m==='write'&&(isAI(active)||active==='kasalar')){
    const o=openTabs.find(x=>!isAI(x)&&x!=='kasalar')||firstVaultTab();
    openPage(o);
  }
}
function isPdfTab(id){
  if(!String(id||'').startsWith('note:')) return false;
  const p=pages[id];
  const ext=(p&&p.ext?p.ext:String(id).slice(String(id).lastIndexOf('.'))).toLowerCase();
  return ext==='.pdf';
}
function isHtmlTab(id){
  if(!String(id||'').startsWith('note:')) return false;
  const p=pages[id];
  const ext=(p&&p.ext?p.ext:String(id).slice(String(id).lastIndexOf('.'))).toLowerCase();
  return ext==='.html'||ext==='.htm';
}
function isPptxTab(id){
  if(!String(id||'').startsWith('note:')) return false;
  const p=pages[id];
  const ext=(p&&p.ext?p.ext:String(id).slice(String(id).lastIndexOf('.'))).toLowerCase();
  return /\.(pptx?|ppsx)$/i.test(ext);
}
function isVideoTab(id){
  if(!String(id||'').startsWith('note:')) return false;
  const p=pages[id];
  const ext=(p&&p.ext?p.ext:String(id).slice(String(id).lastIndexOf('.'))).toLowerCase();
  return VIDEO_EXT_RE.test(ext);
}
function isCachedFrameTab(id){
  return isPdfTab(id)||isHtmlTab(id)||isPptxTab(id)||isVideoTab(id);
}
function syncPdfFocusMode(){
  if(!app) return;
  const on=app.classList.contains('zen')&&isCachedFrameTab(active);
  app.classList.toggle('pdf-zen',on);
}
function toggleZen(){
  if(typeof lockResizeAnchor==='function') lockResizeAnchor();
  const isZen=app.classList.toggle('zen');
  const btn=$('#zenBtn');
  if(btn) btn.classList.toggle('on',isZen);
  syncPaneBtns();
  syncPdfFocusMode();
  if(!isZen) applyPaneWidths();
}
$$('.rbtn[data-mode]').forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
$('#zenBtn').onclick=toggleZen;

/* ---------- Kısayollar ---------- */
function cycleTab(dir){
  const vis=getVisibleTabs();
  if(vis.length<2)return;
  const i=vis.indexOf(active);
  const next=(i===-1?0:(i+dir+vis.length)%vis.length);
  openPage(vis[next]);
}
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='o'){
    e.preventDefault();
    openExternalMdFile();
    return;
  }
  if(e.key==='BrowserBack'||(e.altKey&&!e.ctrlKey&&!e.metaKey&&e.key==='ArrowLeft')){
    e.preventDefault();
    navBack();
    return;
  }
  if(e.key==='BrowserForward'||(e.altKey&&!e.ctrlKey&&!e.metaKey&&e.key==='ArrowRight')){
    e.preventDefault();
    navForward();
    return;
  }
  if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.isComposing){
    if(!$('#kasaModalBg')?.classList.contains('show')&&!$('#gcalModalBg')?.classList.contains('show')){
      const t=e.target;
      const onDenyBtn=!!(t&&t.closest&&t.closest('[data-appr-deny]'));
      const onEditable=!!(t&&(t.isContentEditable||t.tagName==='TEXTAREA'||t.tagName==='SELECT'||(t.tagName==='INPUT'&&t.type!=='checkbox'&&t.type!=='radio'&&t.type!=='button'&&t.type!=='submit')));
      if(!onDenyBtn&&!onEditable){
        const apSid=getVisibleApprovalSession();
        if(apSid&&triggerActiveApproval(apSid,true)){
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }
    }
  }
  if(e.key==='Tab'&&e.ctrlKey){
    e.preventDefault();
    cycleTab(e.shiftKey?-1:1);
    return;
  }
  if(e.key==='Tab'&&e.shiftKey&&!e.ctrlKey&&isAI(active)){e.preventDefault();cycleMode(active);return;}
  if(e.key==='Escape'){
    if(typeof closeTabGroupPopovers==='function'&&closeTabGroupPopovers()) return;
    if($('#notionTreeMenu')?.classList.contains('show')){ closeNotionTreeMenu(); return; }
    if(notionState.slashOpen){ closeNotionSlash(); return; }
    if(notionState.activeMathChip){ closeInlineMathPop(); return; }
    if($('#gcalModalBg')?.classList.contains('show')){ closeCalModal(); return; }
    if(app.classList.contains('zen')){ toggleZen(); return; }
    closeKasaModal();
  }
  if(active==='cal'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)&&!e.target.isContentEditable&&!$('#gcalModalBg')?.classList.contains('show')){
    const k=e.key.toLowerCase();
    if(k==='d'){e.preventDefault();gcalSetView('day');return;}
    if(k==='w'){e.preventDefault();gcalSetView('week');return;}
    if(k==='m'){e.preventDefault();gcalSetView('month');return;}
    if(k==='p'){e.preventDefault();gcalSetView('schedule');return;}
    if(k==='a'){e.preventDefault();gcalSetView('agenda');return;}
    if(k==='y'){e.preventDefault();gcalSetView('semester');return;}
    if(k==='t'){e.preventDefault();gcalGoToday();return;}
    if(k==='c'){e.preventDefault();openCalModal(null,GCAL.cursor);return;}
    if(k==='q'){e.preventDefault();$('#gcalSmartInput')?.focus();return;}
    if(!e.shiftKey&&e.key==='ArrowLeft'){e.preventDefault();gcalStep(-1);return;}
    if(!e.shiftKey&&e.key==='ArrowRight'){e.preventDefault();gcalStep(1);return;}
  }
  if(e.altKey&&!e.ctrlKey&&!e.shiftKey&&(e.key==='n'||e.key==='N')){e.preventDefault();openNewNoteModal();return;}
  if((e.ctrlKey||e.altKey)&&!e.shiftKey&&/^[1-9]$/.test(e.key)){
    e.preventDefault();
    const vis=getVisibleTabs();
    const n=+e.key;
    const target=(n===9&&vis.length>9)?vis[vis.length-1]:vis[n-1];
    if(target)openPage(target);
    return;
  }
  if(!(e.ctrlKey||e.metaKey)||e.altKey)return;
  const lk=(e.key||'').toLowerCase();
  if(lk==='z'||e.code==='KeyZ'||lk==='y'||e.code==='KeyY'){
    if(e.target&&(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName))) return;
    const isRedo=(lk==='z'||e.code==='KeyZ')?e.shiftKey:!e.shiftKey;
    if(e.target&&e.target.closest&&e.target.closest('#mdView')&&String(active).startsWith('note:')&&!editMode){
      e.preventDefault();
      e.stopPropagation();
      const ok=isRedo?notionRedo():notionUndo();
      if(!ok) toast(isRedo?'İleri alınacak not değişikliği yok':'Geri alınacak not değişikliği yok');
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    (async()=>{
      let handled=false;
      if(isRedo){
        if(String(active).startsWith('note:')&&curMode==='write'&&!editMode&&lastNotionEditAt>lastAppActionAt){
          handled=notionRedo()||await performAppRedo();
        }else{
          handled=await performAppRedo()||(String(active).startsWith('note:')&&!editMode&&notionRedo());
        }
      }else{
        if(String(active).startsWith('note:')&&curMode==='write'&&!editMode&&lastNotionEditAt>lastAppActionAt){
          handled=notionUndo()||await performAppUndo();
        }else{
          handled=await performAppUndo()||(String(active).startsWith('note:')&&!editMode&&notionUndo());
        }
      }
      if(!handled) toast(isRedo?'İleri alınacak işlem yok':'Geri alınacak işlem yok');
    })();
    return;
  }
  if((lk==='t'||e.code==='KeyT')&&e.shiftKey){e.preventDefault();reopenLastClosedTab();return;}
  if(!e.ctrlKey)return;
  if((e.key==='s'||e.key==='S')&&String(active).startsWith('note:')){e.preventDefault();flushNotionSave(active,true);return;}
  if(e.target.isContentEditable&&!notionState.locked&&e.target.closest&&e.target.closest('#mdView')){
    const lk=e.key.toLowerCase();
    if(lk==='b'&&!e.shiftKey){e.preventDefault();notionFormat('bold');return;}
    if(lk==='i'&&!e.shiftKey){e.preventDefault();notionFormat('italic');return;}
    if(lk==='u'&&!e.shiftKey){e.preventDefault();notionFormat('underline');return;}
    if(lk==='e'&&!e.shiftKey){e.preventDefault();notionWrapSelection('code');return;}
    if(lk==='m'&&!e.shiftKey){e.preventDefault();notionWrapSelection('math');return;}
  }
  if(e.shiftKey&&(e.key==='PageUp'||(!['INPUT','TEXTAREA'].includes(e.target.tagName)&&!e.target.isContentEditable&&e.key==='ArrowLeft'))){e.preventDefault();moveActiveTab(-1);return;}
  if(e.shiftKey&&(e.key==='PageDown'||(!['INPUT','TEXTAREA'].includes(e.target.tagName)&&!e.target.isContentEditable&&e.key==='ArrowRight'))){e.preventDefault();moveActiveTab(1);return;}
  if(e.key==='PageDown'){e.preventDefault();cycleTab(1);return;}
  if(e.key==='PageUp'){e.preventDefault();cycleTab(-1);return;}
  if(e.key==='w'||e.key==='W'){e.preventDefault();closeTab(active);return;}
  if((e.key==='t'||e.key==='T')&&!e.shiftKey){e.preventDefault();newBlankTab();return;}
  if(e.key==='b'||e.key==='B'){e.preventDefault();togglePane('left');}
  if(e.key==='j'||e.key==='J'){e.preventDefault();togglePane('right');}
  if(e.key==='.'){e.preventDefault();toggleZen();}
});

/* ---------- Skill kütüphanesi (komut / mod / yetenek / araç) ---------- */
const mk=(h,prompt,r,kind)=>({h,prompt,r,kind});
Object.assign(SK,{
 browser:mk('/browser','Şu an açık olan Chrome penceremdeki aktif sekmeyi incele ve istediğim işlemi yap.',['komut','açık Chrome','MCP'],''),
 usage:mk('/usage','Canlı agy CLI kota ve kullanım durumunu göster.',['komut','agy /usage','anında'],'cmd'),
 compact:mk('/compact','Bağlamı sıkıştır.',['komut','token tasarrufu','anında'],'cmd'),
 clear:mk('/clear','Oturumu temizle.',['komut','—','anında'],'cmd'),
 caveman:mk('Caveman','mod',['mod','−%65 token','anında'],'mode'),
 'caveman-commit':mk('Caveman Commit','Son değişiklikler için kısa ve net bir Conventional Commits mesajı yaz.',['yerel','commit']),
 'caveman-review':mk('Caveman Review','Açık olan notu veya kodu incele, hataları ve eksikleri tek satırlık maddelerle listele.',['yerel','inceleme']),
 plan:mk('/plan','Bu konu veya proje için adım adım çalışma/uygulama planı, kritik formüller ve risk analizi çıkar.',['Sonnet','planlama']),
 goal:mk('/goal','Bu görevi eksiksiz tamamlayana kadar tüm alt adımları yürüterek çöz.',['Sonnet','uzun görev']),
 boost:mk('/boost','Derinlemesine matematiksel ve fiziksel analiz yap, tüm ara adımları doğrula.',['Opus','ağır görev']),
 graphify:mk('Graphify','Seçili kasa kaynakları arasındaki kavram ilişkilerini ve konu bağlantısını Mermaid diyagramı ile çıkar.',['graf','bağlantı']),
 'investigate-first':mk('Investigate First','Olası kök nedenleri kanıta göre sırala ve teşhis koy.',['Sonnet','analiz']),
 'surgical-patch':mk('Surgical Patch','En dar katmanda hedefe yönelik çözüm/yama üret.',['Sonnet','kod']),
 'safe-refactor':mk('Safe Refactor','Davranışı koruyarak yapıyı temizle ve düzenle.',['Sonnet','kod']),
 'lean-build':mk('Lean Build','Gereksiz karmaşıklıktan kaçınarak doğrudan çalışan sade çözüm üret.',['Sonnet','kod']),
 'verify-and-stop':mk('Verify & Stop','Çözümün kabul koşullarını ve sınır değerlerini doğrula.',['yerel','doğrulama']),
 'llm-council':mk('LLM Council','Problemi 4 farklı mühendislik perspektifinden değerlendirip sentez karara var.',['Opus','karar']),
 taste:mk('Taste (UI)','Görsel ve yapısal düzeni yüksek tasarım standartlarına göre iyileştir.',['Sonnet','tasarım']),
 'replica-skill':mk('Replica','Hedef sistemi alt bileşenlerine ayırarak yeniden kurgula.',['Sonnet','mimari'])
});
const GROUPS=[
 ['Mühendislik & Ders Araçları',[['ozet','≡','Aktif notu & kaynakları özetle',''],['fisle','▤','A4 iki sütun sınav föyü hazırla',''],['spice','∿','Devre analizi & SPICE netlist',''],['teardown','⬡','Sistem & kayıp mekanizması analizi',''],['whisper','◉','Ham metni ders notuna yapılandır',''],['pcb','▣','Donanım & şema blok taslağı','']]],
 ['Komutlar',[['browser','🌐','Açık Chrome penceresine bağlan',''],['usage','◔','Canlı agy /usage kotası','cmd'],['compact','⇲','Bağlamı sıkıştır','cmd'],['clear','⌫','Oturumu temizle','cmd'],['plan','☰','Adım adım çalışma planı',''],['goal','◎','Uzun hedef modu',''],['boost','⚡','Derin matematiksel analiz','']]],
 ['Modlar',[['caveman','🪨','Kısa, token tasarruflu yanıt','mode'],['caveman-commit','↳','Commit mesajı',''],['caveman-review','✓','Kısa inceleme','']]],
 ['Yetenekler',[['graphify','⌘','Kavram grafı çıkar',''],['investigate-first','?','Önce teşhis',''],['surgical-patch','✂','Dar yama',''],['safe-refactor','⟳','Güvenli refactor',''],['lean-build','▢','Sade geliştirme',''],['verify-and-stop','■','Doğrula ve dur',''],['llm-council','☷','Çok perspektifli karar','']]]
];
function buildSkills(q=''){
  const r=$('#skList'); if(!r)return; r.innerHTML='';
  GROUPS.forEach(([g,items])=>{
    const its=items.filter(i=>(i[0]+i[2]).toLowerCase().includes(q.toLowerCase())); if(!its.length)return;
    r.insertAdjacentHTML('beforeend',`<div class="grp">${g}</div>`);
    its.forEach(([k,ic,desc,kind])=>{
      const d=document.createElement('div'); d.className='skill s'; d.draggable=true; d.dataset.skill=k;
      d.innerHTML=`<div class="ic">${ic}</div><div>${k.startsWith('caveman')||kind==='cmd'||['plan','goal','boost','browser'].includes(k)?'/':''}${k}<small>${desc}</small></div><span class="tg">${kind==='cmd'?'KOMUT':kind==='mode'?'MOD':'ÇALIŞTIR'}</span>`;
      d.onclick=()=>{
        const targetSess=isAI(active)?active:(active==='studychat'?getStudySessId():'side_ai');
        if(kind==='cmd'||kind==='mode'){
          if(!isAI(active)) rtab('ai');
          aiSend(targetSess,'/'+k,k);
        }else{
          if(isAI(active)) aiSend(active,SK[k].prompt||('Skill: '+SK[k].h),k);
          else runSkill(k);
        }
      };
      r.appendChild(d);
    });
  });
}
$('#rb-skills').innerHTML='<input class="sk-search" id="skQ" placeholder="Skill ara… (ozet, fisle, spice, plan, caveman)"><div id="skList" style="display:flex;flex-direction:column;gap:8px"></div><div style="color:var(--mut);font-size:12px">Bir karta tıkladığında açık not ve seçili kasa kaynakları üzerinde <b>gerçek AI</b> ile çalışır; ya da kartı doğrudan nota sürükleyip bırakabilirsin.</div>';
$('#skQ').oninput=e=>buildSkills(e.target.value);
document.addEventListener('dragstart',e=>{const s=e.target.closest&&e.target.closest('.skill[data-skill]'); if(s)e.dataTransfer.setData('text/plain',s.dataset.skill);});
buildSkills();

/* ---------- VS Code IntelliSense Tarzı AI /Komut Otomatik Tamamlama ---------- */
const _aiSlash={el:null,inp:null,items:[],idx:0,start:0,end:0,q:''};
function getAiSlashCatalog(){
  const list=[], seen=new Set();
  GROUPS.forEach(([group,items])=>{
    items.forEach(([k,ic,desc,kind])=>{
      seen.add(k);
      list.push({key:k,ic:ic||'/',desc:desc||(SK[k]&&SK[k].h)||'',kind:kind||'skill',group});
    });
  });
  Object.keys(SK).forEach(k=>{
    if(seen.has(k)) return;
    const s=SK[k];
    list.push({key:k,ic:'✦',desc:s.h||'',kind:s.kind||'skill',group:'Diğer'});
  });
  return list;
}
function ensureAiSlashEl(){
  if(_aiSlash.el) return _aiSlash.el;
  const el=document.createElement('div');
  el.className='ai-slash';
  el.id='aiSlashMenu';
  document.body.appendChild(el);
  el.addEventListener('mousedown',e=>{
    const row=e.target.closest('.ai-slash-item');
    if(!row) return;
    e.preventDefault();
    const it=_aiSlash.items[+row.dataset.i];
    if(it) applyAiSlash(it);
  });
  document.addEventListener('mousedown',e=>{
    if(!_aiSlash.el||!_aiSlash.el.classList.contains('show')) return;
    if(!_aiSlash.el.contains(e.target)&&e.target!==_aiSlash.inp) closeAiSlash();
  });
  _aiSlash.el=el;
  return el;
}
function closeAiSlash(){
  if(_aiSlash.el) _aiSlash.el.classList.remove('show');
  _aiSlash.items=[];
  _aiSlash.idx=0;
}
function highlightSlashCmd(key,q){
  if(!q) return '/'+key;
  const idx=key.toLowerCase().indexOf(q);
  if(idx<0) return '/'+key;
  return '/'+key.slice(0,idx)+'<mark>'+key.slice(idx,idx+q.length)+'</mark>'+key.slice(idx+q.length);
}
function renderAiSlash(){
  const el=ensureAiSlashEl();
  const {items,idx,q,inp}=_aiSlash;
  if(!inp||!items.length){
    el.innerHTML=`<div class="ai-slash-empty">“/${q}” ile eşleşen komut yok</div>`;
  }else{
    const rows=items.map((it,i)=>{
      const tagCls=it.kind==='cmd'?'cmd':(it.kind==='mode'?'mode':'');
      const tagTxt=it.kind==='cmd'?'Komut':(it.kind==='mode'?'Mod':'Skill');
      return `<div class="ai-slash-item${i===idx?' on':''}" data-i="${i}"><span class="ai-slash-ic">${it.ic}</span><span class="ai-slash-cmd">${highlightSlashCmd(it.key,q)}</span><span class="ai-slash-desc">${it.desc}</span><span class="ai-slash-tag ${tagCls}">${tagTxt}</span></div>`;
    }).join('');
    el.innerHTML=`<div class="ai-slash-list">${rows}</div><div class="ai-slash-foot"><span>↑↓ gezin · Tab / Enter seç</span><span>Esc kapat</span></div>`;
  }
  el.classList.add('show');
  const box=inp.closest('.gem-box')||inp;
  const r=box.getBoundingClientRect();
  const w=Math.min(380,Math.max(280,r.width));
  el.style.width=w+'px';
  const mh=el.offsetHeight||240;
  const left=Math.max(8,Math.min(r.left,innerWidth-w-8));
  const topAbove=r.top-mh-6;
  el.style.left=left+'px';
  el.style.top=(topAbove>8?topAbove:Math.min(innerHeight-mh-8,r.bottom+6))+'px';
  const activeRow=el.querySelector('.ai-slash-item.on');
  if(activeRow) activeRow.scrollIntoView({block:'nearest'});
}
function syncAiSlash(inp){
  if(!inp) return;
  const pos=inp.selectionStart??inp.value.length;
  const before=inp.value.slice(0,pos);
  const m=before.match(/(?:^|\s)(\/([a-zA-Z0-9_-]*))$/);
  if(!m){ closeAiSlash(); return; }
  const q=(m[2]||'').toLowerCase();
  const catalog=getAiSlashCatalog();
  const matched=catalog.map(it=>{
    const kl=it.key.toLowerCase(), dl=it.desc.toLowerCase();
    let score=99;
    if(!q) score=0;
    else if(kl.startsWith(q)) score=0;
    else if(kl.includes(q)) score=1;
    else if(dl.includes(q)) score=2;
    return score<99?{it,score}:null;
  }).filter(Boolean).sort((a,b)=>a.score-b.score).map(x=>x.it);
  _aiSlash.inp=inp;
  _aiSlash.start=pos-m[1].length;
  _aiSlash.end=pos;
  _aiSlash.q=q;
  _aiSlash.items=matched;
  _aiSlash.idx=0;
  renderAiSlash();
}
function applyAiSlash(it){
  const inp=_aiSlash.inp; if(!inp) return;
  const suffix=(it.kind==='cmd'||it.kind==='mode')?'':' ';
  const ins='/'+it.key+suffix;
  const v=inp.value;
  inp.value=v.slice(0,_aiSlash.start)+ins+v.slice(_aiSlash.end);
  const nextPos=_aiSlash.start+ins.length;
  inp.focus();
  inp.setSelectionRange(nextPos,nextPos);
  autoGrow(inp);
  syncGemBoxState(inp);
  closeAiSlash();
}
function wireAiSlash(inp){
  if(!inp||inp.dataset.aiSlashWired) return;
  inp.dataset.aiSlashWired='1';
  inp.addEventListener('input',()=>syncAiSlash(inp));
  inp.addEventListener('click',()=>syncAiSlash(inp));
  inp.addEventListener('keydown',e=>{
    if(!_aiSlash.el||!_aiSlash.el.classList.contains('show')||_aiSlash.inp!==inp) return;
    const len=_aiSlash.items.length;
    if(e.key==='Escape'){ e.preventDefault(); e.stopImmediatePropagation(); closeAiSlash(); return; }
    if(!len) return;
    if(e.key==='ArrowDown'){ e.preventDefault(); e.stopImmediatePropagation(); _aiSlash.idx=(_aiSlash.idx+1)%len; renderAiSlash(); return; }
    if(e.key==='ArrowUp'){ e.preventDefault(); e.stopImmediatePropagation(); _aiSlash.idx=(_aiSlash.idx-1+len)%len; renderAiSlash(); return; }
    if(e.key==='Tab'||(e.key==='Enter'&&!e.shiftKey&&!e.isComposing)){
      e.preventDefault(); e.stopImmediatePropagation();
      applyAiSlash(_aiSlash.items[_aiSlash.idx]);
    }
  },true);
}

function aiInstant(id,k){
  const s=ai[id];
  if(k==='clear'){ api('/api/clear',{session:id}).catch(()=>{}); s.msgs=[{w:'a',h:'🧹 Oturum temizlendi. agy konuşma bağlamı sıfırlandı.'}]; s.attachments=[]; renderChatAttachments(id); }
  else if(k==='usage'){
    s.msgs.push({w:'a',ts:nowMsgTs(),h:'⏳ <code>agy -p "/usage"</code> üzerinden canlı kota sorgulanıyor…'});
    aiRefresh(id);
    loadQuota(true).then(()=>{
      const rowsHtml=quota.map(q=>{
        const mSub=q.models?`<div style="font-size:10.5px;color:var(--mut);margin-top:2px;font-weight:400">${escHtml(q.models)}</div>`:'';
        return q.u===null
          ?`<tr><td style="padding:4px 6px"><b>${escHtml(q.n)}</b>${mSub}</td><td style="padding:4px 6px"><span class="chip l">∞ Sınırsız</span></td><td style="padding:4px 6px">${escHtml(q.reset)}</td></tr>`
          :`<tr><td style="padding:4px 6px"><b>${escHtml(q.n)}</b>${mSub}</td><td style="padding:4px 6px"><span class="chip ${q.u>=100?'':(q.u>85?'':'c')}">${q.u>=100?'%0 · Tükendi':'%'+(100-q.u)+' kaldı'}</span></td><td style="padding:4px 6px">${escHtml(q.reset)}</td></tr>`;
      }).join('');
      const msgObj=s.msgs[s.msgs.length-1];
      const h=`<b>📊 Canlı Antigravity (<code>/usage</code>) Kota Durumu</b><table style="width:100%;margin-top:8px;border-collapse:collapse;font:12px var(--mono)"><thead><tr style="border-bottom:1px solid var(--line);color:var(--mut);text-align:left"><th style="padding:4px 6px">Havuz / Modeller</th><th style="padding:4px 6px">Kalan Hak</th><th style="padding:4px 6px">Pencere &amp; Yenilenme</th></tr></thead><tbody>${rowsHtml}</tbody></table><div class="route"><span class="chip c">agy /usage</span><span>Canlı sunucu kotası senkronize edildi</span></div>`;
      if(msgObj){ msgObj.h=h; msgObj.ts=nowMsgTs(); } else s.msgs.push({w:'a',ts:nowMsgTs(),h});
      api('/api/chats',{session:id,w:'a',h}).catch(()=>{});
      aiRefresh(id);
    });
    return;
  }
  else if(k==='compact'){
    if(s.running||s.pending){ toast('Bu oturum şu an meşgul'); return; }
    const prevTitle=(!isSideId(id)&&isAI(id))?getAiSessionTitle(id):'';
    const recent=s.msgs.filter(m=>m.w==='me').map(m=>stripHtmlCompact(m.raw||m.h)).filter(Boolean).slice(-5);
    const prevMsgs=[...s.msgs];
    s.running=true; s.step='Konuşma özeti çıkarılıyor…';
    s.msgs=[{w:'a',compact:true,h:'⏳ <b>Bağlam sıkıştırılıyor…</b> Konuşma özeti çıkarılıp yeni temiz oturum hazırlanıyor.'}];
    if(prevTitle&&prevTitle!=='Yeni Sohbet') touchAiMeta(id,{title:prevTitle,customTitle:true});
    aiRefresh(id);
    api('/api/compact',{session:id,recent_msgs:recent}).then(res=>{
      const sumHtml=res.real?mdToHtml(res.summary||''):`<div style="margin-top:6px">${escHtml(res.summary||'(henüz içerik yok)')}</div>`;
      const chipCls=res.real?'c':'l';
      const badge=res.real?'yeni temiz oturum hazır':'yerel özet';
      const h=`🗜 <b>Bağlam sıkıştırıldı.</b>${sumHtml}<div class="route"><span class="chip ${chipCls}">${escHtml(res.label||'özetleyici')}</span><span>${badge}</span></div>`;
      s.msgs=[{w:'a',compact:true,ts:nowMsgTs(),h,raw:res.summary||''}];
      s.running=false; s.step='';
      api('/api/chats',{session:id,w:'a',h}).catch(()=>{});
      if(prevTitle&&prevTitle!=='Yeni Sohbet') touchAiMeta(id,{title:prevTitle,customTitle:true});
      if(res.real) loadQuota(true);
      aiRefresh(id);
    }).catch(e=>{
      s.msgs=prevMsgs;
      s.msgs.push({w:'a',ts:nowMsgTs(),h:`⚠️ Bağlam sıkıştırılamadı: ${escHtml(e.message||'bilinmeyen hata')}`});
      s.running=false; s.step='';
      aiRefresh(id);
    });
    return;
  } else if(k==='caveman'){
    s.caveman=!s.caveman;
    s.msgs.push({w:'a',ts:nowMsgTs(),h:s.caveman?'🪨 Caveman açık. Yanıt kısa. Teknik içerik aynı.':'Caveman kapalı. Normal yanıt.'});
  }
  aiRefresh(id);
}

/* ---------- Kullanım & kalan haklar ---------- */
let quota=[{n:'Yükleniyor…',u:0,reset:'',models:''}];
let _lastQuotaSyncAt=0;
const fmtReset=q=>q.detail?q.detail:(q.cloud?(q.used_pct>=100?`Tükendi · ${Math.floor(q.reset_s/3600)} sa ${Math.floor(q.reset_s%3600/60)} dk sonra yenilenir`:(q.count?`${q.count}/${q.limit} istek · ${Math.floor(q.reset_s/3600)} sa ${Math.floor(q.reset_s%3600/60)} dk sonra yenilenir`:`0/${q.limit} istek`)):`sınırsız · ${q.count} istek`);
function applyQuota(rows){ _lastQuotaSyncAt=Date.now(); quota=rows.map(q=>({n:q.label,u:q.used_pct,reset:fmtReset(q),models:q.models||'',group:q.group||q.id,source:q.source||''})); renderUsage(); }
async function loadQuota(force=false){ try{ applyQuota(await api(force?'/api/quota?refresh=1':'/api/quota')); return true; }catch(e){ return false; } }
async function refreshQuota(ev){ ev&&ev.stopPropagation(); const b=$('#urefresh'); if(b){b.disabled=true;b.textContent='⟳ …';} const ok=await loadQuota(true); const b2=$('#urefresh'); if(b2){b2.disabled=false;b2.textContent=ok?'✓ Güncellendi':'⚠ Hata';setTimeout(()=>{const b3=$('#urefresh');if(b3)b3.textContent='⟳ Yenile';},1500);} }
function useQuota(){}
function quotaRows(){
  return quota.map(q=>{
    if(q.u===null){
      return `<div class="qrow"><div class="l"><span>${escHtml(q.n)}</span><b style="color:var(--ok)">∞</b></div><div class="bar g"><i style="width:100%"></i></div><small>${escHtml(q.reset)}</small></div>`;
    }
    const rem=Math.max(0,Math.min(100,Math.round(100-q.u)));
    return `<div class="qrow"><div class="l"><span>${escHtml(q.n)}</span><b style="${rem<=0?'color:var(--err)':(rem<15?'color:var(--cu)':'')}">${rem<=0?'Tükendi':'%'+rem+' kaldı'}</b></div><div class="bar ${rem<15?'w':''}"><i style="width:${rem}%"></i></div><small>${escHtml(q.reset)}</small>${q.models?`<small class="qmodels" title="${escAttr(q.models)}">${escHtml(q.models)}</small>`:''}</div>`;
  }).join('');
}
function renderUsage(){
  const cloud=[]; const seenGroups=new Set();
  quota.forEach(q=>{ if(q.u!==null){ const gk=q.group||q.n; if(!seenGroups.has(gk)){ seenGroups.add(gk); cloud.push(q); } } });
  const gem=[], cld=[], oth=[];
  cloud.forEach(q=>{
    const rem=Math.max(0,Math.min(100,100-q.u));
    const hay=((q.group||'')+' '+(q.n||'')+' '+(q.models||'')).toLowerCase();
    if(hay.includes('gemini')) gem.push(rem);
    else if(hay.includes('claude')) cld.push(rem);
    else oth.push(rem);
  });
  const avg=arr=>arr.reduce((a,v)=>a+v,0)/arr.length;
  let wSum=0, wTot=0;
  const gemRem=gem.length?avg(gem):null;
  const cldRem=cld.length?avg(cld):null;
  if(gemRem!==null){ wSum+=gemRem*5; wTot+=5; }
  if(cldRem!==null){ wSum+=cldRem*1; wTot+=1; }
  oth.forEach(v=>{ wSum+=v; wTot+=1; });
  const left=wTot?Math.round(wSum/wTot):100;
  const pg=Math.round(gemRem!==null?gemRem:left);
  const pc=Math.round(cldRem!==null?cldRem:left);
  const ring=$('#uring');
  ring.style.setProperty('--p',left);
  ring.style.setProperty('--pg',pg);
  ring.style.setProperty('--pc',pc);
  ring.title=(gemRem!==null||cldRem!==null)
    ? `AI kullanım & kalan haklar · Genel: %${left} (Gemini 5×: %${pg} · Claude 1×: %${pc})`
    : 'AI kullanım & kalan haklar';
  $('#uringTxt').textContent=left+'%';
  const liveTag=quota.some(q=>q.source==='agy_cli')?' <span class="chip c" style="font-size:9.5px;padding:1px 5px;text-transform:none">agy /usage</span>':'';
  $('#upop').innerHTML=`<h4><span>AI kullanımı${liveTag}</span><button class="urefresh" id="urefresh" title="agy /usage ile kotaları yenile" onclick="refreshQuota(event)">⟳ Yenile</button></h4>${quotaRows()}
   <div style="font:11px var(--mono);color:var(--mut);border-top:1px solid var(--line);padding-top:8px">Kota havuzları doğrudan <code>agy -p "/usage"</code> üzerinden otomatik okunur ve 5 dk'da bir kendini günceller.</div>`;
  const ql=$('#quotaList'); if(ql)ql.innerHTML=quotaRows();
}
(()=>{const rr=$('#rb-router'); rr.querySelectorAll('.quota').forEach(e=>e.remove()); rr.querySelector('.ph').insertAdjacentHTML('afterend','<div id="quotaList"></div>');})();
$('#uring').onclick=e=>{e.stopPropagation();$('#mpop')?.classList.remove('show');$('#ppop')?.classList.remove('show');const opening=!$('#upop').classList.contains('show');$('#upop').classList.toggle('show');if(opening)loadQuota();};
document.addEventListener('click',e=>{if(!e.target.closest('#upop'))$('#upop').classList.remove('show');});
setInterval(()=>{ if(!document.hidden) loadQuota(false); }, 300000);
document.addEventListener('visibilitychange',()=>{ if(!document.hidden && Date.now()-_lastQuotaSyncAt>300000) loadQuota(false); });
loadQuota(); loadHealth(); loadLog(); startEvents();

/* ---------- Tema Yönetimi & Hızlı Seçici (Birleşik 11 Kart · 15 Tema + Ekran Profili) ---------- */
const THEMES = [
  { id: 'obsidian',      name: 'Obsidian Kehribar', desc: 'Varsayılan karanlık odak',            dot: '#e0a458', cat: 'dark' },
  { id: 'forest',        name: 'Zümrüt & Adaçayı',  desc: 'Göz dinlendirici gece yeşili',       dot: '#52b788', cat: 'dark' },
  { id: 'ergo-forest',   name: 'Forest Dusk',       desc: 'Everforest · IPS derin yosun',       dot: '#88bc6e', cat: 'dark' },
  { id: 'gruvbox',       name: 'Gruvbox Retro',     desc: 'Yumuşatılmış sıcak sepya koyu',      dot: '#c99230', cat: 'dark' },
  { id: 'ergo-charcoal', name: 'Warm Charcoal',     desc: 'Sirkadiyen gece · Dengeli kehribar', dot: '#dfa844', cat: 'dark' },
  { id: 'nord',          name: 'Nord Buzul Mavisi', desc: 'Dengeli arduvaz · Midnight Slate',   dot: '#6ea5d1', cat: 'dark' },
  { id: 'solarized',     name: 'Solarized Gece',    desc: 'Okyanus derinliği ve turkuaz',       dot: '#2aa198', cat: 'dark' },
  { id: 'tokyo',         name: 'Tokyo Night',       desc: 'Hafif ferahlatılmış siber gece',     dot: '#82aaff', cat: 'dark' },
  { id: 'cyberpunk',     name: 'Cyberpunk Neon',    desc: 'Canlı pembe & mor kontrast',         dot: '#f72585', cat: 'dark' },
  { id: 'ergo-rose',     name: 'Rosé Dusk',         desc: 'Derin mürdüm & krem gece',           dot: '#d9919b', cat: 'dark' },
  { id: 'mono-dark',     name: 'Saf Siyah-Beyaz',   desc: 'Sade, Obsidian & NotebookLM tarzı',  dot: '#000000', cat: 'dark' },
  { id: 'crimson',       name: 'Kızıl Obsidyen',    desc: 'Derin siyah & kan kızılı vurgu',     dot: '#c8191e', cat: 'dark' },
  { id: 'ergo-crimson',  name: 'Crimson Dusk',      desc: 'Koyu antrasit & keskin kızıl',       dot: '#dc2638', cat: 'dark' },
  { id: 'sepia',         name: 'Papirüs Sepya',     desc: 'Sıcak parşömen gündüz modu',         dot: '#824f1a', cat: 'light' },
  { id: 'ergo-sage',     name: 'Sage Mist',         desc: 'Yumuşak adaçayı · Ofis dengesi',     dot: '#2f664d', cat: 'light' },
  { id: 'ergo-nordday',  name: 'Nordic Daylight',   desc: 'Serin mavi-gri · Yüksek netlik',     dot: '#2e6094', cat: 'light' },
  { id: 'eink',          name: 'E-Ink Kağıt',       desc: 'Sıfır parlama, kitap okuma',         dot: '#1b4a2c', cat: 'light' },
  { id: 'ergo-eink',     name: 'E-Ink Crisp',       desc: 'Mat kağıt · Yüksek kontrast',        dot: '#1a4d30', cat: 'light' },
  { id: 'mono-light',    name: 'Saf Beyaz-Siyah',   desc: 'Sade kâğıt beyazı, siyah vurgu',     dot: '#ffffff', cat: 'light' }
];

const THEME_CARDS = [
  { key: 'obsidian',  cat: 'dark',  primary: 'obsidian' },
  { key: 'forest',    cat: 'dark',  primary: 'forest',    alt: 'ergo-forest' },
  { key: 'gruvbox',   cat: 'dark',  primary: 'gruvbox',   alt: 'ergo-charcoal' },
  { key: 'nord',      cat: 'dark',  primary: 'nord' },
  { key: 'solarized', cat: 'dark',  primary: 'solarized' },
  { key: 'tokyo',     cat: 'dark',  primary: 'tokyo' },
  { key: 'cyberpunk', cat: 'dark',  primary: 'cyberpunk', alt: 'ergo-rose' },
  { key: 'mono-dark', cat: 'dark',  primary: 'mono-dark' },
  { key: 'crimson',   cat: 'dark',  primary: 'crimson',   alt: 'ergo-crimson' },
  { key: 'sepia',     cat: 'light', primary: 'sepia' },
  { key: 'sage',      cat: 'light', primary: 'ergo-sage' },
  { key: 'nordday',   cat: 'light', primary: 'ergo-nordday' },
  { key: 'eink',      cat: 'light', primary: 'eink',      alt: 'ergo-eink' },
  { key: 'mono-light',cat: 'light', primary: 'mono-light' }
];

const LEGACY_THEME_MAP = {
  'ergo-midnight': 'nord',
  'ergo-paper': 'sepia',
  'ergo-graphite': 'mono-dark'
};

function normalizeThemeId(id) {
  const mapped = LEGACY_THEME_MAP[id] || id;
  return THEMES.some(x => x.id === mapped) ? mapped : 'obsidian';
}

let themeCardChoices = (() => {
  const def = { forest: 'forest', gruvbox: 'gruvbox', cyberpunk: 'cyberpunk', crimson: 'crimson', eink: 'eink' };
  try {
    const raw = JSON.parse(localStorage.getItem('agydesk_theme_alts') || '{}');
    if (raw && typeof raw === 'object') {
      THEME_CARDS.forEach(c => {
        if (c.alt && (raw[c.key] === c.primary || raw[c.key] === c.alt)) def[c.key] = raw[c.key];
      });
    }
  } catch (e) {}
  return def;
})();

let curTheme = normalizeThemeId(localStorage.getItem('agydesk_theme') || 'obsidian');
let curDisplayProfile = 'lgd';
let curDisplayLabel = 'Laptop IPS';

window.__setDisplayProfile = function(profile, label) {
  const next = profile === 'vg' ? 'vg' : 'lgd';
  const nextLbl = label || (next === 'vg' ? 'VG259QL5A' : 'Laptop IPS');
  const changed = next !== curDisplayProfile || nextLbl !== curDisplayLabel;
  curDisplayProfile = next;
  curDisplayLabel = nextLbl;
  document.body.setAttribute('data-display', curDisplayProfile);
  if (changed) {
    if ($('#tpop')?.classList.contains('show')) renderThemePop();
    if ($('#spop')?.classList.contains('show')) renderSettingsPop();
  }
};

function refreshDisplayProfile(ev) {
  if (ev) ev.stopPropagation();
  const btn = ev?.currentTarget;
  if (btn) {
    btn.classList.remove('spin');
    void btn.offsetWidth;
    btn.classList.add('spin');
  }
  try {
    if (window.ipc && typeof window.ipc.postMessage === 'function') {
      window.ipc.postMessage('sync_display');
    }
  } catch (e) {}
}

function renderDisplayBar() {
  return `<div class="tdisp-bar">
    <span class="tdisp-pill ${curDisplayProfile === 'vg' ? 'vg' : ''}" title="Aktif ekran renk profili">${curDisplayLabel}</span>
    <button type="button" class="tdisp-ref" onclick="refreshDisplayProfile(event)" title="Aktif ekranı yeniden algıla">⟳</button>
  </div>`;
}

function getActiveThemes() {
  return THEME_CARDS.map(c => {
    const id = c.alt ? (themeCardChoices[c.key] || c.primary) : c.primary;
    return THEMES.find(x => x.id === id) || THEMES[0];
  });
}

function toggleThemeCardAlt(cardKey, ev) {
  if (ev) ev.stopPropagation();
  const card = THEME_CARDS.find(c => c.key === cardKey);
  if (!card || !card.alt) return;
  const shown = themeCardChoices[cardKey] || card.primary;
  const next = shown === card.primary ? card.alt : card.primary;
  themeCardChoices[cardKey] = next;
  applyTheme(next, true);
}

function applyTheme(themeId, persist=true) {
  const normId = normalizeThemeId(themeId);
  const t = THEMES.find(x => x.id === normId) || THEMES[0];
  curTheme = t.id;
  const card = THEME_CARDS.find(c => c.primary === curTheme || c.alt === curTheme);
  if (card && card.alt) themeCardChoices[card.key] = curTheme;
  document.body.setAttribute('data-theme', curTheme);
  document.body.setAttribute('data-theme-cat', t.cat);
  document.body.setAttribute('data-display', curDisplayProfile);
  document.documentElement.style.colorScheme = t.cat === 'light' ? 'light' : 'dark';
  if (persist) {
    const altsJson = JSON.stringify(themeCardChoices);
    try {
      sessionStorage.setItem('agydesk_win_theme', curTheme);
      localStorage.setItem('agydesk_theme_alts', altsJson);
    } catch (e) {}
    persistUiState({ agydesk_theme: curTheme, agydesk_theme_alts: altsJson }, true);
    saveSessionTabs();
  }
  noteDomCache.clear();
  renderThemePop();
  if ($('#spop')?.classList.contains('show')) renderSettingsPop();
  if (active === 'sim' || active === 'trafo') renderMain();
  else if (active === 'cal') renderCal($('#main'), false);
  if (window.mermaid) {
    runMermaid('#mdView .mermaid, #chat .mermaid, #scChat .mermaid, #aichat .mermaid, #outs .mermaid, #rb-studio .mermaid, #rb-saved .mermaid', true);
  }
}

function renderThemeCard(card) {
  const shownId = card.alt ? (themeCardChoices[card.key] || card.primary) : card.primary;
  const t = THEMES.find(x => x.id === shownId) || THEMES[0];
  const isActive = curTheme === shownId;
  const isErgo = !!(card.alt && shownId === card.alt);
  const pTheme = THEMES.find(x => x.id === card.primary);
  const aTheme = card.alt ? THEMES.find(x => x.id === card.alt) : null;
  const other = card.alt ? (isErgo ? pTheme : aTheme) : null;
  const dotHtml = card.alt
    ? `<span class="tdot-dual" title="${pTheme.name} / ${aTheme.name}"><span style="background:${pTheme.dot}"></span><span style="background:${aTheme.dot}"></span></span>`
    : `<span class="tdot" style="background:${t.dot}"></span>`;
  return `
    <div class="tbtn-wrap">
      <button class="tbtn ${isActive ? 'active' : ''} ${card.alt ? 'has-alt' : ''}" onclick="applyTheme('${t.id}')" title="${t.name} — ${t.desc}">
        ${dotHtml}
        <div style="min-width:0;overflow:hidden">
          <div class="tbtn-name">${t.name}</div>
          <div class="tbtn-desc">${t.desc}</div>
        </div>
      </button>
      ${card.alt ? `<button type="button" class="talt-btn ${isErgo ? 'is-ergo' : ''}" onclick="toggleThemeCardAlt('${card.key}', event)" title="${other.name} temasına geç">⇄</button>` : ''}
    </div>`;
}

function renderThemePop() {
  const pop = $('#tpop');
  if (!pop) return;
  const darks = THEME_CARDS.filter(c => c.cat === 'dark');
  const lights = THEME_CARDS.filter(c => c.cat === 'light');
  pop.innerHTML = `
    <div class="tpop-head">
      <span>🎨 Temalar</span>
      ${renderDisplayBar()}
    </div>
    <div class="tpop-sec">🌙 Karanlık (${darks.length})</div>
    <div class="tgrid">
      ${darks.map(renderThemeCard).join('')}
    </div>
    <div class="tpop-sec" style="margin-top:4px">☀️ Açık &amp; Kağıt (${lights.length})</div>
    <div class="tgrid">
      ${lights.map(renderThemeCard).join('')}
    </div>
  `;
}

function openThemePop() {
  const pop = $('#tpop');
  if (!pop) return;
  $('#fpop')?.classList.remove('show');
  $('#mpop')?.classList.remove('show');
  $('#ppop')?.classList.remove('show');
  renderThemePop();
  pop.classList.toggle('show');
}

function initThemes() {
  applyTheme(curTheme, false);
  try {
    if (window.ipc && typeof window.ipc.postMessage === 'function') {
      window.ipc.postMessage('sync_display');
    }
  } catch (e) {}
  const btn = $('#themeBtn');
  if (btn) btn.onclick = (e) => { e.stopPropagation(); openThemePop(); };
  const tp = $('#tpop');
  if (tp) tp.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#tpop') && !e.target.closest('#themeBtn') && !e.target.closest('#readerThemeBtn')) {
      $('#tpop')?.classList.remove('show');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('#tpop')?.classList.remove('show');
  });
}

/* ---------- Metin ayarları (Notion tarzı) ---------- */
const FONTS=[
  {id:'sans',n:'Varsayılan',v:"'Instrument Sans',system-ui,sans-serif",s:'Ag'},
  {id:'serif',n:'Serif',v:"'Lora',Georgia,Cambria,'Times New Roman',serif",s:'Ag'},
  {id:'mono',n:'Mono',v:"'JetBrains Mono',ui-monospace,Consolas,monospace",s:'Ag'}
];
const TZ_MIN=0.8, TZ_MAX=1.8;
let curFont=localStorage.getItem('agydesk_font')||'sans';
let curTz=parseFloat(localStorage.getItem('agydesk_tz'))||1;
let appliedTz=null;
let appliedFont=null;
let appliedFullW=null;
let fullW=localStorage.getItem('agydesk_fullw')==='1';
const TZ_SCROLL_SEL='.main,.main .aichat,.main .sc-body,#chat,.main .pptx-stage,.main .img-studio';
const TZ_BLK_SEL='p,h1,h2,h3,h4,h5,h6,li,tr,pre,blockquote,hr,.msg-row,.sc-row,.sc-msg,.out,.callout,.katex-display';
const TZ_INNER_BLK_SEL='p,h1,h2,h3,h4,h5,h6,li,tr,pre,blockquote,hr,img,.katex-display,.mermaid,.callout,.out,.nblock';
let _tzSaveTimer=null;
var _mainAnchor=null;
var _mainAnchorTimer=null;
var _resizeLockAnchor=null;
var _resizeLockTimer=null;
var _resizerDragging=false;
var _observedInnerScroller=null;
var _mainResizeRO=null;
var _mainResizeDims={mainW:0,innerW:0,innerH:0};
var _userScrollPauseUntil=0;
function _anchorScale(el){
  if(!el||!el.isConnected) return 1;
  if(el.classList.contains('main')||el.id==='chat'||+curTz===1) return 1;
  return document.documentElement.classList.contains('tz-on')?(+curTz||1):1;
}
function _charRangeRect(range,node,idx){
  const s=node.nodeValue||'';
  const len=s.length;
  if(!len) return null;
  let i=Math.max(0,Math.min(len-1,idx));
  const c=s.charCodeAt(i);
  if(c>=0xDC00&&c<=0xDFFF&&i>0) i--;
  const c2=s.charCodeAt(i);
  const end=(c2>=0xD800&&c2<=0xDBFF&&i+1<len)?i+2:i+1;
  range.setStart(node,i);
  range.setEnd(node,end);
  return range.getBoundingClientRect();
}
function _findTextAnchorInBlock(blk,anchorY){
  if(!blk||!blk.isConnected) return null;
  const tag=blk.tagName;
  if(tag==='IMG'||tag==='HR'||tag==='SVG'||tag==='VIDEO'||tag==='CANVAS'||tag==='IFRAME') return null;
  if(blk.classList&&(blk.classList.contains('katex-display')||blk.classList.contains('mermaid'))) return null;
  const walker=document.createTreeWalker(blk,NodeFilter.SHOW_TEXT,{
    acceptNode(n){
      if(!n.nodeValue||!n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const p=n.parentElement;
      if(p&&p.closest('.katex-mathml,.msg-act,.sc-act,.msg-time,.msg-foot,script,style')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const range=document.createRange();
  let bestNode=null, bestDist=Infinity;
  let tn;
  while((tn=walker.nextNode())){
    range.selectNodeContents(tn);
    const nr=range.getBoundingClientRect();
    if(nr.height<=0||nr.width<=0) continue;
    if(nr.top<=anchorY&&nr.bottom>=anchorY){
      bestNode=tn;
      bestDist=0;
      break;
    }
    const d=Math.min(Math.abs(nr.top-anchorY),Math.abs(nr.bottom-anchorY));
    if(d<bestDist){ bestDist=d; bestNode=tn; }
  }
  if(!bestNode) return null;
  const txt=bestNode.nodeValue||'';
  const len=txt.length;
  if(len<=0) return null;
  let lo=0, hi=len-1, pick=0;
  while(lo<=hi){
    const mid=(lo+hi)>>1;
    let probe=mid;
    if(/\s/.test(txt[probe])){
      let f=-1;
      for(let d=1;mid-d>=lo||mid+d<=hi;d++){
        if(mid+d<=hi&&!/\s/.test(txt[mid+d])){ f=mid+d; break; }
        if(mid-d>=lo&&!/\s/.test(txt[mid-d])){ f=mid-d; break; }
      }
      if(f<0) break;
      probe=f;
    }
    const cr=_charRangeRect(range,bestNode,probe);
    if(!cr||cr.height<=0) break;
    pick=probe;
    if(cr.bottom<anchorY) lo=Math.max(mid+1,probe+1);
    else if(cr.top>anchorY) hi=Math.min(mid-1,probe-1);
    else break;
  }
  let cr=_charRangeRect(range,bestNode,pick);
  if(!cr||cr.height<=0||cr.width<=0){
    let found=false;
    for(let d=1;d<=8;d++){
      if(pick+d<len){
        const r1=_charRangeRect(range,bestNode,pick+d);
        if(r1&&r1.height>0&&r1.width>0){ pick=pick+d; cr=r1; found=true; break; }
      }
      if(pick-d>=0){
        const r2=_charRangeRect(range,bestNode,pick-d);
        if(r2&&r2.height>0&&r2.width>0){ pick=pick-d; cr=r2; found=true; break; }
      }
    }
    if(!found) return null;
  }
  return {node:bestNode,offset:pick,offVp:(cr.top+cr.height*0.5)-anchorY};
}
function _findAnchorBlock(el,anchorY){
  const root=el.querySelector(':scope > .sc-col, :scope > .col, #notionBlocks, #mdView, :scope > #doc')||el;
  const kids=root.children;
  let bestRow=null, bestRowDist=Infinity;
  for(let i=0;i<kids.length;i++){
    const k=kids[i];
    if(k.offsetHeight<=0) continue;
    const kr=k.getBoundingClientRect();
    if(kr.height<=0||kr.width<=0) continue;
    if(kr.top<=anchorY&&kr.bottom>=anchorY){
      bestRow=k;
      bestRowDist=0;
      break;
    }
    const d=Math.min(Math.abs(kr.top-anchorY),Math.abs(kr.bottom-anchorY));
    if(d<bestRowDist){ bestRowDist=d; bestRow=k; }
    else if(kr.top>anchorY) break;
  }
  if(!bestRow) return null;
  const inners=bestRow.querySelectorAll(TZ_INNER_BLK_SEL);
  let straddle=null, straddleH=Infinity;
  let nearest=null, nearDist=Infinity, nearH=Infinity;
  for(let i=0;i<inners.length;i++){
    const b=inners[i];
    if(b.closest('.msg-act,.sc-act,.msg-time,.msg-foot')) continue;
    const br=b.getBoundingClientRect();
    if(br.height<=0||br.width<=0) continue;
    if(br.top<=anchorY&&br.bottom>=anchorY){
      if(br.height<straddleH){ straddle=b; straddleH=br.height; }
    }else if(!straddle){
      const d=Math.min(Math.abs(br.top-anchorY),Math.abs(br.bottom-anchorY));
      if(d<nearDist||(Math.abs(d-nearDist)<1&&br.height<nearH)){
        nearest=b; nearDist=d; nearH=br.height;
      }
    }
  }
  if(straddle) return straddle;
  if(nearest) return nearest;
  return bestRow.querySelector('.sc-msg,.msg')||bestRow;
}
function probeCenterAnchor(el){
  if(!el||!el.isConnected) return null;
  const sh=el.scrollHeight, ch=el.clientHeight;
  if(sh<=ch+4) return null;
  const scale=_anchorScale(el);
  if(el.scrollTop<=2) return {el,atTop:true,atBottom:false,blk:null,txt:null,edge:null,frac:0,offVp:0,scale,ratio:0};
  const atBottom=(sh-el.scrollTop-ch)<=24;
  const r=el.getBoundingClientRect();
  if(r.width<40||r.height<40) return null;
  const midY=r.top+r.height*0.5;
  let blk=_findAnchorBlock(el,midY);
  if(!blk){
    const hit=document.elementFromPoint(r.left+r.width*0.5,midY);
    if(hit&&el.contains(hit)){
      const cand=hit.closest(TZ_BLK_SEL)||hit;
      if(cand&&cand!==el&&!cand.classList.contains('sc-col')&&!cand.classList.contains('col')&&el.contains(cand)){
        blk=cand;
      }
    }
  }
  let txt=null, edge=null, frac=0, offVp=0;
  if(blk){
    const br=blk.getBoundingClientRect();
    if(br.top<=midY&&br.bottom>=midY&&br.height>0){
      frac=Math.max(0,Math.min(1,(midY-br.top)/br.height));
      txt=_findTextAnchorInBlock(blk,midY);
    }else if(br.top>midY){
      edge='top';
      offVp=br.top-midY;
    }else{
      edge='bottom';
      offVp=br.bottom-midY;
    }
  }
  return {el,atTop:false,atBottom,blk,txt,edge,frac,offVp,scale,ratio:(el.scrollTop+ch*0.5)/sh};
}
function applyCenterAnchor(s){
  if(!s||!s.el||!s.el.isConnected) return false;
  const el=s.el, sh=el.scrollHeight, ch=el.clientHeight;
  if(sh<=ch) return false;
  if(typeof _smoothStates!=='undefined'){
    const sst=_smoothStates.get(el);
    if(sst&&sst.raf){ cancelAnimationFrame(sst.raf); sst.raf=0; sst.velX=0; sst.velY=0; }
  }
  if(s.atTop){
    if(el.scrollTop!==0) el.scrollTop=0;
    el._lastAnchoredTop=el.scrollTop;
    return true;
  }
  if(s.atBottom){
    const target=Math.max(0,sh-ch);
    if(Math.abs(el.scrollTop-target)>0.5) el.scrollTop=target;
    el._lastAnchoredTop=el.scrollTop;
    return true;
  }
  const r=el.getBoundingClientRect();
  const midY=r.top+r.height*0.5;
  const newScale=_anchorScale(el);
  const scaleRatio=newScale/(s.scale||1);
  if(s.txt&&s.txt.node&&s.txt.node.isConnected&&el.contains(s.txt.node)){
    try{
      const range=document.createRange();
      const cr=_charRangeRect(range,s.txt.node,s.txt.offset);
      if(cr&&cr.height>0){
        const newOffVp=(cr.top+cr.height*0.5)-midY;
        const desiredOffVp=s.txt.offVp*scaleRatio;
        const dy=(newOffVp-desiredOffVp)/newScale;
        if(Number.isFinite(dy)){
          if(Math.abs(dy)>0.4) el.scrollTop=Math.max(0,Math.min(sh-ch,el.scrollTop+dy));
          el._lastAnchoredTop=el.scrollTop;
          return true;
        }
      }
    }catch(_){}
  }
  if(s.blk&&s.blk.isConnected&&el.contains(s.blk)){
    const br=s.blk.getBoundingClientRect();
    if(br.height>0){
      let dy=0;
      if(s.edge==='top'){
        dy=((br.top-midY)-(s.offVp*scaleRatio))/newScale;
      }else if(s.edge==='bottom'){
        dy=((br.bottom-midY)-(s.offVp*scaleRatio))/newScale;
      }else{
        const targetY=br.top+s.frac*br.height;
        dy=(targetY-midY)/newScale;
      }
      if(Number.isFinite(dy)){
        if(Math.abs(dy)>0.4) el.scrollTop=Math.max(0,Math.min(sh-ch,el.scrollTop+dy));
        el._lastAnchoredTop=el.scrollTop;
        return true;
      }
    }
  }
  const fallback=Math.max(0,Math.min(sh-ch,s.ratio*sh-ch*0.5));
  if(Math.abs(el.scrollTop-fallback)>0.5) el.scrollTop=fallback;
  el._lastAnchoredTop=el.scrollTop;
  return true;
}
function captureTzCenters(){
  const snaps=[];
  document.querySelectorAll(TZ_SCROLL_SEL).forEach(el=>{
    const s=probeCenterAnchor(el);
    if(s) snaps.push(s);
  });
  return snaps;
}
function restoreTzCenters(snaps){
  for(const s of snaps) applyCenterAnchor(s);
}
function getActiveMainScroller(){
  const main=document.querySelector('.main');
  if(!main) return null;
  const inner=main.querySelector('#scChat, #aichat');
  if(inner&&inner.isConnected&&inner.clientHeight>0) return inner;
  return main;
}
function _persistAnchoredScroll(el){
  if(!el||!el.isConnected) return;
  if(el.id==='scChat') saveChatScroll('studychat');
  else if(el.id==='aichat'&&isAI(active)) saveChatScroll(active);
  else if(el.classList&&el.classList.contains('main')) saveMainScroll();
}
function _releaseResizeAnchorLock(){
  if(_resizeLockTimer){ clearTimeout(_resizeLockTimer); _resizeLockTimer=null; }
  _resizeLockAnchor=null;
  _resizerDragging=false;
}
function invalidateResizeAnchor(el){
  if(!el||(_resizeLockAnchor&&_resizeLockAnchor.el===el)) _releaseResizeAnchorLock();
  if(!el||(_mainAnchor&&_mainAnchor.el===el)) _mainAnchor=null;
}
function _scheduleResizeAnchorUnlock(delayMs=360){
  if(_resizeLockTimer){ clearTimeout(_resizeLockTimer); _resizeLockTimer=null; }
  if(_resizerDragging) return;
  _resizeLockTimer=setTimeout(()=>{
    _resizeLockTimer=null;
    if(_resizerDragging) return;
    const locked=_resizeLockAnchor;
    if(locked&&locked.el&&locked.el.isConnected){
      applyCenterAnchor(locked);
      _persistAnchoredScroll(locked.el);
    }
    _resizeLockAnchor=null;
    const sc=getActiveMainScroller();
    if(sc&&!sc._restoringScroll) _mainAnchor=probeCenterAnchor(sc);
  },delayMs);
}
function _bindScrollerAnchorEvents(sc){
  if(!sc||sc._resizeAnchorBound) return;
  sc._resizeAnchorBound=true;
  const scheduleRefresh=()=>{
    if(sc._restoringScroll) return;
    if(_resizeLockAnchor){
      if(_resizeLockAnchor.el===sc&&typeof sc._lastAnchoredTop==='number'&&Math.abs(sc.scrollTop-sc._lastAnchoredTop)>3){
        _releaseResizeAnchorLock();
      }else{
        return;
      }
    }
    if(_mainAnchorTimer) clearTimeout(_mainAnchorTimer);
    _mainAnchorTimer=setTimeout(()=>{
      _mainAnchorTimer=null;
      if(_resizeLockAnchor||sc._restoringScroll||!sc.isConnected) return;
      if(getActiveMainScroller()===sc) _mainAnchor=probeCenterAnchor(sc);
    },80);
  };
  sc.addEventListener('scroll',scheduleRefresh,{passive:true});
  const onUserScrollIntent=()=>{
    _userScrollPauseUntil=performance.now()+280;
    if(_resizeLockAnchor&&_resizeLockAnchor.el===sc) _releaseResizeAnchorLock();
    if(_mainAnchor&&_mainAnchor.el===sc) _mainAnchor=null;
    scheduleRefresh();
  };
  sc.addEventListener('wheel',onUserScrollIntent,{passive:true});
  sc.addEventListener('touchstart',onUserScrollIntent,{passive:true});
  sc.addEventListener('pointerdown',onUserScrollIntent,{passive:true});
}
function syncMainResizeAnchorTarget(refreshNow=false){
  const main=document.querySelector('.main');
  if(!main) return;
  const inner=main.querySelector('#scChat, #aichat');
  if(inner!==_observedInnerScroller){
    if(_observedInnerScroller&&_mainResizeRO){
      try{ _mainResizeRO.unobserve(_observedInnerScroller); }catch(_){}
    }
    _observedInnerScroller=inner||null;
    if(inner){
      _bindScrollerAnchorEvents(inner);
      const ir=inner.getBoundingClientRect();
      _mainResizeDims.innerW=ir.width;
      _mainResizeDims.innerH=ir.height;
      if(_mainResizeRO){
        try{ _mainResizeRO.observe(inner); }catch(_){}
      }
    }else{
      _mainResizeDims.innerW=0;
      _mainResizeDims.innerH=0;
    }
  }
  const sc=getActiveMainScroller();
  if(_resizeLockAnchor&&_resizeLockAnchor.el!==sc) _releaseResizeAnchorLock();
  if(_mainAnchor&&_mainAnchor.el!==sc) _mainAnchor=null;
  if(refreshNow&&sc&&!sc._restoringScroll&&!_resizeLockAnchor){
    _mainAnchor=probeCenterAnchor(sc);
  }
}
function lockResizeAnchor(holdDuringDrag=false){
  _userScrollPauseUntil=0;
  syncMainResizeAnchorTarget(false);
  const sc=getActiveMainScroller();
  if(!sc||!sc.isConnected) return;
  if(holdDuringDrag) _resizerDragging=true;
  const movedExternally=_resizeLockAnchor&&_resizeLockAnchor.el===sc&&typeof sc._lastAnchoredTop==='number'&&Math.abs(sc.scrollTop-sc._lastAnchoredTop)>3;
  if(!_resizeLockAnchor||_resizeLockAnchor.el!==sc||movedExternally){
    const snap=probeCenterAnchor(sc);
    _resizeLockAnchor=snap;
    _mainAnchor=snap;
    sc._lastAnchoredTop=sc.scrollTop;
  }
  _scheduleResizeAnchorUnlock(420);
}
function unlockResizeAnchorAfterDrag(){
  _resizerDragging=false;
  _scheduleResizeAnchorUnlock(120);
}
function initMainResizeAnchor(){
  const main=document.querySelector('.main');
  if(!main||main._tzResizeInit) return;
  main._tzResizeInit=true;
  _bindScrollerAnchorEvents(main);
  _mainResizeDims.mainW=main.getBoundingClientRect().width;
  if(typeof ResizeObserver!=='undefined'){
    _mainResizeRO=new ResizeObserver(()=>{
      syncMainResizeAnchorTarget(false);
      const sc=getActiveMainScroller();
      if(!sc||!sc.isConnected) return;
      const mr=main.getBoundingClientRect();
      const sr=(sc===main)?mr:sc.getBoundingClientRect();
      const mainChanged=Math.abs(mr.width-_mainResizeDims.mainW)>=0.5;
      const innerChanged=(sc!==main)&&(Math.abs(sr.width-_mainResizeDims.innerW)>=0.5||Math.abs(sr.height-_mainResizeDims.innerH)>=0.5);
      if(!mainChanged&&!innerChanged) return;
      _mainResizeDims.mainW=mr.width;
      if(sc!==main){
        _mainResizeDims.innerW=sr.width;
        _mainResizeDims.innerH=sr.height;
      }
      if(performance.now()<_userScrollPauseUntil) return;
      let anchor=(_resizeLockAnchor&&_resizeLockAnchor.el===sc)?_resizeLockAnchor:null;
      if(!anchor&&_mainAnchor&&_mainAnchor.el===sc){
        anchor=_mainAnchor;
        _resizeLockAnchor=anchor;
      }
      if(anchor){
        applyCenterAnchor(anchor);
        _scheduleResizeAnchorUnlock(360);
      }
    });
    _mainResizeRO.observe(main);
  }
  if(app&&!app._resizeAnchorTrBound){
    app._resizeAnchorTrBound=true;
    app.addEventListener('transitionend',e=>{
      if(e.target!==app||e.propertyName!=='grid-template-columns') return;
      if(_resizeLockAnchor&&_resizeLockAnchor.el&&_resizeLockAnchor.el.isConnected){
        applyCenterAnchor(_resizeLockAnchor);
        _persistAnchoredScroll(_resizeLockAnchor.el);
        if(!_resizerDragging) _scheduleResizeAnchorUnlock(80);
      }
    });
  }
  if(!window._resizeAnchorKeyBound){
    window._resizeAnchorKeyBound=true;
    window.addEventListener('keydown',e=>{
      if(!_resizeLockAnchor||e.ctrlKey||e.metaKey||e.altKey) return;
      if(/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/.test(e.key)){
        const t=e.target;
        if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.isContentEditable)) return;
        _userScrollPauseUntil=performance.now()+280;
        _releaseResizeAnchorLock();
        _mainAnchor=null;
      }
    },{passive:true});
  }
  syncMainResizeAnchorTarget(true);
}
function applyTextPrefs(persist=true){
  curTz=Math.min(TZ_MAX,Math.max(TZ_MIN,Math.round(curTz*20)/20));
  const tzChanged=appliedTz!==null&&Math.abs(curTz-appliedTz)>1e-6;
  const fontChanged=appliedFont!==null&&curFont!==appliedFont;
  const fullWChanged=appliedFullW!==null&&fullW!==appliedFullW;
  const layoutChanged=tzChanged||fontChanged||fullWChanged;
  const snaps=layoutChanged?captureTzCenters():[];
  const f=FONTS.find(x=>x.id===curFont)||FONTS[0];
  document.documentElement.style.setProperty('--cfont',f.v);
  document.documentElement.style.setProperty('--tz',curTz);document.documentElement.classList.toggle('tz-on',+curTz!==1);
  document.body.classList.toggle('fw-full',fullW);
  appliedTz=curTz;
  appliedFont=curFont;
  appliedFullW=fullW;
  if(snaps.length){
    restoreTzCenters(snaps);
    _releaseResizeAnchorLock();
    const main=document.querySelector('.main');
    if(main) _mainResizeDims.mainW=main.getBoundingClientRect().width;
    const inner=main&&main.querySelector('#scChat, #aichat');
    if(inner){
      const ir=inner.getBoundingClientRect();
      _mainResizeDims.innerW=ir.width;
      _mainResizeDims.innerH=ir.height;
    }
    syncMainResizeAnchorTarget(true);
    if(fontChanged&&document.fonts&&document.fonts.ready){
      const targetFont=curFont;
      document.fonts.ready.then(()=>{
        if(curFont===targetFont) restoreTzCenters(snaps);
      });
    }
  }
  if(persist){
    clearTimeout(_tzSaveTimer);
    _tzSaveTimer=setTimeout(()=>{
      persistUiState({
        agydesk_font:f.id,
        agydesk_tz:String(curTz),
        agydesk_fullw:fullW?'1':'0'
      },true);
    },250);
  }
  const pop=$('#fpop');
  if(pop&&pop.classList.contains('show')) renderFontPop();
}
function setFont(id){curFont=id;applyTextPrefs(true);}
function setTz(v){curTz=+v;applyTextPrefs(true);}
function stepTz(d){curTz+=d*0.1;applyTextPrefs(true);}
function toggleFullW(){fullW=!fullW;applyTextPrefs(true);}
function renderFontPop(){
  const pop=$('#fpop'); if(!pop)return;
  pop.innerHTML=`
    <div class="tpop-head"><span>Aa Yazı ayarları</span><span style="font-size:10.5px;color:var(--cu)">%${Math.round(curTz*100)}</span></div>
    <div class="tpop-sec">Yazı tipi</div>
    <div class="fgrid">${FONTS.map(f=>`<button class="fbtn ${f.id===curFont?'active':''}" style="font-family:${f.v}" onclick="setFont('${f.id}')">${f.s}<small>${f.n}</small></button>`).join('')}</div>
    <div class="tpop-sec" style="margin-top:6px">Yazı boyutu</div>
    <div class="fsize"><button onclick="stepTz(-1)" title="Küçült (Ctrl −)">A−</button>
      <input type="range" min="${TZ_MIN}" max="${TZ_MAX}" step="0.05" value="${curTz}" oninput="setTz(this.value)">
      <button onclick="stepTz(1)" title="Büyüt (Ctrl +)">A+</button>
      <button onclick="setTz(1)" title="Sıfırla (Ctrl 0)">⟲</button></div>
    <div class="frow" style="margin-top:6px"><span>Tam genişlik</span><button class="fsw ${fullW?'on':''}" onclick="toggleFullW()" title="Not sayfasını tüm genişliğe yay"></button></div>
    <div style="font:11px var(--mono);color:var(--mut)">Kısayol: Ctrl + / Ctrl − / Ctrl 0</div>`;
}
function openFontPop(){
  const pop=$('#fpop');
  if(!pop) return;
  $('#tpop')?.classList.remove('show');
  $('#mpop')?.classList.remove('show');
  $('#ppop')?.classList.remove('show');
  renderFontPop();
  pop.classList.toggle('show');
}
function initTextPrefs(){
  applyTextPrefs(false);
  initMainResizeAnchor();
  const b=$('#fontBtn');
  if(b) b.onclick=e=>{e.stopPropagation();openFontPop();};
  const fp=$('#fpop'); if(fp) fp.addEventListener('click',e=>e.stopPropagation());
  document.addEventListener('click',e=>{ if(!e.target.closest('#fpop')&&!e.target.closest('#fontBtn')&&!e.target.closest('#readerFontBtn')) $('#fpop')?.classList.remove('show'); });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape') $('#fpop')?.classList.remove('show');
    if(!(e.ctrlKey||e.metaKey)||e.altKey) return;
    if(e.key==='+'||e.key==='='){e.preventDefault();stepTz(1);}
    else if(e.key==='-'||e.key==='_'){e.preventDefault();stepTz(-1);}
    else if(e.key==='0'){e.preventDefault();setTz(1);}
  });
  document.addEventListener('wheel',e=>{ if(e.ctrlKey){e.preventDefault();stepTz(e.deltaY<0?1:-1);} },{passive:false});
}

/* ---------- Ayarlar & İvme Kısıtlı Yumuşak Kaydırma (AgySmoothScroll) ---------- */
const SCROLL_PRESETS={
  'native':     { name:'Doğal',       sub:'Tarayıcı varsayılanı', maxSpeed:1800, maxAccel:5200, gain:6.8, mult:1.0 },
  'lerp':       { name:'Saf Lerp',    sub:'Lenis tarzı akış',     maxSpeed:2400, maxAccel:99999,gain:7.5, mult:1.0 },
  'accel-fast': { name:'İvme · Akıcı',sub:'Sıfır geri sekme',     maxSpeed:1800, maxAccel:5200, gain:6.8, mult:1.0 },
  'accel-cine': { name:'İvme · Sinematik', sub:'Uzun S-eğrisi',   maxSpeed:1350, maxAccel:2600, gain:4.4, mult:1.15 }
};
const SCROLL_CFG=(()=>{
  const def={ mode:'accel-fast', mult:1.0, bypassTouchpad:true };
  try{
    const raw=JSON.parse(localStorage.getItem('agydesk_scroll_cfg')||'null');
    if(raw&&SCROLL_PRESETS[raw.mode]) return Object.assign(def,raw);
  }catch(_){}
  return def;
})();
const _smoothStates=new WeakMap();

function saveScrollCfg(){
  try{ localStorage.setItem('agydesk_scroll_cfg',JSON.stringify(SCROLL_CFG)); }catch(_){}
}
function setScrollMode(mode){
  if(!SCROLL_PRESETS[mode]) return;
  SCROLL_CFG.mode=mode;
  SCROLL_CFG.mult=SCROLL_PRESETS[mode].mult;
  saveScrollCfg();
  renderSettingsPop();
}
function setScrollMult(v){
  SCROLL_CFG.mult=Math.max(0.5,Math.min(2.2,parseFloat(v)||1.0));
  saveScrollCfg();
  const lbl=$('#spopMultLbl');
  if(lbl) lbl.textContent=SCROLL_CFG.mult.toFixed(1)+'x';
}
function toggleScrollTouchpad(){
  SCROLL_CFG.bypassTouchpad=!SCROLL_CFG.bypassTouchpad;
  saveScrollCfg();
  renderSettingsPop();
}
function renderSettingsPop(){
  const pop=$('#spop'); if(!pop) return;
  const cur=SCROLL_PRESETS[SCROLL_CFG.mode]||SCROLL_PRESETS['accel-fast'];
  const darks=THEME_CARDS.filter(c=>c.cat==='dark');
  const lights=THEME_CARDS.filter(c=>c.cat==='light');
  pop.innerHTML=`
    <div class="tpop-head"><span>⚙ Ayarlar</span><span style="font-size:10.5px;color:var(--cu)">${cur.name}</span></div>
    <div class="tpop-sec">Kaydırma akışı (Fare tekerleği)</div>
    <div class="sgrid">${Object.entries(SCROLL_PRESETS).map(([k,p])=>
      `<button class="sbtn ${k===SCROLL_CFG.mode?'active':''}" onclick="setScrollMode('${k}')">${p.name}<small>${p.sub}</small></button>`
    ).join('')}</div>
    <div class="tpop-sec" style="margin-top:8px;display:flex;justify-content:space-between"><span>Kaydırma adımı</span><span id="spopMultLbl" style="color:var(--cu)">${SCROLL_CFG.mult.toFixed(1)}x</span></div>
    <div class="fsize">
      <input type="range" min="0.5" max="2.2" step="0.1" value="${SCROLL_CFG.mult}" oninput="setScrollMult(this.value)" style="flex:1">
      <button onclick="setScrollMult(1);renderSettingsPop()" title="Varsayılan (1.0x)">⟲</button>
    </div>
    <div class="frow" style="margin-top:6px"><span>Touchpad pas geç</span><button class="fsw ${SCROLL_CFG.bypassTouchpad?'on':''}" onclick="toggleScrollTouchpad()" title="Dizüstü dokunmatik yüzeyinde doğal kaydırmayı koru"></button></div>
    <div style="font:10.5px var(--mono);color:var(--mut);margin-top:4px">Shift + Tekerlek: Yatay akış (Excel)</div>
    <div class="tpop-sec" style="margin-top:10px;padding-top:8px;border-top:1px solid var(--line)">Pil göstergesi</div>
    <div class="sgrid" style="grid-template-columns:repeat(3,1fr)">
      <button class="sbtn ${batteryVisMode==='unplugged'?'active':''}" onclick="setBatteryVisMode('unplugged')">Sadece pilde<small>Prizde gizle</small></button>
      <button class="sbtn ${batteryVisMode==='charging'?'active':''}" onclick="setBatteryVisMode('charging')">Dolana kadar<small>&lt;%${batteryFullThreshold} göster</small></button>
      <button class="sbtn ${batteryVisMode==='always'?'active':''}" onclick="setBatteryVisMode('always')">Her zaman<small>Prizde de göster</small></button>
    </div>
    ${batteryVisMode==='charging'?(()=>{
      const bd=_lastBatData;
      const hasB=bd&&bd.available;
      const pct=hasB?Math.max(0,Math.min(100,Number(bd.percent)||0)):0;
      const plugged=hasB&&!!bd.plugged;
      const willShow=hasB&&(!plugged||pct<batteryFullThreshold);
      const liveTxt=hasB?`${plugged?'⚡':'🔋'} %${pct} · ${willShow?'Görünür':'Gizli'}`:'Prizde bu değerde gizle';
      return `<div class="bat-sub">
        <div class="bat-sub-lbl"><b>Gizleme eşiği</b><span class="${willShow?'on':''}">${liveTxt}</span></div>
        <div class="bat-seg">${BAT_THRESHS.map(t=>`<button type="button" class="${batteryFullThreshold===t?'active':''}" onclick="setBatteryFullThreshold(${t})">%${t}</button>`).join('')}</div>
      </div>`;
    })():''}
    <div class="tpop-sec" style="margin-top:10px;padding-top:8px;border-top:1px solid var(--line)">Medya (AgyPlay)</div>
    <div class="frow" style="margin-top:4px"><span>Medya yokken gizle</span><button type="button" class="fsw ${mediaHideIdle?'on':''}" onclick="toggleMediaHideIdle()" title="Aktif medya yokken sol raydaki AgyPlay düğmesini gizle"></button></div>
    <div class="tpack-head">
      <span class="tpop-sec">🎨 Temalar</span>
      ${renderDisplayBar()}
    </div>
    <div class="tpop-sec">🌙 Karanlık (${darks.length})</div>
    <div class="tgrid">${darks.map(renderThemeCard).join('')}</div>
    <div class="tpop-sec" style="margin-top:4px">☀️ Açık &amp; Kağıt (${lights.length})</div>
    <div class="tgrid">${lights.map(renderThemeCard).join('')}</div>
    <div class="tpop-sec" style="margin-top:10px;padding-top:8px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center">
      <span>🚀 Başlangıç &amp; Güncelleme</span>
      <span style="font:600 10.5px var(--mono);color:var(--cu)">v${escHtml(_appVersion)}</span>
    </div>
    <div class="bat-seg" style="margin-top:4px">
      <button type="button" class="${_updIntervalDays===3?'active':''}" onclick="setUpdIntervalDays(3)" title="Haftada ~2 kez kontrol et (Önerilen)">3 günde bir</button>
      <button type="button" class="${_updIntervalDays===7?'active':''}" onclick="setUpdIntervalDays(7)" title="Haftada 1 kez kontrol et">Haftada bir</button>
      <button type="button" class="${_updIntervalDays===0?'active':''}" onclick="setUpdIntervalDays(0)" title="Otomatik kontrolü kapat">Kapalı</button>
    </div>
    <div class="spop-sys-row">
      <button type="button" class="spop-sys-btn" onclick="$('#spop')?.classList.remove('show');openOnboardingModal('live',0)">🚀 Kurulum &amp; Test</button>
      <button type="button" class="spop-sys-btn" onclick="$('#spop')?.classList.remove('show');checkAppUpdates(true)">🔄 Güncelleme Bak</button>
    </div>`;
}
function _agyIsScrollable(el,axis){
  if(el.clientHeight<12||el.clientWidth<12) return false;
  if(el.classList&&(el.classList.contains('katex-mathml')||el.classList.contains('katex'))) return false;
  const cs=getComputedStyle(el);
  const ov=axis==='y'?cs.overflowY:cs.overflowX;
  if(ov!=='auto'&&ov!=='scroll') return false;
  return axis==='y'?(el.scrollHeight>el.clientHeight+1):(el.scrollWidth>el.clientWidth+1);
}
function _agyCanScrollDir(el,dx,dy){
  const canY=dy!==0&&_agyIsScrollable(el,'y')&&((dy>0&&el.scrollTop<el.scrollHeight-el.clientHeight-1)||(dy<0&&el.scrollTop>1));
  const canX=dx!==0&&_agyIsScrollable(el,'x')&&((dx>0&&el.scrollLeft<el.scrollWidth-el.clientWidth-1)||(dx<0&&el.scrollLeft>1));
  return canY||canX;
}
function _agyFindScrollTarget(startEl,dx,dy){
  let cur=startEl;
  while(cur&&cur!==document.body&&cur!==document.documentElement){
    if(cur.dataset&&cur.dataset.noSmoothScroll==='1') return null;
    if(_agyCanScrollDir(cur,dx,dy)) return cur;
    cur=cur.parentElement;
  }
  return null;
}
function _agyStepSmooth(el,ts){
  const st=_smoothStates.get(el);
  if(!st) return;
  const now=ts||performance.now();
  const dt=Math.min(0.05,Math.max(0.004,(now-(st.lastTs||now))/1000));
  st.lastTs=now;
  if(Math.abs(el.scrollTop-st.lastAppliedY)>3||Math.abs(el.scrollLeft-st.lastAppliedX)>3){
    st.raf=0; st.velX=st.velY=0; return;
  }
  const maxY=Math.max(0,el.scrollHeight-el.clientHeight);
  const maxX=Math.max(0,el.scrollWidth-el.clientWidth);
  st.targetY=Math.max(0,Math.min(maxY,st.targetY));
  st.targetX=Math.max(0,Math.min(maxX,st.targetX));
  const forceCine=el.classList&&el.classList.contains('gprog');
  const mode=forceCine?'accel-cine':SCROLL_CFG.mode;
  const p=SCROLL_PRESETS[mode]||SCROLL_PRESETS['accel-fast'];

  if(mode==='lerp'){
    const alpha=1-Math.exp(-p.gain*dt);
    const ny=st.posY+(st.targetY-st.posY)*alpha;
    const nx=st.posX+(st.targetX-st.posX)*alpha;
    st.velY=(ny-st.posY)/dt; st.velX=(nx-st.posX)/dt;
    st.posY=ny; st.posX=nx;
  }else{
    const stepAxis=(pos,target,vel,maxBound)=>{
      const dist=target-pos, absD=Math.abs(dist), sgn=dist>=0?1:-1;
      const vBrake=Math.sqrt(2*p.maxAccel*0.82*absD);
      const des=sgn*Math.min(p.maxSpeed,absD*p.gain,vBrake);
      const maxDv=p.maxAccel*dt;
      let nVel=vel+Math.max(-maxDv,Math.min(maxDv,des-vel));
      let nPos=pos+nVel*dt;
      if((dist>0&&nPos>target)||(dist<0&&nPos<target)){ nPos=target; nVel=0; }
      return [Math.max(0,Math.min(maxBound,nPos)),nVel];
    };
    [st.posY,st.velY]=stepAxis(st.posY,st.targetY,st.velY,maxY);
    [st.posX,st.velX]=stepAxis(st.posX,st.targetX,st.velX,maxX);
  }

  const doneY=Math.abs(st.targetY-st.posY)<0.6&&Math.abs(st.velY)<8;
  const doneX=Math.abs(st.targetX-st.posX)<0.6&&Math.abs(st.velX)<8;
  if(doneY&&doneX){
    st.posY=st.targetY; st.posX=st.targetX; st.velY=st.velX=0;
    el.scrollTop=st.posY; el.scrollLeft=st.posX;
    st.lastAppliedY=el.scrollTop; st.lastAppliedX=el.scrollLeft;
    st.raf=0; st.lastTs=0; return;
  }
  el.scrollTop=st.posY; el.scrollLeft=st.posX;
  st.lastAppliedY=el.scrollTop; st.lastAppliedX=el.scrollLeft;
  st.raf=requestAnimationFrame(t=>_agyStepSmooth(el,t));
}
function initSmoothScroll(){
  const sb=$('#settingsBtn');
  if(sb) sb.onclick=e=>{
    e.stopPropagation();
    $('#tpop')?.classList.remove('show');
    $('#fpop')?.classList.remove('show');
    $('#mpop')?.classList.remove('show');
    $('#ppop')?.classList.remove('show');
    renderSettingsPop();
    $('#spop')?.classList.toggle('show');
  };
  const sp=$('#spop');
  if(sp) sp.addEventListener('click',e=>e.stopPropagation());
  document.addEventListener('click',e=>{ if(!e.target.closest('#settingsBtn')) $('#spop')?.classList.remove('show'); });

  document.addEventListener('wheel',e=>{
    const inGprog=Boolean(e.target.closest?.('.gprog'));
    if(e.ctrlKey||e.metaKey||(SCROLL_CFG.mode==='native'&&!inGprog)) return;
    let dx=e.deltaX, dy=e.deltaY;
    if(e.deltaMode===1){ dx*=36; dy*=36; }
    else if(e.deltaMode===2){ dx*=400; dy*=400; }
    if(e.shiftKey&&dx===0&&dy!==0){ dx=dy; dy=0; }
    if(dx===0&&dy===0) return;

    const isTouchpad=e.deltaMode===0&&Math.abs(dy)>0&&Math.abs(dy)<40&&Math.abs(dy)%10!==0;
    if(SCROLL_CFG.bypassTouchpad&&isTouchpad) return;

    const target=_agyFindScrollTarget(e.target,dx,dy);
    if(!target) return;

    e.preventDefault();
    let st=_smoothStates.get(target);
    if(!st){
      st={posX:target.scrollLeft,posY:target.scrollTop,targetX:target.scrollLeft,targetY:target.scrollTop,velX:0,velY:0,raf:0,lastTs:0,lastAppliedX:target.scrollLeft,lastAppliedY:target.scrollTop};
      _smoothStates.set(target,st);
    }
    if(!st.raf){
      st.posX=target.scrollLeft; st.posY=target.scrollTop;
      st.targetX=target.scrollLeft; st.targetY=target.scrollTop;
      st.lastAppliedX=target.scrollLeft; st.lastAppliedY=target.scrollTop;
      st.velX=0; st.velY=0; st.lastTs=performance.now();
    }
    const maxY=Math.max(0,target.scrollHeight-target.clientHeight);
    const maxX=Math.max(0,target.scrollWidth-target.clientWidth);
    const mult=target.classList.contains('gprog')?SCROLL_PRESETS['accel-cine'].mult:SCROLL_CFG.mult;
    st.targetY=Math.max(0,Math.min(maxY,st.targetY+dy*mult));
    st.targetX=Math.max(0,Math.min(maxX,st.targetX+dx*mult));
    if(!st.raf) st.raf=requestAnimationFrame(t=>_agyStepSmooth(target,t));
  },{passive:false});
}

/* ---------- Sol ray: sürükle-bırak ile sıralama ---------- */
function applyRailOrder(saved){
  const rail=document.querySelector('.rail');
  if(!rail||!Array.isArray(saved)||!saved.length) return;
  const btns=[...rail.querySelectorAll('.rbtn,.rail-pomo')];
  const keyOf=(b,i)=>b.dataset.k||(b.dataset.k=b.dataset.mode||b.id||(i===0?'attach':'newnote'));
  btns.forEach((b,i)=>keyOf(b,i));
  const sp=rail.querySelector('.sp'), uring=rail.querySelector('.uring');
  const map={sp};
  btns.forEach(b=>{ map[b.dataset.k]=b; });
  const placed=new Set();
  saved.forEach(k=>{
    if(map[k]&&!placed.has(k)){
      rail.insertBefore(map[k],uring);
      placed.add(k);
    }
  });
  if(sp&&!placed.has('sp')) rail.insertBefore(sp,uring);
  btns.forEach(b=>{
    if(!placed.has(b.dataset.k)) rail.insertBefore(b,uring);
  });
  if(uring) rail.insertBefore(uring,null);
  syncOpenRailPops();
}
function initRailDrag(){
  const rail=document.querySelector('.rail'); if(!rail) return;
  const btns=[...rail.querySelectorAll('.rbtn,.rail-pomo')];
  const keyOf=(b,i)=>b.dataset.k||(b.dataset.k=b.dataset.mode||b.id||(i===0?'attach':'newnote'));
  btns.forEach((b,i)=>keyOf(b,i));
  const sp=rail.querySelector('.sp');
  try{
    const saved=JSON.parse(localStorage.getItem('agydesk_rail')||'null');
    if(Array.isArray(saved)) applyRailOrder(saved);
  }catch(e){}
  const save=()=>{
    const order=[...rail.querySelectorAll('.rbtn,.rail-pomo,.sp')].map(b=>b.classList.contains('sp')?'sp':b.dataset.k);
    persistUiState({agydesk_rail:JSON.stringify(order)},true);
  };
  let drag=null;
  btns.forEach(b=>{
    b.draggable=true;
    b.addEventListener('dragstart',e=>{ drag=b; b.classList.add('rdrag'); e.dataTransfer.effectAllowed='move'; e.dataTransfer.setData('text/rail',b.dataset.k); });
    b.addEventListener('dragend',()=>{ b.classList.remove('rdrag'); rail.querySelectorAll('.rover-t,.rover-b').forEach(x=>x.classList.remove('rover-t','rover-b')); drag=null; });
    b.addEventListener('dragover',e=>{
      if(!drag||drag===b) return;
      e.preventDefault(); e.dataTransfer.dropEffect='move';
      const r=b.getBoundingClientRect(), top=e.clientY<r.top+r.height/2;
      b.classList.toggle('rover-t',top); b.classList.toggle('rover-b',!top);
    });
    b.addEventListener('dragleave',()=>b.classList.remove('rover-t','rover-b'));
    b.addEventListener('drop',e=>{
      if(!drag||drag===b) return;
      e.preventDefault();
      const r=b.getBoundingClientRect(), top=e.clientY<r.top+r.height/2;
      rail.insertBefore(drag, top?b:b.nextSibling);
      b.classList.remove('rover-t','rover-b');
      save();
      syncOpenRailPops();
    });
  });
  if(sp){
    sp.addEventListener('dragover',e=>{
      if(!drag) return;
      e.preventDefault(); e.dataTransfer.dropEffect='move';
    });
    sp.addEventListener('drop',e=>{
      if(!drag) return;
      e.preventDefault();
      const r=sp.getBoundingClientRect(), top=e.clientY<r.top+r.height/2;
      rail.insertBefore(drag, top?sp:sp.nextSibling);
      save();
      syncOpenRailPops();
    });
  }
}

/* ---------- Üst köşe saati ---------- */
const CLOCK_FMTS=['hm','hmd','hms'];
let clockFmt=localStorage.getItem('agydesk_clock_fmt')||'hm';
let _lastClockHtml='';
function updateAppClock(){
  const el=$('#appClock'); if(!el) return;
  const now=new Date();
  const hm=`${gcalPad(now.getHours())}:${gcalPad(now.getMinutes())}`;
  const sec=gcalPad(now.getSeconds());
  const shortD=`${now.getDate()} ${GCAL_MONTHS_SHORT[now.getMonth()]}`;
  const fullD=`${now.getDate()} ${GCAL_MONTHS[now.getMonth()]} ${now.getFullYear()} ${GCAL_DAYS_FULL[now.getDay()]}`;
  const html=clockFmt==='hms'?`${hm}:${sec}`:clockFmt==='hmd'?`<span class="clk-d">${shortD}</span><span>${hm}</span>`:hm;
  if(html!==_lastClockHtml){ el.innerHTML=html; _lastClockHtml=html; }
  const tip=`${fullD} · Görünümü değiştir (saat / tarih / saniye)`;
  if(el.title!==tip) el.title=tip;
  updateGcalCountdowns(now);
}
function cycleClockFmt(){
  const i=CLOCK_FMTS.indexOf(clockFmt);
  clockFmt=CLOCK_FMTS[(i+1)%CLOCK_FMTS.length];
  persistUiState({agydesk_clock_fmt:clockFmt},true);
  _lastClockHtml='';
  updateAppClock();
}
function initAppClock(){
  if(!CLOCK_FMTS.includes(clockFmt)) clockFmt='hm';
  updateAppClock();
  setInterval(updateAppClock,1000);
}

/* ---------- Üst köşe pil göstergesi ---------- */
const BAT_MODES=['unplugged','charging','always'];
const BAT_THRESHS=[90,95,100];
let batteryVisMode=localStorage.getItem('agydesk_bat_mode')||'unplugged';
let batteryFullThreshold=Number(localStorage.getItem('agydesk_bat_thresh'))||100;
if(!BAT_THRESHS.includes(batteryFullThreshold)) batteryFullThreshold=100;
let _lastBatData=null;
let _lastBatKey='';
function fmtBatTime(secs){
  if(typeof secs!=='number'||secs<=0) return '';
  const h=Math.floor(secs/3600), m=Math.round((secs%3600)/60);
  if(h>0&&m>0) return `${h} sa ${m} dk`;
  if(h>0) return `${h} sa`;
  return `${Math.max(1,m)} dk`;
}
function renderAppBattery(d){
  const el=$('#appBattery'); if(!el) return;
  const pct=d?Math.max(0,Math.min(100,Number(d.percent)||0)):0;
  const plugged=!!(d&&d.plugged);
  const hidePlugged=plugged&&(
    batteryVisMode==='unplugged'||
    (batteryVisMode==='charging'&&pct>=batteryFullThreshold)
  );
  if(!d||!d.available||hidePlugged){
    if(el.style.display!=='none') el.style.display='none';
    _lastBatKey='';
    return;
  }
  const cls=plugged?'chg':pct<=10?'crit':pct<=25?'low':'';
  const key=`${pct}|${plugged?1:0}|${d.secs_left||0}|${batteryVisMode}|${batteryFullThreshold}`;
  if(key!==_lastBatKey){
    _lastBatKey=key;
    el.innerHTML=`<span class="bat-pill" style="--bat:${pct}"><span class="bat-fill"></span><span class="bat-num">${plugged?'⚡':''}${pct}</span></span><span class="bat-nub"></span>`;
    el.className='top-bat'+(cls?' '+cls:'');
    const rem=fmtBatTime(d.secs_left);
    el.title=plugged?(pct<100?`Şarj oluyor · %${pct}`:`Prizde · %${pct}`):`Pilde · %${pct}${rem?' · Kalan: '+rem:''}`;
  }
  if(el.style.display!=='inline-flex') el.style.display='inline-flex';
}
function setBatteryVisMode(mode){
  if(!BAT_MODES.includes(mode)) return;
  batteryVisMode=mode;
  persistUiState({agydesk_bat_mode:mode},true);
  _lastBatKey='';
  renderAppBattery(_lastBatData);
  const sp=$('#spop');
  if(sp&&sp.classList.contains('show')) renderSettingsPop();
}
function setBatteryFullThreshold(val){
  const n=Number(val);
  if(!BAT_THRESHS.includes(n)) return;
  batteryFullThreshold=n;
  persistUiState({agydesk_bat_thresh:String(n)},true);
  _lastBatKey='';
  renderAppBattery(_lastBatData);
  const sp=$('#spop');
  if(sp&&sp.classList.contains('show')) renderSettingsPop();
}
async function pollAppBattery(){
  try{
    const r=await fetch('/api/system/battery');
    if(!r.ok) return;
    _lastBatData=await r.json();
    renderAppBattery(_lastBatData);
  }catch(e){}
}
function initAppBattery(){
  if(!BAT_MODES.includes(batteryVisMode)) batteryVisMode='unplugged';
  pollAppBattery();
  setInterval(pollAppBattery,15000);
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden) pollAppBattery(); });
}

/* ---------- Sol Ray Medya Kumandası (SMTC + Spotify Connect Hibrit) ---------- */
const MEDIA_ICONS={
  spotify:'<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9.5" fill="currentColor" opacity=".16" stroke="currentColor" stroke-width="1.7"/><path d="M7.3 9.7c3.4-1 7-.7 9.8.8M8 12.6c2.8-.8 5.8-.5 8.1.7M8.7 15.3c2.1-.6 4.4-.4 6.2.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  youtube:'<svg viewBox="0 0 24 24" fill="none"><rect x="2.5" y="5.5" width="19" height="13" rx="4" fill="currentColor" opacity=".16" stroke="currentColor" stroke-width="1.7"/><path d="M10.2 9.4 15.4 12l-5.2 2.6V9.4Z" fill="currentColor"/></svg>',
  ytmusic:'<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9.5" fill="currentColor" opacity=".16" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="5.6" stroke="currentColor" stroke-width="1.3" opacity=".8"/><path d="M10.3 9.5 15 12l-4.7 2.5V9.5Z" fill="currentColor"/></svg>',
  vlc:'<svg viewBox="0 0 24 24" fill="none"><path d="M9.6 4.5h4.8l3.1 11.5H6.5L9.6 4.5Z" fill="currentColor" opacity=".18" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M8.5 9.2h7M7.5 12.6h9M4.5 16.5h15l1 3h-17l1-3Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  soundcloud:'<svg viewBox="0 0 24 24" fill="none"><path d="M11.5 17h6.2a3.3 3.3 0 0 0 .3-6.6 4.5 4.5 0 0 0-8.6-1.3V17h2.1Z" fill="currentColor" opacity=".16" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M3.5 14v3M6 12v5M8.5 10.5V17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  apple:'<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5" fill="currentColor" opacity=".16" stroke="currentColor" stroke-width="1.7"/><path d="M7.5 13v-2M10.5 16V8M13.5 14.5v-5M16.5 13v-2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  browser:'<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9.2" fill="currentColor" opacity=".14" stroke="currentColor" stroke-width="1.7"/><path d="M10.2 9.2 15.2 12l-5 2.8V9.2Z" fill="currentColor"/></svg>',
  media:'<svg viewBox="0 0 24 24" fill="none"><path d="M4.5 14v-4M8.2 17.5v-11M12 19V5M15.8 16.5v-9M19.5 14v-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  idle:'<svg viewBox="0 0 24 24" fill="none"><path d="M4.5 13.5v-3M8.2 16V8M12 18V6M15.8 15.5v-7M19.5 13.5v-3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity=".82"/></svg>'
};
const mediaIcon=p=>MEDIA_ICONS[p]||MEDIA_ICONS.media;

const MEDIA_CTRL_SVG={
  prev:'<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M3.2 3.2a.7.7 0 0 1 .7.7v8.2a.7.7 0 0 1-1.4 0V3.9a.7.7 0 0 1 .7-.7Zm9.5.9a.8.8 0 0 1 1.2.7v6.4a.8.8 0 0 1-1.2.7L6.3 8.7a.8.8 0 0 1 0-1.4l6.4-3.2Z"/></svg>',
  play:'<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><path d="M4.6 3.1a.9.9 0 0 1 1-.04l7.2 4.2a.85.85 0 0 1 0 1.48l-7.2 4.2a.9.9 0 0 1-1.35-.78V3.84a.9.9 0 0 1 .35-.74Z"/></svg>',
  pause:'<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><rect x="3.8" y="3" width="3" height="10" rx=".9"/><rect x="9.2" y="3" width="3" height="10" rx=".9"/></svg>',
  next:'<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M12.8 3.2a.7.7 0 0 0-.7.7v8.2a.7.7 0 0 0 1.4 0V3.9a.7.7 0 0 0-.7-.7Zm-9.5.9a.8.8 0 0 0-1.2.7v6.4a.8.8 0 0 0 1.2.7l6.4-3.2a.8.8 0 0 0 0-1.4L3.3 4.1Z"/></svg>',
  chevron:'<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5L10.5 8 6 12.5"/></svg>',
  gear:'<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.2"/><path d="M8 2.2v1.3M8 12.5v1.3M2.2 8h1.3M12.5 8h1.3M3.9 3.9l.95.95M11.15 11.15l.95.95M12.1 3.9l-.95.95M4.85 11.15l-.95.95"/></svg>',
  volHigh:'<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.2h2.4L8.2 3.5v9L4.9 9.8H2.5a.8.8 0 0 1-.8-.8V7a.8.8 0 0 1 .8-.8Z" fill="currentColor" stroke="none"/><path d="M10.4 5.6a3.3 3.3 0 0 1 0 4.8M12.3 3.8a5.8 5.8 0 0 1 0 8.4"/></svg>',
  volLow:'<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.2h2.4L8.2 3.5v9L4.9 9.8H2.5a.8.8 0 0 1-.8-.8V7a.8.8 0 0 1 .8-.8Z" fill="currentColor" stroke="none"/><path d="M10.5 5.8a3.1 3.1 0 0 1 0 4.4"/></svg>',
  volMute:'<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.2h2.4L8.2 3.5v9L4.9 9.8H2.5a.8.8 0 0 1-.8-.8V7a.8.8 0 0 1 .8-.8Z" fill="currentColor" stroke="none"/><path d="M10.4 6.1l3.8 3.8M14.2 6.1l-3.8 3.8"/></svg>',
  shuffle:'<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M1.8 4.5h2.4c1.2 0 2 .6 2.8 1.8l2 3.4c.8 1.2 1.6 1.8 2.8 1.8h2.2"/><path d="M12.2 9.7l1.8 1.8-1.8 1.8"/><path d="M1.8 11.5h2.4c1.2 0 2-.6 2.8-1.8l.4-.7M9.6 6.2l.4-.7c.8-1.2 1.6-1.8 2.8-1.8h1.2"/><path d="M12.2 2l1.8 1.7-1.8 1.8"/></svg>',
  repeat:'<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M11.8 2.3l1.9 1.9-1.9 1.9"/><path d="M2.5 7.5V6a2 2 0 0 1 2-2h9.2"/><path d="M4.2 13.7l-1.9-1.9 1.9-1.9"/><path d="M13.5 8.5V10a2 2 0 0 1-2 2H2.3"/></svg>',
  repeatOne:'<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M11.8 2.3l1.9 1.9-1.9 1.9"/><path d="M2.5 7.5V6a2 2 0 0 1 2-2h9.2"/><path d="M4.2 13.7l-1.9-1.9 1.9-1.9"/><path d="M13.5 8.5V10a2 2 0 0 1-2 2H2.3"/><path d="M7.6 6.5l.8-.5v4" stroke-width="1.35"/></svg>'
};

const SP_REDIRECT=window.location.origin+'/';
const SP_SCOPES='user-read-playback-state user-modify-playback-state user-read-currently-playing';
let preferredPcApp=localStorage.getItem('agydesk_media_app')||'';
let selectedMediaKey=localStorage.getItem('agydesk_media_sel')||(preferredPcApp?'pc:'+preferredPcApp:'');
function loadJsonLs(k,def){try{return JSON.parse(localStorage.getItem(k)||'')||def;}catch{return def;}}
const mediaThumbCache=loadJsonLs('agydesk_media_thumbs',{});
const mediaAppLastThumb={};
const mediaPlatCache=loadJsonLs('agydesk_media_plats',{});
let mediaShowSetup=false;
let mediaPinned=false;
let mediaHoverTimer=null;
let mediaPollSeq=0;
let mediaHasPolledPc=false;
let mediaState={
  source:'idle',activeKey:'',platform:'idle',platformLabel:'Medya Yok',title:'Aktif medya yok',
  artist:'',thumb:'',playing:false,pct:0,device:'',deviceId:'',isActiveDevice:false,targetApp:'',players:[]
};
let pcMedia={active:null,sessions:[]};
let pcVol={level:null,muted:false,outputs:[]};
let spMedia={connected:false,playing:false,title:'',artist:'',thumb:'',pct:0,device:'',devices:[],shuffle:false,repeat:'none'};

function spConnected(){return !!localStorage.getItem('agydesk_sp_token');}
function b64url(buf){return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}

async function startSpotifyConnect(){
  const inp=$('#spCidIn');
  const cid=(inp?inp.value:localStorage.getItem('agydesk_sp_cid')||'').trim();
  if(!cid)return;
  localStorage.setItem('agydesk_sp_cid',cid);
  const verifier=b64url(crypto.getRandomValues(new Uint8Array(32)));
  localStorage.setItem('agydesk_sp_verifier',verifier);
  const challenge=b64url(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
  const u=new URL('https://accounts.spotify.com/authorize');
  u.searchParams.set('client_id',cid);
  u.searchParams.set('response_type','code');
  u.searchParams.set('redirect_uri',SP_REDIRECT);
  u.searchParams.set('code_challenge_method','S256');
  u.searchParams.set('code_challenge',challenge);
  u.searchParams.set('scope',SP_SCOPES);
  location.href=u.toString();
}

async function handleSpotifyOAuthCallback(){
  const p=new URLSearchParams(location.search);
  const code=p.get('code');
  if(!code)return;
  const cid=localStorage.getItem('agydesk_sp_cid');
  const verifier=localStorage.getItem('agydesk_sp_verifier');
  if(!cid||!verifier)return;
  try{
    const r=await fetch('https://accounts.spotify.com/api/token',{
      method:'POST',
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:cid,grant_type:'authorization_code',code,redirect_uri:SP_REDIRECT,code_verifier:verifier})
    });
    const d=await r.json();
    if(d.access_token){
      localStorage.setItem('agydesk_sp_token',d.access_token);
      if(d.refresh_token)localStorage.setItem('agydesk_sp_refresh',d.refresh_token);
      localStorage.setItem('agydesk_sp_exp',String(Date.now()+(d.expires_in-60)*1000));
      mediaShowSetup=false;
    }
  }catch{}
  history.replaceState({},'',location.pathname);
}

async function ensureSpotifyToken(){
  const tok=localStorage.getItem('agydesk_sp_token');
  if(!tok)return null;
  const exp=Number(localStorage.getItem('agydesk_sp_exp')||0);
  if(Date.now()<exp)return tok;
  const ref=localStorage.getItem('agydesk_sp_refresh');
  const cid=localStorage.getItem('agydesk_sp_cid');
  if(!ref||!cid)return tok;
  try{
    const r=await fetch('https://accounts.spotify.com/api/token',{
      method:'POST',
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:cid,grant_type:'refresh_token',refresh_token:ref})
    });
    const d=await r.json();
    if(d.access_token){
      localStorage.setItem('agydesk_sp_token',d.access_token);
      if(d.refresh_token)localStorage.setItem('agydesk_sp_refresh',d.refresh_token);
      localStorage.setItem('agydesk_sp_exp',String(Date.now()+(d.expires_in-60)*1000));
      return d.access_token;
    }
  }catch{}
  return tok;
}

function disconnectSpotify(){
  ['agydesk_sp_token','agydesk_sp_refresh','agydesk_sp_exp'].forEach(k=>localStorage.removeItem(k));
  spMedia={connected:false,playing:false,title:'',artist:'',thumb:'',pct:0,device:'',devices:[]};
  if(selectedMediaKey.startsWith('sp:')){
    selectedMediaKey='';
    localStorage.removeItem('agydesk_media_sel');
  }
  recomputeMediaState();
  renderMediaUI();
}

async function spApi(url,opts={}){
  const tok=await ensureSpotifyToken();
  if(!tok)return null;
  const r=await fetch(url,{...opts,headers:{...(opts.headers||{}),Authorization:'Bearer '+tok}});
  if(r.status===401){disconnectSpotify();return null;}
  return r;
}

function saveMediaCacheMap(lsKey,obj,maxEntries,maxChars){
  try{
    const keys=Object.keys(obj);
    while(keys.length>maxEntries){delete obj[keys.shift()];}
    let s=JSON.stringify(obj);
    while(maxChars&&s.length>maxChars&&keys.length>1){delete obj[keys.shift()];s=JSON.stringify(obj);}
    if(!maxChars||s.length<=maxChars)localStorage.setItem(lsKey,s);
  }catch{}
}
function cacheMediaThumb(app,title,thumb){
  if(!thumb)return;
  const k=`${app||''}|${title||''}`;
  if(mediaThumbCache[k]!==thumb){
    mediaThumbCache[k]=thumb;
    saveMediaCacheMap('agydesk_media_thumbs',mediaThumbCache,6,260000);
  }
  if(app)mediaAppLastThumb[app]={title:title||'',thumb};
}
function lookupMediaThumb(app,title){
  const k=`${app||''}|${title||''}`;
  if(mediaThumbCache[k])return mediaThumbCache[k];
  const last=app&&mediaAppLastThumb[app];
  if(last&&last.thumb&&(!title||last.title===title))return last.thumb;
  return '';
}
function normalizeSessionPlat(s){
  if(!s)return s;
  const k=`${s.app||''}|${s.title||''}`;
  if(s.platform&&s.platform!=='browser'&&s.platform!=='media'&&s.platform!=='idle'){
    const prev=mediaPlatCache[k];
    if(!prev||prev.platform!==s.platform){
      mediaPlatCache[k]={platform:s.platform,platformLabel:s.platform_label||s.platform};
      saveMediaCacheMap('agydesk_media_plats',mediaPlatCache,20,0);
    }
    return s;
  }
  const hit=s.title&&mediaPlatCache[k];
  if(hit)return{...s,platform:hit.platform,platform_label:hit.platformLabel};
  return s;
}

async function pollPcMedia(){
  const seq=++mediaPollSeq;
  const wantApp=selectedMediaKey.startsWith('pc:')?selectedMediaKey.slice(3):preferredPcApp;
  try{
    const qs=wantApp?`?app=${encodeURIComponent(wantApp)}`:'';
    const r=await fetch('/api/media/status'+qs);
    if(!r.ok)return;
    const d=await r.json();
    if(seq!==mediaPollSeq)return;
    mediaHasPolledPc=true;
    const sessions=(d.sessions||[]).map(normalizeSessionPlat);
    let act=d.active?normalizeSessionPlat(d.active):null;
    if(act){
      if(act.thumbnail)cacheMediaThumb(act.app,act.title,act.thumbnail);
      else act.thumbnail=lookupMediaThumb(act.app,act.title);
    }
    pcMedia={active:act,sessions};
    if(Array.isArray(d.audio_outputs)) pcVol.outputs=d.audio_outputs;
    if(typeof d.volume==='number'&&!mediaVolDragging&&Date.now()>_mediaVolLocalUntil){
      pcVol={level:Math.max(0,Math.min(100,Math.round(d.volume))),muted:!!d.muted,outputs:Array.isArray(d.audio_outputs)?d.audio_outputs:(pcVol.outputs||[])};
    }
  }catch{}
}

async function pollSpotifyConnect(){
  if(!spConnected()){spMedia.connected=false;return;}
  try{
    const r=await spApi('https://api.spotify.com/v1/me/player');
    if(!r)return;
    spMedia.connected=true;
    if(r.status===204){
      const dr=await spApi('https://api.spotify.com/v1/me/player/devices');
      spMedia.devices=dr?((await dr.json()).devices||[]):[];
      spMedia.playing=false;
      spMedia.title='';spMedia.artist='';spMedia.thumb='';spMedia.pct=0;spMedia.posMs=0;spMedia.durMs=0;spMedia.device='';
      return;
    }
    const d=await r.json();
    const dr=await spApi('https://api.spotify.com/v1/me/player/devices');
    const item=d.item||{};
    const posMs=d.progress_ms||0;
    const durMs=item.duration_ms||0;
    spMedia={
      connected:true,
      playing:!!d.is_playing,
      title:item.name||'',
      artist:(item.artists||[]).map(a=>a.name).join(', '),
      thumb:item.album?.images?.[2]?.url||item.album?.images?.[0]?.url||'',
      pct:durMs?Math.round((posMs/durMs)*100):0,
      posMs,
      durMs,
      device:d.device?.name||'Spotify',
      devices:dr?((await dr.json()).devices||[]):[],
      shuffle:!!d.shuffle_state,
      repeat:d.repeat_state==='track'?'track':(d.repeat_state==='context'?'list':'none')
    };
  }catch{}
}

function getUnifiedPlayers(){
  const players=[];
  for(const s of(pcMedia.sessions||[])){
    const actThumb=(pcMedia.active&&pcMedia.active.app===s.app)?pcMedia.active.thumbnail:'';
    const posMs=Number(s.position_ms)||0;
    const durMs=Number(s.duration_ms)||0;
    players.push({
      key:'pc:'+s.app,kind:'pc',app:s.app,deviceId:'',isActiveDevice:false,
      platform:s.platform||'media',platformLabel:s.platform_label||'PC Medya',
      title:s.title||'Bilinmiyor',artist:s.artist||'',
      thumb:actThumb||lookupMediaThumb(s.app,s.title),
      playing:!!s.playing,device:s.platform_label||'PC',
      shuffle:s.shuffle==null?null:!!s.shuffle,
      repeat:s.repeat||null,
      appOutputId:s.app_output_id||'',
      pct:durMs?Math.round((posMs/durMs)*100):0,posMs,durMs
    });
  }
  if(spConnected()){
    const hasPcSp=(pcMedia.sessions||[]).some(s=>s.platform==='spotify');
    const devs=spMedia.devices||[];
    let addedSp=false;
    for(const d of devs){
      if(d.type==='Computer'&&hasPcSp)continue;
      if(!d.is_active&&d.type==='Computer'&&!spMedia.title)continue;
      addedSp=true;
      const devIcon=(d.type==='Tablet'||d.type==='Smartphone')?'📱 ':'💻 ';
      players.push({
        key:'sp:'+d.id,kind:'sp',app:'',deviceId:d.id,isActiveDevice:!!d.is_active,
        platform:'spotify',platformLabel:d.is_active?'Spotify':`Spotify · ${d.name}`,
        title:(d.is_active&&spMedia.title)?spMedia.title:(spMedia.title||d.name),
        artist:d.is_active?(spMedia.artist||d.name):(devIcon+d.name),
        thumb:d.is_active?spMedia.thumb:'',
        playing:!!(d.is_active&&spMedia.playing),
        shuffle:d.is_active?!!spMedia.shuffle:null,
        repeat:d.is_active?(spMedia.repeat||'none'):null,
        device:d.name,pct:d.is_active?spMedia.pct:0,
        posMs:d.is_active?(spMedia.posMs||0):0,
        durMs:d.is_active?(spMedia.durMs||0):0
      });
    }
    if(!addedSp&&!hasPcSp&&spMedia.title){
      players.push({
        key:'sp:default',kind:'sp',app:'',deviceId:'',isActiveDevice:true,
        platform:'spotify',platformLabel:'Spotify Connect',
        title:spMedia.title,artist:spMedia.artist||spMedia.device||'Spotify',
        thumb:spMedia.thumb,playing:spMedia.playing,device:spMedia.device||'Spotify',
        shuffle:!!spMedia.shuffle,repeat:spMedia.repeat||'none',
        pct:spMedia.pct,posMs:spMedia.posMs||0,durMs:spMedia.durMs||0
      });
    }
  }
  return players;
}

function recomputeMediaState(){
  const players=getUnifiedPlayers();
  let sel=selectedMediaKey?players.find(p=>p.key===selectedMediaKey):null;
  if(!sel&&selectedMediaKey&&mediaHasPolledPc){
    if(!selectedMediaKey.startsWith('sp:')||spMedia.connected){
      selectedMediaKey='';
      preferredPcApp='';
      localStorage.removeItem('agydesk_media_sel');
      localStorage.removeItem('agydesk_media_app');
    }
  }
  if(!sel){
    sel=players.find(p=>p.playing)||players[0]||null;
  }
  if(sel){
    mediaState={
      source:sel.kind,activeKey:sel.key,platform:sel.platform,platformLabel:sel.platformLabel,
      title:sel.title,artist:sel.artist||(sel.device||''),thumb:sel.thumb,playing:sel.playing,
      shuffle:sel.shuffle==null?null:!!sel.shuffle,repeat:sel.repeat||null,
      pct:sel.pct||0,posMs:sel.posMs||0,durMs:sel.durMs||0,updatedAt:Date.now(),
      device:sel.device,deviceId:sel.deviceId||'',isActiveDevice:!!sel.isActiveDevice,
      targetApp:sel.app||'',appOutputId:sel.appOutputId||'',players
    };
    return;
  }
  mediaState={
    source:'idle',activeKey:'',platform:'idle',platformLabel:'Medya Yok',title:'Şu an çalan medya yok',
    artist:'Spotify, YouTube veya PC medyası bekleniyor',thumb:'',playing:false,pct:0,posMs:0,durMs:0,updatedAt:Date.now(),
    device:'',deviceId:'',isActiveDevice:false,targetApp:'',players
  };
}

function setSelectedMedia(player){
  selectedMediaKey=player?player.key:'';
  if(selectedMediaKey)localStorage.setItem('agydesk_media_sel',selectedMediaKey);
  else localStorage.removeItem('agydesk_media_sel');
  preferredPcApp=(player&&player.kind==='pc')?player.app:'';
  if(preferredPcApp)localStorage.setItem('agydesk_media_app',preferredPcApp);
  else localStorage.removeItem('agydesk_media_app');
  mediaPollSeq++;
  recomputeMediaState();
  renderMediaUI();
}

async function cycleMediaPlayer(){
  const players=mediaState.players&&mediaState.players.length?mediaState.players:getUnifiedPlayers();
  if(players.length<2)return;
  const curIdx=players.findIndex(p=>p.key===mediaState.activeKey);
  const next=players[(curIdx+1)%players.length];
  setSelectedMedia(next);
  await refreshMediaNow();
}

function toggleMediaSetup(){
  mediaShowSetup=!mediaShowSetup;
  renderMediaPop();
}

async function openMediaApp(){
  const s=mediaState;
  if(!s||s.source==='idle') return;
  closeMediaPop(true);
  try{
    const r=await fetch('/api/media/open',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({app:s.targetApp||'',title:s.title||'',platform:s.platform||''})
    });
    if(!r.ok) toast('Medya uygulaması açılamadı');
  }catch{
    toast('Medya uygulaması açılamadı');
  }
}

async function mediaCmd(action){
  if(mediaState.source==='sp'){
    if(mediaState.deviceId&&!mediaState.isActiveDevice&&action==='playpause'){
      await spApi('https://api.spotify.com/v1/me/player',{
        method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({device_ids:[mediaState.deviceId],play:true})
      });
    }else if(action==='shuffle'){
      const devQ=mediaState.deviceId?`&device_id=${encodeURIComponent(mediaState.deviceId)}`:'';
      await spApi(`https://api.spotify.com/v1/me/player/shuffle?state=${!mediaState.shuffle}${devQ}`,{method:'PUT'});
    }else if(action==='repeat'){
      const nextSp=mediaState.repeat==='none'?'context':(mediaState.repeat==='list'?'track':'off');
      const devQ=mediaState.deviceId?`&device_id=${encodeURIComponent(mediaState.deviceId)}`:'';
      await spApi(`https://api.spotify.com/v1/me/player/repeat?state=${nextSp}${devQ}`,{method:'PUT'});
    }else{
      const devQ=mediaState.deviceId?`?device_id=${encodeURIComponent(mediaState.deviceId)}`:'';
      const ep=action==='playpause'?(mediaState.playing?'pause':'play'):(action==='next'?'next':'previous');
      await spApi(`https://api.spotify.com/v1/me/player/${ep}${devQ}`,{method:action==='playpause'?'PUT':'POST'});
    }
  }else{
    await fetch('/api/media/cmd',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action,app:mediaState.targetApp||''})
    });
  }
  setTimeout(refreshMediaNow,240);
}
async function setAudioOutput(deviceId){
  if(!deviceId) return;
  selectMediaPort(deviceId,false,false);
  try{
    const r=await fetch('/api/media/cmd',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'audio_output',app:deviceId})
    });
    if(!r.ok) toast('Ses çıkışı değiştirilemedi');
  }catch{
    toast('Ses çıkışı değiştirilemedi');
  }
  setTimeout(refreshMediaNow,220);
}
async function setAppAudioOutput(deviceId){
  const app=mediaState.targetApp||'';
  if(mediaState.source!=='pc'||!app) return;
  const devId=deviceId||'';
  try{
    const r=await fetch('/api/media/cmd',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'app_audio_output',app,device_id:devId})
    });
    if(!r.ok){
      const d=await r.json().catch(()=>({}));
      toast(d.error||'Uygulama ses çıkışı değiştirilemedi');
    }else{
      const dev=devId?(pcVol.outputs||[]).find(o=>o.id===devId):null;
      toast(`${mediaState.platformLabel||'Uygulama'} → ${dev?dev.name:'Windows varsayılanı'}`);
    }
  }catch{
    toast('Uygulama ses çıkışı değiştirilemedi');
  }
  setTimeout(refreshMediaNow,260);
}

let _lastRailPlat='';
let _lastRailTip='';
let _mediaPulseTimer=null;
function syncMediaPulse(playing){
  const btn=$('#mediaBtn');
  if(!playing||document.hidden||!btn){
    if(_mediaPulseTimer){clearInterval(_mediaPulseTimer);_mediaPulseTimer=null;}
    if(btn){btn.style.removeProperty('--mp-o');btn.style.removeProperty('--mp-s');}
    return;
  }
  if(_mediaPulseTimer)return;
  const tick=()=>{
    if(document.hidden||!mediaState.playing){syncMediaPulse(false);return;}
    const w=0.5-0.5*Math.cos(((Date.now()%1800)/1800)*Math.PI*2);
    btn.style.setProperty('--mp-o',(1-0.55*w).toFixed(2));
    btn.style.setProperty('--mp-s',(1-0.20*w).toFixed(3));
  };
  tick();
  _mediaPulseTimer=setInterval(tick,67);
}
document.addEventListener('visibilitychange',()=>{if(mediaState.playing)syncMediaPulse(!document.hidden);});
let mediaHideIdle=localStorage.getItem('agydesk_media_hide_idle')==='1';
function toggleMediaHideIdle(){
  mediaHideIdle=!mediaHideIdle;
  persistUiState({agydesk_media_hide_idle:mediaHideIdle?'1':'0'},true);
  if(mediaHideIdle&&mediaState.source==='idle'&&!mediaPinned&&$('#mpop')?.classList.contains('show')){
    closeMediaPop(true);
  }
  renderMediaRail();
  const sp=$('#spop');
  if(sp&&sp.classList.contains('show')) renderSettingsPop();
}
function renderMediaRail(){
  const btn=$('#mediaBtn'); if(!btn)return;
  const isIdle=mediaState.source==='idle';
  const popOpen=!!$('#mpop')?.classList.contains('show');
  const shouldHide=mediaHideIdle&&isIdle&&!mediaPinned&&!popOpen;
  if(btn.style.display!==(shouldHide?'none':'')) btn.style.display=shouldHide?'none':'';
  if(shouldHide){
    syncMediaPulse(false);
    return;
  }
  const plat=mediaState.platform||'idle';
  if(plat!==_lastRailPlat){
    btn.innerHTML=mediaIcon(plat);
    _lastRailPlat=plat;
  }
  const isPlaying=!!mediaState.playing;
  const isActive=!!(mediaPinned||$('#mpop')?.classList.contains('show'));
  if(btn.classList.contains('playing')!==isPlaying) btn.classList.toggle('playing',isPlaying);
  if(btn.classList.contains('active')!==isActive) btn.classList.toggle('active',isActive);
  syncMediaPulse(isPlaying);
  const tip=mediaState.source==='idle'
    ?'AgyPlay (Çalan yok)'
    :`${mediaState.playing?'▶':'❚❚'} ${mediaState.title}${mediaState.artist?' — '+mediaState.artist:''} (${mediaState.platformLabel})`;
  if(tip!==_lastRailTip){
    btn.dataset.tip=tip;
    _lastRailTip=tip;
  }
}

let mediaSeeking=false;
function fmtMediaTime(ms){
  const sec=Math.max(0,Math.floor((Number(ms)||0)/1000));
  const h=Math.floor(sec/3600);
  const m=Math.floor((sec%3600)/60);
  const s=sec%60;
  return h>0?`${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`:`${m}:${String(s).padStart(2,'0')}`;
}
function liveMediaPosMs(){
  const dur=Number(mediaState.durMs)||0;
  let pos=Number(mediaState.posMs)||0;
  if(mediaState.playing&&mediaState.updatedAt){
    pos+=Math.max(0,Date.now()-mediaState.updatedAt);
  }
  if(dur>0&&pos>dur)pos=dur;
  return Math.max(0,Math.round(pos));
}
function parseMediaTime(raw){
  const s=String(raw||'').trim().replace(/[.,; ]+/g,':').replace(/:+/g,':').replace(/^:|:$/g,'');
  if(!s) return null;
  const parts=s.split(':');
  if(parts.length>3||parts.some(p=>!/^\d+$/.test(p))) return null;
  const nums=parts.map(Number);
  let sec=0;
  if(nums.length===1) sec=nums[0];
  else if(nums.length===2) sec=nums[0]*60+nums[1];
  else sec=nums[0]*3600+nums[1]*60+nums[2];
  return Number.isFinite(sec)?Math.max(0,sec*1000):null;
}
function showMediaSeekTip(posMs,durMs){
  const tip=$('#mpopSeekTip'), el=$('#mpopSeek');
  if(!tip||!el||durMs<=0) return;
  const pct=Math.max(0,Math.min(1,posMs/durMs));
  const w=el.clientWidth||1;
  const x=6+pct*Math.max(0,w-12);
  tip.textContent=fmtMediaTime(posMs);
  tip.style.left=Math.max(18,Math.min(w-18,x)).toFixed(1)+'px';
  tip.classList.add('show');
}
function onMediaSeekHover(e){
  if(mediaSeeking) return;
  const el=$('#mpopSeek');
  const dur=Number(mediaState.durMs)||0;
  if(!el||dur<=0) return;
  const rect=el.getBoundingClientRect();
  const usable=Math.max(1,rect.width-12);
  const ratio=Math.max(0,Math.min(1,(e.clientX-rect.left-6)/usable));
  const ms=Math.round((ratio*dur)/1000)*1000;
  showMediaSeekTip(ms,dur);
}
function hideMediaSeekTip(){
  if(mediaSeeking) return;
  const tip=$('#mpopSeekTip');
  if(tip) tip.classList.remove('show');
}
function openMediaTimeEdit(){
  const cur=$('#mpopCurTime');
  const dur=Number(mediaState.durMs)||0;
  if(!cur||dur<=0) return;
  const existing=$('#mpopTimeIn');
  if(existing){ existing.focus(); existing.select(); return; }
  const inp=document.createElement('input');
  inp.id='mpopTimeIn';
  inp.type='text';
  inp.inputMode='numeric';
  inp.className='mpop-time-in';
  inp.value=fmtMediaTime(liveMediaPosMs());
  inp.placeholder='7:33';
  inp.setAttribute('aria-label','Süreye git');
  inp.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.key==='Enter'){ e.preventDefault(); commitMediaTimeEdit(); }
    else if(e.key==='Escape'){ e.preventDefault(); closeMediaTimeEdit(); }
  });
  inp.addEventListener('blur',()=>closeMediaTimeEdit());
  cur.style.display='none';
  cur.parentNode.insertBefore(inp,cur);
  inp.focus();
  inp.select();
}
function closeMediaTimeEdit(){
  const inp=$('#mpopTimeIn');
  if(inp) inp.remove();
  const cur=$('#mpopCurTime');
  if(cur) cur.style.display='';
}
function commitMediaTimeEdit(){
  const inp=$('#mpopTimeIn');
  if(!inp) return;
  const raw=inp.value.trim();
  if(!raw){ closeMediaTimeEdit(); return; }
  const parsed=parseMediaTime(raw);
  if(parsed===null){
    inp.classList.remove('err');
    void inp.offsetWidth;
    inp.classList.add('err');
    inp.focus();
    inp.select();
    return;
  }
  const dur=Number(mediaState.durMs)||0;
  const target=dur>0?Math.min(dur,parsed):parsed;
  closeMediaTimeEdit();
  mediaSeek(target);
}
function onMediaSeekInput(val){
  mediaSeeking=true;
  const pos=Number(val)||0;
  const dur=Number(mediaState.durMs)||1;
  const pct=Math.max(0,Math.min(100,(pos/dur)*100));
  const el=$('#mpopSeek'), cur=$('#mpopCurTime');
  if(el) el.style.setProperty('--p',pct.toFixed(1)+'%');
  if(cur) cur.textContent=fmtMediaTime(pos);
  showMediaSeekTip(pos,dur);
}
async function mediaSeek(val){
  const dur=Number(mediaState.durMs)||0;
  const raw=Math.max(0,Math.round(Number(val)||0));
  const pos=dur>0?Math.min(dur,raw):raw;
  mediaSeeking=false;
  hideMediaSeekTip();
  mediaState.posMs=pos;
  mediaState.updatedAt=Date.now();
  const el=$('#mpopSeek'), cur=$('#mpopCurTime');
  const pct=dur>0?Math.max(0,Math.min(100,(pos/dur)*100)):0;
  if(el){ el.value=pos; el.style.setProperty('--p',pct.toFixed(1)+'%'); }
  if(cur) cur.textContent=fmtMediaTime(pos);
  if(mediaState.source==='sp'){
    const devQ=mediaState.deviceId?`&device_id=${encodeURIComponent(mediaState.deviceId)}`:'';
    await spApi(`https://api.spotify.com/v1/me/player/seek?position_ms=${pos}${devQ}`,{method:'PUT'});
  }else if(mediaState.source==='pc'){
    await fetch('/api/media/cmd',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'seek',position_ms:pos,app:mediaState.targetApp||''})
    });
  }
  setTimeout(refreshMediaNow,320);
}
setInterval(()=>{
  if(mediaSeeking||$('#mpopTimeIn')||!$('#mpop')?.classList.contains('show'))return;
  const dur=Number(mediaState.durMs)||0;
  if(dur<=0)return;
  const pos=liveMediaPosMs();
  const pct=Math.max(0,Math.min(100,(pos/dur)*100));
  const el=$('#mpopSeek'), cur=$('#mpopCurTime');
  if(el){ el.value=pos; el.style.setProperty('--p',pct.toFixed(1)+'%'); }
  if(cur) cur.textContent=fmtMediaTime(pos);
},1000);

let mediaVolDragging=false;
let _mediaVolLocalUntil=0;
let _mediaVolSendTimer=null;
let _mediaVolPending=null;
let _mediaVolReqSeq=0;
let mediaPortByApp=(()=>{try{return JSON.parse(localStorage.getItem('agydesk_media_ports')||'{}')||{};}catch{return {};}})();

function mediaPortKey(){
  return mediaState.activeKey||mediaState.targetApp||mediaState.platform||'default';
}
function activeOutPort(){
  const outs=pcVol.outputs||[];
  if(!outs.length) return null;
  if(mediaState.appOutputId){
    const appHit=outs.find(o=>o.id===mediaState.appOutputId);
    if(appHit) return appHit;
  }
  const saved=mediaPortByApp[mediaPortKey()];
  if(saved){
    const hit=outs.find(o=>o.id===saved);
    if(hit) return hit;
  }
  return outs.find(o=>o.is_default)||outs[0];
}
function activeOutPortId(){
  return activeOutPort()?.id||'';
}
function activeVolState(){
  const p=activeOutPort();
  if(p&&typeof p.volume==='number'){
    return {level:Math.max(0,Math.min(100,Math.round(p.volume))),muted:!!p.muted,name:p.name,is_default:!!p.is_default,id:p.id};
  }
  return {level:typeof pcVol.level==='number'?pcVol.level:null,muted:!!pcVol.muted,name:'PC Sesi',is_default:true,id:''};
}
function patchPortVolState(deviceId,lvl,muted){
  const outs=Array.isArray(pcVol.outputs)?pcVol.outputs.slice():[];
  const targetId=deviceId||activeOutPortId();
  let matchedDefault=false;
  for(let i=0;i<outs.length;i++){
    if((targetId&&outs[i].id===targetId)||(!targetId&&outs[i].is_default)){
      outs[i]={...outs[i],volume:lvl,muted:!!muted};
      if(outs[i].is_default) matchedDefault=true;
    }
  }
  pcVol={...pcVol,outputs:outs};
  if(matchedDefault||!targetId){
    pcVol.level=lvl;
    pcVol.muted=!!muted;
  }
}
function selectMediaPort(deviceId,rerender=true,routeApp=true){
  if(!deviceId) return;
  const dev=(pcVol.outputs||[]).find(o=>o.id===deviceId);
  const isDef=Boolean(dev&&dev.is_default);
  if(isDef) delete mediaPortByApp[mediaPortKey()];
  else mediaPortByApp[mediaPortKey()]=deviceId;
  try{localStorage.setItem('agydesk_media_ports',JSON.stringify(mediaPortByApp));}catch{}
  if(routeApp&&mediaState.source==='pc'&&mediaState.targetApp){
    mediaState.appOutputId=isDef?'':deviceId;
    setAppAudioOutput(isDef?'':deviceId);
  }
  syncMediaVolDom();
  if(rerender){
    _lastMediaPopSig='';
    renderMediaPop();
  }
}

function mediaVolIcon(level,muted){
  if(muted||level===0) return MEDIA_CTRL_SVG.volMute;
  if(level!==null&&level<50) return MEDIA_CTRL_SVG.volLow;
  return MEDIA_CTRL_SVG.volHigh;
}
function syncMediaVolDom(){
  const sl=$('#mpopVol'), pct=$('#mpopVolPct'), btn=$('#mpopVolBtn'), wrap=$('#mpopVolWrap');
  if(!sl&&!pct&&!btn) return;
  const v=activeVolState();
  const known=typeof v.level==='number';
  const lvl=known?v.level:0;
  const muted=!!v.muted;
  const eff=muted?0:lvl;
  if(wrap) wrap.title=`${v.name||'PC Sesi'} · Fare tekerleği ile ayarla`;
  if(sl){
    sl.value=String(lvl);
    sl.style.setProperty('--p',eff+'%');
    sl.classList.toggle('muted',muted);
  }
  if(pct) pct.textContent=known?String(lvl):'—';
  if(btn){
    btn.classList.toggle('muted',muted||lvl===0);
    btn.title=muted?'Sesi aç':'Sesi kapat';
    btn.innerHTML=mediaVolIcon(known?lvl:50,muted);
  }
}
async function flushMediaVol(){
  if(_mediaVolSendTimer){clearTimeout(_mediaVolSendTimer);_mediaVolSendTimer=null;}
  const payload=_mediaVolPending;
  _mediaVolPending=null;
  if(!payload) return;
  const seq=++_mediaVolReqSeq;
  try{
    const r=await fetch('/api/media/volume',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(payload)
    });
    if(!r.ok) return;
    const d=await r.json();
    if(seq===_mediaVolReqSeq&&!mediaVolDragging&&!_mediaVolPending&&typeof d.volume==='number'){
      const lvl=Math.max(0,Math.min(100,Math.round(d.volume)));
      patchPortVolState(d.device_id||payload.device_id||'',lvl,!!d.muted);
      syncMediaVolDom();
    }
  }catch{}
}
function queueMediaVol(payload,immediate=false){
  const devId=activeOutPortId();
  _mediaVolPending=devId?{...payload,device_id:devId}:payload;
  if(immediate){
    flushMediaVol();
    return;
  }
  if(!_mediaVolSendTimer){
    _mediaVolSendTimer=setTimeout(flushMediaVol,55);
  }
}
function onMediaVolInput(val){
  mediaVolDragging=true;
  const v=Math.max(0,Math.min(100,Math.round(Number(val)||0)));
  const cur=activeVolState();
  patchPortVolState(cur.id,v,v>0?false:cur.muted);
  _mediaVolLocalUntil=Date.now()+800;
  syncMediaVolDom();
  queueMediaVol({volume:v},false);
}
function commitMediaVol(val){
  mediaVolDragging=false;
  const v=Math.max(0,Math.min(100,Math.round(Number(val)||0)));
  const cur=activeVolState();
  patchPortVolState(cur.id,v,v>0?false:cur.muted);
  _mediaVolLocalUntil=Date.now()+800;
  syncMediaVolDom();
  queueMediaVol({volume:v},true);
}
function toggleMediaMute(){
  const cur=activeVolState();
  patchPortVolState(cur.id,cur.level,!cur.muted);
  _mediaVolLocalUntil=Date.now()+800;
  syncMediaVolDom();
  queueMediaVol({toggle_mute:true},true);
}
function onMediaVolWheel(e){
  if(!e||!e.deltaY) return;
  e.preventDefault();
  e.stopPropagation();
  const cur=activeVolState();
  const base=typeof cur.level==='number'?cur.level:50;
  const step=e.deltaY<0?2:-2;
  const next=Math.max(0,Math.min(100,base+step));
  patchPortVolState(cur.id,next,next>0?false:cur.muted);
  _mediaVolLocalUntil=Date.now()+800;
  syncMediaVolDom();
  queueMediaVol({volume:next},false);
}

let _lastMediaPopSig='';
function renderMediaPop(){
  const pop=$('#mpop'); if(!pop)return;
  if((mediaSeeking||mediaVolDragging)&&pop.classList.contains('show'))return;
  const activeEl=document.activeElement;
  if(activeEl&&(activeEl.id==='spCidIn'||activeEl.id==='mpopTimeIn')&&pop.classList.contains('show'))return;

  const hasSp=spConnected();
  const s=mediaState;
  const players=s.players||[];
  const dur=Number(s.durMs)||0;
  const pos=dur>0?liveMediaPosMs():0;
  const pct=dur>0?Math.max(0,Math.min(100,(pos/dur)*100)):(s.pct||0);
  const outs=pcVol.outputs||[];
  const selPort=activeOutPort();
  const selPortId=selPort?selPort.id:'';
  const outSig=outs.map(o=>`${o.id}:${o.is_default?1:0}:${o.volume??''}`).join(',')+'@'+selPortId;
  const sig=[s.activeKey,s.platform,s.title,s.artist,s.thumb?s.thumb.slice(0,48):'',s.playing?1:0,s.shuffle?1:0,s.repeat||'',dur>0?dur:0,players.length,mediaShowSetup?1:0,hasSp?1:0,outSig].join('|');
  if(sig===_lastMediaPopSig&&pop.firstElementChild){
    const el=$('#mpopSeek'), cur=$('#mpopCurTime');
    if(el){ el.value=pos; el.style.setProperty('--p',pct.toFixed(1)+'%'); }
    if(cur) cur.textContent=fmtMediaTime(pos);
    if(!mediaVolDragging&&Date.now()>_mediaVolLocalUntil) syncMediaVolDom();
    return;
  }
  _lastMediaPopSig=sig;

  const multi=players.length>1;
  const curIdx=players.findIndex(p=>p.key===s.activeKey);
  const nextPl=multi?players[(curIdx+1)%players.length]:null;
  const nextTip=nextPl
    ?`Sonraki oynatıcı: ${nextPl.platformLabel} (${((curIdx+1)%players.length)+1}/${players.length})`
    :'Başka aktif medya oynatıcı yok';
  const artHtml=s.thumb?`<img src="${escAttr(s.thumb)}" alt="">`:mediaIcon(s.platform);

  const seekHtml=dur>0?`
    <div class="mpop-seek-wrap">
      <div id="mpopSeekTip" class="mpop-seek-tip" aria-hidden="true"></div>
      <input type="range" id="mpopSeek" class="mpop-seek" min="0" max="${dur}" step="1000" value="${pos}" style="--p:${pct.toFixed(1)}%" onmousemove="onMediaSeekHover(event)" onmouseleave="hideMediaSeekTip()" oninput="onMediaSeekInput(this.value)" onchange="mediaSeek(this.value)" aria-label="Medya zaman çubuğu">
      <div class="mpop-times"><span id="mpopCurTime" class="mpop-curtime" onclick="openMediaTimeEdit()" title="Süreye gitmek için tıkla (örn. 7:33)">${fmtMediaTime(pos)}</span><span>${fmtMediaTime(dur)}</span></div>
    </div>`:(s.source==='sp'&&s.pct>0?`<div class="mpop-bar"><i style="width:${s.pct}%"></i></div>`:'');

  const savedCid=escAttr(localStorage.getItem('agydesk_sp_cid')||'');
  const setupHtml=mediaShowSetup?`
    <div class="mpop-setup">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <b style="color:var(--txt);font-size:11.5px">Spotify Connect (PC + Tablet)</b>
        ${hasSp?'<button class="mpop-btn" onclick="disconnectSpotify()">Bağlantıyı Kes</button>':''}
      </div>
      ${hasSp?'<span style="color:var(--ok)">✓ Spotify hesabı bağlı (oynatıcılar › ile döner)</span>':`
        <span>1. <b>developer.spotify.com/dashboard</b> → Create app → Redirect URI:</span>
        <code>${escAttr(SP_REDIRECT)}</code>
        <input id="spCidIn" value="${savedCid}" placeholder="Spotify Client ID yapıştır">
        <button class="mpop-btn on" style="text-align:center" onclick="startSpotifyConnect()">Spotify'a Bağlan</button>
      `}
    </div>`:'';

  const av=activeVolState();
  const volKnown=typeof av.level==='number';
  const volVal=volKnown?av.level:0;
  const volMuted=!!av.muted;
  const volEff=volMuted?0:volVal;
  const volHtml=`
    <div class="mpop-vol" id="mpopVolWrap" title="${escAttr((av.name||'PC Sesi')+' · Fare tekerleği ile ayarla')}">
      <button type="button" id="mpopVolBtn" class="mpop-vbtn ${volMuted||volVal===0?'muted':''}" onclick="toggleMediaMute()" title="${volMuted?'Sesi aç':'Sesi kapat'}">${mediaVolIcon(volKnown?volVal:50,volMuted)}</button>
      <input type="range" id="mpopVol" class="mpop-seek mpop-vslider ${volMuted?'muted':''}" min="0" max="100" step="1" value="${volVal}" style="--p:${volEff}%" oninput="onMediaVolInput(this.value)" onchange="commitMediaVol(this.value)" aria-label="Port Sesi">
      <span id="mpopVolPct" class="mpop-vpct">${volKnown?volVal:'—'}</span>
    </div>`;

  const outHtml=outs.length?`
    <div class="mpop-out" title="Bu medya için ses çıkış portu seç">
      <span class="mpop-out-lbl">Çıkış</span>
      <select class="mpop-out-sel" onchange="selectMediaPort(this.value)" aria-label="Ses çıkış portu">
        ${outs.map(o=>`<option value="${escAttr(o.id)}" ${o.id===selPortId?'selected':''}>${escHtml(o.name)}${typeof o.volume==='number'?` · %${o.volume}`:''}</option>`).join('')}
      </select>
      ${selPort&&!selPort.is_default?`<button type="button" class="mpop-out-def" onclick="setAudioOutput('${escAttr(selPort.id)}')" title="Bu portu Windows varsayılan ses çıkışı yap">Varsayılan</button>`:`<span class="mpop-out-badge" title="Windows varsayılan ses çıkışı">✓ Varsayılan</span>`}
    </div>`:'';
  const repMode=s.repeat||'none';
  const repOn=repMode==='list'||repMode==='track';
  const repTip=repMode==='track'?'Tekrar: Tek parça (Kapatmak için tıkla)':(repMode==='list'?'Tekrar: Liste (Tek parça için tıkla)':'Tekrar çalma: Kapalı');
  const repIcon=repMode==='track'?MEDIA_CTRL_SVG.repeatOne:MEDIA_CTRL_SVG.repeat;

  pop.innerHTML=`
    <div class="mpop-head">
      <span class="mpop-plat">${mediaIcon(s.platform)}<span>${escAttr(s.platformLabel)}</span></span>
      <div class="mpop-actions">
        <button class="mpop-sbtn ${mediaShowSetup?'on':''}" onclick="toggleMediaSetup()" title="Spotify Connect (Tablet & PC) ayarları">${MEDIA_CTRL_SVG.gear}</button>
        <button class="mpop-next" onclick="cycleMediaPlayer()" ${multi?'':'disabled'} title="${escAttr(nextTip)}">${MEDIA_CTRL_SVG.chevron}</button>
      </div>
    </div>
    <div class="mpop-card ${s.source!=='idle'?'clickable':''}">
      <div class="mpop-info" ${s.source!=='idle'?`onclick="openMediaApp()" title="${escAttr((s.platformLabel||'Medya')+' uygulamasını aç')}"`:''}>
        <div class="mpop-title">${escAttr(s.title)}</div>
        <div class="mpop-artist">${escAttr(s.artist||'')}</div>
      </div>
      <div class="mpop-art" ${s.source!=='idle'?`onclick="openMediaApp()" title="${escAttr((s.platformLabel||'Medya')+' uygulamasını aç')}"`:''}>${artHtml}</div>
    </div>
    ${seekHtml}
    <div class="mpop-ctrls">
      <button class="mpop-cbtn sub ${s.shuffle?'on':''}" onclick="mediaCmd('shuffle')" title="${s.shuffle?'Karışık çalma: Açık':'Karışık çalma: Kapalı'}">${MEDIA_CTRL_SVG.shuffle}</button>
      <button class="mpop-cbtn" onclick="mediaCmd('prev')" title="Önceki parça">${MEDIA_CTRL_SVG.prev}</button>
      <button class="mpop-cbtn main" onclick="mediaCmd('playpause')" title="Oynat / Duraklat">${s.playing?MEDIA_CTRL_SVG.pause:MEDIA_CTRL_SVG.play}</button>
      <button class="mpop-cbtn" onclick="mediaCmd('next')" title="Sonraki parça">${MEDIA_CTRL_SVG.next}</button>
      <button class="mpop-cbtn sub ${repOn?'on':''}" onclick="mediaCmd('repeat')" title="${escAttr(repTip)}">${repIcon}</button>
    </div>
    ${volHtml}
    ${outHtml}
    ${setupHtml}
  `;
}

function positionRailPop(pop,anchor){
  if(!pop||!anchor) return;
  const r=anchor.getBoundingClientRect();
  if(!r.width&&!r.height) return;
  const popW=pop.offsetWidth||308;
  const popH=pop.offsetHeight||220;
  const left=Math.max(8,Math.min(Math.round(r.right+8),window.innerWidth-popW-8));
  const btnCenter=r.top+r.height/2;
  const top=Math.max(8,Math.min(Math.round(btnCenter-popH/2),window.innerHeight-popH-8));
  pop.style.left=left+'px';
  pop.style.top=top+'px';
  pop.style.bottom='auto';
}
function syncOpenRailPops(){
  const mpop=$('#mpop');
  if(mpop?.classList.contains('show')) positionRailPop(mpop,$('#mediaBtn'));
  const ppop=$('#ppop');
  if(ppop?.classList.contains('show')) positionRailPop(ppop,$('#railPomo'));
}

function renderMediaUI(){
  renderMediaRail();
  const pop=$('#mpop');
  if(pop?.classList.contains('show')){
    renderMediaPop();
    positionRailPop(pop,$('#mediaBtn'));
  }
}

let _mediaRefreshInFlight=null;
async function refreshMediaNow(){
  if(_mediaRefreshInFlight) return _mediaRefreshInFlight;
  _mediaRefreshInFlight=(async()=>{
    try{
      await Promise.all([pollPcMedia(),pollSpotifyConnect()]);
      recomputeMediaState();
      renderMediaUI();
    }finally{
      _mediaRefreshInFlight=null;
    }
  })();
  return _mediaRefreshInFlight;
}

let _mediaVolPollTimer=null;
let _mediaVolPollInFlight=false;
async function pollPcVolumeFast(){
  if(_mediaVolPollInFlight||mediaVolDragging||_mediaVolPending||Date.now()<_mediaVolLocalUntil) return;
  _mediaVolPollInFlight=true;
  try{
    const devId=activeOutPortId();
    const r=await fetch('/api/media/volume',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(devId?{device_id:devId}:{})});
    if(!r.ok) return;
    const d=await r.json();
    if(!mediaVolDragging&&!_mediaVolPending&&Date.now()>_mediaVolLocalUntil&&typeof d.volume==='number'){
      const lvl=Math.max(0,Math.min(100,Math.round(d.volume)));
      const muted=!!d.muted;
      const cur=activeVolState();
      patchPortVolState(d.device_id||devId,lvl,muted);
      if(lvl!==cur.level||muted!==cur.muted){
        syncMediaVolDom();
      }
    }
  }catch{}finally{
    _mediaVolPollInFlight=false;
  }
}
function stopMediaVolPoll(){
  if(_mediaVolPollTimer){clearInterval(_mediaVolPollTimer);_mediaVolPollTimer=null;}
}
function startMediaVolPoll(){
  if(_mediaVolPollTimer) return;
  pollPcVolumeFast();
  _mediaVolPollTimer=setInterval(()=>{
    const pop=$('#mpop');
    if(document.hidden||!pop||!pop.classList.contains('show')){
      stopMediaVolPoll();
      return;
    }
    pollPcVolumeFast();
  },160);
}

function openMediaPop(pin=false){
  const pop=$('#mpop'); if(!pop)return;
  $('#upop')?.classList.remove('show');
  $('#tpop')?.classList.remove('show');
  $('#fpop')?.classList.remove('show');
  $('#ppop')?.classList.remove('show');
  if(pin)mediaPinned=true;
  renderMediaPop();
  pop.classList.add('show');
  positionRailPop(pop,$('#mediaBtn'));
  renderMediaRail();
  startMediaVolPoll();
}

function closeMediaPop(force=false){
  if(force)mediaPinned=false;
  if(!force&&mediaPinned)return;
  $('#mpop')?.classList.remove('show');
  stopMediaVolPoll();
  renderMediaRail();
}

function initMediaHub(){
  const btn=$('#mediaBtn'), pop=$('#mpop');
  if(!btn||!pop)return;
  renderMediaRail();
  handleSpotifyOAuthCallback().then(()=>refreshMediaNow());

  btn.addEventListener('mouseenter',()=>{
    clearTimeout(mediaHoverTimer);
    openMediaPop(false);
    refreshMediaNow();
  });
  btn.addEventListener('mouseleave',()=>{
    mediaHoverTimer=setTimeout(()=>closeMediaPop(false),240);
  });
  pop.addEventListener('mouseenter',()=>clearTimeout(mediaHoverTimer));
  pop.addEventListener('mouseleave',()=>{
    mediaHoverTimer=setTimeout(()=>closeMediaPop(false),240);
  });
  btn.addEventListener('click',e=>{
    e.stopPropagation();
    clearTimeout(mediaHoverTimer);
    if(mediaPinned&&pop.classList.contains('show'))closeMediaPop(true);
    else{openMediaPop(true);refreshMediaNow();}
  });
  pop.addEventListener('click',e=>e.stopPropagation());
  pop.addEventListener('wheel',e=>{
    if(e.target.closest('#mpopVolWrap')||pop.scrollHeight<=pop.clientHeight+2){
      onMediaVolWheel(e);
    }
  },{passive:false});
  btn.addEventListener('wheel',e=>{
    if(!pop.classList.contains('show')) openMediaPop(false);
    onMediaVolWheel(e);
  },{passive:false});
  document.addEventListener('click',e=>{
    if(!e.target.closest('#mpop')&&!e.target.closest('#mediaBtn'))closeMediaPop(true);
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&pop.classList.contains('show'))closeMediaPop(true);
    if((e.key==='AudioVolumeUp'||e.key==='AudioVolumeDown'||e.key==='AudioVolumeMute')&&pop.classList.contains('show')){
      setTimeout(pollPcVolumeFast,25);
    }
  });
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden){
      refreshMediaNow();
      scheduleMediaPoll();
      if(pop.classList.contains('show')) startMediaVolPoll();
    }else{
      stopMediaVolPoll();
    }
  });
  let _mediaPollTimer=null;
  function scheduleMediaPoll(){
    if(_mediaPollTimer) clearTimeout(_mediaPollTimer);
    if(document.hidden) return;
    const ms=pop.classList.contains('show')?2500:(mediaState.playing?5000:8000);
    _mediaPollTimer=setTimeout(async()=>{
      if(!document.hidden) await refreshMediaNow();
      scheduleMediaPoll();
    },ms);
  }
  scheduleMediaPoll();
}

function renderPomoPop(){
  const pop=$('#ppop'); if(!pop) return;
  const p=GCAL.pomo;
  const mm=gcalPad(Math.floor(p.sec/60)), ss=gcalPad(p.sec%60);
  const pct=Math.round((p.sec/Math.max(1,p.total))*100);
  const pomoLabel=gcalGetPomoLabel();
  const mins=Math.round(p.total/60), isBreak=/mola/i.test(p.mode||'');
  const statusTxt=p.running?'Odak aktif':(p.sec<p.total?'Duraklatıldı':'Hazır');
  pop.innerHTML=`
    <div class="ppop-head">
      <span class="ppop-badge">⏱ <span id="ppopMode">${escAttr(p.mode||'Odak')}</span></span>
      <button type="button" class="ppop-cal" onclick="closePomoPop();openPage('cal');gcalSetView('day')" title="AgyCal Günlük Görünümünü Aç">▦ AgyCal</button>
    </div>
    <div class="ppop-body">
      <div class="ppop-ring" id="ppopRing" style="--pp:${pct}" onpointerdown="gcalPomoDialDown(event,this)" title="Halkadan sürükleyerek süreyi ayarla">
        <span class="ppop-knob"></span>
        <span class="ppop-ring-txt" id="ppopTime">${mm}:${ss}</span>
      </div>
      <div class="ppop-info">
        <div class="ppop-task" title="${escAttr(pomoLabel)}">
          <span>🎯 ${escAttr(pomoLabel)}</span>
          ${p.customTitle?`<button type="button" class="gcal-icbtn" title="Aktif kasaya dön" onclick="gcalClearPomoCustom()" style="font-size:11px;padding:0 5px">↺</button>`:''}
        </div>
        <div class="ppop-stat" id="ppopStatus">${statusTxt}</div>
      </div>
    </div>
    <div class="ppop-acts">
      <button type="button" class="ppop-btn pri ${p.running?'on':''}" id="ppopToggleBtn" onclick="gcalPomoToggle()">${p.running?'⏸ Duraklat':'▶ Başlat'}</button>
      <button type="button" class="ppop-btn" onclick="gcalPomoRestartCurrent()" title="Mevcut süreyi başa al">↺ Sıfırla</button>
    </div>
    <div class="ppop-presets">
      <button type="button" class="ppop-chip ${!isBreak&&mins===25?'on':''}" onclick="gcalPomoReset(25,'25 dk Odak')">25 dk</button>
      <button type="button" class="ppop-chip ${!isBreak&&mins===50?'on':''}" onclick="gcalPomoReset(50,'50 dk Derin')">50 dk</button>
      <button type="button" class="ppop-chip ${!isBreak&&mins===90?'on':''}" onclick="gcalPomoReset(90,'90 dk Blok')">90 dk</button>
      <button type="button" class="ppop-chip ${isBreak&&mins===5?'on':''}" onclick="gcalPomoReset(5,'5 dk Mola')">Mola</button>
    </div>
  `;
}
function openPomoPop(){
  const pop=$('#ppop'); if(!pop) return;
  $('#upop')?.classList.remove('show');
  $('#tpop')?.classList.remove('show');
  $('#fpop')?.classList.remove('show');
  closeMediaPop(true);
  renderPomoPop();
  pop.classList.add('show');
  positionRailPop(pop,$('#railPomo'));
}
function closePomoPop(){
  $('#ppop')?.classList.remove('show');
}
function togglePomoPop(e){
  e?.stopPropagation();
  const pop=$('#ppop'); if(!pop) return;
  if(pop.classList.contains('show')) closePomoPop();
  else openPomoPop();
}
function initPomoPop(){
  const pop=$('#ppop'); if(!pop) return;
  pop.addEventListener('click',e=>e.stopPropagation());
  document.addEventListener('click',e=>{
    if(!e.target.closest('#ppop')&&!e.target.closest('#railPomo')&&!e.target.closest('#topPomo')) closePomoPop();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&pop.classList.contains('show')) closePomoPop();
  });
  window.addEventListener('resize',syncOpenRailPops);
}

async function hydrateUiState(){
  try{
    const r=await fetch('/api/ui_state');
    if(!r.ok){ _uiStateHydrated=true; flushUiStateRemote(false); return; }
    const srv=await r.json();
    if(!srv||typeof srv!=='object'){ _uiStateHydrated=true; flushUiStateRemote(false); return; }
    const srvKeys=Object.keys(srv);
    if(!srvKeys.length){
      _uiStateHydrated=true;
      if(Object.keys(_initialLocalSeed).length) persistUiState(_initialLocalSeed,true);
      else flushUiStateRemote(false);
      return;
    }
    const missingSeed={};
    Object.entries(_initialLocalSeed).forEach(([k,v])=>{
      if(!(k in srv)&&v!==null&&v!==undefined) missingSeed[k]=v;
    });
    UI_SYNC_KEYS.forEach(k=>{
      if(k===CLOSED_WINS_KEY&&_closedWinsDirty) return;
      if(k===TAB_GROUPS_KEY&&_tabGroupsDirty) return;
      if(typeof srv[k]==='string') localStorage.setItem(k,srv[k]);
    });
    let _hasWinTheme=false; try{ _hasWinTheme=!!sessionStorage.getItem('agydesk_win_theme'); }catch(e){}
    if(typeof srv.agydesk_theme_alts==='string'){
      try{
        const parsed=JSON.parse(srv.agydesk_theme_alts);
        if(parsed&&typeof parsed==='object'){
          THEME_CARDS.forEach(c=>{ if(c.alt&&(parsed[c.key]===c.primary||parsed[c.key]===c.alt)) themeCardChoices[c.key]=parsed[c.key]; });
        }
      }catch(e){}
    }
    if(typeof srv.agydesk_theme==='string'&&!_hasWinTheme){
      applyTheme(srv.agydesk_theme,false);
    }
    let textChanged=false;
    if(typeof srv.agydesk_font==='string'&&srv.agydesk_font!==curFont){ curFont=srv.agydesk_font; textChanged=true; }
    if(typeof srv.agydesk_tz==='string'){
      const tz=parseFloat(srv.agydesk_tz);
      if(Number.isFinite(tz)&&tz!==curTz){ curTz=tz; textChanged=true; }
    }
    if(typeof srv.agydesk_fullw==='string'){
      const fw=srv.agydesk_fullw==='1';
      if(fw!==fullW){ fullW=fw; textChanged=true; }
    }
    if(textChanged) applyTextPrefs(false);
    if(typeof srv.agydesk_kview==='string') kasaViewMode=srv.agydesk_kview==='list'?'list':'grid';
    if(typeof srv.agydesk_effort==='string'&&EFFORTS.some(e=>e.id===srv.agydesk_effort)){ curEffort=srv.agydesk_effort; syncEffortSelects(); }
    if(typeof srv.agydesk_clock_fmt==='string'&&CLOCK_FMTS.includes(srv.agydesk_clock_fmt)){ clockFmt=srv.agydesk_clock_fmt; _lastClockHtml=''; updateAppClock(); }
    if(typeof srv.agydesk_bat_thresh==='string'){ const bt=Number(srv.agydesk_bat_thresh); if(BAT_THRESHS.includes(bt)){ batteryFullThreshold=bt; _lastBatKey=''; } }
    if(typeof srv.agydesk_bat_mode==='string'&&BAT_MODES.includes(srv.agydesk_bat_mode)){ batteryVisMode=srv.agydesk_bat_mode; _lastBatKey=''; renderAppBattery(_lastBatData); }
    if(typeof srv.agydesk_media_hide_idle==='string'){ mediaHideIdle=srv.agydesk_media_hide_idle==='1'; renderMediaRail(); }
    if(typeof srv[NOTE_SCROLL_KEY]==='string'){
      try{
        const sc=JSON.parse(srv[NOTE_SCROLL_KEY]);
        if(sc&&typeof sc==='object') Object.assign(noteScrollMap,sc);
      }catch(e){}
    }
    if(typeof srv.agydesk_rail==='string'){
      try{
        const saved=JSON.parse(srv.agydesk_rail);
        if(Array.isArray(saved)) applyRailOrder(saved);
      }catch(e){}
    }
    if(typeof srv[AI_META_KEY]==='string'){
      try{
        const am=JSON.parse(srv[AI_META_KEY]);
        if(am&&typeof am==='object'){
          if(am.lastActive) aiMeta.lastActive=am.lastActive;
          if(am.items&&typeof am.items==='object') aiMeta.items={...aiMeta.items,...am.items};
        }
      }catch(e){}
    }
    if(typeof srv[AI_DRAWER_KEY]==='string'){
      aiDrawerOpen=srv[AI_DRAWER_KEY]==='1';
    }
    if(typeof srv[CLOSED_TABS_KEY]==='string'&&!CLOSED_TABS.length){
      try{
        const ct=JSON.parse(srv[CLOSED_TABS_KEY]);
        if(Array.isArray(ct)){
          ct.forEach(x=>{
            if(x&&x.id&&!String(x.id).startsWith('blank:')&&x.id!=='kasalar') CLOSED_TABS.push(x);
          });
        }
      }catch(e){}
    }
    if(_bootNeedServerGroups&&!_tabGroupsDirty){
      _bootNeedServerGroups=false;
      let srvGroups=[];
      let srvExtras=[];
      if(typeof srv[TAB_GROUPS_KEY]==='string'){
        try{ const p=JSON.parse(srv[TAB_GROUPS_KEY]); if(Array.isArray(p)) srvGroups=p; }catch(e){}
      }else if(typeof srv[CLOSED_WINS_KEY]==='string'){
        try{
          const lst=JSON.parse(srv[CLOSED_WINS_KEY]);
          if(Array.isArray(lst)&&lst[0]&&lst[0].p&&Array.isArray(lst[0].p.openTabs)){
            srvExtras=lst[0].p.openTabs.filter(t=>isPersistableGroupTab(t,false));
          }
        }catch(e){}
      }
      if(srvGroups.length||srvExtras.length){
        mergeExtraTabsIntoSavedStore(srvGroups,srvExtras);
        renderTabs();
      }
    }else if(String(active).startsWith('note:')&&$('#doc')){
      restoreMainScroll(active);
    }
    _uiStateHydrated=true;
    if(Object.keys(missingSeed).length) persistUiState(missingSeed,true);
    else flushUiStateRemote(false);
  }catch(e){
    _uiStateHydrated=true;
    flushUiStateRemote(false);
  }
}

async function refreshActiveNote(id=active){
  if(!id||!String(id).startsWith('note:')){ location.reload(); return; }
  if(typeof saveMainScroll==='function') saveMainScroll(id);
  delete noteCache[id];
  if(typeof noteDomCache!=='undefined') noteDomCache.delete(id);
  await loadVault();
  if(active===id) await renderMain();
  toast('✓ Not yenilendi',id);
}
function initNoteContextMenu(){
  let menu=$('#agyCtxMenu');
  if(!menu){
    menu=document.createElement('div');
    menu.id='agyCtxMenu';
    menu.className='agy-ctx-menu';
    document.body.appendChild(menu);
  }
  const hide=()=>menu.classList.remove('on');
  const copyTxt=t=>{
    if(!t) return;
    if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(t).catch(()=>document.execCommand('copy'));
    else document.execCommand('copy');
  };
  const selectNoteContent=editable=>{
    if(editable){
      if(editable.select){ editable.focus(); editable.select(); return; }
      const r=document.createRange(); r.selectNodeContents(editable);
      const s=window.getSelection(); s.removeAllRanges(); s.addRange(r); return;
    }
    const target=$('#mdView')||$('#doc')||$('#main');
    if(!target) return;
    const r=document.createRange(); r.selectNodeContents(target);
    const s=window.getSelection(); s.removeAllRanges(); s.addRange(r);
  };
  const sendCtxAi=prompt=>{ rtab('ai'); aiSend('side_ai',prompt); };

  document.addEventListener('click',e=>{ if(!menu.contains(e.target)) hide(); });
  document.addEventListener('keydown',e=>{ if(e.key==='Escape') hide(); });
  window.addEventListener('blur',hide);
  const mainEl=$('#main');
  if(mainEl) mainEl.addEventListener('scroll',hide,{passive:true});

  document.addEventListener('mousedown',e=>{
    if(e.button===1&&e.target&&e.target.closest('.path-link, .path-code, .doc-chip, .ext-link, .link, .nimg, [data-mdlink]')){
      e.preventDefault();
    }
  });
  document.addEventListener('contextmenu',e=>{
    if(e.defaultPrevented||e.shiftKey){ hide(); return; }
    const inApp=e.target&&e.target.closest(window.__IS_MD_READER?'#main, #pdfCacheStage, .center, .topbar':'#main, #right, #left');
    if(!inApp){ hide(); return; }
    e.preventDefault();
    const isNote=Boolean(active&&String(active).startsWith('note:'));
    const sel=String(window.getSelection?window.getSelection():'');
    const selTrim=sel.trim();
    const hasSel=selTrim.length>0;
    const editable=e.target.closest('textarea, input, [contenteditable="true"]');
    const linkEl=e.target.closest('a[href], [data-target], [data-mdlink], .doc-chip[data-rel], .link[data-noteid], .ti[data-rel], .src[data-rel]');
    const imgEl=e.target.closest('img');
    const blockEl=e.target.closest('.nblock');
    const msgEl=e.target.closest('[data-sess][data-idx]');
    const blockTxt=blockEl&&blockEl.innerText?blockEl.innerText.trim():'';
    const msgTxt=msgEl&&msgEl.innerText?msgEl.innerText.trim():'';
    const docTxt=(isNote?($('#mdView')?.innerText||$('#doc')?.innerText||''):($('#main')?.innerText||'')).trim();
    const isLocked=typeof notionState==='object'&&!!notionState.locked;
    const isEditMd=isNote&&typeof editNoteIds!=='undefined'&&editNoteIds.has(active);
    const isFocus=app&&app.classList.contains('no-left')&&app.classList.contains('no-right');
    const aiTarget=hasSel?selTrim:(blockTxt||msgTxt||docTxt.slice(0,3000));
    const words=t=>t?t.split(/\s+/).filter(Boolean).length:0;

    menu.innerHTML='';

    // 1. Canlı bilgi şeridi
    const meta=document.createElement('div');
    meta.className='agy-ctx-meta';
    const modeLabel=isNote?`📄 Not · ${words(docTxt)} kelime`:(active==='studychat'?'📚 AgyStudy':(isAI(active)?'🤖 AI Sohbet':'❖ AgyDesk'));
    meta.textContent=hasSel
      ? `✦ Seçim: ${words(selTrim)} kelime · ${selTrim.length} karakter`
      : modeLabel;
    menu.appendChild(meta);

    // 2. Üst hızlı düzenleme şeridi (Kes / Kopyala / Yapıştır / Tümünü Seç)
    const quickBar=document.createElement('div');
    quickBar.className='agy-ctx-quick';
    const qSvg=(paths)=>`<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="display:block;margin:auto">${paths}</svg>`;
    const quickActs=[
      {svg:qSvg('<circle cx="4.5" cy="4.5" r="2"/><circle cx="4.5" cy="11.5" r="2"/><path d="M6.2 5.7L13.5 11.5M6.2 10.3L13.5 4.5"/>'),title:'Kes (Ctrl+X)',disabled:!(editable&&hasSel),fn:()=>document.execCommand('cut')},
      {svg:qSvg('<rect x="5.5" y="5.5" width="8" height="8.5" rx="1.4"/><path d="M3.5 10.5H3a1.2 1.2 0 0 1-1.2-1.2V3A1.2 1.2 0 0 1 3 1.8h6.3A1.2 1.2 0 0 1 10.5 3v.5"/>'),title:'Kopyala (Ctrl+C)',disabled:!hasSel,fn:()=>{ copyTxt(sel); toast('✓ Kopyalandı'); }},
      {svg:qSvg('<path d="M5.5 3H4a1.3 1.3 0 0 0-1.3 1.3v8.9A1.3 1.3 0 0 0 4 14.5h8a1.3 1.3 0 0 0 1.3-1.3V4.3A1.3 1.3 0 0 0 12 3h-1.5"/><rect x="5.5" y="1.5" width="5" height="2.8" rx="1"/><path d="M5.5 7.5h5M5.5 10.5h3.5"/>'),title:'Yapıştır (Ctrl+V)',disabled:!editable,fn:()=>{
        if(navigator.clipboard&&navigator.clipboard.readText){
          navigator.clipboard.readText().then(t=>{ if(t) document.execCommand('insertText',false,t); }).catch(()=>document.execCommand('paste'));
        }else document.execCommand('paste');
      }},
      {svg:qSvg('<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2" stroke-dasharray="2.5 2"/><path d="M5.2 8.2l1.8 1.8 3.8-4"/>'),title:'Tümünü Seç (Ctrl+A)',disabled:false,fn:()=>selectNoteContent(editable)}
    ];
    quickActs.forEach(qa=>{
      const b=document.createElement('button');
      b.type='button'; b.className='agy-ctx-qbtn'+(qa.disabled?' disabled':'');
      b.disabled=!!qa.disabled; b.title=qa.title; b.innerHTML=qa.svg;
      b.onclick=()=>{ if(!qa.disabled){ hide(); qa.fn(); } };
      quickBar.appendChild(b);
    });
    menu.appendChild(quickBar);

    const addSep=()=>{ const d=document.createElement('div'); d.className='agy-ctx-sep'; menu.appendChild(d); };
    const addItem=it=>{
      const b=document.createElement('button');
      b.type='button';
      b.className='agy-ctx-item'+(it.accent?' accent':'')+(it.disabled?' disabled':'');
      b.disabled=!!it.disabled;
      const lbl=document.createElement('span'); lbl.textContent=it.label; b.appendChild(lbl);
      if(it.key){ const k=document.createElement('kbd'); k.className='agy-ctx-key'; k.textContent=it.key; b.appendChild(k); }
      b.onclick=()=>{ if(it.disabled) return; hide(); it.fn(); };
      menu.appendChild(b);
    };

    // 3. Bağlam-duyarlı Link / Görsel / Web Arama
    if(linkEl){
      const noteAttr=linkEl.getAttribute('data-noteid')||'';
      const href=noteAttr||linkEl.getAttribute('data-target')||linkEl.getAttribute('data-rel')||linkEl.getAttribute('data-mdlink')||linkEl.getAttribute('href')||'';
      const lblAttr=linkEl.getAttribute('data-lbl')||'';
      if(href&&href!=='#'){
        const isWeb=/^(https?:\/\/|mailto:)/i.test(href)&&!href.includes('/api/raw/');
        addSep();
        if(isWeb){
          addItem({label:'↗ Tarayıcıda Aç',fn:()=>openExternalTarget(null,href,false)});
          addItem({label:'🔗 Bağlantıyı Kopyala',fn:()=>{ copyTxt(href); toast('✓ Bağlantı kopyalandı'); }});
        }else{
          const isFolder=linkEl.classList.contains('folder');
          if(!isFolder){
            addItem({label:'📑 Yeni Sekmede Aç',accent:true,fn:()=>openTargetInNewTab(null,href,lblAttr)});
            addItem({label:'↗ Uygulamada Aç',fn:()=>openExternalTarget(null,href,false)});
          }
          addItem({label:'📂 Dosya Konumunu Aç',accent:isFolder,fn:()=>openExternalTarget(null,href,true)});
          addItem({label:'🔗 Yolu Kopyala',fn:()=>{ copyTxt(href); toast('✓ Yol kopyalandı'); }});
        }
      }
    }
    if(imgEl&&imgEl.src){
      addSep();
      addItem({label:'🖼 Görseli Aç',fn:()=>window.open(imgEl.src,'_blank','noopener')});
      addItem({label:'🔗 Görsel Adresini Kopyala',fn:()=>{ copyTxt(imgEl.src); toast('✓ Görsel adresi kopyalandı'); }});
    }
    if(hasSel){
      addSep();
      addItem({label:'🔍 Web\'de Ara',fn:()=>window.open('https://www.google.com/search?q='+encodeURIComponent(selTrim),'_blank','noopener')});
    }

    // 4. Kompakt 2x2 AI Komut Izgarası (yalnızca tam AgyDesk modunda)
    if(aiTarget&&!window.__IS_MD_READER){
      addSep();
      const aiGrid=document.createElement('div');
      aiGrid.className='agy-ctx-aigrid';
      const aiActs=[
        {label:hasSel?'✨ Seçimi Açıkla':(blockTxt?'✨ Bloğu Açıkla':'✨ Notu Açıkla'),fn:()=>sendCtxAi(`Notumdaki şu kısmı açıkla:\n\n> ${aiTarget}`)},
        {label:'🧠 Notu Özetle',fn:()=>sendCtxAi(`Açık olan notumu kısa ve net maddelerle özetle:\n\n${docTxt.slice(0,4500)}`)},
        {label:'❓ Quiz Üret',fn:()=>sendCtxAi(`Şu içerikten çalışmam için 3 adet kısa soru + cevap anahtarı üret:\n\n${aiTarget.slice(0,3000)}`)},
        {label:'🌐 Düzelt / Çevir',fn:()=>sendCtxAi(`Şu metni akıcı, teknik doğruluğu bozmadan Türkçeye çevir veya düzenle:\n\n> ${aiTarget.slice(0,2500)}`)}
      ];
      aiActs.forEach(aa=>{
        const b=document.createElement('button');
        b.type='button'; b.className='agy-ctx-aibtn'; b.textContent=aa.label;
        b.onclick=()=>{ hide(); aa.fn(); };
        aiGrid.appendChild(b);
      });
      menu.appendChild(aiGrid);
    }

    // 5. Not & Görünüm İşlemleri
    addSep();
    if(msgEl&&msgEl.classList.contains('a')){
      addItem({label:'📝 Bu Yanıtı Nota Ekle',accent:true,fn:()=>appendChatMsgToNote(msgEl.dataset.sess,Number(msgEl.dataset.idx),null)});
    }
    if(isNote){
      addItem({label:isLocked?'🔓 Düzenlemeyi Aç':'🔒 Salt Okunur Kilitle',fn:()=>{ if(typeof toggleNotionLock==='function') toggleNotionLock(active); }});
      if(!isLocked&&!isEditMd){
        addItem({label:'＋ Blok Ekle',key:'/',fn:()=>{ if(typeof openSlashFromTop==='function') openSlashFromTop(active); }});
      }
      addItem({label:isEditMd?'✨ Notion Tuvaline Geç':'</> Markdown Görünümü',fn:()=>{ if(typeof toggleEditNote==='function') toggleEditNote(active); }});
    }
    if(window.__IS_MD_READER){
      addItem({label:'📂 Dosya Aç',key:'Ctrl+O',fn:()=>openExternalMdFile()});
      const extNc=isNote&&noteCache[active]&&noteCache[active]._ext?noteCache[active]:null;
      if(extNc&&extNc._extPath){
        addItem({label:'↗ Sistemde Aç',fn:()=>openExternalTarget(null,extNc._extPath,false)});
      }
      addItem({label:'🎨 Tema Paleti',fn:()=>openThemePop()});
    }else{
      addItem({label:isFocus?'◫ Panelleri Göster':'⚡ Odak Modu',fn:()=>{
        if(!app) return;
        if(typeof lockResizeAnchor==='function') lockResizeAnchor();
        const next=!isFocus;
        app.classList.toggle('no-left',next);
        app.classList.toggle('no-right',next);
        if(curMode==='write'){ writeNoLeft=next; writeNoRight=next; }
        if(curMode==='study'){ studyNoLeft=next; studyNoRight=next; }
        if(curMode==='ai'){ cancelAiLeftPeek(); aiNoLeft=next; aiNoRight=next; try{ localStorage.setItem('agydesk_ai_no_left',aiNoLeft?'1':'0'); }catch(_){} }
        if(typeof applyPaneWidths==='function') applyPaneWidths();
        if(typeof syncPaneBtns==='function') syncPaneBtns();
        if(typeof saveSessionTabs==='function') saveSessionTabs();
      }});
    }
    if(isNote){
      addItem({label:'📝 Ham Markdown Kopyala',fn:()=>{
        const raw=(noteCache&&noteCache[active]&&noteCache[active].raw)||docTxt;
        copyTxt(raw); toast('✓ Markdown panoya kopyalandı');
      }});
    }
    addItem({label:'🖨 Yazdır (A4)',key:'Ctrl+P',fn:()=>window.print()});

    // 6. Canlı Tema Şeridi (menüyü kapatmadan anlık tema değiştir)
    if(typeof THEMES!=='undefined'&&typeof applyTheme==='function'){
      addSep();
      const tRow=document.createElement('div');
      tRow.className='agy-ctx-themes';
      const _ctxThemes=typeof getActiveThemes==='function'?getActiveThemes():THEMES;
      _ctxThemes.forEach(t=>{
        const d=document.createElement('button');
        d.type='button';
        d.className='agy-ctx-tdot'+(t.id===curTheme?' on':'');
        d.style.background=t.dot;
        d.title=`Tema: ${t.name||t.id}`;
        d.onclick=ev=>{
          ev.stopPropagation();
          applyTheme(t.id);
          tRow.querySelectorAll('.agy-ctx-tdot').forEach(x=>x.classList.remove('on'));
          d.classList.add('on');
        };
        tRow.appendChild(d);
      });
      menu.appendChild(tRow);
    }

    // 7. Yenileme
    addSep();
    addItem({label:'⟳ Notu Yenile',disabled:!isNote,fn:()=>refreshActiveNote(active)});
    addItem({label:'↻ Uygulamayı Yenile',key:'Ctrl+R',fn:()=>location.reload()});

    const hint=document.createElement('div');
    hint.className='agy-ctx-hint';
    hint.textContent='Shift + Sağ Tık: Sistem Menüsü';
    menu.appendChild(hint);

    menu.classList.add('on');
    const r=menu.getBoundingClientRect();
    const x=Math.min(e.clientX,Math.max(8,window.innerWidth-r.width-8));
    const y=Math.min(e.clientY,Math.max(8,window.innerHeight-r.height-8));
    menu.style.left=x+'px'; menu.style.top=y+'px';
  });
}

/* ---------- 4 Adımlı Kişiselleştirilmiş Kurulum Sihirbazı, Simülatör & Güncelleme Bildirimi ---------- */
const OB_DONE_KEY='agydesk_onboarded_v2';
const OB_PROFILE_KEY='agydesk_user_profile';
const UPD_LAST_KEY='agydesk_upd_last_chk';
const UPD_DISMISS_KEY='agydesk_upd_dismissed';
const UPD_SNOOZE_KEY='agydesk_upd_snooze_until';
const UPD_INTERVAL_KEY='agydesk_upd_interval_days';
const AGY_INSTALL_CMD='irm https://antigravity.google/cli/install.ps1 | iex';
const GEMINI_STUDENT_URL='https://gemini.google/students/';

const OB_ROLES=[
  {id:'student',ico:'🎓',title:'Üniversite / Öğrenci',desc:'Ders notları, PDF/slayt özetleri, sınav & laboratuvar hazırlığı'},
  {id:'dev',ico:'💻',title:'Yazılım & Mühendislik',desc:'Kodlama, teknik belge analizi, mimari ve simülasyon'},
  {id:'research',ico:'📚',title:'Araştırma & Akademi',desc:'Makale okuma, kaynak karşılaştırma ve rapor yazımı'},
  {id:'personal',ico:'✨',title:'Kişisel & Genel',desc:'Günlük notlar, takvim, Pomodoro ve sakin çalışma alanı'}
];

const OB_THEME_PICKS=[
  {id:'obsidian',name:'Obsidian Kehribar',sub:'Sıcak koyu odak',bg:'#141518',bar:'#2a2d34',dot:'#e0a458'},
  {id:'ergo-forest',name:'Forest Dusk',sub:'Ergonomik gece yeşili',bg:'#111a16',bar:'#24382f',dot:'#62be90'},
  {id:'nord',name:'Nord Buzul Mavisi',sub:'Sakin mavi-gri',bg:'#171e27',bar:'#2a3545',dot:'#7eb6cc'},
  {id:'sepia',name:'Papirüs Sepya',sub:'Sıcak gündüz kâğıdı',bg:'#f1ebdd',bar:'#d9ccb3',dot:'#874218'},
  {id:'ergo-sage',name:'Sage Mist',sub:'Ferah açık adaçayı',bg:'#ebf0ec',bar:'#cfdad1',dot:'#3c7a57'},
  {id:'eink',name:'E-Ink Kağıt',sub:'Sıfır parlama okuma',bg:'#f4f5f0',bar:'#d7dad0',dot:'#1b4a2c'}
];

const _obEsc=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
let _appVersion='2.0.0';
let _updIntervalDays=(()=>{
  try{
    const v=localStorage.getItem(UPD_INTERVAL_KEY);
    if(v===null) return 3;
    const n=parseInt(v,10);
    return [0,3,7].includes(n)?n:3;
  }catch(e){ return 3; }
})();
let _obProfile=(()=>{
  try{
    const raw=localStorage.getItem(OB_PROFILE_KEY);
    if(raw){ const p=JSON.parse(raw); if(p&&typeof p==='object') return {name:p.name||'',role:p.role||'',hasGeminiPlan:!!p.hasGeminiPlan}; }
  }catch(e){}
  return {name:'',role:'',hasGeminiPlan:false};
})();
let _obStep=0; // 0: Tanışalım, 1: AI & Giriş (+Öğrenci Planı), 2: Tema, 3: Hazırsın
let _obSimMode='live'; // 'live' | 'no-cli' | 'no-auth' | 'update'
let _obStatus=null;
let _latestUpdateInfo=null;
let _obModalMode='onboard'; // 'onboard' | 'update'

function saveObProfile(){
  try{ localStorage.setItem(OB_PROFILE_KEY,JSON.stringify(_obProfile)); }catch(e){}
}

function setUpdIntervalDays(days){
  _updIntervalDays=[0,3,7].includes(days)?days:3;
  try{ localStorage.setItem(UPD_INTERVAL_KEY,String(_updIntervalDays)); }catch(e){}
  if($('#spop')?.classList.contains('show')) renderSettingsPop();
  const lbl=_updIntervalDays===0?'Kapalı':(_updIntervalDays===7?'Haftada bir':'3 günde bir');
  if(typeof toast==='function') toast(`Güncelleme kontrolü: ${lbl}`);
}

function _mockUpdatePayload(){
  return {
    ok:true,
    simulated:true,
    current:_appVersion,
    latest:'2.1.0',
    tag:'v2.1.0',
    has_update:true,
    title:'AgyDesk v2.1.0 — Kişiselleştirilmiş Kurulum & Yeni Temalar',
    notes:'• Adım adım kişiselleştirilmiş ilk kurulum sihirbazı\n• Öğrenciler için Google AI Öğrenci Planı yönlendirmesi\n• Canlı önizlemeli tema & yazı boyutu seçimi\n• 13 birleşik tema + farklı ekran ve monitörlere duyarlı ergonomi uyarlaması',
    html_url:'https://github.com/Cavvit/agydesk/releases',
    published_at:new Date().toISOString()
  };
}

function renderTopUpdatePill(){
  const btn=$('#topUpdBtn');
  if(!btn) return;
  const info=_latestUpdateInfo;
  if(!info||!info.has_update){
    btn.style.display='none';
    return;
  }
  if(!info.simulated){
    try{
      if(localStorage.getItem(UPD_DISMISS_KEY)===String(info.latest)){ btn.style.display='none'; return; }
      const snooze=parseInt(localStorage.getItem(UPD_SNOOZE_KEY)||'0',10);
      if(snooze && Date.now()<snooze){ btn.style.display='none'; return; }
    }catch(e){}
  }
  btn.innerHTML=`<span class="dot"></span><span>v${_obEsc(info.latest)}${info.simulated?' (Sim)':''}</span>`;
  btn.title=`Yeni AgyDesk sürümü hazır: v${info.latest} · Yenilikleri görmek için tıkla`;
  btn.style.display='inline-flex';
}

async function checkAppUpdates(manual=false){
  if(!manual){
    if(_updIntervalDays===0) return;
    try{
      const last=parseInt(localStorage.getItem(UPD_LAST_KEY)||'0',10);
      const minGap=_updIntervalDays*24*3600*1000;
      if(last && (Date.now()-last)<minGap) return;
    }catch(e){}
  }
  if(manual && typeof toast==='function') toast('Güncellemeler kontrol ediliyor…');
  try{
    const r=await fetch('/api/system/update-check');
    const d=await r.json();
    if(d && d.current) _appVersion=d.current;
    try{ localStorage.setItem(UPD_LAST_KEY,String(Date.now())); }catch(e){}
    if(d && d.has_update){
      _latestUpdateInfo=d;
      renderTopUpdatePill();
      if(manual) openUpdateModal();
    } else if(manual){
      if(d && d.offline){
        if(typeof toast==='function') toast('İnternet bağlantısı yok, güncelleme kontrol edilemedi');
      } else {
        if(typeof toast==='function') toast(`✓ Güncelsiniz (AgyDesk v${_appVersion})`);
      }
    }
  }catch(e){
    if(manual && typeof toast==='function') toast('Güncelleme kontrolü başarısız');
  }
}

function openExternalUrl(url){
  if(!url) return;
  fetch('/api/open',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({target:url})})
    .catch(()=>window.open(url,'_blank','noopener'));
}

const _isSetupLaunch = new URLSearchParams(location.search).get('setup') === '1';
if(_isSetupLaunch) document.body.classList.add('setup-mode');

function closeOnboardModal(markDone=false){
  const inSetup=document.body.classList.contains('setup-mode');
  if(markDone || inSetup){
    saveObProfile();
    try{ localStorage.setItem(OB_DONE_KEY,'1'); }catch(e){}
    fetch('/api/ui_state',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({onboarding_done:'1'})}).catch(()=>{});
  }
  $('#onboardModal')?.classList.remove('show');
  if(inSetup){
    document.body.classList.remove('setup-mode');
    try{ history.replaceState(null,'',location.pathname); }catch(e){}
    try{ window.ipc?.postMessage('finish_setup'); }catch(e){}
  }
}

function openUpdateModal(customInfo=null){
  const info=customInfo||_latestUpdateInfo;
  if(!info){ checkAppUpdates(true); return; }
  _obModalMode='update';
  const box=$('#onboardModalBox');
  if(!box) return;
  const pubDate=info.published_at?new Date(info.published_at).toLocaleDateString('tr-TR',{day:'numeric',month:'long',year:'numeric'}):'';
  box.innerHTML=`
    <div class="ob-head">
      <div>
        <h3 class="ob-title">✨ Yeni AgyDesk Sürümü Hazır ${info.simulated?'<span class="ob-badge warn">Test Simülasyonu</span>':''}</h3>
        <p class="ob-sub">${_obEsc(info.title||('AgyDesk v'+info.latest))}${pubDate?' · '+_obEsc(pubDate):''}</p>
      </div>
      <button class="ob-close" onclick="closeOnboardModal(false)" title="Kapat">✕</button>
    </div>
    <div class="upd-ver-row">
      <span class="upd-pill">Mevcut: v${_obEsc(info.current||_appVersion)}</span>
      <span style="color:var(--mut)">→</span>
      <span class="upd-pill new">Yeni: v${_obEsc(info.latest)}</span>
    </div>
    <div class="upd-notes">${_obEsc((info.notes||'Bu sürümde performans ve kararlılık iyileştirmeleri yer alır.').trim())}</div>
    <div class="ob-foot">
      <span class="ob-foot-note">Yalnızca kararlı GitHub sürümleri bildirilir (günlük commit'ler rahatsız etmez).</span>
      <div class="ob-actions">
        ${info.simulated?`<button class="ob-btn" onclick="_latestUpdateInfo=null;renderTopUpdatePill();closeOnboardModal(false)">Simülasyonu Kapat</button>`:`
          <button class="ob-btn" onclick="snoozeUpdate(3)">3 Gün Sonra Hatırlat</button>
          <button class="ob-btn" onclick="dismissUpdate('${_obEsc(info.latest)}')">Bu Sürümü Atla</button>
        `}
        <button class="ob-btn pri" onclick="openExternalUrl('${_obEsc(info.html_url||'https://github.com/Cavvit/agydesk/releases')}')">⬇ GitHub'dan İndir</button>
      </div>
    </div>`;
  $('#onboardModal')?.classList.add('show');
}

function snoozeUpdate(days=3){
  try{ localStorage.setItem(UPD_SNOOZE_KEY,String(Date.now()+days*24*3600*1000)); }catch(e){}
  renderTopUpdatePill();
  closeOnboardModal(false);
  if(typeof toast==='function') toast(`Güncelleme ${days} gün ertelendi`);
}

function dismissUpdate(ver){
  try{ localStorage.setItem(UPD_DISMISS_KEY,String(ver)); }catch(e){}
  renderTopUpdatePill();
  closeOnboardModal(false);
  if(typeof toast==='function') toast(`v${ver} bildirimi kapatıldı`);
}

function copyAgyInstallCmd(){
  if(navigator.clipboard?.writeText){
    navigator.clipboard.writeText(AGY_INSTALL_CMD).then(()=>{
      if(typeof toast==='function') toast('Kurulum komutu panoya kopyalandı');
    }).catch(()=>{});
  }
}

async function triggerOneClickAgyInstall(){
  try{
    const r=await fetch('/api/system/install-agy',{method:'POST'});
    if(!r.ok){
      if(typeof toast==='function') toast('Güncel AgyDesk.exe gerekli (HTTP '+r.status+')');
      return;
    }
    const d=await r.json();
    if(d && d.ok){
      if(typeof toast==='function') toast('Terminal komut hazır şekilde açıldı — sadece Enter\'a basın');
    }else{
      if(typeof toast==='function') toast('Kurulum penceresi açılamadı: '+(d?.error||'Bilinmeyen hata'));
    }
  }catch(e){
    if(typeof toast==='function') toast('Kurulum isteği başarısız');
  }
}

async function triggerOnboardingAuth(){
  if(_obSimMode!=='live'){
    if(typeof toast==='function') toast('Simülasyon: Tarayıcıda Google girişi tamamlandı varsayıldı');
    _obSimMode='live';
    await refreshOnboardingStatus();
    return;
  }
  try{
    const r=await fetch('/api/auth/login',{method:'POST'});
    const d=await r.json();
    if(typeof toast==='function') toast(d?.status==='running'?'Giriş penceresi zaten açık':'Tarayıcıda Google oturum açma penceresi açılıyor…');
    setTimeout(()=>refreshOnboardingStatus(),3500);
  }catch(e){
    if(typeof toast==='function') toast('Oturum açma başlatılamadı');
  }
}

function setObName(v){
  _obProfile.name=String(v||'').trim().slice(0,40);
  saveObProfile();
}

function selectObRole(roleId){
  _obProfile.role=roleId;
  if(roleId==='student') _obProfile.hasGeminiPlan=false;
  saveObProfile();
  renderOnboardingModal();
}

function markObHasGeminiPlan(){
  _obProfile.hasGeminiPlan=true;
  saveObProfile();
  renderOnboardingModal();
  if(typeof toast==='function') toast('Harika! Mevcut Google AI paketinle devam edebilirsin');
}

function setObStep(step){
  _obStep=Math.max(0,Math.min(3,step));
  renderOnboardingModal();
}

function pickObTheme(themeId){
  if(typeof applyTheme==='function') applyTheme(themeId,true);
  renderOnboardingModal();
}

function pickObScale(scale){
  if(typeof setTz==='function') setTz(scale);
  renderOnboardingModal();
}

function setOnboardingSimMode(mode){
  if(mode==='student-flow'){
    _obSimMode='no-cli';
    _obProfile.role='student';
    _obProfile.hasGeminiPlan=false;
    _obStep=1;
    renderOnboardingModal();
    return;
  }
  _obSimMode=mode;
  if(mode==='update'){
    _latestUpdateInfo=_mockUpdatePayload();
    renderTopUpdatePill();
    openUpdateModal(_latestUpdateInfo);
    return;
  }
  if(_latestUpdateInfo?.simulated){
    _latestUpdateInfo=null;
    renderTopUpdatePill();
  }
  if(mode==='no-cli'||mode==='no-auth') _obStep=1;
  renderOnboardingModal();
}

async function refreshOnboardingStatus(){
  try{
    const r=await fetch('/api/system/setup-status');
    const d=await r.json();
    if(d && d.ok){
      _obStatus=d;
      if(d.version) _appVersion=d.version;
    }
  }catch(e){
    _obStatus=_obStatus||{ok:false,version:_appVersion,agy_installed:false,auth_needed:true};
  }
  if(_obModalMode==='onboard' && $('#onboardModal')?.classList.contains('show')){
    renderOnboardingModal();
  }
  return _obStatus;
}

function _obRoleTips(role){
  if(role==='student') return [
    {t:'📄 PDF & Slayt Özeti',d:'Ders PDF veya PowerPoint dosyanı sürükle-bırak, AgyAI anında özet ve soru çıkarsın.'},
    {t:'📅 Sınav & Ödev Takvimi',d:'AgyCal ile vize/final tarihlerini takip et, yerleşik Pomodoro ile odaklan.'},
    {t:'✨ AgyAI Çalışma Arkadaşı',d:'Ctrl+J ile sağ paneli aç; açık ders notundaki soruyu adım adım çözdür.'},
    {t:'🎨 Uzun Okuma Temaları',d:'Gündüz Papirüs Sepya veya Sage Mist, gece Forest Dusk ile gözünü yorma.'}
  ];
  if(role==='dev') return [
    {t:'💻 Kod & Teknik Belgeler',d:'Mimari notlar, PDF datasheet ve Markdown belgelerini tek çalışma alanında tut.'},
    {t:'⚡ AgyAI (Ctrl+J)',d:'Açık dosyanın bağlamıyla hata ayıkla, algoritma tasarla ve not oluştur.'},
    {t:'🌗 Odak Modu (Ctrl+.)',d:'Dikkat dağıtan tüm panelleri tek kısayolla gizleyip derin çalışmaya geç.'},
    {t:'🎨 13 Tema & Ekran Profili',d:'Monitörüne göre otomatik kalibrasyon ve ⇄ ile ergonomik/klasik geçiş.'}
  ];
  if(role==='research') return [
    {t:'📚 Makale & Kaynak Kasaları',d:'Her proje için ayrı kasa oluştur; PDF ve Word belgelerini düzenli arşivle.'},
    {t:'🔍 Akıllı Özet & Karşılaştırma',d:'AgyAI ile uzun makalelerden anahtar bulguları ve referansları hızla çıkar.'},
    {t:'📖 Rahat Okuma Modu',d:'E-Ink Kağıt veya Papirüs Sepya teması + yazı boyutu ayarıyla uzun okumalar.'},
    {t:'🗓️ Çalışma Planı',d:'AgyCal ve Pomodoro sayacıyla yazım/araştırma bloklarını planla.'}
  ];
  return [
    {t:'📝 Kasalar & Belgeler',d:'PDF, Word, Excel, PowerPoint ve Markdown notlarını tek pencerede aç.'},
    {t:'✨ AgyAI (Ctrl+J)',d:'Açık belgeni okuyup özet çıkarır, sorularını yanıtlar ve not taslağı yazar.'},
    {t:'🎨 13 Tema & Monitör Profili',d:'Sol alttan tema seç, ⇄ ile klasik/ergonomik geçiş yap.'},
    {t:'📅 AgyCal & Pomodoro',d:'Günlük planını tut, Ctrl+. ile odak moduna geç ve Pomodoro başlat.'}
  ];
}

function renderOnboardingModal(){
  const box=$('#onboardModalBox');
  if(!box) return;
  _obModalMode='onboard';
  const live=_obStatus||{version:_appVersion,agy_installed:false,agy_version:'',auth_needed:true,auth_running:false,ollama:false};
  const st = _obSimMode==='no-cli'
    ? {...live, agy_installed:false, agy_version:'', auth_needed:true}
    : _obSimMode==='no-auth'
      ? {...live, agy_installed:true, agy_version:live.agy_version||'1.5.22', auth_needed:true}
      : live;
  const cliOk=!!st.agy_installed;
  const authOk=cliOk && !st.auth_needed;
  const nameGreet=_obProfile.name?`, ${_obEsc(_obProfile.name)}`:'';
  const stepNames=['Tanışalım','AI & Giriş','Görünüm','Hazırsın'];

  let bodyHtml='';
  if(_obStep===0){
    bodyHtml=`
      <div class="ob-field">
        <label for="obNameInp">Sana nasıl hitap edelim? <small>İsteğe bağlı</small></label>
        <input id="obNameInp" class="ob-input" type="text" maxlength="40" placeholder="Adın veya takma adın (ör. Ahmet)" value="${_obEsc(_obProfile.name)}" oninput="setObName(this.value)">
      </div>
      <div class="ob-field">
        <label>AgyDesk'i en çok ne için kullanacaksın? <small>Sana göre ipuçları &amp; öğrenci fırsatları</small></label>
        <div class="ob-role-grid">
          ${OB_ROLES.map(r=>`
            <button type="button" class="ob-role-card ${_obProfile.role===r.id?'active':''}" onclick="selectObRole('${r.id}')">
              <span class="ob-role-ico">${r.ico}</span>
              <div><b>${r.title}</b><span>${r.desc}</span></div>
            </button>`).join('')}
        </div>
      </div>`;
  } else if(_obStep===1){
    const showStudentPromo=_obProfile.role==='student' && !_obProfile.hasGeminiPlan;
    bodyHtml=`
      <div class="ob-steps">
        <div class="ob-step ${cliOk?'ok':'warn'}">
          <div class="ob-step-top">
            <div class="ob-step-name"><span class="ob-num">${cliOk?'✓':'1'}</span>Antigravity CLI (<code>agy</code>) Kurulumu</div>
            <span class="ob-badge ${cliOk?'ok':'warn'}">${cliOk?('Kurulu'+(st.agy_version?' · v'+_obEsc(st.agy_version):'')):'Kurulum Gerekli'}</span>
          </div>
          ${cliOk
            ? `<p class="ob-step-desc">Harika! Bilgisayarında <code>agy</code> bulundu. AI sohbeti ve belge analizi için motor hazır.</p>`
            : `<p class="ob-step-desc">Kopyala-yapıştır yok. Butona basınca PowerShell komut hazır şekilde açılır — sana sadece <b>Enter</b>'a basmak kalır. Bitince <b>Tekrar Kontrol Et</b>'e tıkla.</p>
               <div class="ob-actions">
                 <button type="button" class="ob-btn pri" onclick="triggerOneClickAgyInstall()">⚡ Terminali Aç (Sadece Enter'a Bas)</button>
                 <button type="button" class="ob-btn" onclick="refreshOnboardingStatus()">🔄 Tekrar Kontrol Et</button>
               </div>
               <details class="ob-manual-cmd"><summary>Manuel komutu göster</summary><div class="ob-cmd-box"><code>${_obEsc(AGY_INSTALL_CMD)}</code><button type="button" class="ob-copy" onclick="copyAgyInstallCmd()">Kopyala</button></div></details>`
          }
        </div>

        ${showStudentPromo?`
        <div class="ob-step student">
          <div class="ob-step-top">
            <div class="ob-step-name"><span class="ob-num">🎓</span>Google AI Öğrenci Planı Fırsatı</div>
            <span class="ob-badge warn">Üniversitelilere Özel</span>
          </div>
          <p class="ob-step-desc">Mevcut bir Google AI / Gemini paketin yoksa üniversite öğrencisi doğrulamasıyla avantajlı <b>Google AI Öğrenci Planı</b>na geçebilir, AgyDesk'te çok daha yüksek limitlerle çalışabilirsin.</p>
          <div class="ob-actions">
            <button type="button" class="ob-btn pri" onclick="openExternalUrl('${GEMINI_STUDENT_URL}')">🎓 Öğrenci Planına Bak</button>
            <button type="button" class="ob-btn" onclick="markObHasGeminiPlan()">Zaten Paketim Var</button>
          </div>
        </div>`:''}

        <div class="ob-step ${authOk?'ok':(cliOk?'warn':'')}">
          <div class="ob-step-top">
            <div class="ob-step-name"><span class="ob-num">${authOk?'✓':'2'}</span>Google Hesabıyla Oturum Aç</div>
            <span class="ob-badge ${authOk?'ok':(cliOk?'warn':'mut')}">${authOk?'Bağlı':(cliOk?'Giriş Bekleniyor':'Önce Adım 1')}</span>
          </div>
          ${authOk
            ? `<p class="ob-step-desc">Oturum profilin hazır. Sağ paneldeki <b>AI</b> sekmesinden hemen soru sorabilirsin.</p>`
            : `<p class="ob-step-desc">API anahtarı gerekmez. Butona basınca tarayıcıda Google giriş ekranı açılır, onaylayınca AgyDesk otomatik bağlanır.</p>
               <div class="ob-actions">
                 <button type="button" class="ob-btn ${cliOk?'pri':''}" ${cliOk?'':'disabled'} onclick="triggerOnboardingAuth()">🔑 Tarayıcıda Google ile Giriş Yap</button>
                 <button type="button" class="ob-btn" onclick="refreshOnboardingStatus()">🔄 Durumu Yenile</button>
               </div>`
          }
        </div>
      </div>`;
  } else if(_obStep===2){
    const curScale=typeof curTz==='number'?curTz:1;
    const scales=[{v:0.9,l:'Küçük %90'},{v:1,l:'Normal %100'},{v:1.1,l:'Rahat %110'},{v:1.2,l:'Büyük %120'}];
    bodyHtml=`
      <div class="ob-field">
        <label>Çalışırken gözünü en çok hangisi rahatlatıyor? <small>Tıklayınca canlı uygulanır</small></label>
        <div class="ob-theme-grid">
          ${OB_THEME_PICKS.map(t=>`
            <button type="button" class="ob-theme-card ${curTheme===t.id?'active':''}" onclick="pickObTheme('${t.id}')">
              <div class="ob-theme-swatch" style="background:${t.bg}">
                <div class="ob-theme-bars">
                  <i style="width:82%;background:${t.dot}"></i>
                  <i style="width:58%;background:${t.bar}"></i>
                </div>
                <span class="ob-theme-dot" style="background:${t.dot}"></span>
              </div>
              <b>${t.name}</b>
              <span>${t.sub}</span>
            </button>`).join('')}
        </div>
      </div>
      <div class="ob-scale-row">
        <span>Aa Yazı boyutu</span>
        <div class="ob-scale-pills">
          ${scales.map(s=>`<button type="button" class="ob-scale-pill ${Math.abs(curScale-s.v)<0.03?'active':''}" onclick="pickObScale(${s.v})">${s.l}</button>`).join('')}
        </div>
      </div>
      <p class="ob-step-desc">Ayarlar'da 13 tema kartı, ⇄ ergonomik geçiş ve monitör profili seni bekliyor.</p>`;
  } else {
    const roleObj=OB_ROLES.find(r=>r.id===_obProfile.role);
    const tips=_obRoleTips(_obProfile.role);
    const themeObj=OB_THEME_PICKS.find(t=>t.id===curTheme)||THEMES.find(t=>t.id===curTheme);
    bodyHtml=`
      <div class="ob-step ${cliOk&&authOk?'ok':''}">
        <div class="ob-step-top">
          <div class="ob-step-name"><span class="ob-num">✨</span>Harika${nameGreet}! Çalışma alanın hazır.</div>
          ${roleObj?`<span class="ob-badge ok">${roleObj.ico} ${roleObj.title}</span>`:''}
        </div>
        <p class="ob-step-desc">
          Tema: <b>${_obEsc(themeObj?.name||curTheme)}</b> ·
          AI Motoru: <b>${cliOk&&authOk?'Bağlı ve hazır':(cliOk?'Giriş bekleniyor':'Sonra kurulabilir')}</b>
        </p>
      </div>
      <div class="ob-tour-grid">
        ${tips.map(c=>`<div class="ob-tour-card"><b>${c.t}</b><span>${c.d}</span></div>`).join('')}
      </div>`;
  }

  const inSetup=document.body.classList.contains('setup-mode');
  box.innerHTML=`
    <div class="ob-head" ${inSetup?`onmousedown="if(!event.target.closest('button'))try{window.ipc?.postMessage('drag')}catch(e){}"`:''}>
      <div>
        <h3 class="ob-title">👋 AgyDesk'e Hoş Geldin${_obStep>0?nameGreet:''} <span class="ob-badge mut">v${_obEsc(st.version||_appVersion)}</span></h3>
        <p class="ob-sub">2 dakikada sana göre ayarlayalım — istersen her adımı tek tıkla geçebilirsin.</p>
      </div>
      <div class="ob-win-btns">
        ${inSetup?`<button type="button" class="ob-close" onclick="try{window.ipc?.postMessage('min')}catch(e){}" title="Küçült">—</button>`:''}
        <button type="button" class="ob-close" onclick="closeOnboardModal(true)" title="Kapat ve AgyDesk'e Geç">✕</button>
      </div>
    </div>

    <div class="ob-prog">
      ${stepNames.map((n,i)=>`
        <button type="button" class="ob-prog-step ${i===_obStep?'active':(i<_obStep?'done':'')}" onclick="setObStep(${i})">
          <i>${i<_obStep?'✓':(i+1)}</i><span>${n}</span>
        </button>`).join('')}
    </div>

    <div class="ob-sim-bar" title="Kendi kurulumunu bozmadan yeni kullanıcı senaryolarını test et">
      <span class="ob-sim-lbl">🧪 Test:</span>
      <button type="button" class="ob-sim-btn ${_obSimMode==='live'?'active':''}" onclick="setOnboardingSimMode('live')">Gerçek Sistem</button>
      <button type="button" class="ob-sim-btn ${_obSimMode==='no-cli'?'active':''}" onclick="setOnboardingSimMode('no-cli')">CLI Yok</button>
      <button type="button" class="ob-sim-btn ${_obSimMode==='no-auth'?'active':''}" onclick="setOnboardingSimMode('no-auth')">Giriş Yok</button>
      <button type="button" class="ob-sim-btn" onclick="setOnboardingSimMode('student-flow')">🎓 Öğrenci Akışı</button>
      <button type="button" class="ob-sim-btn" onclick="setOnboardingSimMode('update')">✨ Güncelleme Var</button>
    </div>

    ${bodyHtml}

    <div class="ob-foot">
      <button type="button" class="ob-btn ghost" onclick="closeOnboardModal(true)">Şimdilik Geç</button>
      <div class="ob-actions">
        ${_obStep>0?`<button type="button" class="ob-btn" onclick="setObStep(${_obStep-1})">← Geri</button>`:''}
        ${_obStep<3
          ? `<button type="button" class="ob-btn ghost" onclick="setObStep(${_obStep+1})">Bu Adımı Geç</button>
             <button type="button" class="ob-btn pri" onclick="setObStep(${_obStep+1})">Devam Et →</button>`
          : `<button type="button" class="ob-btn pri" onclick="closeOnboardModal(true)">🚀 AgyDesk'i Başlat</button>`
        }
      </div>
    </div>`;
  $('#onboardModal')?.classList.add('show');
}

async function openOnboardingModal(simMode='live',startStep=0){
  _obSimMode=simMode||'live';
  _obStep=typeof startStep==='number'?startStep:0;
  if(simMode==='update'){
    setOnboardingSimMode('update');
    return;
  }
  await refreshOnboardingStatus();
  renderOnboardingModal();
}

function initOnboardingAndUpdates(){
  const bg=$('#onboardModal');
  if(bg){
    bg.addEventListener('click',e=>{ if(e.target===bg && !document.body.classList.contains('setup-mode')) closeOnboardModal(_obModalMode==='onboard'); });
  }
  const qp=new URLSearchParams(location.search);
  const forceOb=qp.get('onboarding');
  if(_isSetupLaunch){
    _obStep=0;
    renderOnboardingModal();
    refreshOnboardingStatus().then(()=>{ if(document.body.classList.contains('setup-mode')) renderOnboardingModal(); });
  } else if(forceOb){
    setTimeout(()=>openOnboardingModal(forceOb==='1'?'live':forceOb,0),400);
  } else if(!window.ipc){
    setTimeout(async ()=>{
      let seen=false;
      try{ seen=localStorage.getItem(OB_DONE_KEY)==='1'; }catch(e){}
      if(seen) return;
      try{
        const ui=await fetch('/api/ui_state').then(r=>r.ok?r.json():null);
        if(ui && ui.onboarding_done==='1'){
          try{ localStorage.setItem(OB_DONE_KEY,'1'); }catch(e){}
          return;
        }
      }catch(e){}
      await refreshOnboardingStatus();
      _obStep=0;
      renderOnboardingModal();
    },600);
  }
  setTimeout(()=>checkAppUpdates(false),5500);
}

/* ---------- Başlat (Son açık sekmeleri geri yükle; yoksa Kasalar ana ekranı) ---------- */
const _bootIsMdReader=(new URLSearchParams(location.search||'').get('md_reader')==='1')||(function(){try{return sessionStorage.getItem('agy_md_reader')==='1';}catch(_){return false;}})();
if(_bootIsMdReader){
  window.__IS_MD_READER=true;
  if(app) app.classList.add('md-reader');
}
initMainScrollTracking();
initThemes(); initTextPrefs(); initSmoothScroll(); initNoteContextMenu();
if(!_bootIsMdReader){
  hydrateVaultSummaryCache();
  initRailDrag(); initAppClock(); initAppBattery(); initMediaHub(); initPomoPop(); initGcalPomo(); syncEffortSelects(); syncAllGemBoxes(); syncMemoryTogglePills(); initOnboardingAndUpdates();
}
let _bootFresh=false; try{ _bootFresh=!_bootIsMdReader&&!sessionStorage.getItem(TAB_STORE_KEY)&&!new URLSearchParams(location.search).get('detach_tab'); }catch(e){}
if(!restoreSessionTabs()){
  _restoringSession=true;
  openTabs=['kasalar'];
  active='kasalar';
  setMode('kasalar');
  _restoringSession=false;
  saveSessionTabs(false);
}
initNavHistory();
window.addEventListener('beforeunload',()=>{
  if(window.__IS_MD_READER) return;
  saveMainScroll();
  saveSessionTabs(true);
  gcalSavePomo();
  flushUiStateRemote(true);
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&!window.__IS_MD_READER){
    saveMainScroll();
    saveSessionTabs();
    gcalSavePomo();
    flushUiStateRemote(true);
  }
});
if(!_bootIsMdReader){
  // 3 Aşamalı Progresif Yükleme: (1) Alanlar & Kasalar → (2) Dosyalar & Ağaç → (3) Sohbet Geçmişi
  const _bootSummaryP=loadVaultSummary();
  loadVault();
  hydrateUiState();
  loadCalEvents(false).then(()=>renderTabs());
  if(isAI(active)||active==='studychat') loadChats();
  else _bootSummaryP.finally(()=>{ setTimeout(()=>loadChats(),120); });
}

/* ---------- İkinci Beyin / Sinaptik Hafıza Grafı & Doktor Modalı ---------- */
let _memModalTab='graph';
let _memLastQuery='';
let _memGraphRaf=0;
let _memGraphScope='local';
function closeMemoryModal(){
  if(_memGraphRaf){ cancelAnimationFrame(_memGraphRaf); _memGraphRaf=0; }
  const bg=$('#memModal'); if(bg){ bg.classList.remove('open'); bg.classList.remove('show'); }
}
async function openMemoryModal(tab){
  if(tab) _memModalTab=tab;
  const bg=$('#memModal'), box=$('#memModalBox');
  if(!bg||!box) return;
  bg.onclick=e=>{ if(e.target===bg) closeMemoryModal(); };
  bg.classList.add('open');
  await renderMemoryModal();
}
async function renderMemoryModal(){
  if(_memGraphRaf){ cancelAnimationFrame(_memGraphRaf); _memGraphRaf=0; }
  const box=$('#memModalBox'); if(!box) return;
  box.classList.toggle('wide', _memModalTab==='graph');
  let stats={nodes:0,edges:0,session_memories:0,pinned_memories:0,blocklist_count:0};
  try{ stats=await api('/api/memory/stats'); }catch(_){}
  box.innerHTML=`
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      <div>
        <b style="font-size:15px">🧠 İkinci Beyin · Sinaptik Hafıza Grafı</b>
        <div style="font:11px var(--mono);color:var(--mut);margin-top:2px">
          ${stats.nodes||0} not · ${stats.edges||0} sinaps · ${stats.pinned_memories||0} kalıcı · ${stats.session_memories||0} oturum · ${stats.blocklist_count||0} yasak
        </div>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        <button type="button" class="hb" onclick="toggleMemoryEnabled(event);renderMemoryModal()">${memoryEnabled?'🧠 Açık':'🧠 Kapalı'}</button>
        <button type="button" class="hb" onclick="reindexMemoryFromModal()" title="Kasayı yeniden indeksle">↻ Senkronize</button>
        <button type="button" class="hb" onclick="closeMemoryModal()">✕</button>
      </div>
    </div>
    <div class="mem-tabs">
      <button type="button" class="mem-tab${_memModalTab==='graph'?' on':''}" onclick="switchMemTab('graph')">🕸️ Zihin Ağacı</button>
      <button type="button" class="mem-tab${_memModalTab==='search'?' on':''}" onclick="switchMemTab('search')">🔍 Ara &amp; Pinle</button>
      <button type="button" class="mem-tab${_memModalTab==='doctor'?' on':''}" onclick="switchMemTab('doctor')">🩺 Hafıza Doktoru</button>
      <button type="button" class="mem-tab${_memModalTab==='recent'?' on':''}" onclick="switchMemTab('recent')">📌 Kalıcı &amp; Geçmiş</button>
      <button type="button" class="mem-tab${_memModalTab==='telemetry'?' on':''}" onclick="switchMemTab('telemetry')">📊 Gözlem</button>
    </div>
    <div id="memTabBody" class="${_memModalTab==='graph'?'':'mem-scroll'}"><div style="color:var(--mut);font-size:12px">Yükleniyor…</div></div>`;
  const body=$('#memTabBody');
  if(_memModalTab==='graph') await renderMemGraphTab(body);
  else if(_memModalTab==='search') renderMemSearchTab(body);
  else if(_memModalTab==='doctor') await renderMemDoctorTab(body,false);
  else if(_memModalTab==='telemetry') await renderMemTelemetryTab(body);
  else await renderMemRecentTab(body);
}
function switchMemTab(t){ _memModalTab=t; renderMemoryModal(); }
async function reindexMemoryFromModal(){
  try{
    const r=await fetch('/api/memory/reindex',{method:'POST'}).then(x=>x.json());
    if(r.ok) toast(`✓ Senkronize edildi (${r.stats.indexed_now} güncellendi, ${r.stats.nodes} not)`);
    renderMemoryModal();
  }catch(e){ toast('⚠ '+e.message); }
}
function renderMemSearchTab(body){
  body.innerHTML=`
    <div style="display:flex;gap:6px">
      <input id="memQIn" class="mem-in" placeholder="Sorgu test et (örn. Laplace dönüşümünü açıkla, PID faz payı)…" value="${escAttr(_memLastQuery)}" onkeydown="if(event.key==='Enter')runMemQuery()">
      <select id="memQScope" class="mem-in" style="width:auto">
        <option value="full">AgyAI / CLI (Tümü)</option>
        <option value="study">AgyStudy / AgyNote</option>
      </select>
      <button type="button" class="ob-btn pri" onclick="runMemQuery()">Test Et</button>
    </div>
    <div id="memQOut" style="display:flex;flex-direction:column;gap:6px"></div>
    <div class="mem-card" style="margin-top:6px">
      <b>📌 Kalıcı Hafızaya Kaydet (Markdown + SQLite)</b>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <input id="memPinTopic" class="mem-in" style="flex:2;min-width:160px" placeholder="Konu başlığı (örn. Kontrol Lab PID Kararı)">
        <select id="memPinScope" class="mem-in" style="flex:1;min-width:120px">
          <option value="global">Global (Hepsi)</option>
          <option value="study">Ders (Study/Note)</option>
          <option value="project">Proje (AgyAI/CLI)</option>
        </select>
        <input id="memPinTags" class="mem-in" style="flex:1;min-width:120px" placeholder="Etiketler (opsiyonel)">
      </div>
      <textarea id="memPinBody" class="mem-in" rows="2" placeholder="Kalıcı formül, karar veya not…"></textarea>
      <div style="display:flex;justify-content:flex-end">
        <button type="button" class="ob-btn pri" onclick="pinMemoryFromModal()">Kaydet</button>
      </div>
    </div>`;
  if(_memLastQuery) runMemQuery();
}
async function runMemQuery(){
  const q=($('#memQIn')&&$('#memQIn').value||'').trim();
  const sc=($('#memQScope')&&$('#memQScope').value)||'full';
  const out=$('#memQOut'); if(!out) return;
  _memLastQuery=q;
  if(!q){ out.innerHTML=''; return; }
  try{
    const r=await fetch(`/api/memory/query?q=${encodeURIComponent(q)}&scope=${encodeURIComponent(sc)}`).then(x=>x.json());
    const gateBadge=r.gate_open
      ?`<span class="mem-badge" style="color:#7bc47f;border-color:#7bc47f">KAPI AÇIK</span>`
      :`<span class="mem-badge">KAPI KAPALI (0 token)</span>`;
    let html=`<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;font:11px var(--mono);color:var(--mut)">
      ${gateBadge}<span>skor: <b>${r.top_score||0}</b> / eşik ${r.threshold||1.15}</span><span>~${r.est_tokens||0} token</span><span>${r.latency_ms||0} ms</span>
    </div>`;
    (r.pinned||[]).forEach(p=>{
      html+=`<div class="mem-card"><div class="mem-card-hd"><b>📌 ${escHtml(p.topic)}</b><span class="mem-badge">${escHtml(p.scope)} · skor ${p.score}</span></div></div>`;
    });
    (r.notes||[]).forEach(n=>{
      html+=`<div class="mem-card"><div class="mem-card-hd"><a href="#" onclick="event.preventDefault();openNoteFromMem('${escAttr(n.path)}','${escAttr(n.title)}')" style="color:var(--cu);font-weight:600">${escHtml(n.title)}</a><span class="mem-badge">hop ${n.hop} · ${escHtml(n.via)} · skor ${n.score}</span></div><div style="color:var(--mut);font-size:11.5px">${escHtml(n.snippet||'')}</div></div>`;
    });
    (r.memories||[]).forEach(m=>{
      html+=`<div class="mem-card"><div class="mem-card-hd"><b>💬 ${escHtml(m.topic)}</b><span class="mem-badge">${escHtml(m.session)} · skor ${m.score}</span></div><div style="color:var(--mut);font-size:11.5px">${escHtml(m.summary||'')}</div></div>`;
    });
    out.innerHTML=html;
  }catch(e){ out.innerHTML=`<div style="color:#f77">⚠ ${escHtml(e.message)}</div>`; }
}
async function pinMemoryFromModal(){
  const topic=($('#memPinTopic')&&$('#memPinTopic').value||'').trim();
  const content=($('#memPinBody')&&$('#memPinBody').value||'').trim();
  const scope=($('#memPinScope')&&$('#memPinScope').value)||'global';
  const tags=($('#memPinTags')&&$('#memPinTags').value||'').trim();
  if(!topic||!content){ toast('Konu ve içerik gerekli'); return; }
  try{
    const r=await api('/api/memory/pin',{scope,topic,content,tags,write_md:true});
    if(r.ok){
      toast('📌 Kalıcı hafızaya ve kasaya kaydedildi');
      loadVault();
      switchMemTab('recent');
    }else toast('⚠ '+(r.error||'Kaydedilemedi'));
  }catch(e){ toast('⚠ '+e.message); }
}
async function renderMemDoctorTab(body,prune){
  try{
    const d=await fetch(`/api/memory/doctor${prune?'?prune=1':''}`).then(x=>x.json());
    if(prune&&d.pruned_count>0) toast(`🧹 ${d.pruned_count} çöp/tekrar sohbet kaydı temizlendi`);
    const sup=d.suppressed_concepts||[], br=d.suspicious_bridges||[], broken=d.broken_wikilinks||[], bl=d.blocklist||[];
    body.innerHTML=`
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span style="font:11.5px var(--mono);color:var(--mut)">${d.total_notes||0} not · ${sup.length} genel kavram baskılı · ${br.length} şüpheli çapraz bağ · ${broken.length} kırık link · ${d.noisy_session_count||0} gürültülü sohbet</span>
        ${d.noisy_session_count?`<button type="button" class="ob-btn" onclick="renderMemDoctorTab($('#memTabBody'),true)">🧹 Gürültülü Sohbetleri Temizle (${d.noisy_session_count})</button>`:''}
      </div>
      <div class="mem-card"><b>⚠ Şüpheli Çapraz-Alan Bağları (Tek Zayıf Kavram)</b>
        ${br.length?br.map(b=>`<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:4px 0;border-top:1px solid var(--line)">
          <span style="font-size:11.5px"><b>${escHtml(b.src_domain)}</b> (${escHtml(b.src_title)}) ↔ <b>${escHtml(b.dst_domain)}</b> (${escHtml(b.dst_title)}) · <code>${escHtml(b.concept)}</code></span>
          <span style="display:flex;gap:4px;flex-shrink:0">
            <button type="button" class="hb" style="font-size:10.5px" onclick="blockMemItem('pair','${escAttr(b.pair_key)}','yanlış çapraz bağ',true)">❌ Çifti Yasakla</button>
            <button type="button" class="hb" style="font-size:10.5px" onclick="blockMemItem('concept','${escAttr(b.concept)}','genel kavram',true)">🚫 Kavramı Yasakla</button>
          </span></div>`).join(''):'<div style="color:var(--mut);font-size:11.5px">Şüpheli çapraz bağ bulunmadı.</div>'}
      </div>
      <div class="mem-card"><b>🔇 Otomatik Baskılanan Genel Kavramlar (&gt;%20 not)</b>
        <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px">${sup.length?sup.map(s=>`<span class="mem-badge">${escHtml(s.concept)} (${s.note_count})</span>`).join(''):'<span style="color:var(--mut);font-size:11.5px">Yok</span>'}</div>
      </div>
      <div class="mem-card"><b>🔗 Kırık [[Wikilink]] Hedefleri</b>
        ${broken.length?broken.slice(0,12).map(w=>`<div style="font:11px var(--mono);color:var(--mut)">${escHtml(w.src)} → [[${escHtml(w.target)}]]</div>`).join(''):'<div style="color:var(--mut);font-size:11.5px">Kırık bağlantı yok.</div>'}
      </div>
      <div class="mem-card"><b>🚫 Engel Listesi (${bl.length})</b>
        ${bl.length?bl.map(x=>`<div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;padding:2px 0">
          <span><span class="mem-badge">${escHtml(x.kind)}</span> <code>${escHtml(x.key)}</code></span>
          <button type="button" class="hb" style="font-size:10.5px" onclick="blockMemItem('${escAttr(x.kind)}','${escAttr(x.key)}','',false)">Geri Al</button>
        </div>`).join(''):'<div style="color:var(--mut);font-size:11.5px">Engelli bağ yok.</div>'}
      </div>`;
  }catch(e){ body.innerHTML=`<div style="color:#f77">⚠ ${escHtml(e.message)}</div>`; }
}
async function blockMemItem(kind,key,reason,add){
  try{
    await api('/api/memory/block',{kind,key,reason,add});
    toast(add?'🚫 Bağ kalıcı olarak yasaklandı':'✓ Yasak kaldırıldı');
    renderMemDoctorTab($('#memTabBody'),false);
  }catch(e){ toast('⚠ '+e.message); }
}
async function renderMemRecentTab(body){
  try{
    const r=await api('/api/memory/recent');
    const pins=r.pinned||[], sess=r.sessions||[];
    body.innerHTML=`
      <div class="mem-card"><b>📌 Kalıcı Hafızalar (${pins.length})</b>
        ${pins.length?pins.map(p=>`<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:5px 0;border-top:1px solid var(--line)">
          <div><b>${escHtml(p.topic)}</b> <span class="mem-badge">${escHtml(p.scope)}</span><div style="color:var(--mut);font-size:11.5px">${escHtml(p.content)}</div></div>
          <button type="button" class="hb" style="font-size:10.5px" onclick="deleteMemItem('pin',${p.id})">Sil</button>
        </div>`).join(''):'<div style="color:var(--mut);font-size:11.5px">Henüz kalıcı hafıza yok.</div>'}
      </div>
      <div class="mem-card"><b>💬 Son Sohbet Hafızaları (${sess.length})</b>
        ${sess.length?sess.map(m=>`<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:5px 0;border-top:1px solid var(--line)">
          <div><b>${escHtml(m.topic)}</b> <span class="mem-badge">${escHtml(m.label)} · ${escHtml(m.scope)}</span><div style="color:var(--mut);font-size:11.5px">${escHtml(m.summary)}</div></div>
          <button type="button" class="hb" style="font-size:10.5px" onclick="deleteMemItem('session',${m.id})">Sil</button>
        </div>`).join(''):'<div style="color:var(--mut);font-size:11.5px">Kayıt yok.</div>'}
      </div>`;
  }catch(e){ body.innerHTML=`<div style="color:#f77">⚠ ${escHtml(e.message)}</div>`; }
}
async function deleteMemItem(kind,id){
  try{
    await api('/api/memory/delete',{kind,id});
    toast('✓ Silindi');
    renderMemRecentTab($('#memTabBody'));
  }catch(e){ toast('⚠ '+e.message); }
}
async function renderMemTelemetryTab(body){
  try{
    const [t, ad]=await Promise.all([
      api('/api/memory/telemetry'),
      api('/api/memory/adapt').catch(()=>null)
    ]);
    const warn=t.schema_warnings||0;
    const hColor=t.health==='ideal'?'#7bc47f':(t.health==='gevşek'?'#e0a458':'var(--mut)');
    const recs=t.recent||[];
    const sb=t.skip_breakdown||{};
    const adSurfs=(ad&&ad.surfaces)||[];
    const adAreas=(ad&&ad.areas)||[];
    const adConcs=(ad&&ad.concepts)||[];
    const h2=ad&&ad.hop2_gain?ad.hop2_gain:{effective:0.55,obs_count:0,active:false};
    const fmtAdRow=(x,lbl)=>`<span class="mem-badge" style="${x.active?'color:#7bc47f;border-color:#7bc47f':''}" title="Ham: ${x.value} · Varsayılan: ${x.default}">${escHtml(lbl)}: <b>${x.effective}</b> (${x.obs_count} gözlem${x.active?'':' · ısınıyor'})</span>`;
    body.innerHTML=`
      ${warn>0?`<div class="mem-card" style="border-color:#e06c75;color:#e06c75"><b>⚠ Hook Şema Uyarısı (${warn})</b><div>agy CLI hook JSON formatı değişmiş olabilir (lastUserInput eksik). Fail-open çalıştı, çökme olmadı.</div></div>`:''}
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <div style="display:flex;gap:6px;flex-wrap:wrap;font:11.5px var(--mono)">
          <span class="mem-badge" style="color:${hColor};border-color:${hColor}">Açılma: %${t.gate_open_pct||0} (${escHtml(t.health||'-')})</span>
          <span class="mem-badge">Ort. Token: ~${t.avg_tokens_when_open||0}</span>
          <span class="mem-badge">Toplam: ~${t.total_est_tokens||0} tok</span>
          <span class="mem-badge">Ort. Hız: ${t.avg_latency_ms||0} ms</span>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          <button type="button" class="hb" onclick="setTelemetryAction('${t.enabled?'off':'on'}')">${t.enabled?'⏸ Gözlemi Kapat':'▶ Gözlemi Aç'}</button>
          <button type="button" class="hb" onclick="setTelemetryAction('clear')">🧹 Temizle</button>
          <button type="button" class="hb" onclick="restoreMemoryBackup()" title="Kasadan kalıcı hafıza ve yasak listesini geri yükle">♻ Yedekten Yükle</button>
        </div>
      </div>
      <div class="mem-card" style="font:11px var(--mono);color:var(--mut)">
        Toplam ${t.total_events||0} olay · Açık: ${t.gate_open_count||0} · Gri bölge: ${sb.gray_zone||0} · Eşik-altı: ${sb.below_threshold||0} · Dedup: ${sb.dedup||0} · Bütçe tavanı: ${sb.budget_cap||0} · AgyDesk bypass: ${sb.agydesk_bypass||0}
      </div>
      <div class="mem-card">
        <div class="mem-card-hd">
          <b>🎛️ Adaptif Parametreler (Genel Çalışma · min ${ad?ad.min_obs:5} gözlem)</b>
          <button type="button" class="hb" style="padding:2px 8px;font-size:11px" onclick="resetAdaptiveMemory()">↺ Adaptif Sıfırla</button>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          ${fmtAdRow({effective:h2.effective,value:h2.value||h2.effective,default:0.55,obs_count:h2.obs_count||0,active:!!h2.active},'2-Adım Yayılım')}
          ${adSurfs.map(s=>fmtAdRow(s,'Yüzey:'+s.key)).join('')}
          ${adAreas.map(a=>fmtAdRow(a,'Alan:'+a.key)).join('')}
        </div>
        ${adConcs.length?`<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px">${adConcs.slice(0,12).map(c=>fmtAdRow(c,'Kavram:'+c.key)).join('')}</div>`:`<div style="color:var(--mut);font-size:11px">Henüz öğrenilmiş parametre yok — kullanımla (örtüşme / × / Evet✓) otomatik şekillenir.</div>`}
      </div>
      <div class="mem-card"><b>Son Kararlar (${recs.length})</b>
        ${recs.length?recs.map(e=>`<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:4px 0;border-top:1px solid var(--line);font-size:11.5px">
          <div style="min-width:0">
            <span class="mem-badge" style="${e.gate_open?'color:#7bc47f;border-color:#7bc47f':''}">${e.gate_open?'AÇIK':'KAPALI'}</span>
            <span class="mem-badge">${escHtml(e.source)}</span>
            <b>${escHtml(e.query_preview||'')}</b>
            <div style="color:var(--mut);font-size:11px">${e.gate_open?`→ ${escHtml(e.top_node||'hafıza')} (~${e.est_tokens} tok)`:`neden: ${escHtml(e.skip_reason)}`} · skor ${e.top_score||0} · ${e.latency_ms||0} ms</div>
          </div>
        </div>`).join(''):'<div style="color:var(--mut);font-size:11.5px">Henüz telemetri kaydı yok.</div>'}
      </div>`;
  }catch(e){ body.innerHTML=`<div style="color:#f77">⚠ ${escHtml(e.message)}</div>`; }
}
async function resetAdaptiveMemory(){
  try{
    await api('/api/memory/adapt',{action:'reset'});
    toast('↺ Adaptif parametreler sıfırlandı');
    renderMemTelemetryTab($('#memTabBody'));
  }catch(e){ toast('⚠ '+e.message); }
}
async function setTelemetryAction(action){
  try{
    await api('/api/memory/telemetry',{action});
    toast(action==='clear'?'🧹 Telemetri temizlendi':(action==='off'?'⏸ Gözlem kapatıldı':'▶ Gözlem açıldı'));
    renderMemTelemetryTab($('#memTabBody'));
  }catch(e){ toast('⚠ '+e.message); }
}
async function restoreMemoryBackup(){
  try{
    const r=await api('/api/memory/restore',{});
    if(r.ok) toast(`♻ Yedekten yüklendi: ${r.restored_pins||0} pin, ${r.restored_blocks||0} yasak`);
    else toast('⚠ '+(r.error||'Yedek bulunamadı'));
    renderMemoryModal();
  }catch(e){ toast('⚠ '+e.message); }
}

function getActiveNoteRelForGraph(){
  try{
    if(typeof notionState!=='undefined'&&notionState.noteId){
      return String(notionState.noteId).replace(/^note:/,'');
    }
  }catch(_){}
  return '';
}

async function renderMemGraphTab(body){
  const focusRel=getActiveNoteRelForGraph();
  if(!focusRel && _memGraphScope==='local') _memGraphScope='global';
  body.innerHTML=`
    <div class="mem-graph-wrap">
      <div class="mem-graph-stage">
        <canvas id="memGraphCanvas"></canvas>
        <div class="mem-graph-hud">
          <div class="mem-graph-seg">
            <button type="button" id="mgLocal" class="${_memGraphScope==='local'?'on':''}" ${focusRel?'':'disabled title="Açık not yok"'}>Bu Not (Yerel)</button>
            <button type="button" id="mgGlobal" class="${_memGraphScope==='global'?'on':''}">Tüm AgyDesk</button>
          </div>
          <div class="mem-graph-seg" style="gap:6px;padding:3px 8px;align-items:center">
            <input id="mgSearch" type="text" placeholder="Düğüm ara…" style="background:none;border:0;outline:0;color:var(--txt);font:12px var(--sans,system-ui);width:125px">
            <label style="display:inline-flex;align-items:center;gap:4px;font:11px var(--sans,system-ui);color:var(--mut);cursor:pointer"><input id="mgWeak" type="checkbox" checked style="accent-color:var(--cu)"> Zayıf köprüler</label>
          </div>
        </div>
        <div class="mem-graph-zoom">
          <button type="button" class="mem-graph-zbtn" id="mgZIn" title="Yakınlaştır">+</button>
          <button type="button" class="mem-graph-zbtn" id="mgZOut" title="Uzaklaştır">−</button>
          <button type="button" class="mem-graph-zbtn" id="mgZReset" title="Ortala">⌖</button>
        </div>
      </div>
      <div class="mem-graph-side">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
          <small style="font:600 10.5px var(--mono);color:var(--cu)" id="mgSelDomain">SİNAPTİK DÜĞÜM</small>
          <span style="font:10.5px var(--mono);color:var(--mut)" id="mgCount"></span>
        </div>
        <div style="font:600 13px var(--sans,system-ui);color:var(--txt);word-break:break-word" id="mgSelTitle">Yükleniyor…</div>
        <div style="font:11px var(--mono);color:var(--mut)" id="mgSelMeta"></div>
        <button type="button" class="ob-btn pri" id="mgOpenBtn" style="display:none;padding:5px 10px;font-size:11.5px">📄 Notu Aç</button>
        <div style="font:600 10.5px var(--mono);color:var(--mut);margin-top:4px">BAĞLANTILAR</div>
        <div class="mem-graph-edges" id="mgEdgeList"></div>
      </div>
    </div>`;

  let data={ok:false,nodes:[],edges:[]};
  try{
    const qs=`scope=${encodeURIComponent(_memGraphScope)}&focus=${encodeURIComponent(focusRel)}&limit=180`;
    data=await api(`/api/memory/graph?${qs}`);
  }catch(e){
    body.innerHTML=`<div style="color:#f77;padding:12px">⚠ Graf yüklenemedi: ${escHtml(e.message)}</div>`;
    return;
  }

  const nodes=(data.nodes||[]).map(n=>({...n,x:null,y:null,vx:0,vy:0,r:n.is_focus?14:(n.kind==='pin'?11:Math.max(6,Math.min(12,6+Math.sqrt(n.word_count||0)/18)))}));
  const edges=data.edges||[];
  const byId=Object.fromEntries(nodes.map(n=>[n.id,n]));
  const PAL=['#f59e0b','#60a5fa','#34d399','#a78bfa','#38bdf8','#f472b6'];
  const domColor=d=>{
    if(d==='memory') return '#fb7185';
    let h=0; for(let i=0;i<d.length;i++) h=(h*31+d.charCodeAt(i))|0;
    return PAL[Math.abs(h)%PAL.length];
  };

  const countEl=$('#mgCount');
  if(countEl) countEl.textContent=`${nodes.length} · ${edges.length}`;

  const canvas=$('#memGraphCanvas');
  if(!canvas) return;
  const ctx=canvas.getContext('2d');
  let zoom=1, panX=0, panY=0, showWeak=true, searchQ='';
  let selectedId=(nodes.find(n=>n.is_focus)||nodes[0]||{}).id||'';
  let hoveredId='', dragNode=null, panning=false, lastPt=null;

  function resize(){
    const rect=canvas.parentElement.getBoundingClientRect();
    const dpr=window.devicePixelRatio||1;
    canvas.width=Math.max(1,rect.width*dpr);
    canvas.height=Math.max(1,rect.height*dpr);
  }
  function layout(){
    const dpr=window.devicePixelRatio||1;
    const W=canvas.width/dpr, H=canvas.height/dpr, cx=W/2, cy=H/2;
    nodes.forEach((n,i)=>{
      if(n.x!=null) return;
      if(n.is_focus){ n.x=cx; n.y=cy; return; }
      const ang=i*2.39996, rad=_memGraphScope==='local'?(95+(i%3)*42):(60+Math.sqrt(i+1)*24);
      n.x=cx+Math.cos(ang)*rad; n.y=cy+Math.sin(ang)*rad;
    });
  }
  function activeEdges(){ return edges.filter(e=>showWeak||!e.weak); }
  function selectNode(id){
    selectedId=id;
    const n=byId[id];
    const tEl=$('#mgSelTitle'), dEl=$('#mgSelDomain'), mEl=$('#mgSelMeta'), oBtn=$('#mgOpenBtn'), list=$('#mgEdgeList');
    if(!n||!list) return;
    dEl.textContent=(n.kind==='pin'?'KALICI HAFIZA':(n.domain||'GENEL')).toUpperCase();
    tEl.textContent=n.label||n.id;
    const rel=activeEdges().filter(e=>e.src===id||e.dst===id);
    mEl.textContent=`${n.folder||'kök'} · ${rel.length} sinaps`;
    if(oBtn){
      if(n.kind==='note'){
        oBtn.style.display='inline-flex';
        oBtn.onclick=()=>openNoteFromMem(n.id,n.label);
      }else{
        oBtn.style.display='none';
      }
    }
    list.innerHTML='';
    rel.slice(0,30).forEach(e=>{
      const oid=e.src===id?e.dst:e.src, o=byId[oid];
      if(!o) return;
      const row=document.createElement('div');
      row.className='mem-graph-edge';
      row.innerHTML=`<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${e.weak?'⚡ ':''}${escHtml(o.label||o.id)}</span><span style="font:600 10.5px var(--mono);color:var(--cu)">${Number(e.weight||0).toFixed(2)}</span>`;
      row.onclick=()=>selectNode(o.id);
      list.appendChild(row);
    });
  }
  function step(){
    const dpr=window.devicePixelRatio||1, W=canvas.width/dpr, H=canvas.height/dpr, cx=W/2, cy=H/2;
    const lim=Math.min(nodes.length,180);
    for(let i=0;i<lim;i++){
      const a=nodes[i];
      if(a!==dragNode){ a.vx+=(cx-a.x)*0.0006; a.vy+=(cy-a.y)*0.0006; }
      for(let j=i+1;j<lim;j++){
        const b=nodes[j], dx=a.x-b.x, dy=a.y-b.y, d2=dx*dx+dy*dy+0.1;
        if(d2<26000){
          const f=950/d2, d=Math.sqrt(d2), fx=(dx/d)*f, fy=(dy/d)*f;
          if(a!==dragNode){ a.vx+=fx; a.vy+=fy; }
          if(b!==dragNode){ b.vx-=fx; b.vy-=fy; }
        }
      }
    }
    activeEdges().forEach(e=>{
      const a=byId[e.src], b=byId[e.dst];
      if(!a||!b) return;
      const dx=b.x-a.x, dy=b.y-a.y, d=Math.sqrt(dx*dx+dy*dy)||1, target=e.weak?155:95, f=(d-target)*0.01;
      const fx=(dx/d)*f, fy=(dy/d)*f;
      if(a!==dragNode){ a.vx+=fx; a.vy+=fy; }
      if(b!==dragNode){ b.vx-=fx; b.vy-=fy; }
    });
    nodes.forEach(n=>{ if(n!==dragNode){ n.vx*=0.82; n.vy*=0.82; n.x+=n.vx; n.y+=n.vy; } });
  }
  function draw(){
    const dpr=window.devicePixelRatio||1, W=canvas.width/dpr, H=canvas.height/dpr;
    ctx.save(); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,W,H);
    ctx.translate(W/2+panX,H/2+panY); ctx.scale(zoom,zoom); ctx.translate(-W/2,-H/2);
    const focus=hoveredId||selectedId, q=searchQ.toLowerCase();
    activeEdges().forEach(e=>{
      const a=byId[e.src], b=byId[e.dst]; if(!a||!b) return;
      const rel=(e.src===focus||e.dst===focus);
      ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y);
      ctx.setLineDash(e.weak?[4,4]:[]);
      ctx.strokeStyle=rel?'rgba(245,158,11,0.8)':(e.weak?'rgba(251,113,133,0.28)':'rgba(255,255,255,0.14)');
      ctx.lineWidth=rel?1.8:1; ctx.stroke();
    });
    ctx.setLineDash([]);
    nodes.forEach(n=>{
      const match=!q||(n.label||'').toLowerCase().includes(q)||(n.id||'').toLowerCase().includes(q);
      const isSel=n.id===selectedId, isHov=n.id===hoveredId, col=domColor(n.domain||'');
      ctx.globalAlpha=match?1:0.16;
      if(isSel||isHov){ ctx.beginPath(); ctx.arc(n.x,n.y,n.r+5,0,Math.PI*2); ctx.fillStyle=col+'33'; ctx.fill(); }
      ctx.beginPath(); ctx.arc(n.x,n.y,n.r,0,Math.PI*2);
      ctx.fillStyle=isSel?col:'#171c26'; ctx.fill();
      ctx.lineWidth=isSel?2.2:1.5; ctx.strokeStyle=col; ctx.stroke();
      if(isSel||isHov||n.is_focus||zoom>=0.95){
        ctx.font=(isSel?'600 ':'500 ')+'10.5px "JetBrains Mono",Consolas,monospace';
        ctx.fillStyle=isSel?'#fff':'#cbd5e1'; ctx.textAlign='center';
        const lbl=(n.label||n.id); ctx.fillText(lbl.length>26?lbl.slice(0,24)+'…':lbl,n.x,n.y+n.r+12);
      }
    });
    ctx.globalAlpha=1; ctx.restore();
  }
  function toWorld(cx,cy){
    const rect=canvas.getBoundingClientRect(), W=rect.width, H=rect.height;
    return { x:(cx-rect.left-(W/2+panX))/zoom+W/2, y:(cy-rect.top-(H/2+panY))/zoom+H/2 };
  }
  function hit(wx,wy){
    for(let i=nodes.length-1;i>=0;i--){
      const n=nodes[i], dx=wx-n.x, dy=wy-n.y;
      if(dx*dx+dy*dy<=(n.r+6)*(n.r+6)) return n;
    }
    return null;
  }

  canvas.onmousedown=e=>{
    const w=toWorld(e.clientX,e.clientY), n=hit(w.x,w.y);
    lastPt={x:e.clientX,y:e.clientY};
    if(n){ dragNode=n; selectNode(n.id); } else { panning=true; }
  };
  canvas.onmousemove=e=>{
    if(dragNode){ const w=toWorld(e.clientX,e.clientY); dragNode.x=w.x; dragNode.y=w.y; }
    else if(panning&&lastPt){ panX+=e.clientX-lastPt.x; panY+=e.clientY-lastPt.y; lastPt={x:e.clientX,y:e.clientY}; }
    else{ const w=toWorld(e.clientX,e.clientY), h=hit(w.x,w.y); hoveredId=h?h.id:''; canvas.style.cursor=h?'pointer':'grab'; }
  };
  canvas.onmouseup=()=>{ dragNode=null; panning=false; };
  canvas.onmouseleave=()=>{ dragNode=null; panning=false; };
  canvas.ondblclick=e=>{ const w=toWorld(e.clientX,e.clientY), n=hit(w.x,w.y); if(n&&n.kind==='note') openNoteFromMem(n.id,n.label); };
  canvas.addEventListener('wheel',e=>{ e.preventDefault(); zoom=Math.max(0.35,Math.min(2.6,zoom*(e.deltaY<0?1.1:0.9))); },{passive:false});

  $('#mgLocal').onclick=()=>{ if(focusRel){ _memGraphScope='local'; renderMemGraphTab(body); } };
  $('#mgGlobal').onclick=()=>{ _memGraphScope='global'; renderMemGraphTab(body); };
  $('#mgWeak').onchange=e=>{ showWeak=e.target.checked; selectNode(selectedId); };
  $('#mgSearch').oninput=e=>{ searchQ=e.target.value.trim(); };
  $('#mgZIn').onclick=()=>{ zoom=Math.min(2.6,zoom*1.18); };
  $('#mgZOut').onclick=()=>{ zoom=Math.max(0.35,zoom/1.18); };
  $('#mgZReset').onclick=()=>{ zoom=1; panX=0; panY=0; };

  resize(); layout();
  if(selectedId) selectNode(selectedId);
  else if($('#mgSelTitle')) $('#mgSelTitle').textContent='Kasa boş (indeks yok)';
  const tick=()=>{
    if(!document.body.contains(canvas)){ _memGraphRaf=0; return; }
    step(); draw();
    _memGraphRaf=requestAnimationFrame(tick);
  };
  _memGraphRaf=requestAnimationFrame(tick);
}
