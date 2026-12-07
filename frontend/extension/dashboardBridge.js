// Narrow extension-to-website protocol. No arbitrary storage, credentials or API proxy.
export function authorizedDashboard(sender,origin) {
    if(!origin||sender?.origin!==origin||!sender.url||(sender.frameId!=null&&sender.frameId!==0))return false;
    try{const u=new URL(sender.url);return u.origin===origin&&u.protocol==='https:'&&['/','/index.html'].includes(u.pathname);}catch{return false;}
}
export function publicBookmarks(items) {
    return (Array.isArray(items)?items:[]).filter(x=>x&&typeof x==='object').map(p=>{
        const out={};for(const key of ['brand','model','url','gtin','retailer','title','savedAt','comparisonAt','comparisonData','comparisonSorts','comparisonOpen'])if(p[key]!=null)out[key]=p[key];return out;
    });
}
export function matchesBookmark(p,id) {
    if(!p||!id||typeof id.savedAt!=='string'||!id.savedAt||p.savedAt!==id.savedAt)return false;
    if(p.url||id.url)return typeof id.url==='string'&&p.url===id.url;
    return typeof id.brand==='string'&&typeof id.model==='string'&&p.brand===id.brand&&p.model===id.model;
}
export function registerDashboardBridge(runtime,storage,origin) {
    if(!origin)return;
    let pending=Promise.resolve();
    runtime.onMessageExternal.addListener((message,sender,reply)=>{
        if(!authorizedDashboard(sender,origin)||!['smartcart.saved.list','smartcart.saved.remove'].includes(message?.type))return false;
        // Serialize bridge operations to avoid competing reads and removes from web tabs.
        const operation=pending.then(async()=>{const {bookmarks=[]}=await storage.get('bookmarks');if(message.type==='smartcart.saved.list')return {ok:true,bookmarks:publicBookmarks(bookmarks)};
            const idx=bookmarks.findIndex(b=>matchesBookmark(b,message.bookmark));if(idx<0)throw Error('Saved product no longer exists. Sync again.');const next=bookmarks.slice();next.splice(idx,1);await storage.set({bookmarks:next});return {ok:true};});
        pending=operation.catch(()=>{});operation.then(reply,()=>reply({ok:false,error:'Could not access saved products. Sync again.'}));return true;
    });
}
