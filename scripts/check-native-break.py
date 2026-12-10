# Runs only a separately branded QA executable, on an unswitched Windows desktop, with synthetic data.
import asyncio,base64,ctypes as c,ctypes.wintypes as wt,json,os,pathlib,sys,time,uuid,socket,urllib.request
import psutil,websockets
root=pathlib.Path.cwd(); ident='com.focusmatrix.breakqa.hydration20261210'; binary=next((pathlib.Path(x).resolve() for x in sys.argv[1:] if x!='--no-ready'),root/'outputs/break-qa-preview.exe')
assert ident.encode() in binary.read_bytes(),'Expected QA binary, refusing production entry'
roam=pathlib.Path.home()/'AppData/Roaming'/ident;roam.mkdir(exist_ok=True)
cfg=roam/'focus-matrix.json'
if cfg.exists(): assert json.loads(cfg.read_text(encoding='utf8')).get('settings',{}).get('autostart')==False,'Not an isolated fixture'
else: cfg.write_text(json.dumps({'tasks':[],'dailyMemos':{},'settings':{'autostart':False,'desktopMode':False,'alwaysOnTop':False}}),encoding='utf8')
fixture=json.loads(cfg.read_text(encoding='utf8'));fixture['settings'].update({'theme':'warm-gray','fontSize':'large','density':'compact'});cfg.write_text(json.dumps(fixture),encoding='utf8')
token='FocusBreakQa'+uuid.uuid4().hex
u=c.WinDLL('user32',use_last_error=True);k=c.WinDLL('kernel32',use_last_error=True)
u.CreateDesktopW.argtypes=[wt.LPCWSTR,wt.LPCWSTR,c.c_void_p,wt.DWORD,wt.DWORD,c.c_void_p];u.CreateDesktopW.restype=wt.HANDLE
desk=u.CreateDesktopW(token,None,None,0,0x000F01FF,None);assert desk,c.get_last_error()
class SI(c.Structure):
 _fields_=[('cb',wt.DWORD),('lpReserved',wt.LPWSTR),('lpDesktop',wt.LPWSTR),('lpTitle',wt.LPWSTR),('dwX',wt.DWORD),('dwY',wt.DWORD),('dwXSize',wt.DWORD),('dwYSize',wt.DWORD),('dwXCountChars',wt.DWORD),('dwYCountChars',wt.DWORD),('dwFillAttribute',wt.DWORD),('dwFlags',wt.DWORD),('wShowWindow',wt.WORD),('cbReserved2',wt.WORD),('lpReserved2',c.c_void_p),('hStdInput',wt.HANDLE),('hStdOutput',wt.HANDLE),('hStdError',wt.HANDLE)]
class PI(c.Structure):
 _fields_=[('hProcess',wt.HANDLE),('hThread',wt.HANDLE),('dwProcessId',wt.DWORD),('dwThreadId',wt.DWORD)]
k.CreateProcessW.argtypes=[wt.LPCWSTR,wt.LPWSTR,c.c_void_p,c.c_void_p,wt.BOOL,wt.DWORD,c.c_void_p,wt.LPCWSTR,c.POINTER(SI),c.POINTER(PI)]
k.CloseHandle.argtypes=[wt.HANDLE];u.CloseDesktop.argtypes=[wt.HANDLE]
with socket.socket() as so:so.bind(('127.0.0.1',0));port=so.getsockname()[1]
os.environ['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']=f'--remote-debugging-port={port} --remote-debugging-address=127.0.0.1 --no-first-run --disable-background-networking --disable-gpu'
si=SI();si.cb=c.sizeof(SI);station=u.GetProcessWindowStation;station.restype=wt.HANDLE;buf=c.create_unicode_buffer(256);need=wt.DWORD();u.GetUserObjectInformationW.argtypes=[wt.HANDLE,c.c_int,c.c_void_p,wt.DWORD,c.POINTER(wt.DWORD)];assert u.GetUserObjectInformationW(station(),2,buf,c.sizeof(buf),c.byref(need));print('station',buf.value,flush=True);si.lpDesktop=buf.value+chr(92)+token;pi=PI()
ok=k.CreateProcessW(str(binary),None,None,None,False,0,None,str(root),c.byref(si),c.byref(pi));assert ok,c.get_last_error()
process=psutil.Process(pi.dwProcessId);print('QA process, separate desktop, pid',process.pid,flush=True)
def targets():
 try:return json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json/list',timeout=.7))
 except:return []
def owned():return [process]+process.children(recursive=True)
def mem():return [(x.pid,x.memory_info().private) for x in owned() if x.is_running()]
class Page:
 def __init__(self,ws):self.ws=ws;self.i=0
 async def cmd(self,method,params={}):
  self.i+=1;i=self.i;await self.ws.send(json.dumps({'id':i,'method':method,'params':params}))
  while True:
   m=json.loads(await asyncio.wait_for(self.ws.recv(),9))
   if m.get('id')==i: assert 'error' not in m,m;return m['result']
 async def ev(self,expr):
  m=await self.cmd('Runtime.evaluate',{'expression':expr,'returnByValue':True,'awaitPromise':True});assert 'exceptionDetails' not in m,str(m)[:400];return m.get('result',{}).get('value')
 async def wait(self,expr):
  for i in range(100):
   if await self.ev('Boolean('+expr+')'):return
   await asyncio.sleep(.1)
  raise RuntimeError(expr)
async def find(kind):
 for i in range(82):
  v=wt.DWORD();k.GetExitCodeProcess.argtypes=[wt.HANDLE,c.POINTER(wt.DWORD)];k.GetExitCodeProcess(pi.hProcess,c.byref(v));assert v.value==259,'private desktop process exit: '+hex(v.value)
  for t in targets():
   if t.get('type')=='page' and t['url'].startswith('http://tauri.localhost') and (('break.html?' in t['url'])==kind):
    return Page(await websockets.connect(t['webSocketDebuggerUrl'],max_size=2**24))
  await asyncio.sleep(.1)
 raise RuntimeError('QA WebView not available: '+str([t.get('url') for t in targets()]))
def visible_breaks(suffix='休息时间'):
 hits=[]; cb=c.WINFUNCTYPE(wt.BOOL,wt.HWND,wt.LPARAM)
 @cb
 def each(h,l):
  pid=wt.DWORD();u.GetWindowThreadProcessId(h,c.byref(pid))
  if pid.value==process.pid and u.IsWindowVisible(h):
   n=c.create_unicode_buffer(120);u.GetWindowTextW(h,n,120)
   if n.value.endswith(suffix):hits.append(h)
  return True
 u.EnumDesktopWindows.argtypes=[wt.HANDLE,cb,wt.LPARAM];u.EnumDesktopWindows(desk,each,0);return hits
async def visible():
 for _ in range(60):
  if visible_breaks():return
  await asyncio.sleep(.1)
 raise RuntimeError('QA native break never became visible')
async def gone():
 for i in range(155):
  if not visible_breaks() and not any('break.html?' in t.get('url','') for t in targets()):return
  await asyncio.sleep(.1)
 raise RuntimeError('native break WebView leaked after exit')
async def waterstrip():
 for i in range(60):
  for t in targets():
   if '/water.html?' in t.get('url',''):
    return Page(await websockets.connect(t['webSocketDebuggerUrl'],max_size=2**24))
  await asyncio.sleep(.1)
 raise RuntimeError('No ordinary water strip')
async def strip_gone():
 for i in range(145):
  if not any('/water.html?' in t.get('url','') for t in targets()) and not visible_breaks('喝水提示'):return
  await asyncio.sleep(.1)
 raise RuntimeError('Ordinary water view leaked')
async def check_flight(p):
 await p.wait("(()=>{const x=document.querySelectorAll('.water-word');return x.length>=3&&x.length<=8&&[...x].every(n=>n.textContent==='快喝水!快喝水!')})()")
 await p.wait("(()=>{const b=document.querySelector('.water-word').getBoundingClientRect();return b.top>0&&b.bottom<innerHeight})()")
 val="document.querySelector('.water-word').getBoundingClientRect().top"
 y=await p.ev(val);await asyncio.sleep(.14);assert abs(await p.ev(val)-y)>0.01
 assert await p.ev("getComputedStyle(document.querySelector('.water-burst')).pointerEvents")=='none'
async def media(p,mode):await p.cmd('Emulation.setEmulatedMedia',{'features':[{'name':'prefers-reduced-motion','value':mode}]})
async def frame_capture(p):
 from PIL import Image
 import io
 shot=root/'outputs'/'water-arc-fullscreen.png';gif=root/'outputs'/'water-arc-fullscreen.gif';frames=[];stamps=[]
 # Capture real QA WebView frames, not a mock or simulated trajectory.
 for i in range(23):
  t0=time.monotonic();stamps.append(t0)
  dat=base64.b64decode((await p.cmd('Page.captureScreenshot',{'format':'png'}))['data'])
  if i==5:shot.write_bytes(dat)
  im=Image.open(io.BytesIO(dat)).convert('RGB');im.thumbnail((860,520));frames.append(im)
  await asyncio.sleep(max(.001,.11-(time.monotonic()-t0)))
 frames[0].save(gif,save_all=True,append_images=frames[1:],duration=[max(40,int(1000*(b-a))) for a,b in zip(stamps,stamps[1:])]+[110],loop=0,optimize=False)
 print('Captured actual native view',gif,gif.stat().st_size,flush=True)
async def ordinary(a):
 await a.ev("document.querySelector('[data-preview-water]').click()");p=await waterstrip();await check_flight(p)
 await p.wait("getComputedStyle(document.body).backgroundColor==='rgba(0, 0, 0, 0)'")
 for i in range(40):
  hwnd=visible_breaks('喝水提示')
  if hwnd:break
  await asyncio.sleep(.1)
 assert len(hwnd)==1,'expected one native water strip'
 rect=wt.RECT();u.GetWindowRect(hwnd[0],c.byref(rect));style=u.GetWindowLongW(hwnd[0],-20)&0xffffffff
 print('strip HWND flags',hex(style),'rect',rect.left,rect.top,rect.right,rect.bottom,flush=True)
 assert style&0x20 and style&0x80000,'Window must provide Win32 transparent/layered click-through'
 assert u.GetForegroundWindow()!=hwnd[0] and not visible_breaks()
 assert (rect.bottom-rect.top)<(rect.right-rect.left)*.65
 await media(p,'reduce');await p.wait("document.querySelector('.water-still')?.hidden===false && document.querySelectorAll('.water-word').length===0 && document.querySelectorAll('button').length===0")
 await media(p,'no-preference');await check_flight(p)
 previous_target=next(t['id'] for t in targets() if '/water.html?' in t.get('url',''))
 await a.ev("document.querySelector('[data-preview-water]').click()");await check_flight(p)
 assert [t['id'] for t in targets() if '/water.html?' in t.get('url','')]==[previous_target], 'Repeated tap allocated another WebView'
 await p.ws.close()
 # Starting fullscreen while a desktop burst is live must promote to a single window.
 await a.ev("document.querySelector('.pomodoro-preview-break-btn').click()");full=await find(True);await visible();await strip_gone();await check_flight(full)
 await full.ev("document.querySelector('[data-break-exit]').click()");await full.ws.close();await gone()
 # Now a fresh short ordinary burst should disappear without any user action.
 await a.ev("document.querySelector('[data-preview-water]').click()");p=await waterstrip();await check_flight(p);await p.ws.close();await strip_gone()
 print('PASS ordinary native transparency/layering + bottom strip/visible text/movement/reduced/retrigger/expiry, no extra fullscreen overlay',flush=True)
async def main():
 a=await find(False);await a.wait("document.querySelector('button.pomodoro-trigger')&&!document.querySelector('button.pomodoro-trigger').disabled")
 print('private profile ready',flush=True)
 await a.ev("localStorage.setItem('focus-matrix:pomodoro-config:v1',JSON.stringify({workMinutes:1,shortBreakMinutes:1,soundEnabled:false,desktopNotify:false,breakScreenEnabled:true,breakStrictMode:true,drinkWaterPopup:true})); location.reload();")
 await asyncio.sleep(.7);await a.wait("document.querySelector('button.pomodoro-trigger')&&!document.querySelector('button.pomodoro-trigger').disabled")
 await a.ev("document.querySelector('.pomodoro-trigger').click()");await a.wait("document.querySelector('.pomodoro-icon-btn')")
 await a.ev("document.querySelector('.pomodoro-icon-btn').click()");await a.wait("document.querySelector('.pomodoro-preview-break-btn')")
 if '--no-ready' in sys.argv:
  base=json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json/version'))
  browser=await websockets.connect(base['webSocketDebuggerUrl'],max_size=2**24)
  await browser.send(json.dumps({'id':1,'method':'Target.setAutoAttach','params':{'autoAttach':True,'waitForDebuggerOnStart':True,'flatten':True,'filter':[{'type':'page','exclude':False}]}}))
  while True:
   x=json.loads(await asyncio.wait_for(browser.recv(),3))
   if x.get('id')==1:break
  existing={t.get('id') for t in targets()};await a.ev("document.querySelector('.pomodoro-preview-break-btn').click()")
  started=time.monotonic();seen=False
  while time.monotonic()-started<12:
   assert not visible_breaks(),'A native overlay became visible before the renderer was ready'
   try:
    x=json.loads(await asyncio.wait_for(browser.recv(),.15))
    if x.get('method')=='Target.attachedToTarget' and x['params'].get('waitingForDebugger') and x['params']['targetInfo']['targetId'] not in existing:seen=True
   except asyncio.TimeoutError:pass
  assert seen,'No new suspended renderer was observed; this run is inconclusive'
  await gone();await browser.close();await a.ws.close()
  print('PASS native startup fail-open: renderer paused before script; overlay never visible for 12s; test window destroyed',flush=True)
  return
 await ordinary(a)
 for attempt in (1,2):
  await a.ev("document.querySelector('.pomodoro-preview-break-btn').click()");b=await find(True);await b.wait("document.querySelector('[data-break-exit]')?.getBoundingClientRect().width>0&&document.querySelector('.break-clock')?.textContent.includes(':')")
  await visible();await b.wait("document.querySelector('.break-screen.theme-warm-gray.font-large.density-compact')!==null")
  await check_flight(b)
  if attempt==1:await frame_capture(b)
  await media(b,'reduce');await b.wait("document.querySelector('.water-still')?.hidden===false && document.querySelectorAll('.water-word').length===0");await media(b,'no-preference');await check_flight(b)
  await b.ev("document.querySelector('[data-water-check]').click()");await b.wait("document.querySelector('.water-burst')===null");await b.wait("document.querySelector('[data-water-check]')?.disabled===true")
  print('native preview',attempt,'before exit, private bytes',sum(s for _,s in mem()),flush=True)
  if attempt==1: await b.ev("document.querySelector('[data-break-exit]').click()")
  else:
   await b.ev("window.qaKey='none';window.addEventListener('keydown',e=>window.qaKey=e.key,true);true");await asyncio.sleep(.4);await b.cmd('Emulation.setFocusEmulationEnabled',{'enabled':True});await b.cmd('Input.dispatchKeyEvent',{'type':'rawKeyDown','key':'Escape','code':'Escape','windowsVirtualKeyCode':27})
  if attempt==2:
   await asyncio.sleep(.35)
   if any('break.html?' in t.get('url','') for t in targets()):
    try: print('isolated CDP key diagnostics',await b.ev("[window.qaKey,document.hasFocus(),document.activeElement?.outerHTML?.slice(0,130)]"),flush=True)
    except: pass
  await gone();await b.ws.close();print('preview overlays destroyed',flush=True)
 await a.ev("document.querySelector('.pomodoro-preview-break-btn').click()");f=await find(True);await visible();await f.cmd('Emulation.setScriptExecutionDisabled',{'value':True});await gone();await f.ws.close();print('PASS native watchdog: simulated frozen renderer dismissed automatically',flush=True)
 await a.ev("document.querySelector('.pomodoro-apply-btn').click()");await a.ev("document.querySelector('.pomodoro-primary-btn').click()")
 # Drive the actual deadline calculation in the isolated test webview, not a synthetic IPC open.
 await asyncio.sleep(.6);await a.ev("window.originalNow=Date.now;Date.now=()=>window.originalNow()+61000")
 b=await find(True);await b.wait("document.querySelector('#break-kind')?.textContent==='短休息'");await a.ev("Date.now=window.originalNow;true")
 await visible();await asyncio.sleep(.4);await b.cmd('Emulation.setFocusEmulationEnabled',{'enabled':True});await b.cmd('Input.dispatchKeyEvent',{'type':'rawKeyDown','key':'Escape','code':'Escape','windowsVirtualKeyCode':27});await gone();await a.wait("!!document.querySelector('.pomodoro-primary-btn') && document.querySelector('.pomodoro-primary-btn').disabled===false")
 await b.ws.close()
 # Actual work deadline with fullscreen disabled must route to the desktop strip.
 await a.ev("localStorage.setItem('focus-matrix:pomodoro-config:v1',JSON.stringify({workMinutes:1,shortBreakMinutes:1,soundEnabled:false,desktopNotify:false,breakScreenEnabled:false,drinkWaterPopup:true}));location.reload()")
 await asyncio.sleep(.7);await a.wait("document.querySelector('button.pomodoro-trigger')&&!document.querySelector('button.pomodoro-trigger').disabled")
 await a.ev("document.querySelector('.pomodoro-trigger').click()");await a.wait("document.querySelector('.pomodoro-primary-btn')")
 await a.ev("document.querySelector('.pomodoro-primary-btn').click()");await asyncio.sleep(.6);await a.ev("window.orig=Date.now;Date.now=()=>window.orig()+61000")
 p=await waterstrip();await check_flight(p);assert not visible_breaks();await a.ev("Date.now=window.orig;true");await p.ws.close();await strip_gone()
 await a.ws.close();print('PASS native user trigger -> strict water -> button/Esc -> destroy, repeat + actual elapsed Pomodoro',flush=True)
try:asyncio.run(main())
finally:
 try:allp=owned()
 except:allp=[]
 for p in reversed(allp):
  try:p.terminate()
  except psutil.Error:pass
 psutil.wait_procs(allp,timeout=4)
 for h in [pi.hThread,pi.hProcess]:k.CloseHandle(h)
 u.CloseDesktop(desk)
