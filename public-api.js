const ALLOWED=new Set(['/api/v5/public/time','/api/v5/public/instruments','/api/v5/market/ticker','/api/v5/market/candles']);
export async function publicGet(path,params={},fetcher=fetch){
  if(!ALLOWED.has(path))throw new Error('仅允许公开行情接口');
  const url=new URL(path,'https://www.okx.com');for(const[k,v]of Object.entries(params))url.searchParams.set(k,String(v));
  const response=await fetcher(url.toString(),{method:'GET',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw new Error(`行情服务 HTTP ${response.status}`);
  const body=await response.json();if(String(body.code)!=='0'||!Array.isArray(body.data))throw new Error(body.msg||'行情服务返回异常');return body.data;
}
export async function readMarket(instId,bar,cachedMeta=null,fetcher=fetch){
 const instType=instId.endsWith('-SWAP')?'SWAP':'SPOT';
 const result=await Promise.allSettled([
  cachedMeta?Promise.resolve([cachedMeta]):publicGet('/api/v5/public/instruments',{instType,instId},fetcher),
  publicGet('/api/v5/market/ticker',{instId},fetcher),
  publicGet('/api/v5/market/candles',{instId,bar,limit:200},fetcher)
 ]);for(const r of result)if(r.status==='rejected')throw r.reason;
 const [inst,ticker,candles]=result.map(r=>r.value);if(!inst[0]||!ticker[0])throw new Error('未找到这个交易对');return{inst:inst[0],ticker:ticker[0],candles};
}
