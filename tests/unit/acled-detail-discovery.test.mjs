import test from 'node:test';
import assert from 'node:assert/strict';
import {DETAIL_PAGES,extractDetailLink} from '../../scripts/world-order/acled-detail-discovery.mjs';
import {controlRequest} from '../../scripts/world-order/acled-authenticated-probe.mjs';
const urlFor=p=>`https://acleddata.com/system/files/2026-09/${p.kind==='monthly'?`number_of_${p.identity}_as-of-04Sep2026`:`${p.identity}_aggregated_data_up_to_week_of-2026-09-05`}.xlsx`;
const html=p=>`<a href="${urlFor(p)}">Download</a>`;
test('extract only one matching safe identity, tolerate repeated identical links and quoted JSON paths',()=>{
  const p=DETAIL_PAGES[0],url=urlFor(p);
  assert.equal(extractDetailLink(html(p)+html(p),p),url);
  assert.equal(extractDetailLink(JSON.stringify({file:url}).replaceAll('/','\\/'),p),url);
  for(const value of ['',`<a href="${url}?token=PRIVATE">x</a>`,html(p).replace('acleddata.com','evil.invalid'),html(DETAIL_PAGES[1]),html(p)+html(p).replace('04Sep','05Sep'),html(p).replace('04Sep','31Sep'), 'x'.repeat(1048577)]) {
    assert.throws(()=>extractDetailLink(value,p));
  }
});
test('detail pages reject HTTP errors, redirects, non-HTML content, oversized and hung bodies',async()=>{
  const type={'content-type':'text/html'};let cancelled=0;
  for(const [response,reason] of [[()=>new Response(null,{status:302}),'http_not_ok'],[()=>new Response('PRIVATE',{status:403}),'http_not_ok'],
    [()=>new Response('PRIVATE',{headers:{'content-type':'application/zip'}}),'not_html'],
    [()=>new Response('',{headers:{...type,'content-length':'1048577'}}),'byte_limit'],
    [()=>new Response('x'.repeat(1048577),{headers:type}),'byte_limit'],
    [()=>new Response(new ReadableStream({pull(){return new Promise(()=>{});},cancel(){cancelled++;}}),{headers:type}),'timeout']]) {
    const result=await controlRequest(DETAIL_PAGES[0].url,{method:'GET'},async(url,options)=>{assert.equal(options.redirect,'manual');return response();},30,'html');
    assert.equal(result.ok,false);assert.equal(result.reason,reason);assert.doesNotMatch(JSON.stringify(result),/PRIVATE/u);
  }
  assert.equal(cancelled,1);
  assert.ok((await controlRequest(DETAIL_PAGES[0].url,{method:'GET'},async()=>new Response(html(DETAIL_PAGES[0]),{headers:type}),30,'html')).ok);
});
