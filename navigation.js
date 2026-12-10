export function matchesTradeTab(tab,instId){
 try{const url=new URL(tab.url);const type=instId.endsWith('-SWAP')?'swap':'spot';return url.origin==='https://www.okx.com'&&new RegExp(`/trade-${type}/${instId.toLowerCase()}/?$`,'i').test(url.pathname);}catch{return false;}
}
export async function openTradeTab(instId,{preferredTabId,chromeApi=chrome}={}){
 if(!/^[A-Z0-9]+-USDT(?:-SWAP)?$/.test(instId))throw new Error('交易对格式不正确');
 const matches=(await chromeApi.tabs.query({url:'https://www.okx.com/*'})).filter(t=>matchesTradeTab(t,instId));
 let tab=matches.find(t=>t.id===preferredTabId)||matches.find(t=>t.active)||matches[0];
 if(tab)tab=await chromeApi.tabs.update(tab.id,{active:true});
 else tab=await chromeApi.tabs.create({url:`https://www.okx.com/zh-hans/trade-${instId.endsWith('-SWAP')?'swap':'spot'}/${instId.toLowerCase()}`,active:true});
 if(tab.windowId!==undefined&&chromeApi.windows?.update)await chromeApi.windows.update(tab.windowId,{focused:true});
 if(!Number.isInteger(tab.id))throw new Error('未取得交易页面标识');
 return tab;
}
