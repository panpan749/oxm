export const PERIODS = {'5m':300000,'15m':900000,'30m':1800000,'1H':3600000,'4H':14400000};
export const DEFAULTS = Object.freeze({running:true,notifications:true,autoFill:true,accountSync:true,bar:'15m',emaPeriod:20,atrPeriod:14,atrMultiple:2.5,tpPct:20,budget:50,reservePct:0.2,speedBuffer:false,quoteMaxAgeSeconds:120,watchlist:['XMINIMAX-USDT','BTC-USDT','ETH-USDT']});
export const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
export function tickCeil(n,t){return Number((Math.ceil(n/t-1e-9)*t).toFixed(12));}
export function tickFloor(n,t){return Number((Math.floor(n/t+1e-9)*t).toFixed(12));}
export function numberText(n){return new Intl.NumberFormat('en-US',{useGrouping:false,maximumSignificantDigits:14}).format(Number(n));}
export function validateSettings(input){
  const s={...DEFAULTS,...input};
  for(const key of ['running','notifications','autoFill','speedBuffer','accountSync']) if(typeof s[key]!=='boolean')throw new Error('开关参数不正确');
  const bounds={emaPeriod:[5,100],atrPeriod:[5,100],atrMultiple:[0.5,8],tpPct:[0.1,200],budget:[1,100000],reservePct:[0.05,5],quoteMaxAgeSeconds:[15,300]};
  for(const[k,[lo,hi]]of Object.entries(bounds)){s[k]=Number(s[k]);if(!Number.isFinite(s[k])||s[k]<lo||s[k]>hi)throw new Error(`${k} 超出允许范围`);}
  if(!Number.isInteger(s.emaPeriod)||!Number.isInteger(s.atrPeriod)||!PERIODS[s.bar])throw new Error('周期参数不正确');
  if(!Array.isArray(s.watchlist)||s.watchlist.length>8)throw new Error('最多监控 8 个交易对');
  s.watchlist=[...new Set(s.watchlist.map(x=>String(x).trim().toUpperCase()))];
  if(s.watchlist.some(x=>!/^([A-Z0-9]+)-USDT(?:-SWAP)?$/.test(x)))throw new Error('初版支持 USDT 现货及 USDT 线性永续');
  return s;
}
export function calculateIndicators(raw,settings){
  const seen=new Map();
  for(const row of raw){if(String(row[8])==='1')seen.set(Number(row[0]),row);}
  const rows=[...seen.values()].sort((a,b)=>Number(a[0])-Number(b[0]));
  if(rows.length<Math.max(settings.emaPeriod,settings.atrPeriod)+5)throw new Error('已收盘 K 线不足');
  let ema=null,atr=null,es=0,as=0;
  return rows.map((r,i)=>{
    const [ts,o,h,l,c,vol]=r.map(Number),prev=i?Number(rows[i-1][4]):c;
    if(![ts,o,h,l,c,vol].every(Number.isFinite)||l<=0||h<Math.max(o,c)||l>Math.min(o,c)||vol<0)throw new Error('行情记录异常');
    if(i&&ts-Number(rows[i-1][0])!==PERIODS[settings.bar])throw new Error('K 线存在缺口，暂不生成交易草稿');
    const tr=Math.max(h-l,Math.abs(h-prev),Math.abs(l-prev));
    if(i<settings.emaPeriod){es+=c;if(i===settings.emaPeriod-1)ema=es/settings.emaPeriod;}else ema=2/(settings.emaPeriod+1)*c+(1-2/(settings.emaPeriod+1))*ema;
    if(i<settings.atrPeriod){as+=tr;if(i===settings.atrPeriod-1)atr=as/settings.atrPeriod;}else atr=((settings.atrPeriod-1)*atr+tr)/settings.atrPeriod;
    return{ts,o,h,l,c,vol,ema,atr};
  });
}
export function validateInstrument(inst){
  if(!inst||inst.state!=='live')throw new Error('交易对未处于可交易状态');
  if(!['SPOT','SWAP'].includes(inst.instType))throw new Error('初版不支持该产品类型');
  if(inst.instType==='SPOT'&&inst.quoteCcy!=='USDT')throw new Error('当前预算以 USDT 计价');
  if(inst.instType==='SWAP'&&(inst.ctType!=='linear'||inst.settleCcy!=='USDT'||inst.ctValCcy!==inst.instId.split('-')[0]))throw new Error('仅支持面值以标的资产计量的 USDT 线性永续');
  const tick=Number(inst.tickSz),lot=Number(inst.lotSz),min=Number(inst.minSz),face=inst.instType==='SPOT'?1:Number(inst.ctVal)*Number(inst.ctMult||1);
  if(![tick,lot,min,face].every(n=>Number.isFinite(n)&&n>0))throw new Error('数量或价格精度缺失');
  return{tick,lot,min,face};
}
export function analyzeMarket({inst,ticker,candles,settings,previous={},now=Date.now()}){
  const {tick,lot,min,face}=validateInstrument(inst),bars=calculateIndicators(candles,settings),b=bars.at(-1),old=bars.at(-5);
  const last=Number(ticker.last),ask=Number(ticker.askPx),bid=Number(ticker.bidPx),quoteTs=Number(ticker.ts);
  if(![last,quoteTs].every(n=>Number.isFinite(n)&&n>0))throw new Error('最新价格缺失');
  const barEnd=b.ts+PERIODS[settings.bar],stale=now-quoteTs>settings.quoteMaxAgeSeconds*1000||quoteTs-now>30000||now-barEnd>PERIODS[settings.bar]+45000||barEnd>now+5000;
  const trendUp=b.c>b.ema&&b.ema>old.ema;
  const speed=b.atr>0?clamp((b.ema-old.ema)/(4*b.atr),0,1):0;
  const k=settings.atrMultiple+(settings.speedBuffer?speed:0),candidate=tickCeil(b.ema-k*b.atr,tick);
  const position=previous.position?{...previous.position}:null;
  let canReenter=previous.canReenter??true;
  if(!trendUp)canReenter=true;
  let kind='WAIT',reason='等待价格高于均线，且均线比四根 K 线前更高',draft=null;
  if(stale){kind='STALE';reason='报价或 K 线已过期，暂停预填';}
  else if(position){
    if(!Number.isFinite(position.avgPrice)||position.avgPrice<=0||!Number.isFinite(position.quantity)||position.quantity<min)throw new Error('本地持仓记录不完整');
    const previousStop=position.suggestedStop??0;
    position.suggestedStop=Math.max(previousStop,position.exchangeStop??0,candidate);
    position.tp=position.tp??tickCeil(position.avgPrice*(1+settings.tpPct/100),tick);
    const q=tickFloor(position.quantity,lot),bidRef=bid>0?bid:last;
    if(last<=position.suggestedStop){kind='EXIT_STOP';reason='价格已达到建议止损线，请核对欧易实际持仓及保护单状态';}
    else if(last>=position.tp){kind='EXIT_TP';reason='价格已达到固定止盈线，请核对欧易是否已经成交';}
    else if(position.suggestedStop>(position.exchangeStop??0)+tick*.5){kind='RAISE_STOP';reason=position.exchangeStop?'建议上调止损；网页预填不代表修改已生效':'尚未登记欧易已生效的止损，请核对并设置保护单';}
    else{kind='HOLD';reason='持仓跟踪中，保持现有保护价';}
    if(kind.startsWith('EXIT'))draft={kind:'SELL',side:'sell',orderType:'market',quantity:q,unit:inst.instType==='SPOT'?inst.baseCcy:'张',referencePrice:bidRef,notional:q*face*bidRef};
    else if(kind==='RAISE_STOP')draft={kind:'AMEND_STOP',side:'sell',orderType:'algo',quantity:q,stop:position.suggestedStop,takeProfit:position.tp};
  }else if(trendUp&&b.vol>0&&canReenter&&b.atr>0){
    if(!(ask>0&&bid>0&&ask>=bid)){kind='WAIT';reason='买卖报价不完整，暂不生成草稿';}
    else{
      const price=tickCeil(ask,tick),allocation=settings.budget*(1-settings.reservePct/100),quantity=tickFloor(allocation/(price*face),lot);
      if(quantity<min){kind='WAIT';reason='预算低于该交易对最小下单数量';}
      else if(candidate<=0||candidate>=price){kind='WAIT';reason='候选止损无效，等待下根 K 线';}
      else{kind='ENTRY';reason='已收盘价格高于 EMA，且 EMA 正在上升';draft={kind:'BUY',side:'buy',orderType:'limit',price,quantity,unit:inst.instType==='SPOT'?inst.baseCcy:'张',notional:quantity*face*price,stop:candidate,takeProfit:tickCeil(price*(1+settings.tpPct/100),tick)};}
    }
  }else if(!canReenter){reason='上次退出后，等待上涨条件先消失再重现';}
  if(draft){draft={...draft,instId:inst.instId,instType:inst.instType,tick,lot,id:`${inst.instId}:${kind}:${b.ts}:${position?.openedAt??''}:${draft.stop??''}`,createdAt:now,expiresAt:Math.min(now+90000,barEnd+PERIODS[settings.bar]+15000),autoFillSupported:inst.instType==='SPOT'};}
  const eventKey=kind==='ENTRY'?`ENTRY:${previous.lastKind==='ENTRY'&&previous.eventKey?previous.eventKey.split(':').at(-1):b.ts}`:kind.startsWith('EXIT')?`${kind}:${position?.openedAt}`:kind==='RAISE_STOP'?`${kind}:${position?.openedAt}:${draft.stop}`:`${kind}`;
  return{instId:inst.instId,instType:inst.instType,baseCcy:inst.baseCcy||inst.ctValCcy,meta:inst,last,ask,bid,quoteTs,asOf:now,barEnd,close:b.c,ema:b.ema,emaBefore:old.ema,atr:b.atr,k,candidate,trendUp,kind,reason,draft,position,canReenter,eventKey,lastKind:kind,chart:bars.slice(-45).map(x=>({ts:x.ts,c:x.c,ema:x.ema,candidate:x.ema-settings.atrMultiple*x.atr})),localPnl:position?(last-position.avgPrice)*position.quantity*face:null};
}
export function notificationFor(snapshot,prior={}){
  if(!['ENTRY','RAISE_STOP','EXIT_STOP','EXIT_TP'].includes(snapshot.kind)||snapshot.eventKey===prior.notifiedEvent)return null;
  const labels={ENTRY:'出现入场信号',RAISE_STOP:'建议调整止损',EXIT_STOP:'达到建议止损价',EXIT_TP:'达到固定止盈价'};
  const detail=snapshot.kind==='ENTRY'?`参考价 ${numberText(snapshot.draft.price)}，名义金额约 ${snapshot.draft.notional.toFixed(2)} USDT`:`当前 ${numberText(snapshot.last)}，建议止损 ${numberText(snapshot.position.suggestedStop)}，止盈 ${numberText(snapshot.position.tp)}`;
  return{title:`${snapshot.instId} · ${labels[snapshot.kind]}`,message:`${detail}。请核对当前订单；买卖草稿由你提交。`,event:snapshot.eventKey};
}
