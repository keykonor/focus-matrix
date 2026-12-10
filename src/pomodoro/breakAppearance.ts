export interface BreakAppearance { theme:'classic'|'warm-gray'|'light';font:'small'|'medium'|'large';density:'compact'|'comfortable' }
export function appearanceFromClassList(classes:Iterable<string>):BreakAppearance {
  const c=new Set(classes);return {theme:c.has('theme-warm-gray')?'warm-gray':c.has('theme-light')?'light':'classic',font:c.has('font-large')?'large':c.has('font-small')?'small':'medium',density:c.has('density-compact')?'compact':'comfortable'};
}
export function appearanceFromQuery(q:URLSearchParams):BreakAppearance {
  return appearanceFromClassList(['theme-'+q.get('theme'),'font-'+q.get('font'),'density-'+q.get('density')]);
}
