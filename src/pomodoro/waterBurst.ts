import './waterBurst.css';
import { WATER_TEXT,flightCount,flightPoint,makeFlight } from './waterFlight';

// The outer element moves horizontally at constant speed. The inner element
// decelerates on ascent and accelerates on descent: y=-4*h*t*(1-t).
// Both tracks are compositor transforms; no JS animation-frame loop.
export function mountWaterBurst(parent:HTMLElement,strip=false) {
  const box=document.createElement('div'); box.className='water-burst'+(strip?' is-strip':'');
  box.setAttribute('aria-hidden','true');box.inert=true;parent.append(box);
  const still=document.createElement('span');still.className='water-still';still.textContent=WATER_TEXT;box.append(still);
  const motion=matchMedia('(prefers-reduced-motion: reduce)');let stopped=false,epoch=0,last='';
  const pool:Animation[]=[];
  const clear=()=>{epoch++;for(const a of pool){a.onfinish=null;a.cancel()}pool.length=0;box.replaceChildren(still)};
  function draw(force=false) {
    if(stopped)return;
    const width=box.clientWidth,height=box.clientHeight,key=[width,height,motion.matches].join(':');
    if(!force&&key===last)return;last=key;clear();still.hidden=!motion.matches;
    if(motion.matches||!width||!height)return;
    const count=flightCount(width),stamp=epoch;
    for(let i=0;i<count;i++){
      const track=document.createElement('span'),word=document.createElement('span');
      track.className='water-flight';word.className='water-word';word.textContent=WATER_TEXT;track.append(word);box.append(track);
      const ww=word.offsetWidth,wh=word.offsetHeight;
      const launch=(initial:boolean)=>{
        if(stopped||epoch!==stamp)return;
        const f=makeFlight(width,height-wh,ww),p0=flightPoint(f,0),peak=flightPoint(f,.5),p1=flightPoint(f,1);
        const delay=initial?(i*.19+.04)*1000:120+Math.random()*420;
        const timing={duration:f.duration,delay,fill:'both' as const};
        const a=track.animate([{transform:'translateX('+p0.x+'px)'},{transform:'translateX('+p1.x+'px)'}],timing);
        const base=wh+2;
        const frame=(y:number,deg:number)=>'translateY('+(y+base)+'px) rotate('+deg+'deg)';
        const b=word.animate([{transform:frame(0,-f.tilt),easing:'cubic-bezier(.333333,.666667,.666667,1)'},{offset:.5,transform:frame(peak.y-base,0),easing:'cubic-bezier(.333333,0,.666667,.333333)'},{transform:frame(0,f.tilt)}],timing);
        pool[2*i]=a;pool[2*i+1]=b;b.onfinish=()=>{b.onfinish=null;a.cancel();b.cancel();launch(false)};
      };launch(true);
    }
  }
  const resize=new ResizeObserver(()=>draw());resize.observe(box);const change=()=>draw();motion.addEventListener('change',change);draw();
  return {restart:()=>draw(true),dispose:()=>{if(stopped)return;stopped=true;resize.disconnect();motion.removeEventListener('change',change);clear();box.remove()}};
}
