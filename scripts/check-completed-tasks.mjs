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
const profile = await mkdtemp(join(process.cwd(), 'outputs', 'completed-browser-'));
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
const data = () => evaluate("JSON.parse(sessionStorage.getItem('calendar-check-data'))");
const task = (id, completed) => ({ id, text: `${id} 的完整内容\n第二行 ` + '超长任务自动换行。'.repeat(30), completed,
  quadrant: 'important-urgent', createdAt: '2026-10-16T08:00:00+08:00', updatedAt: '2026-10-16T20:00:00+08:00' });
const seed = { tasks: [task('已完成甲', true), task('未完成', false), task('已完成乙', true)],
  settings: { autostart: false, alwaysOnTop: false, desktopMode: false, opacity: 90, fontSize: 'large', showCompleted: true, closeBehavior: 'tray', calendarOpen: false },
  dailyDiaries: {},
  dailyMemos: { '2026-10-16': { morning: '必须保留的备忘录', afternoon: '', evening: '', updatedAt: '2026-10-16T08:00:00+08:00' } },
  taskDay: '2026-10-16', completedTasks: [{ id: 'previous-archive', task: task('原有仓库记录', true), archivedAt: '2026-10-15T08:00:00+08:00', archivedDate: '2026-10-15' }] };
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
  await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Shanghai' });
  await send('Emulation.setDeviceMetricsOverride', { width: 720, height: 480, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.origin === ${JSON.stringify(origin)}) {
    window.fixtureLoad = crypto.randomUUID();
    const next = sessionStorage.getItem('calendar-check-next-data');
    if (next) { sessionStorage.setItem('calendar-check-data', next); sessionStorage.removeItem('calendar-check-next-data'); }
    if (!sessionStorage.getItem('calendar-check-data')) sessionStorage.setItem('calendar-check-data', ${JSON.stringify(JSON.stringify(seed))});
    const RealDate = Date;
    window.setTestDay = (value, notify = true, ticking = false) => {
      sessionStorage.setItem('repository-clock', value);
      const time = RealDate.parse(value);
      const started = performance.now();
      const clock = () => time + (ticking ? performance.now() - started : 0);
      window.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [clock()])); } static now() { return clock(); } };
      if (notify) window.dispatchEvent(new Event('focus'));
    };
    window.setTestDay(sessionStorage.getItem('repository-clock') || '2026-10-16T23:58:00+08:00', false,
      sessionStorage.getItem('repository-clock-ticking') === '1');
  }` });
  const navigation = await send('Page.navigate', { url: `${origin}/calendar-preview.html` });
  assert.equal(navigation.errorText, undefined, 'Fixture navigation failed');
  await wait("document.querySelectorAll('.task-item').length === 3 && document.querySelector('.calendar-button')?.disabled === false");
  await delay(600);
  assert.equal((await data()).completedTasks.length, 1);
  console.log('same-day completions remain visible: OK');

  // Editing persists text even when the application reloads without Enter.
  const beforeTyping = await data();
  const editSelector = '.task-item[data-task-id="未完成"] textarea';
  await evaluate(`(() => { const field = document.querySelector(${JSON.stringify(editSelector)});
    field.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '回车提交的合成事项');
    field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await delay(750);
  assert.equal((await data()).tasks.find(task => task.id === '未完成').text, '回车提交的合成事项', 'task change must persist without Enter');
  await send('Page.reload');
  await wait(`document.querySelector(${JSON.stringify(editSelector)})?.value==='回车提交的合成事项'`);
  const localSaveCalls = () => evaluate('[window.interactionCheck.localCommitCalls, window.interactionCheck.historySaveCalls]');
  const idleCommits = await localSaveCalls();
  await delay(11_000); // Cross the existing background cloud sync interval.
  assert.deepEqual(await localSaveCalls(), idleCommits, 'idle cloud sync must not call local save');
  await evaluate(`document.querySelector(${JSON.stringify(editSelector)}).focus()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8 });
  await send('Input.insertText', { text: '\n第二行' });
  await evaluate(`document.querySelector(${JSON.stringify(editSelector)}).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))`);
  await delay(700);
  assert.equal(await evaluate("document.querySelectorAll('.task-item').length"), 3);
  const submittedText = await evaluate(`document.querySelector(${JSON.stringify(editSelector)}).value`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(task => task.text === ${JSON.stringify(submittedText)})`);
  await wait("document.querySelectorAll('.task-item').length === 4");
  assert.equal(await evaluate("document.querySelectorAll('.task-item').length"), 4, 'Enter did not add the next task');
  assert.deepEqual((await data()).dailyMemos, beforeTyping.dailyMemos);
  assert.deepEqual((await data()).settings, beforeTyping.settings);
  // Clean only this isolated fixture, leaving the original regression inputs.
  await evaluate(`sessionStorage.setItem('calendar-check-data', ${JSON.stringify(JSON.stringify(seed))}); sessionStorage.removeItem('content-check-history');`);
  await send('Page.reload');
  await wait("document.querySelectorAll('.task-item').length === 3 && document.querySelector('.calendar-button')?.disabled === false");
  console.log('task auto-save survives reload without Enter; Enter still adds the next task: OK');

  await evaluate("sessionStorage.setItem('history-check-store-fail', '1'); window.setTestDay('2026-10-17T00:02:00+08:00')");
  await wait("document.querySelector('.save-error')");
  assert.equal(await evaluate("document.querySelectorAll('.task-item').length"), 3);
  assert.equal((await data()).tasks.length, 3);
  assert.equal((await data()).completedTasks.length, 1);
  await evaluate("window.dispatchEvent(new Event('focus'))");
  await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).completedTasks.length === 3 && document.querySelectorAll('.task-item').length === 1");
  const archived = await data();
  assert.deepEqual(archived.tasks, [seed.tasks[1]]);
  assert.deepEqual(archived.completedTasks.slice(1).map(r => r.task), [seed.tasks[0], seed.tasks[2]]);
  assert.deepEqual(archived.dailyMemos, seed.dailyMemos);
  assert.deepEqual(archived.settings, seed.settings);
  assert.equal(await evaluate("document.querySelector('.save-error') === null"), true);
  console.log('midnight rollover, failed save keeps UI/data, retry preserves full records: OK');

  await send('Page.reload');
  await wait("document.querySelectorAll('.task-item').length === 1 && document.querySelector('.calendar-button')?.disabled === false");
  assert.deepEqual((await data()).completedTasks, archived.completedTasks);
  await evaluate("document.querySelector('.task-item input[type=checkbox]').click()");
  await delay(600);
  assert.equal((await data()).tasks[0].completed, true);
  assert.equal((await data()).completedTasks.length, 3);
  await evaluate("window.setTestDay('2026-10-18T00:01:00+08:00')");
  await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).completedTasks.length === 4 && document.querySelectorAll('.task-item').length === 0");
  console.log('restart without duplicates; newly checked task remains until its next day: OK');

  // Simulate a closed application across several days using isolated fixture data.
  await evaluate(`(() => { const data = JSON.parse(sessionStorage.getItem('calendar-check-data'));
    data.tasks = ${JSON.stringify([task('关机前已完成', true), task('关机前未完成', false)])};
    data.taskDay = '2026-10-18'; sessionStorage.setItem('calendar-check-data', JSON.stringify(data));
    sessionStorage.setItem('repository-clock', '2026-10-21T09:00:00+08:00'); })()`);
  await send('Page.reload');
  await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).completedTasks.length === 5 && document.querySelectorAll('.task-item').length === 1");
  assert.equal((await data()).tasks[0].id, '关机前未完成');
  await evaluate("document.querySelector('.settings-button').click()");
  await wait("document.querySelector('.records-button')");
  await evaluate("document.querySelector('.records-button').click()");
  await wait("document.querySelector('.records-tabs button:nth-child(2)')");
  await evaluate("document.querySelector('.records-tabs button:nth-child(2)').click()");
  await wait("document.querySelectorAll('.completed-record').length === 5");
  const typeSearch = async value => evaluate(`(() => { const field = document.querySelector('[aria-label="搜索已完成任务"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await typeSearch('已完成甲');
  await wait("document.querySelectorAll('.completed-record').length === 1");
  assert.equal(await evaluate("document.querySelector('.completed-record p').textContent"), seed.tasks[0].text);
  await typeSearch('');
  await wait("document.querySelectorAll('.completed-record').length === 5");
  await evaluate(`(() => { const field = document.querySelector('[type=date]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '2026-10-17');
    field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await wait("document.querySelectorAll('.completed-record').length === 2");
  await evaluate("document.querySelector('.completed-filters button').click()");
  await wait("document.querySelectorAll('.completed-record').length === 5");
  console.log('closed-day catch-up, local repository reload, search and date filter: OK');

  for (const [width, height] of [[520, 360], [720, 480], [1200, 760]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await delay(150);
    const issues = await evaluate(`(() => {
      const issues = [];
      if (document.documentElement.scrollWidth > innerWidth + 1 || document.documentElement.scrollHeight > innerHeight + 1) issues.push('page overflow');
      const start = document.querySelector('.title-start').getBoundingClientRect(), actions = document.querySelector('.title-actions').getBoundingClientRect();
      if ((start.right > actions.left && start.top < actions.bottom && actions.top < start.bottom) || actions.right > innerWidth) issues.push('toolbar overlap');
      for (const selector of ['.completed-modal', '.completed-list', '.completed-filters', '.completed-record p']) {
        for (const element of document.querySelectorAll(selector)) {
          const rect = element.getBoundingClientRect();
          if (element.scrollWidth > element.clientWidth + 1 || rect.left < 0 || rect.right > innerWidth + 1) issues.push(selector + ' overflow');
        }
      }
      return issues;
    })()`);
    assert.deepEqual(issues, [], `${width}x${height}`);
  }
  const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile('outputs/completed-tasks-check.png', Buffer.from(screenshot.data, 'base64'));
  assert.deepEqual(errors, []);
  console.log('large font, multiline content and 520/720/1200 layouts: OK');
  // Updating an application must restore exactly, even when its stored day is old.
  const updateSnapshot = { ...(await data()), taskDay: '2026-10-20',
    tasks: [task('更新前已完成', true), task('更新前待办', false)],
    futureState: { untouched: 'keep future state' } };
  updateSnapshot.settings.futureSetting = 'keep unknown setting';
  updateSnapshot.dailyMemos['2026-10-16'].futureMemo = 'keep unknown memo field';
  await evaluate(`sessionStorage.setItem('calendar-check-data', ${JSON.stringify(JSON.stringify(updateSnapshot))});
    sessionStorage.setItem('update-check-guard', '2026-10-21'); sessionStorage.setItem('update-check-nonce', 'test-update-nonce');`);
  await send('Page.reload');
  await wait("document.querySelector('.settings-button')?.disabled === false && sessionStorage.getItem('update-check-verified') === '1'");
  await delay(600);
  assert.deepEqual(await data(), updateSnapshot, 'Updating unexpectedly changed the saved full snapshot');
  await evaluate("window.dispatchEvent(new Event('focus'))");
  await delay(100);
  assert.deepEqual(await data(), updateSnapshot, 'Wake after update unexpectedly archived tasks');
  await evaluate("window.setTestDay('2026-10-22T00:01:00+08:00')");
  await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.length === 1");
  const nextDay = await data();
  assert.deepEqual(nextDay.settings, updateSnapshot.settings);
  assert.deepEqual(nextDay.dailyMemos, updateSnapshot.dailyMemos);
  assert.deepEqual(nextDay.futureState, updateSnapshot.futureState);
  assert.deepEqual(nextDay.tasks, [updateSnapshot.tasks[1]]);
  console.log('update restores exact full snapshot without rollover; next-day archive changes only its task: OK');

  // Let the isolated clock really cross midnight. Do not emit focus, visibility
  // or reload events to trigger the rollover after the page is ready.
  const midnightSeed = { ...seed, taskDay: '2026-10-24', tasks: seed.tasks.map(task => ({
    ...task, createdAt: '2026-10-24T08:00:00+08:00', updatedAt: '2026-10-24T20:00:00+08:00',
  })) };
  await evaluate(`sessionStorage.setItem('calendar-check-data', ${JSON.stringify(JSON.stringify(midnightSeed))});
    sessionStorage.setItem('repository-clock', '2026-10-24T23:59:58+08:00');
    sessionStorage.setItem('repository-clock-ticking', '1');
    sessionStorage.removeItem('update-check-guard'); sessionStorage.removeItem('update-check-nonce');`);
  await send('Page.reload');
  await wait("document.querySelector('.settings-button')?.disabled === false");
  assert.equal((await data()).tasks.length, 3);
  await evaluate(`window.midnightEvents = 0;
    window.addEventListener('focus', () => window.midnightEvents++);
    document.addEventListener('visibilitychange', () => window.midnightEvents++);`);
  const started = Date.now();
  await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.length === 1");
  assert.ok(Date.now() - started < 5000, 'Midnight rollover waited for the 30-second polling fallback');
  assert.equal(await evaluate('window.midnightEvents'), 0);
  const midnightResult = await data();
  assert.deepEqual(midnightResult.tasks, [midnightSeed.tasks[1]]);
  assert.equal(midnightResult.completedTasks.length, 3);
  assert.deepEqual(midnightResult.completedTasks.slice(1).map(record => record.task),
    [midnightSeed.tasks[0], midnightSeed.tasks[2]]);
  assert.deepEqual(midnightResult.dailyMemos, midnightSeed.dailyMemos);
  assert.deepEqual(midnightResult.settings, midnightSeed.settings);
  assert.deepEqual(errors, []);
  console.log('automatic midnight archive with no click, focus, visibility change or reopening: OK');

  // Real React components with only the native IPC boundary paused. These data
  // live in this browser profile, never the installed application's data path.
  const interactionFailures = [];
  const reloadInteraction = async (gates = [], settings = {}, seedData = {}) => {
    const previous = await evaluate('window.fixtureLoad');
    await evaluate(`sessionStorage.setItem('calendar-check-next-data', ${JSON.stringify(JSON.stringify({ ...seed, ...seedData, settings: { ...seed.settings, ...settings } }))});
      sessionStorage.setItem('interaction-check-gates', ${JSON.stringify(JSON.stringify(gates))});
      sessionStorage.setItem('repository-clock', '2026-10-16T12:00:00+08:00');
      sessionStorage.removeItem('repository-clock-ticking'); sessionStorage.removeItem('cloud-check-delivery');
      sessionStorage.removeItem('update-check-quit'); sessionStorage.removeItem('update-check-guard');`);
    await send('Page.reload');
    await wait(`window.interactionCheck && window.fixtureLoad !== ${JSON.stringify(previous)}`);
    if (!gates.includes('read_local_data')) await wait("document.querySelector('.calendar-button')?.disabled === false");
  };
  const click = async selector => {
    const point = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  };
  const attemptInput = async (selector, text) => {
    await evaluate(`document.activeElement?.blur(); document.querySelector(${JSON.stringify(selector)})?.focus()`);
    await send('Input.insertText', { text });
  };
  const pressEnter = async () => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  };
  const submitTask = async () => {
    if (!await evaluate("document.activeElement?.matches('.task-text')")) return;
    await pressEnter();
    await evaluate('document.activeElement?.blur()');
    await delay(100);
  };
  const regression = async (name, run) => {
    try { await run(); console.log(`${name}: OK`); }
    catch (error) { interactionFailures.push(new Error(`${name}: ${error.message}`)); console.error(`${name}: FAILED: ${error.message}`); }
  };
  await regression('initial read protects edits, including failed loading', async () => {
    await reloadInteraction(['read_local_data']);
    await wait("window.interactionCheck.pending('read_local_data') > 0");
    await click('.add-task');
    assert.equal(await evaluate("document.querySelectorAll('.task-item').length"), 0, 'Startup accepted a task that loading would overwrite');
    // Synthetic events also exercise the synchronous callback guard.
    await evaluate("document.querySelector('.add-task').click()");
    assert.equal(await evaluate("document.querySelectorAll('.task-item').length"), 0);
    await evaluate("window.interactionCheck.release('read_local_data', true)");
    await wait("document.querySelector('.save-error')");
    await click('.add-task');
    assert.equal(await evaluate("document.querySelectorAll('.task-item').length"), 0, 'Read failure exposed edits that cannot be saved');
    await reloadInteraction(['read_local_data']);
    await wait("window.interactionCheck.pending('read_local_data') > 0");
    await evaluate("window.interactionCheck.release('read_local_data')");
    await wait("document.querySelector('.calendar-button')?.disabled === false");
    assert.deepEqual((await data()).tasks, seed.tasks);
  });
  await regression('cloud apply protects task input and unlocks after success/failure', async () => {
    for (const fail of [false, true]) {
      await reloadInteraction(); await delay(1800);
      const delivery = { requestId: 'isolated-delivery', sentContent: { tasks: seed.tasks, dailyMemos: seed.dailyMemos }, conflicts: 0,
        snapshot: { revision: 1, updatedAt: Date.now(), marks: {}, content: { tasks: seed.tasks.map(task => task.id === '未完成' ? { ...task, text: '云端合成修改' } : task), dailyMemos: seed.dailyMemos } } };
      await evaluate(`sessionStorage.setItem('cloud-check-delivery', ${JSON.stringify(JSON.stringify(delivery))}); window.interactionCheck.pause('commit_local_data'); document.querySelector('.settings-button').click()`);
      await wait("document.querySelector('.cloud-button')");
      await evaluate("document.querySelector('.cloud-button').click()");
      await wait("Array.from(document.querySelectorAll('.cloud-buttons button')).some(button => button.textContent === '立即同步' && !button.disabled)");
      await evaluate("Array.from(document.querySelectorAll('.cloud-buttons button')).find(button => button.textContent === '立即同步').click()");
      await wait("window.interactionCheck.pending('commit_local_data') > 0");
      const field = '.task-item[data-task-id="未完成"] textarea';
      await attemptInput(field, '不应被接收然后丢弃的输入');
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(field)})`), false, 'Cloud apply left task input editable');
      await evaluate(`window.interactionCheck.release('commit_local_data', ${fail})`);
      await wait("document.querySelector('.calendar-button')?.disabled === false");
      await evaluate("document.querySelector('[aria-label=\"关闭云端分享设置\"]').click()");
      await attemptInput(field, '事务后编辑');
      await submitTask();
      await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(task => task.text.includes('事务后编辑'))");
      assert.equal((await data()).tasks.find(task => task.id === '未完成').text.includes('不应被接收'), false);
    }
  });
  await regression('quit locks pending edits and repeated close events exit once', async () => {
    await reloadInteraction([], { closeBehavior: 'quit' }); await delay(1800);
    await evaluate("window.interactionCheck.pause('commit_local_data')");
    const field = '.task-item[data-task-id="未完成"] textarea';
    await attemptInput(field, '退出前已接受');
    await evaluate("window.interactionCheck.emit('tauri://close-requested'); window.interactionCheck.emit('focus-matrix://quit-requested')");
    await wait("window.interactionCheck.pending('commit_local_data') > 0");
    await attemptInput(field, '退出过程中不应接收');
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(field)})`), false, 'Quit left task input editable while saving an older snapshot');
    assert.equal(await evaluate('window.interactionCheck.quitCalls'), 0);
    await evaluate("window.interactionCheck.release('commit_local_data')");
    await wait('window.interactionCheck.quitCalls > 0'); await delay(100);
    assert.equal(await evaluate('window.interactionCheck.quitCalls'), 1, 'Repeated close requests caused multiple exits');
    assert.equal((await data()).tasks.find(task => task.id === '未完成').text.includes('退出前已接受'), true);
    assert.equal((await data()).tasks.find(task => task.id === '未完成').text.includes('退出过程中'), false);
  });
  await regression('a queued auto-save preserves edits typed during an in-flight write', async () => {
    await reloadInteraction(); await delay(1800);
    const field = '.task-item[data-task-id="未完成"] textarea';
    await evaluate("window.interactionCheck.pause('commit_local_data')");
    await attemptInput(field, '普通保存第一段');
    await pressEnter();
    await wait("window.interactionCheck.pending('commit_local_data') > 0");
    await attemptInput(field, '普通保存第二段');
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(field)})`), true);
    await evaluate("window.interactionCheck.release('commit_local_data')");
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(task => task.text.includes('普通保存第一段') && task.text.includes('普通保存第二段'))");
  });
  await regression('midnight transaction locks memos, settings and drag/drop; failure unlocks', async () => {
    for (const surface of ['tasks', 'memos', 'settings']) for (const fail of [false, true]) {
      await reloadInteraction([], { calendarOpen: surface === 'memos' }); await delay(600);
      if (surface === 'settings') await click('.settings-button');
      if (surface === 'settings') await wait("document.querySelector('.settings-list') && document.querySelector('.task-item')");
      const before = await data();
      // Focus-triggered rollover starts synchronously. Dispatching the attempts
      // in this same JS turn covers the gap before React commits a lock render.
      const during = await evaluate(`(() => {
        window.interactionCheck.pause('commit_local_data');
        window.setTestDay('2026-10-17T00:02:00+08:00');
        document.querySelector('.add-task')?.click();
        const item = document.querySelector('.task-item[data-task-id="未完成"] textarea');
        const memo = document.querySelector('.memo-text');
        const field = ${JSON.stringify(surface)} === 'memos' ? memo : item;
        field?.focus();
        document.querySelector('.settings-list input[type=checkbox]')?.click();
        const quadrant = document.querySelector('.quadrant-important-not-urgent');
        const transfer = new DataTransfer(); transfer.setData('text/task-id', '未完成');
        quadrant?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
        return { focused: !!field && document.activeElement === field, busy: document.querySelector('.app').getAttribute('aria-busy') };
      })()`);
      assert.equal(during.focused, false, `${surface}: synchronous lock left input focusable`);
      await wait("window.interactionCheck.pending('commit_local_data') > 0");
      await wait("document.querySelector('.app').getAttribute('aria-busy') === 'true'");
      const field = surface === 'memos' ? '.memo-text' : '.task-item[data-task-id="未完成"] textarea';
      await attemptInput(field, '独占事务期间不能接收');
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(field)})`), false);
      assert.deepEqual(await data(), before, 'An input or drop altered persisted content before the transaction committed');
      await evaluate(`window.interactionCheck.release('commit_local_data', ${fail})`);
      await wait("document.querySelector('.calendar-button')?.disabled === false");
      const after = await data();
      assert.deepEqual(after.settings, before.settings, 'Settings changed while locked');
      assert.deepEqual(after.dailyMemos, before.dailyMemos, 'Memo changed while locked');
      assert.equal(after.tasks.find(task => task.id === '未完成').quadrant, 'important-urgent');
      if (surface === 'settings') await click('[aria-label="关闭设置"]');
      await attemptInput(field, '独占事务后可继续');
      await submitTask();
      await wait("JSON.stringify(JSON.parse(sessionStorage.getItem('calendar-check-data'))).includes('独占事务后可继续')");
    }
  });
  await regression('failed quit retains edits and unlocks for retry', async () => {
    await reloadInteraction([], { closeBehavior: 'quit' }); await delay(600);
    const field = '.task-item[data-task-id="未完成"] textarea';
    await evaluate("window.interactionCheck.pause('commit_local_data')");
    await attemptInput(field, '退出失败也保留');
    await evaluate("window.interactionCheck.emit('focus-matrix://quit-requested')");
    await wait("window.interactionCheck.pending('commit_local_data') > 0");
    await evaluate("window.interactionCheck.release('commit_local_data', true)");
    await wait("document.querySelector('.calendar-button')?.disabled === false && document.querySelector('.save-error')");
    assert.equal(await evaluate('window.interactionCheck.quitCalls'), 0);
    await attemptInput(field, '失败后继续编辑');
    await evaluate("window.interactionCheck.emit('focus-matrix://quit-requested')");
    await wait('window.interactionCheck.quitCalls === 1');
    assert.equal((await data()).tasks.some(task => task.text.includes('退出失败也保留') && task.text.includes('失败后继续编辑')), true);
  });
  await regression('history restore locks pending writes and preserves current memos', async () => {
    for (const fail of [false, true]) {
      await reloadInteraction(); await delay(600);
      await attemptInput('.task-item[data-task-id="未完成"] textarea', '恢复前新内容');
      await submitTask();
      await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(task => task.text.includes('恢复前新内容'))");
      const before = await data();
      await click('.settings-button');
      await wait("document.querySelector('.records-button')");
      await evaluate("document.querySelector('.records-button').click()");
      await wait("document.querySelector('.history-version:not(:disabled)') && document.querySelector('.history-restore:not(:disabled)')");
      // Pick an actual saved version with the original task, rather than
      // asserting anything about the fake IPC/history implementation.
      const oldVersion = await evaluate("JSON.parse(sessionStorage.getItem('content-check-history')).reverse().find(version => version.content.tasks.some(task => task.id === '未完成' && !task.text.includes('恢复前新内容')))" );
      assert.ok(oldVersion, 'No pre-edit history version');
      // More explicit commits can push this real version beyond the first page.
      // Exercise the same "show older" control available to the user.
      while (!await evaluate(`Boolean(document.querySelector('[data-version-id="${oldVersion.id}"]'))`)) {
        assert.ok(await evaluate("Boolean(document.querySelector('.history-more'))"), 'Saved version missing from paged history');
        await evaluate("document.querySelector('.history-more').click()");
        await delay(50);
      }
      await evaluate(`document.querySelector('[data-version-id="${oldVersion.id}"]').click()`);
      await wait("document.querySelector('.history-restore:not(:disabled)') && !document.querySelector('.history-preview [aria-busy=true]')");
      await evaluate("document.querySelector('.history-restore').click(); window.interactionCheck.pause('commit_local_data')");
      await wait("document.querySelector('.history-confirm-button:not(:disabled)')");
      await evaluate("document.querySelector('.history-confirm-button').click()");
      await wait("window.interactionCheck.pending('commit_local_data') > 0");
      await attemptInput('.task-item[data-task-id="未完成"] textarea', '恢复中不能输入');
      assert.equal(await evaluate("document.activeElement?.matches('.task-text')"), false);
      await evaluate(`window.interactionCheck.release('commit_local_data', ${fail})`);
      await wait("document.querySelector('.calendar-button')?.disabled === false");
      assert.deepEqual((await data()).dailyMemos, before.dailyMemos);
      assert.deepEqual((await data()).tasks, fail ? before.tasks : oldVersion.content.tasks);
      await click('.history-close');
      await attemptInput('.task-item[data-task-id="未完成"] textarea', '恢复结束后继续');
      await submitTask();
      await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(task => task.text.includes('恢复结束后继续'))");
    }
  });
  await regression('update exit preserves the nonce protocol and locks before the read returns', async () => {
    await reloadInteraction(); await delay(600);
    await attemptInput('.task-item[data-task-id="未完成"] textarea', '更新前内容');
    const count = await evaluate("document.querySelectorAll('.task-item').length");
    await evaluate("sessionStorage.setItem('update-check-request', 'isolated-update-nonce'); window.interactionCheck.pause('read_update_request'); window.interactionCheck.emit('tauri://close-requested'); document.querySelector('.add-task').click()");
    await wait("window.interactionCheck.pending('read_update_request') > 0");
    assert.equal(await evaluate("document.querySelectorAll('.task-item').length"), count, 'Close accepted edits before the update-request read finished');
    assert.equal(await evaluate("document.querySelector('.app [inert]') !== null"), true);
    await evaluate("window.interactionCheck.release('read_update_request')");
    await wait('window.interactionCheck.quitCalls === 1');
    assert.equal(await evaluate("sessionStorage.getItem('update-check-ready')"), 'isolated-update-nonce');
    assert.equal((await data()).tasks.some(task => task.text.includes('更新前内容')), true);
    await evaluate("sessionStorage.removeItem('update-check-request'); sessionStorage.removeItem('update-check-ready')");
  });
  await regression('failed task save preserves the edit and manual save retries it', async () => {
    await reloadInteraction(); await delay(600);
    const before = await data();
    await attemptInput('.task-item[data-task-id="未完成"] textarea', '回车失败后保留的草稿');
    await evaluate("sessionStorage.setItem('history-check-store-fail', '1')");
    await pressEnter();
    await wait("document.querySelector('.save-error')");
    assert.deepEqual(await data(), before);
    assert.ok(await evaluate("document.querySelector('.task-item[data-task-id=\"未完成\"] textarea').value.includes('回车失败后保留的草稿')"));
    await evaluate("document.querySelector('.save-version-button').click()");
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(task => task.text.includes('回车失败后保留的草稿')) && document.querySelector('.save-error') === null");
    assert.equal(await evaluate("document.querySelector('.save-error') === null"), true);
  });
  await regression('pasted image and dropped link survive save and reload', async () => {
    await reloadInteraction(); await delay(600);
    const selector = '.task-item[data-task-id="未完成"]';
    await evaluate(`(() => { const row = document.querySelector(${JSON.stringify(selector)}); const field = row.querySelector('textarea');
      field.focus(); window.interactionCheck.pause('save_task_image');
      const transfer = new DataTransfer(); const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aK0AAAAASUVORK5CYII='), c=>c.charCodeAt(0)); transfer.items.add(new File([png], 'test.png', {type:'image/png'}));
      field.dispatchEvent(new ClipboardEvent('paste', { bubbles:true, cancelable:true, clipboardData:transfer })); })()`);
    await wait("window.interactionCheck.pending('save_task_image') > 0");
    await evaluate("window.interactionCheck.emit('tauri://close-requested')");
    await delay(200);
    assert.equal(await evaluate('window.interactionCheck.quitCalls'), 0, 'Closed while image was being saved');
    await evaluate("window.interactionCheck.release('save_task_image')");
    await wait(`${JSON.stringify(selector)} && document.querySelector(${JSON.stringify(selector + ' .task-image-preview')})`);
    await evaluate(`(() => { const row=document.querySelector(${JSON.stringify(selector)}); const transfer=new DataTransfer(); const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aK0AAAAASUVORK5CYII='), c=>c.charCodeAt(0)); transfer.items.add(new File([png], 'dragged.png', {type:'image/png'})); row.querySelector('.task-content').dispatchEvent(new DragEvent('drop', {bubbles:true,cancelable:true,dataTransfer:transfer})); })()`);
    await wait(`document.querySelectorAll(${JSON.stringify(selector + ' .task-image-preview')}).length === 2`);
    await evaluate(`(() => { const row=document.querySelector(${JSON.stringify(selector)}); const transfer=new DataTransfer(); transfer.setData('text/uri-list','https://example.com/page'); row.querySelector('.task-content').dispatchEvent(new DragEvent('drop', {bubbles:true,cancelable:true,dataTransfer:transfer})); })()`);
    await wait(`document.querySelector(${JSON.stringify(selector + ' textarea')})?.value.includes('https://example.com/page')`);
    assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(selector + ' .task-link')}).length`), 0, '链接下方不应再出现「打开链接」按钮');
    // 单击网址文字本身即可打开；拖选文字仍保留编辑能力。
    await evaluate(`(() => { const field=document.querySelector(${JSON.stringify(selector + ' textarea')}); field.focus();
      const at=field.value.indexOf('https://example.com/page'); field.setSelectionRange(at+8,at+8);
      field.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})); })()`);
    await wait("window.interactionCheck.linkOpens.includes('https://example.com/page')");
    await evaluate(`document.querySelector(${JSON.stringify(selector + ' textarea')}).focus()`);
    await pressEnter();
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).tasks.some(task => task.text.includes('[FocusMatrix图片:'))");
    await send('Page.reload'); await delay(1000);
    await wait(`document.querySelector(${JSON.stringify(selector + ' .task-image-preview')})`);
    assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(selector + ' .task-image-preview')}).length`), 2);
    assert.ok(await evaluate(`document.querySelector(${JSON.stringify(selector + ' textarea')})?.value.includes('https://example.com/page')`), '重载后网址文字应保留');
    assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(selector + ' .task-link')}).length`), 0, '重载后不应再出现「打开链接」按钮');
    await evaluate(`(() => { const field=document.querySelector(${JSON.stringify(selector + ' textarea')}); field.focus();
      const at=field.value.indexOf('https://example.com/page'); field.setSelectionRange(at+8,at+8);
      field.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})); })()`);
    await wait("window.interactionCheck.linkOpens.includes('https://example.com/page')");
    await evaluate(`document.querySelector(${JSON.stringify(selector + ' .task-image-preview')}).click()`);
    assert.equal(await evaluate("Boolean(document.querySelector('.image-overlay img'))"), true);
    await evaluate("document.querySelector('.image-overlay-close').click()");
  });
  await regression('daily diary autosaves by selected date and survives reload', async () => {
    await reloadInteraction(); await delay(600);
    await evaluate("document.querySelector('.calendar-button').click()");
    await wait("document.querySelector('.diary-text') && document.querySelector('.memo-save-hint .today-button')");
    const date = await evaluate("document.querySelector('.daily-memos').dataset.selectedDate");
    const diary = '合成日记\n第二行';
    await evaluate(`(() => { const field=document.querySelector('.diary-text'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(diary)}); field.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyDiaries?.[${JSON.stringify(date)}] === ${JSON.stringify(diary)}`);
    await evaluate("[...document.querySelectorAll('.calendar-day')].find(day => !day.classList.contains('outside-month') && day.getAttribute('aria-pressed') === 'false').click()");
    assert.equal(await evaluate("document.querySelector('.diary-text').value"), '');
    await evaluate("document.querySelector('.today-button').click()");
    assert.equal(await evaluate("document.querySelector('.diary-text').value"), diary);
    await send('Page.reload'); await delay(1000);
    await wait(`document.querySelector('.diary-text')?.value === ${JSON.stringify(diary)}`);
    assert.equal(await evaluate("document.querySelector('.daily-memos').dataset.selectedDate"), date);
    for (const [width,height] of [[520,360],[720,480],[1200,760]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor:1, mobile:false });
      await delay(150);
      assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth + 1 && document.querySelector('.calendar-panel').scrollWidth <= document.querySelector('.calendar-panel').clientWidth + 1 && document.querySelector('.diary-text').scrollWidth <= document.querySelector('.diary-text').clientWidth + 1"), true, 'Diary layout overflows');
    }
  });
  await regression('memo hours persist per day and switching layouts keeps notes', async () => {
    await reloadInteraction([], { calendarOpen: true });
    await wait("document.querySelector('[data-calendar-mode=hourly]')");
    const date = await evaluate("document.querySelector('.daily-memos').dataset.selectedDate");
    const openEditor = () => evaluate("(() => { const button = document.querySelector('[aria-controls=memo-schedule-editor]'); button.scrollIntoView({block:'nearest'}); button.click(); })()");
    const chooseMode = async mode => {
      await evaluate(`document.querySelector('[data-calendar-mode=${mode}]').click()`);
      await wait(`document.querySelector('[data-calendar-mode=${mode}]')?.getAttribute('aria-pressed') === 'true'`);
    };
    const apply = () => evaluate("document.querySelector('.memo-schedule-apply').click()");
    await chooseMode('hourly');
    await evaluate("document.querySelector('.planner-toggle-hours').click()");
    await wait("document.querySelectorAll('.memo-hour-9').length === 1");
    assert.equal(await evaluate("document.querySelectorAll('.memo-section[class*=\"memo-hour-\"]').length"), 24);
    await evaluate(`(() => {
      const field = document.querySelector('.memo-hour-9 textarea');
      field.scrollIntoView({ block: 'center' });
      const rect = field.getBoundingClientRect();
      window.interactionCheck.emit('focus-matrix://files-dropped', { id: 'memo-hour-file', x: rect.left + 10, y: rect.top + 10 });
    })()`);
    await wait("document.querySelector('.memo-hour-9 .document-open')?.textContent === '原生拖入.txt'");
    await evaluate(`(() => { const field=document.querySelector('[data-period="hour-9"]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'合成小时备忘'); field.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemoSchedules?.[${JSON.stringify(date)}]?.notes?.['9'] === '合成小时备忘'`);
    await chooseMode('periods');
    await wait("document.querySelector('[data-period=\"morning\"]') && !document.querySelector('[data-period=\"hour-9\"]')");
    await evaluate(`(() => {
      const field = document.querySelector('.memo-morning textarea');
      const transfer = new DataTransfer();
      const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aK0AAAAASUVORK5CYII='), c => c.charCodeAt(0));
      transfer.items.add(new File([png], 'memo.png', { type: 'image/png' }));
      field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
      const link = new DataTransfer();
      link.setData('text/uri-list', 'https://example.com/memo');
      field.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: link }));
    })()`);
    await wait("document.querySelector('.memo-morning .task-image-preview') && document.querySelector('.memo-morning textarea')?.value.includes('https://example.com/memo') && !document.querySelector('.memo-morning .task-link')");
    await chooseMode('hourly'); await openEditor();
    await wait("document.querySelectorAll('.memo-hour-options button').length === 24");
    await send('Emulation.setDeviceMetricsOverride', { width: 520, height: 360, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`(() => {
      const tools = document.querySelector('.memo-hour-tools').getBoundingClientRect();
      const hours = document.querySelector('.memo-hour-options').getBoundingClientRect();
      return tools.bottom <= hours.top && Math.abs(tools.right - hours.right) < 1 && hours.right <= innerWidth;
    })()`), true, 'Hour actions should fit above the grid, aligned right');
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 760, deviceScaleFactor: 1, mobile: false });
    await evaluate("document.querySelector('.memo-hour-tools button:last-child').click()");
    await wait("document.querySelectorAll('.memo-hour-options button[aria-pressed=true]').length === 0 && document.querySelector('.memo-schedule-apply').disabled");
    await evaluate("document.querySelector('.memo-hour-tools button:first-child').click()");
    await wait("document.querySelectorAll('.memo-hour-options button[aria-pressed=true]').length === 24 && !document.querySelector('.memo-schedule-apply').disabled");
    await evaluate("document.querySelector('.memo-hour-options button:nth-child(9)').click()");
    await wait("document.querySelector('.memo-hour-options button:nth-child(9)')?.getAttribute('aria-pressed') === 'false'");
    await apply();
    await wait("document.querySelector('[data-period=\"hour-9\"]')?.value === '合成小时备忘' && !document.querySelector('[data-period=\"hour-8\"]')");
    await wait(`JSON.parse(sessionStorage.getItem('calendar-check-data')).dailyMemoSchedules?.[${JSON.stringify(date)}]?.hours.length === 23`);
    await evaluate("[...document.querySelectorAll('.calendar-day')].find(day => !day.classList.contains('outside-month') && day.getAttribute('aria-pressed') === 'false').click()");
    await wait("document.querySelector('[data-period=\"morning\"]') && !document.querySelector('[data-period=\"hour-9\"]')");
    await evaluate("document.querySelector('.today-button').click()");
    await wait("document.querySelector('[data-period=\"hour-9\"]')?.value === '合成小时备忘'");
    await send('Page.reload'); await delay(1000);
    await wait("document.querySelector('[data-period=\"hour-9\"]')?.value === '合成小时备忘' && !document.querySelector('[data-period=\"hour-8\"]')");
    await wait("!document.querySelector('.memo-morning') && document.querySelector('.memo-hour-9 .document-open')");
    await evaluate("document.querySelector('.memo-hour-9 .document-open').click()");
    await chooseMode('periods');
    await wait("document.querySelector('.memo-morning .task-image-preview') && !document.querySelector('.memo-hour-9')");
    await evaluate(`(() => {
      const field=document.querySelector('.memo-morning textarea'); field.focus();
      const at=field.value.indexOf('https://example.com/memo'); field.setSelectionRange(at+8,at+8);
      field.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
      document.querySelector('.memo-morning .task-image-preview').click(); })()`);
    await wait("window.interactionCheck.documentOpens.includes('d'.repeat(64)+'.txt') && window.interactionCheck.linkOpens.includes('https://example.com/memo') && document.querySelector('.image-overlay')");
    await evaluate("document.querySelector('.image-overlay-close').click()");
    await evaluate("document.querySelector('.calendar-button').click()");
    await wait("document.querySelector('.matrix')");
  });
  await regression('chat import persists both time modes, skips duplicates and undoes only its latest batch after reload', async () => {
    const existingEvent = { id: 'existing-agenda', date: '2026-10-19', period: 'evening', text: '原有日程',
      completed: false, createdAt: '2026-10-16T04:00:00.000Z', updatedAt: '2026-10-16T04:00:00.000Z' };
    await reloadInteraction([], {}, { agenda: { events: [existingEvent], batches: [], receipts: [] } });
    const openImport = async () => {
      await wait("document.querySelector('.import-button')?.disabled === false");
      await evaluate("document.querySelector('.import-button').click()");
      await wait("document.querySelector('#chat-source')");
    };
    await openImport();
    const modelOutput = JSON.stringify({ events: [{ kind: 'deadline', title: '72 小时期限',
      date: '', preparation: '72 小时内完成。推理：根据聊天日期推算。' }] });
    await evaluate(`sessionStorage.setItem('chat-check-model-output', ${JSON.stringify(modelOutput)})`);
    const extract = async () => {
      await attemptInput('#chat-source', '2026/10/16 09:36 72小时内');
      await pressEnter();
      await wait("document.querySelector('.chat-preview-title input[type=text]')?.value === '72 小时内完成'");
    };
    await extract();
    assert.equal(await evaluate("document.querySelector('.chat-time-modes button[aria-pressed=true]').textContent"), '24 小时');
    assert.equal(await evaluate("document.querySelector('.chat-clock-input').value"), '09:36');
    await evaluate("document.querySelector('.chat-row-options summary').click()");
    await evaluate("document.querySelector('.chat-clock-input').focus(); document.querySelector('.chat-clock-input').select()");
    await send('Input.insertText', { text: '24:00' });
    await wait("document.querySelector('.chat-clock-input').getAttribute('aria-invalid') === 'true'");
    assert.equal(await evaluate("document.querySelector('.chat-preview-actions .chat-primary').disabled"), true);
    await evaluate("document.querySelector('.chat-clock-input').select()");
    await send('Input.insertText', { text: '09:36' });
    await wait("document.querySelector('.chat-preview-actions .chat-primary').disabled === false");
    await evaluate("document.querySelector('.chat-time-modes button').click()");
    await wait("document.querySelector('.chat-preview-fields select:has(option[value=morning])')");
    assert.equal(await evaluate("document.querySelector('.chat-preview-fields select:has(option[value=morning])').value"), 'morning');
    await evaluate("document.querySelectorAll('.chat-time-modes button')[1].click()");
    await wait("document.querySelector('.chat-clock-input')?.value === '09:36'");
    for (const width of [520, 720, 1200]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 620, deviceScaleFactor: 1, mobile: false });
      assert.equal(await evaluate("document.querySelector('.chat-import').scrollWidth <= document.querySelector('.chat-import').clientWidth + 1"), true);
    }
    await evaluate("document.querySelector('.chat-preview-actions .chat-primary').click()");
    const persisted = "JSON.parse(sessionStorage.getItem('calendar-check-data'))";
    await wait(`${persisted}.agenda.events.length === 2`);
    const hourly = await data();
    assert.equal(hourly.agenda.events[1].startTime, '09:36');
    assert.equal(hourly.agenda.events[1].deadline, true);
    assert.equal(hourly.dailyMemoSchedules['2026-10-19'].mode, 'hourly');
    await send('Page.reload');
    await openImport();
    await extract();
    await wait("document.querySelector('.chat-preview-title input[type=checkbox]')?.disabled === true");
    assert.equal(await evaluate("document.querySelector('.chat-preview-actions .chat-primary').disabled"), true);
    assert.deepEqual((await data()).agenda, hourly.agenda);
    await evaluate("document.querySelector('.chat-time-modes button').click()");
    await wait("document.querySelector('.chat-preview-fields select:has(option[value=morning])')?.value === 'morning'");
    assert.equal(await evaluate("document.querySelector('.chat-preview-title input[type=checkbox]').disabled"), true,
      'Changing layout alone must not bypass duplicate detection');
    await evaluate("document.querySelector('.chat-preview-title input[type=text]').focus(); document.querySelector('.chat-preview-title input[type=text]').select()");
    await send('Input.insertText', { text: '带纸质材料' });
    await wait("document.querySelector('.chat-layout-choice select')");
    assert.equal(await evaluate("document.querySelector('.chat-layout-choice select').value"), 'hourly');
    assert.equal(await evaluate("document.querySelector('.chat-preview-actions .chat-primary').disabled"), false);
    await evaluate(`(() => {
      const select = document.querySelector('.chat-layout-choice select');
      select.value = 'periods';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await wait("document.querySelector('.chat-preview-actions .chat-primary')?.disabled === false");
    await evaluate("document.querySelector('.chat-preview-actions .chat-primary').click()");
    await wait(`${persisted}.agenda.events.length === 3`);
    const periods = await data();
    assert.equal(periods.agenda.events[2].period, 'morning');
    assert.equal(periods.agenda.events[2].startTime, '09:36');
    assert.equal(periods.dailyMemoSchedules['2026-10-19'].mode, 'periods');
    await send('Page.reload');
    await wait("document.querySelector('[data-date=\"2026-10-19\"]')");
    await evaluate("document.querySelector('[data-date=\"2026-10-19\"]').click()");
    await wait("document.querySelector('.daily-memos')?.dataset.selectedDate === '2026-10-19'");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.agenda-item')].map(row => row.dataset.agendaId).sort()"),
      periods.agenda.events.filter(e => e.date === '2026-10-19').map(e => e.id).sort(), 'three-period view includes all appointments on that date');
    await openImport();
    await evaluate("document.querySelector('.chat-preview-actions .chat-quiet').click()");
    await wait(`${persisted}.agenda.batches[1]?.undoneAt && ${persisted}.agenda.events.length === 2`);
    const afterUndo = await data();
    assert.deepEqual(afterUndo.agenda.events, hourly.agenda.events);
    assert.deepEqual(afterUndo.dailyMemos, seed.dailyMemos);
    assert.deepEqual(afterUndo.tasks, seed.tasks);
    assert.deepEqual(afterUndo.completedTasks, seed.completedTasks);
  });
  await regression('Windows reminder IPC failure retries and a persisted receipt prevents repeats on reload', async () => {
    const event = { id: 'agenda-reminder', date: '2026-10-16', startTime: '13:00', period: 'afternoon',
      text: '合成提醒', remindMinutes: 60, completed: false, createdAt: '2026-10-16T04:00:00Z', updatedAt: '2026-10-16T04:00:00Z' };
    await reloadInteraction(['notify_agenda'], {}, { agenda: { events: [event], batches: [], receipts: [] } });
    await wait("window.interactionCheck.pending('notify_agenda') === 1");
    await evaluate("window.interactionCheck.release('notify_agenda', true)");
    await wait("document.body.textContent.includes('日程提醒发送失败')");
    assert.deepEqual((await data()).agenda.receipts, []);
    await evaluate("window.dispatchEvent(new Event('focus'))");
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda.receipts.length === 1");
    assert.equal(await evaluate('window.interactionCheck.notifications.length'), 2);
    await evaluate("sessionStorage.removeItem('interaction-check-gates')");
    await send('Page.reload');
    await wait("document.querySelector('.calendar-button')?.disabled === false");
    await evaluate("window.dispatchEvent(new Event('focus'))");
    assert.equal(await evaluate('window.interactionCheck.notifications.length'), 0);
    assert.equal((await data()).agenda.receipts.length, 1);
  });
  await regression('OCR previews a small dark deadline even when the model yields no events or is unavailable', async () => {
    await reloadInteraction();
    await evaluate("document.querySelector('.import-button').click()");
    await wait("document.querySelector('#chat-source')");
    await evaluate(`(async () => {
      const canvas = document.createElement('canvas'); canvas.width = 294; canvas.height = 51;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#2e2e2e'; ctx.fillRect(0,0,294,51);
      ctx.font = '21px Microsoft YaHei'; ctx.fillStyle = '#eeeeee'; ctx.fillText('初稿ddl 11月16日晚十二点', 16, 39);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'fixture.png', {type:'image/png'}));
      const input = document.querySelector('.chat-import-zone input[type=file]');
      input.files = transfer.files; input.dispatchEvent(new Event('change', {bubbles:true}));
      sessionStorage.setItem('chat-check-model-output', JSON.stringify({events:[]}));
    })()`);
    await wait("document.querySelector('.chat-import-zone .chat-primary')?.disabled === false");
    await evaluate("document.querySelector('.chat-import-zone .chat-primary').click()");
    await wait("window.interactionCheck.chatInputs.length > 0 || document.querySelector('.chat-status')?.dataset.busy === 'false'");
    const payload = await evaluate('window.interactionCheck.chatInputs[0]');
    assert.ok(payload, await evaluate("document.querySelector('.chat-status')?.textContent"));
    const ocr = JSON.parse(payload.input).source.replace(/\s+/g, '');
    assert.match(ocr, /初稿/i);
    assert.match(ocr, /11月16日/);
    await wait("document.querySelector('.chat-preview-fields input[type=date]')");
    assert.equal(await evaluate("document.querySelector('.chat-preview-fields input[type=date]').value"), '2026-11-17', `OCR: ${ocr}`);
    assert.equal(await evaluate("document.querySelector('.chat-clock-input').value"), '00:00');
    assert.equal(await evaluate("document.querySelector('.chat-preview-actions .chat-primary').disabled"), false);
    await evaluate("sessionStorage.removeItem('chat-check-model-output'); document.querySelector('.chat-import-zone .chat-primary').click()");
    await wait("document.querySelector('.chat-status')?.textContent.includes('模型暂不可用')");
    assert.equal(await evaluate("document.querySelector('.chat-preview-actions .chat-primary').disabled"), false);
    assert.match(await evaluate("document.querySelector('.chat-source-evidence p').textContent"), /初稿/);
  });
  await regression('an existing memo suppresses the empty agenda and import suggestions only need confirmation', async () => {
    await reloadInteraction([], { calendarOpen: true });
    await wait("document.querySelector('.memo-text')?.value.includes('必须保留')");
    assert.equal(await evaluate("document.querySelector('.agenda-empty') === null"), true);
    assert.equal(await evaluate("document.querySelector('.agenda-summary button')?.textContent"), '早上');
    await evaluate("document.querySelector('.agenda-summary button').click()");
    assert.equal(await evaluate("document.activeElement.dataset.period"), 'morning');
    await evaluate("document.querySelector('.import-button').click()");
    await wait("document.querySelector('#chat-source')");
    await evaluate("sessionStorage.setItem('chat-check-model-output', JSON.stringify({events:[{kind:'event', title:'小组讨论'}]}))");
    await attemptInput('#chat-source', '小组讨论，地点图书馆');
    await pressEnter();
    await wait("document.querySelector('.chat-preview-fields input[type=date]')?.value === '2026-10-16'");
    assert.equal(await evaluate("document.querySelector('.chat-preview-fields select:has(option[value=morning])').value"), 'afternoon');
    assert.equal(await evaluate("document.querySelector('.chat-preview-actions .chat-primary').disabled"), false);
    await evaluate("document.querySelector('.chat-preview-actions .chat-primary').click()");
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda?.events.length === 1");
    assert.deepEqual((await data()).dailyMemos, seed.dailyMemos);
  });
  await regression('one dated notice imports the meeting and dinner as separate timed items', async () => {
    await reloadInteraction();
    await evaluate("document.querySelector('.import-button').click()");
    await wait("document.querySelector('#chat-source')");
    const output = JSON.stringify({ events: [
      {kind: 'event', title: '换届选举', time: '15:15', end: '17:30', location: '华北陶瓷城'},
      {kind: 'event', title: '晚宴报名接龙', location: '华北陶瓷城', source: '如需参加晚宴，请下方接龙报名'},
    ] });
    await evaluate(`sessionStorage.setItem('chat-check-model-output', ${JSON.stringify(output)})`);
    await attemptInput('#chat-source', '换届选举\n日期：11月17日\n地点：华北陶瓷城\n时间：15:15—17:30\n晚宴：18:00，地点：日日鲜酒楼\n如需参加晚宴，请下方接龙报名。');
    await pressEnter();
    await wait("document.querySelectorAll('.chat-clock-input').length === 2");
    const inputs = selector => evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)}), input => input.value)`);
    assert.deepEqual(await inputs('.chat-preview-fields input[type=date]'), ['2026-11-17', '2026-11-17']);
    assert.deepEqual(await inputs('.chat-clock-input'), ['15:15', '18:00']);
    assert.deepEqual(await inputs('.chat-preview-fields input[type=time]'), ['17:30', '']);
    assert.match((await inputs('.chat-preview-title input[type=text]'))[1], /晚宴.*日日鲜酒楼/);
    await evaluate("document.querySelector('.chat-preview-actions .chat-primary').click()");
    await wait("JSON.parse(sessionStorage.getItem('calendar-check-data')).agenda?.events.length === 2");
    const items = (await data()).agenda.events;
    assert.deepEqual(items.map(({date, startTime, endTime}) => [date, startTime, endTime]),
      [['2026-11-17', '15:15', '17:30'], ['2026-11-17', '18:00', undefined]]);
  });
  await regression('import uses the current day after midnight and shares tomorrow across a spoken agenda', async () => {
    await reloadInteraction([], { calendarOpen:true }, { tasks:[] });
    await wait("document.querySelector('[data-date=\"2026-10-15\"]')");
    await evaluate("document.querySelector('[data-date=\"2026-10-15\"]').click()");
    await wait("document.querySelector('.daily-memos').dataset.selectedDate === '2026-10-15'");
    await evaluate("document.querySelector('.import-button').click()");
    await wait("document.querySelector('.chat-options input[type=date]')");
    const dateInput = "document.querySelector('.chat-options input[type=date]')";
    const initialReference = await evaluate(`${dateInput}.value`);
    await evaluate("window.setTestDay('2026-10-17T00:00:01+08:00')");
    await wait("document.querySelector('.calendar-day[data-date=\"2026-10-17\"][aria-current=date]')");
    await wait("document.querySelector('.calendar-button')?.disabled === false");
    const snapshot = await data();
    const modelOutput = { events:[
      {kind:'event',title:'取资料',source:'明天上午去取资料',date:'2026-10-16'},
      {kind:'event',title:'上英语课',source:'上英语课',date:'2026-10-15'},
      {kind:'event',title:'参加讲座',source:'晚上参加讲座',date:'2026-10-15'},
    ] };
    await evaluate(`sessionStorage.setItem('chat-check-model-output', ${JSON.stringify(JSON.stringify(modelOutput))})`);
    await attemptInput('#chat-source', '我明天上午去取资料，下午上英语课，晚上参加讲座');
    await pressEnter();
    await wait("document.querySelectorAll('.chat-preview-meta').length === 3");
    const readDates = () => evaluate("[...document.querySelectorAll('.chat-preview-fields input[type=date]')].map(input => input.value)");
    const payload = await evaluate("JSON.parse(window.interactionCheck.chatInputs.at(-1).input)");
    assert.deepEqual({ initialReference, requestReference:payload.reference, referenceTime:payload.referenceTime, dates:await readDates() }, {
      initialReference:'2026-10-16', requestReference:'2026-10-17', referenceTime:'00:00', dates:['2026-10-18','2026-10-18','2026-10-18'],
    });
    await evaluate(`(() => {
      const input = ${dateInput};
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '2026-10-20');
      input.dispatchEvent(new Event('input', {bubbles:true}));
      input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await evaluate("document.querySelector('.chat-import-zone .chat-primary').click()");
    await wait("document.querySelectorAll('.chat-preview-fields input[type=date]').length === 3 && !document.querySelector('.chat-import-zone .chat-primary').disabled");
    assert.deepEqual(await readDates(), ['2026-10-21','2026-10-21','2026-10-21']);
    assert.deepEqual(await data(), snapshot);
  });
  assert.deepEqual(errors, [], 'Browser exceptions or network failures');
  if (interactionFailures.length) throw new AggregateError(interactionFailures, 'Interaction preservation regressions failed');
} finally {
  if (socket?.readyState === WebSocket.OPEN) { await send('Browser.close').catch(() => {}); socket.close(); }
  browser.kill(); await new Promise(resolve => server.close(resolve));
}
