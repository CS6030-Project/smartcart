import {GATEWAY,FIREBASE_WEB_API_KEY,LOCAL_DEMO} from '../config.js';
import {configOf,responseOK} from '../shared.js';
async function jsonFetch(url,options={}){const response=await fetch(url,{...options,signal:AbortSignal.timeout(45000),credentials:'omit',cache:'no-store',redirect:'error'});let data;try{data=await response.json();}catch{data=null;}return {status:response.status,ok:response.ok,data};}
const errors={400:'The product information could not be validated.',401:'Secure connection expired. Please retry.',403:'Access is not configured for this extension.',413:'Too much product information.',429:'Too many requests. Please try again shortly.',503:'Comparison service temporarily unavailable.'};
export class ApiClient{
  constructor(storage=chrome.storage.local,transport=jsonFetch){this.storage=storage;this.transport=transport;this.pending=null;}
  async config(){const {firebaseWebKey}=await this.storage.get('firebaseWebKey');const key=FIREBASE_WEB_API_KEY||firebaseWebKey;if(!key)throw Error('Set the Firebase web API key in Settings first.');return configOf(GATEWAY,key);}
  async token(config,force=false){if(this.pending)return this.pending;this.pending=this.getToken(config,force);try{return await this.pending;}finally{this.pending=null;}}
  async getToken(config,force){const {guest}=await this.storage.get('guest');if(!force&&guest?.key===config.apiKey&&guest.expiresAt>Date.now()+90000)return guest.idToken;let r;
    if(guest?.key===config.apiKey&&guest.refreshToken){r=await this.transport('https://securetoken.googleapis.com/v1/token?key='+encodeURIComponent(config.apiKey),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:guest.refreshToken})});if(r.ok)r={ok:true,data:{idToken:r.data?.id_token,refreshToken:r.data?.refresh_token,expiresIn:r.data?.expires_in}};else if(!['TOKEN_EXPIRED','INVALID_REFRESH_TOKEN','USER_NOT_FOUND','USER_DISABLED','INVALID_GRANT'].some(x=>String(r.data?.error?.message||'').startsWith(x)))throw Error(r.status===429?errors[429]:'Unable to refresh secure session.');}
    if(!r?.ok)r=await this.transport('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key='+encodeURIComponent(config.apiKey),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({returnSecureToken:true})});
    const d=r.data;if(!r.ok||!d?.idToken||!d?.refreshToken||!Number.isFinite(Number(d.expiresIn))||Number(d.expiresIn)<=0)throw Error(r.status===429?errors[429]:'Unable to establish secure session. Check Firebase configuration.');
    await this.storage.set({guest:{key:config.apiKey,idToken:d.idToken,refreshToken:d.refreshToken,expiresAt:Date.now()+Number(d.expiresIn)*1000}});return d.idToken;
  }
  async compare(body){
    if(LOCAL_DEMO){
      // The local package is built separately; never route live requests to an arbitrary URL.
      const origin=globalThis.location?.origin==='http://localhost:3000'?'http://localhost:3000':'http://127.0.0.1:3000';
      const r=await this.transport(origin+'/api/v1/compare',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body)});
      if(!r.ok)throw Error(errors[r.status]||'Local comparison unavailable. Check that Docker SmartCart is running.');
      if(!responseOK(r.data))throw Error('Unexpected local comparison response.');return r.data;
    }
    const config=await this.config();const send=async force=>this.transport(config.gateway+'/api/v1/compare',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json',Authorization:'Bearer '+await this.token(config,force)},body:JSON.stringify(body)});let r=await send(false);if(r.status===401)r=await send(true);if(!r.ok)throw Error(errors[r.status]||'Comparison unavailable. Please retry.');if(!responseOK(r.data))throw Error('Unexpected comparison response. Please retry.');return r.data;}
}
