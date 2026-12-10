import { describe, expect, it } from 'vitest';
import { appearanceFromClassList, appearanceFromQuery } from './breakAppearance';
describe('休息页沿用主应用的外观',()=>{
 it('只带入已知主题、字号和紧凑度，不复制任务数据',()=>{expect(appearanceFromClassList(['app','theme-warm-gray','font-large','density-compact','unrelated'])).toEqual({theme:'warm-gray',font:'large',density:'compact'})});
 it('网页参数只接受已知值，默认外观与主窗口相同',()=>{expect(appearanceFromQuery(new URLSearchParams('theme=evil&font=99&density=no'))).toEqual({theme:'classic',font:'medium',density:'comfortable'});expect(appearanceFromQuery(new URLSearchParams('theme=light&font=small&density=compact')).theme).toBe('light')});
});
