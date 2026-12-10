import { useLayoutEffect, useRef } from 'react';
import { mountBreakView, parseBreakScreenParams, type BreakScreenOptions } from './breakView';
export { parseBreakScreenParams, type BreakScreenOptions } from './breakView';
export function BreakScreen({options}:{options?:BreakScreenOptions}){
  const host=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const settings=options??parseBreakScreenParams(window.location.search);
    return mountBreakView(host.current!, settings, action=>settings.onAction?.(action));
  },[options]);
  return <div ref={host}/>;
}
