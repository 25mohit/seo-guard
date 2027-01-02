import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {link,mkdir,mkdtemp,readFile,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync,spawn} from 'node:child_process';
import {extractPage} from '../dist/index.js';
const bin=fileURLToPath(new URL('../dist/cli.js',import.meta.url));
const origin='https://example.com';
const make=(extra='')=>({version:1,origin,capturedAt:'2026-12-27T00:00:00Z',pages:[extractPage('<title>Home</title><meta name="description" content="Hi">'+extra,{origin,path:'/',status:200})]});
const call=(...args)=>spawnSync(process.execPath,[bin,...args],{encoding:'utf8'});
const callAsync=(...args)=>new Promise((resolvePromise,rejectPromise)=>{
 const child=spawn(process.execPath,[bin,...args],{stdio:['ignore','pipe','pipe']});
 let stdout='',stderr='';
 child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
 child.stdout.on('data',d=>{stdout+=d});child.stderr.on('data',d=>{stderr+=d});
 child.on('error',rejectPromise);
 child.on('close',status=>resolvePromise({status,stdout,stderr}));
});
test('CLI init does not overwrite existing config',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'guard-'));
 try{const p=join(dir,'config.json');assert.equal(call('init','--origin',origin,'--config',p).status,0);assert.equal(JSON.parse(await readFile(p,'utf8')).origin,origin);assert.equal(call('init','--origin',origin,'--config',p).status,2);}finally{await rm(dir,{recursive:true,force:true})}
});
test('CLI regression exit codes and JSON output',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'guard-'));
 try{const baseline=join(dir,'base.json'),current=join(dir,'current.json');await writeFile(baseline,JSON.stringify(make()));await writeFile(current,JSON.stringify(make('<meta name="robots" content="noindex">')));
 const r=call('compare','--baseline',baseline,'--current',current,'--json');assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).errors,1);
 await writeFile(current,JSON.stringify(make()));assert.equal(call('compare','--baseline',baseline,'--current',current).status,0);
 await writeFile(current,JSON.stringify({...make(),pages:[]}));assert.equal(call('compare','--baseline',baseline,'--current',current).status,2);
 }finally{await rm(dir,{recursive:true,force:true})}
});

test('CLI version matches package metadata',async()=>{
 const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
 const result=call('--version');
 assert.equal(result.status,0);
 assert.equal(result.stdout.trim(),pkg.version);
});

test('CLI compare and check refuse --output overwriting --baseline',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'guard-overwrite-'));
 try{
  const sub=join(dir,'sub');
  await mkdir(sub);
  const baseline=join(dir,'baseline.json');
  const current=join(dir,'current.json');
  const okSnap=JSON.stringify(make());
  const badSnap=JSON.stringify(make('<meta name="robots" content="noindex">'));
  await writeFile(baseline,okSnap);
  await writeFile(current,badSnap);

  const sym=join(dir,'baseline-symlink.json');
  await symlink(baseline,sym);
  const hard=join(dir,'baseline-hardlink.json');
  await link(baseline,hard);
  const dirLink=join(dir,'dir-link');
  await symlink(dir,dirLink);

  const collidingTargets=[
   baseline,
   join(dir,'sub','..','baseline.json'),
   sym,
   hard,
   join(dirLink,'baseline.json')
  ];
  for(const target of collidingTargets){
   const r=call('compare','--baseline',baseline,'--current',current,'--output',target,'--json');
   assert.equal(r.status,2,`expected exit 2 for ${target}, got ${r.status}`);
   assert.match(r.stderr,/baseline/i);
   assert.equal(await readFile(baseline,'utf8'),okSnap,`baseline bytes modified for ${target}`);
  }

  const outFile=join(dir,'out.json');
  const okOut=call('compare','--baseline',baseline,'--current',current,'--output',outFile,'--json');
  assert.equal(okOut.status,1);
  assert.equal(JSON.parse(okOut.stdout).errors,1);
  assert.equal(await readFile(baseline,'utf8'),okSnap);
  assert.equal(JSON.parse(await readFile(outFile,'utf8')).pages.length,1);

  let server;
  try{
   const html='<title>Home</title><meta name="description" content="Hi"><meta name="robots" content="noindex">';
   server=createServer((_,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end(html)});
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   const preview=`http://127.0.0.1:${server.address().port}`;
   const cfg=join(dir,'seo-guard.json');
   await writeFile(cfg,JSON.stringify({origin,paths:['/'],timeoutMs:2000}));

   const checkCollide=await callAsync('check','--config',cfg,'--origin',preview,'--baseline',baseline,'--output',hard,'--json');
   assert.equal(checkCollide.status,2);
   assert.match(checkCollide.stderr,/baseline/i);
   assert.equal(await readFile(baseline,'utf8'),okSnap);

   const checkOut=join(dir,'check-out.json');
   const checkSep=await callAsync('check','--config',cfg,'--origin',preview,'--baseline',baseline,'--output',checkOut,'--json');
   assert.equal(checkSep.status,1);
   assert.equal(await readFile(baseline,'utf8'),okSnap);
   assert.match(await readFile(checkOut,'utf8'),/"origin":/);
  }finally{
   server?.close();
  }
 }finally{
  await rm(dir,{recursive:true,force:true});
 }
});
