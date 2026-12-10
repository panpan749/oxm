(() => {
 let host=null,shadow=null,timer=null,ownDraft=null,lastAttempt='',lastUserInput=0,lastTypedAt=0,busy=false,polling=false,pollAgain=false,currentPath='',snapshot=null,settings=null,lastFeedback=null,observedEditor=null,editorHandled=false,observer=null,editorTimer=null;
 const route=()=>TrailDeskForm.route(location.pathname);
 const send=async m=>{const r=await chrome.runtime.sendMessage(m);if(!r?.ok)throw new Error(r?.error||'扩展后台不可用');return r.data;};
 function mount(){
  if(host?.isConnected)return;
  host=document.createElement('div');host.id='traildesk-extension-panel';host.style.cssText='position:fixed;right:14px;bottom:18px;z-index:2147483000;max-width:calc(100vw - 28px)';
  shadow=host.attachShadow({mode:'closed'});
  shadow.innerHTML=`<style>:host{font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif;color:#e8edf7}.box{width:300px;box-sizing:border-box;padding:14px;border:1px solid #34445f;border-radius:14px;background:#111c30;box-shadow:0 10px 32px #0005}header{display:flex;justify-content:space-between;align-items:center}strong{font-size:15px}.sub{color:#afbdd1;font-size:12px;margin:5px 0}.status{font-size:17px;color:#a6e8ce;margin-top:9px}.values{font-variant-numeric:tabular-nums;margin:8px 0;white-space:pre-line}.hint{color:#cbd7e8;font-size:12px}button{font:inherit;border:1px solid #50617f;border-radius:7px;background:#1e2d46;color:#eef5ff;padding:6px 10px;cursor:pointer}button:hover{background:#2b3f5f}.buttons{display:flex;gap:7px;flex-wrap:wrap;margin-top:10px}.muted{opacity:.7}.hidden{display:none}</style><div class="box"><header><strong>轨迹 · 订单草稿</strong><button id="collapse" aria-label="折叠">−</button></header><div id="body"><div class="sub" id="pair"></div><div class="status" id="status">读取行情…</div><div class="values" id="values"></div><div class="hint" id="hint">仅预填，最终提交由你操作</div><div class="buttons"><button id="fill">刷新草稿</button><button id="panel">完整面板</button></div></div></div>`;
  document.documentElement.appendChild(host);
  const version=document.createElement('small');version.style.cssText='margin-left:6px;font-size:12px;color:#9aacc5;font-weight:400';version.textContent=chrome.runtime.getManifest().version;shadow.querySelector('strong').appendChild(version);
  shadow.getElementById('collapse').addEventListener('click',e=>{if(!e.isTrusted)return;shadow.getElementById('body').classList.toggle('hidden');});
  shadow.getElementById('panel').addEventListener('click',e=>{if(e.isTrusted)send({type:'OPEN_PANEL'}).catch(e=>text('hint',e.message));});
  shadow.getElementById('fill').textContent='打开并预填';
  shadow.getElementById('fill').addEventListener('click',async e=>{if(!e.isTrusted)return;try{lastFeedback=null;editorHandled=false;text('hint','正在同步最新账户和行情…');await send({type:'PREPARE_FORM',instId:route()?.instId,expectedKind:snapshot?.draft?.kind,expectedAlgoId:snapshot?.draft?.algoId});lastAttempt='';await poll();}catch(e){await report(e.message,'error');}});
 }
 function text(id,value){if(shadow)shadow.getElementById(id).textContent=value;}
 async function report(value,kind='info'){lastFeedback={text:value,kind,time:Date.now()};text('hint',value);if(shadow)shadow.getElementById('hint').style.color=kind==='error'?'#ffb0b6':'#cbd7e8';try{await send({type:'PAGE_STATUS',instId:route()?.instId,text:value});}catch{}}
 async function prefill(force,draftOverride=null,autoEditor=false){
  const d=draftOverride||snapshot?.draft;if(!d)return null;
  if(busy)return null;if(!force&&!autoEditor&&Date.now()-lastUserInput<8000)return null;
  if(!force&&autoEditor&&Date.now()-lastTypedAt<8000)return null;
  if(!force&&document.activeElement?.matches('input,textarea,select'))return;
  if(!force&&!autoEditor&&lastAttempt===d.id)return;
  busy=true;lastAttempt=d.id;
  try{const result=await TrailDeskForm.fill(document,location.pathname,d,{force,owned:ownDraft??{},openEditor:force});ownDraft={...result.values,id:d.id,expiresAt:d.expiresAt};observedEditor=TrailDeskForm.currentEditor(document);editorHandled=Boolean(observedEditor);await report(result.message+'。','filled');return{success:true,text:result.message};}
  catch(e){lastAttempt='';await report(e.message,e.code==='EDITOR_NOT_READY'?'loading':'error');return{success:false,text:e.message,code:e.code};}
  finally{busy=false;}
 }
 async function poll(force=false){
  if(polling){pollAgain=true;return;}polling=true;
  try{
  const r=route();if(!r){host?.remove();host=null;return;}
  if(currentPath!==location.pathname){currentPath=location.pathname;ownDraft=null;lastAttempt='';lastFeedback=null;observedEditor=null;editorHandled=false;}
  mount();text('pair',r.instId);
  try{
   const db=await send({type:'GET_STATE',refresh:true});settings=db.settings;snapshot=db.snapshots[r.instId];
   if(!settings.running){text('status','监控已暂停');text('values','');return;}
   if(!snapshot){text('status','尚未加入监控');text('values','在扩展面板中添加这个交易对');return;}
   const labels={ENTRY:'出现入场信号',WAIT:'等待信号',HOLD:'持仓跟踪',RAISE_STOP:'建议更新止损',EXIT_STOP:'达到建议止损',EXIT_TP:'达到固定止盈',STALE:'行情已过期',ERROR:'行情读取失败',ACCOUNT_WAIT:'等待账户同步',PENDING:'存在未完成委托'};
   text('status',labels[snapshot.kind]||snapshot.kind);
   text('values',`现价 ${snapshot.last??'—'}\nEMA ${snapshot.ema?.toFixed(5)??'—'} · ATR ${snapshot.atr?.toFixed(5)??'—'}\n建议止损 ${snapshot.position?.suggestedStop??snapshot.candidate??'—'}`);
   if(db.automation?.mode==='live'&&db.automation.pairs.includes(r.instId)&&['RAISE_STOP','HOLD'].includes(snapshot.kind)){text('hint',db.autoStates?.[r.instId]?.text||'自动更新已启用，后台核对保护单后更新止损；无需打开编辑窗口。');return;}
   const editor=TrailDeskForm.currentEditor(document);if(!editor){observedEditor=null;editorHandled=false;}else if(!observedEditor){observedEditor=editor;editorHandled=false;}else observedEditor=editor;
   const request=db.prepareRequest;
   if(request?.status==='pending'&&request.instId===r.instId){
    let result;
    if(Date.now()>request.expiresAt)result={success:false,text:'预填请求已过期，请重新点击“打开并预填”'};
    else if(!snapshot.draft||snapshot.draft.kind!==request.draft.kind||snapshot.draft.algoId!==request.draft.algoId)result={success:false,text:'账户或信号已经变化，未继续预填旧参数'};
    else result=await prefill(true,request.draft);
    if(result){const loading=!result.success&&(result.code==='EDITOR_NOT_READY'||/(页面标题尚未确认|尚未找到对应保护单|未能打开唯一|无法唯一找到“当前委托”)/.test(result.text))&&Date.now()-request.createdAt<25000;if(!loading){editorHandled=Boolean(TrailDeskForm.currentEditor(document));await send({type:'PREPARE_RESULT',requestId:request.id,success:result.success,text:result.text});}}
    return;
   }
   if(!snapshot.draft){text('hint',snapshot.reason+(ownDraft?'；之前预填的草稿已不再代表当前信号，请勿直接提交。':''));return;}
   if(snapshot.draft.kind==='AMEND_STOP'&&editor&&settings.autoFill&&!editorHandled){text('hint','已检测到修改窗口，等待参数加载后预填…');const result=await prefill(false,snapshot.draft,true);if(result&&result.code!=='EDITOR_NOT_READY')editorHandled=true;return;}
   if(request?.status==='failed'&&request.instId===r.instId&&(!lastFeedback||request.completedAt>=lastFeedback.time)){text('hint','预填未完成：'+request.message);return;}
   if(lastFeedback?.kind==='error'){text('hint','预填未完成：'+lastFeedback.text);return;}
   if(ownDraft&&Date.now()>ownDraft.expiresAt){text('hint','上次预填的草稿已过期；请点“打开并预填”后重新核对。');return;}
   if(snapshot.draft.kind==='AMEND_STOP'&&!force){text('hint',lastFeedback?.kind==='filled'?lastFeedback.text:'点击通知或“打开并预填”，将定位保护单并填写新止损；最终确认由你操作。');return;}
   if(force||settings.autoFill)await prefill(force);
   else text('hint','自动预填已关闭；可点“刷新草稿”手动预填。');
  }catch(e){text('status','连接中断');text('hint',e.message+'；旧草稿不应继续使用。');}
  }finally{polling=false;if(pollAgain){pollAgain=false;setTimeout(()=>poll(),0);}}
 }
 document.addEventListener('input',e=>{if(e.isTrusted&&!e.composedPath().includes(host)){lastUserInput=Date.now();lastTypedAt=lastUserInput;}},true);
 document.addEventListener('pointerdown',e=>{if(e.isTrusted&&!e.composedPath().includes(host))lastUserInput=Date.now();},true);
 chrome.runtime.onMessage.addListener(message=>{if(message?.type==='TRAILDESK_PREPARE_READY')poll();});
 if(typeof MutationObserver==='function'){
  observer=new MutationObserver(mutations=>{
   const relevant=mutations.some(m=>m.target?.closest?.('[role="dialog"],[aria-modal="true"]')||[...m.addedNodes,...m.removedNodes].some(n=>n.nodeType===1&&(n.matches?.('[role="dialog"],[aria-modal="true"]')||n.querySelector?.('[role="dialog"],[aria-modal="true"]'))));
   if(!relevant)return;if(!TrailDeskForm.currentEditor(document)){observedEditor=null;editorHandled=false;}
   clearTimeout(editorTimer);editorTimer=setTimeout(()=>poll(),120);
  });observer.observe(document.documentElement,{childList:true,subtree:true});
 }
 poll();timer=setInterval(()=>poll(),10000);
 window.addEventListener('pagehide',()=>{clearInterval(timer);clearTimeout(editorTimer);observer?.disconnect();},{once:true});
})();
