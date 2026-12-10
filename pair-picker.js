import {searchSpots,MAX_WATCHLIST} from './spot-catalog.js';

export function createPairPicker({root,loadCatalog,onSelect,onAdd}){
 const doc=root.ownerDocument,by=id=>root.querySelector('#'+id);
 const toggle=by('pair-toggle'),menu=by('pair-menu'),watchBox=by('pair-watch-options'),query=by('pair-query'),add=by('pair-add'),search=by('pair-search-panel'),results=by('pair-results'),status=by('pair-picker-status'),summary=by('pair-search-summary'),back=by('pair-back'),retry=by('pair-retry');
 let watched=[],selected='',catalog=[],catalogReady=false,catalogStale=false,loading=null,loadError='',addError='',picked=null,adding=false,open=false,searching=false,highlight=-1,shown=[];
 function label(id){return id.replace(/-USDT$/,'/USDT');}
 function announce(text,error=false){if(status.textContent!==text)status.textContent=text;status.classList.toggle('is-error',error);}
 function position(){const room=(doc.defaultView?.innerHeight||700)-(toggle.getBoundingClientRect?.().bottom||150)-16;menu.style.setProperty('--picker-room',Math.max(200,room)+'px');}
 function close(focus=false){open=false;searching=false;menu.hidden=true;toggle.setAttribute('aria-expanded','false');query.setAttribute('aria-expanded','false');if(focus)toggle.focus();}
 function renderWatch(){
  watchBox.replaceChildren();by('pair-watch-count').textContent=`已监控 ${watched.length}/${MAX_WATCHLIST}`;
  for(const id of watched){const button=doc.createElement('button');button.type='button';button.className='pair-watch-option';button.setAttribute('role','option');button.setAttribute('aria-selected',String(id===selected));const name=doc.createElement('span'),badge=doc.createElement('span');name.textContent=id;badge.textContent=id===selected?'当前':'';button.append(name,badge);button.addEventListener('click',()=>{onSelect(id);close(true);});watchBox.append(button);}
  if(!watched.length){const empty=doc.createElement('div');empty.className='pair-empty';empty.textContent='还没有监控交易对，可在下方添加';watchBox.append(empty);}
 }
 function updateAdd(){
  const duplicate=Boolean(picked&&watched.includes(picked.instId)),full=watched.length>=MAX_WATCHLIST;
  add.disabled=adding||!picked||duplicate||full;
  add.textContent=adding?'…':'＋';query.disabled=adding;
  add.setAttribute('aria-label',picked?'加入监控 '+label(picked.instId):'加入监控');
  if(adding)announce('正在加入监控…');
  else if(addError)announce(addError,true);
  else if(full)announce(`已达到 ${MAX_WATCHLIST} 个监控上限，请先在设置中移除一个`);
  else if(duplicate)announce('这个交易对已在监控列表中');
  else if(picked)announce(`已选择 ${label(picked.instId)}，点击右侧“＋”加入`);
  else if(!loadError)announce('选中搜索结果后，点击“＋”加入监控');
 }
 function choose(row){
  if(row.added||adding)return;addError='';picked=row;query.value=label(row.instId);searching=false;search.hidden=true;watchBox.hidden=false;by('pair-watch-header').hidden=false;query.setAttribute('aria-expanded','false');query.removeAttribute('aria-activedescendant');updateAdd();if(!add.disabled)add.focus();
 }
 function paintHighlight(){
  for(const [i,el] of [...results.querySelectorAll('[role="option"]')].entries()){el.classList.toggle('is-highlighted',i===highlight);el.setAttribute('aria-selected',String(i===highlight));}
  const option=results.querySelectorAll('[role="option"]')[highlight];if(option){query.setAttribute('aria-activedescendant',option.id);option.scrollIntoView?.({block:'nearest'});}else query.removeAttribute('aria-activedescendant');
 }
 function renderSearch(){
  results.replaceChildren();highlight=-1;query.removeAttribute('aria-activedescendant');retry.hidden=!loadError&&!catalogReady;retry.textContent=loadError?'重试':'刷新';
  if(loading&&!catalogReady){summary.textContent='正在读取欧易现货目录…';return;}
  if(loadError&&!catalogReady){summary.textContent='暂时无法读取现货目录';announce('目录读取失败，请点“重试”',true);return;}
  const found=searchSpots(catalog,query.value,watched);shown=found.items;
  summary.textContent=`欧易 USDT 现货 · ${found.total} 个匹配${found.total>shown.length?'，显示前 '+shown.length+' 个':''}${catalogStale?' · 缓存目录':''}`;
  if(!shown.length){const empty=doc.createElement('div');empty.className='pair-empty';empty.textContent='没有找到匹配的 USDT 现货，试试币种简称';results.append(empty);}
  shown.forEach((row,i)=>{const button=doc.createElement('button');button.type='button';button.id='pair-result-'+i;button.className='pair-result';button.setAttribute('role','option');button.setAttribute('aria-selected','false');button.setAttribute('aria-disabled',String(row.added));button.disabled=row.added;
   const group=doc.createElement('span'),primary=doc.createElement('strong'),secondary=doc.createElement('small'),badge=doc.createElement('span');primary.textContent=label(row.instId);secondary.textContent=row.name!==row.baseCcy?row.name+' · '+row.category:row.category;group.append(primary,secondary);badge.className='pair-result-badge';badge.textContent=row.added?'已添加':'现货';button.append(group,badge);button.addEventListener('click',()=>choose(row));results.append(button);
  });
 }
 async function ensureCatalog(force=false){
  if(loading)return loading;if(catalogReady&&!force){renderSearch();return;}
  loadError='';loading=Promise.resolve().then(()=>loadCatalog(force));renderSearch();
  try{const payload=await loading;if(!Array.isArray(payload?.items))throw new Error('目录格式异常');catalog=payload.items;catalogReady=true;catalogStale=Boolean(payload.stale);}
  catch(error){loadError=error.message||'目录读取失败';if(catalogReady)catalogStale=true;}
  finally{loading=null;if(open&&searching)renderSearch();updateAdd();}
 }
 function showSearch(){if(adding)return;open=true;menu.hidden=false;toggle.setAttribute('aria-expanded','true');searching=true;search.hidden=false;watchBox.hidden=true;by('pair-watch-header').hidden=true;query.setAttribute('aria-expanded','true');position();renderSearch();ensureCatalog();}
 function showMenu(){open=true;menu.hidden=false;toggle.setAttribute('aria-expanded','true');searching=false;search.hidden=true;watchBox.hidden=false;by('pair-watch-header').hidden=false;renderWatch();updateAdd();position();}
 async function addChosen(){
  if(adding||add.disabled||!picked)return;const candidate=picked;adding=true;addError='';updateAdd();
  try{await onAdd(candidate);picked=null;query.value='';loadError='';close(true);}
  catch(error){addError=error.message||'加入失败，请重试';announce(addError,true);}
  finally{adding=false;query.disabled=false;add.disabled=!picked||watched.includes(picked.instId)||watched.length>=MAX_WATCHLIST;add.textContent='＋';}
 }
 toggle.addEventListener('click',()=>open?close():showMenu());
 toggle.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();showMenu();const choices=watchBox.querySelectorAll('[role="option"]');(e.key==='ArrowUp'?choices[choices.length-1]:choices[0])?.focus();}});
 query.addEventListener('focus',showSearch);
 query.addEventListener('input',()=>{picked=null;addError='';updateAdd();if(!searching)showSearch();else renderSearch();});
 query.addEventListener('keydown',e=>{
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(!searching)showSearch();const indices=shown.map((x,i)=>x.added?-1:i).filter(i=>i>=0);if(!indices.length)return;const current=indices.indexOf(highlight),next=e.key==='ArrowDown'?(current+1)%indices.length:(current<=0?indices.length-1:current-1);highlight=indices[next];paintHighlight();}
  else if(e.key==='Enter'){e.preventDefault();if(!searching)return;const row=highlight>=0?shown[highlight]:shown.find(x=>!x.added);if(row)choose(row);}
 });
 root.addEventListener('keydown',e=>{if(e.key==='Escape'&&open){e.preventDefault();close(true);}if(watchBox.contains(e.target)&&['ArrowDown','ArrowUp','Home','End'].includes(e.key)){const choices=[...watchBox.querySelectorAll('[role="option"]')],i=choices.indexOf(e.target);if(i<0)return;e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?choices.length-1:(i+(e.key==='ArrowDown'?1:choices.length-1))%choices.length;choices[next]?.focus();}});
 add.addEventListener('click',addChosen);
 back.addEventListener('click',()=>{searching=false;search.hidden=true;watchBox.hidden=false;by('pair-watch-header').hidden=false;query.setAttribute('aria-expanded','false');renderWatch();(watchBox.querySelector('[aria-selected="true"]')||watchBox.querySelector('[role="option"]')||toggle).focus();});
 retry.addEventListener('click',()=>ensureCatalog(true));
 const outside=e=>{if(open&&!root.contains(e.target))close();};doc.addEventListener('pointerdown',outside);
 const focusOutside=e=>{if(open&&!root.contains(e.target))close();};doc.addEventListener('focusin',focusOutside);
 const resize=()=>{if(open)position();};doc.defaultView?.addEventListener('resize',resize);
 return{update(ids,id){const changed=ids.join('|')!==watched.join('|'),selectionChanged=id!==selected;watched=[...ids];selected=id;by('pair-current').textContent=id||'选择交易对';if(changed||selectionChanged)renderWatch();if(open&&searching&&changed)renderSearch();updateAdd();},close,destroy(){doc.removeEventListener('pointerdown',outside);doc.removeEventListener('focusin',focusOutside);doc.defaultView?.removeEventListener('resize',resize);}};
}
