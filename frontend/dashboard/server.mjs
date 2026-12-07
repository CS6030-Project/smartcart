// Lightweight App Service host. No production dependencies or access to GCP secrets.
import {createServer} from 'node:http';
import {createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {resolve,dirname,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {pipeline} from 'node:stream/promises';

const ROOT=dirname(fileURLToPath(import.meta.url));
const CSP="default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://smartcart-gateway-6h67p2c8.uc.gateway.dev https://identitytoolkit.googleapis.com https://securetoken.googleapis.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const publicFiles=new Set(['index.html','site.css','app.js','client.js','model.js','config.js','shared.js','smartcart.png','interface/dashboard.css','interface/comparison.css','managers/GuestClient.js','managers/ComparisonView.js','downloads/smartcart-extension.zip','release.json']);
const opsFiles=new Set(['ops/index.html','ops/ops.js']);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.zip':'application/zip'};
const SESSION='__Host-sc-admin', STATE='__Host-sc-oauth';
const nonce=()=>randomBytes(32).toString('base64url');
const hash=v=>createHash('sha256').update(v).digest('base64url');
const secureEqual=(a,b)=>{if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
const cookie=(name,value,age)=>`${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;
function cookies(req){return Object.fromEntries((req.headers.cookie||'').split(';').map(x=>x.trim().split(/=(.*)/s).slice(0,2)).filter(x=>x.length===2));}
function signed(secret,obj){const data=Buffer.from(JSON.stringify(obj)).toString('base64url');return data+'.'+createHmac('sha256',secret).update(data).digest('base64url');}
function unpack(secret,value,kind){try{if(!value||value.length>4096)return null;const [data,sig,...rest]=value.split('.');if(rest.length||!secureEqual(sig,createHmac('sha256',secret).update(data).digest('base64url')))return null;const obj=JSON.parse(Buffer.from(data,'base64url'));return obj.kind===kind&&Number.isFinite(obj.exp)&&obj.exp>Date.now()?obj:null;}catch{return null;}}
function headers(res){res.setHeader('Content-Security-Policy',CSP);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');res.setHeader('Cache-Control','no-store');}
function reply(res,status,body,type='text/plain; charset=utf-8'){res.writeHead(status,{'Content-Type':type});res.end(body);}
function redirect(res,url,values=[]){if(values.length)res.setHeader('Set-Cookie',values);res.writeHead(302,{Location:url});res.end();}
export function makeServer({root=ROOT,env=process.env,fetcher=fetch}={}){
 const origin=(env.SMARTCART_ORIGIN||'').trim(),clientId=env.SMARTCART_GITHUB_CLIENT_ID||'',clientSecret=env.SMARTCART_GITHUB_CLIENT_SECRET||'',secret=env.SMARTCART_SESSION_SECRET||'';
 const ids=new Set((env.SMARTCART_ADMIN_IDS||'').split(',').map(s=>s.trim()).filter(s=>/^\d+$/.test(s)));
 const enabled=/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.azurewebsites\.net$/.test(origin)&&clientId&&clientSecret&&secret.length>=43&&ids.size>0;
 const callback=origin+'/team-auth/callback/github';
 const isAdmin=req=>{if(!enabled)return null;const p=unpack(secret,cookies(req)[SESSION],'session');return p&&ids.has(p.id)&&typeof p.login==='string'?p:null;};
 return createServer(async(req,res)=>{headers(res);try{
  if(!['GET','HEAD','POST'].includes(req.method))return reply(res,405,'Method not allowed');
  // Match only exact public paths; reject encoded path separators, traversals, and unknown assets.
  const raw=(req.url||'').split('?')[0];if(!raw.startsWith('/')||raw.includes('%')||raw.includes('\\')||raw.includes('//')||raw.split('/').some(x=>x==='.'||x==='..'))return reply(res,404,'Not found');
  const u=new URL(req.url,'http://localhost');const path=u.pathname;
  if(path==='/team-auth/logout'&&req.method==='POST'){
   if(req.headers.origin!==origin)return reply(res,403,'Invalid origin');
   return redirect(res,'/',[cookie(SESSION,'',0),cookie(STATE,'',0)]);
  }
  if(req.method==='POST')return reply(res,405,'Method not allowed');
  if(path==='/team-auth/me'){
   const p=isAdmin(req);return reply(res,p?200:401,JSON.stringify({clientPrincipal:p?{userDetails:p.login,userRoles:['smartcart-admin']}:null}),'application/json; charset=utf-8');
  }
  if(path==='/team-auth/login/github'){
   if(!enabled)return reply(res,503,'Team sign-in is not configured.');
   const state=nonce(),verifier=nonce();const dest=new URL('https://github.com/login/oauth/authorize');
   dest.search=new URLSearchParams({client_id:clientId,redirect_uri:callback,state,code_challenge:hash(verifier),code_challenge_method:'S256',allow_signup:'false'}).toString();
   return redirect(res,dest.toString(),[cookie(STATE,signed(secret,{kind:'oauth',state,verifier,exp:Date.now()+600000}),600)]);
  }
  if(path==='/team-auth/callback/github'){
   if(!enabled)return reply(res,503,'Team sign-in is not configured.');
   const flow=unpack(secret,cookies(req)[STATE],'oauth'),code=u.searchParams.get('code');
   res.setHeader('Set-Cookie',cookie(STATE,'',0));
   if(!flow||!code||!secureEqual(flow.state,u.searchParams.get('state')))return reply(res,403,'Invalid or expired sign-in. Return to /ops/ and try again.');
   const tokenRes=await fetcher('https://github.com/login/oauth/access_token',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,code,redirect_uri:callback,code_verifier:flow.verifier}),signal:AbortSignal.timeout(10000)});
   if(!tokenRes.ok)return reply(res,502,'GitHub sign-in unavailable.');const token=(await tokenRes.json()).access_token;
   if(typeof token!=='string'||!token)return reply(res,403,'GitHub sign-in failed.');
   const userRes=await fetcher('https://api.github.com/user',{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','User-Agent':'SmartCart-Operations'},signal:AbortSignal.timeout(10000)});
   if(!userRes.ok)return reply(res,502,'GitHub identity unavailable.');const user=await userRes.json();
   if(!Number.isSafeInteger(user.id)||!ids.has(String(user.id))||typeof user.login!=='string')return reply(res,403,'This GitHub account is not an authorized SmartCart administrator.');
   return redirect(res,'/ops/index.html',[cookie(STATE,'',0),cookie(SESSION,signed(secret,{kind:'session',id:String(user.id),login:user.login,exp:Date.now()+7200000}),7200)]);
  }
  let file=path==='/'?'index.html':path==='/ops'||path==='/ops/'?'ops/index.html':path.slice(1);
  if(opsFiles.has(file)&&!isAdmin(req))return redirect(res,'/team-auth/login/github');
  if(path==='/ops')return redirect(res,'/ops/index.html');
  if(!publicFiles.has(file)&&!opsFiles.has(file))return reply(res,404,'Not found');
  const full=resolve(root,file);let info;try{info=await stat(full);}catch{return reply(res,404,'Not found');}if(!info.isFile())return reply(res,404,'Not found');
  res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');res.setHeader('Content-Length',info.size);
  if(file.endsWith('.zip'))res.setHeader('Content-Disposition','attachment; filename="smartcart-extension.zip"');
  res.writeHead(200);if(req.method==='HEAD')return res.end();await pipeline(createReadStream(full),res);
 }catch(e){if(!res.headersSent)reply(res,502,'Request could not be completed.');else res.destroy();}});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){const port=Number(process.env.PORT||8080);makeServer().listen(port,'0.0.0.0',()=>console.log('SmartCart static host listening on '+port));}
