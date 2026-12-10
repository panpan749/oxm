// This module is deliberately separate from the GET-only account client.
// It exposes only a stop amendment, with no place/cancel/transfer endpoints.
import {numberText} from './core.js';
export const AMEND_PATH='/api/v5/trade/amend-algos';
export class AmendmentError extends Error {
 constructor(message,uncertain=false){super(message);this.name='AmendmentError';this.uncertain=uncertain;}
}
export function amendmentBody({instId,algoId,stop,reqId}){
 if(!/^[A-Z0-9]+-USDT$/.test(instId)||!/^\d+$/.test(String(algoId)))throw new Error('自动修改仅支持有订单号的 USDT 现货保护单');
 if(!Number.isFinite(stop)||stop<=0||!/^[A-Za-z0-9]{1,32}$/.test(reqId))throw new Error('止损或请求编号无效');
 return{instId,algoId:String(algoId),newSlTriggerPx:numberText(stop),newSlOrdPx:'-1',newSlTriggerPxType:'last',cxlOnFail:false,reqId};
}
export async function amendStop(request,credentials,{offset=0,fetcher=fetch,cryptoApi=crypto}={}){
 const body=JSON.stringify(amendmentBody(request));
 if(!credentials?.apiKey||!credentials.secret||!credentials.passphrase)throw new Error('未配置 API 凭证');
 const timestamp=new Date(Date.now()+offset).toISOString(),encoder=new TextEncoder();
 const key=await cryptoApi.subtle.importKey('raw',encoder.encode(credentials.secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const signed=new Uint8Array(await cryptoApi.subtle.sign('HMAC',key,encoder.encode(timestamp+'POST'+AMEND_PATH+body)));
 let response,result;
 try{
  response=await fetcher('https://www.okx.com'+AMEND_PATH,{method:'POST',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(12000),headers:{'Content-Type':'application/json','OK-ACCESS-KEY':credentials.apiKey,'OK-ACCESS-SIGN':btoa(String.fromCharCode(...signed)),'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-PASSPHRASE':credentials.passphrase},body});
  if(!response.ok)throw new AmendmentError('修改请求 HTTP '+response.status+'；结果未确认，暂停自动重试',true);
  result=await response.json();
 }catch(error){if(error instanceof AmendmentError)throw error;throw new AmendmentError('修改请求未收到完整响应；暂停重试并等待订单核对',true);}
 if(!result||typeof result.code!=='string')throw new AmendmentError('修改响应格式异常；结果未确认',true);
 if(result.code!=='0')throw new AmendmentError('欧易拒绝修改 '+result.code+'：'+String(result.msg||'请核对 API 交易权限及保护单').slice(0,200));
 const row=Array.isArray(result.data)&&result.data.length===1?result.data[0]:null;
 if(!row||String(row.algoId)!==String(request.algoId)||row.reqId!==request.reqId||typeof row.sCode!=='string')throw new AmendmentError('修改响应与请求不匹配；结果未确认',true);
 if(row.sCode!=='0')throw new AmendmentError('欧易拒绝修改 '+row.sCode+'：'+String(row.sMsg||'保护单未修改').slice(0,200));
 return{algoId:row.algoId,reqId:row.reqId,accepted:true};
}
