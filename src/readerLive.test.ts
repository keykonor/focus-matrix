import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeReaderLibrary } from './readerLibrary';
import { readerBlocks } from './readerContent';
import { ReaderMarkdown } from './components/ReaderMarkdown';

afterEach(() => vi.useRealTimers());

describe('日报自动刷新与邮件正文', () => {
  it('按版本跟进归档，读取失败时保留已看到的版本', async () => {
    vi.useFakeTimers();
    const load = vi.fn()
      .mockResolvedValueOnce({ revision: 'issue-1', directory: '', issues: [] })
      .mockRejectedValueOnce(new Error('index changing'))
      .mockResolvedValueOnce({ revision: 'issue-2', directory: '', issues: [] })
      .mockResolvedValue(null);
    const result = vi.fn();
    const failed = vi.fn();
    const watch = observeReaderLibrary(load, result, failed);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(9000);
    expect(load.mock.calls).toEqual([[''], ['issue-1'], ['issue-1'], ['issue-2']]);
    expect(failed).toHaveBeenCalledOnce();
    expect(result.mock.calls.map(([item]) => item?.revision)).toEqual(['issue-1', 'issue-2', undefined]);
    watch.stop();
    await vi.advanceTimersByTimeAsync(9000);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('按邮件保留两类日期标签、原始图链和表格，隐藏日期说明', () => {
    const text = [
      '# AI 前沿发展日报', '**2026 年 12 月 6 日｜第 52 期**',
      '**信息截止：北京时间 12:39**', '**检索范围：过去 24 小时。**', '附带说明。', '',
      '## 今日核心判断', '判断一行。', '判断二行。', '',
      '## 01｜当天进展', '**消息日期：2026-12-06**', '**【事件】** 项目发布。', '',
      '![架构图](https://example.org/diagram.png)', '',
      '[图片来源：官方文章](https://example.org/story)', '',
      '## 02. 之前的进展', '**【事件】** 12 月 4 日公布。', '',
      '| 项目 | Star |', '| --- | ---: |', '| [示例](https://github.com/example/demo) | 123 |', '',
      '[视频：官方演示](https://example.org/video)',
    ].join('\n');
    const blocks = readerBlocks(text, '2026-12-06');
    const output = renderToStaticMarkup(createElement(ReaderMarkdown, { blocks, onError: () => {} }));
    for (const hidden of ['信息截止', '检索范围', '附带说明', '消息日期', '2026-12-06']) expect(output).not.toContain(hidden);
    expect(output).toMatch(/data-recency="today"[^>]*>今日<\/span>/);
    expect(output).toMatch(/data-recency="earlier"[^>]*>非今日<\/span>/);
    expect(output).toMatch(/判断一行。<br\/><span[^>]*>判断二行。/);
    expect(output).toMatch(/<a[^>]+href="https:\/\/example.org\/story"[^>]*><img[^>]+alt="架构图"/);
    expect(output).toContain('href="https://example.org/video"');
    expect(output).toContain('<table>');
    expect(output).toContain('data-reader-line="15"');
  });
});
