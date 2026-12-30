import { parse, type DefaultTreeAdapterMap } from 'parse5';
import robotsParser from 'robots-parser';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

export interface Config {
  origin: string;
  paths: string[];
  timeoutMs?: number;
  maxBytes?: number;
  concurrency?: number;
  allowPreviewNoindex?: boolean;
  sitemap?: string;
  robots?: string;
}
export interface Page {
  path: string; status: number; finalPath: string; redirects: string[];
  contentType: string; title: string; description: string; canonical: string[];
  noindex: boolean; robots: string[]; h1: string[]; hreflang: Record<string,string[]>;
  schema: string[]; invalidSchema: boolean; ogTitle: string;
  serverTextLength: number; error?: string;
}
export interface Snapshot {
  version: 1; origin: string; capturedAt: string; pages: Page[];
  sitemap?: { urls: string[]; error?: string };
  robots?: { blocked: string[]; error?: string };
}
export interface Finding {
  path: string; code: string; severity: 'error' | 'warning';
  before: unknown; after: unknown; message: string;
}
export interface Comparison {
  findings: Finding[]; errors: number; warnings: number;
}
const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const sorted = (a: string[]) => [...new Set(a)].sort();
const inRange = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
function originOf(raw: string): string {
  const u = new URL(raw);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('origin must be an HTTP(S) origin, without path, credentials, query or fragment');
  return u.origin;
}
function pathAt(value: string, origin: string): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\') || /[\x00-\x1f]/.test(value)) throw new Error('Expected an origin-relative path: ' + value);
  const u = new URL(value, origin);
  if (u.origin !== origin || u.hash) throw new Error('Path must remain on its origin and contain no fragment: ' + value);
  return u.pathname + u.search;
}
export function validateConfig(c: Config): Required<Pick<Config,'origin'|'paths'|'timeoutMs'|'maxBytes'|'concurrency'|'allowPreviewNoindex'>> & Pick<Config,'sitemap'|'robots'> {
  if (!c || typeof c !== 'object' || typeof c.origin !== 'string') throw new Error('Config must include origin');
  const origin = originOf(c.origin);
  if (!Array.isArray(c.paths) || !c.paths.length || c.paths.length > 1000) throw new Error('Configure 1–1000 explicit paths');
  const timeoutMs = c.timeoutMs ?? 10000, maxBytes = c.maxBytes ?? 2000000, concurrency = c.concurrency ?? 4;
  if (!inRange(timeoutMs,100,60000) || !inRange(maxBytes,1024,10000000) || !inRange(concurrency,1,20)) throw new Error('Invalid timeoutMs, maxBytes or concurrency');
  if (c.allowPreviewNoindex !== undefined && typeof c.allowPreviewNoindex !== 'boolean') throw new Error('allowPreviewNoindex must be boolean');
  return {origin, paths: sorted(c.paths.map(x=>pathAt(x, origin))), timeoutMs, maxBytes, concurrency,
    allowPreviewNoindex: c.allowPreviewNoindex ?? false,
    ...(c.sitemap !== undefined ? {sitemap:pathAt(c.sitemap,origin)} : {}),
    ...(c.robots !== undefined ? {robots:pathAt(c.robots,origin)} : {})};
}
const XML_PREDEFINED_ENTITIES: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
function decodeXmlCharacterReferences(value: string): string {
  return value.replace(/&(#(?:x[0-9a-fA-F]+|\d+)|[A-Za-z][A-Za-z0-9._-]*);/g, (reference, body: string) => {
    if (!body.startsWith('#')) {
      const decoded = XML_PREDEFINED_ENTITIES[body];
      if (decoded === undefined) throw new Error('Unsupported XML entity reference in sitemap <loc>: &' + body + ';');
      return decoded;
    }
    const codePoint = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    const valid = codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd
      || (codePoint >= 0x20 && codePoint <= 0xd7ff)
      || (codePoint >= 0xe000 && codePoint <= 0xfffd)
      || (codePoint >= 0x10000 && codePoint <= 0x10ffff);
    if (!valid) throw new Error('Invalid XML character reference in sitemap <loc>: ' + reference);
    return String.fromCodePoint(codePoint);
  });
}
function normalizedUrl(value: string, at: string, ownOrigin: string, keepOrigin = false): string {
  try {
    if (!value.trim()) return 'INVALID:empty';
    const u = new URL(value, at);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'INVALID:' + value;
    u.hash = '';
    return !keepOrigin && u.origin === ownOrigin ? u.pathname + u.search : u.href;
  } catch { return 'INVALID:' + value; }
}
function blank(path: string): Page {
  return {path,status:0,finalPath:path,redirects:[],contentType:'',title:'',description:'',canonical:[],noindex:false,robots:[],h1:[],hreflang:{},schema:[],invalidSchema:false,ogTitle:'',serverTextLength:0};
}
function robotTokens(value: string): string[] {
  return value.toLowerCase().split(/[,;\s]+/).filter(Boolean);
}
function collectTypes(data: unknown, into: string[], depth=0): void {
  if (depth > 50 || data === null || typeof data !== 'object') return;
  if (Array.isArray(data)) { for (const d of data) collectTypes(d,into,depth+1); return; }
  const obj = data as Record<string,unknown>;
  const type = obj['@type'];
  if (typeof type === 'string') into.push(type);
  else if (Array.isArray(type)) for (const t of type) if (typeof t === 'string') into.push(t);
  for (const v of Object.values(obj)) collectTypes(v,into,depth+1);
}
export function extractPage(html: string, opts: {origin:string; path:string; status:number; finalUrl?:string; headers?: Headers; redirects?:string[]}): Page {
  const p = blank(opts.path);
  const at = opts.finalUrl ?? new URL(opts.path,opts.origin).href;
  const doc = parse(html);
  type Node = DefaultTreeAdapterMap['node'];
  type Element = DefaultTreeAdapterMap['element'];
  const childNodes=(n:Node):Node[]=>'childNodes' in n?n.childNodes:[];
  const isElement=(n:Node):n is Element=>'tagName' in n;
  const attr=(el:Element,name:string)=>el.attrs.find(a=>a.name===name)?.value;
  const elements:Element[]=[];
  const stack:Node[]=[doc];
  while(stack.length){const n=stack.pop()!;if(isElement(n))elements.push(n);const child=childNodes(n);for(let i=child.length-1;i>=0;i--)stack.push(child[i]!);}
  const tags=(tag:string)=>elements.filter(e=>e.tagName===tag);
  const textOf=(n:Node,skip=new Set<string>())=>{
    const todo=[n], pieces:string[]=[];
    while(todo.length){const x=todo.pop()!;if(isElement(x)&&skip.has(x.tagName))continue;
      if(x.nodeName==='#text'&&'value' in x)pieces.push(x.value);
      const kids=childNodes(x);for(let i=kids.length-1;i>=0;i--)todo.push(kids[i]!);
    }
    return pieces.join('');
  };
  const linkRel=(el:Element,rel:string)=>(attr(el,'rel')??'').toLowerCase().split(/\s+/).includes(rel);
  const meta=(name:string)=>tags('meta').find(e=>(attr(e,'name')??'').toLowerCase()===name);
  const content=(el:Element|undefined)=>el?clean(attr(el,'content')):'';
  p.status=opts.status; p.finalPath=normalizedUrl(at,at,opts.origin); p.redirects=opts.redirects??[];
  p.contentType=opts.headers?.get('content-type')??'text/html';
  const title=tags('title')[0];p.title=title?clean(textOf(title)):'';
  p.description=content(meta('description'));
  p.ogTitle=content(tags('meta').find(e=>attr(e,'property')==='og:title'));
  p.canonical=sorted(tags('link').filter(e=>linkRel(e,'canonical')).map(e=>normalizedUrl(attr(e,'href')??'',at,opts.origin,true)));
  const robotMeta=tags('meta').filter(e=>['robots','googlebot'].includes((attr(e,'name')??'').toLowerCase())).map(e=>attr(e,'content')??'');
  const header = opts.headers?.get('x-robots-tag')??'';
  // Respect Googlebot and generic directives; do not interpret an explicitly unrelated agent as Googlebot.
  let applicable = true;
  const headerTokens: string[]=[];
  for (const segment of header.split(',')) {
    const m=segment.trim().match(/^([a-z0-9_-]+):\s*(.*)$/i);
    if (m && !['max-snippet','max-image-preview','max-video-preview','unavailable_after'].includes(m[1]!.toLowerCase())) { applicable=m[1]!.toLowerCase()==='googlebot'; if(applicable) headerTokens.push(m[2]!); }
    else if(applicable) headerTokens.push(segment);
  }
  p.robots=sorted([...robotMeta,...headerTokens].flatMap(robotTokens));
  p.noindex=p.robots.includes('noindex')||p.robots.includes('none');
  p.h1=tags('h1').map(e=>clean(textOf(e)));
  const langs=new Map<string,string[]>();
  for(const el of tags('link')){
    if(!linkRel(el,'alternate')||!attr(el,'hreflang')||!attr(el,'href'))continue;
    const lang=attr(el,'hreflang')!.toLowerCase(),url=normalizedUrl(attr(el,'href')!,at,opts.origin,true);
    langs.set(lang,[...(langs.get(lang)??[]),url]);
  }
  p.hreflang=Object.fromEntries([...langs].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,sorted(v)]));
  const types:string[]=[];
  for(const el of tags('script').filter(e=>attr(e,'type')==='application/ld+json')){
    try{collectTypes(JSON.parse(textOf(el)),types)}catch{p.invalidSchema=true}
  }
  p.schema=sorted(types);
  const body=tags('body')[0];
  p.serverTextLength=body?clean(textOf(body,new Set(['script','style','template','noscript']))).length:0;
  return p;
}
async function readBounded(r:Response,maxBytes:number):Promise<string>{
  if(!r.body) return '';
  const reader=r.body.getReader(), decoder=new TextDecoder(); let total=0, text='';
  try {
    while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>maxBytes)throw new Error('Response exceeds configured byte limit');text+=decoder.decode(value,{stream:true});}
    return text+decoder.decode();
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function get(origin:string,path:string,timeoutMs:number,maxBytes:number) {
  let url=new URL(path,origin).href;const redirects:string[]=[];const seen=new Set<string>();
  const signal=AbortSignal.timeout(timeoutMs);
  for(let hop=0;hop<=5;hop++){
    if(seen.has(url))throw new Error('Redirect loop');seen.add(url);
    const response=await fetch(url,{signal,redirect:'manual',headers:{'user-agent':'SEONovaGuard/0.1 (+https://github.com/25mohit/seo-guard)',accept:'text/html, application/xml, text/xml, */*'}});
    const location=response.headers.get('location');
    if([301,302,303,307,308].includes(response.status)&&location){
      const next=new URL(location,url);
      redirects.push(normalizedUrl(next.href,url,origin));
      await response.body?.cancel();
      // Record external destinations but never follow a redirect to another origin.
      if(next.origin!==origin || next.username || next.password)return {response,html:'',url:next.href,redirects};
      url=next.href;continue;
    }
    const html=await readBounded(response,maxBytes);return {response,html,url,redirects};
  }
  throw new Error('Too many redirects');
}
export async function capture(config:Config):Promise<Snapshot>{
  const c=validateConfig(config);const pages:Page[]=[];
  let cursor=0;
  await Promise.all(Array.from({length:Math.min(c.concurrency,c.paths.length)},async()=>{
    while(cursor<c.paths.length){const path=c.paths[cursor++]!;
      try{
        const {response,html,url,redirects}=await get(c.origin,path,c.timeoutMs,c.maxBytes);
        const page=extractPage(html,{origin:c.origin,path,status:response.status,finalUrl:url,headers:response.headers,redirects});
        if(response.ok && !/text\/html|application\/xhtml\+xml/i.test(page.contentType))page.error='Expected an HTML response';
        pages.push(page);
      }catch(e){pages.push({...blank(path),error:e instanceof Error?e.message:String(e)})}
    }
  }));
  const snapshot:Snapshot={version:1,origin:c.origin,capturedAt:new Date().toISOString(),pages:pages.sort((a,b)=>a.path.localeCompare(b.path))};
  if(c.sitemap){
    try{
      const {response,html,url}=await get(c.origin,c.sitemap,c.timeoutMs,c.maxBytes);
      if(!response.ok)throw new Error('Sitemap HTTP '+response.status);
      if(/<!DOCTYPE|<!ENTITY/i.test(html)|| XMLValidator.validate(html)!==true)throw new Error('Invalid or unsupported XML sitemap');
      const parsed=new XMLParser({ignoreAttributes:true,parseTagValue:false,processEntities:false}).parse(html);
      if(!parsed.urlset)throw new Error('Only a single URL-set sitemap is supported in this release');
      const entries=parsed.urlset.url??[];const list=Array.isArray(entries)?entries:[entries];
      const urls:string[]=list.map((entry:{loc?:unknown}, index:number)=>{
        const loc=typeof entry?.loc==='string'?decodeXmlCharacterReferences(entry.loc).trim():'';
        const normalized=normalizedUrl(loc,url,c.origin,true);
        if(!/^https?:\/\//i.test(loc)||normalized.startsWith('INVALID:')){
          throw new Error(`Invalid sitemap <loc> at entry ${index+1}: expected an absolute HTTP(S) URL`);
        }
        return normalized;
      });
      snapshot.sitemap={urls:sorted(urls)};
    }catch(e){snapshot.sitemap={urls:[],error:e instanceof Error?e.message:String(e)}}
  }
  if(c.robots){
    try{
      const {response,html}=await get(c.origin,c.robots,c.timeoutMs,c.maxBytes);
      if(response.status===404||response.status===410)snapshot.robots={blocked:[]};
      else if(!response.ok)throw new Error('robots.txt HTTP '+response.status);
      else {
        const rules=robotsParser(new URL(c.robots,c.origin).href,html);
        snapshot.robots={blocked:c.paths.filter(path=>rules.isAllowed(new URL(path,c.origin).href,'Googlebot')===false)};
      }
    }catch(e){snapshot.robots={blocked:[],error:e instanceof Error?e.message:String(e)}}
  }
  return snapshot;
}
function sitemapError(sitemap: Snapshot['sitemap']): string | null {
  if(sitemap?.error)return sitemap.error;
  if(sitemap?.urls.some(url=>url.startsWith('INVALID:')))return 'Snapshot contains an invalid sitemap <loc>; correct the sitemap and capture it again';
  return null;
}
const eq=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export function compare(base:Snapshot,current:Snapshot,options:{allowPreviewNoindex?:boolean}={}):Comparison {
  if(base.version!==1||current.version!==1||!Array.isArray(base.pages)||!Array.isArray(current.pages))throw new Error('Unsupported snapshot format');
  if(!base.pages.length)throw new Error('Invalid baseline snapshot: it contains no routes; recapture the baseline with at least one path');
  for(const [name,snap] of [['baseline',base],['current',current]] as const){
    const seen=new Set<string>();
    for(const p of snap.pages){if(seen.has(p.path))throw new Error('Invalid '+name+' snapshot: duplicate route path '+p.path+'; keep one entry per path');seen.add(p.path)}
  }
  const findings:Finding[]=[];
  function issue(path:string,code:string,severity:Finding['severity'],before:unknown,after:unknown,message:string){findings.push({path,code,severity,before,after,message})}
  const currentPages=new Map(current.pages.map(p=>[p.path,p]));
  for(const b of base.pages){
    const c=currentPages.get(b.path);const path=b.path;
    if(!c){issue(path,'MISSING_CAPTURE','error',true,false,'Baseline route missing from current capture; comparison incomplete');continue}
    if(b.error||c.error){issue(path,'CAPTURE_ERROR','error',b.error??null,c.error??null,'Could not reliably compare this route');continue}
    if(b.status!==c.status)issue(path,'STATUS_CHANGED',c.status>=400||b.status>=200&&b.status<300&&!(c.status>=200&&c.status<300)?'error':'warning',b.status,c.status,'HTTP status changed');
    if(!eq(b.redirects,c.redirects)||b.finalPath!==c.finalPath)issue(path,'REDIRECT_CHANGED','warning',b.redirects,c.redirects,'Redirect chain or destination changed');
    if(!b.noindex&&c.noindex&&!options.allowPreviewNoindex)issue(path,'NEW_NOINDEX','error',false,true,'Previously indexable route now has noindex');
    if(!eq(b.canonical,c.canonical))issue(path,'CANONICAL_CHANGED','error',b.canonical,c.canonical,'Canonical changed');
    if(b.title!==c.title)issue(path,'TITLE_CHANGED',b.title&&!c.title?'error':'warning',b.title,c.title,'Page title changed');
    if(b.description!==c.description)issue(path,'DESCRIPTION_CHANGED',b.description&&!c.description?'error':'warning',b.description,c.description,'Meta description changed');
    if(!eq(b.h1,c.h1))issue(path,'HEADINGS_CHANGED','warning',b.h1,c.h1,'H1 headings changed');
    if(!eq(b.hreflang,c.hreflang))issue(path,'HREFLANG_CHANGED','warning',b.hreflang,c.hreflang,'Alternate language URLs changed');
    const lost=b.schema.filter(t=>!c.schema.includes(t));
    if(lost.length)issue(path,'SCHEMA_REMOVED','error',b.schema,c.schema,'JSON-LD types removed');
    if(!b.invalidSchema&&c.invalidSchema)issue(path,'SCHEMA_INVALID','error',false,true,'New invalid JSON-LD block');
    if(b.ogTitle!==c.ogTitle)issue(path,'OG_TITLE_CHANGED','warning',b.ogTitle,c.ogTitle,'Social sharing title changed');
    if(b.serverTextLength>100&&c.serverTextLength<b.serverTextLength*0.2)issue(path,'SERVER_TEXT_LOSS','warning',b.serverTextLength,c.serverTextLength,'Server HTML contains substantially less text; inspect rendering');
  }
  for(const c of current.pages)if(!base.pages.some(b=>b.path===c.path)){
    if(c.error)issue(c.path,'CAPTURE_ERROR','error',null,c.error,'New route could not be captured');
    else if(c.status>=400)issue(c.path,'NEW_ROUTE_HTTP_ERROR','error',null,c.status,'New route returns an HTTP error');
    else if(c.noindex&&!options.allowPreviewNoindex)issue(c.path,'NEW_ROUTE_NOINDEX','error',null,true,'New route has noindex; remove from monitored routes if intentional');
  }
  if(base.sitemap||current.sitemap){
    const baseError=sitemapError(base.sitemap), currentError=sitemapError(current.sitemap);
    if(!base.sitemap||!current.sitemap||baseError||currentError)issue('/sitemap','SITEMAP_INCOMPLETE','error',baseError,currentError,'Unable to compare both sitemap URL sets');
    else{const pathFor=(raw:string)=>{try{const u=new URL(raw);return [base.origin,current.origin].includes(u.origin)?u.pathname+u.search:raw}catch{return raw}};const now=new Set(current.sitemap.urls.map(pathFor));for(const url of base.sitemap.urls)if(!now.has(pathFor(url)))issue(url,'SITEMAP_REMOVED','warning',true,false,'URL removed from sitemap')}
  }
  if(base.robots||current.robots){
    if(!base.robots||!current.robots||base.robots.error||current.robots.error)issue('/robots.txt','ROBOTS_INCOMPLETE','error',base.robots?.error??null,current.robots?.error??null,'Unable to compare robots.txt');
    else for(const path of current.robots.blocked)if(!base.robots.blocked.includes(path))issue(path,'NEW_ROBOTS_BLOCK','error',false,true,'Googlebot newly blocked by robots.txt');
  }
  return {findings,errors:findings.filter(x=>x.severity==='error').length,warnings:findings.filter(x=>x.severity==='warning').length};
}
