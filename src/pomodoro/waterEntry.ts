import {invoke} from '@tauri-apps/api/core';
import {mountWaterBurst} from './waterBurst';
const s=Number(new URLSearchParams(location.search).get('session'));
const root=document.getElementById('water-root')!,effect=mountWaterBurst(root,true);
if(root.querySelector('.water-word,.water-still:not([hidden])'))void invoke('desktop_water_ready',{session:s}).catch(()=>{});
const replay=()=>effect.restart();window.addEventListener('water-replay',replay);
window.addEventListener('pagehide',()=>{window.removeEventListener('water-replay',replay);effect.dispose()},{once:true});
