export const WATER_TEXT = '快喝水!快喝水!';
export function flightCount(width:number) { return Math.min(8,Math.max(3,Math.round(width/195))); }
export function makeFlight(width:number,height:number,wordWidth:number,random=Math.random) {
  const span=Math.max(0,width-wordWidth);
  return {start:random()*span,end:random()*span,height:(.40+.54*random())*height,
    duration:1700+1000*random(),tilt:12*(random()-.5)};
}
export function flightPoint(f:{start:number;end:number;height:number},t:number) {
  return {x:f.start+(f.end-f.start)*t,y:t<=0||t>=1?0:-4*f.height*t*(1-t)};
}
