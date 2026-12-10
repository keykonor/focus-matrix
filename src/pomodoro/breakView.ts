import './breakScreen.css';
import {mountWaterBurst} from './waterBurst';
import { appearanceFromQuery, type BreakAppearance } from './breakAppearance';

export type BreakAction = 'done' | 'skip' | 'postpone' | 'close';
export interface BreakScreenOptions {
  durationSecs: number; phase: 'short-break' | 'long-break'; strict: boolean; drinkWater: boolean;
  appearance?:BreakAppearance; preview?: boolean; onAction?: (action: BreakAction) => void;
}
export function parseBreakScreenParams(search: string): BreakScreenOptions {
  const p = new URLSearchParams(search), raw = Number(p.get('duration') ?? 300);
  return { durationSecs: Number.isFinite(raw) ? Math.max(5,Math.min(7200,Math.round(raw))) : 300,
    phase:p.get('phase')==='long-break'?'long-break':'short-break',strict:p.get('strict')==='1',
    drinkWater:p.get('water')!=='0',preview:p.get('preview')==='1' };
}
// Both the inline fallback and native desktop entry mount exactly the same controls.
export function mountBreakView(host: HTMLElement, c: BreakScreenOptions, onAction: (a: BreakAction)=>void) {
  const caption=c.preview?'休息预览':c.phase==='long-break'?'长休息':'短休息';
  host.innerHTML = `<section class="break-screen" role="dialog" aria-modal="true" aria-labelledby="break-title">
    <header class="break-topbar"><span class="break-brand"><svg class="break-brand-mark" width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <rect x="2" y="2" width="7" height="7" rx="2" fill="#2f6f55" />
          <rect x="11" y="2" width="7" height="7" rx="2" fill="#c94f3d" />
          <rect x="2" y="11" width="7" height="7" rx="2" fill="#526d88" />
          <rect x="11" y="11" width="7" height="7" rx="2" fill="#b97622" />
        </svg><strong>知序</strong><i></i><span>专注模式</span></span><button type="button" class="break-exit" data-break-exit>退出全屏 <kbd>Esc</kbd></button></header>
    <main class="break-card"><span class="break-badge" id="break-kind"></span>
      <div class="break-water-cue" data-water-cue aria-hidden="true"><svg viewBox="0 0 56 56" width="54" height="54" fill="none"><path d="M12 10h32l-3 32q-1 6-7 6H22q-7 0-7-6z" fill="#f6fbf7" stroke="#54816b" stroke-width="2.4"/><path class="break-water-level" d="M15 28q6-5 13 0t14-1l-2 15q0 4-6 4H22q-5 0-6-4z" fill="#94cbbc"/><path d="M19 16h4" stroke="#a6c8b3" stroke-width="3" stroke-linecap="round"/></svg></div><div class="break-breath" data-breath aria-hidden="true"><span></span></div><h1 id="break-title"></h1><p class="break-tip">把视线移到远处，放松一下肩膀。</p>
      <output class="break-clock" aria-label="剩余休息时间" aria-live="off"></output><progress class="break-progress" aria-label="休息进度" value="0" max="1"></progress>
      <div class="break-actions"><button type="button" class="break-btn break-btn-primary" data-water-check>💧 我喝水了</button>
        <button type="button" class="break-btn" data-break-postpone>推迟 2 分钟</button>
        <button type="button" class="break-btn" data-break-done>完成休息</button></div>
      <button type="button" class="break-water-replay" data-water-replay>再看一次喝水提醒</button> <button type="button" class="break-water-replay" data-playful>逗逗水滴</button><span class="break-pal" data-pal hidden aria-hidden="true">◕‿◕</span><p class="break-water-status" role="status" data-water-status></p>
    </main></section>`;
  const query = <T extends HTMLElement=HTMLElement>(selector:string) => host.querySelector<T>(selector)!;
  const look=c.appearance??appearanceFromQuery(new URLSearchParams(location.search));
  query('.break-screen').classList.add('theme-'+look.theme,'font-'+look.font,'density-'+look.density);
  query('#break-kind').textContent=caption;
  query('#break-title').textContent=c.drinkWater?'休息一下，喝口水':'休息一下';
  const exit=query<HTMLButtonElement>('[data-break-exit]'), water=query<HTMLButtonElement>('[data-water-check]'), postpone=query('[data-break-postpone]'), done=query('[data-break-done]'), clock=query('.break-clock');
  query('[data-water-status]').textContent=c.drinkWater?'喝一口水，再点「我喝水了」记录本次休息。':'';
  const cue=query('[data-water-cue]'),replay=query('[data-water-replay]');
  query('[data-breath]').hidden=c.drinkWater;
  if(!c.drinkWater)query('.break-tip').textContent='看着光圈慢慢呼吸，也可以把目光移到远处。';
  const pal=query('[data-pal]');let playTimer=0;query('[data-playful]').onclick=()=>{pal.hidden=false;pal.getAnimations().forEach(a=>{a.cancel();a.play()});window.clearTimeout(playTimer);playTimer=window.setTimeout(()=>{pal.hidden=true},2200)};cue.hidden=replay.hidden=water.hidden=!c.drinkWater;
  const burst=c.drinkWater?mountWaterBurst(query('.break-screen')):null;
  replay.onclick=()=>{burst?.restart();cue.getAnimations({subtree:true}).forEach(a=>{a.cancel();a.play()})}; postpone.hidden=!!c.preview||c.strict;done.hidden=!!c.preview||c.strict;
  let used=false;const end=Date.now()+c.durationSecs*1000;
  const finish=(a:BreakAction)=>{if(used)return;used=true;burst?.dispose();window.clearInterval(timer);onAction(a)};
  const tick=()=>{const seconds=Math.max(0,Math.ceil((end-Date.now())/1000));clock.textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');query<HTMLProgressElement>('.break-progress').value=Math.max(0,1-seconds/c.durationSecs);if(!seconds) finish(c.preview?'close':'done')};
  // The UI only displays whole seconds; do not wake and rerender it five times per second.
  const timer=window.setInterval(tick,1000);tick();
  const dismiss=()=>finish(c.preview?'close':'skip');
  exit.onclick=dismiss;postpone.onclick=()=>finish('postpone');done.onclick=()=>finish('done');
  water.onclick=()=>{burst?.dispose();water.disabled=true;replay.hidden=cue.hidden=true;water.textContent='✓ 已喝水';query('[data-water-status]').textContent='已喝水，可以继续休息。'};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'||((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='x')){e.preventDefault();e.stopPropagation();dismiss()}};
  const previousFocus=document.activeElement;
  window.addEventListener('keydown', key,true);exit.focus({preventScroll:true});
  return ()=>{used=true;burst?.dispose();window.clearTimeout(playTimer);window.clearInterval(timer);window.removeEventListener('keydown',key,true);host.replaceChildren();if(previousFocus instanceof HTMLElement && previousFocus.isConnected)previousFocus.focus({preventScroll:true})};
}
