// Local-only credential envelope. No API credential is placed in storage.sync,
// page DOM, messages returned to content scripts, or a separate local program.
const VAULT='traildesk-read-vault-v1',DB='traildesk-keys-v1',KEYS='keys',KEY_ID='account-aes-gcm-v1';
const AAD=new TextEncoder().encode('TrailDesk OKX read-only credentials v1');
let databasePromise=null,serial=Promise.resolve();
function lock(fn){if(globalThis.navigator?.locks?.request)return navigator.locks.request('traildesk-credential-vault',{mode:'exclusive'},fn);const task=serial.then(fn,fn);serial=task.catch(()=>{});return task;}
function database(){
 if(!databasePromise)databasePromise=new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(KEYS))r.result.createObjectStore(KEYS);};r.onerror=()=>reject(new Error('本机凭证存储无法打开'));r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();databasePromise=null;};resolve(r.result);};}).catch(e=>{databasePromise=null;throw e;});
 return databasePromise;
}
async function masterKey(create){
 const db=await database();
 const existing=await new Promise((resolve,reject)=>{const r=db.transaction(KEYS,'readonly').objectStore(KEYS).get(KEY_ID);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(new Error('本机加密密钥读取失败'));});
 if(existing)return existing;if(!create)throw new Error('本机加密密钥缺失，请重新连接只读 API');
 const generated=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 return new Promise((resolve,reject)=>{const tx=db.transaction(KEYS,'readwrite'),store=tx.objectStore(KEYS),r=store.get(KEY_ID);let selected;r.onsuccess=()=>{selected=r.result||generated;if(!r.result)store.put(generated,KEY_ID);};tx.oncomplete=()=>resolve(selected);tx.onerror=()=>reject(new Error('本机加密密钥保存失败'));});
}
function validate(c){if(!c||![c.apiKey,c.secret,c.passphrase].every(v=>typeof v==='string'&&v.length>=4&&v.length<512))throw new Error('保存的凭证格式不完整，请重新连接只读 API');return{apiKey:c.apiKey.trim(),secret:c.secret.trim(),passphrase:c.passphrase};}
const base64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
const bytes=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
async function decrypt(blob){
 if(blob?.version!==1||typeof blob.iv!=='string'||typeof blob.ciphertext!=='string')throw new Error('凭证存储格式不支持，请重新保存');
 try{const key=await masterKey(false);const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(blob.iv),additionalData:AAD},key,bytes(blob.ciphertext));return validate(JSON.parse(new TextDecoder().decode(plain)));}
 catch{throw new Error('无法解密本机保存的凭证，请在扩展内重新连接只读 API');}
}
async function saveUnlocked(input){
 const c=validate(input),key=await masterKey(true),iv=crypto.getRandomValues(new Uint8Array(12));
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:AAD},key,new TextEncoder().encode(JSON.stringify(c)));
 const blob={version:1,iv:base64(iv),ciphertext:base64(encrypted),savedAt:Date.now()};
 await chrome.storage.local.set({[VAULT]:blob});await chrome.storage.session.set({readCredentials:c});
 return{persistent:true,savedAt:blob.savedAt};
}
export function saveCredentials(credentials){return lock(()=>saveUnlocked(credentials));}
export function loadCredentials(){return lock(async()=>{
 const session=(await chrome.storage.session.get('readCredentials')).readCredentials;
 const blob=(await chrome.storage.local.get(VAULT))[VAULT];
 if(session){const c=validate(session);if(!blob)await saveUnlocked(c);return c;}
 if(!blob)return null;
 const restored=await decrypt(blob);await chrome.storage.session.set({readCredentials:restored});return restored;
});}
export function preserveCurrentSession(){return lock(async()=>{
 const session=(await chrome.storage.session.get('readCredentials')).readCredentials,blob=(await chrome.storage.local.get(VAULT))[VAULT];
 if(session){const c=validate(session);let previous=null;if(blob)try{previous=await decrypt(blob);}catch{}
  if(previous&&JSON.stringify(previous)===JSON.stringify(c))return{state:'saved',persistent:true,savedAt:blob.savedAt};
  return{state:blob?'updated':'migrated',...await saveUnlocked(c)};
 }
 if(blob){const c=await decrypt(blob);await chrome.storage.session.set({readCredentials:c});return{state:'restored',persistent:true,savedAt:blob.savedAt};}
 return{state:'empty',persistent:false};
});}
export async function credentialStatus(){const blob=(await chrome.storage.local.get(VAULT))[VAULT];return{persistent:Boolean(blob),savedAt:blob?.savedAt??null};}
export function clearSavedCredentials(){return lock(async()=>{
 await chrome.storage.session.remove('readCredentials');await chrome.storage.local.remove(VAULT);
 const db=await database();await new Promise((resolve,reject)=>{const tx=db.transaction(KEYS,'readwrite');tx.objectStore(KEYS).delete(KEY_ID);tx.oncomplete=resolve;tx.onerror=()=>reject(new Error('本机加密密钥清理失败'));});
 return{persistent:false};
});}
