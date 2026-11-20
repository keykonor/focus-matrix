import { describe, expect, it } from 'vitest';
import * as reader from './readerContent';

const issue = { publicationId: 'run-x', date: '2026-11-19', edition: 2, text: '# 研究日报\n**第 35 期**\n\n## 天气模型\n\n周五三点讨论气象模型。\n\n[发布说明](https://example.org/weather)\n\n## 机器人\n\n另一起讨论。\n\n<heartbeat>内部状态</heartbeat>' };

describe('阅读材料', () => {
  it('只检索可见正文并指出原段落与出处', () => {
    const blocks = reader.readerBlocks(issue.text);
    const [first, second] = reader.searchBlocks(blocks, '讨论');
    expect(first.text).toBe('周五三点讨论气象模型。');
    expect(second.text).toBe('另一起讨论。');
    expect(reader.searchBlocks(blocks, 'heartbeat')).toEqual([]);
    expect(reader.searchBlocks(blocks, 'example.org')).toEqual([]);
    const source = reader.excerptSource(issue, blocks, first.line);
    for (const evidence of ['研究日报', '2026-11-19', '第 35 期', '天气模型', 'https://example.org/weather', 'run-x']) expect(source).toContain(evidence);
  });
  it('从整篇文章检索问答依据，保留明确选中的词句', () => {
    const blocks = reader.readerBlocks(issue.text);
    const context = reader.questionContext(blocks, '气象模型何时讨论？', '重点关注');
    expect(context).toContain('重点关注');
    expect(context).toContain('周五三点讨论气象模型。');
    expect(context).not.toContain('heartbeat');
  });
  it('导入旧稿从标题区取刊期，历史文章的相对日期沿用刊期', () => {
    expect(reader.importDate('# 日报\n**2026 年 11 月 16 日｜第 32 期**\n\n12月1日活动', '2026-11-20')).toBe('2026-11-16');
    expect(reader.importDate('读书笔记', '2026-11-20')).toBe('2026-11-20');
  });
it('用所在章节明确注明的参考日期推算相对时间，其他事件日期保留给导入预览', () => {
    const blocks = reader.readerBlocks('## 旧通知\n参考日期：2026 年 11 月 10 日\n周五讨论。\n## 后续\n发布活动在 11 月 2 日举行。\n周五讨论。');
    expect(reader.excerptDate(issue, blocks, 3)).toBe('2026-11-10');
    expect(reader.excerptDate(issue, blocks, 6)).toBe('2026-11-19');
  });
  it('正文中的网页链接只打开无凭据的 HTTP 和 HTTPS 地址', () => {
    expect(reader.readerUrl('https://example.org/a')).toBe('https://example.org/a');
    for (const url of ['file:///D:/x','javascript:foo','https://a:b@example.org']) expect(reader.readerUrl(url)).toBe('');
  });
});
