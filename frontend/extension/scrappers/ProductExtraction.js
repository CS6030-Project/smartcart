// Runs only in the current tab after Scan is pressed.
export function extractProduct(retailer){
  const page=new URL(location.href);
  const clean=v=>{if(v&&typeof v==='object'&&!Array.isArray(v))v=v.name??v.value;if(typeof v!=='string'&&typeof v!=='number')return;const s=String(v).replace(/\s+/g,' ').trim();return s&&s.length<=300&&!/^(unknown|n\/a|not available|none)$/i.test(s)?s:undefined;};
  const label=v=>(clean(v)||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const one=values=>{const a=[...new Set(values.map(clean).filter(Boolean))];return a.length===1?a[0]:undefined;};
  const samePage=u=>{try{const x=new URL(u,page.href);return x.protocol==='https:'&&x.hostname.replace(/^www\./,'')===page.hostname.replace(/^www\./,'')&&x.pathname.replace(/\/$/,'')===page.pathname.replace(/\/$/,'');}catch{return false;}};
  const productUrl=new URL(page.href);productUrl.hash='';productUrl.search='';
  const patterns={walmart:/^\/ip\/.+/i,bestbuy:/^\/(?:product|site)\/.+/i,homedepot:/^\/p\/.+/i,lowes:/^\/pd\/.+/i,abt:/\/p\/\d+\.html$/i,electronicexpress:/^\/catalog\/\d+/i,pcrichard:/\/[^/]+\.html$/i,brandsmart:/^\/products\/[^/]+/i,abcwarehouse:/^\/[a-z0-9]+(?:-[a-z0-9]+)+\/?$/i,nfm:/\/\d+\.html$/i};
  const nonProduct=/\/(?:search|category|collections|browse|cart|checkout|account)(?:\/|$)/i.test(page.pathname);
  if(nonProduct)return {error:'Open an individual product page, then scan again.'};
  const likely=!!patterns[retailer]?.test(page.pathname);
  const products=[],main=[];const isProduct=x=>[x?.['@type']].flat().some(t=>t==='Product'||t==='https://schema.org/Product');
  function walk(x,depth=0){if(!x||typeof x!=='object'||depth>8)return;if(Array.isArray(x)){x.slice(0,200).forEach(v=>walk(v,depth+1));return;}if(isProduct(x))products.push(x);if(x.mainEntity){for(const v of [x.mainEntity].flat())if(isProduct(v))main.push(v);walk(x.mainEntity,depth+1);}if(x['@graph'])walk(x['@graph'],depth+1);}
  for(const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0,40)){try{if(script.textContent.length<2_000_000)walk(JSON.parse(script.textContent));}catch{}}
  const unique=[...new Set(products)],matches=unique.filter(p=>[p.url,p['@id'],p.mainEntityOfPage?.['@id']].some(u=>typeof u==='string'&&samePage(u)));
  const p=matches.length===1?matches[0]:matches.length>1?null:main.length===1?main[0]:likely&&unique.length===1?unique[0]:null;
  if(unique.length>1&&!p)return {error:'Multiple products detected. Open the exact product page and retry.'};
  let embedded={};if(retailer==='walmart'&&likely){try{embedded=JSON.parse(document.getElementById('__NEXT_DATA__')?.textContent||'{}')?.props?.pageProps?.initialData?.data?.product||{};}catch{}}
  const props=new Map();function add(k,v){k=label(k);v=clean(v);if(!k||!v)return;if(!props.has(k))props.set(k,[]);props.get(k).push(v);}
  for(const x of [p?.additionalProperty||[],embedded.specifications||[],embedded.additionalProperty||[]].flat())add(x?.name??x?.label??x?.key,x?.value??x?.values??x?.attributeValue);
  if(p||likely){for(const r of [...document.querySelectorAll('tr,[role="row"]')].slice(0,400)){const c=[...r.querySelectorAll('th,td,[role="cell"],[role="gridcell"]')];if(c.length===2)add(c[0].innerText,c[1].innerText);}for(const dt of [...document.querySelectorAll('dt')].slice(0,300))if(dt.nextElementSibling?.tagName==='DD')add(dt.innerText,dt.nextElementSibling.innerText);
    // Walmart's labelled visible product details, adapted from the original extension.
    if(retailer==='walmart')for(const node of [...document.querySelectorAll('span,dt,strong')].slice(0,2000)){const k=label(node.innerText);if(['brand','model','modelnumber','manufacturerpartnumber','mpn'].includes(k))add(k,node.nextElementSibling?.innerText);}
  }
  const prop=(...keys)=>one(keys.flatMap(k=>props.get(label(k))||[]));
  const brand=clean(p?.brand)||clean(embedded.brand)||prop('Brand','Manufacturer');
  const model=one([p?.mpn,p?.modelNumber])||clean(p?.model)||one([embedded.model,embedded.modelNumber,embedded.manufacturerPartNumber])||prop('Model','Model number','Manufacturer model number','Manufacturer part number','MPN');
  const title=clean(p?.name)||clean(embedded.name)||clean(document.querySelector('h1')?.innerText);
  if(!p&&!likely)return {error:'Open an individual product page, then scan again.'};
  const result={retailer,url:productUrl.href};if(brand&&model){result.brand=brand;result.model=model;}if(title)result.title=title;
  const categoryText=clean(p?.category)||clean(embedded.category?.name)||'';
  const categories={television:/\b(televisions?|smart tvs?|tvs?)\b/i,refrigerator:/\b(refrigerators?|fridges?)\b/i,dishwasher:/\bdishwashers?\b/i,washing_machine:/\b(washing machines?|clothes washers?|front.load washers?|top.load washers?)\b/i,air_conditioner:/\b(air conditioners?|window acs?|portable acs?)\b/i};
  const hits=Object.keys(categories).filter(k=>categories[k].test(categoryText));if(hits.length===1)result.category=hits[0];
  const gtin=one([p?.gtin,p?.gtin8,p?.gtin12,p?.gtin13,p?.gtin14,p?.upc,embedded.upc]);
  if(gtin&&/^(?:\d{8}|\d{12,14})$/.test(gtin)){const sum=[...gtin.slice(0,-1)].reverse().reduce((s,d,i)=>s+Number(d)*(i%2===0?3:1),0);if((10-sum%10)%10===Number(gtin.at(-1)))result.gtin=gtin;}
  const offers=[p?.offers||[]].flat().filter(o=>o&&o.price!=null&&String(o.priceCurrency||'').toUpperCase()==='USD'&&(!o.url||samePage(o.url)));
  let price=one(offers.map(o=>o.price));
  if(!price&&!offers.length&&retailer==='walmart'&&embedded.priceInfo?.currentPrice?.currencyUnit==='USD')price=clean(embedded.priceInfo.currentPrice.price);
  if(!price&&!offers.length&&p){const meta=document.querySelector('meta[property="product:price:amount"]')?.content, currency=document.querySelector('meta[property="product:price:currency"]')?.content;if(currency==='USD')price=clean(meta);}
  if(price&&/^\d+(?:\.\d{1,2})?$/.test(price)&&Number(price)>0){result.price=Number(price);result.currency='USD';}
  const availability=one(offers.map(o=>o.availability));if(availability){const a=availability.split('/').at(-1).toLowerCase();if(['instock','outofstock','preorder','backorder'].includes(a))result.availability=a;}
  const condition=one(offers.map(o=>o.itemCondition));if(condition){const c=condition.split('/').at(-1).toLowerCase().replace('condition','');if(['new','used','refurbished','damaged'].includes(c))result.condition=c;}
  if(offers.length===1){const seller=clean(offers[0].seller);if(seller)result.seller=seller;}
  const number=(v,re)=>{const m=v?.match(re);return m?Number(m[1].replaceAll(',','')):undefined;};const bool=v=>/^(yes|true|included|supported)$/i.test(v||'')?true:/^(no|false|not included|not supported)$/i.test(v||'')?false:undefined;
  const specs={screenInches:number(prop('Screen size','Screen size class','Diagonal screen size'),/^(\d+(?:\.\d+)?)\s*(?:in(?:ches?)?\.?|"|$)/i),displayType:prop('Display type','Display technology','Panel type'),resolution:prop('Resolution','Screen resolution'),nativeRefreshHz:number(prop('Native refresh rate'),/^(\d+)\s*(?:Hz)?$/i),operatingSystem:prop('Operating system','Smart TV platform'),capacityCubicFeet:number(prop('Capacity','Total capacity','Washer capacity'),/^(\d+(?:\.\d+)?)\s*(?:cu\.?\s*ft\.?|cubic feet)$/i),configuration:prop('Refrigerator type','Door configuration'),counterDepth:bool(prop('Counter depth')),widthInches:number(prop('Width','Product width'),/^(\d+(?:\.\d+)?)\s*(?:in(?:ches?)?\.?|"|$)/i),finish:prop('Finish','Color finish'),noiseDb:number(prop('Noise level','Sound rating'),/^(\d+(?:\.\d+)?)\s*dba?$/i),loadingType:prop('Loading type','Load type'),maxSpinRpm:number(prop('Maximum spin speed','Max spin speed'),/^(\d+)\s*rpm$/i),steam:bool(prop('Steam')),thirdRack:bool(prop('Third rack')),waterDispenser:bool(prop('Water dispenser')),equipmentType:prop('Air conditioner type','Equipment type'),coolingBtu:number(prop('Cooling capacity','BTU rating'),/^([\d,]+)\s*BTU(?:\/h)?$/i),voltage:number(prop('Voltage'),/^(\d+)\s*(?:V|volts?)$/i),heating:bool(prop('Heating'))};
  for(const k of Object.keys(specs))if(specs[k]===undefined||typeof specs[k]==='number'&&!Number.isFinite(specs[k]))delete specs[k];if(Object.keys(specs).length)result.specifications=specs;
  return result;
}
