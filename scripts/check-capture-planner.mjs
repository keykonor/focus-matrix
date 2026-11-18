// Isolated browser acceptance: no installed app, real user files or cloud writes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'vite';

const port = async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const value = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return value;
};
const webPort = await port(), debugPort = await port();
const origin = `http://127.0.0.1:${webPort}`;
await mkdir('outputs', { recursive: true });
const profile = await mkdtemp(join(process.cwd(), 'outputs', 'product-browser-'));
const site = join(profile, 'site');
await build({ configFile: 'vite.config.ts', build: { outDir: site, emptyOutDir: true,
  rollupOptions: { input: 'calendar-preview.html' } } });
const server = createHttpServer(async (request, response) => {
  const name = new URL(request.url, origin).pathname;
  if (name === '/favicon.ico') { response.writeHead(204).end(); return; }
  const path = resolve(site, `.${decodeURIComponent(name === '/' ? '/calendar-preview.html' : name)}`);
  if (!path.startsWith(site + '\\')) { response.writeHead(403).end(); return; }
  try {
    const content = await readFile(path);
    response.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' })[extname(path)] ?? 'application/octet-stream' });
    response.end(content);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(webPort, '127.0.0.1', resolve));
const browser = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', [
  '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--no-proxy-server',
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore', windowsHide: true });
let socket, id = 0;
const pending = new Map(), errors = [];
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const key = ++id; pending.set(key, { resolve, reject });
  socket.send(JSON.stringify({ id: key, method, params }));
});
const evaluate = async expression => {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
};
const wait = async expression => {
  for (let n = 0; n < 300; n++) { if (await evaluate(`Boolean(${expression})`)) return; await delay(100); }
  throw Error(`Timed out: ${expression}; ${JSON.stringify(errors)}; fixture page: ${await evaluate('document.body.innerText')}`);
};
try {
  let page;
  for (let n = 0; n < 100; n++) {
    try {
      await fetch(origin);
      page = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(p => p.type === 'page');
    } catch { /* Starting. */ }
    if (page) break; await delay(100);
  }
  assert.ok(page, 'Browser/server did not start');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data), callback = pending.get(message.id);
    if (callback) { pending.delete(message.id); message.error ? callback.reject(Error(message.error.message)) : callback.resolve(message.result); }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.push(message.params.args.map(arg => arg.value ?? arg.description).join(' '));
    if (message.method === 'Network.loadingFailed') errors.push(message.params.errorText);
    if (message.method === 'Network.responseReceived' && message.params.response.status >= 400) errors.push(`${message.params.response.status} ${message.params.response.url}`);
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  const click = async selector => {
    await wait(`document.querySelector(${JSON.stringify(selector)})?.disabled === false`);
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  };
  const key = async (name, code, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, modifiers, ...(name==='Enter'?{text:'\r'}:{}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code, modifiers });
  };

  const type = async (selector, value) => {
    await wait(`document.querySelector(${JSON.stringify(selector)})`);
    await evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  };
  const saved=()=>evaluate("JSON.parse(sessionStorage.getItem('calendar-check-data'))");
  const focus=selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  const keyboardActivate=async selector=>{await wait(`document.querySelector(${JSON.stringify(selector)})?.disabled===false`);await focus(selector);await key('Enter',13);};
  const check=message=>console.log(`PASS ${message}`);
  const screenshot=async name=>writeFile(`outputs/${name}.png`,Buffer.from((await send('Page.captureScreenshot')).data,'base64'));
  await send('Page.navigate',{url:origin+'/calendar-preview.html'});
  await wait("document.querySelector('.calendar-button')?.disabled===false && document.querySelector('.task-text')");
  await delay(700);
  const original=await saved();
  await type('.task-text','尚未按回车的矩阵草稿');
  await key('k',75,2);
  await wait("!document.querySelector('.capture-panel').hidden && document.activeElement.id==='capture-input'");
  await type('#capture-input','组合输入尚未提交');
  // Composition lifecycle is simulated; keyboard dispatch still goes through Edge/React.
  await evaluate("document.querySelector('#capture-input').dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'输入'}))");
  await key('Enter',13);
  await delay(400);
  assert.deepEqual((await saved()).tasks,original.tasks,'IME candidate Enter must not save');
  await evaluate("document.querySelector('#capture-input').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'输入'}))");
  const composedDraft=await evaluate("document.querySelector('#capture-input').value");
  await key('Escape',27);
  await wait("document.querySelector('.capture-panel').hidden");
  await key('k',75,2);
  await wait("!document.querySelector('.capture-panel').hidden");
  assert.equal(await evaluate("document.querySelector('#capture-input').value"),composedDraft,'close/reopen preserves draft');
  check('Ctrl+K opens and focuses capture; simulated IME Enter does not save; Escape/reopen preserves draft');
  await type('#capture-input','新增无日期待办');
  await wait("document.querySelector('.capture-row input[aria-label=\"事项内容\"]')?.value==='新增无日期待办'");
  await delay(700);
  assert.deepEqual((await saved()).tasks,original.tasks,'live capture preview must not persist matrix draft or task');
  await evaluate("window.interactionCheck.pause('commit_local_data')");
  await focus('#capture-input');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:true});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  assert.equal(await evaluate("window.interactionCheck.pending('commit_local_data')"),0,'held Enter repeat must not initiate save');
  await key('Enter',13);
  await wait("window.interactionCheck.pending('commit_local_data')===1");
  await key('Enter',13);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:true});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  assert.equal(await evaluate("window.interactionCheck.pending('commit_local_data')"),1,'Enter while save pending must not duplicate writes');
  await evaluate("window.interactionCheck.release('commit_local_data')");
  await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(t=>t.text==='新增无日期待办')");
  await wait("document.activeElement.id==='capture-input' && !document.activeElement.disabled");
  assert.equal((await saved()).tasks.filter(t=>t.text==='新增无日期待办').length,1);
  assert.equal((await saved()).tasks[0].text,original.tasks[0].text,'narrow capture does not commit unrelated text draft');
  assert.equal(await evaluate("document.querySelector('[data-task-id=existing-task] .task-text').value"),'尚未按回车的矩阵草稿');
  check('Repeated Enter and in-flight Enter create one capture only; unrelated matrix draft remains unsaved');
  await type('#capture-input','明天下午三点到四点讨论方案');
  await wait("document.querySelector('.capture-row input[type=time]')?.value==='15:00'");
  const eventCount=(await saved()).agenda?.events.length??0;
  await evaluate("sessionStorage.setItem('history-check-store-fail','1')");
  await click('.capture-save');
  await wait("document.querySelector('.capture-message')?.textContent.includes('失败')");
  assert.equal((await saved()).agenda?.events.length??0,eventCount);
  assert.equal(await evaluate("document.querySelector('#capture-input').value"),'明天下午三点到四点讨论方案');
  await click('.capture-save');
  await wait(`(JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda?.events.length??0)===${eventCount+1}`);
  const data=await saved();
  assert.equal(data.agenda.events.at(-1).startTime,'15:00');
  assert.equal(data.agenda.events.at(-1).endTime,'16:00');
  await type('#capture-input','普通待办\n另一个待办');
  await wait("document.querySelector('.capture-batch-choice')");
  assert.equal(await evaluate("document.querySelector('.capture-save')?.disabled"),true);
  await click('[data-capture-split]');
  await wait("document.querySelectorAll('.capture-row').length===2");
  await click('.capture-save');
  await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(t=>t.text==='另一个待办')");
  await click('.capture-close');
  await click('.calendar-button');
  await wait("document.querySelector('.daily-memos')");
  const today=await evaluate("document.querySelector('.daily-memos').dataset.selectedDate");
  await click('[aria-controls=memo-schedule-editor]');
  await evaluate("[...document.querySelectorAll('.memo-mode-picker button')].find(b=>b.textContent==='24 小时').click()");
  await click('.memo-schedule-apply');
  await wait("document.querySelector('.day-planner')");
  await type('[data-period=hour-9]','原有小时备忘录');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemoSchedules?.[${JSON.stringify(today)}]?.notes[9]==='原有小时备忘录'`);
  await click('.capture-button');
  await type('#capture-input','今天下午两点到三点实时预览');
  await wait("document.querySelector('[data-preview=true]')");
  assert.equal((await saved()).agenda.events.length,eventCount+1,'ghost timeline not saved');
  await click('.capture-save');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.length===${eventCount+2}`);
  await click('.capture-close');
  check('Failed capture retains draft for retry; multiline choice, hourly memo and unsaved timeline preview');
  const planTask=(await saved()).tasks.find(task=>task.text==='普通待办');
  const planIndex=await evaluate("[...document.querySelectorAll('.planner-backlog li')].findIndex(el=>el.querySelector('p')?.textContent==='普通待办')");
  const planButton=`.planner-backlog li:nth-child(${planIndex+1}) button:last-child`;
  const beforePlan=await saved();
  await keyboardActivate(planButton);
  await wait("document.querySelector('.planner-proposal')");
  await wait("document.activeElement.type==='date'");
  await keyboardActivate('.planner-proposal-actions button[type=button]');
  await wait("!document.querySelector('.planner-proposal')");
  assert.equal(await evaluate(`document.activeElement.matches(${JSON.stringify(planButton)})`),true,'cancel returns focus to the arrangement button');
  assert.deepEqual(await saved(),beforePlan,'cancel planning must not save');
  await keyboardActivate(planButton);
  await wait("document.querySelector('.planner-proposal')");
  await type('.planner-proposal input[type=time]','11:00');
  await evaluate("sessionStorage.setItem('history-check-store-fail','1')");
  await keyboardActivate('.planner-confirm');
  await wait("document.querySelector('.planner-proposal [role=alert]')");
  assert.equal((await saved()).agenda.events.length,beforePlan.agenda.events.length);
  assert.equal(await evaluate("document.querySelector('.planner-proposal input[type=time]').value"),'11:00');
  await keyboardActivate('.planner-confirm');
  await wait("!document.querySelector('.planner-proposal')");
  const linked=(await saved()).agenda.events.find(e=>e.taskId===planTask.id);
  assert.ok(linked,'planning existing task creates linked event');
  assert.equal(linked.startTime,'11:00');
  check('Keyboard opens, cancels and confirms planner; write failure retains proposal and retry links original task');
  const beforeDrag=await saved();
  // Synthetic HTML5 DataTransfer drag: this does not claim native Explorer/OLE input.
  await evaluate(`(()=>{const source=[...document.querySelectorAll('.planner-backlog li')].find(el=>el.textContent.includes('新增无日期待办'));const dt=new DataTransfer();source.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true}));const slot=document.querySelector('[data-planner-hour="16"] .planner-hour-slot');slot.dispatchEvent(new DragEvent('dragover',{dataTransfer:dt,bubbles:true,cancelable:true}));slot.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));source.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true}));})()`);
  await wait("document.querySelector('.planner-proposal input[type=time]')?.value==='16:00'");
  assert.deepEqual(await saved(),beforeDrag,'simulated drag proposes without saving');
  await keyboardActivate('.planner-confirm');
  await wait("!document.querySelector('.planner-proposal')");
  const draggedTask=(await saved()).tasks.find(t=>t.text==='新增无日期待办');
  assert.equal((await saved()).agenda.events.find(e=>e.taskId===draggedTask.id)?.startTime,'16:00');
  check('Simulated HTML5 task drag to 16:00 requires confirmation and saves linked event');
  await send('Page.reload');
  await wait("document.querySelector('.day-planner')");
  assert.equal((await saved()).dailyMemoSchedules[today].notes[9],'原有小时备忘录');
  assert.equal((await saved()).agenda.events.find(e=>e.id===linked.id)?.taskId,planTask.id);
  assert.equal(await evaluate(`document.querySelector('[data-event-id="${linked.id}"]')?.textContent.includes('普通待办')`),true);
  check('Linked task/event and existing hourly memo survive page reload');
  await key('k',75,2);
  await type('#capture-input','明天下午两点到三点其他日期预览');
  await wait("document.querySelector('.capture-row input[type=time]')?.value==='14:00'");
  assert.equal(await evaluate("document.querySelectorAll('.planner-block[data-preview=true]').length"),0,'other date preview must not ghost today');
  await type('#capture-input','今天下午两点到三点实时预览');
  await wait("document.querySelector('.planner-block[data-preview=true]')");
  for (const theme of ['warm-gray','light']) {
    await click('.settings-button');
    await wait("document.querySelector('.settings-modal')");
    await evaluate(`(()=>{const select=[...document.querySelectorAll('.settings-modal label')].find(el=>el.textContent.includes('主题')).querySelector('select');select.value=${JSON.stringify(theme)};select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(`document.querySelector('.theme-${theme}')`);
    await key('Escape',27);
    await wait("!document.querySelector('.settings-modal')");
    for(const width of [520,720,1200]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});
      await evaluate("document.querySelector('.capture-panel').scrollTop=0;document.querySelector('[data-planner-hour=\"14\"]').scrollIntoView({block:'center'})");
      await delay(200);
      for(const selector of ['html','.capture-panel','.calendar-panel','.day-planner']) {
        assert.ok(await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});return el.scrollWidth<=el.clientWidth+1})()`),`${theme} ${width}px horizontal fit ${selector}`);
      }
      assert.equal(await evaluate("(()=>{const panel=document.querySelector('.capture-panel').getBoundingClientRect(),ghost=document.querySelector('.planner-block[data-preview=true]').getBoundingClientRect();return panel.bottom>0&&panel.top<innerHeight&&ghost.bottom>panel.bottom&&ghost.top<innerHeight})()"),true,`capture panel and 14:00 ghost visible at ${theme} ${width}`);
      await screenshot(`capture-planner-${theme}-${width}`);
      if(theme==='warm-gray'&&width===1200)await screenshot('capture-planner-wide');
      if(theme==='light'&&width===520)await screenshot('capture-planner-narrow');
    }
  }
  check('Other-date preview has no today ghost; warm-gray/light at 520/720/1200 fit horizontally with 14:00 ghost screenshots');
  const failures=[];
  const regression=async(name,run)=>{try{await run();check(name)}catch(error){failures.push({name,message:error.message});console.error(`RED ${name}: ${error.stack}`)}};
  const seedText=`${today} 14:00-15:00 长通知讨论方案。${'请核对通知原文与报名说明。'.repeat(30)}`;
  const beforeImport=await saved();
  await type('#capture-input',seedText);
  await wait("document.querySelector('.capture-save')?.disabled===true");
  await evaluate("[...document.querySelectorAll('.capture-footer button')].find(b=>b.textContent==='提取关键事项').click()");
  await wait("document.querySelector('#chat-source')");
  assert.equal(await evaluate("document.querySelector('#chat-source').value"),seedText);
  await evaluate(`sessionStorage.setItem('chat-check-model-output',JSON.stringify({events:[{kind:'event',title:'长通知讨论方案',date:${JSON.stringify(today)},start_time:'14:00',end_time:'15:00',source_text:${JSON.stringify(seedText)}}]}))`);
  await click('.chat-import-zone .chat-primary');
  await wait("document.querySelector('.chat-preview-title input[type=text]')");
  assert.equal(await evaluate("window.interactionCheck.chatInputs.length"),1);
  assert.equal(await evaluate("JSON.stringify(window.interactionCheck.chatInputs[0]).includes('长通知讨论方案')"),true);
  assert.deepEqual(await saved(),beforeImport,'full import extraction must not write before confirmation');
  check('Long capture seed transfers exact text to full import and fixture model previews without auto-save');
  await regression('Capture hands new seed to an already mounted full import',async()=>{
    await key('k',75,2);
    await wait("!document.querySelector('.capture-panel').hidden");
    await type('#capture-input','第二份通知，需要追加到当前导入');
    await evaluate("[...document.querySelectorAll('.capture-footer button')].find(b=>b.textContent==='提取关键事项').click()");
    await delay(300);
    const source=await evaluate("document.querySelector('#chat-source').value");
    assert.ok(source.includes('第二份通知，需要追加到当前导入'),'new seed reaches existing import');
    assert.ok(source.includes(seedText),'original import source remains available');
    assert.equal(await evaluate("document.querySelectorAll('.chat-preview-title').length"),0,'new seed invalidates stale extraction preview');
  });
  await click('.chat-back');
  await wait("document.querySelector('.calendar-panel')");
  await key('k',75,2);
  await type('#capture-input','截图文字种子');
  await evaluate("(()=>{const canvas=document.createElement('canvas');canvas.width=200;canvas.height=80;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,200,80);ctx.fillStyle='#000';ctx.fillText('Synthetic capture',10,30);const bytes=Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'synthetic-capture.png',{type:'image/png'}));const input=document.querySelector('.capture-panel input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await wait("document.querySelector('.chat-import-images img')?.complete");
  assert.equal(await evaluate("document.querySelector('#chat-source').value"),'截图文字种子');
  assert.equal(await evaluate("document.querySelector('.chat-import-images li span').textContent"),'synthetic-capture.png');
  assert.equal(await evaluate("document.querySelector('.chat-import-zone .chat-primary').disabled"),false);
  check('Synthetic PNG File picker handoff preserves text and displays image; no Explorer or OCR claim');
  await key('k',75,2);
  await type('#capture-input','追加截图文字');
  await evaluate("(()=>{const canvas=document.createElement('canvas');canvas.width=100;canvas.height=60;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,100,60);const bytes=Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'second-synthetic-capture.png',{type:'image/png'}));const input=document.querySelector('.capture-panel input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await wait("document.querySelectorAll('.chat-import-images li').length===2");
  assert.ok(await evaluate("document.querySelector('#chat-source').value.includes('截图文字种子')&&document.querySelector('#chat-source').value.includes('追加截图文字')"));
  check('Second synthetic File handoff appends image and text to an already mounted import');
  await click('.chat-back');
  await regression('Completing yesterday overnight continuation updates original event',async()=>{
    const yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
    await evaluate(`(()=>{const data=JSON.parse(sessionStorage.getItem('calendar-check-data'));data.agenda.events.push({id:'overnight-regression',date:${JSON.stringify(yesterday)},period:'evening',startTime:'23:30',endTime:'01:00',text:'跨夜延续验收',completed:false,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});sessionStorage.setItem('calendar-check-data',JSON.stringify(data));})()`);
    await send('Page.reload');
    await wait("document.querySelector('[data-event-id=overnight-regression]')");
    assert.equal(await evaluate("Boolean(document.querySelector('.agenda-empty'))"),false,'a visible overnight event prevents an empty-state message');
    await click('[data-event-id=overnight-regression]');
    await wait("document.querySelector('.planner-selection input[type=checkbox]')");
    await evaluate("document.querySelector('.planner-selection input[type=checkbox]').click()");
    await delay(900);
    assert.equal((await saved()).agenda.events.find(e=>e.id==='overnight-regression').completed,true);
  });
  const unexpected=errors.filter(e=>!e.includes('Simulated')&&!e.includes('写入失败')&&!e.includes('日程批次保存失败')&&!e.includes('快速记录保存失败'));
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(failures,[],'browser product regressions');
  console.log('Expanded isolated capture/planner browser acceptance: OK. HTML5 drag/composition/File were simulated; model IPC was a fixture; no real user data, Explorer or OCR tested.');
} finally {
  socket?.close();browser.kill();await new Promise(resolve=>server.close(resolve));
}
