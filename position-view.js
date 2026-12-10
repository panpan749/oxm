// Keep the latest observed balance separate from a verified cost basis.
export function positionMetrics(db,id,now=Date.now()){
 const p=db.positions?.[id],s=db.snapshots?.[id],a=db.accountInstruments?.[id],automatic=db.settings.accountSync;
 const swap=s?.instType==='SWAP',unit=swap?'张':s?.baseCcy||a?.baseCcy||id.split('-')[0];
 const checkedAt=a?.checkedAt??p?.lastVerifiedAt??db.account?.time;
 const freshAccount=!automatic||(db.account?.connected&&Number.isFinite(checkedAt)&&now-checkedAt<=90000&&checkedAt<=now+5000);
 const num=value=>value===null||value===undefined||value===''?null:Number.isFinite(Number(value))?Number(value):null;
 const observed=automatic&&a?num(a.observedQuantity):num(p?.quantity);
 const quantity=freshAccount&&observed!==null&&observed>=0?observed:null;
 const verified=freshAccount&&(!automatic||(!p?.syncStale&&(!a||['position','flat'].includes(a.status))))&&(!a||a.status!=='flat'||!p);
 const average=verified&&quantity>0&&Number.isFinite(p?.avgPrice)&&p.avgPrice>0?p.avgPrice:null;
 const face=swap?Number(s?.meta?.ctVal)*Number(s?.meta?.ctMult||1):1;
 const exchangeNow=now+Number(db.clockOffset||0),quoteAge=exchangeNow-s?.quoteTs;
 const freshQuote=Number.isFinite(quoteAge)&&quoteAge<=Number(db.settings.quoteMaxAgeSeconds||120)*1000&&quoteAge>=-30000&&Number.isFinite(s?.last)&&s.last>0;
 const units=quantity!==null&&Number.isFinite(face)&&face>0?quantity*face:null;
 const marketValue=units===0?0:units!==null&&freshQuote?units*s.last:null;
 const cost=units===0?0:units!==null&&average!==null?units*average:null;
 const pnl=marketValue!==null&&cost!==null?marketValue-cost:null,pnlPct=pnl!==null&&cost>0?pnl/cost*100:null;
 const note=!freshAccount?'账户快照待更新，暂不显示旧持仓金额':quantity===null?'正在读取持仓数量':!verified?'数量来自最新余额；成交成本仍在核对':!freshQuote&&quantity>0?'最新行情待更新；持仓市值暂不可用':automatic?'剩余持仓成本 = 数量 × 成交均价；未计费用。市值随行情变化。':'手动登记持仓；金额按登记数量和均价估算，未计费用。';
 return{quantity,unit,marketValue,cost,average,pnl,pnlPct,note,checkedAt,valueLabel:swap?'持仓名义价值':'持仓市值',costLabel:swap?'开仓名义金额':'剩余持仓成本'};
}
export function positionSummary(db,id,fmt){
 const p=db.positions[id],s=db.snapshots[id],a=db.accountInstruments?.[id],base=s?.instType==='SWAP'?'张':s?.baseCcy||a?.baseCcy||'';
 if(db.settings.accountSync){
  if(!db.account?.connected)return(db.account?.error||'等待账户读取')+(p?`；上次确认持仓 ${fmt(p.quantity)} ${base}，这不是最新数量。`:'');
  if(a&&Date.now()-a.checkedAt>90000)return`账户快照已过期；上次读取数量 ${fmt(a.observedQuantity)} ${base}。等待刷新。`;
  if(a&&!['position','flat'].includes(a.status))return`欧易最新余额 ${fmt(a.observedQuantity)} ${base}；${a.reason||'成交成本等待核对'}。暂停保护单修改。`;
  if(p?.syncStale)return`上次确认数量 ${fmt(p.quantity)} ${base}；当前持仓尚未核对，不将旧值视为最新。`;
 }
 if(p)return`${p.source==='api'?'账户持仓':'已登记'} ${fmt(p.quantity)} ${base}，均价 ${fmt(p.avgPrice)}；估算浮盈 ${fmt(s?.localPnl)} USDT（未计费用）。欧易已设止损：${p.exchangeStop?fmt(p.exchangeStop):'未识别'}；固定止盈：${fmt(p.tp)}。`+(p.protectionWarning?' '+p.protectionWarning:'')+(a?.checkedAt?' 同步于 '+new Date(a.checkedAt).toLocaleTimeString('zh-CN',{hour12:false})+'。':'');
 return db.settings.accountSync?'当前交易对无可交易持仓。买入成交后将自动同步。':'手动后备模式：登记实际成交价格和数量后开始跟踪。';
}
