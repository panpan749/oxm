import {DEFAULTS,validateSettings,analyzeMarket,notificationFor} from './core.js';
import {appendSpot} from './spot-catalog.js';
import {DEFAULT_AUTOMATION,validateAutomation} from './auto-amend.js';
const fixtures=await(await fetch('./preview-data.json')).json();
let db={version:1,settings:{...DEFAULTS},automation:{...DEFAULT_AUTOMATION,pairs:[]},autoStates:{},snapshots:{},positions:{},logs:[],notified:{},updatedAt:0};
let catalog=null;
async function loadCatalog(){if(!catalog)catalog=await(await fetch('./preview-catalog.json')).json();return{...catalog,stale:false};}
function update(){for(const id of db.settings.watchlist){const f=fixtures.markets[id];if(!f){db.snapshots[id]={instId:id,kind:'WAIT',reason:'已加入预览监控；安装版本会实时读取此交易对。该预览只包含部分行情快照。',draft:null};continue;}const prior=db.snapshots[id]||{};const now=fixtures.now;const s=analyzeMarket({...f,settings:db.settings,previous:{...prior,position:db.positions[id]??null},now});db.snapshots[id]=s;if(s.position)db.positions[id]=s.position;const notice=notificationFor(s,{notifiedEvent:db.notified[id]});if(notice){db.notified[id]=notice.event;db.logs.unshift({time:Date.now(),type:'preview',instId:id,text:'预览：'+notice.title});}}db.updatedAt=Date.now();}
export async function send(m){
 if(m.type==='CONFIGURE_AUTO_AMEND'){const value=validateAutomation(m.automation,db.settings.watchlist);if(value.mode==='live')throw new Error('预览不能启用实盘模式；可选择演练查看界面。');db.automation=value;return structuredClone(db);}
 if(m.type==='GET_SPOT_CATALOG'){if(m.force)catalog=null;return loadCatalog();}
 if(m.type==='ADD_SPOT'){const list=(await loadCatalog()).items,spot=list.find(x=>x.instId===m.instId);if(!spot)throw new Error('请从现货搜索结果中选择');const next=appendSpot(db.settings,spot);db.settings=next.settings;if(db.settings.running)update();return{added:next.added,instId:spot.instId,state:structuredClone(db)};}
 if(m.type==='PREPARE_FORM')return{ok:true,message:'预览：安装版将复用对应欧易页、打开保护单编辑窗口并预填，最终确认仍由你操作。'};
 if(m.type==='SAVE_SETTINGS'){const next=validateSettings(m.settings);if(next.bar!=='15m')throw new Error('交互预览只有15分钟行情快照；安装版本可切换其他周期。');db.settings=next;}
 if(m.type==='REGISTER_POSITION'){const avg=Number(m.avgPrice),qty=Number(m.quantity);if(!(avg>0&&qty>0))throw new Error('请输入实际成交均价与数量');db.positions[m.instId]={avgPrice:avg,quantity:qty,exchangeStop:m.exchangeStop?Number(m.exchangeStop):null,suggestedStop:0,openedAt:Date.now(),tp:null};}
 if(m.type==='CLOSE_POSITION'){delete db.positions[m.instId];if(db.snapshots[m.instId])db.snapshots[m.instId].canReenter=false;}
 if(m.type==='CONFIRM_STOP'){const p=db.positions[m.instId];if(p)p.exchangeStop=Number(m.stop);}
 if(m.type==='OPEN_TRADE'){throw new Error('这是预览；安装扩展后此按钮打开你选定的欧易交易页面。');}
 if(m.type==='OPEN_PANEL'){window.open('panel.html','_blank');return{ok:true};}
 if(m.type==='TEST_NOTIFICATION'){db.logs.unshift({time:Date.now(),type:'preview',text:'预览：桌面通知测试，不会发送真实通知。'});return{ok:true};}
 if(db.settings.running)update();return structuredClone(db);
}
