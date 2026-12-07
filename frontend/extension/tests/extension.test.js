import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {retailers,retailerFor,safeLink,configOf,featureRows,makeRequest,priceDifference,responseOK} from '../shared.js';
import {extractProduct} from '../scrappers/ProductExtraction.js';
import {ApiClient} from '../managers/GuestClient.js';

test('retailer domains and safe links',()=>{for(const [k,[,d]] of Object.entries(retailers))assert.equal(retailerFor('https://www.'+d+'/product'),k);assert.equal(retailerFor('https://walmart.com.evil.example/ip/1'),null);assert.equal(safeLink('javascript:alert(1)'),null);assert.equal(safeLink('https://evil.example'),null);});
test('gateway configuration excludes Cloud Run and arbitrary hosts',()=>{const key='AIza'+'a'.repeat(35);assert.equal(configOf('https://test.gateway.dev/api/v1',key).gateway,'https://test.gateway.dev');assert.throws(()=>configOf('https://test.run.app',key));assert.throws(()=>configOf('https://test.gateway.dev@evil.example',key));});
test('feature states distinguish absence from missing evidence',()=>{const rows=featureRows({steam:true,screenInches:65,finish:'White',thirdRack:false},{steam:false,screenInches:65,thirdRack:true},{finish:'UNKNOWN'});assert.deepEqual(Object.fromEntries(rows.map(r=>[r.key,r.state])),{steam:'missing',screenInches:'same',finish:'unknown',thirdRack:'added'});assert.equal(featureRows({widthInches:24},{widthInches:23.9},{widthInches:'CLOSE'})[0].state,'close');});
test('pagination and fresh price rules',()=>{const p={brand:'LG',model:'OLED65C6PUA'};assert.equal(makeRequest(p).pagination.exact.limit,3);assert.deepEqual(makeRequest(p,'PRICE','RECOMMENDED','exact',3).pagination,{exact:{offset:3,limit:5},similar:{offset:0,limit:0}});assert.equal(priceDifference({priceFresh:false,priceDifference:-50}),'');assert.equal(priceDifference({priceFresh:true,priceDifference:-50,availability:'outofstock'}),'');assert.equal(priceDifference({priceFresh:true,priceDifference:-50,availability:'instock'}),'$50.00 less');});
function fixture(url,products=[]){globalThis.location={href:url};globalThis.document={querySelector:()=>null,getElementById:()=>null,querySelectorAll:s=>s.includes('ld+json')?products.map(p=>({textContent:JSON.stringify(p)})):[]};}
test('structured extraction on ten domains with real model suffix, price and specs',()=>{const paths=['/ip/123','/product/tv/123','/p/tv/123','/pd/tv/123','/tv/p/123.html','/catalog/123/tv','/lg-oled65c6pua','/tv/ABC.html','/products/lg-tv','/tv/123.html'];Object.entries(retailers).forEach(([key,[,domain]],i)=>{const url='https://www.'+domain+paths[i];fixture(url+'?utm_source=x',[{'@type':'Product',url,name:'LG TV',brand:{name:'LG'},mpn:'OLED65C6PUA',sku:'123',offers:{price:'1399.99',priceCurrency:'USD',availability:'https://schema.org/InStock'},additionalProperty:[{name:'Screen size',value:'65 inches'}]}]);const p=extractProduct(key);assert.equal(p.model,'OLED65C6PUA',key);assert.equal(p.price,1399.99);assert.equal(p.specifications.screenInches,65);assert.equal(p.url,url);});});
test('no SKU substitution, aggregate prices, category pages or ambiguous products',()=>{fixture('https://www.bestbuy.com/product/tv/123',[{'@type':'Product',brand:'LG',sku:'123',offers:{'@type':'AggregateOffer',lowPrice:'100',priceCurrency:'USD'}}]);const p=extractProduct('bestbuy');assert.equal(p.model,undefined);assert.equal(p.price,undefined);fixture('https://www.walmart.com/search?q=tv',[{'@type':'Product',name:'TV',brand:'LG',mpn:'ABC'}]);assert.ok(extractProduct('walmart').error);fixture('https://www.walmart.com/ip/123',[{'@type':'Product',brand:'LG',mpn:'ABC'},{'@type':'Product',brand:'Samsung',mpn:'DEF'}]);assert.ok(extractProduct('walmart').error);});
test('guest sign-in, reuse, refresh after 401 and current response contract',async()=>{const state={firebaseWebKey:'AIza'+'a'.repeat(35)};const storage={get:async k=>({[k]:state[k]}),set:async x=>Object.assign(state,x)};const calls=[];const page={items:[],total:0};const payload={status:'RESOLVED',product:{brand:'LG'},exactMatches:page,similarProducts:page};let reject=false;const client=new ApiClient(storage,async(url,o)=>{calls.push([url,o]);if(url.includes('signUp'))return {ok:true,status:200,data:{idToken:'id1',refreshToken:'r1',expiresIn:3600}};if(url.includes('securetoken'))return {ok:true,status:200,data:{id_token:'id2',refresh_token:'r2',expires_in:3600}};if(reject&&o.headers.Authorization==='Bearer id1')return {ok:false,status:401};return {ok:true,status:200,data:payload};});assert.ok(responseOK(await client.compare(makeRequest({brand:'LG',model:'TV'}))));await client.compare(makeRequest({brand:'LG',model:'TV'}));assert.equal(calls.filter(([u])=>u.includes('signUp')).length,1);reject=true;await client.compare(makeRequest({brand:'LG',model:'TV'}));assert.equal(calls.filter(([u])=>u.includes('securetoken')).length,1);assert.equal(calls.at(-1)[1].headers.Authorization,'Bearer id2');assert.equal(responseOK({comparisons:[]}),false);});
test('manifest preserves popup and least-privilege activeTab access',()=>{const m=JSON.parse(readFileSync(new URL('../manifest.json',import.meta.url),'utf8'));assert.equal(m.action.default_popup,'popup/popup.html');assert.equal(m.side_panel,undefined);assert.equal(m.content_scripts,undefined);assert.deepEqual(m.permissions,['activeTab','scripting','storage']);assert.ok(m.host_permissions.every(x=>x.startsWith('https://')));assert.equal(m.background.service_worker,'worker.js');});

import {normalizedSorts,scanCacheKey,validScanCache,mergeComparisonPage,refreshComparison} from '../shared.js';
const page=(items=[],total=items.length,nextOffset=null)=>({items,total,nextOffset});
const sample=(exact=page(),similar=page())=>({status:'RESOLVED',product:{brand:'LG',model:'OLED65C6PUA'},exactMatches:exact,similarProducts:similar});
test('session cache is page-bound',()=>{
    const url='https://www.walmart.com/ip/18196407846';
    const cached={url,product:{brand:'LG',model:'OLED65C6PUA'},data:sample()};
    assert.equal(validScanCache(cached,url),true);
    assert.equal(validScanCache(cached,url+'?variant=2'),false);
    assert.equal(validScanCache(cached,'https://www.walmart.com/ip/2'),false);
    assert.equal(validScanCache({...cached,data:null},url),false);
    assert.notEqual(scanCacheKey(1),scanCacheKey(2));
});
test('sorting accepts only price and recommended',()=>{
    assert.deepEqual(normalizedSorts({exact:'PRICE',similar:'SIMILARITY'}),{exact:'PRICE',similar:'RECOMMENDED'});
    assert.deepEqual(normalizedSorts(null),{exact:'RECOMMENDED',similar:'RECOMMENDED'});
});
test('page merge replaces sorted group or appends and preserves the other group',()=>{
    const current=sample(page(['a'],3,1),page(['s']));
    const next=sample(page(['b'],3,2),page());
    assert.deepEqual(mergeComparisonPage(current,next,'exact',false).exactMatches.items,['a','b']);
    assert.deepEqual(mergeComparisonPage(current,next,'exact',true).exactMatches.items,['b']);
    assert.deepEqual(mergeComparisonPage(current,next,'exact',false).similarProducts.items,['s']);
    assert.throws(()=>mergeComparisonPage(current,{...next,product:{brand:'LG',model:'OTHER'}},'exact',false),/identity changed/);
});
test('dashboard refresh fetches coherent fresh pages and retains requested sorts',async()=>{
    const calls=[];
    const api={getOffers:async(p,e,s,g,o,l)=>{calls.push({p,e,s,g,o,l});return g==='exact'?sample(page(['d','e','f'],6),page()):sample(page(['a','b','c'],6,3),page(['s']));}};
    const data=await refreshComparison(api,{brand:'LG',model:'OLED65C6PUA'},{exact:'PRICE',similar:'RECOMMENDED'},{exact:8,similar:3});
    assert.deepEqual(data.exactMatches.items,['a','b','c','d','e','f']);
    assert.deepEqual(data.similarProducts.items,['s']);
    assert.equal(calls.length,2); assert.equal(calls[1].o,3); assert.equal(calls[1].e,'PRICE');
    assert.equal(calls[1].g,'exact');
});
test('dashboard rejects a non-advancing page',async()=>{
    const api={getOffers:async(p,e,s,g)=>sample(page(g?['b']:['a'],5,1))};
    await assert.rejects(refreshComparison(api,{},normalizedSorts(),{exact:5,similar:3}),/did not advance/);
});
