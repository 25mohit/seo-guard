import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {capture,validateConfig} from '../dist/index.js';

test('normalized origin-relative paths cannot become authority references',()=>{
 const origin='https://example.com';
 for(const path of ['/a/..//other.example/page','/a/%2e%2e//other.example/page','/a/..//example.com/page','/.//other.example/page']){
  for(const field of ['paths','robots','sitemap']){
   const config={origin,paths:['/']};
   config[field]=field==='paths'?[path]:path;
   assert.throws(()=>validateConfig(config),/origin-relative|origin/);
  }
 }
 assert.deepEqual(validateConfig({origin,paths:['/a/../b?x=1','/x%2Fy','/b?x=1'],robots:'/a/../robots.txt',sitemap:'/a/../sitemap.xml'}),{
  origin,paths:['/b?x=1','/x%2Fy'],timeoutMs:10000,maxBytes:2000000,concurrency:4,allowPreviewNoindex:false,robots:'/robots.txt',sitemap:'/sitemap.xml'
 });
});

test('capture rejects an invalid normalized target before the first request',async t=>{
 const called=[];
 t.mock.method(globalThis,'fetch',async url=>{
  called.push(url);
  return new Response('<title>OK</title>',{headers:{'content-type':'text/html'}});
 });
 const origin='https://example.com';
 for(const field of ['paths','robots','sitemap']){
  const path='/segment/..//other.example/resource';
  const config={origin,paths:['/']};
  config[field]=field==='paths'?[path]:path;
  await assert.rejects(capture(config),/origin-relative|origin/);
 }
 assert.deepEqual(called,[]);
 const snapshot=await capture({origin,paths:['/a/../ordinary?part=1']});
 assert.deepEqual(called,[origin+'/ordinary?part=1']);
 assert.equal(snapshot.pages[0].title,'OK');
});

test('CLI refuses a normalized cross-origin path and writes no baseline',async()=>{
 const requests=[[],[]];
 const serve=async i=>{
  const server=createServer((req,res)=>{requests[i].push(req.url);res.writeHead(200,{'content-type':'text/html'});res.end('<title>OK</title>')});
  server.listen(0,'127.0.0.1');await once(server,'listening');return server;
 };
 const first=await serve(0),second=await serve(1);
 const dir=await mkdtemp(join(tmpdir(),'guard-origin-'));
 const config=join(dir,'config.json'),baseline=join(dir,'baseline.json');
 const origin='http://127.0.0.1:'+first.address().port;
 const unsafe='/a/..//127.0.0.1:'+second.address().port+'/fixture';
 const run=async()=>{
  const child=spawn(process.execPath,[new URL('../dist/cli.js',import.meta.url).pathname,'baseline','--config',config,'--output',baseline]);
  let stderr='';child.stderr.on('data',x=>stderr+=x);
  const [status]=await once(child,'close');return {status,stderr};
 };
 try{
  await writeFile(config,JSON.stringify({origin,paths:[unsafe]}));
  let result=await run();
  assert.equal(result.status,2,result.stderr);
  assert.match(result.stderr,/origin-relative|origin/);
  assert.deepEqual(requests,[[],[]]);
  await assert.rejects(readFile(baseline),{code:'ENOENT'});
  await writeFile(config,JSON.stringify({origin,paths:['/a/../ordinary']}));
  result=await run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(await readFile(baseline,'utf8')).pages[0].path,'/ordinary');
  assert.deepEqual(requests,[['/ordinary'],[]]);
 }finally{
  for(const s of [first,second]){s.closeAllConnections();await new Promise(resolve=>s.close(resolve))}
  await rm(dir,{recursive:true,force:true});
 }
});
