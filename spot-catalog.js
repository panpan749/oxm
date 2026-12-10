import {validateSettings} from './core.js';
const ALIASES={BTC:['Bitcoin','比特币'],ETH:['Ethereum','以太坊'],SOL:['Solana','索拉纳'],DOGE:['Dogecoin','狗狗币'],XRP:['Ripple','瑞波'],XMINIMAX:['MiniMax','稀宇'],XGOOGL:['Google','Alphabet','谷歌'],XSNDK:['SanDisk','闪迪'],XANT:['Anthropic','Claude'],XSOXS:['SOXS','半导体反向ETF']};
export const MAX_WATCHLIST=8;
export function normalizeSpotCatalog(rows){
 const unique=new Map();
 for(const r of rows||[]){
  if(r.instType!=='SPOT'||r.state!=='live'||r.quoteCcy!=='USDT')continue;
  const instId=String(r.instId||'').toUpperCase(),baseCcy=String(r.baseCcy||'').toUpperCase();
  if(!/^[A-Z0-9]+-USDT$/.test(instId)||instId!==baseCcy+'-USDT')continue;
  const aliases=[...new Set([...(ALIASES[baseCcy]||[]),r.instName,r.fullName].filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim()))];
  unique.set(instId,{instId,baseCcy,quoteCcy:'USDT',name:aliases[0]||baseCcy,aliases,category:r.instCategory==='3'?'TradFi 现货':'现货'});
 }
 return [...unique.values()].sort((a,b)=>a.instId.localeCompare(b.instId,'en'));
}
const normalized=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[\s/_-]+/g,'');
export function searchSpots(items,query,watchlist=[],limit=60){
 const q=normalized(query),added=new Set(watchlist),ranked=[];
 for(const row of items){
  const base=normalized(row.baseCcy),id=normalized(row.instId),aliases=(row.aliases||[]).map(normalized);let rank=100;
  if(!q)rank=added.has(row.instId)?1:0;
  else if(id===q)rank=0;
  else if(base===q)rank=1;
  else if(base.startsWith(q))rank=2;
  else if(id.startsWith(q))rank=3;
  else if(aliases.includes(q))rank=4;
  else if(aliases.some(a=>a.startsWith(q)))rank=5;
  else if(base.includes(q))rank=6;
  else if(id.includes(q))rank=7;
  else if(aliases.some(a=>a.includes(q)))rank=8;
  if(rank!==100)ranked.push({...row,added:added.has(row.instId),rank});
 }
 ranked.sort((a,b)=>a.rank-b.rank||a.instId.localeCompare(b.instId,'en'));
 return{total:ranked.length,items:ranked.slice(0,limit)};
}
export function appendSpot(settings,spot){
 if(!spot||!/^[A-Z0-9]+-USDT$/.test(spot.instId))throw new Error('请从欧易现货搜索结果中选择交易对');
 if(settings.watchlist.includes(spot.instId))return{settings,added:false};
 if(settings.watchlist.length>=MAX_WATCHLIST)throw new Error(`最多监控 ${MAX_WATCHLIST} 个交易对，请先在设置中移除一个`);
 return{settings:validateSettings({...settings,watchlist:[...settings.watchlist,spot.instId]}),added:true};
}
