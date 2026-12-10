// Signed GET requests only. Credentials are restored from the local vault.
const READ_PATHS=new Set(['/api/v5/account/balance','/api/v5/account/positions','/api/v5/trade/fills','/api/v5/trade/fills-history','/api/v5/trade/orders-pending','/api/v5/trade/orders-algo-pending']);
export async function signRead(secret,timestamp,requestPath,cryptoApi=crypto){
 const encoder=new TextEncoder(),key=await cryptoApi.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=new Uint8Array(await cryptoApi.subtle.sign('HMAC',key,encoder.encode(timestamp+'GET'+requestPath)));
 return btoa(String.fromCharCode(...bytes));
}
export async function privateGet(path,params,credentials,{offset=0,fetcher=fetch,cryptoApi=crypto}={}){
 if(!READ_PATHS.has(path))throw new Error('账户模块仅允许指定的读取接口');
 if(!credentials?.apiKey||!credentials.secret||!credentials.passphrase)throw new Error('请在扩展内配置只读 API 凭证');
 const query=new URLSearchParams();for(const[k,v]of Object.entries(params||{}))if(v!==undefined&&v!=='')query.set(k,String(v));
 const requestPath=path+(query.size?'?'+query:'');const timestamp=new Date(Date.now()+offset).toISOString();
 const signature=await signRead(credentials.secret,timestamp,requestPath,cryptoApi);
 const response=await fetcher('https://www.okx.com'+requestPath,{method:'GET',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(12000),headers:{'OK-ACCESS-KEY':credentials.apiKey,'OK-ACCESS-SIGN':signature,'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-PASSPHRASE':credentials.passphrase}});
 if(!response.ok)throw new Error('账户读取失败 HTTP '+response.status);
 const body=await response.json();if(String(body.code)!=='0'||!Array.isArray(body.data))throw new Error(`账户接口 ${body.code??'error'}：${body.msg||'读取失败'}`);
 return body.data;
}
export function normalizedFills(rows,instId){return rows.filter(r=>r.instId===instId).map(r=>({id:String(r.billId||`${r.ordId}:${r.tradeId}`),ordId:String(r.ordId),side:r.side,px:Number(r.fillPx),quantity:Number(r.fillSz),fee:Number(r.fee||0),feeCcy:r.feeCcy,ts:Number(r.ts||r.fillTime)})).filter(r=>r.px>0&&r.quantity>0&&['buy','sell'].includes(r.side)&&Number.isFinite(r.ts));}
export function reconstructSpot(fills,baseCcy){
 let qty=0,cost=0,complete=true,openedAt=null;
 const rows=[...new Map(fills.map(f=>[f.id,f])).values()].sort((a,b)=>a.ts-b.ts||a.id.localeCompare(b.id));
 for(const f of rows){
  const baseFee=f.feeCcy===baseCcy?f.fee:0;
  if(f.side==='buy'){const net=f.quantity+baseFee;if(net<=0){complete=false;continue;}if(qty<1e-12)openedAt=f.ts;cost+=net*f.px;qty+=net;}
  else{const removed=f.quantity-baseFee;if(removed>qty+1e-9){complete=false;qty=0;cost=0;openedAt=null;continue;}const avg=qty>0?cost/qty:0;qty-=removed;cost=Math.max(0,cost-removed*avg);if(qty<1e-10){qty=0;cost=0;openedAt=null;complete=true;}}
 }
 return{quantity:qty,avgPrice:qty>0?cost/qty:null,complete,openedAt};
}
export function reconcileSpot({inst,balance,fills,algos=[],orders=[],previous=null}){
 const details=balance?.details||[],item=details.find(d=>d.ccy===inst.baseCcy);
 const quantity=Number(item?.cashBal??0),lot=Number(inst.lotSz),min=Number(inst.minSz);
 if(!Number.isFinite(quantity)||quantity<0)return{status:'unsupported',reason:'检测到借币或异常余额，暂不自动跟踪',position:null,pendingOrders:orders.length};
 if(quantity<min)return{status:'flat',position:null,pendingOrders:orders.length,dust:quantity};
 const ledger=reconstructSpot(fills,inst.baseCcy),tolerance=Math.max(lot*2,quantity*1e-8);
 if(!ledger.complete||!ledger.avgPrice||Math.abs(ledger.quantity-quantity)>tolerance)return{status:'basis_unknown',reason:'已读取最新余额，但成交历史与数量尚未对齐；正在补查历史，暂不推断成本或修改保护单',observedQuantity:quantity,baseCcy:inst.baseCcy,checkedAt:Date.now(),position:null,pendingOrders:orders.length};
 const matching=algos.filter(a=>a.instId===inst.instId&&a.side==='sell'&&Math.abs(Number(a.sz)-quantity)<=tolerance&&['live','partially_effective',''].includes(a.state||''));
 const stops=matching.filter(a=>Number(a.slTriggerPx)>0);
 const exact=stops.length===1?stops[0]:null;
 const closePrice=(a,b)=>Math.abs(Number(a||0)-Number(b||0))<=Number(inst.tickSz)/2+1e-10;
 const priceMatches=exact?algos.filter(a=>a.instId===inst.instId&&a.side==='sell'&&closePrice(a.slTriggerPx,exact.slTriggerPx)&&closePrice(a.tpTriggerPx,exact.tpTriggerPx)).length:0;
 const protection=exact?{verified:true,algoId:String(exact.algoId),instId:inst.instId,side:'sell',ordType:exact.ordType||(Number(exact.tpTriggerPx)>0?'oco':'conditional'),quantity:Number(exact.sz),stop:Number(exact.slTriggerPx),takeProfit:Number(exact.tpTriggerPx)>0?Number(exact.tpTriggerPx):null,tradeMode:exact.tdMode??null,state:exact.state??null,stopOrderPrice:exact.slOrdPx??null,stopTriggerType:exact.slTriggerPxType||'last',takeProfitOrderPrice:exact.tpOrdPx??null,takeProfitTriggerType:exact.tpTriggerPxType||'last',priceMatches,checkedAt:Date.now()}:null;
 const same=previous&&previous.source==='api'&&previous.openedAt===ledger.openedAt;
 const allStops=algos.filter(a=>a.instId===inst.instId&&a.side==='sell'&&Number(a.slTriggerPx)>0&&['live','partially_effective',''].includes(a.state||'')),single=allStops.length===1?allStops[0]:null;
 const protectionQuantity=single?Number(single.sz):null,protectionWarning=single&&Math.abs(protectionQuantity-quantity)>tolerance?`保护单数量 ${protectionQuantity} 与总持仓 ${quantity} 不一致，自动修改暂停；请核对新增持仓的保护范围`:null;
 const position={source:'api',quantity,avgPrice:ledger.avgPrice,openedAt:ledger.openedAt,lastVerifiedAt:Date.now(),exchangeStop:exact?Number(exact.slTriggerPx):null,exchangeAlgoId:exact?.algoId??null,protection,protectionQuantity,protectionWarning,protectionAmbiguous:stops.length>1,suggestedStop:same?previous.suggestedStop??0:0,tp:same?previous.tp:null};
 return{status:'position',position,pendingOrders:orders.length,protectionCount:stops.length};
}
export async function syncAccount({ids,metas,credentials,ledger={},anchors={},fillState={},offset=0},options={}){
 const opts={offset,...options};
 const [balanceRows,pending,conditional,oco,swapRows]=await Promise.all([
  privateGet('/api/v5/account/balance',{},credentials,opts),
  privateGet('/api/v5/trade/orders-pending',{limit:100},credentials,opts),
  privateGet('/api/v5/trade/orders-algo-pending',{ordType:'conditional',limit:100},credentials,opts),
  privateGet('/api/v5/trade/orders-algo-pending',{ordType:'oco',limit:100},credentials,opts),
  ids.some(x=>x.endsWith('-SWAP'))?privateGet('/api/v5/account/positions',{instType:'SWAP'},credentials,opts):Promise.resolve([])
 ]);
 const balance=balanceRows[0]||{},algos=[...new Map([...conditional,...oco].map(a=>[a.algoId||JSON.stringify(a),a])).values()],instruments={};
 const newLedger={...ledger},newAnchors={...anchors},newFillState={...fillState};
 for(const id of ids){
  const inst=metas[id];if(!inst)continue;const openOrders=pending.filter(x=>x.instId===id);
  if(inst.instType==='SWAP'){
   const rows=swapRows.filter(x=>x.instId===id&&Number(x.pos)!==0);
   if(!rows.length)instruments[id]={status:'flat',position:null,pendingOrders:openOrders.length};
   else if(rows.length!==1||rows[0].posSide==='short'||Number(rows[0].pos)<0)instruments[id]={status:'unsupported',reason:'初版仅跟踪单一多头仓位',position:null,pendingOrders:openOrders.length};
   else{const p=rows[0],matched=algos.filter(a=>a.instId===id&&a.side==='sell'&&Number(a.slTriggerPx)>0&&Math.abs(Number(a.sz)-Math.abs(Number(p.pos)))<Number(inst.lotSz)*2);instruments[id]={status:'position',pendingOrders:openOrders.length,position:{source:'api',quantity:Math.abs(Number(p.pos)),avgPrice:Number(p.avgPx),openedAt:Number(p.cTime),exchangeStop:matched.length===1?Number(matched[0].slTriggerPx):null,exchangeAlgoId:matched.length===1?matched[0].algoId:null,suggestedStop:0,tp:null}};}
   continue;
  }
  const current=Number(balance.details?.find(x=>x.ccy===inst.baseCcy)?.cashBal??0);
  let rows;try{rows=await privateGet('/api/v5/trade/fills',{instType:'SPOT',instId:id,limit:100},credentials,opts);}catch(error){instruments[id]=current<Number(inst.minSz)?{status:'flat',position:null,pendingOrders:openOrders.length}:{status:'basis_unknown',reason:'余额已读取，但成交接口暂不可用：'+error.message,observedQuantity:current,baseCcy:inst.baseCcy,checkedAt:Date.now(),position:null,pendingOrders:openOrders.length};continue;}
  const recent=normalizedFills(rows,id),anchor=anchors[id]||{ts:0,ids:[]};
  const after=recent.filter(x=>x.ts>anchor.ts||(x.ts===anchor.ts&&!anchor.ids.includes(x.id)));
  newLedger[id]=[...new Map([...(ledger[id]||[]),...after].map(x=>[x.id,x])).values()].sort((a,b)=>a.ts-b.ts).slice(-2000);
  const aligned=()=>{const value=reconstructSpot(newLedger[id],inst.baseCcy);return value.complete&&value.avgPrice>0&&Math.abs(value.quantity-current)<=Math.max(Number(inst.lotSz)*2,current*1e-8);};
  // Recent fills cover only a short period. Backfill at most two pages per
  // poll, persist the cursor, and never let one pair's failure block others.
  let historyReason='';
  if(current>=Number(inst.minSz)&&!aligned()&&Date.now()>=(newFillState[id]?.nextAt||0)){
   const progress={after:newFillState[id]?.after||'',nextAt:0};
   try{for(let page=0;page<2&&!aligned();page++){
    const history=await privateGet('/api/v5/trade/fills-history',{instType:'SPOT',instId:id,limit:100,after:progress.after},credentials,opts);
    const additions=normalizedFills(history,id).filter(x=>x.ts>anchor.ts||(x.ts===anchor.ts&&!anchor.ids.includes(x.id)));
    newLedger[id]=[...new Map([...newLedger[id],...additions].map(x=>[x.id,x])).values()].sort((a,b)=>a.ts-b.ts).slice(-2000);
    const cursor=String(history.at(-1)?.billId||'');
    if(history.length<100||!cursor||cursor===progress.after){progress.after='';progress.nextAt=Date.now()+3600000;break;}progress.after=cursor;
   }}catch(error){historyReason='历史成交补查暂不可用：'+error.message;progress.nextAt=Date.now()+60000;}
   newFillState[id]=progress;
  }
  if(aligned())delete newFillState[id];
  if(current<=Number(inst.lotSz)*.01){const lastTs=Math.max(anchor.ts,...recent.map(x=>x.ts));newAnchors[id]={ts:lastTs,ids:[...new Set([...(lastTs===anchor.ts?anchor.ids:[]),...recent.filter(x=>x.ts===lastTs).map(x=>x.id)])]};newLedger[id]=[];}
  instruments[id]={rawSpot:{inst,balance,fills:newLedger[id]||[],algos,orders:openOrders},historyReason};
 }
 return{time:Date.now(),instruments,ledger:newLedger,anchors:newAnchors,fillState:newFillState,freeUSDT:Number(balance.details?.find(x=>x.ccy==='USDT')?.availBal??0),pendingTotal:pending.length};
}
