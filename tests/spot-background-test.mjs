import assert from'node:assert/strict';import fs from'node:fs/promises';import'fake-indexeddb/auto';import{extensionRoot}from'./root-url.mjs';
const fixture=JSON.parse(await fs.readFile(new URL('preview-data.json',extensionRoot),'utf8'));
const sample=structuredClone(fixture.markets['ETH-USDT']);sample.inst={...sample.inst,instId:'SOL-USDT',baseCcy:'SOL',instCategory:'1'};sample.ticker={...sample.ticker,instId:'SOL-USDT'};fixture.markets['SOL-USDT']=sample;
const memory={local:{sentinel:{keep:true}},session:{}},requests=[];let handler;
function area(key){return{async get(k){return{[k]:structuredClone(memory[key][k])};},async set(obj){Object.assign(memory[key],structuredClone(obj));},async remove(k){delete memory[key][k];},async setAccessLevel(){}};}
globalThis.chrome={storage:{local:area('local'),session:area('session')},runtime:{id:'test',getURL:x=>'chrome-extension://test/'+x,onMessage:{addListener:fn=>handler=fn},onInstalled:{addListener(){}},onStartup:{addListener(){}}},alarms:{get:async()=>({}),create:async()=>{},onAlarm:{addListener(){}}},notifications:{create:async()=>'',onClicked:{addListener(){}},onButtonClicked:{addListener(){}}},tabs:{create:async()=>({id:1})}};
globalThis.fetch=async(url,options)=>{const u=new URL(url);requests.push({url:String(url),method:options.method});let rows;
 if(u.pathname==='/api/v5/public/time')rows=[{ts:String(fixture.now)}];
 else if(u.pathname==='/api/v5/public/instruments'){const id=u.searchParams.get('instId');rows=id?(fixture.markets[id]?[fixture.markets[id].inst]:[]):Object.values(fixture.markets).map(x=>x.inst);}
 else if(u.pathname==='/api/v5/market/ticker')rows=[fixture.markets[u.searchParams.get('instId')].ticker];
 else if(u.pathname==='/api/v5/market/candles')rows=fixture.markets[u.searchParams.get('instId')].candles;
 else throw new Error('Unexpected private/network request');return{ok:true,json:async()=>({code:'0',data:rows})};};
await import(new URL('background.js',extensionRoot));const call=m=>new Promise(resolve=>handler(m,{id:'test',url:'chrome-extension://test/panel.html'},resolve));
let r=await call({type:'GET_SPOT_CATALOG'});assert(r.ok);assert(r.data.items.some(x=>x.instId==='SOL-USDT'));assert(r.data.items.every(x=>!x.instId.endsWith('SWAP')));
const count=requests.length;r=await call({type:'GET_SPOT_CATALOG'});assert(r.ok);assert.equal(requests.length,count);
r=await call({type:'ADD_SPOT',instId:'SOL-USDT'});assert(r.ok);assert(r.data.added);assert(r.data.state.settings.watchlist.includes('SOL-USDT'));assert.equal(r.data.state.settings.budget,50);assert(r.data.state.snapshots['SOL-USDT']);
const after=requests.length;r=await call({type:'ADD_SPOT',instId:'SOL-USDT'});assert(r.ok);assert(!r.data.added);assert.equal(requests.length,after);assert.equal(r.data.state.settings.watchlist.filter(x=>x==='SOL-USDT').length,1);
assert(!(await call({type:'ADD_SPOT',instId:'ETH-USDC'})).ok);assert(!(await call({type:'ADD_SPOT',instId:'NONEXISTENT-USDT'})).ok);
r=await call({type:'GET_STATE'});assert(r.data.settings.watchlist.includes('SOL-USDT'));assert(memory.local.sentinel.keep);assert(!r.data.ledger);assert(!r.data.anchors);
const blocked=await new Promise(resolve=>handler({type:'ADD_SPOT',instId:'SOL-USDT'},{id:'test',tab:{url:'https://www.okx.com/zh-hans/trade-spot/btc-usdt'}},resolve));assert(!blocked.ok);
assert(requests.every(x=>x.method==='GET'));assert(!requests.some(x=>new URL(x.url).pathname.startsWith('/api/v5/trade/')));
const result={passed:true,checks:['无需账户凭证即可搜索公开现货目录','目录缓存避免重复接口请求','新增后立即保存并初始化该交易对行情','重复添加幂等且不重复拉取','拒绝非USDT及不存在的交易对','保留预算与其他扩展状态','网页端不能修改监控列表','新增不调用下单或其他交易接口'],requests:requests.length};console.log(JSON.stringify(result,null,2));await fs.writeFile(new URL('./spot-background-test-results.json',import.meta.url),JSON.stringify(result,null,2));
