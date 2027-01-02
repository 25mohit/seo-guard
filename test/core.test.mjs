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

test('relative canonical and hreflang use the effective base URL',()=>{
 const source='<base href="/old-section/"><link rel="canonical" href="article"><link rel="alternate" hreflang="en" href="en/article">';
 const before=extractPage(source,{origin:production,path:'/page',status:200,finalUrl:production+'/page'});

 const changed='<base href="/new-section/"><link rel="canonical" href="article"><link rel="alternate" hreflang="en" href="en/article">';
 const after=extractPage(changed,{origin:production,path:'/page',status:200,finalUrl:production+'/page'});

 assert.deepEqual(before.canonical,[production+'/old-section/article']);
 assert.deepEqual(after.canonical,[production+'/new-section/article']);
 assert.deepEqual(after.hreflang,{en:[production+'/new-section/en/article']});

 const codes=compare(snap(before),snap(after)).findings.map(f=>f.code);
 assert.ok(codes.includes('CANONICAL_CHANGED'));
 assert.ok(codes.includes('HREFLANG_CHANGED'));
});

test('only the first base href is used',()=>{
 const source='<base href="/first/"><base href="/second/"><link rel="canonical" href="article">';
 const page=extractPage(source,{origin:production,path:'/page',status:200,finalUrl:production+'/page'});

 assert.deepEqual(page.canonical,[production+'/first/article']);
});

test('absolute canonical and hreflang URLs remain unchanged with a base URL',()=>{
 const source='<base href="https://cdn.example.org/assets/"><link rel="canonical" href="https://canonical.example.net/page"><link rel="alternate" hreflang="fr" href="https://fr.example.net/page">';
 const page=extractPage(source,{origin:production,path:'/page',status:200,finalUrl:production+'/page'});

 assert.deepEqual(page.canonical,['https://canonical.example.net/page']);
 assert.deepEqual(page.hreflang,{fr:['https://fr.example.net/page']});
});

test('relative canonical and hreflang fall back to final URL without a base element',()=>{
 const source='<link rel="canonical" href="article"><link rel="alternate" hreflang="en" href="en/article">';
 const page=extractPage(source,{origin:production,path:'/original',status:200,finalUrl:production+'/final/page'});

 assert.deepEqual(page.canonical,[production+'/final/article']);
 assert.deepEqual(page.hreflang,{en:[production+'/final/en/article']});
});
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
