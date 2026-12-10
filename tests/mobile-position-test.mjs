import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {extensionRoot} from './root-url.mjs';
const {reconcileSpot,syncAccount}=await import(new URL('account-api.js',extensionRoot));const {positionSummary}=await import(new URL('position-view.js',extensionRoot));
const checks=[];async function test(name,fn){await fn();checks.push(name);}
const inst={instId:'BTC-USDT',instType:'SPOT',baseCcy:'BTC',quoteCcy:'USDT',tickSz:'0.01',lotSz:'0.0001',minSz:'0.0001',state:'live'},credentials={apiKey:'fake-key',secret:'fake-secret',passphrase:'fake-passphrase'};
const fill=(id,quantity,px,ts=1000)=>({instId:'BTC-USDT',side:'buy',fillPx:String(px),fillSz:String(quantity),fee:'0',feeCcy:'BTC',billId:String(id),ordId:'buy'+id,ts:String(ts)});
const normalized=r=>({id:r.billId,ordId:r.ordId,side:r.side,px:Number(r.fillPx),quantity:Number(r.fillSz),fee:Number(r.fee||0),feeCcy:r.feeCcy,ts:Number(r.ts)});
const balance=quantity=>({details:[{ccy:'USDT',availBal:'100'},{ccy:'BTC',cashBal:String(quantity)}]});
function reader({quantity,rows=[],history=[],failRecent=false}){const calls=[];return{calls,fetcher:async(url,options)=>{assert.equal(options.method,'GET');const u=new URL(url);calls.push({path:u.pathname,params:Object.fromEntries(u.searchParams)});let data=[];if(u.pathname==='/api/v5/account/balance')data=[balance(quantity)];else if(u.pathname==='/api/v5/trade/fills'){if(failRecent)throw new Error('temporary fills failure');data=rows;}else if(u.pathname==='/api/v5/trade/fills-history')data=typeof history==='function'?history(u.searchParams):history;else if(!['/api/v5/trade/orders-pending','/api/v5/trade/orders-algo-pending'].includes(u.pathname))throw new Error('Unexpected path');return{ok:true,json:async()=>({code:'0',data})};}};}
await test('手机追加成交合并原持仓，数量和加权均价同时更新',()=>{
 const a=reconcileSpot({inst,balance:balance(3),fills:[normalized(fill(1,2,20)),normalized(fill(2,1,30,2000))]});assert.equal(a.position.quantity,3);assert.equal(a.position.avgPrice,70/3);
});
await test('加仓手续费扣基础币时，跟踪净持仓数量',()=>{
 const extra=fill(2,1,30,2000);extra.fee='-0.001';const a=reconcileSpot({inst,balance:balance(2.999),fills:[normalized(fill(1,2,20)),normalized(extra)]});assert.equal(a.position.quantity,2.999);assert(Math.abs(a.position.avgPrice-(40+29.97)/2.999)<1e-9);
});
await test('余额先变而成交尚未可读时，返回最新数量与成本未核对状态',()=>{
 const a=reconcileSpot({inst,balance:balance(3),fills:[normalized(fill(1,2,20))]});assert.equal(a.status,'basis_unknown');assert.equal(a.observedQuantity,3);assert.equal(a.position,null);
});
await test('原保护单只覆盖旧数量时，明确提示不覆盖总持仓并暂停匹配',()=>{
 const a=reconcileSpot({inst,balance:balance(3),fills:[normalized(fill(1,2,20)),normalized(fill(2,1,30,2000))],algos:[{instId:inst.instId,side:'sell',sz:'2',slTriggerPx:'19',algoId:'123',state:'live'}]});assert.equal(a.position.quantity,3);assert.equal(a.position.protectionQuantity,2);assert(a.position.protectionWarning);assert.equal(a.position.exchangeAlgoId,null);
});
await test('只有最近追加成交时，从本机旧记录重建成本，不额外补查历史',async()=>{
 const mock=reader({quantity:3,rows:[fill(2,1,30,2000)]}),a=await syncAccount({ids:[inst.instId],metas:{[inst.instId]:inst},credentials,ledger:{[inst.instId]:[normalized(fill(1,2,20))]}},{fetcher:mock.fetcher});assert.equal(reconcileSpot(a.instruments[inst.instId].rawSpot).position.quantity,3);assert(!mock.calls.some(x=>x.path.endsWith('fills-history')));
});
await test('初始成交超过近期窗口时，通过历史只读接口补齐',async()=>{
 const mock=reader({quantity:3,rows:[fill(2,1,30,2000)],history:[fill(2,1,30,2000),fill(1,2,20)]}),a=await syncAccount({ids:[inst.instId],metas:{[inst.instId]:inst},credentials},{fetcher:mock.fetcher});assert.equal(a.ledger[inst.instId].length,2);assert.equal(reconcileSpot(a.instruments[inst.instId].rawSpot).position.avgPrice,70/3);assert(mock.calls.some(x=>x.path.endsWith('fills-history')));
});
await test('历史补查每轮最多两页，下一轮恢复游标且不重复计费',async()=>{
 const batches=Array.from({length:3},(_,p)=>Array.from({length:100},(_,i)=>fill(300-p*100-i,1,20,3000-p*100-i)));
 const mock=reader({quantity:300,history:params=>!params.get('after')?batches[0]:params.get('after')===batches[0].at(-1).billId?batches[1]:batches[2]});
 let a=await syncAccount({ids:[inst.instId],metas:{[inst.instId]:inst},credentials},{fetcher:mock.fetcher});assert.equal(a.ledger[inst.instId].length,200);assert.equal(mock.calls.filter(x=>x.path.endsWith('fills-history')).length,2);assert(a.fillState[inst.instId].after);
 a=await syncAccount({ids:[inst.instId],metas:{[inst.instId]:inst},credentials,ledger:a.ledger,anchors:a.anchors,fillState:a.fillState},{fetcher:mock.fetcher});assert.equal(a.ledger[inst.instId].length,300);assert.equal(reconcileSpot(a.instruments[inst.instId].rawSpot).position.quantity,300);assert(!a.fillState[inst.instId]);
});
await test('单交易对成交接口失败仍保留该交易对最新余额',async()=>{
 const mock=reader({quantity:3,failRecent:true}),a=await syncAccount({ids:[inst.instId],metas:{[inst.instId]:inst},credentials},{fetcher:mock.fetcher});assert.equal(a.instruments[inst.instId].status,'basis_unknown');assert.equal(a.instruments[inst.instId].observedQuantity,3);
});
await test('面板优先显示最新余额，成本未确认时不冒充旧持仓和均价',()=>{
 const db={settings:{accountSync:true},account:{connected:true},positions:{[inst.instId]:{source:'api',quantity:2,avgPrice:20,syncStale:true}},snapshots:{[inst.instId]:{baseCcy:'BTC'}},accountInstruments:{[inst.instId]:{status:'basis_unknown',observedQuantity:3,reason:'成交等待同步',checkedAt:Date.now()}}};const text=positionSummary(db,inst.instId,String);assert(text.includes('最新余额 3'));assert(!text.includes('均价 20'));assert(!text.includes('账户持仓 2'));db.account.connected=false;assert(positionSummary(db,inst.instId,String).includes('不是最新数量'));
});
const result={passed:true,checks,network:'mocked only'};await fs.writeFile(new URL('mobile-position-test-results.json',extensionRoot),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
