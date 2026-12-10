import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHmac} from 'node:crypto';
import {extensionRoot} from './root-url.mjs';
const {amendStop,amendmentBody,AmendmentError,AMEND_PATH}=await import(new URL('amend-api.js',extensionRoot));
const {DEFAULT_AUTOMATION,validateAutomation,planAmendment,sameProtection,runAutomaticAmendments}=await import(new URL('auto-amend.js',extensionRoot));
const checks=[];async function test(name,fn){await fn();checks.push(name);}
globalThis.fetch=()=>{throw new Error('Tests must never contact a live account');};
const now=Date.now(),credentials={apiKey:'fake-test-key',secret:'fake-test-secret',passphrase:'fake-test-passphrase'};
function fixture(){
 const expected={verified:true,algoId:'123456789',instId:'BTC-USDT',side:'sell',ordType:'oco',quantity:1,stop:90,takeProfit:120,tradeMode:'cash',state:'live',stopOrderPrice:'-1',stopTriggerType:'last',takeProfitOrderPrice:'-1',takeProfitTriggerType:'last',priceMatches:1,checkedAt:now};
 const position={source:'api',avgPrice:100,quantity:1,openedAt:now-60000,exchangeStop:90,exchangeAlgoId:expected.algoId,protection:expected};
 const snapshot={instId:'BTC-USDT',kind:'RAISE_STOP',last:100,bid:99.99,quoteTs:now,position,meta:{instType:'SPOT',state:'live',tickSz:'0.01',lotSz:'0.0001'},draft:{kind:'AMEND_STOP',instType:'SPOT',instId:'BTC-USDT',quantity:1,algoId:expected.algoId,stop:95,takeProfit:120,expected,createdAt:now,expiresAt:now+90000}};
 const order={instId:'BTC-USDT',algoId:expected.algoId,side:'sell',ordType:'oco',sz:'1',slTriggerPx:'90',slOrdPx:'-1',slTriggerPxType:'last',tpTriggerPx:'120',tpOrdPx:'-1',tpTriggerPxType:'last',tdMode:'cash',state:'live'};
 const db={settings:{running:true,accountSync:true,watchlist:['BTC-USDT']},account:{connected:true,time:now},snapshots:{'BTC-USDT':snapshot},positions:{'BTC-USDT':position},automation:{...DEFAULT_AUTOMATION,mode:'live',pairs:['BTC-USDT']},autoStates:{},logs:[],clockOffset:0};
 return{db,snapshot,order};
}
function harness(f=fixture(),changes={}){
 let wrote=false;const calls=[],saved=[],notices=[];
 const deps={now:()=>now,loadCredentials:async()=>{calls.push('credentials');return credentials;},readProtection:async()=>{calls.push('read');return{...f.order,slTriggerPx:wrote?'95':f.order.slTriggerPx};},readTicker:async()=>{calls.push('ticker');return{last:'100',bidPx:'99.99',ts:String(now)};},amendStop:async()=>{assert(saved.at(-1)?.autoStates['BTC-USDT'].status==='inflight');calls.push('write');wrote=true;},persist:async db=>{saved.push(structuredClone(db));},notify:async(...args)=>notices.push(args),...changes};
 return{...f,calls,saved,notices,deps,run:()=>runAutomaticAmendments(f.db,deps)};
}
await test('升级默认关闭；自动授权限定监控中的现货',()=>{
 assert.equal(DEFAULT_AUTOMATION.mode,'off');assert.deepEqual(DEFAULT_AUTOMATION.pairs,[]);
 assert.throws(()=>validateAutomation({mode:'live',pairs:[]},['BTC-USDT']));
 assert.throws(()=>validateAutomation({mode:'live',pairs:['BTC-USDT-SWAP']},['BTC-USDT-SWAP']));
 assert.throws(()=>validateAutomation({mode:'live',pairs:['ETH-USDT']},['BTC-USDT']));
 assert.throws(()=>validateAutomation({mode:'live',pairs:['BTC-USDT'],minIntervalSeconds:1},['BTC-USDT']));
});
await test('修改请求只含新止损，保留止盈、数量，失败不撤单',()=>{
 const body=amendmentBody({instId:'BTC-USDT',algoId:'123',stop:95,reqId:'abc',newSz:'9',newTpTriggerPx:'0'});
 assert.deepEqual(Object.keys(body),['instId','algoId','newSlTriggerPx','newSlOrdPx','newSlTriggerPxType','cxlOnFail','reqId']);
 assert.equal(body.cxlOnFail,false);assert.equal(body.newSlOrdPx,'-1');
 for(const stop of [0,-1,NaN,Infinity])assert.throws(()=>amendmentBody({instId:'BTC-USDT',algoId:'123',stop,reqId:'a'}));
 assert.throws(()=>amendmentBody({instId:'BTC-USDT-SWAP',algoId:'123',stop:95,reqId:'a'}));
});
await test('签名覆盖 POST 和精确 JSON 请求体，唯一允许的修改端点',async()=>{
 let recorded;const request={instId:'BTC-USDT',algoId:'123',stop:95,reqId:'abc'};
 await amendStop(request,credentials,{fetcher:async(url,options)=>{recorded={url,options};return{ok:true,json:async()=>({code:'0',data:[{algoId:'123',reqId:'abc',sCode:'0'}]})};}});
 assert.equal(recorded.url,'https://www.okx.com'+AMEND_PATH);assert.equal(recorded.options.method,'POST');assert.equal(recorded.options.credentials,'omit');
 assert.equal(recorded.options.headers['OK-ACCESS-SIGN'],createHmac('sha256',credentials.secret).update(recorded.options.headers['OK-ACCESS-TIMESTAMP']+'POST'+AMEND_PATH+recorded.options.body).digest('base64'));
});
await test('HTTP、网络和响应不匹配视为结果不明；sCode 拒绝不算成功',async()=>{
 const request={instId:'BTC-USDT',algoId:'123',stop:95,reqId:'abc'};
 for(const fetcher of [async()=>{throw new Error('offline');},async()=>({ok:false,status:500}),async()=>({ok:true,json:async()=>({code:'0',data:[{algoId:'999',reqId:'abc',sCode:'0'}]})}),async()=>({ok:true,json:async()=>({code:'0',data:[]})})])await assert.rejects(amendStop(request,credentials,{fetcher}),e=>e.uncertain===true);
 await assert.rejects(amendStop(request,credentials,{fetcher:async()=>({ok:true,json:async()=>({code:'0',data:[{algoId:'123',reqId:'abc',sCode:'51000',sMsg:'rejected'}]})})}),e=>e.uncertain===false);
});
await test('本地计划验证唯一保护单、数量和价格精度',()=>{
 const f=fixture();assert.equal(planAmendment(f.snapshot,{now}).stop,95);assert(sameProtection(f.order,f.snapshot.draft.expected,.01,.0001));
 for(const mutate of [s=>s.draft.expected.priceMatches=2,s=>s.position.quantity=2,s=>s.draft.stop=95.001,s=>s.draft.expected.tradeMode='cross',s=>s.draft.expected.stopOrderPrice='89',s=>s.draft.expected.state='partially_effective',s=>s.draft.expected.stopTriggerType='mark']){const s=structuredClone(f.snapshot);mutate(s);assert.throws(()=>planAmendment(s,{now}));}
});
await test('过期、跨过触发线、止损下降及微小变动都不提交',()=>{
 for(const mutate of [s=>s.quoteTs=now-31000,s=>delete s.quoteTs,s=>s.draft.expected.checkedAt=now-31000,s=>s.draft.expiresAt=now-1,s=>s.draft.stop=101,s=>s.draft.stop=89,s=>s.draft.stop=90.01]){const s=fixture().snapshot;mutate(s);assert.throws(()=>planAmendment(s,{now}));}
});
await test('关闭、暂停和取消同步完全不进入修改流程',async()=>{
 for(const mutate of [d=>d.automation.mode='off',d=>d.settings.running=false,d=>d.settings.accountSync=false,d=>d.automation.pairs=[]]){const h=harness();mutate(h.db);await h.run();assert.equal(h.calls.length,0);}
});
await test('演练只写日志，不调用私人修改或核对接口',async()=>{
 const h=harness();h.db.automation.mode='preview';await h.run();await h.run();assert.equal(h.calls.length,0);assert.equal(h.db.autoStates['BTC-USDT'].status,'preview');assert.equal(h.notices.length,1);assert.equal(h.db.positions['BTC-USDT'].exchangeStop,90);
});
await test('实盘模拟：先持久保存，再提交，最后读取确认；不打开交易页',async()=>{
 const h=harness();await h.run();assert.deepEqual(h.calls,['credentials','read','ticker','write','read']);assert.equal(h.db.autoStates['BTC-USDT'].status,'verified');assert.equal(h.db.positions['BTC-USDT'].exchangeStop,95);assert.equal(h.db.autoStates['BTC-USDT'].job.expected.takeProfit,120);assert.equal(h.db.autoStates['BTC-USDT'].job.expected.quantity,1);
});
await test('从演练切换到实盘后，同一有效建议会提交一次',async()=>{
 const h=harness();h.db.automation.mode='preview';await h.run();h.db.automation.mode='live';await h.run();assert.equal(h.calls.filter(x=>x==='write').length,1);assert.equal(h.db.autoStates['BTC-USDT'].status,'verified');
});
await test('原订单或提交前报价变化时阻止修改',async()=>{
 for(const deps of [{readProtection:async()=>({...fixture().order,sz:'2'})},{readProtection:async()=>({...fixture().order,tpTriggerPx:'125'})},{readProtection:async()=>null},{readTicker:async()=>({last:'94',bidPx:'94',ts:String(now)})},{readTicker:async()=>({last:'100',ts:String(now-16000)})}]){const h=harness(fixture(),deps);await h.run();assert(!h.calls.includes('write'));assert.equal(h.db.autoStates['BTC-USDT'].status,'waiting');}
});
await test('仅处理 AMEND_STOP；自动功能不会买入、卖出或建立保护单',async()=>{
 for(const kind of ['BUY','SELL']){const h=harness();h.snapshot.draft.kind=kind;h.snapshot.kind=kind==='BUY'?'ENTRY':'EXIT_STOP';await h.run();assert.equal(h.calls.length,0);}
 const h=harness();h.snapshot.draft.expected=null;await h.run();assert(!h.calls.includes('write'));
});
await test('超时后不重复提交；下一轮只读取订单确认结果',async()=>{
 const h=harness(fixture(),{amendStop:async()=>{h.calls.push('write');throw new AmendmentError('timeout',true);}});
 await h.run();assert.equal(h.db.autoStates['BTC-USDT'].status,'uncertain');await h.run();assert.equal(h.calls.filter(x=>x==='write').length,1);
 h.deps.readProtection=async()=>({...h.order,slTriggerPx:'95'});await h.run();assert.equal(h.db.autoStates['BTC-USDT'].status,'verified');assert.equal(h.calls.filter(x=>x==='write').length,1);
});
await test('服务工作线程在提交后重启：从持久状态恢复，只核对不重发',async()=>{
 const h=harness();await h.run();const db=structuredClone(h.saved.find(x=>x.autoStates['BTC-USDT'].status==='inflight'));let writes=0;
 await runAutomaticAmendments(db,{...h.deps,amendStop:async()=>writes++,readProtection:async()=>({...h.order,slTriggerPx:'95'})});assert.equal(writes,0);assert.equal(db.autoStates['BTC-USDT'].status,'verified');
});
await test('受理但未生效时保留旧确认值，直到订单读取对齐',async()=>{
 const h=harness(fixture(),{readProtection:async()=>fixture().order});await h.run();assert.equal(h.db.autoStates['BTC-USDT'].status,'uncertain');assert.equal(h.db.positions['BTC-USDT'].exchangeStop,90);await h.run();assert.equal(h.calls.filter(x=>x==='write').length,1);
});
await test('API 明确拒绝后暂停，连续轮询不反复尝试',async()=>{
 const h=harness(fixture(),{amendStop:async()=>{h.calls.push('write');throw new AmendmentError('trade permission missing',false);}});await h.run();assert.equal(h.db.autoStates['BTC-USDT'].status,'blocked');await h.run();assert.equal(h.calls.filter(x=>x==='write').length,1);
});
await test('持久存储失败发生在 POST 之前，不提交修改',async()=>{
 const h=harness(fixture(),{persist:async()=>{throw new Error('storage unavailable');}});await assert.rejects(h.run());assert(!h.calls.includes('write'));
});
await test('核对中或保存期间收到关闭信号，立即阻止未发送的修改',async()=>{
 let allowed=true;const h=harness(fixture(),{shouldProceed:()=>allowed,readTicker:async()=>{allowed=false;return{last:'100',ts:String(now)};}});await h.run();assert(!h.calls.includes('write'));
 allowed=true;const h2=harness(fixture(),{shouldProceed:()=>allowed,persist:async()=>{allowed=false;}});await h2.run();assert(!h2.calls.includes('write'));assert.equal(h2.db.autoStates['BTC-USDT'].status,'waiting');
});
await test('每交易对限频；单交易对刷新不修改其他交易对',async()=>{
 const h=harness();h.db.autoStates['BTC-USDT']={status:'verified',lastSentAt:now-20000};await h.run();assert.equal(h.calls.length,0);
 const h2=harness(fixture(),{ids:['ETH-USDT']});await h2.run();assert.equal(h2.calls.length,0);
});
await test('网页适配器继续保留最终确认；只读客户端保持 GET 白名单',async()=>{
 const account=await fs.readFile(new URL('account-api.js',extensionRoot),'utf8'),form=await fs.readFile(new URL('form-adapter.js',extensionRoot),'utf8'),manifest=JSON.parse(await fs.readFile(new URL('manifest.json',extensionRoot),'utf8'));
 assert(!account.includes("method:'POST'"));assert(!/\.submit\s*\(/.test(form));assert(!manifest.permissions.some(x=>['cookies','debugger','nativeMessaging'].includes(x)));
});
const result={passed:true,checks,network:'mocked only; no live account access',checkCount:checks.length};
await fs.writeFile(new URL('auto-amend-test-results.json',extensionRoot),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
