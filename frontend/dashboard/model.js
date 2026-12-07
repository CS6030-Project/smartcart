import { retailerFor, safeLink, retailers, categoryNames, responseOK } from './shared.js';
export const SAMPLES = [
  {brand:'LG',model:'OLED65C6PUA',category:'television',name:'65-inch OLED television'},
  {brand:'Whirlpool',model:'WRS325SDHZ',category:'refrigerator',name:'Side-by-side refrigerator'},
  {brand:'GE',model:'GDT650SYVFS',category:'dishwasher',name:'Built-in dishwasher'},
  {brand:'LG',model:'WM4000HBA',category:'washing_machine',name:'Front-load washing machine'},
  {brand:'LG',model:'LW6024R',category:'air_conditioner',name:'Window air conditioner'}
];
export function productRequest(input={}) {
    const str=k=>typeof input[k]==='string'?input[k].trim():'';
    const out={};
    const brand=str('brand'),model=str('model'),gtin=str('gtin'),url=str('url'),retailer=str('retailer'),category=str('category');
    if(brand.length>100||model.length>160||url.length>2048)throw Error('Product details exceed the supported length.');
    if(Boolean(brand)!==Boolean(model))throw Error('Enter both brand and manufacturer model, or leave both blank.');
    if(brand){out.brand=brand;out.model=model;}
    if(url){const safe=safeLink(url);if(!safe)throw Error('Use an HTTPS product URL from a supported retailer.');out.url=safe;}
    if(gtin){if(![8,12,13,14].includes(gtin.length)||!/^\d+$/.test(gtin))throw Error('Enter a valid GTIN / UPC (8, 12, 13 or 14 digits).');let sum=0;for(let i=gtin.length-2,w=3;i>=0;i--,w=4-w)sum+=Number(gtin[i])*w;if((10-sum%10)%10!==Number(gtin.at(-1)))throw Error('GTIN check digit does not match.');out.gtin=gtin;}
    if(retailer){if(!Object.hasOwn(retailers,retailer))throw Error('Unknown retailer.');if(url&&retailerFor(url)!==retailer)throw Error('Retailer and URL disagree.');out.retailer=retailer;}
    if(category){if(!Object.hasOwn(categoryNames,category))throw Error('Unknown category.');out.category=category;}
    if(!out.model&&!out.url&&!out.gtin)throw Error('Enter brand and model, GTIN, or a known product URL.');
    return out;
}
// Saved observations are never submitted again as current page prices.
export function savedRequest(saved) {
    const source=saved.comparisonData?.product||{};
    const brand=source.brand||saved.brand, model=source.model||saved.model;
    const url=safeLink(saved.url||source.url)||undefined;
    return productRequest({...(brand&&model?{brand,model}:{}),url,gtin:saved.gtin});
}
export function bookmarkKey(p) {return p.url&&safeLink(p.url)?safeLink(p.url):[p.brand||p.comparisonData?.product?.brand,p.model||p.comparisonData?.product?.model,p.gtin].map(x=>String(x||'').trim().toLowerCase()).join('|');}
export function saveLocal(storage, item) {
    const entries=readLocal(storage), key=bookmarkKey(item);
    const updated=entries.filter(p=>bookmarkKey(p)!==key);
    updated.unshift(item);if(updated.length>100)throw Error('Your web collection has reached 100 products. Remove a product first.');
    storage.setItem('smartcart.saved.v1',JSON.stringify(updated));return updated;
}
export function readLocal(storage) {try{const p=JSON.parse(storage.getItem('smartcart.saved.v1')||'[]');return Array.isArray(p)?p.filter(x=>x&&typeof x==='object'):[];}catch{return [];}}
export function deleteLocal(storage,item){storage.setItem('smartcart.saved.v1',JSON.stringify(readLocal(storage).filter(p=>bookmarkKey(p)!==bookmarkKey(item))));}
export function bookmarkFrom(product,data,sorts,open,now=new Date().toISOString()) {
    if(!responseOK(data)||!['RESOLVED','UNLISTED'].includes(data.status))throw Error('Resolve a product before saving it.');
    return {...product,brand:data.product.brand||product.brand,model:data.product.model||product.model,comparisonData:data,comparisonSorts:{...sorts},comparisonOpen:{...open},comparisonAt:now,savedAt:now};
}
