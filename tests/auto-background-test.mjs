import assert from 'node:assert/strict';import fs from 'node:fs/promises';import 'fake-indexeddb/auto';import {extensionRoot} from './root-url.mjs';
const fixtures=JSON.parse(await fs.readFile(new URL('preview-data.json',extensionRoot),'utf8'));
const memory={local:{},session:{}},requests=[],notifications=[];let handler,unknown=false;
const order={instId:'XMINIMAX-USDT',algoId:'123456789',side:'sell',ordType:'oco',sz:'2',slTriggerPx:'23',slOrdPx:'-1',slTriggerPxType:'last',tpTriggerPx:'30',tpOrdPx:'-1',tpTriggerPxType:'last',tdMode:'cash',state:'live'};
const area=name=>({async get(key){return{[key]:structuredClone(memory[name][key])};},async set(value){Object.assign(memory[name],structuredClone(value));},async remove(key){delete memory[name][key];},async setAccessLevel(){}});
globalThis.chrome={storage:{local:area('local'),session:area('session')},runtime:{id:'test-extension',getURL:p=>'chrome-extension://test-extension/'+p,onMessage:{addListener:f=>handler=f},onInstalled:{addListener(){}},onStartup:{addListener(){}}},alarms:{async get(){return{};},async create(){},onAlarm:{addListener(){}}},notifications:{async create(id,body){notifications.push({id,...body});},onClicked:{addListener(){}},onButtonClicked:{addListener(){}}},tabs:{async query(){throw new Error('Automatic mode must not open browser pages');},async create(){throw new Error('Automatic mode must not open browser pages');}}};
globalThis.fetch=async(url,options)=>{
 const u=new URL(url);requests.push({path:u.pathname,method:options.method});let rows=[];
 if(options.method==='POST'){
  assert.equal(u.pathname,'/api/v5/trade/amend-algos');const body=JSON.parse(options.body);
  assert.equal(body.cxlOnFail,false);assert(!('newSz'in body));assert(!('newTpTriggerPx'in body));
  assert.equal(memory.local['traildesk-v1'].autoStates[order.instId].status,'inflight');
  if(unknown)throw new Error('simulated timeout');order.slTriggerPx=body.newSlTriggerPx;
  return{ok:true,json:async()=>({code:'0',data:[{algoId:body.algoId,reqId:body.reqId,sCode:'0'}]})};
 }
 if(u.pathname==='/api/v5/public/time')rows=[{ts:String(fixtures.now)}];
 else if(u.pathname==='/api/v5/public/instruments')rows=[fixtures.markets[u.searchParams.get('instId')].inst];
 else if(u.pathname==='/api/v5/market/ticker')rows=[fixtures.markets[u.searchParams.get('instId')].ticker];
 else if(u.pathname==='/api/v5/market/candles')rows=fixtures.markets[u.searchParams.get('instId')].candles;
 else if(u.pathname==='/api/v5/account/balance')rows=[{details:[{ccy:'USDT',cashBal:'100',availBal:'100'},{ccy:'XMINIMAX',cashBal:'2'}]}];
 else if(u.pathname==='/api/v5/trade/orders-pending')rows=[];
 else if(u.pathname==='/api/v5/trade/orders-algo-pending')rows=u.searchParams.get('ordType')==='oco'?[{...order}]:[];
 else if(u.pathname==='/api/v5/trade/fills')rows=u.searchParams.get('instId')===order.instId?[{instId:order.instId,side:'buy',fillPx:'23.5',fillSz:'2',fee:'0',feeCcy:'USDT',billId:'fill1',ordId:'buy1',ts:String(fixtures.now-60000)}]:[];
 else throw new Error('Unexpected test request '+u.pathname);
 return{ok:true,json:async()=>({code:'0',data:rows})};
};
await import(new URL('background.js',extensionRoot));
const ui={id:'test-extension',url:'chrome-extension://test-extension/panel.html'},call=(m,s=ui)=>new Promise(resolve=>handler(m,s,resolve));
let r=await call({type:'CONNECT_ACCOUNT',credentials:{apiKey:'fake-key',secret:'fake-secret',passphrase:'fake-passphrase'}});assert(r.ok);assert.equal(r.data.automation.mode,'off');assert(!requests.some(x=>x.method==='POST'));
const automation={mode:'live',pairs:[order.instId],minIntervalSeconds:60,minTicks:2};
r=await call({type:'CONFIGURE_AUTO_AMEND',automation,acknowledgeLive:true},{id:'test-extension',tab:{id:1,url:'https://www.okx.com/trade-spot/xminimax-usdt'}});assert(!r.ok);
r=await call({type:'CONFIGURE_AUTO_AMEND',automation});assert(!r.ok);assert(!requests.some(x=>x.method==='POST'));
r=await call({type:'CONFIGURE_AUTO_AMEND',automation,acknowledgeLive:true});assert(r.ok);assert(!requests.some(x=>x.method==='POST'));assert.equal(memory.local['traildesk-v1'].automation.mode,'live');
r=await call({type:'REFRESH'});assert(r.ok);assert.equal(r.data.autoStates[order.instId].status,'verified');assert.equal(requests.filter(x=>x.method==='POST').length,1);assert.equal(r.data.positions[order.instId].exchangeStop,Number(order.slTriggerPx));assert.equal(order.tpTriggerPx,'30');assert.equal(order.sz,'2');assert.equal(r.data.snapshots[order.instId].kind,'HOLD');assert.equal(r.data.snapshots[order.instId].draft,null);
r=await call({type:'REFRESH'});assert(r.ok);assert.equal(requests.filter(x=>x.method==='POST').length,1);assert(notifications.some(x=>x.id==='traildesk-auto-'+order.instId));
r=await call({type:'CONFIGURE_AUTO_AMEND',automation:{mode:'off',pairs:['REMOVED-USDT']}});assert(r.ok);assert.equal(r.data.automation.mode,'off');
r=await call({type:'DISCONNECT_ACCOUNT'});assert(r.ok);assert.equal(r.data.automation.mode,'off');assert(!memory.session.readCredentials);assert(!JSON.stringify(memory.local).includes('fake-secret'));
const result={passed:true,checks:['旧版升级保持默认关闭与只读请求','网页不能启用自动修改','实盘授权勾选必需','保存开关只写配置不立即提交','后台轮询完成核对、修改和确认','原止盈数量保持不变','生效后清理过时修改草稿','连续轮询不重复修改','自动结果通知','删除交易对后仍能立即关闭','断开凭证关闭自动修改'],network:'mocked only'};
await fs.writeFile(new URL('auto-background-test-results.json',extensionRoot),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
