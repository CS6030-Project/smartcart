export const retailers = {
  walmart:['Walmart','walmart.com'], bestbuy:['Best Buy','bestbuy.com'], homedepot:['Home Depot','homedepot.com'], lowes:["Lowe's",'lowes.com'],
  abt:['ABT','abt.com'], electronicexpress:['Electronic Express','electronicexpress.com'], abcwarehouse:['ABC Warehouse','abcwarehouse.com'],
  pcrichard:['P.C. Richard & Son','pcrichard.com'], brandsmart:['BrandsMart USA','brandsmartusa.com'], nfm:['Nebraska Furniture Mart','nfm.com']
};
export function retailerFor(url) {
  try { const u=new URL(url); if(u.protocol!=='https:'||u.username||u.password) return null;
    return Object.keys(retailers).find(k=>u.hostname===retailers[k][1]||u.hostname.endsWith('.'+retailers[k][1]))||null;
  } catch { return null; }
}
export const retailerName=k=>retailers[k]?.[0]||k||'Retailer';
export function safeLink(url){return retailerFor(url)?new URL(url).href:null;}
export function configOf(gateway,apiKey){
  let u;try{u=new URL(gateway.trim());}catch{throw Error('Enter the HTTPS API Gateway address.');}
  if(u.protocol!=='https:'||!/^[a-z0-9.-]+\.gateway\.dev$/.test(u.hostname)||u.port||u.username||u.password||u.search||u.hash||!['/','/api/v1','/api/v1/'].includes(u.pathname))throw Error('Use the Google Cloud API Gateway address, not Cloud Run.');
  if(!/^AIza[A-Za-z0-9_-]{30,50}$/.test(apiKey.trim()))throw Error('Enter the Firebase web API key.');
  return {gateway:u.origin,apiKey:apiKey.trim()};
}
export const money=n=>typeof n==='number'&&Number.isFinite(n)?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n):'Price not listed';
export const categoryNames={television:'Television',refrigerator:'Refrigerator',dishwasher:'Dishwasher',washing_machine:'Washing machine',air_conditioner:'Air conditioner'};
const fields={screenInches:['Screen size','in'],displayType:['Display'],resolution:['Resolution'],nativeRefreshHz:['Refresh rate','Hz'],operatingSystem:['Smart TV system'],hdr:['HDR'],hdmiPorts:['HDMI ports'],finish:['Finish'],capacityCubicFeet:['Capacity','cu ft'],configuration:['Door configuration'],counterDepth:['Counter depth'],widthInches:['Width','in'],heightInches:['Height','in'],depthInches:['Depth','in'],waterDispenser:['Water dispenser'],iceMaker:['Ice maker'],noiseDb:['Noise level','dBA'],thirdRack:['Third rack'],dryingType:['Drying type'],tubMaterial:['Tub material'],loadingType:['Loading type'],maxSpinRpm:['Spin speed','RPM'],steam:['Steam'],washCycles:['Wash cycles'],equipmentType:['Equipment type'],coolingBtu:['Cooling capacity','BTU/h'],coolingBtuBasis:['Cooling rating basis'],voltage:['Voltage','V'],ceer:['Efficiency (CEER)'],heating:['Heating'],wifi:['Wi-Fi'],energyStar:['ENERGY STAR']};
export const fieldLabel=k=>fields[k]?.[0]||k.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,c=>c.toUpperCase());
export function formatValue(k,v){
  if(v===null||v===undefined||v==='')return 'Not confirmed';
  if(typeof v==='boolean')return v?'Yes':'No';
  if(typeof v==='number')return v.toLocaleString('en-US')+(fields[k]?.[1]?' '+fields[k][1]:'');
  return typeof v==='string'?v.replaceAll('_',' '):'Not confirmed';
}
export function featureRows(source={},alternative={},changes={}){
  const keys=[...new Set([...Object.keys(source),...Object.keys(alternative),...Object.keys(changes)])];
  const known=v=>v!==undefined&&v!==null&&v!=='';
  return keys.map(key=>{const a=source[key],b=alternative[key],flag=changes[key];let state='unknown';
    if(known(a)&&known(b)&&flag!=='UNKNOWN'){
      if(flag==='CLOSE')state='close';else if(a===true&&b===false)state='missing';else if(a===false&&b===true)state='added';else if(flag==='DIFFERENT')state='different';else state=Object.is(a,b)?'same':'different';
    }return {key,label:fieldLabel(key),source:formatValue(key,a),alternative:formatValue(key,b),state};});
}
export function makeRequest(product,exactSort='RECOMMENDED',similarSort='RECOMMENDED',group=null,offset=0,limit=5){return {product,sortExact:exactSort,sortSimilar:similarSort,pagination:{exact:{offset:group==='exact'?offset:0,limit:group?(group==='exact'?limit:0):3},similar:{offset:group==='similar'?offset:0,limit:group?(group==='similar'?limit:0):3}}};}
export function responseOK(r){return !!r&&typeof r.status==='string'&&r.product&&['exactMatches','similarProducts'].every(k=>Array.isArray(r[k]?.items)&&Number.isInteger(r[k].total)&&(r[k].nextOffset==null||Number.isInteger(r[k].nextOffset)));}
export function availabilityLabel(value){const v=String(value||'').toLowerCase().replace(/[^a-z]/g,'');if(v.endsWith('outofstock')||v.endsWith('soldout')||v.endsWith('discontinued'))return 'Out of stock';if(v.endsWith('instock'))return 'In stock';if(v.endsWith('preorder')||v.endsWith('presale'))return 'Preorder';if(v.endsWith('backorder'))return 'Backorder';return 'Stock not confirmed';}
export function priceDifference(o){if(!o.priceFresh||!Number.isFinite(o.priceDifference)||availabilityLabel(o.availability)==='Out of stock')return '';const n=o.priceDifference;return n<0?money(-n)+' less':n>0?money(n)+' more':'Same price';}

// Only the two distinct shopper-facing sorts are offered. Migrate older saved preferences.
export function normalizedSorts(sorts = {}) {
    return {exact:sorts?.exact==='PRICE'?'PRICE':'RECOMMENDED',similar:sorts?.similar==='PRICE'?'PRICE':'RECOMMENDED'};
}
export const scanCacheKey = tabId => `scan:${tabId}`;
export function validScanCache(cache, url) {
    return Boolean(cache && cache.url===url && safeLink(url) && cache.product && responseOK(cache.data));
}
export function mergeComparisonPage(current, next, group, replace) {
    const key=group==='exact'?'exactMatches':'similarProducts';
    if (!responseOK(next) || next.status!==current.status || next.product.brand!==current.product.brand || next.product.model!==current.product.model)
        throw new Error('Catalog identity changed. Scan or refresh again.');
    return {...current,[key]:replace?next[key]:{...next[key],items:[...current[key].items,...next[key].items]}};
}
// Build a coherent fresh comparison, never append new offers to a saved price snapshot.
// Initial request returns three per group. Additional windows are requested only as needed.
export async function refreshComparison(api, product, sorts, counts={exact:3,similar:3}) {
    let result=await api.getOffers(product,sorts.exact,sorts.similar);
    if (!responseOK(result)) throw new Error('Unexpected comparison response.');
    for (const [group,key] of [['exact','exactMatches'],['similar','similarProducts']]) {
        const wanted=Math.min(10000,Math.max(3,counts[group]||3));
        while (result[key].items.length<wanted && result[key].nextOffset!=null) {
            const offset=result[key].nextOffset;
            const next=await api.getOffers(product,sorts.exact,sorts.similar,group,offset,Math.min(20,wanted-result[key].items.length));
            result=mergeComparisonPage(result,next,group,false);
            if (result[key].nextOffset!=null && result[key].nextOffset<=offset) throw new Error('Catalog page did not advance. Refresh again.');
        }
    }
    return result;
}
