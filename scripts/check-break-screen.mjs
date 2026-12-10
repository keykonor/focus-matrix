// Headless isolated production-page acceptance; no real desktop overlay, task data or cloud writes.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep,extname} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const old=process.argv.includes('--baseline'), root=resolve('dist'), results=[];
const server=createServer(async(q,s)=>{const p=resolve(root,'.'+new URL(q.url,'http://local').pathname);if(!p.startsWith(root+sep))return s.writeHead(403).end();try{const data=await readFile(p);s.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[extname(p)]??'application/octet-stream'}).end(data)}catch{s.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try {for(let trial=0;trial<3;trial++) {
 const profile=await mkdtemp(join(tmpdir(),'fm-break-qa-'));
 const proc=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--disable-gpu','--no-first-run','--disable-extensions','--no-proxy-server','--disable-background-networking','--disable-component-update','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});let ws;
 try {
  let port;for(let i=0;i<100&&!port;i++){try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split(/\s/)[0]}catch{await delay(100)}}
  const t=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(p=>p.type==='page');ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
  let id=0;const calls=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data),cb=calls.get(m.id);if(cb){calls.delete(m.id);m.error?cb[1](Error(m.error.message)):cb[0](m.result)}};
  const send=(method,params={})=>new Promise((r,j)=>{calls.set(++id,[r,j]);ws.send(JSON.stringify({id,method,params}))});
  const ev=async expression=>{const q=await send('Runtime.evaluate',{expression,returnByValue:true});if(q.exceptionDetails)throw Error(q.exceptionDetails.text);return q.result.value};
  const wait=async exp=>{for(let i=0;i<90;i++){if(await ev(exp))return;await delay(100)}throw Error('Timeout: '+exp)};
  await send('Page.enable');await send('Page.addScriptToEvaluateOnNewDocument',{source:"window.actions=[];window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{if(cmd==='close_break_screen')window.actions.push(args.action);return null;},metadata:{currentWindow:{label:'break-overlay-0'}},transformCallback:()=>1}"});
  const visit=async q=>{await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+(old?'/index.html?break=1&':'/break.html?')+q});await wait("document.querySelector('.break-clock')?.textContent.length>1")};
  await visit('duration=45&strict=1&water=1&session=1');await delay(4300);await send('HeapProfiler.collectGarbage');
  const heap=(await send('Runtime.getHeapUsage')).usedSize, js=await ev("performance.getEntriesByType('resource').filter(e=>new URL(e.name).pathname.endsWith('.js')).reduce((n,e)=>n+e.decodedBodySize,0)");
  const ps="$tree=@("+proc.pid+");$all=Get-CimInstance Win32_Process;do{$n=$tree.Count;$tree+=@($all|Where-Object{$_.ParentProcessId -in $tree -and $_.ProcessId -notin $tree}|ForEach-Object{$_.ProcessId})}while($tree.Count -gt $n);$p=Get-Process -Id $tree -ErrorAction SilentlyContinue;[pscustomobject]@{count=@($p).Count;privateBytes=($p|Measure-Object PrivateMemorySize64 -Sum).Sum;workingSet=($p|Measure-Object WorkingSet64 -Sum).Sum}|ConvertTo-Json -Compress";
  const m={js,heap,...JSON.parse(execFileSync('powershell.exe',['-NoProfile','-Command',ps],{encoding:'utf8',windowsHide:true}))};results.push(m);console.log('sample',m);
  const exit=await ev("Array.from(document.querySelectorAll('button')).some(b=>/退出全屏/.test(b.innerText)&&b.getBoundingClientRect().width>0)");
  if(old){assert.equal(exit,false);console.log('RED: no visible exit in strict mode');continue}
  assert.equal(exit,true);
  if(trial===0){
   await send('Emulation.setDeviceMetricsOverride',{width:1280,height:760,deviceScaleFactor:1,mobile:false});await delay(150);await writeFile('outputs/break-redesign.png',Buffer.from((await send('Page.captureScreenshot')).data,'base64'));
   await send('Emulation.setDeviceMetricsOverride',{width:360,height:300,deviceScaleFactor:1,mobile:false});await wait("(()=>{const b=document.querySelector('[data-break-exit]').getBoundingClientRect();return b.top>=0&&b.right<=innerWidth&&b.bottom<=innerHeight})()");await wait("(()=>{const b=document.querySelector('[data-water-check]').getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight})()");await writeFile('outputs/break-redesign-small.png',Buffer.from((await send('Page.captureScreenshot')).data,'base64'));
   await ev("document.querySelector('[data-playful]').click()");await wait("document.querySelector('[data-pal]')?.hidden===false");await ev("document.querySelector('[data-water-check]').click()");await wait("document.querySelector('[data-water-status]')?.textContent.includes('已喝水')");
   await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await wait("window.actions.join(',')==='skip'");
   await visit('duration=30&strict=0&water=0&preview=1&session=2&theme=warm-gray&font=large&density=compact');
   assert.deepEqual(await ev("(()=>{const b=document.querySelector('.break-screen'),s=getComputedStyle(b);return [b.classList.contains('theme-warm-gray'),b.classList.contains('font-large'),b.classList.contains('density-compact'),s.getPropertyValue('--brand-accent').trim(),s.getPropertyValue('--surface-modal').trim(),getComputedStyle(document.querySelector('[data-break-exit]')).borderRadius]})()"),[true,true,true,'#5c5649','#fbf9f5','9px']);await wait("document.querySelector('[data-water-check]')?.hidden===true");await wait("document.querySelector('[data-breath]')?.hidden===false");await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await wait("getComputedStyle(document.querySelector('.break-breath span')).animationName==='none'");await ev("document.querySelector('[data-break-exit]').click()");await wait("window.actions.join(',')==='close'");
   await visit('duration=5&strict=1&water=0&session=3');await wait("window.actions.join(',')==='done'");console.log('PASS hydration, strict Esc, preview exit, timer expiry');
  }
 } finally {if(ws?.readyState===1)ws.close();if(proc.exitCode===null)await new Promise(r=>{proc.once('exit',r);proc.kill()});await rm(profile,{force:true,recursive:true,maxRetries:4,retryDelay:200}).catch(()=>{})}
}}finally{server.close()}
console.log('MEDIAN',Object.fromEntries(Object.keys(results[0]).map(k=>[k,results.map(r=>r[k]).sort((a,b)=>a-b)[1]])));
