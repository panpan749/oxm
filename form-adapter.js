/* Opens verified order editors and fills fields. Never clicks confirmation,
   buy, sell, cancellation or order-submission controls. */
(() => {
 const clean=s=>String(s??'').replace(/\s+/g,' ').trim();
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const editProof=new WeakMap();
 const editNames=/^(修改|编辑|修改参数|Edit|Modify|Amend|Amend parameters)$/i;
 const stripCount=s=>clean(s).replace(/\s*[（(]\s*[\d,]+\s*[）)]\s*$/,'');
 const protectionTabName=/^(止盈止损|止盈\/止损|TP\/SL|Take.profit\/Stop.loss)$/i;
 const patterns={price:/^(价格|Price)(\s*\([^)]*\))?$/i,quantity:/^(Size|数量|Quantity)(\s*\([^)]*\))?$/i,tp:/^(止盈|止盈触发价|Take.profit|TP trigger price)(\s*\([^)]*\))?$/i,stop:/^(止损|止损触发价|Stop.loss|SL trigger price)(\s*\([^)]*\))?$/i};
 const sectionNames={stop:/^(止损|Stop.loss|SL)$/i,tp:/^(止盈|Take.profit|TP)$/i};
 function route(path){const m=path.match(/(?:^|\/)trade-(spot|swap)\/([a-z0-9-]+)\/?$/i);return m?{type:m[1].toLowerCase(),instId:m[2].toUpperCase()}:null;}
 function visible(el){
  if(!el)return false;
  for(let p=el;p&&p.nodeType===1;p=p.parentElement){
   if(p.hidden||p.getAttribute('aria-hidden')==='true')return false;
   const style=p.ownerDocument.defaultView.getComputedStyle?.(p);
   if(style&&(style.display==='none'||style.visibility==='hidden'))return false;
  }
  if(typeof el.getClientRects==='function'&&!el.getClientRects().length)return false;
  return true;
 }
 function label(el){return clean(el.getAttribute('aria-label')||el.getAttribute('placeholder')||[...(el.labels||[])].map(x=>x.textContent).join(' ')||el.getAttribute('name')||'');}
 function inputs(scope){return [...scope.querySelectorAll('input')].filter(x=>visible(x)&&!['hidden','checkbox','radio','submit','button','password'].includes(x.type)&&!x.disabled&&!x.readOnly);}
 function fields(scope,pattern){return inputs(scope).filter(x=>pattern.test(label(x)));}
 function unique(scope,pattern,name){const all=fields(scope,pattern);if(all.length!==1)throw new Error(`${name}输入框无法唯一识别，已停止预填`);return all[0];}
 function nvalue(el){if(!el||clean(el.value)==='')return null;const n=Number(String(el.value).replace(/,/g,''));return Number.isFinite(n)?n:null;}
 function near(a,b,tolerance){return a!==null&&b!==null&&Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.abs(Number(a)-Number(b))<=tolerance+1e-10;}
 function setInput(el,value){
  const win=el.ownerDocument.defaultView,descriptor=Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,'value');
  if(descriptor?.set)descriptor.set.call(el,String(value));else el.value=String(value);
  const event=typeof win.InputEvent==='function'?new win.InputEvent('input',{bubbles:true,inputType:'insertReplacementText',data:String(value)}):new win.Event('input',{bubbles:true});
  el.dispatchEvent(event);el.dispatchEvent(new win.Event('change',{bubbles:true}));
 }
 function currentSide(doc){const selected=[...doc.querySelectorAll('[role="tab"][aria-selected="true"]')].filter(visible).map(x=>clean(x.textContent));if(selected.some(x=>/^(买入|Buy)$/i.test(x)))return'buy';if(selected.some(x=>/^(卖出|Sell)$/i.test(x)))return'sell';return null;}
 function currentOrderType(doc){const texts=[...doc.querySelectorAll('[role="tab"][aria-selected="true"],button')].filter(visible).map(x=>clean(x.textContent));if(texts.some(t=>/^(市价委托|Market|Market order)$/i.test(t))&&!fields(doc,patterns.price).length)return'market';if(fields(doc,patterns.price).length===1&&texts.some(t=>/^(限价委托|Limit|Limit order)$/i.test(t)))return'limit';return null;}
 function textFragments(el){const parts=[];function walk(node){if(node.nodeType===3){parts.push(node.textContent);return;}if(node.nodeType!==1)return;if(node.hidden||node.getAttribute('aria-hidden')==='true'||['SCRIPT','STYLE'].includes(node.tagName))return;for(const child of node.childNodes)walk(child);}walk(el);return parts;}
 function renderedText(el){if(typeof el.innerText==='string'&&el.innerText.trim())return el.innerText;return textFragments(el).join(' ');}
 function containsPair(el,id){const text=clean(renderedText(el)).toUpperCase().replace(/\s*\/\s*/g,'-');const escaped=id.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp(`(^|[^A-Z0-9-])${escaped}($|[^A-Z0-9-])`).test(text);}
 function isSell(el){return /卖出|\bSell\b/i.test(el.textContent);}
 function assertContext(doc,path,draft){
  if(doc.defaultView?.location?.origin==='https://www.okx.com')path=doc.defaultView.location.pathname;
  const r=route(path);if(!r||r.instId!==draft.instId)throw new Error('页面交易对与草稿不一致');
  if(r.type!=='spot'||draft.instType!=='SPOT')throw new Error('初版合约支持分析，网页预填尚未开放');
  const headings=[...doc.querySelectorAll('h1,[role="heading"]')].filter(visible);
  const active=dialogs(doc),loadingEditor=draft.kind==='AMEND_STOP'&&draft.expected?.verified&&active.length===1&&/加载中|正在加载|\bLoading\b/i.test(renderedText(active[0]));
  if(!headings.some(x=>containsPair(x,draft.instId))&&!(draft.kind==='AMEND_STOP'&&active.some(x=>containsPair(x,draft.instId)))&&!loadingEditor)throw new Error('页面标题尚未确认交易对，暂不预填');
  const margin=[...doc.querySelectorAll('[role="switch"],input[type="checkbox"]')].filter(x=>visible(x)&&/杠杆|margin/i.test(label(x)||x.parentElement?.textContent));
  if(margin.some(x=>x.checked||x.getAttribute('aria-checked')==='true'))throw new Error('页面已开启杠杆，请先关闭再预填');
  if(Date.now()>draft.expiresAt)throw new Error('草稿已过期，请刷新行情');
 }
 function dialogs(doc){const all=[...new Set([...doc.querySelectorAll('[role="dialog"],[aria-modal="true"]')])].filter(visible);return all.filter(x=>!all.some(y=>y!==x&&x.contains(y)));}
 function sectionHeadings(scope,kind){return [...scope.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],label,span,div,p,section')].filter(x=>visible(x)&&(sectionNames[kind].test(clean(x.textContent))||sectionNames[kind].test(clean([...x.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(' ')))));}
 function isTriggerInput(input){
  const name=label(input);if(/涨跌幅|变化|百分|%|ROI|change|percent/i.test(name))return false;
  if(/^(触发价|触发价格|Trigger price|Price|价格)(\s*\([^)]*\))?$/i.test(name))return true;
  for(let p=input.parentElement,n=0;p&&n<3;p=p.parentElement,n++){
   const txt=clean(p.textContent);if(!txt||txt.length>90)continue;
   if(/涨跌幅|%|ROI|percent/i.test(txt))return false;
   if(/触发价|Trigger price/i.test(txt))return true;
  }
  return false;
 }
 function triggerField(scope,kind,optional=false){
  const direct=fields(scope,patterns[kind]);if(direct.length===1)return direct[0];if(direct.length>1)throw new Error('编辑窗口中存在多个'+(kind==='stop'?'止损':'止盈')+'输入框');
  const found=new Set(),other=kind==='stop'?'tp':'stop';
  for(const heading of sectionHeadings(scope,kind)){
   for(let p=heading.querySelector('input')?heading:heading.parentElement;p&&scope.contains(p);p=p.parentElement){
    if(sectionHeadings(p,other).length)break;
    const candidates=inputs(p).filter(isTriggerInput);
    if(candidates.length===1){found.add(candidates[0]);break;}
    if(p===scope)break;
   }
  }
  // OKX renders section title, input group and summary as siblings under one
  // shared container. Associate each trigger with the nearest preceding TP/SL
  // heading in DOM order, instead of requiring a dedicated ancestor section.
  if(!found.size){
   const ordered=[...scope.querySelectorAll('*')],indices=new Map(ordered.map((el,index)=>[el,index]));
   const markers=['tp','stop'].flatMap(type=>sectionHeadings(scope,type).map(el=>({type,index:indices.get(el)}))).sort((a,b)=>a.index-b.index);
   for(const input of inputs(scope).filter(isTriggerInput)){
    const before=markers.filter(marker=>marker.index<indices.get(input)).at(-1);
    if(before?.type===kind)found.add(input);
   }
  }
  if(found.size===1)return[...found][0];if(optional&&!found.size)return null;
  throw new Error(`无法唯一识别${kind==='stop'?'止损':'止盈'}分区的“触发价”，不会填写涨跌幅或其他字段`);
 }
 function readEditor(scope){return{stop:triggerField(scope,'stop'),tp:triggerField(scope,'tp',true),quantity:fields(scope,/^(Size|数量|Quantity|Amount)(\s*\([^)]*\))?$/i)};}
 function currentEditor(doc){const active=dialogs(doc);return active.length===1?active[0]:null;}
 async function waitEditorReady(doc,path,draft){
  const until=Math.min(Date.now()+10000,draft.expiresAt-100);let lastProblem='字段仍在加载';
  while(Date.now()<until){
   assertContext(doc,path,draft);const active=dialogs(doc);
   if(active.length>1)throw new Error('存在多个编辑窗口，未填写');
   if(active.length===1){
    const scope=active[0],text=clean(renderedText(scope));
    const loading=/加载中|正在加载|\bLoading\b/i.test(text)||scope.getAttribute('aria-busy')==='true'||Boolean(scope.querySelector('[aria-busy="true"]'));
    if(!loading){
     if(!containsPair(scope,draft.instId)||!isSell(scope)){
      if(/[A-Z0-9]+\s*[/-]\s*USDT/i.test(text))throw new Error('当前编辑窗口的交易对或卖出方向与保护单不一致');
      lastProblem='等待交易对与方向加载';
     }else{
      try{const fields=readEditor(scope);if(nvalue(fields.stop)>0&&(!draft.expected?.takeProfit||nvalue(fields.tp)>0))return scope;lastProblem='触发价尚未初始化';}catch(e){lastProblem=e.message;}
     }
    }else lastProblem='欧易正在加载保护单参数';
   }
   await sleep(100);
  }
  const error=new Error('编辑窗口尚未准备好：'+lastProblem);error.code='EDITOR_NOT_READY';throw error;
 }
 function explicitId(scope,id){
  const attrs=['data-algo-id','data-order-id','data-row-key','data-row-id'];
  const elements=[scope,...scope.querySelectorAll(attrs.map(a=>`[${a}]`).join(','))];
  if(elements.some(el=>attrs.some(a=>el.getAttribute(a)===String(id))))return true;
  return clean(scope.textContent).split(/[^A-Za-z0-9_-]+/).includes(String(id));
 }
 function fingerprint(scope,draft,{proof=false}={}){
  const expected=draft.expected;
  if(!draft.algoId||!expected?.verified||expected.algoId!==String(draft.algoId)||expected.instId!==draft.instId)throw new Error('账户尚未唯一确认这条保护单，请刷新账户后重试');
  if(!containsPair(scope,draft.instId)||!isSell(scope))throw new Error('当前编辑窗口的交易对或卖出方向与保护单不一致');
  const stated=[scope,...scope.querySelectorAll('[data-algo-id],[data-order-id]')].flatMap(el=>[el.getAttribute('data-algo-id'),el.getAttribute('data-order-id')]).filter(Boolean);
  const labelId=clean(scope.textContent).match(/(?:订单号|委托编号|Order ID|Algo ID)\s*[:：]?\s*([A-Za-z0-9_-]{4,})/i)?.[1];if(labelId)stated.push(labelId);
  if(stated.some(id=>id!==String(draft.algoId)))throw new Error('弹窗显示的是另一条订单，未修改参数');
  const f=readEditor(scope),oldStop=nvalue(f.stop),oldTp=nvalue(f.tp),qty=f.quantity.length===1?nvalue(f.quantity[0]):null;
  const tolerance=(draft.tick||.000001)/2;
  if(!near(oldStop,expected.stop,tolerance)){
   const prior=editProof.get(scope);
   if(!(prior?.algoId===draft.algoId&&near(oldStop,prior.filledStop,tolerance)))throw new Error('弹窗原止损与账户记录不一致，可能已经修改或选中了另一条委托');
  }
  if(expected.takeProfit!==null&&expected.takeProfit!==undefined&&!near(oldTp,expected.takeProfit,tolerance))throw new Error('弹窗原止盈与账户记录不一致，暂不覆盖');
  if(qty!==null&&!near(qty,expected.quantity,(draft.lot||.000001)/2))throw new Error('弹窗数量与这条保护单不一致');
  if(!explicitId(scope,draft.algoId)&&!proof&&expected.priceMatches!==1&&qty===null)throw new Error('有多条保护单使用相同价格，无法唯一确认此弹窗');
  return{fields:f,oldStop,oldTp,qty};
 }
 function numericTokens(el){
  const numbers=[renderedText(el),...textFragments(el)].flatMap(text=>{
   const tokens=clean(text).match(/-?\d+(?:,\d{3})*(?:\.\d+)?(?:e[+-]?\d+)?/gi)||[];
   return tokens.map(x=>Number(x.replace(/,/g,''))).filter(Number.isFinite);
  });
  return [...new Set(numbers)];
 }
 function controlName(el){return clean(el.getAttribute('aria-label')||el.textContent||label(el)).replace(/[\uE000-\uF8FF]/g,'').trim();}
 function rowMatches(row,draft){
  if(row===row.ownerDocument.body||row===row.ownerDocument.documentElement||row.querySelector('#traildesk-extension-panel')||row.closest('[role="dialog"],[aria-modal="true"]'))return false;
  if(inputs(row).length)return false;
  if(explicitId(row,draft.algoId))return true;
  if(!containsPair(row,draft.instId)||!isSell(row))return false;
  const e=draft.expected,nums=numericTokens(row),has=(v,tol)=>v!==null&&v!==undefined&&nums.some(n=>near(n,v,tol));
  return has(e.stop,draft.tick/2)&&(e.takeProfit===null||e.takeProfit===undefined||has(e.takeProfit,draft.tick/2))&&(e.priceMatches===1||has(e.quantity,draft.lot/2));
 }
 function editorCandidates(doc,draft){
  const buttons=[...doc.querySelectorAll('button,[role="button"],a')].filter(x=>visible(x)&&!x.disabled&&editNames.test(controlName(x))&&!x.closest('[role="dialog"],[aria-modal="true"],#traildesk-extension-panel'));
  const found=[];
  for(const button of buttons){
   const actualRow=button.closest('tr,[role="row"],.comb-list');
   if(actualRow){if(rowMatches(actualRow,draft))found.push({button,row:actualRow,identity:explicitId(actualRow,draft.algoId)});continue;}
   for(let row=button.parentElement,depth=0;row&&depth<9;row=row.parentElement,depth++){
   if(row===doc.body||row===doc.documentElement)break;
   const edits=[...row.querySelectorAll('button,[role="button"],a')].filter(x=>visible(x)&&editNames.test(controlName(x)));
   if(edits.length>1)break;
   if(rowMatches(row,draft)){found.push({button,row,identity:explicitId(row,draft.algoId)});break;}
  }}
  const exact=found.filter(x=>x.identity);return exact.length?exact:found;
 }
 function tabByName(root,pattern){const tabs=[...root.querySelectorAll('[role="tab"]')].filter(x=>visible(x)&&pattern.test(controlName(x)));if(tabs.length)return tabs;return[...root.querySelectorAll('button')].filter(x=>visible(x)&&pattern.test(controlName(x)));}
 function isProtectionListTab(el){
  const types=(el.getAttribute('data-pane-id')||'').split(',').map(x=>x.trim()).filter(Boolean);
  return types.length===2&&types.includes('conditional')&&types.includes('oco');
 }
 function inOrderListTabGroup(el){
  const group=el.closest('[role="tablist"]')||el.parentElement;if(!group)return false;
  const names=[...group.querySelectorAll('[role="tab"]')].filter(visible).map(x=>stripCount(controlName(x)));
  return names.some(x=>/^(限价\s*[|｜/]\s*市价|Limit\s*[|/]\s*Market)$/i.test(x))&&names.some(x=>/^(高级限价委托|移动止盈止损|计划委托|Advanced limit|Trailing stop|Trigger order)$/i.test(x));
 }
 function protectionTabs(doc,controlledPanel=null){
  const tabs=[...doc.querySelectorAll('[role="tab"]')].filter(visible);
  const explicit=tabs.filter(isProtectionListTab);if(explicit.length)return explicit;
  const semantic=tabs.filter(x=>protectionTabName.test(stripCount(controlName(x)))&&inOrderListTabGroup(x));if(semantic.length)return semantic;
  if(controlledPanel)return tabByName(controlledPanel,/^(止盈止损|止盈\/止损|TP\/SL|Take.profit\/Stop.loss)(\s*[（(]\s*[\d,]+\s*[）)])?$/i);
  return[];
 }
 function listDiagnostic(doc,draft){
  const editCount=[...doc.querySelectorAll('button,[role="button"],a')].filter(x=>visible(x)&&editNames.test(controlName(x))&&!x.closest('[role="dialog"],[aria-modal="true"],#traildesk-extension-panel')).length;
  const tabs=protectionTabs(doc);return `委托列表标签 ${tabs.map(controlName).join(' / ')||'未识别'}；可见修改入口 ${editCount}；匹配 ${editorCandidates(doc,draft).length}`;
 }
 async function navigateOrders(doc){
  // The creation form also has a TP/SL tab. Never choose it by its text alone.
  let candidates=protectionTabs(doc);
  if(candidates.length>1)throw new Error('页面存在多个止盈止损委托列表，未自动选择');
  if(candidates.length===1){if(candidates[0].getAttribute('aria-selected')!=='true'){candidates[0].click();await sleep(180);}return candidates[0];}
  const open=tabByName(doc,/^(当前委托|Open orders)(\s*[（(]\d+[）)])?$/i);
  if(open.length!==1)throw new Error('无法唯一找到“当前委托”区域，请先打开当前委托');
  if(open[0].getAttribute('aria-selected')!=='true'){open[0].click();await sleep(180);}
  const controls=open[0].getAttribute('aria-controls'),panel=controls?doc.getElementById(controls):null;
  for(let n=0;n<20;n++){candidates=protectionTabs(doc,panel);if(candidates.length>1)throw new Error('页面存在多个止盈止损委托列表，未自动选择');if(candidates.length===1){if(candidates[0].getAttribute('aria-selected')!=='true'){candidates[0].click();await sleep(180);}return candidates[0];}await sleep(150);}
  throw new Error('未找到委托列表专用的止盈止损标签；不会使用下单区的同名入口');
 }
 async function openEditor(doc,path,draft){
  assertContext(doc,path,draft);
  let active=dialogs(doc);if(active.length){if(active.length!==1)throw new Error('存在多个弹窗，请先保留一个编辑窗口');const scope=await waitEditorReady(doc,path,draft);fingerprint(scope,draft);return scope;}
  let rows=editorCandidates(doc,draft);
  if(!rows.length){await navigateOrders(doc);const until=Math.min(Date.now()+8000,draft.expiresAt-100);while(Date.now()<until){assertContext(doc,path,draft);rows=editorCandidates(doc,draft);if(rows.length)break;await sleep(200);}}
  if(rows.length!==1)throw new Error(rows.length?'有多条候选委托，未自动选择；请核对后打开目标编辑窗口':`尚未找到对应保护单（${listDiagnostic(doc,draft)}）；请核对列表筛选或刷新页面`);
  const selected=rows[0];assertContext(doc,path,draft);if(!rowMatches(selected.row,draft)||dialogs(doc).length)throw new Error('页面状态已变化，请重试');
  selected.button.click();
  const scope=await waitEditorReady(doc,path,draft);
  fingerprint(scope,draft,{proof:true});editProof.set(scope,{algoId:draft.algoId,openedFromRow:true});return scope;
 }
 async function amend(doc,path,draft,{open=false}={}){
  if(!draft.algoId||!draft.expected?.verified)throw new Error('未能唯一匹配账户中的保护单，暂不修改');
  let active=dialogs(doc),scope;
  if(!active.length&&open)scope=await openEditor(doc,path,draft);
  else if(active.length===1)scope=await waitEditorReady(doc,path,draft);
  else throw new Error(active.length?'存在多个弹窗，请先保留目标窗口':'点击“打开并预填”即可定位委托并打开编辑窗口');
  assertContext(doc,path,draft);
  const proof=editProof.get(scope),before=fingerprint(scope,draft,{proof:proof?.algoId===draft.algoId});
  if(!Number.isFinite(draft.stop)||draft.stop<=0||draft.stop<before.oldStop-draft.tick/2)throw new Error('新止损无效或低于已有止损，未填写');
  const shownLast=clean(scope.textContent).match(/(?:最新价|Last price)\s*[₮$]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i)?.[1];
  if(shownLast&&draft.stop>=Number(shownLast.replace(/,/g,'')))throw new Error('页面现价已达到建议止损，请先核对最新退出信号');
  if(near(before.oldStop,draft.stop,draft.tick/2))return{values:{stop:before.oldStop},message:'页面止损已是当前建议值，请核对后自行确认'};
  setInput(before.fields.stop,draft.stop);
  for(const delay of [80,180]){
   await sleep(delay);active=dialogs(doc);if(active.length!==1||!containsPair(active[0],draft.instId)||!isSell(active[0]))throw new Error('填写期间弹窗状态改变，请核对');
   const after=readEditor(active[0]);
   if(!near(nvalue(after.stop),draft.stop,draft.tick/4))throw new Error('欧易未保留新止损值，请核对输入格式');
   if(before.oldTp!==null&&!near(nvalue(after.tp),before.oldTp,draft.tick/2))throw new Error('页面联动改变了止盈，请先核对，勿直接确认');
   if(before.qty!==null&&after.quantity.length===1&&!near(nvalue(after.quantity[0]),before.qty,draft.lot/2))throw new Error('页面联动改变了数量，请先核对');
  }
  editProof.set(active[0],{algoId:draft.algoId,openedFromRow:proof?.openedFromRow||false,filledStop:draft.stop});
  return{values:{stop:draft.stop,takeProfit:before.oldTp,algoId:draft.algoId},message:`已打开并预填止损 ${before.oldStop} → ${draft.stop}；止盈与数量保留，请自行点击欧易“确认”`};
 }
 async function fill(doc,path,draft,{force=false,owned={},openEditor:open=false}={}){
  assertContext(doc,path,draft);
  if(draft.kind==='AMEND_STOP')return amend(doc,path,draft,{open});
  if(currentSide(doc)!==draft.side)throw new Error(`请切换欧易的“${draft.side==='buy'?'买入':'卖出'}”标签`);
  if(currentOrderType(doc)!==draft.orderType)throw new Error(`请切换为${draft.orderType==='limit'?'限价':'市价'}委托，扩展将只填写字段`);
  const qty=unique(doc,patterns.quantity,'数量');
  if(!force&&qty.value!==''&&Number(qty.value)!==Number(owned.quantity))throw new Error('页面已有你填写的数量，自动预填已暂停；可点“打开并预填”主动刷新');
  if(draft.kind==='BUY'){
   const price=unique(doc,patterns.price,'价格');let tp=fields(doc,patterns.tp),sl=fields(doc,patterns.stop);
   if(tp.length!==1||sl.length!==1){
    const checks=[...doc.querySelectorAll('input[type="checkbox"],[role="checkbox"]')].filter(x=>/^(止盈\/止损|TP\/SL)$/i.test(label(x)));
    if(checks.length!==1)throw new Error('请先展开欧易的止盈/止损选项');
    if(!(checks[0].checked||checks[0].getAttribute('aria-checked')==='true'))checks[0].click();
    for(let n=0;n<12;n++){await sleep(80);tp=fields(doc,patterns.tp);sl=fields(doc,patterns.stop);if(tp.length===1&&sl.length===1)break;}
    if(tp.length!==1||sl.length!==1)throw new Error('止盈止损输入框未出现，未填写订单');
   }
   if(!force&&((tp[0].value!==''&&nvalue(tp[0])!==Number(owned.takeProfit))||(sl[0].value!==''&&nvalue(sl[0])!==Number(owned.stop))))throw new Error('页面已有保护价，自动预填已暂停');
   setInput(price,draft.price);setInput(qty,draft.quantity);setInput(tp[0],draft.takeProfit);setInput(sl[0],draft.stop);await sleep(30);
   for(const[e,v]of [[price,draft.price],[qty,draft.quantity],[tp[0],draft.takeProfit],[sl[0],draft.stop]])if(!near(nvalue(e),Number(v),1e-9))throw new Error('页面未保留全部数值，请人工核对');
   return{values:{price:draft.price,quantity:draft.quantity,takeProfit:draft.takeProfit,stop:draft.stop},message:'限价买入与附带止盈止损已预填；请自行核对并提交'};
  }
  setInput(qty,draft.quantity);if(!near(nvalue(qty),draft.quantity,1e-9))throw new Error('页面数量校验失败');
  return{values:{quantity:draft.quantity},message:'市价卖出数量已预填；请先核对欧易是否已由保护单成交'};
 }
 globalThis.TrailDeskForm={route,fields,currentSide,currentOrderType,fill,assertContext,triggerField,editorCandidates,openEditor,protectionTabs,navigateOrders,listDiagnostic,currentEditor};
})();
