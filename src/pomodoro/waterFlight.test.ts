import { describe,expect,it } from 'vitest';
import { flightPoint,flightCount,makeFlight,WATER_TEXT } from './waterFlight';
describe('water words on the desktop baseline',()=>{
  it('uses the exact requested phrase',()=>expect(WATER_TEXT).toBe('快喝水!快喝水!'));
  it('launches and lands at the bottom with a symmetric parabolic height',()=>{
    const f={start:10,end:810,height:140};
    for(const [t,x,y] of [[0,10,0],[.25,210,-105],[.5,410,-140],[.75,610,-105],[1,810,0]]) expect(flightPoint(f,t)).toEqual({x,y});
  });
  it('chooses independent left/right endpoints and varied heights',()=>{
    let n=0;const a=makeFlight(920,240,120,()=>[.9,.1,.6,.3,.2][n++%5]);
    expect(a.start).toBeGreaterThan(a.end); expect(a.height).toBeGreaterThan(50);expect(a.height).toBeLessThan(240);
  });
  it('caps reusable simultaneous flights, even on a huge display',()=>{expect(flightCount(320)).toBeGreaterThan(1);expect(flightCount(99999)).toBeLessThanOrEqual(8)});
});
