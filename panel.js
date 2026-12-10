import {DEFAULTS,validateSettings,numberText} from './core.js';
import {createPairPicker} from './pair-picker.js';
import {DEFAULT_AUTOMATION,validateAutomation} from './auto-amend.js';
import {positionSummary,positionMetrics} from './position-view.js';
const live=Boolean(globalThis.chrome?.runtime?.id);
const vault=live?await import('./credential-vault.js'):null;
const client=live?{async send(m){const r=await chrome.runtime.sendMessage(m);if(!r?.ok)throw new Error(r?.error||'后台连接失败');return r.data;}}:await import('./preview-client.js');
const $=id=>document.getElementById(id);let db=null,selected='',initial=true,working=false;
const pairPicker=createPairPicker({root:$('pair-picker'),loadCatalog:force=>client.send({type:'GET_SPOT_CATALOG',force}),onSelect:id=>{$('pair').value=id;$('pair').dispatchEvent(new Event('change',{bubbles:true}));},onAdd:async item=>{
 if(working)throw new Error('当前操作尚未完成，请稍候再添加');working=true;
 try{const result=await client.send({type:'ADD_SPOT',instId:item.instId});db=result.state;selected=result.instId;render();$('watchlist').value=db.settings.watchlist.join(', ');setPositionInputs();message(result.added?'已加入监控：'+result.instId:result.instId+' 已在监控列表中');return result;}finally{working=false;}
}});
if(new URLSearchParams(location.search).has('popup'))document.body.classList.add('popup');
if(!live){$('demo-banner').hidden=false;$('mode-tag').textContent='交互预览';$('account-form').hidden=true;$('preview-account-note').hidden=false;for(const e of $('account-form').querySelectorAll('input'))e.disabled=true;}
const fmt=n=>Number.isFinite(n)?numberText(Number(n.toPrecision(8))):'—';
function message(text,error=false){$('error').hidden=!text;$('error').textContent=text;$('error').style.background=error?'#452430':'#183b36';}
async function storageStatus(){if(!live){$('credential-storage').textContent='预览不会读取或保存真实凭证';return;}const status=await vault.credentialStatus();$('credential-storage').textContent=status.persistent?'API 凭证已在本机加密保存；重载后自动恢复。输入框不回显密钥，无需重新填写。':'尚未持久保存；如旧版会话仍在，点击“保存现有会话凭证”。';for(const id of ['api-key','api-secret','api-passphrase']){$(id).required=!status.persistent;$(id).placeholder=status.persistent?'已保存，不回显；更换时填写':'';}$('account-form').querySelector('button[type="submit"]').textContent=status.persistent?'验证已保存的连接':'连接并验证读取';}
async function preserveCredentials(){if(!live)return;try{const result=await vault.preserveCurrentSession();await storageStatus();message(result.persistent?'API 凭证已在本机加密保存。现在可以重新加载扩展，无需重新输入。':'当前没有可迁移的会话凭证；连接只读 API 一次后会保持保存。',!result.persistent);}catch(e){message('凭证尚未保存：'+e.message,true);}}
async function action(m){if(working)return;working=true;try{if(live&&m.type==='DISCONNECT_ACCOUNT')await vault.clearSavedCredentials();const result=await client.send(m);if(live&&m.type==='CONNECT_ACCOUNT')await vault.preserveCurrentSession();if(result?.settings){db=result;render(['SAVE_SETTINGS','CONFIGURE_AUTO_AMEND','DISCONNECT_ACCOUNT'].includes(m.type));}if(live&&['CONNECT_ACCOUNT','DISCONNECT_ACCOUNT'].includes(m.type))await storageStatus();message(m.type==='CONNECT_ACCOUNT'?'已验证读取连接，并在本机加密保存':m.type==='DISCONNECT_ACCOUNT'?'已清除本机保存的凭证并关闭自动修改':m.type==='CONFIGURE_AUTO_AMEND'?'自动更新设置已保存；'+(db.automation.mode==='off'?'已关闭修改':db.automation.mode==='preview'?'演练不会提交修改':'从下一次轮询开始自动核对并修改所选保护单'):m.type==='PREPARE_FORM'?result.message:m.type==='TEST_NOTIFICATION'?(live?'测试通知已发送':'预览：已模拟桌面通知'):m.type==='REGISTER_POSITION'?'已登记本地持仓，未提交交易':m.type==='CLOSE_POSITION'?'已登记平仓，未执行卖出':m.type==='CONFIRM_STOP'?'已记录你确认的止损价':'');return result;}catch(e){message(e.message,true);}finally{working=false;}}
function renderAutomation(reload=false){
 const config={...DEFAULT_AUTOMATION,...db.automation},ids=db.settings.watchlist.filter(id=>/^[A-Z0-9]+-USDT$/.test(id)),root=$('automation-pairs');
 const changed=[...root.querySelectorAll('input')].map(e=>e.value).join()!==ids.join();
 if(changed||reload){const chosen=reload?config.pairs:[...root.querySelectorAll('input:checked')].map(e=>e.value);root.replaceChildren(...ids.map(id=>{const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.value=id;input.checked=chosen.includes(id);label.append(input,document.createTextNode(id));return label;}));}
 if(reload){$('automation-mode').value=config.mode;$('automation-interval').value=config.minIntervalSeconds;$('automation-ticks').value=config.minTicks;$('automation-live-consent').checked=config.mode==='live';}
 $('automation-live-consent').disabled=$('automation-mode').value!=='live';
 $('automation-tag').textContent={off:'已关闭',preview:'演练中',live:'实盘自动更新'}[config.mode];
 const state=db.autoStates?.[selected];$('automation-status').textContent=config.mode==='off'?'自动修改已关闭。演练不会发送修改请求。':!config.pairs.includes(selected)?'当前交易对未获自动更新授权；请勾选后保存。':state?.text||'已启用'+(config.mode==='preview'?'演练':'实盘自动更新')+'；等待下一次账户和行情同步。';
}
function loadSettings(){const s=db.settings;$('watchlist').value=s.watchlist.join(', ');$('budget').value=s.budget;$('bar').value=s.bar;$('tp-pct').value=s.tpPct;$('ema-period').value=s.emaPeriod;$('atr-period').value=s.atrPeriod;$('atr-multiple').value=s.atrMultiple;$('auto-fill').checked=s.autoFill;$('notifications').checked=s.notifications;$('speed-buffer').checked=s.speedBuffer;$('account-sync').checked=s.accountSync;}
function setPositionInputs(){const p=db.positions[selected],s=db.snapshots[selected];$('avg-price').value=p?.avgPrice??'';$('held-quantity').value=p?.quantity??'';$('exchange-stop').value=p?.exchangeStop??'';$('quantity-label').firstChild.textContent=s?.instType==='SWAP'?'实际持仓张数':'实际持有数量';}
function render(reloadSettings=false){
 const items=db.settings.watchlist,existing=$('pair').value;if(!items.includes(selected))selected=items[0]||'';
 if([...$('pair').options].map(x=>x.value).join()!==items.join()){$('pair').replaceChildren(...items.map(id=>{const o=document.createElement('option');o.value=id;o.textContent=id;return o;}));}$('pair').value=selected;
 pairPicker.update(items,selected);
 if(initial||reloadSettings)loadSettings();renderAutomation(initial||reloadSettings);if(initial||existing!==selected)setPositionInputs();initial=false;
 const s=db.snapshots[selected],p=db.positions[selected];$('pair-name').textContent=selected||'添加交易对';$('pause').textContent=db.settings.running?'暂停监控':'恢复监控';
 $('price').textContent=s?.last?fmt(s.last)+' USDT':'—';$('ema').textContent=fmt(s?.ema);$('atr').textContent=fmt(s?.atr);$('stop').textContent=fmt(p?.suggestedStop??s?.candidate);
 $('price-label').textContent=s?.instType==='SWAP'?'标的最新单价（USDT）':'最新单价（USDT / '+(s?.baseCcy||selected.split('-')[0])+'）';
 const holdings=positionMetrics(db,selected,live?Date.now():s?.asOf??Date.now()),money=value=>Number.isFinite(value)?value.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})+' USDT':'—';
 $('holding-value-label').textContent=holdings.valueLabel;$('holding-value').textContent=money(holdings.marketValue);
 $('holding-quantity').textContent=holdings.quantity!==null?fmt(holdings.quantity)+' '+holdings.unit:'—';
 $('holding-cost-label').textContent=holdings.costLabel;$('holding-cost').textContent=money(holdings.cost);
 $('holding-average').textContent='成交均价 '+(holdings.average!==null?fmt(holdings.average)+' USDT':'待核对');
 $('holding-pnl').textContent=(holdings.pnl>0?'+':'')+money(holdings.pnl);$('holding-pnl').className=holdings.pnl>0?'positive':holdings.pnl<0?'negative':'';
 $('holding-return').textContent=holdings.pnlPct!==null?(holdings.pnlPct>0?'+':'')+holdings.pnlPct.toFixed(2)+'%':'';
 $('holding-note').textContent=holdings.note;
 const labels={ENTRY:'入场信号',WAIT:'等待信号',HOLD:'持仓跟踪',RAISE_STOP:'更新止损',EXIT_STOP:'建议退出',EXIT_TP:'到达止盈',STALE:'数据过期',ERROR:'连接异常',ACCOUNT_WAIT:'等待账户同步',PENDING:'委托待完成'};
 $('state').textContent=db.settings.running?(labels[s?.kind]||'读取中'):'已暂停';$('state').className='state '+(['EXIT_STOP','ERROR','STALE'].includes(s?.kind)?'error-state':s?.kind==='WAIT'?'warn':'');
 $('reason').textContent=s?.reason||'首次刷新需要几秒钟；请确认网络可以访问欧易。';$('updated').textContent=s?.asOf?(live?'更新 ':'快照 ')+new Date(s.asOf).toLocaleTimeString('zh-CN',{hour12:false}):'—';
 $('conditions').replaceChildren(...[[s?.close>s?.ema,'收盘价高于均线'],[s?.ema>s?.emaBefore,'均线高于四根前']].map(([ok,label])=>{const el=document.createElement('span');el.className=ok?'yes':'';el.textContent=(ok?'✓ ':'○ ')+label;return el;}));
 const d=db.settings.running?s?.draft:null;$('draft-empty').hidden=Boolean(d);$('draft-values').hidden=!d;$('draft-values').replaceChildren();$('copy').disabled=!d;
 $('prepare').disabled=!d||d.instType!=='SPOT';
 $('draft-type').textContent=d?({BUY:'限价买入',SELL:'市价卖出',AMEND_STOP:'修改止损草稿'}[d.kind]):'等待信号';
 if(d){const pairs=[['交易对',d.instId],['数量',fmt(d.quantity)+(d.unit?' '+d.unit:'')],...(d.price?[['限价',fmt(d.price)+' USDT']]:[]),...(d.notional?[['名义金额',d.notional.toFixed(2)+' USDT']]:[]),...(d.stop?[['止损触发价',fmt(d.stop)]]:[]),...(d.takeProfit?[['止盈触发价',fmt(d.takeProfit)]]:[])];for(const[k,v]of pairs){const div=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=k;dd.textContent=v;div.append(dt,dd);$('draft-values').append(div);}}
 $('draft-note').textContent=s?.instType==='SWAP'?'合约参数按张数和名义价值计算；初版不预填合约网页，也不改变杠杆。':d?.kind==='SELL'?'先确认欧易保护单是否已经成交，避免重复卖出。扩展只填写数量，不提交。':d?.kind==='AMEND_STOP'?'点击“打开并预填”会切到对应页面、定位保护单并打开编辑窗口，保留止盈和数量，只填写新止损。最后由你点击欧易“确认”。':'限价买入止盈按草稿价格计算；实际成交后按成交均价复核。预填的草稿会锁定，过期后须刷新。';
 $('page-status').textContent=db.pageStatus?.instId===selected?'页面反馈：'+db.pageStatus.text:'';
 $('closed').disabled=!p;$('confirm-stop').disabled=!p;
 $('position-source').textContent=db.settings.accountSync?'自动同步':'手动后备';$('position-form').hidden=db.settings.accountSync;
 $('position-status').textContent=positionSummary(db,selected,fmt);
 $('account-status').textContent=db.account?.connected?`读取连接正常 · 可用 USDT ${fmt(db.account.freeUSDT)} · 未完成委托 ${db.account.pendingTotal??0}`:db.account?.error||'尚未连接。行情分析无需凭证；自动预填前需要核实账户状态。';
 $('events').replaceChildren(...db.logs.slice(0,30).map(e=>{const li=document.createElement('li'),time=document.createElement('time'),span=document.createElement('span');time.textContent=new Date(e.time).toLocaleString('zh-CN',{hour12:false});span.textContent=e.text;li.append(time,span);return li;}));
}
function draftText(){const d=db?.snapshots[selected]?.draft;if(!d)return'';return JSON.stringify({交易对:d.instId,动作:d.kind,委托类型:d.orderType,价格:d.price??'市价',数量:d.quantity,数量单位:d.unit??'',止盈:d.takeProfit,止损:d.stop,名义价值USDT:d.notional,说明:'订单草稿；必须核对欧易当前持仓、价格及保护单状态后手动提交。'},null,2);}
$('pair').addEventListener('change',()=>{selected=$('pair').value;render();setPositionInputs();});
$('refresh').addEventListener('click',()=>action({type:'REFRESH'}));
$('pause').addEventListener('click',()=>action({type:'SAVE_SETTINGS',settings:{...db.settings,running:!db.settings.running}}));
$('open-full').addEventListener('click',()=>action({type:'OPEN_PANEL'}));
$('open-trade').addEventListener('click',()=>action({type:'OPEN_TRADE',instId:selected}));
$('prepare').addEventListener('click',()=>{const d=db?.snapshots[selected]?.draft;if(d)action({type:'PREPARE_FORM',instId:selected,expectedKind:d.kind,expectedAlgoId:d.algoId});});
$('test-notification').addEventListener('click',()=>action({type:'TEST_NOTIFICATION'}));
$('copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(draftText());message('草稿参数已复制');}catch{message('剪贴板不可用，请从草稿中选取数值复制',true);}});
$('settings-form').addEventListener('submit',e=>{e.preventDefault();try{const s=validateSettings({...db.settings,watchlist:$('watchlist').value.split(/[,，\s]+/).filter(Boolean),budget:$('budget').value,bar:$('bar').value,tpPct:$('tp-pct').value,emaPeriod:$('ema-period').value,atrPeriod:$('atr-period').value,atrMultiple:$('atr-multiple').value,autoFill:$('auto-fill').checked,notifications:$('notifications').checked,speedBuffer:$('speed-buffer').checked,accountSync:$('account-sync').checked});action({type:'SAVE_SETTINGS',settings:s});}catch(err){message(err.message,true);}});
$('account-form').addEventListener('submit',async e=>{e.preventDefault();if(!live)return;try{let credentials={apiKey:$('api-key').value,secret:$('api-secret').value,passphrase:$('api-passphrase').value};if(!credentials.apiKey&&!credentials.secret&&!credentials.passphrase)credentials=await vault.loadCredentials();if(!credentials||![credentials.apiKey,credentials.secret,credentials.passphrase].every(v=>typeof v==='string'&&v.length>=4))throw new Error('更换凭证时请完整填写三个字段；已有凭证可全部留空直接验证。');$('api-key').value='';$('api-secret').value='';$('api-passphrase').value='';await action({type:'CONNECT_ACCOUNT',credentials});}catch(err){message(err.message,true);}});
$('disconnect').addEventListener('click',()=>action({type:'DISCONNECT_ACCOUNT'}));
$('save-session').addEventListener('click',preserveCredentials);
$('automation-mode').addEventListener('change',()=>{$('automation-live-consent').disabled=$('automation-mode').value!=='live';if($('automation-mode').value!=='live')$('automation-live-consent').checked=false;});
$('automation-form').addEventListener('submit',e=>{e.preventDefault();try{const automation=validateAutomation({mode:$('automation-mode').value,pairs:[...$('automation-pairs').querySelectorAll('input:checked')].map(e=>e.value),minIntervalSeconds:$('automation-interval').value,minTicks:$('automation-ticks').value},db.settings.watchlist);if(automation.mode==='live'&&!$('automation-live-consent').checked)throw new Error('请先勾选允许自动修改真实保护单，再保存设置。');action({type:'CONFIGURE_AUTO_AMEND',automation,acknowledgeLive:$('automation-live-consent').checked});}catch(err){message(err.message,true);}});
$('automation-stop').addEventListener('click',()=>action({type:'CONFIGURE_AUTO_AMEND',automation:{...DEFAULT_AUTOMATION,...db.automation,mode:'off'}}));
$('position-form').addEventListener('submit',e=>{e.preventDefault();action({type:'REGISTER_POSITION',instId:selected,avgPrice:$('avg-price').value,quantity:$('held-quantity').value,exchangeStop:$('exchange-stop').value}).then(setPositionInputs);});
$('closed').addEventListener('click',()=>action({type:'CLOSE_POSITION',instId:selected}).then(setPositionInputs));
$('confirm-stop').addEventListener('click',()=>{const value=prompt('填写你已在欧易确认生效的止损价（这里只做本地记录）',db.positions[selected]?.suggestedStop);if(value!==null)action({type:'CONFIRM_STOP',instId:selected,stop:value}).then(setPositionInputs);});
async function refresh(){if(working)return;try{db=await client.send({type:'GET_STATE',refresh:true});render();}catch(e){message(e.message,true);}}
await preserveCredentials();await storageStatus();await refresh();setInterval(refresh,10000);
