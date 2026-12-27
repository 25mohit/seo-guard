import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {extractPage} from '../dist/index.js';
const bin=new URL('../dist/cli.js',import.meta.url).pathname;
const origin='https://example.com';
const make=(extra='')=>({version:1,origin,capturedAt:'2026-12-27T00:00:00Z',pages:[extractPage('<title>Home</title><meta name="description" content="Hi">'+extra,{origin,path:'/',status:200})]});
const call=(...args)=>spawnSync(process.execPath,[bin,...args],{encoding:'utf8'});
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
