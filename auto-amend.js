import {amendStop} from './amend-api.js';
import {privateGet} from './account-api.js';
import {publicGet} from './public-api.js';
export const DEFAULT_AUTOMATION=Object.freeze({mode:'off',pairs:[],minIntervalSeconds:60,minTicks:2});
export function validateAutomation(input,watchlist){
 const value={...DEFAULT_AUTOMATION,...input};
 if(!['off','preview','live'].includes(value.mode)||!Array.isArray(value.pairs)||value.pairs.length>8)throw new Error('自动更新设置无效');
 value.pairs=[...new Set(value.pairs)];
 if(value.pairs.some(id=>!watchlist.includes(id)||!/^[A-Z0-9]+-USDT$/.test(id)))throw new Error('只能选择监控列表中的 USDT 现货');
 if(value.mode!=='off'&&!value.pairs.length)throw new Error('请勾选至少一个要自动更新的现货交易对');
 value.minIntervalSeconds=Number(value.minIntervalSeconds);value.minTicks=Number(value.minTicks);
 if(!Number.isInteger(value.minIntervalSeconds)||value.minIntervalSeconds<60||value.minIntervalSeconds>3600||!Number.isInteger(value.minTicks)||value.minTicks<1||value.minTicks>100)throw new Error('更新间隔须为 60–3600 秒，最小变动须为 1–100 个价格单位');
 return value;
}
const near=(a,b,tolerance)=>Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.abs(Number(a)-Number(b))<=tolerance;
export function sameProtection(order,expected,tick,lot,stop=expected.stop){
 return Boolean(order&&String(order.algoId)===String(expected.algoId)&&order.instId===expected.instId&&order.side==='sell'&&order.tdMode==='cash'&&order.state==='live'&&order.ordType===expected.ordType&&near(order.sz,expected.quantity,lot/100)&&near(order.slTriggerPx,stop,tick/4)&&String(order.slOrdPx)==='-1'&&(order.slTriggerPxType||'last')==='last'&&near(order.tpTriggerPx||0,expected.takeProfit||0,tick/4)&&(!expected.takeProfit||(String(order.tpOrdPx)===expected.takeProfitOrderPrice&&(order.tpTriggerPxType||'last')===expected.takeProfitTriggerType)));
}
export function planAmendment(snapshot,{now=Date.now(),offset=0,minTicks=2}={}){
 const d=snapshot?.draft,p=snapshot?.position,e=d?.expected,tick=Number(snapshot?.meta?.tickSz),lot=Number(snapshot?.meta?.lotSz);
 if(snapshot?.kind!=='RAISE_STOP'||d?.kind!=='AMEND_STOP')throw new Error('目前没有止损上调信号');
 if(d.instType!=='SPOT'||snapshot.meta?.state!=='live'||!(tick>0&&lot>0))throw new Error('自动修改仅支持已上线现货');
 if(p?.source!=='api'||!e?.verified||e.priceMatches!==1||p.protectionAmbiguous||e.instId!==d.instId||String(e.algoId)!==String(d.algoId)||e.side!=='sell'||!['conditional','oco'].includes(e.ordType))throw new Error('尚未找到唯一、已核对的现货保护单');
 if(e.tradeMode!=='cash'||e.state!=='live'||e.stopOrderPrice!=='-1'||e.stopTriggerType!=='last')throw new Error('自动更新仅支持未触发的现货市价止损，触发依据须为最新价');
 if(!Number.isFinite(e.stop)||e.stop<=0||!Number.isFinite(e.quantity)||e.quantity<=0||!near(d.quantity,e.quantity,lot/100)||!near(p.quantity,e.quantity,lot/100)||!near(p.exchangeStop,e.stop,tick/4)||!near(d.takeProfit||0,e.takeProfit||0,tick/4))throw new Error('保护单数量或价格与同步持仓不一致');
 if(![e.checkedAt,d.expiresAt,d.createdAt,snapshot.quoteTs].every(Number.isFinite)||now-e.checkedAt>30000||e.checkedAt>now+5000||d.expiresAt<=now||d.createdAt>now+5000||now-d.createdAt>30000||now+offset-snapshot.quoteTs>30000||snapshot.quoteTs>now+offset+5000)throw new Error('账户或行情已过期，等待下一次同步');
 const stop=Number(d.stop),reference=Math.min(snapshot.last,snapshot.bid>0?snapshot.bid:snapshot.last);
 if(!Number.isFinite(stop)||stop<=0||!near(stop/tick,Math.round(stop/tick),1e-7))throw new Error('新止损不符合价格精度');
 if(stop-e.stop<tick*minTicks-tick*1e-7)throw new Error('止损上调幅度尚未达到最小变动');
 if(!Number.isFinite(reference)||stop>=reference-tick||(e.takeProfit&&stop>=e.takeProfit-tick))throw new Error('价格已接近止损或止盈，不自动修改');
 return{instId:d.instId,algoId:String(d.algoId),stop,expected:structuredClone(e),tick,lot,key:[d.instId,d.algoId,e.stop,stop,p.openedAt].join(':')};
}
async function readProtection(job,credentials,offset){
 const rows=await privateGet('/api/v5/trade/orders-algo-pending',{ordType:job.expected.ordType,instId:job.instId,limit:100},credentials,{offset});
 const matches=rows.filter(row=>String(row.algoId)===job.algoId);return matches.length===1?matches[0]:null;
}
const defaults={loadCredentials:null,readProtection,readTicker:async id=>(await publicGet('/api/v5/market/ticker',{instId:id}))[0],amendStop,persist:async()=>{},notify:async()=>{},shouldProceed:()=>true,now:()=>Date.now()};
// Callers serialize this function. The request intent is persisted BEFORE POST,
// so a worker restart can reconcile it rather than blindly submitting again.
export async function runAutomaticAmendments(db,dependencies={}){
 const deps={...defaults,...dependencies},config={...DEFAULT_AUTOMATION,...db.automation};
 if(config.mode==='off'||!db.settings.running||!db.settings.accountSync)return db;
 db.autoStates??={};
 const report=async(id,state,text)=>{
  const prior=db.autoStates[id];db.autoStates[id]={...state,text,updatedAt:deps.now()};
  if(prior?.text!==text||prior?.status!==state.status){db.logs.unshift({time:deps.now(),type:'auto',instId:id,text});db.logs=db.logs.slice(0,200);try{await deps.notify(id,text,state.status);}catch{}}
  await deps.persist(db);
 };
 let credentials;
 for(const id of config.pairs.filter(id=>db.settings.watchlist.includes(id)&&(!deps.ids||deps.ids.includes(id)))){
  if(!deps.shouldProceed())return db;
  let slot=db.autoStates[id]||{},job=slot.job;
  if(['inflight','uncertain'].includes(slot.status)&&job){
   try{
    credentials??=await deps.loadCredentials();if(!credentials)throw new Error('API 连接不可用');
    const order=await deps.readProtection(job,credentials,db.clockOffset||0);
    if(sameProtection(order,job.expected,job.tick,job.lot,job.stop)){
     const p=db.positions[id];if(p&&String(p.exchangeAlgoId)===job.algoId){p.exchangeStop=job.stop;if(p.protection)p.protection={...p.protection,stop:job.stop,checkedAt:deps.now()};}
     await report(id,{...slot,status:'verified',lastSentAt:slot.lastSentAt},'已核对自动更新生效：止损 '+job.expected.stop+' → '+job.stop+'；止盈和数量保持原值');
    }else await report(id,{...slot,status:'uncertain'},'上次修改结果未确认，自动重试已暂停；请核对欧易保护单');
   }catch{await report(id,{...slot,status:'uncertain'},'上次修改结果未确认，等待 API 恢复后核对；不会重复提交');}
   continue;
  }
  if(slot.status==='blocked')continue;
  if(!db.account?.connected){await report(id,{...slot,status:'waiting'},'自动更新等待账户连接');continue;}
  try{job=planAmendment(db.snapshots[id],{now:deps.now(),offset:db.clockOffset||0,minTicks:config.minTicks});}
  catch(error){if(db.snapshots[id]?.kind==='RAISE_STOP')await report(id,{...slot,status:'waiting'},error.message);continue;}
  if(slot.key===job.key&&(slot.status==='verified'||(config.mode==='preview'&&slot.status==='preview')))continue;
  if(slot.lastSentAt&&deps.now()-slot.lastSentAt<config.minIntervalSeconds*1000)continue;
  if(config.mode==='preview'){
   await report(id,{status:'preview',key:job.key,job,lastSentAt:slot.lastSentAt},'演练：将止损 '+job.expected.stop+' 上调到 '+job.stop+'；未发送修改请求');continue;
  }
  // All checks before this point are local. Refresh the exact order and quote
  // again immediately before a live request; never amend a replacement order.
  try{
   credentials??=await deps.loadCredentials();if(!credentials)throw new Error('API 连接不可用');
   const order=await deps.readProtection(job,credentials,db.clockOffset||0);
   if(!sameProtection(order,job.expected,job.tick,job.lot))throw new Error('原保护单已变化或消失，停止自动更新');
   const ticker=await deps.readTicker(id),now=deps.now()+Number(db.clockOffset||0),ts=Number(ticker?.ts),price=Math.min(Number(ticker?.last),Number(ticker?.bidPx)>0?Number(ticker.bidPx):Number(ticker?.last));
   if(!Number.isFinite(ts)||now-ts>15000||ts>now+5000||!Number.isFinite(price)||job.stop>=price-job.tick)throw new Error('提交前报价过期或已接近止损，停止自动更新');
   if(deps.now()>db.snapshots[id].draft.expiresAt||deps.now()-job.expected.checkedAt>30000)throw new Error('核对耗时过长，等待下一次同步');
  }catch(error){await report(id,{...slot,status:'waiting'},error.message);continue;}
  if(!deps.shouldProceed())return db;
  job.reqId=crypto.randomUUID().replaceAll('-','');slot={status:'inflight',key:job.key,job,lastSentAt:deps.now(),updatedAt:deps.now(),text:'正在提交止损上调，等待欧易确认'};
  db.autoStates[id]=slot;await deps.persist(db);
  if(!deps.shouldProceed()){await report(id,{status:'waiting',lastSentAt:db.autoStates[id]?.lastSentAt},'用户已请求停止；本次修改未发送');return db;}
  try{
   await deps.amendStop(job,credentials,{offset:db.clockOffset||0});
   const order=await deps.readProtection(job,credentials,db.clockOffset||0);
   if(!sameProtection(order,job.expected,job.tick,job.lot,job.stop)){
    await report(id,{...slot,status:'uncertain'},'欧易已受理修改，但尚未核对生效；暂停继续修改，等待下一次读取');continue;
   }
   const p=db.positions[id];if(p){p.exchangeStop=job.stop;if(p.protection)p.protection={...p.protection,stop:job.stop,checkedAt:deps.now()};}
   await report(id,{...slot,status:'verified'},'已核对自动更新生效：止损 '+job.expected.stop+' → '+job.stop+'；止盈和数量保持原值');
  }catch(error){
   const uncertain=error.uncertain!==false;
   await report(id,{...slot,status:uncertain?'uncertain':'blocked'},error.message||'自动修改失败；请核对欧易保护单');
  }
 }
 return db;
}
