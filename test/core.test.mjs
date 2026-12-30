import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractPage, compare, validateConfig, capture} from '../dist/index.js';
const production='https://example.com', preview='https://preview.example.com';
const html=(canonical=production+'/', extra='')=>`<html><head><title>Home</title><meta name="description" content="Welcome"><link rel="canonical" href="${canonical}"><script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite"}</script>${extra}</head><body><h1>Welcome</h1></body></html>`;
const snap=(page,origin=production)=>({version:1,origin,capturedAt:'2026-12-27T00:00:00Z',pages:[page]});
const parse=(source,origin=production,header)=>extractPage(source,{origin,path:'/',status:200,headers:new Headers(header)});
test('safe config validation and deduplication',()=>{
 assert.deepEqual(validateConfig({origin:production,paths:['/b','/','/b']}).paths,['/','/b']);
 for(const paths of [['//other.example'],['https://other.example/'],['/\\evil.example'],['/#x']])assert.throws(()=>validateConfig({origin:production,paths}));
 assert.throws(()=>validateConfig({origin:production,paths:['/'],concurrency:0}));
 assert.throws(()=>validateConfig({origin:'https://name:pass@example.com',paths:['/']}));
});
test('parse canonical, schema, metadata, headings and robots',()=>{
 const p=parse(html(undefined,'<meta name="robots" content="index, follow"><meta name="googlebot" content="NOINDEX">'));
 assert.equal(p.title,'Home');assert.equal(p.description,'Welcome');assert.deepEqual(p.canonical,[production+'/']);assert.deepEqual(p.schema,['WebSite']);assert.equal(p.noindex,true);assert.deepEqual(p.h1,['Welcome']);
});
test('headers respect agent-specific noindex',()=>{
 assert.equal(parse(html(),production,{'x-robots-tag':'googlebot: noindex, nofollow'}).noindex,true);
 assert.equal(parse(html(),production,{'x-robots-tag':'bingbot: noindex'}).noindex,false);
 assert.equal(parse(html(),production,{'x-robots-tag':'none'}).noindex,true);
});
test('detect new noindex, permit explicit preview exception, retain canonical checks',()=>{
 const b=snap(parse(html()));
 const c=snap(parse(html(production+'/','<meta name="robots" content="noindex">'),preview),preview);
 assert.equal(compare(b,c).errors,1);
 assert.equal(compare(b,c,{allowPreviewNoindex:true}).errors,0);
 const leak=snap(parse(html(preview+'/'),preview),preview);
 assert.equal(compare(b,leak,{allowPreviewNoindex:true}).errors,1);
});
test('removed schema and invalid JSON-LD fail; title edits warn',()=>{
 const b=snap(parse(html()));
 const c=snap(parse('<title>Changed</title><link rel="canonical" href="https://example.com/"><script type="application/ld+json">bad</script>'));
 const codes=compare(b,c).findings.map(f=>f.code);
 for(const code of ['TITLE_CHANGED','DESCRIPTION_CHANGED','SCHEMA_REMOVED','SCHEMA_INVALID'])assert.ok(codes.includes(code));
});
test('missing route is not silently interpreted as SEO pass',()=>{
 const b=snap(parse(html()));
 assert.equal(compare(b,{...b,pages:[]}).findings[0].code,'MISSING_CAPTURE');
});
test('empty baseline and duplicate route paths are rejected',()=>{
 const b=snap(parse(html()));
 assert.throws(()=>compare({...b,pages:[]},b),/no routes/);
 assert.throws(()=>compare(b,{...b,pages:[b.pages[0],b.pages[0]]}),/duplicate route path/);
 assert.throws(()=>compare({...b,pages:[b.pages[0],b.pages[0]]},b),/duplicate route path/);
 assert.equal(compare(b,b).findings.length,0);
});
test('bound response size and refuse cross-origin redirects; only requested URLs fetched',async t=>{
 const called=[];
 t.mock.method(globalThis,'fetch',async (url)=>{
  called.push(url);
  if(url.endsWith('/redirect'))return new Response(null,{status:302,headers:{location:'https://other.example/'}});
  if(url.endsWith('/huge'))return new Response('x'.repeat(10001),{headers:{'content-type':'text/html'}});
  return new Response(html(),{headers:{'content-type':'text/html'}});
 });
 const s=await capture({origin:production,paths:['/','/redirect','/huge'],maxBytes:1024});
 assert.equal(called.length,3);assert.ok(!called.includes('https://other.example/'));
 assert.match(s.pages.find(p=>p.path==='/huge').error,/byte limit/);
 assert.equal(s.pages.find(p=>p.path==='/redirect').finalPath,'https://other.example/');
});
test('sitemap removal and malformed XML surface in comparison',async t=>{
 t.mock.method(globalThis,'fetch',async url=>new Response(url.endsWith('sitemap.xml')?'<urlset><url><loc>https://example.com/</loc></url></urlset>':html(),{headers:{'content-type':url.endsWith('sitemap.xml')?'application/xml':'text/html'}}));
 const b=await capture({origin:production,paths:['/'],sitemap:'/sitemap.xml'});
 assert.deepEqual(b.sitemap.urls,[production+'/']);
 const c={...b,sitemap:{urls:[]}};
 assert.ok(compare(b,c).findings.some(f=>f.code==='SITEMAP_REMOVED'));
 assert.ok(compare(b,{...c,sitemap:{urls:[],error:'bad xml'}}).findings.some(f=>f.code==='SITEMAP_INCOMPLETE'));
 const invalid={...b,sitemap:{urls:['INVALID:ftp://example.invalid/file']}};
 assert.ok(compare(invalid,invalid).findings.some(f=>f.code==='SITEMAP_INCOMPLETE' && f.severity==='error'));
});
test('robots.txt blocking is separate from noindex exception',async t=>{
 let block=false;
 t.mock.method(globalThis,'fetch',async url=>new Response(url.endsWith('robots.txt')?'User-agent: *\nDisallow: '+(block?'/private':'')+'\n':html(),{headers:{'content-type':url.endsWith('robots.txt')?'text/plain':'text/html'}}));
 const config={origin:production,paths:['/','/private'],robots:'/robots.txt'};
 const before=await capture(config);
 block=true;const after=await capture(config);
 assert.deepEqual(before.robots.blocked,[]);assert.deepEqual(after.robots.blocked,['/private']);
 assert.equal(compare(before,after,{allowPreviewNoindex:true}).errors,1);
});

test('invalid sitemap locations produce incomplete comparisons', async t => {
 for (const loc of ['http://[broken', 'ftp://example.invalid/file', '/relative']) {
  await t.test(loc, async t => {
   t.mock.method(globalThis, 'fetch', async url => new Response(
    url.endsWith('sitemap.xml') ? `<urlset><url><loc>${loc}</loc></url></urlset>` : html(),
    {headers: {'content-type': url.endsWith('sitemap.xml') ? 'application/xml' : 'text/html'}},
   ));
   const config = {origin: production, paths: ['/'], sitemap: '/sitemap.xml'};
   const base = await capture(config);
   const current = await capture(config);
   assert.deepEqual(current.sitemap.urls, []);
   assert.match(current.sitemap.error, /entry 1.*absolute HTTP\(S\) URL/i);
   assert.ok(compare(base, current).findings.some(f => f.code === 'SITEMAP_INCOMPLETE' && f.severity === 'error'));
  });
 }
});
test('sitemap XML character references decode exactly once before comparison', async t => {
  for (const encoding of ['&amp;', '&#38;', '&#x26;']) {
    await t.test(encoding, async t => {
      t.mock.method(globalThis, 'fetch', async url => new Response(
        url.endsWith('sitemap.xml')
          ? '<urlset><url><loc>https://example.com/search?q=cat' + encoding + 'sort=asc</loc></url></urlset>'
          : html(),
        {headers: {'content-type': url.endsWith('sitemap.xml') ? 'application/xml' : 'text/html'}},
      ));
      const snapshot = await capture({origin: production, paths: ['/'], sitemap: '/sitemap.xml'});
      assert.deepEqual(snapshot.sitemap.urls, ['https://example.com/search?q=cat&sort=asc']);
      assert.ok(!compare(snapshot, snapshot).findings.some(f => f.code === 'SITEMAP_REMOVED'));
    });
  }
});
test('sitemap decoding preserves percent-encoding and single-parameter URLs', async t => {
  const cases = [
    ['https://example.com/search?q=cat', 'https://example.com/search?q=cat'],
    ['https://example.com/search?q=a%26b&amp;sort=asc', 'https://example.com/search?q=a%26b&sort=asc'],
    ['https://example.com/search?q=cat&amp;amp;sort=asc', 'https://example.com/search?q=cat&amp;sort=asc'],
  ];
  for (const [loc, expected] of cases) {
    await t.test(loc, async t => {
      t.mock.method(globalThis, 'fetch', async url => new Response(
        url.endsWith('sitemap.xml') ? '<urlset><url><loc>' + loc + '</loc></url></urlset>' : html(),
        {headers: {'content-type': url.endsWith('sitemap.xml') ? 'application/xml' : 'text/html'}},
      ));
      const snapshot = await capture({origin: production, paths: ['/'], sitemap: '/sitemap.xml'});
      assert.deepEqual(snapshot.sitemap.urls, [expected]);
    });
  }
});
test('sitemap custom entities and DTD declarations are still rejected', async t => {
  const cases = [
    '<urlset><url><loc>https://example.com/search?q=cat&custom;sort=asc</loc></url></urlset>',
    '<!DOCTYPE urlset [<!ENTITY custom "sort=asc">]>'
      + '<urlset><url><loc>https://example.com/search?q=cat&custom;</loc></url></urlset>',
  ];
  for (const sitemap of cases) {
    await t.test(sitemap, async t => {
      t.mock.method(globalThis, 'fetch', async url => new Response(
        url.endsWith('sitemap.xml') ? sitemap : html(),
        {headers: {'content-type': url.endsWith('sitemap.xml') ? 'application/xml' : 'text/html'}},
      ));
      const snapshot = await capture({origin: production, paths: ['/'], sitemap: '/sitemap.xml'});
      assert.deepEqual(snapshot.sitemap.urls, []);
      assert.ok(snapshot.sitemap.error);
    });
  }
});
