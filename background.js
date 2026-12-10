import {DEFAULTS,validateSettings,analyzeMarket,notificationFor,tickFloor} from './core.js';
import {publicGet,readMarket} from './public-api.js';
import {syncAccount,reconcileSpot,privateGet} from './account-api.js';
import {openTradeTab,matchesTradeTab} from './navigation.js';
import {loadCredentials,saveCredentials,clearSavedCredentials} from './credential-vault.js';
import {normalizeSpotCatalog,appendSpot} from './spot-catalog.js';
import {DEFAULT_AUTOMATION,validateAutomation,runAutomaticAmendments} from './auto-amend.js';
const STORE='traildesk-v1';let chain=Promise.resolve(),stopRequested=false;
const CATALOG_STORE='traildesk-spot-catalog-v1',CATALOG_TTL=15*60*1000;
const serialized=fn=>{const job=chain.then(fn,fn);chain=job.catch(()=>{});return job;};
async function read(){const saved=(await chrome.storage.local.get(STORE))[STORE];const db=saved??{version:1,settings:{...DEFAULTS},snapshots:{},positions:{},logs:[],notified:{},meta:{},updatedAt:0};db.automation??={...DEFAULT_AUTOMATION,pairs:[]};db.autoStates??={};return db;}
async function save(db){await chrome.storage.local.set({[STORE]:db});}
function log(db,type,text,instId=''){db.logs.unshift({time:Date.now(),type,text,instId});db.logs=db.logs.slice(0,200);}
async function alarm(){if(!await chrome.alarms.get('traildesk-refresh'))await chrome.alarms.create('traildesk-refresh',{periodInMinutes:.5});}
async function spotCatalog(force=false){
 const cached=(await chrome.storage.local.get(CATALOG_STORE))[CATALOG_STORE];
 if(!force&&cached?.items?.length&&Date.now()-cached.fetchedAt<CATALOG_TTL)return{...cached,stale:false};
 try{const rows=await publicGet('/api/v5/public/instruments',{instType:'SPOT'});const items=normalizeSpotCatalog(rows);if(!items.length)throw new Error('欧易暂未返回可监控的 USDT 现货');const result={items,fetchedAt:Date.now()};await chrome.storage.local.set({[CATALOG_STORE]:result});return{...result,stale:false};}
 catch(error){if(cached?.items?.length)return{...cached,stale:true};throw new Error('无法读取欧易现货目录，请稍后重试');}
}
async function update(db,{force=false,onlyIds=null}={}){
  if(!db.settings.running)return db;
  if(!force&&Date.now()-db.updatedAt<15000)return db;
  let exchangeNow=Date.now();
  try{if(!db.clockAt||Date.now()-db.clockAt>3600000){const rows=await publicGet('/api/v5/public/time');db.clockOffset=Number(rows[0].ts)-Date.now();db.clockAt=Date.now();}exchangeNow+=db.clockOffset||0;}catch{}
  const marketResults={};
  const watchIds=onlyIds?db.settings.watchlist.filter(id=>onlyIds.includes(id)):db.settings.watchlist;
  for(let n=0;n<watchIds.length;n+=2){
    const ids=watchIds.slice(n,n+2);
    const results=await Promise.allSettled(ids.map(id=>readMarket(id,db.settings.bar,db.meta[id]?.expires>Date.now()?db.meta[id].value:null)));
    for(let j=0;j<ids.length;j++){marketResults[ids[j]]=results[j];if(results[j].status==='fulfilled')db.meta[ids[j]]={value:results[j].value.inst,expires:Date.now()+86400000};}
  }
  const accountById={};
  if(db.settings.accountSync){
    try{
      const credentials=await loadCredentials();
      if(!credentials)throw new Error('尚未连接只读 API；行情分析正常，自动预填暂停');
      const account=await syncAccount({ids:watchIds,metas:Object.fromEntries(Object.entries(db.meta).map(([k,v])=>[k,v.value])),credentials,ledger:db.ledger??{},anchors:db.anchors??{},fillState:db.fillState??{},offset:db.clockOffset||0});
      db.ledger=account.ledger;db.anchors=account.anchors;db.fillState=account.fillState;db.accountInstruments??={};
      for(const[id,raw]of Object.entries(account.instruments)){
        const prior=db.positions[id];const a=raw.rawSpot?reconcileSpot({...raw.rawSpot,previous:prior}):raw;if(a.status==='basis_unknown'&&raw.historyReason)a.reason=raw.historyReason+'；余额已更新，成本等待核对';accountById[id]=a;
        db.accountInstruments[id]={status:a.status,reason:a.reason??null,observedQuantity:a.observedQuantity??a.position?.quantity??(a.status==='flat'?0:null),baseCcy:a.baseCcy??db.meta[id]?.value.baseCcy,checkedAt:a.checkedAt??account.time,pendingOrders:a.pendingOrders??0};
        if(!['position','flat'].includes(a.status)&&prior)db.positions[id]={...prior,syncStale:true};
        if(a.status==='flat'){if(prior){log(db,'fill','已无可交易持仓'+(a.dust?'，剩余少量零头':'')+'；未发送卖出请求',id);if(db.snapshots[id])db.snapshots[id].canReenter=false;if(db.settings.notifications)try{await chrome.notifications.create('traildesk-flat-'+id,{type:'basic',iconUrl:'icons/icon128.png',title:id+' · 持仓已同步',message:'账户已无可交易持仓。扩展停止跟随上一笔，等待新信号。'});}catch{}}delete db.positions[id];}
        else if(a.status==='position'){
          if(prior?.openedAt===a.position.openedAt){a.position.suggestedStop=Math.max(prior.suggestedStop??0,a.position.suggestedStop??0);a.position.tp=prior.avgPrice===a.position.avgPrice?prior.tp:null;}
          db.positions[id]=a.position;
          if(!prior||prior.quantity!==a.position.quantity||prior.avgPrice!==a.position.avgPrice){log(db,'fill',`已同步实际持仓：${a.position.quantity}，均价 ${a.position.avgPrice}`,id);if(db.settings.notifications)try{await chrome.notifications.create('traildesk-fill-'+id,{type:'basic',iconUrl:'icons/icon128.png',title:id+' · 持仓已同步',message:`实际数量 ${a.position.quantity}，均价 ${a.position.avgPrice}。扩展仅同步读取，没有提交交易。`});}catch{}}
        }
      }
      db.account={connected:true,time:account.time,freeUSDT:account.freeUSDT,pendingTotal:account.pendingTotal};
    }catch(e){db.account={connected:false,time:Date.now(),error:e.message};}
  }else db.account={connected:false,manual:true,time:Date.now()};
  for(const id of watchIds){
      const result=marketResults[id],prior=db.snapshots[id]??{};
      if(result.status==='rejected'){db.snapshots[id]={...prior,instId:id,kind:'ERROR',reason:String(result.reason.message),draft:null,asOf:Date.now()};if(prior.kind!=='ERROR')log(db,'error',result.reason.message,id);continue;}
      try{
        const currentAccount=accountById[id],usablePosition=!db.settings.accountSync||(db.account?.connected&&currentAccount?.status==='position');
        const snap=analyzeMarket({...result.value,settings:db.settings,previous:{...prior,position:usablePosition?db.positions[id]??null:null},now:exchangeNow});
        if(snap.draft){const lifetime=Math.max(0,snap.draft.expiresAt-exchangeNow);snap.draft.createdAt=Date.now();snap.draft.expiresAt=Date.now()+lifetime;}
        const account=accountById[id];
        if(db.settings.accountSync&&(!db.account.connected||!account||!['flat','position'].includes(account.status))){snap.draft=null;snap.kind='ACCOUNT_WAIT';snap.reason=account?.reason||db.account.error||'等待账户同步';}
        else if(db.settings.accountSync&&account?.pendingOrders){snap.draft=null;snap.kind='PENDING';snap.reason='存在未完成委托，暂停新的自动预填，避免重复下单';}
        if(db.settings.accountSync&&snap.draft?.kind==='BUY'&&snap.draft.notional>db.account.freeUSDT){snap.draft=null;snap.kind='ACCOUNT_WAIT';snap.reason='账户可用 USDT 不足以覆盖当前草稿';}
        if(snap.draft?.kind==='AMEND_STOP'&&snap.position?.exchangeAlgoId){snap.draft.algoId=snap.position.exchangeAlgoId;snap.draft.expected=snap.position.protection??null;if(snap.draft.expected){snap.draft.takeProfit=snap.draft.expected.takeProfit;snap.draft.quantity=snap.draft.expected.quantity;}}
        const automatic=db.automation?.mode==='live'&&db.automation.pairs.includes(id)&&snap.draft?.kind==='AMEND_STOP';
        const notice=automatic?null:notificationFor(snap,{notifiedEvent:db.notified[id]});
        db.snapshots[id]=snap;db.meta[id]={value:result.value.inst,expires:Date.now()+86400000};
        if(snap.position)db.positions[id]=snap.position;
        if(notice){db.notified[id]=notice.event;log(db,'signal',notice.title+'；'+notice.message,id);db.notificationTargets??={};db.notificationTargets['traildesk-'+id]={instId:id,kind:snap.draft?.kind,algoId:snap.draft?.algoId};if(db.settings.notifications){try{await chrome.notifications.create('traildesk-'+id,{type:'basic',iconUrl:'icons/icon128.png',title:notice.title,message:notice.message+' 点击可打开并预填。',buttons:[{title:'打开并预填'}],priority:snap.kind.startsWith('EXIT')?2:1});}catch(e){log(db,'error','桌面通知不可用：'+e.message,id);}}}
      }catch(e){db.snapshots[id]={...prior,instId:id,kind:'ERROR',reason:e.message,draft:null,asOf:Date.now()};log(db,'error',e.message,id);}
  }
  db=await runAutomaticAmendments(db,{ids:onlyIds,loadCredentials,persist:save,shouldProceed:()=>!stopRequested,notify:async(id,text,status)=>{if(db.settings.notifications&&['verified','blocked','uncertain','preview'].includes(status))try{await chrome.notifications.create('traildesk-auto-'+id,{type:'basic',iconUrl:'icons/icon128.png',title:id+' · 自动止损'+(status==='preview'?'演练':''),message:text,priority:['blocked','uncertain'].includes(status)?2:1});}catch{}}});
  for(const id of watchIds){const snap=db.snapshots[id],state=db.autoStates[id];if(db.automation?.mode==='live'&&state?.status==='verified'&&snap?.draft?.kind==='AMEND_STOP'&&snap.draft.stop===db.positions[id]?.exchangeStop){snap.draft=null;snap.kind='HOLD';snap.reason=state.text;}}
  for(const request of Object.values(db.prepareRequests??{})){if(request.status==='pending'&&request.expiresAt<Date.now()){request.status='failed';request.message='页面准备已超时，请确认已在 Chrome 登录欧易，然后重新点击打开并预填';db.pageStatus={instId:request.instId,text:request.message,time:Date.now()};log(db,'prepare',request.message,request.instId);}}
  if(!onlyIds)db.updatedAt=Date.now();return db;
}
async function prepareForm(db,{instId,expectedKind,expectedAlgoId,preferredTabId}={}){
 if(!db.settings.watchlist.includes(instId))throw new Error('交易对不在监控列表');
 if(!db.settings.running)throw new Error('监控已暂停，请先恢复监控');
 db=await update(db,{force:true,onlyIds:[instId]});const s=db.snapshots[instId],draft=s?.draft;
 await save(db);
 if(!draft)throw new Error(s?.reason||'目前没有可预填的草稿');
 if(expectedKind&&draft.kind!==expectedKind)throw new Error('信号类型已经变化，请在面板查看最新建议后重新选择');
 if(expectedAlgoId&&String(expectedAlgoId)!==String(draft.algoId))throw new Error('原保护单已经变化，请刷新面板后重新选择');
 if(draft.instType!=='SPOT')throw new Error('合约目前仅支持分析，网页预填尚未开放');
 const tab=await openTradeTab(instId,{preferredTabId});
 db.prepareRequests??={};for(const[key,value]of Object.entries(db.prepareRequests))if(value.expiresAt<Date.now()||value.status!=='pending')delete db.prepareRequests[key];
 const request={id:crypto.randomUUID(),tabId:tab.id,instId,draft:structuredClone(draft),createdAt:Date.now(),expiresAt:draft.expiresAt,status:'pending'};
 db.prepareRequests[String(tab.id)]=request;db.pageStatus={instId,text:'已打开交易页，正在定位订单并预填…',time:Date.now()};
 log(db,'prepare','用户请求打开并预填 '+draft.kind,instId);await save(db);
 try{await chrome.tabs.sendMessage(tab.id,{type:'TRAILDESK_PREPARE_READY'});}catch{}
 return{ok:true,requestId:request.id,tabId:tab.id,message:'已打开对应页面，正在预填；最终提交仍由你操作'};
}
async function handle(message,sender){
 const type=message?.type,trustedUi=sender.id===chrome.runtime.id&&String(sender.url||'').startsWith(chrome.runtime.getURL('')),fromPage=Boolean(sender.tab)&&!trustedUi;
 if(fromPage){const url=new URL(sender.tab.url||sender.url);if(url.origin!=='https://www.okx.com'||!/\/trade-(spot|swap)\//.test(url.pathname))throw new Error('仅允许欧易交易页面读取草稿');}
 if(fromPage&&!['GET_STATE','PAGE_STATUS','OPEN_PANEL','PREPARE_FORM','PREPARE_RESULT'].includes(type))throw new Error('网页端不能修改监控配置或持仓');
 if(!fromPage&&sender.id!==chrome.runtime.id)throw new Error('来源无效');
 let db=await read();
 if(type==='CONFIGURE_AUTO_AMEND'){
  if(!trustedUi)throw new Error('自动更新只能在扩展面板中由用户启用或关闭');
  const next=message.automation?.mode==='off'?{...DEFAULT_AUTOMATION,pairs:[]}:validateAutomation(message.automation,db.settings.watchlist);
  if(next.mode!=='off'&&(!db.settings.running||!db.settings.accountSync))throw new Error('请先恢复监控并开启账户自动同步');
  if(next.mode==='live'&&message.acknowledgeLive!==true)throw new Error('启用前请确认允许扩展自动修改真实保护单');
  db.automation=next;for(const id of next.pairs){if(db.autoStates[id]?.status==='blocked')delete db.autoStates[id];}
  log(db,'auto',next.mode==='off'?'自动修改已关闭':(next.mode==='preview'?'自动止损演练':'实盘自动止损')+'已启用：'+next.pairs.join(', '));
  // Saving this control never submits. Processing starts on the next poll.
  await save(db);stopRequested=next.mode==='off';return db;
 }
 if(type==='GET_SPOT_CATALOG')return spotCatalog(Boolean(message.force));
 if(type==='ADD_SPOT'){
  const instId=String(message.instId||'').trim().toUpperCase();
  if(!/^[A-Z0-9]+-USDT$/.test(instId))throw new Error('请从搜索面板选择一个 USDT 现货交易对');
  if(db.settings.watchlist.includes(instId)){const{ledger,anchors,prepareRequests,...state}=db;return{added:false,instId,state};}
  if(db.settings.watchlist.length>=8)throw new Error('最多监控 8 个交易对，请先在设置中移除一个');
  const rows=await publicGet('/api/v5/public/instruments',{instType:'SPOT',instId});const item=normalizeSpotCatalog(rows).find(x=>x.instId===instId),inst=rows.find(x=>x.instId===instId);
  if(!item||!inst)throw new Error('这个交易对当前不可用，或不是已上线的 USDT 现货');
  const next=appendSpot(db.settings,item);db.settings=next.settings;db.meta[instId]={value:inst,expires:Date.now()+86400000};
  log(db,'settings','已加入现货监控 '+instId,instId);await save(db);db=await update(db,{force:true,onlyIds:[instId]});await save(db);
  const{ledger,anchors,prepareRequests,...state}=db;return{added:next.added,instId,state};
 }
 if(type==='GET_STATE'){if(message.refresh)db=await update(db);await save(db);const{ledger,anchors,prepareRequests,...view}=db;return{...view,prepareRequest:fromPage?db.prepareRequests?.[String(sender.tab.id)]??null:null};}
 if(type==='PREPARE_FORM'){
  if(fromPage&&!matchesTradeTab(sender.tab,String(message.instId)))throw new Error('页面只能请求当前交易对的草稿');
  return prepareForm(db,{instId:String(message.instId),expectedKind:message.expectedKind,expectedAlgoId:message.expectedAlgoId,preferredTabId:fromPage?sender.tab.id:undefined});
 }
 if(type==='PREPARE_RESULT'){
  if(!fromPage)throw new Error('只有对应交易页能报告预填结果');
  const request=db.prepareRequests?.[String(sender.tab.id)];if(!request||request.id!==message.requestId||!matchesTradeTab(sender.tab,request.instId))throw new Error('预填请求不匹配');
  request.status=message.success?'filled':'failed';request.completedAt=Date.now();request.message=String(message.text).slice(0,300);db.pageStatus={text:request.message,instId:request.instId,time:Date.now()};log(db,'prepare',request.message,request.instId);await save(db);return{ok:true};
 }
 if(type==='CONNECT_ACCOUNT'){
  const c=message.credentials;if(!c||![c.apiKey,c.secret,c.passphrase].every(x=>typeof x==='string'&&x.trim().length>=4&&x.length<512))throw new Error('请完整填写只读 API Key、Secret 和 Passphrase');
  const time=await publicGet('/api/v5/public/time');db.clockOffset=Number(time[0].ts)-Date.now();db.clockAt=Date.now();await privateGet('/api/v5/account/balance',{},c,{offset:db.clockOffset});
  await saveCredentials(c);db.settings.accountSync=true;db.updatedAt=0;db=await update(db,{force:true});await save(db);const{ledger,anchors,...view}=db;return view;
 }
 if(type==='DISCONNECT_ACCOUNT'){await clearSavedCredentials();db.automation.mode='off';db.account={connected:false,error:'已清除本机保存的凭证并断开连接'};for(const s of Object.values(db.snapshots)){s.draft=null;s.kind='ACCOUNT_WAIT';s.reason='账户连接已断开，暂停预填和自动修改';}await save(db);const{ledger,anchors,...view}=db;return view;}
 if(type==='REFRESH'){db=await update(db,{force:true});await save(db);return db;}
 if(type==='SAVE_SETTINGS'){db.settings=validateSettings(message.settings);db.automation.pairs=db.automation.pairs.filter(id=>db.settings.watchlist.includes(id));if(!db.automation.pairs.length)db.automation.mode='off';stopRequested=!db.settings.running||!db.settings.accountSync||db.automation.mode==='off';db.notified={};db.updatedAt=0;log(db,'settings','参数已更新');db=await update(db,{force:true});await save(db);return db;}
 if(type==='REGISTER_POSITION'){
  if(db.settings.accountSync)throw new Error('自动同步已启用；持仓从欧易读取，无需手动登记');
  const id=message.instId,snap=db.snapshots[id];if(!snap?.meta)throw new Error('先获取该交易对行情');
  const avg=Number(message.avgPrice),qty=Number(message.quantity),stop=message.exchangeStop===''||message.exchangeStop===null?null:Number(message.exchangeStop);
  if(!(avg>0&&qty>0&&Number.isFinite(avg)&&Number.isFinite(qty)))throw new Error('请输入实际成交均价和实际持有数量');
  if(stop!==null&&!(Number.isFinite(stop)&&stop>0))throw new Error('已设置止损价无效');
  if(qty<Number(snap.meta.minSz)||Math.abs(tickFloor(qty,Number(snap.meta.lotSz))-qty)>1e-9)throw new Error('持仓数量不符合最小单位');
  db.positions[id]={avgPrice:avg,quantity:qty,exchangeStop:stop,suggestedStop:stop??0,openedAt:Date.now(),tp:null};
  db.updatedAt=0;log(db,'position','用户登记实际持仓；此操作没有下单',id);db=await update(db,{force:true});await save(db);return db;
 }
 if(type==='CONFIRM_STOP'){
  if(db.settings.accountSync)throw new Error('自动同步已启用；保护价从欧易读取');
  const p=db.positions[message.instId],value=Number(message.stop);if(!p||!(value>0&&Number.isFinite(value)))throw new Error('没有对应持仓或价格无效');
  p.exchangeStop=value;p.suggestedStop=Math.max(p.suggestedStop??0,value);log(db,'position','用户登记欧易已生效止损 '+value,message.instId);await save(db);return db;
 }
 if(type==='CLOSE_POSITION'){
  if(db.settings.accountSync)throw new Error('自动同步已启用；平仓状态从欧易读取');
  delete db.positions[message.instId];if(db.snapshots[message.instId]){db.snapshots[message.instId].canReenter=false;db.snapshots[message.instId].position=null;}
  log(db,'position','用户登记已平仓；此操作没有卖出',message.instId);db.updatedAt=0;db=await update(db,{force:true});await save(db);return db;
 }
 if(type==='PAGE_STATUS'){db.pageStatus={text:String(message.text).slice(0,300),instId:String(message.instId),time:Date.now()};await save(db);return{ok:true};}
 if(type==='TEST_NOTIFICATION'){await chrome.notifications.create('traildesk-test',{type:'basic',iconUrl:'icons/icon128.png',title:'轨迹提醒已连接',message:'行情与通知由扩展运行，不调用模型。自动止损状态请在面板查看；买卖仍由你提交。'});return{ok:true};}
 if(type==='OPEN_TRADE'){const id=String(message.instId);if(!db.settings.watchlist.includes(id))throw new Error('交易对不在监控列表');await openTradeTab(id);return{ok:true};}
 if(type==='OPEN_PANEL'){await chrome.tabs.create({url:chrome.runtime.getURL('panel.html')});return{ok:true};}
 throw new Error('未知操作');
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{const ui=s.id===chrome.runtime.id&&String(s.url||'').startsWith(chrome.runtime.getURL(''));if(ui&&(m.type==='DISCONNECT_ACCOUNT'||(m.type==='CONFIGURE_AUTO_AMEND'&&m.automation?.mode==='off')||(m.type==='SAVE_SETTINGS'&&(m.settings?.running===false||m.settings?.accountSync===false))))stopRequested=true;serialized(()=>handle(m,s)).then(data=>reply({ok:true,data}),e=>reply({ok:false,error:e.message}));return true;});
chrome.runtime.onInstalled.addListener(()=>serialized(async()=>{await alarm();const db=await update(await read(),{force:true});await save(db);}));
chrome.runtime.onStartup.addListener(()=>serialized(alarm));
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='traildesk-refresh')serialized(async()=>{const db=await update(await read());await save(db);});});
async function notificationAction(notificationId){
 const db=await read(),target=db.notificationTargets?.[notificationId];
 if(!target){await chrome.tabs.create({url:chrome.runtime.getURL('panel.html')});return;}
 try{await prepareForm(db,{instId:target.instId,expectedKind:target.kind,expectedAlgoId:target.algoId});}
 catch(e){log(db,'prepare',e.message,target.instId);await save(db);await chrome.notifications.create('traildesk-action-status',{type:'basic',iconUrl:'icons/icon128.png',title:target.instId+' · 请核对最新状态',message:e.message});}
}
chrome.notifications.onClicked.addListener(id=>serialized(()=>notificationAction(id)));
chrome.notifications.onButtonClicked.addListener((id,index)=>{if(index===0)serialized(()=>notificationAction(id));});
alarm().catch(()=>{});
chrome.storage.session.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'}).catch(()=>{});
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'}).catch(()=>{});
