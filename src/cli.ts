#!/usr/bin/env node
import { readFile, writeFile, mkdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { capture, compare, validateConfig, type Config, type Snapshot } from './index.js';

async function assertDistinctOutputPath(baselinePath: string, outputPath: string): Promise<void> {
  const baseReal = await realpath(baselinePath);
  const resolvedBase = resolve(baselinePath);
  const resolvedOut = resolve(outputPath);
  if (resolvedOut === resolvedBase || resolvedOut === baseReal) {
    throw new Error(`--output path must not overwrite baseline: ${outputPath}`);
  }
  const baseStat = await stat(baseReal);
  try {
    const outReal = await realpath(outputPath);
    if (outReal === baseReal) {
      throw new Error(`--output path must not overwrite baseline: ${outputPath}`);
    }
    const outStat = await stat(outReal);
    if (outStat.dev === baseStat.dev && outStat.ino === baseStat.ino) {
      throw new Error(`--output path must not overwrite baseline (same file): ${outputPath}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    try {
      const parentReal = await realpath(dirname(outputPath));
      if (resolve(parentReal, basename(outputPath)) === baseReal) {
        throw new Error(`--output path must not overwrite baseline: ${outputPath}`);
      }
    } catch (parentErr) {
      if ((parentErr as NodeJS.ErrnoException).code !== 'ENOENT') throw parentErr;
    }
  }
}

const help = `seo-guard <init|baseline|check|compare> [options]
  init --origin https://example.com
  baseline --config seo-guard.json --output .seo-guard/baseline.json
  check --config seo-guard.json --origin https://preview.example.com
  compare --baseline baseline.json --current current.json
  --json                 Output structured comparison
  --allow-preview-noindex  Explicitly permit preview noindex (never use for production)
  --fail-on-warning       Fail on warnings as well as errors
Exit codes: 0 pass, 1 regression, 2 invalid input or capture failure.`;
const read=async<T>(p:string):Promise<T>=>JSON.parse(await readFile(p,'utf8')) as T;
async function main(){
  const [cmd,...args]=process.argv.slice(2);
  if(!cmd||cmd==='--help'||cmd==='help'){console.log(help);return}
  if(cmd==='--version'){const manifest=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')) as {version:string};console.log(manifest.version);return}
  const {values}=parseArgs({args,options:{origin:{type:'string'},config:{type:'string',default:'seo-guard.json'},baseline:{type:'string',default:'.seo-guard/baseline.json'},current:{type:'string'},output:{type:'string'},json:{type:'boolean'},'allow-preview-noindex':{type:'boolean'},'fail-on-warning':{type:'boolean'}}});
  if(cmd==='init'){
    if(!values.origin)throw new Error('init requires --origin');
    const c=validateConfig({origin:values.origin,paths:['/']});
    await writeFile(values.config,JSON.stringify({origin:c.origin,paths:c.paths},null,2)+'\n',{flag:'wx'});
    console.log('Created '+values.config+'; add your critical route paths.');return;
  }
  const baseline=values.baseline;
  if(cmd==='baseline'){
    const config=await read<Config>(values.config);if(values.origin)config.origin=values.origin;
    const snapshot=await capture(config);
    if(snapshot.pages.some(p=>p.error||p.status>=400)||snapshot.sitemap?.error||snapshot.robots?.error)throw new Error('Baseline capture failed or contains unsuccessful routes; fix or select healthy routes before baselining');
    const output=values.output??baseline;await mkdir(dirname(output),{recursive:true});await writeFile(output,JSON.stringify(snapshot,null,2)+'\n',{flag:'wx'});
    console.log('Saved baseline '+output+' ('+snapshot.pages.length+' routes)');return;
  }
  if(cmd!=='check'&&cmd!=='compare')throw new Error('Unknown command: '+cmd);
  const base=await read<Snapshot>(baseline);
  if(values.output)await assertDistinctOutputPath(baseline,values.output);
  let current:Snapshot;let allow=!!values['allow-preview-noindex'];
  if(cmd==='compare'){
    if(!values.current)throw new Error('compare requires --current');
    current=await read<Snapshot>(values.current);
  } else {
    const config=await read<Config>(values.config);if(values.origin)config.origin=values.origin;
    current=await capture(config);allow ||= !!config.allowPreviewNoindex;
  }
  if(allow&&base.origin===current.origin)throw new Error('Preview noindex exception requires a different origin from baseline');
  const result=compare(base,current,{allowPreviewNoindex:allow});
  if(values.output){await assertDistinctOutputPath(baseline,values.output);await mkdir(dirname(values.output),{recursive:true});await writeFile(values.output,JSON.stringify(current,null,2)+'\n')}
  if(values.json)console.log(JSON.stringify(result,null,2));
  else{
    for(const f of result.findings)console.log(f.severity.toUpperCase()+' '+f.code+' '+f.path+': '+f.message+'\n  '+JSON.stringify(f.before)+' → '+JSON.stringify(f.after));
    console.log(result.errors+' errors, '+result.warnings+' warnings');
  }
  if(result.findings.some(f=>['CAPTURE_ERROR','MISSING_CAPTURE','SITEMAP_INCOMPLETE','ROBOTS_INCOMPLETE'].includes(f.code)))process.exitCode=2;
  else if(result.errors||values['fail-on-warning']&&result.warnings)process.exitCode=1;
}
main().catch(e=>{console.error('seo-guard: '+(e instanceof Error?e.message:String(e)));process.exitCode=2});
