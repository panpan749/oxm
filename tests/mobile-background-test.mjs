import assert from 'node:assert/strict';import fs from 'node:fs/promises';import 'fake-indexeddb/auto';import {extensionRoot} from './root-url.mjs';
const fixtures=JSON.parse(await fs.readFile(new URL('preview-data.json',extensionRoot),'utf8')),{positionSummary}=await import(new URL('position-view.js',extensionRoot));
const memory={local:{},session:{}},requests=[];let handler,holding=2,extraVisible=false,pending=false;
const area=name=>({async get(key){return{[key]:structuredClone(memory[name][key])};},async set(value){Object.assign(memory[name],structuredClone(value));},async remove(key){delete memory[name][key];},async setAccessLevel(){}});
globalThis.chrome={storage:{local:area('local'),session:area('session')},runtime:{id:'test-extension',getURL:p=>'chrome-extension://test-extension/'+p,onMessage:{addListener:f=>handler=f},onInstalled:{addListener(){}},onStartup:{addListener(){}}},alarms:{async get(){return{};},async create(){},onAlarm:{addListener(){}}},notifications:{async create(){},onClicked:{addListener(){}},onButtonClicked:{addListener(){}}}};
globalThis.fetch=async(url,options)=>{
 assert.equal(options.method,'GET');const u=new URL(url);requests.push(u.pathname);let rows=[];
 if(u.pathname==='/api/v5/public/time')rows=[{ts:String(fixtures.now)}];
 else if(u.pathname==='/api/v5/public/instruments')rows=[fixtures.markets[u.searchParams.get('instId')].inst];
 else if(u.pathname==='/api/v5/market/ticker')rows=[fixtures.markets[u.searchParams.get('instId')].ticker];
 else if(u.pathname==='/api/v5/market/candles')rows=fixtures.markets[u.searchParams.get('instId')].candles;
 else if(u.pathname==='/api/v5/account/balance')rows=[{details:[{ccy:'USDT',cashBal:'100',availBal:'100'},{ccy:'XMINIMAX',cashBal:String(holding)}]}];
 else if(u.pathname==='/api/v5/trade/orders-pending')rows=pending?[{instId:'XMINIMAX-USDT',ordId:'new-mobile-order'}]:[];
 else if(u.pathname==='/api/v5/trade/orders-algo-pending')rows=u.searchParams.get('ordType')==='oco'?[{instId:'XMINIMAX-USDT',algoId:'123456789',side:'sell',ordType:'oco',sz:'2',slTriggerPx:'23',slOrdPx:'-1',tpTriggerPx:'30',tpOrdPx:'-1',tdMode:'cash',state:'live'}]:[];
 else if(['/api/v5/trade/fills','/api/v5/trade/fills-history'].includes(u.pathname)&&u.searchParams.get('instId')==='XMINIMAX-USDT'){
  rows=[{instId:'XMINIMAX-USDT',side:'buy',fillPx:'23.5',fillSz:'2',fee:'0',feeCcy:'USDT',billId:'100',ordId:'buy1',ts:String(fixtures.now-60000)}];
  if(extraVisible)rows.unshift({instId:'XMINIMAX-USDT',side:'buy',fillPx:'25',fillSz:String(holding-2),fee:'0',feeCcy:'USDT',billId:'101',ordId:'mobile-buy',ts:String(fixtures.now-30000)});
 }else if(!['/api/v5/trade/fills','/api/v5/trade/fills-history'].includes(u.pathname))throw new Error('Unexpected path '+u.pathname);
 return{ok:true,json:async()=>({code:'0',data:rows})};
};
await import(new URL('background.js',extensionRoot));const ui={id:'test-extension',url:'chrome-extension://test-extension/panel.html'},call=m=>new Promise(resolve=>handler(m,ui,resolve)),id='XMINIMAX-USDT';
let r=await call({type:'CONNECT_ACCOUNT',credentials:{apiKey:'fake-key',secret:'fake-secret',passphrase:'fake-passphrase'}});assert(r.ok);assert.equal(r.data.positions[id].quantity,2);
holding=3;r=await call({type:'REFRESH'});assert(r.ok);assert.equal(r.data.snapshots[id].kind,'ACCOUNT_WAIT');assert.equal(r.data.snapshots[id].draft,null);assert.equal(r.data.accountInstruments[id].observedQuantity,3);assert.equal(r.data.positions[id].syncStale,true);assert(positionSummary(r.data,id,String).includes('最新余额 3'));
extraVisible=true;r=await call({type:'REFRESH'});assert(r.ok);assert.equal(r.data.positions[id].quantity,3);assert.equal(r.data.positions[id].avgPrice,24);assert(!r.data.positions[id].syncStale);assert.equal(r.data.positions[id].tp,28.8);assert.equal(r.data.positions[id].exchangeAlgoId,null);assert(r.data.positions[id].protectionWarning);assert(positionSummary(r.data,id,String).includes('账户持仓 3'));
holding=3.5;pending=true;r=await call({type:'REFRESH'});assert(r.ok);assert.equal(r.data.positions[id].quantity,3.5);assert.equal(r.data.positions[id].avgPrice,(47+1.5*25)/3.5);assert.equal(r.data.snapshots[id].kind,'PENDING');assert.equal(r.data.snapshots[id].draft,null);
assert(requests.includes('/api/v5/trade/fills-history'));
const result={passed:true,checks:['余额先到时显示最新数量并标明旧持仓过期','手机成交可见后自动更新总数量和加权均价','加仓导致固定止盈重新计算','旧保护单数量不足明确提示且不冒认覆盖全部','部分成交未完成时仍更新已成交持仓并暂停新草稿','全部请求保持GET'],network:'mocked only'};
await fs.writeFile(new URL('mobile-background-test-results.json',extensionRoot),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
