import { invoke } from '@tauri-apps/api/core';
import { mountBreakView,parseBreakScreenParams } from './breakView';
const root=document.getElementById('break-root')!, search=location.search;
const session=Number(new URLSearchParams(search).get('session'));
const dispose=mountBreakView(root,parseBreakScreenParams(search),action=>{
  void invoke('close_break_screen',{action,session}).catch(()=>{window.close()});
});
const heartbeat=window.setInterval(()=>void invoke('break_screen_heartbeat',{session}).catch(()=>{}),2500);
window.addEventListener('pagehide',()=>{window.clearInterval(heartbeat);dispose()},{once:true});
// Native windows remain hidden unless real content and an enabled escape control are mounted.
const exit=root.querySelector<HTMLButtonElement>('[data-break-exit]');
if(exit && !exit.disabled && root.querySelector('.break-clock')?.textContent){
  void invoke('break_screen_ready',{session}).catch(()=>{ /* Native watchdog closes an unready window. */ });
}
