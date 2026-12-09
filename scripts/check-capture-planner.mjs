// Isolated browser acceptance: no installed app, real user files or cloud writes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'vite';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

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
    response.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' })[extname(path)] ?? 'application/octet-stream' });
    response.end(content);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(webPort, '127.0.0.1', resolve));
const browser = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', [
  '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--no-proxy-server',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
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
acceptance: try {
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
  const capturePointer = async (hold = 0, movement = 0) => {
    const { x, y } = await evaluate(`(() => {
      const input = document.querySelector('#capture-input');
      input.scrollIntoView({ block: 'nearest' });
      const rect = input.getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    if (movement) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + movement, y, buttons: 1 });
    if (hold) await delay(hold);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + movement, y, button: 'left', clickCount: 1 });
  };
  const startCaptureVoice = async () => {
    await wait("document.querySelector('.capture-panel select[aria-label=语音转写方式]')?.disabled === false");
    await capturePointer(700);
    await wait("document.querySelector('.capture-stop-recording')");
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
  const check=message=>console.log(`PASS ${message}`);
  const screenshot=async name=>writeFile(`outputs/${name}.png`,Buffer.from((await send('Page.captureScreenshot')).data,'base64'));
  await send('Page.navigate',{url:origin+'/calendar-preview.html'});
  await wait("document.querySelector('.calendar-button')?.disabled===false && document.querySelector('.task-text')");
  const windowAction = '.assistant-navigation button:last-child';
  await click(windowAction);
  await wait(`document.querySelector('${windowAction}').textContent==='退出全屏'`);
  assert.equal(await evaluate("sessionStorage.getItem('window-check-maximized')"), '1', 'Use native maximize to preserve Windows chrome');
  assert.notEqual(await evaluate("sessionStorage.getItem('window-check-fullscreen')"), '1');
  await click(windowAction);
  await wait(`document.querySelector('${windowAction}').textContent==='全屏'`);
  assert.notEqual(await evaluate("sessionStorage.getItem('window-check-maximized')"), '1');
  check('Toolbar maximizes and restores with native window chrome');
  if (process.argv.includes('--window-only')) break acceptance;
  if (process.argv.includes('--capture-redesign')) {
    await send('Emulation.setDeviceMetricsOverride', { width: 960, height: 760, deviceScaleFactor: 1, mobile: false });
    await click('.import-button');
    const layout = await evaluate(`(() => {
      const source = document.querySelector('.chat-import-zone');
      const preview = document.querySelector('.chat-import-preview');
      return {
        stacked: preview.offsetTop > source.offsetTop && preview.offsetWidth === source.offsetWidth,
        source: source.querySelector('label').textContent,
        title: document.querySelector('.chat-import-heading h2').textContent,
        voice: !!source.querySelector('.chat-voice-action'),
      };
    })()`);
    assert.deepEqual(layout, { stacked:true, source:'导入信息', title:'AI提取', voice:false });
    const before = await saved();
    await evaluate("sessionStorage.setItem('chat-check-model-output', JSON.stringify({events:[{title:'布局验收',kind:'event',date:'2026-12-09',time:'15:00',start_time:'15:00',source:'2026年12月9日15:00布局验收'}]}))");
    await type('#chat-source', '2026年12月9日15:00布局验收');
    await screenshot('ai-extract-entry-960');
    await click('.chat-extract-action');
    await wait("document.querySelector('.chat-import-zone').hidden && document.querySelector('.chat-import-preview .chat-preview-title')");
    assert.equal(await evaluate("document.querySelector('#chat-source').getClientRects().length"), 0);
    assert.equal(await evaluate("document.querySelector('.chat-options').getClientRects().length"), 0);
    await screenshot('ai-extract-preview-960');
    await click('.chat-reopen-source');
    assert.equal(await evaluate("document.querySelector('#chat-source').value"), '2026年12月9日15:00布局验收');
    await click('.chat-heading-actions button:first-child');
    assert.ok(await evaluate("document.querySelector('#capture-input')?.getClientRects().length && !document.querySelector('.capture-panel input[type=file]')"));
    await type('#capture-input', '2026年12月9日15:00布局验收');
    await click('.capture-ai');
    await wait("document.querySelector('.capture-ai-preview .chat-preview-title')");
    assert.equal(await evaluate("document.querySelector('.chat-import-heading h2').textContent"), '快速记录');
    assert.deepEqual(await saved(), before);
    await screenshot('quick-recording-preview-960');
    await click('.capture-ai-preview .chat-preview-actions .chat-primary');
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.some(event => event.text === '布局验收')");
    assert.equal(await evaluate("document.querySelector('#capture-input').value"), '');
    assert.equal(await evaluate("document.querySelector('#chat-source').value"), '2026年12月9日15:00布局验收');
    assert.equal(await evaluate("document.querySelector('.capture-panel .chat-voice-action')"), null);
    await capturePointer();
    assert.equal(await evaluate('document.activeElement.id'), 'capture-input');
    await capturePointer(700, 32);
    assert.deepEqual(await evaluate('window.interactionCheck.voiceActions'), [], 'a click or text selection does not start the microphone');
    await startCaptureVoice();
    assert.deepEqual(await evaluate('window.interactionCheck.voiceActions.map(action => action.command)'),
      ['start_chat_voice'], 'releasing the long press leaves the microphone running');
    await evaluate(`(() => {
      const cancel = document.querySelector('.capture-panel .chat-voice-cancel');
      const finish = document.querySelector('.capture-stop-recording');
      cancel.click();
      finish.click();
    })()`);
    await wait("document.querySelector('.capture-voice-status')?.textContent === '录音已取消。'");
    assert.deepEqual(await evaluate("window.interactionCheck.voiceActions.filter(action => action.command === 'stop_chat_voice').map(action => action.discard)"),
      [true], 'a finish action in the same render cannot submit a cancelled recording');
    assert.equal(await evaluate("window.interactionCheck.chatInputs.length"), 2, 'the cancelled recording never reaches the extraction model');
    await evaluate("sessionStorage.setItem('chat-check-model-output', JSON.stringify({events:[{title:'云端联调会议',kind:'event',date:'2026-12-08',time:'15:00',source:'2026年12月8日15:00在K317召开云端联调会议'}]}))");
    await type('#capture-input', '保留已有草稿');
    await startCaptureVoice();
    await screenshot('quick-recording-voice-960');
    await capturePointer();
    await wait("document.querySelector('#capture-input').value.includes('云端联调会议')");
    await wait("document.querySelector('.capture-ai-preview .chat-preview-title')");
    assert.match(await evaluate("JSON.parse(window.interactionCheck.chatInputs.at(-1).input).source"), /保留已有草稿.*云端联调会议/s);
    assert.equal(await evaluate("window.interactionCheck.voiceActions.at(-1).discard"), false);
    await focus('#capture-input');
    await key('Space', 32, 10);
    await wait("document.activeElement.classList.contains('capture-stop-recording')");
    await key('Enter', 13);
    await wait("window.interactionCheck.voiceActions.filter(action => action.command === 'stop_chat_voice' && action.discard === false).length === 2");
    assert.deepEqual(errors, []);
    check('AI extraction stacks and folds, and the capture input supports typing, hold-to-start, click-to-stop and keyboard recording');
    break acceptance;
  }
  await delay(700);
  await type('.task-text','无需按回车的矩阵改动');
  await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks[0]?.text==='无需按回车的矩阵改动'");
  const original=await saved();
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
  assert.deepEqual((await saved()).tasks,original.tasks,'live capture preview must not persist the new task');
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
  assert.equal((await saved()).tasks[0].text,original.tasks[0].text,'capture preserves the autosaved task text');
  await click('.chat-back');
  assert.equal(await evaluate("document.querySelector('[data-task-id=existing-task] .task-text').value"),'无需按回车的矩阵改动');
  await key('k',75,2);
  check('Repeated Enter and in-flight Enter create one capture only; previously autosaved task is preserved');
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
  await click('.chat-back');
  await click('.calendar-button');
  await wait("document.querySelector('.daily-memos')");
  const today=await evaluate("document.querySelector('.daily-memos').dataset.selectedDate");
  const switchCalendar = mode => click(`[data-calendar-mode=${mode}]`);
  await switchCalendar('hourly');
  await wait("document.querySelector('.day-planner')");
  assert.equal(await evaluate("document.querySelectorAll('[data-planner-hour]').length"),0,'an empty day does not render empty hours');
  await click('.planner-toggle-hours');
  await type('[data-period=hour-9]','原有小时备忘录');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemoSchedules?.[${JSON.stringify(today)}]?.notes[9]==='原有小时备忘录'`);
  await click('.planner-toggle-hours');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('[data-planner-hour]')].map(row=>row.dataset.plannerHour)"),['9']);
  await key('k',75,2);
  await type('#capture-input','今天下午两点到三点讨论方案');
  await click('.capture-save');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.length===${eventCount+2}`);
  await click('.chat-back');
  const eventId=(await saved()).agenda.events.at(-1).id;
  assert.equal(await evaluate("[...document.querySelectorAll('.agenda-panel button')].some(button => button.textContent === '新建日程')"), false, 'agenda box has no create action');
  assert.ok(await evaluate(`(() => {
    const heading = document.querySelector('.agenda-heading h3').getBoundingClientRect();
    const firstSlot = document.querySelector('.agenda-summary button').getBoundingClientRect();
    return firstSlot.left >= heading.right && firstSlot.top < heading.bottom && firstSlot.bottom > heading.top;
  })()`), 'schedule chips share the heading row');
  const summary = await evaluate("[...document.querySelectorAll('.agenda-summary button')].map(button => button.textContent)");
  assert.deepEqual(summary, ['09:00', '14:00–15:00'], 'day box includes a saved hour note and a timed agenda');
  await click('.agenda-summary li:last-child button');
  await wait("document.activeElement.dataset.period === 'hour-14'");
  assert.ok(await evaluate(`document.querySelector('[data-planner-hour="14"]').contains(document.querySelector('[data-event-id="${eventId}"]'))`));
  await click('[data-event-id="'+eventId+'"]');
  await type('.planner-selection textarea', '会内直接修改的安排');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.find(event=>event.id===${JSON.stringify(eventId)}).text==='会内直接修改的安排'`);
  assert.equal((await saved()).agenda.events.at(-1).startTime,'14:00');
  assert.equal((await saved()).agenda.events.at(-1).endTime,'15:00');
  await evaluate("[...document.querySelectorAll('.planner-event-actions button')].find(button=>button.textContent==='详细设置').click()");
  await type('.agenda-editor textarea','详细设置自动保存');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.find(event=>event.id===${JSON.stringify(eventId)}).text==='详细设置自动保存'`);
  await evaluate("document.querySelector('.agenda-editor-actions button').click()");
  await send('Page.reload');
  await wait(`document.querySelector('[data-event-id="${eventId}"]')?.textContent.includes('详细设置自动保存')`);
  check('Summary jumps to its hour; both agenda editors auto-save without a save click and survive reload');
  await click('[data-event-id="'+eventId+'"]');
  await evaluate("document.querySelector('.planner-event-actions button').click()");
  await wait("document.querySelector('.planner-proposal')");
  await type('.planner-proposal input[type=time]', '16:00');
  await type('.planner-proposal input[id$=-end]', '17:00');
  await click('.planner-confirm');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.find(event=>event.id===${JSON.stringify(eventId)})?.startTime==='16:00'`);
  await wait("!document.querySelector('.planner-proposal')");
  assert.equal((await saved()).agenda.events.at(-1).startTime,'16:00');
  assert.equal(await evaluate("document.querySelector('.planner-backlog') || document.querySelector('[data-period=morning]')"),null);
  for(const width of [520,720,1200]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});
    assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth+1"));
  }
  await switchCalendar('periods');
  await wait("document.querySelector('[data-period=morning]')");
  const checkCalendarSpace = async () => {
    const height = await evaluate("Math.round(document.querySelector('[data-board-period=morning]').getBoundingClientRect().top - document.querySelector('.daily-memos').getBoundingClientRect().top)");
    console.log('Calendar header height', height);
    assert.ok(height <= 122, 'compact calendar header leaves room for appointments');
  };
  await checkCalendarSpace();
  assert.equal(await evaluate("Boolean(document.querySelector('.planner-time-grid'))"),false);
  assert.match(await evaluate(`document.querySelector('[data-board-period=afternoon] [data-agenda-id="${eventId}"]')?.textContent`), /16:00–17:00.*详细设置自动保存/);
  assert.match(await evaluate("document.querySelector('[data-board-period=morning] .calendar-hour-note')?.textContent"), /09:00.*原有小时备忘录/);
  assert.equal((await saved()).dailyMemoSchedules[today].notes[9],'原有小时备忘录');
  await type('[data-period=afternoon]', '同一天的下午安排');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemos?.[${JSON.stringify(today)}]?.afternoon==='同一天的下午安排'`);
  const mixedLabels = await evaluate("[...document.querySelectorAll('.agenda-summary button')].map(button => button.textContent)");
  assert.deepEqual(mixedLabels, ['下午', '09:00', '16:00–17:00'], 'mixed day keeps both kinds of summary shortcuts');
  await click('.agenda-summary li:last-child button');
  await wait("document.activeElement.dataset.period === 'hour-16'");
  assert.equal((await saved()).dailyMemoSchedules[today].mode, 'periods', 'cross-layout jump is temporary');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.agenda-summary button')].map(button => button.textContent)"), mixedLabels);
  await click('.agenda-summary button');
  await wait("document.activeElement.dataset.period === 'afternoon'");
  check('A mixed day displays both kinds of time and jumps between layouts without changing the saved mode');
  await click('.memo-afternoon .memo-promote');
  assert.equal(await evaluate("document.querySelector('.memo-promotion-submit').disabled"),true,'a conversion requires time');
  await click('.memo-promotion-actions [type=button]');
  assert.equal(await evaluate("document.querySelector('[data-period=afternoon]').value"),'同一天的下午安排');
  await click('.memo-afternoon .memo-promote');
  await type('.memo-promotion-form [name=startTime]', '19:30');
  await type('.memo-promotion-form [name=endTime]', '20:15');
  await evaluate("sessionStorage.setItem('history-check-store-fail','1')");
  await click('.memo-promotion-submit');
  await wait("document.querySelector('.memo-promotion-form [role=alert]')?.textContent.includes('失败')");
  assert.equal(await evaluate("document.querySelector('[data-period=afternoon]').value"), '同一天的下午安排');
  assert.equal((await saved()).agenda.events.some(item => item.text === '同一天的下午安排'),false);
  await click('.memo-promotion-submit');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.some(item => item.text === '同一天的下午安排')`);
  const firstPromotion = (await saved()).agenda.events.find(item => item.text === '同一天的下午安排');
  assert.deepEqual([firstPromotion.startTime, firstPromotion.endTime], ['19:30', '20:15']);
  const firstTask = `[data-task-id="${firstPromotion.taskId}"]`;
  await wait(`document.querySelector('${firstTask} .task-schedule')?.textContent===${JSON.stringify(`${today} · 19:30–20:15`)}`);
  await switchCalendar('hourly');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemoSchedules?.[${JSON.stringify(today)}]?.mode==='hourly'`);
  await send('Page.reload');
  await click(`[data-event-id="${firstPromotion.id}"]`);
  await click('.planner-selection .agenda-undo-promotion');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemos?.[${JSON.stringify(today)}]?.afternoon==='同一天的下午安排'`);
  assert.equal((await saved()).agenda.events.some(item => item.id === firstPromotion.id), false);
  assert.equal((await saved()).tasks.some(item => item.id === firstPromotion.taskId), false);
  await switchCalendar('periods');
  await wait("document.querySelector('[data-period=afternoon]')?.value==='同一天的下午安排'");
  check('Timed memo conversion shows the date and range in the matrix and can be undone after a reload');
  await click('.memo-afternoon .memo-promote');
  await type('.memo-promotion-form [name=startTime]', '19:30');
  await click('.memo-promotion-submit');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.some(item => item.text === '同一天的下午安排')`);
  const promoted = (await saved()).agenda.events.find(item => item.text === '同一天的下午安排').id;
  assert.equal((await saved()).dailyMemos[today]?.afternoon ?? '', '');
  await switchCalendar('hourly');
  await wait("document.querySelector('[data-event-id]')");
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemoSchedules?.[${JSON.stringify(today)}]?.mode==='hourly'`);
  await wait(`document.querySelector('[data-planner-hour="19"] [data-event-id="${promoted}"]')`);
  await switchCalendar('periods');
  await wait(`document.querySelector('[data-board-period=evening] [data-agenda-id="${promoted}"] .agenda-event-time')?.textContent==='19:30'`);
  await click(`[data-agenda-id="${promoted}"] .agenda-edit`);
  await click('.agenda-clear-time');
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.some(item=>item.id===${JSON.stringify(promoted)}&&!item.startTime)`);
  await click('.agenda-editor-actions button');
  await switchCalendar('hourly');
  await wait(`document.querySelector('.agenda-unscheduled [data-agenda-id="${promoted}"]')`);
  assert.equal((await saved()).agenda.events.filter(item=>item.text==='同一天的下午安排').length,1);
  check('Both calendar views share event IDs, including notes converted, scheduled and returned to a period');
  check('Hourly timeline rescheduling, isolated layouts, saved hourly memo and narrow widths');
  await key('k',75,2);
  const failures=[];
  const regression=async(name,run)=>{try{await run();check(name)}catch(error){failures.push({name,message:error.message});console.error(`RED ${name}: ${error.stack}`)}};
  const seedText=`${today} 14:00-15:00 长通知讨论方案。${'请核对通知原文与报名说明。'.repeat(30)}`;
  const beforeImport=await saved();
  await type('#capture-input',seedText);
  await wait("document.querySelector('.capture-save')?.disabled===true");
  await evaluate(`sessionStorage.setItem('chat-check-model-output',JSON.stringify({events:[{kind:'event',title:'长通知讨论方案',date:${JSON.stringify(today)},start_time:'14:00',end_time:'15:00',source_text:${JSON.stringify(seedText)}}]}))`);
  await click('.capture-ai');
  await wait("document.querySelector('.capture-ai-preview .chat-preview-title input[type=text]')");
  assert.equal(await evaluate("window.interactionCheck.chatInputs.length"),1);
  assert.equal(await evaluate("JSON.parse(window.interactionCheck.chatInputs[0].input).source"),seedText);
  assert.deepEqual(await saved(),beforeImport,'model extraction must not write before confirmation');
  check('Long text reaches the model directly from quick recording and previews in place without auto-save');
  await regression('Editing quick text invalidates its earlier model preview',async()=>{
    await type('#capture-input','第二份通知');
    await wait("!document.querySelector('.capture-ai-preview') && !document.querySelector('.capture-save').disabled");
    assert.equal(await evaluate("document.querySelector('.capture-panel .capture-row input').value"),'第二份通知');
  });
  await click('.chat-back');
  await wait("document.querySelector('.calendar-panel')");
  await key('k',75,2);
  await type('#capture-input','截图文字种子');
  const pasteCaptureImage = name => evaluate(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 100;
    canvas.height = 60;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,100,60);
    const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), c => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], ${JSON.stringify(name)}, { type:'image/png' }));
    document.querySelector('#capture-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData:dt, bubbles:true, cancelable:true }));
  })()`);
  await pasteCaptureImage('synthetic-capture.png');
  await wait("document.querySelector('.chat-import-images img')?.complete");
  assert.equal(await evaluate("document.querySelector('#chat-source').value"),'截图文字种子');
  assert.equal(await evaluate("document.querySelector('.chat-import-images li span').textContent"),'synthetic-capture.png');
  assert.equal(await evaluate("document.querySelector('.chat-import-zone .chat-primary').disabled"),false);
  check('Synthetic PNG paste hands the text and image to AI extraction');
  await key('k',75,2);
  await type('#capture-input','追加截图文字');
  await pasteCaptureImage('second-synthetic-capture.png');
  await wait("document.querySelectorAll('.chat-import-images li').length===2");
  assert.ok(await evaluate("document.querySelector('#chat-source').value.includes('截图文字种子')&&document.querySelector('#chat-source').value.includes('追加截图文字')"));
  check('Second synthetic File handoff appends image and text to an already mounted import');
  await click('.chat-back');
  await regression('Completing yesterday overnight continuation updates original event',async()=>{
    const yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
    const deadlineOnly = new Date(Date.parse(today)+4*86400000).toISOString().slice(0,10);
    await evaluate(`(()=>{const data=JSON.parse(sessionStorage.getItem('calendar-check-data'));
      const event={id:'overnight-regression',date:${JSON.stringify(yesterday)},period:'evening',startTime:'23:30',endTime:'01:00',text:'跨夜延续验收',completed:false,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
      data.agenda.events.push(event,
        {...event,id:'split-range',date:${JSON.stringify(today)},period:'morning',startTime:'11:30',endTime:'18:45',text:'跨三段项目安排'},
        {...event,id:'timed-ddl',date:${JSON.stringify(today)},layout:'periods',startTime:'18:30',endTime:undefined,deadline:true,text:'截止验收'},
        {...event,id:'date-only-ddl',date:${JSON.stringify(deadlineOnly)},startTime:undefined,endTime:undefined,text:'报名（截止）'});
      sessionStorage.setItem('calendar-check-data',JSON.stringify(data));})()`);
    await send('Page.reload');
    await wait("document.querySelector('[data-event-id=overnight-regression]')");
    await wait("document.querySelector('[data-planner-hour=\"18\"] [data-event-id=timed-ddl]')");
    assert.equal(await evaluate("document.querySelectorAll('[data-event-id=split-range]').length"),1);
    assert.match(await evaluate("document.querySelector('[data-event-id=split-range] .planner-block-time').textContent"), /11:30[–—]18:45/);
    assert.equal(await evaluate("Boolean(document.querySelector('[data-planner-hour=\"12\"], [data-planner-hour=\"13\"], [data-planner-hour=\"17\"]'))"),false);
    const dots = date => evaluate(`[...document.querySelectorAll('.calendar-day[data-date="${date}"] [data-calendar-marker]')].map(dot => [dot.dataset.calendarMarker,getComputedStyle(dot).backgroundColor])`);
    const todayDots = await dots(today);
    assert.deepEqual(todayDots.map(([kind])=>kind),['task','deadline']);
    assert.notEqual(todayDots[0][1],todayDots[1][1]);
    assert.deepEqual((await dots(deadlineOnly)).map(([kind])=>kind),['deadline']);
    assert.equal(await evaluate("Boolean(document.querySelector('.agenda-empty'))"),false,'a visible overnight event prevents an empty-state message');
    await click('[data-event-id=overnight-regression]');
    await wait("document.querySelector('.planner-selection input[type=checkbox]')");
    await evaluate("document.querySelector('.planner-selection input[type=checkbox]').click()");
    await delay(900);
    assert.equal((await saved()).agenda.events.find(e=>e.id==='overnight-regression').completed,true);
    await switchCalendar('periods');
    const slices = () => evaluate("[...document.querySelectorAll('[data-agenda-id=split-range]')].map(row=>[row.closest('[data-board-period]').dataset.boardPeriod,row.querySelector('.agenda-event-time').textContent])");
    assert.deepEqual(await slices(),[['morning','11:30–12:00'],['afternoon','12:00–18:00'],['evening','18:00–18:45']]);
    await click('[data-board-period=afternoon] [data-agenda-id=split-range] input[type=checkbox]');
    await wait("[...document.querySelectorAll('[data-agenda-id=split-range] input[type=checkbox]')].every(box=>box.checked)");
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.some(item=>item.id==='split-range'&&item.completed)");
    assert.deepEqual((await saved()).agenda.events.filter(item=>item.id==='split-range').map(({startTime,endTime})=>[startTime,endTime]),[['11:30','18:45']]);
    await wait("document.querySelector('[data-board-period=morning] [data-agenda-id=overnight-regression] input[type=checkbox]')?.checked");
    await wait("document.querySelector('[data-board-period=evening] [data-agenda-id=timed-ddl] .agenda-event-time')?.textContent.includes('18:30')");
    await send('Emulation.setDeviceMetricsOverride',{width:520,height:760,deviceScaleFactor:1,mobile:false});
    await wait("document.querySelector('.assistant-frame:not(.split-view)')");
    if (!await evaluate("document.querySelector('.calendar-panel').getClientRects().length")) await click('.calendar-button');
    await wait("document.querySelector('.calendar-panel').getClientRects().length");
    assert.ok(await evaluate("document.querySelector('.calendar-panel').scrollWidth <= document.querySelector('.calendar-panel').clientWidth+1"));
    const smallMemo = await evaluate("document.querySelector('[data-period=afternoon]').value");
    await checkCalendarSpace();
    await type('[data-period=afternoon]', '小窗定时测试');
    await click('.memo-afternoon .memo-promote');
    assert.ok(await evaluate("document.querySelector('.memo-promotion-form').scrollWidth <= document.querySelector('.memo-promotion-form').clientWidth+1"));
    await type('.memo-promotion-form [name=startTime]', '15:05');
    await click('.memo-promotion-actions [type=button]');
    assert.equal(await evaluate("document.querySelector('[data-period=afternoon]').value"), '小窗定时测试');
    await type('[data-period=afternoon]', smallMemo);
    await evaluate("document.querySelector('.calendar-panel').scrollTop = 0");
    assert.equal(await evaluate("document.querySelector('.diary-text').getClientRects().length"),0,'small windows keep the month and calendar actions above the collapsed diary');
    await click('.diary-narrow-toggle');
    await wait("document.querySelector('.diary-text').getClientRects().length");
    await click('.diary-narrow-toggle');
    await screenshot('calendar-periods-dual-view-narrow');
    await switchCalendar('hourly');
    await click(`.agenda-unscheduled [data-agenda-id="${promoted}"] .agenda-edit`);
    await wait("document.activeElement.classList.contains('agenda-start-time')");
    await type('.agenda-editor .agenda-start-time', '10:15');
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.find(item=>item.id===${JSON.stringify(promoted)})?.startTime==='10:15'`);
    await screenshot('calendar-conversion-narrow');
    await click('.agenda-editor-actions button');
    await switchCalendar('periods');
    await wait(`document.querySelector('[data-board-period=morning] [data-agenda-id="${promoted}"] .agenda-event-time')?.textContent==='10:15'`);
    await click(`[data-agenda-id="${promoted}"] .agenda-edit`);
    await click('.agenda-clear-time');
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.some(item=>item.id===${JSON.stringify(promoted)}&&!item.startTime)`);
    await click('.agenda-editor-actions button');
    await switchCalendar('hourly');
    await wait(`document.querySelector('.agenda-unscheduled [data-agenda-id="${promoted}"]')`);
    await switchCalendar('periods');
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemoSchedules[${JSON.stringify(today)}]?.mode==='periods'`);
    await send('Emulation.setDeviceMetricsOverride',{width:980,height:850,deviceScaleFactor:1,mobile:false});
    await evaluate("document.querySelector('.calendar-panel').scrollTop = 0");
    await screenshot('calendar-periods-dual-view');
    await switchCalendar('hourly');
    await wait("document.querySelector('[data-event-id=timed-ddl]')");
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemoSchedules[${JSON.stringify(today)}]?.mode==='hourly'`);
    await evaluate("document.querySelector('.calendar-panel').scrollTop = 0");
    await screenshot('calendar-hourly-dual-view');
    await send('Emulation.setDeviceMetricsOverride',{width:1200,height:850,deviceScaleFactor:1,mobile:false});
  });
  await click('.import-button');
  assert.equal(await evaluate("document.querySelector('.chat-back').textContent.trim()"), '取消', 'the import header exposes a concise cancel action');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.chat-import-zone button')].map(button => button.textContent.trim())"), ['添加附件','提取']);
  assert.equal(await evaluate("document.querySelectorAll('.chat-import-zone input[type=file]').length"),1,'images and documents share one picker');
  assert.ok(await evaluate("Boolean(document.querySelector('.chat-options:not([open]) input[type=date]'))"), 'reference date is tucked into closed options');
  assert.equal(await evaluate("document.querySelector('.chat-import-workspace > details:last-child > summary')?.textContent"),'详细介绍');
  assert.equal(await evaluate("document.querySelectorAll('.chat-import-zone > .chat-help,.chat-import-preview > .chat-empty').length"),0);
  for (const width of [1200, 520]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    const stacked = await evaluate("document.querySelector('.chat-import-preview').offsetTop > document.querySelector('.chat-import-zone').offsetTop");
    assert.equal(stacked, true);
    assert.ok(await evaluate("document.querySelector('.chat-import').scrollWidth <= document.querySelector('.chat-import').clientWidth + 1"));
    await screenshot(`import-simplified-${width}`);
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  await click('.chat-heading-actions button:first-child');
  await wait("document.activeElement.id === 'capture-input'");
  await click('.chat-heading-actions button:first-child');
  await wait("document.querySelector('#chat-source').getClientRects().length");
  await type('#chat-source','需要取消的测试内容');
  await evaluate("window.interactionCheck.pause('extract_chat_events')");
  await click('.chat-import-zone .chat-primary');
  await wait("window.interactionCheck.pending('extract_chat_events') === 1");
  await click('.chat-extract-action');
  await wait("window.interactionCheck.cancelledChatRequests.length === 1 && !document.querySelector('.chat-import-zone .chat-primary')?.disabled");
  await evaluate("window.interactionCheck.release('extract_chat_events')");
  assert.equal(await evaluate("document.querySelector('#chat-source').value"), '需要取消的测试内容');
  assert.equal(await evaluate("document.querySelector('.chat-status').textContent"), '提取已取消。');
  check('Compact import page stacks without overflow, switches to quick capture and cancels extraction without losing text');
  await type('#chat-source','https://example.org/notice');
  await click('.chat-import-zone .chat-primary');
  await wait("JSON.stringify(window.interactionCheck.chatInputs.at(-1)).includes('明天下午三点开会')");
  assert.equal(await evaluate("JSON.stringify(window.interactionCheck.chatInputs.at(-1)).includes('不得提取')"),false);
  check('Public link fixture contributes visible article text to extraction');
  await wait("!document.querySelector('.chat-import-zone .chat-primary').disabled");
  await click('.chat-back');
  await evaluate("sessionStorage.setItem('chat-check-cloud-model', '1')");
  await click('.import-button');
  await wait("document.querySelector('.chat-import-zone .chat-primary')");
  await type('#chat-source','2026年12月8日15:00在K317召开云端联调会议。');
  const cloudFixture = { events: [{ kind:'event', title:'云端联调会议', source:'2026年12月8日15:00在K317召开云端联调会议', date:'2026-12-08', time:'15:00', end:'', period:'', location:'K317', address:'', preparation:'' }] };
  await evaluate(`sessionStorage.setItem('chat-check-model-output', ${JSON.stringify(JSON.stringify(cloudFixture))})`);
  const beforeCloudImport = await saved();
  await wait("document.querySelector('.chat-model-select option[value=recommended]')");
  assert.equal(await evaluate("document.querySelector('.chat-model-select').value"), 'recommended');
  assert.equal(await evaluate("document.querySelector('.chat-model-select option:last-child').value"), 'local');
  await send('Emulation.setDeviceMetricsOverride', { width: 520, height: 800, deviceScaleFactor: 1, mobile: false });
  assert.ok(await evaluate("document.querySelector('.chat-import').scrollWidth <= document.querySelector('.chat-import').clientWidth + 1"));
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  const selectImportModel = value => evaluate(`(() => {
    const select = document.querySelector('.chat-model-select');
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await click('.chat-import-zone .chat-primary');
  await wait("window.interactionCheck.chatInputs.at(-1)?.model === 'recommended'");
  await wait("document.querySelector('.chat-import-preview input[aria-label=事项内容]')?.value.includes('云端联调会议') || document.querySelector('.chat-import-preview').textContent.includes('云端联调会议')");
  assert.match(await evaluate("document.querySelector('.chat-status').textContent"), /GLM-5\.3-Flash/);
  assert.deepEqual(await saved(), beforeCloudImport, 'cloud results wait for explicit confirmation');
  await click('.chat-reopen-source');
  await selectImportModel('deepseek-flash');
  await click('.chat-import-zone .chat-primary');
  await wait("window.interactionCheck.chatInputs.at(-1)?.model === 'deepseek-flash'");
  await click('.chat-reopen-source');
  await selectImportModel('local');
  await click('.chat-import-zone .chat-primary');
  await wait("!window.interactionCheck.chatInputs.at(-1)?.model");
  await click('.chat-reopen-source');
  await click('.chat-heading-actions button:first-child');
  await type('#capture-input','原有的文字草稿');
  await startCaptureVoice();
  await capturePointer();
  await wait("document.querySelector('#capture-input').value.includes('云端联调会议')");
  await wait("document.querySelector('.capture-ai-preview .chat-preview-title input[type=text]')?.value.includes('云端联调会议')");
  assert.match(await evaluate("JSON.parse(window.interactionCheck.chatInputs.at(-1).input).source"), /原有的文字草稿.*云端联调会议/s);
  assert.equal(await evaluate("window.interactionCheck.chatInputs.at(-1).sourceKind"), 'voice');
  assert.equal(await evaluate("window.interactionCheck.chatInputs.at(-1).model"), 'recommended');
  assert.equal(await evaluate("document.querySelector('#chat-source').value"), '2026年12月8日15:00在K317召开云端联调会议。');
  assert.deepEqual(await saved(), beforeCloudImport, 'voice import waits for explicit confirmation');
  await startCaptureVoice();
  await click('.chat-voice-cancel');
  await wait("window.interactionCheck.voiceActions.at(-1)?.discard === true");
  await startCaptureVoice();
  const hiddenVoiceRequest = await evaluate("window.interactionCheck.voiceActions.at(-1).requestId");
  await click('.chat-heading-actions button:first-child');
  await wait(`window.interactionCheck.voiceActions.at(-1)?.discard === true &&
    window.interactionCheck.voiceActions.at(-1)?.requestId === ${JSON.stringify(hiddenVoiceRequest)}`);
  await click('.chat-heading-actions button:first-child');
  check('Windows dictation feeds the recommended model inside quick recording, and leaving quick recording cancels the microphone');
  await click('.chat-back');
  await evaluate("sessionStorage.setItem('chat-check-deepseek-voice', '1')");
  await click('.import-button');
  await click('.chat-heading-actions button:first-child');
  await wait("document.querySelector('.capture-panel select[aria-label=语音转写方式]')?.value === 'deepseek'");
  await type('#capture-input','DeepSeek 转写前的草稿');
  await startCaptureVoice();
  await delay(550);
  assert.equal(await evaluate('window.interactionCheck.voiceUploads.length'),0,'audio upload starts only after finishing');
  await capturePointer();
  await wait("window.interactionCheck.voiceUploads.at(-1)?.wav && window.interactionCheck.voiceUploads.at(-1)?.samples > 0");
  await wait("JSON.parse(window.interactionCheck.chatInputs.at(-1).input).source.includes('DeepSeek 转写前的草稿')");
  await wait("document.querySelector('.capture-ai-preview input[type=text]')?.value.includes('云端联调会议')");
  assert.deepEqual(await saved(),beforeCloudImport,'DeepSeek voice results wait for confirmation');
  await startCaptureVoice();
  await click('.chat-voice-cancel');
  await wait("document.querySelector('.capture-voice-status').textContent.includes('录音已取消')");
  assert.equal(await evaluate('window.interactionCheck.voiceUploads.length'),1,'cancelled audio is not sent');
  await evaluate("sessionStorage.removeItem('chat-check-cloud-model'); sessionStorage.removeItem('chat-check-model-output'); sessionStorage.removeItem('chat-check-deepseek-voice')");
  check('DeepSeek uses a valid WAV from the synthetic microphone and automatically fills the preview');
  check('Configured cloud extraction routes to GLM, preserves confirmation, and can switch to the local model');
  await regression('unreadable links do not block a mixed image and text import or its conflicts', async () => {
    await click('.chat-back');
    await evaluate("sessionStorage.setItem('chat-check-cloud-model', '1')");
    await click('.import-button');
    await wait("document.querySelector('.chat-model-select').value === 'recommended'");
    const visualResult = { events:[
      {kind:'event',title:'图中活动',date:'2026-12-12',time:'14:00',end:'15:00',location:'西厅'},
      {kind:'event',title:'文字排期',date:'2026-12-12',time:'14:00',end:'15:00',location:'东厅'},
    ] };
    await evaluate(`(async () => {
      sessionStorage.setItem('chat-check-model-output', ${JSON.stringify(JSON.stringify(visualResult))});
      const canvas = document.createElement('canvas'); canvas.width=294; canvas.height=51;
      const ctx=canvas.getContext('2d'); ctx.fillStyle='#2e2e2e'; ctx.fillRect(0,0,294,51);
      ctx.fillStyle='#eee'; ctx.font='21px Microsoft YaHei'; ctx.fillText('初稿ddl 11月16日晚十二点',16,39);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve));
      const file=new File([blob],'schedule.png',{type:'image/png'});
      const transfer=new DataTransfer(); transfer.items.add(file);
      document.querySelector('#chat-source').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer}));
    })()`);
    const before = await saved();
    const start = await evaluate('window.interactionCheck.chatInputs.length');
    await type('#chat-source','12月12日14:00到15:00在东厅文字排期，材料 https://example.org/private。仍然保留这句。\nhttps://example.org/private\nhttps://example.org/sign-in\nhttps://example.org/notice');
    await wait("!document.querySelector('.chat-import-zone .chat-primary')?.disabled");
    await evaluate("window.interactionCheck.pause('extract_chat_events')");
    await click('.chat-import-zone .chat-primary');
    await wait("document.querySelector('.chat-link-notice')?.textContent.includes('无法打开链接') && window.interactionCheck.pending('extract_chat_events') === 1");
    const request = await evaluate('JSON.parse(window.interactionCheck.chatInputs.at(-1).input)');
    assert.equal(request.images.length,1);
    assert.match(request.source,/东厅文字排期.*仍然保留这句/s);
    assert.match(request.source,/明天下午三点开会/);
    assert.doesNotMatch(request.source,/example\.org\/(?:private|sign-in)|请登录/);
    assert.equal(await evaluate("window.interactionCheck.scheduleLinks.filter(url=>url.endsWith('/private')).length"),1);
    await wait("!document.querySelector('.chat-link-notice')");
    await evaluate("window.interactionCheck.release('extract_chat_events')");
    await wait("document.querySelectorAll('.chat-preview-title').length === 2 && document.querySelectorAll('.chat-schedule-conflicts[data-confirmed=true]').length === 2");
    assert.equal(await evaluate('window.interactionCheck.chatInputs.length'), start+1);
    await evaluate("document.querySelectorAll('.chat-preview-title input[type=checkbox]')[1].click()");
    await wait("!document.querySelector('.chat-schedule-conflicts')");
    await click('.chat-reopen-source');
    await type('#chat-source','');
    await evaluate("sessionStorage.setItem('chat-check-vision-failure','1'); sessionStorage.setItem('chat-check-model-output','{\"events\":[]}')");
    await click('.chat-import-zone .chat-primary');
    await wait("document.querySelector('.chat-clock-input')?.value === '00:00' && document.querySelector('.chat-status').textContent.includes('本地千问')");
    assert.equal(await evaluate('window.interactionCheck.chatInputs.length'), start+3);
    assert.equal(await evaluate("window.interactionCheck.chatInputs.at(-1).model === undefined && !JSON.parse(window.interactionCheck.chatInputs.at(-1).input).images"),true);
    assert.deepEqual(await saved(),before);
    await evaluate("sessionStorage.removeItem('chat-check-cloud-model'); sessionStorage.removeItem('chat-check-vision-failure'); sessionStorage.removeItem('chat-check-model-output')");
  });
  await regression('DOCX, PDF, TXT and long pasted text produce calendar entries with dates, hours and venues', async () => {
    await wait("!document.querySelector('.chat-import-zone .chat-primary').disabled");
    await click('.chat-back');
    await click('.import-button');
    const entries = [
      { kind:'event', title:'复盘会议', source:'2026年12月3日16:30在会议室A举行复盘会议', time:'16:30', location:'会议室A' },
      { kind:'event', title:'工作汇报', source:'2026年12月6日14:30在三楼会议室开展工作汇报', time:'14:30', location:'三楼会议室' },
      { kind:'event', title:'Review', source:'Review at Lab 5 on 2026-12-04 16:00', time:'16:00', location:'Lab 5' },
      { kind:'deadline', title:'提交情况报告', source:'提交情况报告截止:2026年12月7日' },
    ];
    await evaluate(`sessionStorage.setItem('chat-check-document-events', ${JSON.stringify(JSON.stringify(entries))})`);
    const docx = zipSync({'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+entries[1].source+'</w:t></w:r></w:p></w:body></w:document>')});
    const stream = 'BT /F1 12 Tf 30 700 Td ('+entries[2].source+') Tj ET';
    const pdfObjects = [
      '<</Type /Catalog /Pages 2 0 R>>', '<</Type /Pages /Kids [3 0 R] /Count 1>>',
      '<</Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources <</Font <</F1 4 0 R>>>> /Contents 5 0 R>>',
      '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>',
      '<</Length '+stream.length+'>>\nstream\n'+stream+'\nendstream',
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = pdfObjects.map((object, index) => {
      const offset = pdf.length;
      pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
      return String(offset).padStart(10, '0')+' 00000 n \n';
    });
    const xref = pdf.length;
    pdf += 'xref\n0 6\n0000000000 65535 f \n'+offsets.join('')+'trailer <</Size 6 /Root 1 0 R>>\nstartxref\n'+xref+'\n%%EOF\n';
    const documents = [
      {name:'安排.docx', data:Buffer.from(docx).toString('base64')},
      {name:'review.pdf', data:Buffer.from(pdf).toString('base64')},
      {name:'通知.txt', data:Buffer.from(entries[3].source).toString('base64')},
    ];
    await evaluate(`(() => {
      const input = document.querySelector('.chat-import-zone input[accept*=".docx"]');
      const transfer = new DataTransfer();
      for (const file of ${JSON.stringify(documents)}) transfer.items.add(new File([Uint8Array.from(atob(file.data), c => c.charCodeAt(0))], file.name));
      input.files = transfer.files; input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await type('#chat-source', ('不包含日程的说明。'.repeat(40)+'\n').repeat(40)+entries[0].source);
    const before=await saved();
    await click('.chat-import-zone .chat-primary');
    await wait("document.querySelectorAll('.chat-preview-title').length===4");
    assert.ok(await evaluate("document.querySelector('.chat-import-preview').textContent.includes('截止日期')"));
    assert.match(await evaluate("document.querySelector('.chat-preview-meta').textContent"), /2026-12-03 · 16:30 · 日程/);
    assert.equal(await evaluate("document.querySelector('.chat-row-options').open"), false);
    await screenshot('import-simplified-preview');
    await evaluate("document.querySelector('.chat-row-options summary').click()");
    assert.equal(await evaluate("document.querySelector('.chat-row-options').open"), true);
    assert.deepEqual(await saved(),before,'file extraction is preview only');
    await click('.chat-preview-actions .chat-primary');
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.some(event=>event.text.includes('提交情况报告（截止）'))");
    const added=(await saved()).agenda.events.slice(before.agenda.events.length);
    assert.deepEqual(added.map(event=>[event.date,event.startTime,event.text]), [
      ['2026-12-03','16:30','复盘会议 · 地点 会议室A'], ['2026-12-06','14:30','工作汇报 · 地点 三楼会议室'],
      ['2026-12-04','16:00','Review · 地点 Lab 5'], ['2026-12-07',undefined,'提交情况报告（截止）'],
    ]);
    assert.ok(added[1].sourceText.includes('安排.docx'));
    assert.ok(added[2].sourceText.includes('review.pdf'));
    await evaluate("sessionStorage.removeItem('chat-check-document-events')");
  });

  await regression('Import preview lists the conflict date, time and full-width description on three lines', async () => {
    const previous = await saved();
    const date = '2026-12-09';
    const stamp = '2026-12-06T00:00:00.000Z';
    const events = [
      { id: 'conflict-event', date, period: 'afternoon', startTime: '14:45', endTime: '15:15', text: '已有项目例会，需同步工程进度和验收安排', completed: false, createdAt: stamp, updatedAt: stamp },
      { id: 'non-conflict-event', date, period: 'afternoon', startTime: '16:00', endTime: '17:00', text: '紧邻其他项目安排', completed: false, createdAt: stamp, updatedAt: stamp }];
    const seed = { ...previous, agenda: { ...previous.agenda, events }, dailyMemoSchedules: { ...previous.dailyMemoSchedules, [date]: { mode: 'periods', hours: [15], notes: {} } } };
    const entry = { kind: 'event', title: '工作汇报', date, time: '15:00', end: '16:00', source: '2026年12月9日15:00–16:00工作汇报' };
    await evaluate(`sessionStorage.setItem('calendar-check-data', ${JSON.stringify(JSON.stringify(seed))}); sessionStorage.setItem('chat-check-model-output', ${JSON.stringify(JSON.stringify({events:[entry]}))})`);
    await send('Page.reload');
    await click('.import-button');
    await type('#chat-source',entry.source);
    await click('.chat-import-zone .chat-primary');
    await wait("document.querySelector('.chat-preview-title')");
    const conflictRow = '.chat-schedule-conflicts .chat-conflict-list > li';
    assert.deepEqual(await evaluate(`[...document.querySelector('${conflictRow}').children].map(cell=>cell.textContent.trim())`),
      [date, '14:45–15:15', '已有项目例会，需同步工程进度和验收安排']);
    assert.equal(await evaluate("document.querySelector('.chat-row-options').open"),false);
    await evaluate("document.querySelector('.chat-row-options summary').click()");
    assert.equal(await evaluate("document.querySelector('.chat-layout-choice select').value"),'periods');
    for (const width of [1200, 760, 520]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
      assert.ok(await evaluate(`(() => {
        const fields = [...document.querySelectorAll('.chat-time-fields input')].map(input=>input.getBoundingClientRect());
        const view = document.querySelector('.chat-import');
        return fields.length === 2 && Math.abs(fields[0].top-fields[1].top)<1 && Math.abs(fields[0].height-fields[1].height)<1 && view.scrollWidth<=view.clientWidth+1;
      })()`));
      assert.ok(await evaluate(`(() => {
        const row=document.querySelector('${conflictRow}');
        const [date,time,text]=[...row.children].map(cell=>cell.getBoundingClientRect());
        return date.bottom<=time.top && time.bottom<=text.top && text.width>=row.clientWidth-1;
      })()`), 'date and time are stacked and the description spans the full card');
      await evaluate("document.querySelector('.chat-import-preview').scrollIntoView({block:'nearest'})");
      await screenshot(`import-conflict-lines-${width}`);
    }
    await type('.chat-preview-fields input[type=date]','2026-12-10');
    await wait("!document.querySelector('.chat-schedule-conflicts')");
    await type('.chat-preview-fields input[type=date]',date);
    await wait("document.querySelector('.chat-schedule-conflicts')");
    await click('.chat-preview-title input[type=checkbox]');
    await wait("!document.querySelector('.chat-schedule-conflicts')");
    assert.deepEqual(await saved(),seed);
    await evaluate(`sessionStorage.removeItem('chat-check-model-output'); sessionStorage.setItem('calendar-check-data', ${JSON.stringify(JSON.stringify(previous))})`);
  });

  await regression('Small windows use the original layout and resizing keeps the selected date', async () => {
    await send('Emulation.setDeviceMetricsOverride', { width: 720, height: 480, deviceScaleFactor: 1, mobile: false });
    await send('Page.reload');
    await wait("document.querySelector('.calendar-button')?.disabled===false && document.querySelector('.matrix')");
    const hasSize = (selector) => `Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`;
    const matrix = hasSize('.matrix'), dates = hasSize('.assistant-dates');
    assert.equal(await evaluate(dates), false, 'Date view is hidden in the small matrix window');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.quadrant')).borderTopWidth"), '0px', 'Small matrix uses the original quadrant styling');
    await click('.calendar-button');
    await wait(`${dates} && !${matrix}`);
    const selected = await evaluate("(()=>{const day=document.querySelector('.calendar-day:not(.is-today)');day.click();return day.dataset.date})()");
    await wait(`document.querySelector('[data-selected-date]').dataset.selectedDate===${JSON.stringify(selected)}`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
    await wait(`${dates} && ${matrix}`);
    await send('Emulation.setDeviceMetricsOverride', { width: 520, height: 360, deviceScaleFactor: 1, mobile: false });
    await wait(`${dates} && !${matrix}`);
    assert.equal(await evaluate("document.querySelector('[data-selected-date]').dataset.selectedDate"), selected);
    await click('.calendar-button');
    await wait(`${matrix} && !${dates}`);
    await evaluate("sessionStorage.setItem('window-check-maximized','1');window.dispatchEvent(new Event('resize'))");
    await wait(`${matrix} && ${dates}`);
    await evaluate("sessionStorage.removeItem('window-check-maximized');window.dispatchEvent(new Event('resize'))");
    await wait(`${matrix} && !${dates}`);
    const toggleFullscreen = () => evaluate("document.querySelector('.assistant-navigation button:last-child').click()");
    await toggleFullscreen();
    await wait(`${matrix} && ${dates}`);
    await toggleFullscreen();
    await wait(`${matrix} && !${dates}`);
  });
  await regression('Fullscreen month previews show real titles and period or clock labels', async () => {
    const previous = await saved();
    const date = today.slice(0, 7) + '-16';
    const nextDate = today.slice(0, 7) + '-17';
    const stamp = date + 'T00:00:00.000Z';
    const event = (id, period, text, times = {}) => ({
      id, date, period, text, completed: false, createdAt: stamp, updatedAt: stamp, ...times,
    });
    const seed = { ...previous, agenda: { events: [
      event('preview-afternoon', 'afternoon', '联系供应商'),
      event('preview-meeting', 'afternoon', '项目评审', { startTime: '14:00', endTime: '15:30' }),
      event('preview-evening', 'evening', '写复盘'),
      { ...event('preview-night', 'evening', '夜间值班', { startTime: '23:00', endTime: '01:00' }), date: nextDate },
    ], batches: [], receipts: [] },
    dailyMemos: { [nextDate]: { morning: '检查进度', afternoon: '', evening: '', updatedAt: stamp } },
    dailyMemoSchedules: {} };
    await evaluate(`sessionStorage.setItem('calendar-check-data', ${JSON.stringify(JSON.stringify(seed))})`);
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
      await send('Page.reload');
      const day = `.calendar-day[data-date="${date}"]`;
      await wait(`document.querySelector('${day}') && document.querySelector('.calendar-button')?.disabled===false`);
      assert.equal(await evaluate("document.querySelectorAll('.calendar-day-preview').length"), 0);
      const toggleFullscreen = () => click('.assistant-navigation button:last-child');
      await toggleFullscreen();
      await wait("document.querySelector('.assistant-navigation button:last-child').textContent==='退出全屏'");
      const items = await evaluate(`[...document.querySelectorAll('${day} .calendar-day-preview')].map(item=>
        [item.querySelector('.calendar-preview-time').textContent, item.querySelector('.calendar-preview-title').textContent])`);
      assert.deepEqual(items, [['14:00–15:30', '项目评审'], ['下午', '联系供应…']]);
      assert.equal(await evaluate(`[...document.querySelectorAll('${day} .calendar-day-preview')].at(-1).title`), '下午 联系供应商');
      assert.equal(await evaluate(`document.querySelector('${day} .calendar-preview-more')?.textContent`), '+1 项');
      assert.equal(await evaluate(`document.querySelector('.calendar-day[data-date="${nextDate}"] .calendar-day-preview:nth-last-child(1)').textContent`), '早上检查进度');
      const continuation = today.slice(0, 7) + '-18';
      assert.equal(await evaluate(`document.querySelector('.calendar-day[data-date="${continuation}"] .calendar-day-preview').textContent`), '00:00–01:00夜间值班');
      assert.ok(await evaluate(`(() => {
        const day = document.querySelector('${day}');
        const number = day.firstElementChild.getBoundingClientRect();
        const item = day.querySelector('.calendar-day-preview').getBoundingClientRect();
        const panel = document.querySelector('.calendar-panel');
        const matrix = document.querySelector('.matrix');
        const emptyDay = document.querySelector('.calendar-day:not(:has(.calendar-day-preview))');
        return item.top >= number.bottom && panel.scrollWidth <= panel.clientWidth + 1 &&
          matrix.offsetWidth >= panel.offsetWidth && emptyDay.offsetHeight <= 30;
      })()`));
      await screenshot('fullscreen-calendar-month-preview');
      await click(day);
      await wait(`document.querySelector('.daily-memos').dataset.selectedDate==='${date}' && document.querySelector('[data-agenda-id=preview-evening]')`);
      await toggleFullscreen();
      await wait("document.querySelector('.assistant-navigation button:last-child').textContent==='全屏'");
      assert.equal(await evaluate("document.querySelectorAll('.calendar-day-preview').length"), 0);
      await evaluate("sessionStorage.setItem('window-check-maximized','1');window.dispatchEvent(new Event('resize'))");
      await wait(`document.querySelector('${day} .calendar-day-preview')`);
    } finally {
      await evaluate(`sessionStorage.removeItem('window-check-fullscreen'); sessionStorage.removeItem('window-check-maximized'); sessionStorage.setItem('calendar-check-data', ${JSON.stringify(JSON.stringify(previous))})`);
    }
  });
  await regression('Split home, bidirectional pointer drag, reader back and report round trip', async () => {
    const issue = { publicationId:'board-fixture', date:today, edition:1,
      text:'# 测试刊期\n\n## 评审事项\n\n评审会在 K317，今天下午三点核对整合流程。' };
    const priorDate = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 12)).toISOString().slice(0, 10);
    const earlier = [
      { publicationId:'prior-edition-2', date:priorDate, edition:2, text:'# 上月日报第二期\n\n## 第二期目录\n\n第二版正文' },
      { publicationId:'prior-edition-1', date:priorDate, edition:1,
        text:'# 上月日报第一期\n\n' + '导读段落。\n'.repeat(40) + '\n## 第一版目录\n\n第一版正文\n' + '正文段落。\n'.repeat(40) },
    ];
    await evaluate(`sessionStorage.setItem('reader-check-issues', ${JSON.stringify(JSON.stringify([issue, ...earlier]))})`);
    await send('Page.reload');
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 950, deviceScaleFactor: 1, mobile: false });
    await wait("document.querySelector('.calendar-button')?.disabled===false && document.querySelector('.assistant-columns .matrix')");
    const layout = await evaluate(`(() => {
      const left=document.querySelector('.matrix').getBoundingClientRect();
      const right=document.querySelector('.assistant-dates').getBoundingClientRect();
      return left.width>0 && right.width>0 && left.right<=right.left && left.top===right.top;
    })()`);
    assert.ok(layout, 'Matrix and date are the two visible columns');
    const pointerDrag = async (from, to) => {
      const box = async (expr) => evaluate(`(() => { const el=${expr}; el.scrollIntoView({block:'nearest'}); const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
      const a=await box(from), b=await box(to);
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:a.x,y:a.y,button:'left',buttons:1,clickCount:1});
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:b.x,y:b.y,button:'left',buttons:1});
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:b.x,y:b.y,button:'left',clickCount:1});
    };
    const chosen=(await saved()).tasks.find(item => item.text === '新增无日期待办');
    assert.ok(chosen);
    await pointerDrag(`document.querySelector('[data-task-id="${chosen.id}"] .drag-handle')`, "document.querySelector('.calendar-day.is-today')");
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.events.some(e=>e.taskId===${JSON.stringify(chosen.id)})`);
    await wait("[...document.querySelectorAll('.agenda-item, .planner-event')].some(e=>e.textContent.includes('新增无日期待办'))");
    await pointerDrag("[...document.querySelectorAll('.agenda-item, .planner-event')].find(e=>e.textContent.includes('新增无日期待办')).querySelector('.board-event-handle')", "document.querySelector('[data-quadrant=urgent-not-important] h2')");
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(t=>t.id===${JSON.stringify(chosen.id)} && t.quadrant==='urgent-not-important')`);
    assert.equal((await saved()).tasks.filter(task=>task.text===chosen.text).length,1);
    await click('.assistant-reading-entry');
    await wait("document.querySelector('.reader-body')?.textContent.includes('K317')");
    assert.ok(await evaluate(`(() => {
      const side=document.querySelector('.reader-sidebar'), body=document.querySelector('.reader-body');
      return side?.offsetWidth>0 && side.getBoundingClientRect().right<=body.getBoundingClientRect().left;
    })()`), 'The issue calendar and table of contents belong to the left of the article');
    await click('.reader-issue-calendar [aria-label="阅读室上个月"]');
    await click(`.reader-issue-calendar button[data-issue-date="${priorDate}"]`);
    await wait("document.querySelectorAll('.reader-editions button').length===2 && document.querySelector('.reader-body').textContent.includes('第二版正文')");
    await click('.reader-editions button[data-issue-id="prior-edition-1"]');
    await wait("document.querySelector('.reader-toc').textContent.includes('第一版目录') && document.querySelector('.reader-body').textContent.includes('第一版正文')");
    await click('.reader-toc button[data-jump-line="44"]');
    await wait(`(() => {
      const body = document.querySelector('.reader-body'), heading = document.querySelector('#reader-line-44');
      return body.scrollTop > 0 && Math.abs(heading.getBoundingClientRect().top - body.getBoundingClientRect().top) <= 2;
    })()`);
    const empty = priorDate.slice(0, 7)+'-13';
    await click(`.reader-issue-calendar button[data-issue-date="${empty}"]`);
    await wait("document.querySelector('.reader-empty')?.textContent.includes('当天暂无日报') && !document.querySelector('.reader-body')");
    await click('.reader-issue-calendar [aria-label="阅读室回到今天"]');
    await wait("document.querySelector('.reader-body')?.textContent.includes('K317')");
    await send('Emulation.setDeviceMetricsOverride', { width: 520, height: 360, deviceScaleFactor: 1, mobile: false });
    await wait("!document.querySelector('.reader-sidebar') && document.querySelector('select[aria-label=选择刊期]')?.value==='board-fixture'");
    await evaluate("document.querySelector('.assistant-navigation button:last-child').click()");
    await wait("document.querySelector('.reader-sidebar')?.offsetWidth>0 && document.querySelector('.reader-body')?.textContent.includes('K317')");
    await evaluate("document.querySelector('.assistant-navigation button:last-child').click()");
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 950, deviceScaleFactor: 1, mobile: false });
    await evaluate("(()=>{const p=[...document.querySelectorAll('.reader-body p')].find(p=>p.textContent.includes('K317'));const r=document.createRange();r.selectNodeContents(p);const s=window.getSelection();s.removeAllRanges();s.addRange(r);p.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));})()");
    await wait("document.querySelector('.reader-selection')?.textContent.includes('K317')");
    const press = async (selector, label) => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`);
    await press('.reader-selection button','查找选段');
    await wait("document.querySelector('.reader-find input').value.includes('K317')");
    await press('.reader-tools button','问本机模型');
    await type('[aria-label=阅读问题]','会议地点在哪里？');
    await press('.reader-ask button','提问');
    await wait("document.querySelector('.reader-answer')?.textContent.includes('K317')");
    assert.ok(await evaluate("window.interactionCheck.readerQuestions.at(-1).context.includes('K317')"));
    await press('.reader-selection button','加入日报');
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).readingExcerpts?.some(e=>e.text.includes('K317'))");
    await press('.reader-selection button','安排');
    await wait("document.querySelector('#chat-source')?.value.includes('K317')");
    await click('.chat-back');
    await wait("!document.querySelector('.assistant-reader-panel').hidden");
    await key('Escape',27);
    await wait("!document.querySelector('.assistant-columns').hidden");
    await click('.assistant-reading-entry');
    await click('.assistant-reading-entry');
    await wait("!document.querySelector('.assistant-columns').hidden");
    await press('.assistant-navigation button','日报');
    await wait("document.querySelector('[aria-label=个人日报正文]')?.value.includes('K317')");
    await press('.assistant-day button','保存日报');
    await wait("Object.values(JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyReports??{}).some(t=>t.includes('K317'))");
  });
  await regression('Weekly Word document, follow-up conversation, automatic refresh and local profiles', async () => {
    const openWeek = () => evaluate("[...document.querySelectorAll('.assistant-navigation button')].find(button=>button.textContent==='每周整理').click()");
    await openWeek();
    await wait("document.querySelector('.weekly-review textarea')");
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).weeklyReviewProfileId");
    assert.equal(await evaluate('window.interactionCheck.weeklyReviewRequests.length'), 1, 'Opening weekly review starts analysis automatically');
    const first = await saved();
    assert.equal(await evaluate("[...document.querySelectorAll('.assistant-navigation button')].some(button=>button.textContent==='规划')"), false);
    const week = Object.keys(first.weeklyReviews)[0];
    const seed = data => evaluate(`sessionStorage.setItem('calendar-check-data', ${JSON.stringify(JSON.stringify(data))})`);
    const reloadWeek = async () => {
      await send('Page.reload');
      await wait("document.querySelector('.calendar-button')?.disabled===false && document.querySelector('.assistant-navigation')");
      await openWeek();
    };
    await seed({ ...first, weeklyReviews: { ...first.weeklyReviews, [week]: {
      ...first.weeklyReviews[week], fingerprint: undefined, source: '[x] 已完成项目复核\n[ ] 下周跟进',
    } } });
    await reloadWeek();
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).weeklyReviews[${JSON.stringify(week)}].fingerprint`);
    const review = await evaluate('window.interactionCheck.weeklyReviewRequests.at(-1)');
    assert.match(review.补充任务清单, /已完成项目复核/);
    assert.ok(!JSON.stringify(review).includes(first.weeklyReviewProfileId));
    const savedReview = await saved();
    assert.deepEqual(savedReview.tasks, first.tasks);
    assert.deepEqual(savedReview.agenda, first.agenda);
    await reloadWeek();
    await wait("document.querySelector('.weekly-report h4')?.textContent==='任务完成'");
    assert.equal(await evaluate("document.querySelector('.weekly-review').textContent.includes('本周记录')"), false);
    assert.equal(await evaluate("/[#*]/.test(document.querySelector('.weekly-report').textContent)"), false);
    const ask = async question => {
      await type('[aria-label="向 AI 提问"]', question);
      await click('.weekly-conversation button[type=submit]');
    };
    await ask('这周完成了什么？');
    await wait("document.querySelector('.weekly-answer h4')?.textContent==='建议'");
    await ask('结合上一条，下一步是什么？');
    await wait("document.querySelectorAll('.weekly-answer').length===2");
    const chat = await evaluate('window.interactionCheck.weeklyConversationRequests.at(-1)');
    assert.equal(chat.history[0].question, '这周完成了什么？');
    assert.match(chat.report, /核对进度/);
    assert.match(JSON.parse(chat.context).补充任务清单, /已完成项目复核/);
    assert.ok(!JSON.stringify(chat).includes(first.weeklyReviewProfileId));
    assert.equal(await evaluate('window.interactionCheck.weeklyReviewRequests.length'), 0, 'Unchanged review uses the saved result');
    const downloads = join(profile, 'weekly-downloads');
    await mkdir(downloads);
    await send('Browser.setDownloadBehavior', { behavior:'allow', downloadPath:downloads });
    await click('.weekly-download');
    let downloaded;
    for (let attempt = 0; attempt < 60 && !downloaded; attempt++) {
      downloaded = await readFile(join(downloads, `本周复盘-${week}.docx`)).catch(() => undefined);
      if (!downloaded) await delay(100);
    }
    assert.ok(downloaded, 'Downloaded editable .docx');
    assert.match(strFromU8(unzipSync(downloaded)['word/document.xml']), /核对进度/);
    await screenshot('weekly-review-acceptance');
    const priorDay = new Date(Date.parse(week + 'T12:00:00Z') - 7 * 86400000).toISOString().slice(0, 10);
    const task = (id, text, day) => {
      const stamp = day+'T10:00:00+08:00';
      return { id, text, quadrant:'important-not-urgent', completed:true, createdAt:stamp, completedAt:stamp, updatedAt:stamp };
    };
    const fresh = { ...savedReview, weeklyReviews:undefined, weeklyReviewProfileId:undefined,
      tasks:[task('b-current','乙用户本周完成',today)], completedTasks:[{
        id:'b-history', task:task('b-previous','乙用户历史完成',priorDay), archivedAt:priorDay+'T12:00:00+08:00', archivedDate:priorDay,
      }], agenda:undefined,
    };
    await seed(fresh);
    await reloadWeek();
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).weeklyReviewProfileId");
    const second = await saved();
    const context = await evaluate('window.interactionCheck.weeklyReviewRequests.at(-1)');
    assert.notEqual(second.weeklyReviewProfileId, first.weeklyReviewProfileId);
    assert.match(context.本周完成明细[0].title, /乙用户本周完成/);
    assert.ok(context.近四周本机记录.some(row=>row.已完成任务===1));
    assert.equal(context.补充任务清单,'');
    assert.equal(await evaluate("document.querySelector('.weekly-completions li')?.textContent.includes('乙用户本周完成')"), true);
    await seed({ ...second, tasks:[...second.tasks, task('b-new','乙用户新增完成',today)] });
    await reloadWeek();
    await wait("window.interactionCheck.weeklyReviewRequests.length===1");
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).weeklyReviews[${JSON.stringify(week)}].fingerprint!==${JSON.stringify(second.weeklyReviews[week].fingerprint)}`);
    assert.ok((await evaluate('window.interactionCheck.weeklyReviewRequests.at(-1)')).本周完成明细.some(item=>item.title==='乙用户新增完成'));
  });
  const unexpected=errors.filter(e=>!e.includes('Simulated')&&!e.includes('写入失败')&&!e.includes('日程批次保存失败')&&!e.includes('快速记录保存失败'));
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(failures,[],'browser product regressions');
  console.log('Expanded isolated capture/planner browser acceptance: OK. HTML5 drag/composition/File were simulated; model IPC was a fixture; no real user data, Explorer or OCR tested.');
} finally {
  socket?.close();browser.kill();await new Promise(resolve=>server.close(resolve));
}
