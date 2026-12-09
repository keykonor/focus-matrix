import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createWeeklyDocx, weeklyDocumentBlocks } from './weeklyDocument';

describe('weekly review document', () => {
  const report = '# 本周复盘\n\n## **任务完成**\n- **整理材料** & 核对 <结果>\n2. 确认日程\n\n下周提醒：安排评审。';

  it('turns legacy Markdown and plain section labels into document blocks', () => {
    expect(weeklyDocumentBlocks(report)).toEqual([
      { type: 'heading', text: '任务完成' },
      { type: 'bullet', text: '整理材料 & 核对 <结果>' },
      { type: 'bullet', text: '确认日程' },
      { type: 'heading', text: '下周提醒' },
      { type: 'paragraph', text: '安排评审。' },
    ]);
  });

  it('exports editable Word paragraphs and an OOXML styles relationship', () => {
    const parts = unzipSync(createWeeklyDocx('2026-12-07 至 2026-12-13', weeklyDocumentBlocks(report)));
    const text = (name: string) => strFromU8(parts[name]);
    const document = text('word/document.xml');
    expect(document).toContain('w:pStyle w:val="Heading1"');
    expect(document).toContain('整理材料 &amp; 核对 &lt;结果&gt;');
    expect(document).not.toContain('**');
    expect(text('word/_rels/document.xml.rels')).toContain('Target="styles.xml"');
    expect(text('[Content_Types].xml')).toContain('/word/document.xml');
  });
});
