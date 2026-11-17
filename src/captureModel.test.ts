import { describe, expect, it } from 'vitest';
import { parseCapture, readyCapture, type CaptureDraft } from './captureModel';

const today = '2026-11-18'; // Wednesday, local date; never UTC-derived.
const one = (text: string, contextDate?: string) => parseCapture(text, today, contextDate)[0];

describe('capture local parser', () => {
  it('keeps plain matrix text and unsupported metadata tokens intact', () => {
    const draft = one('写方案 #项目 @小王 p1');
    expect(draft).toMatchObject({ title: '写方案 #项目 @小王 p1', date: '', startTime: '', endTime: '',
      target: 'task', quadrant: 'important-not-urgent', sourceText: '写方案 #项目 @小王 p1', suggestedDate: false });
    expect(readyCapture(draft)).toBe(true);
  });

  it('uses a selected date as an explicitly suggested agenda date', () => {
    expect(one('写方案', '2026-12-02')).toMatchObject({ title: '写方案', date: '2026-12-02', target: 'agenda', suggestedDate: true });
    expect(readyCapture(one('写方案', '2026-12-02'))).toBe(true);
  });

  it.each(['写周报', '准备周计划与20号电池', '写#明天 @周五 p4', '查看五月风暴资料'])('preserves non-date title language: %s', text => {
    const draft = one(text);
    expect(draft).toMatchObject({ title: text, target: 'task', date: '' });
    expect(readyCapture(draft)).toBe(true);
  });

  it('accepts an explicit quadrant while keeping unsupported p tokens literal', () => {
    expect(one('写方案 象限：重要紧急 p2')).toMatchObject({ title: '写方案 p2', quadrant: 'important-urgent' });
  });

  it.each([
    ['今天 写方案', '2026-11-18'], ['明天 写方案', '2026-11-19'], ['后天 写方案', '2026-11-20'],
    ['大后天 写方案', '2026-11-21'], ['周五 写方案', '2026-11-20'], ['星期天 写方案', '2026-11-22'],
    ['下周一 写方案', '2026-11-23'], ['本周一 写方案', '2026-11-16'], ['周三 写方案', '2026-11-18'],
    ['11月20日 写方案', '2026-11-20'], ['十二月二日 写方案', '2026-12-02'],
    ['2027年1月2号 写方案', '2027-01-02'], ['2027-01-02 写方案', '2027-01-02'],
    ['2027/1/2 写方案', '2027-01-02'], ['11/20 写方案', '2026-11-20'],
  ])('recognizes %s without borrowing the context date', (text, date) => {
    const draft = one(text, '2026-12-02');
    expect(draft).toMatchObject({ title: '写方案', date, target: 'agenda', suggestedDate: false });
    expect(readyCapture(draft)).toBe(true);
  });

  it('handles year boundaries with local calendar arithmetic', () => {
    expect(parseCapture('明天 开会', '2026-12-31')[0].date).toBe('2027-01-01');
    expect(parseCapture('下周一 开会', '2026-12-31')[0].date).toBe('2027-01-04');
  });

  it('parses a Chinese afternoon range and cleans its punctuation', () => {
    expect(one('明天下午三点到四点，讨论项目方案')).toMatchObject({ title: '讨论项目方案', date: '2026-11-19',
      startTime: '15:00', endTime: '16:00', period: 'afternoon', deadline: false });
  });

  it.each([
    ['明天早上九点半 开会', '09:30', 'morning'],
    ['明天上午十点一刻 开会', '10:15', 'morning'],
    ['明天上午十点三刻 开会', '10:45', 'morning'],
    ['明天中午十二点 开会', '12:00', 'afternoon'],
    ['明天下午3:20 开会', '15:20', 'afternoon'],
    ['明天晚上七点四十五分 开会', '19:45', 'evening'],
    ['明天凌晨一点 开会', '01:00', 'morning'],
    ['明天15：05 开会', '15:05', 'afternoon'],
    ['明天18时30分 开会', '18:30', 'evening'],
    ['明天23:59 开会', '23:59', 'evening'],
    ['明天下午三点30分 开会', '15:30', 'afternoon'],
  ])('parses %s', (text, startTime, period) => {
    const draft = one(text);
    expect(draft).toMatchObject({ title: '开会', startTime, period, endTime: '' });
    expect(readyCapture(draft)).toBe(true);
  });

  it('uses today as a visible reference for a matrix clock-only appointment', () => {
    expect(one('下午三点到四点 讨论')).toMatchObject({ title: '讨论', target: 'agenda', date: today,
      suggestedDate: true, startTime: '15:00', endTime: '16:00' });
  });

  it('retains a period without fabricating a start time', () => {
    const draft = one('明天下午 写方案');
    expect(draft).toMatchObject({ title: '写方案', period: 'afternoon', startTime: '', endTime: '' });
    expect(readyCapture(draft)).toBe(true);
  });

  it.each([
    ['明天上午开会', '开会', 'morning'],
    ['明天晚上聚餐', '聚餐', 'evening'],
  ])('recognizes an attached named period without inventing a clock: %s', (text, title, period) => {
    const draft = one(text);
    expect(draft).toMatchObject({ title, date: '2026-11-19', period, startTime: '', endTime: '', target: 'agenda' });
    expect(readyCapture(draft)).toBe(true);
  });

  it.each([
    ['明晚八点开会', '2026-11-19', '20:00', 'evening'],
    ['今晚八点开会', '2026-11-18', '20:00', 'evening'],
    ['明早九点开会', '2026-11-19', '09:00', 'morning'],
  ])('recognizes compact day/period aliases in %s', (text, date, startTime, period) => {
    const draft = one(text);
    expect(draft).toMatchObject({ title: '开会', date, startTime, period, endTime: '', target: 'agenda', suggestedDate: false });
    expect(readyCapture(draft)).toBe(true);
  });

  it('preserves protected date aliases and the noun 晚宴', () => {
    expect(one('整理#明晚 @今晚 p3')).toMatchObject({ title: '整理#明晚 @今晚 p3', target: 'task', date: '' });
    expect(one('明天晚宴')).toMatchObject({ title: '晚宴', date: '2026-11-19', startTime: '' });
  });

  it.each([
    ['明天15:00 +30m 讨论', '15:00', '15:30'],
    ['明天15:00 +1h 讨论', '15:00', '16:00'],
    ['明天15点 持续一个半小时 讨论', '15:00', '16:30'],
    ['明天15点 半小时 讨论', '15:00', '15:30'],
    ['明天15点 持续45分钟 讨论', '15:00', '15:45'],
    ['明天15点 持续1小时30分钟 讨论', '15:00', '16:30'],
    ['明天23:30 +1h 夜间会议', '23:30', '00:30'],
    ['明天晚上十一点半到次日一点 夜间会议', '23:30', '01:00'],
    ['明天23:30-00:30 夜间会议', '23:30', '00:30'],
    ['明天下午三点到18点 讨论', '15:00', '18:00'],
  ])('parses duration or overnight range in %s', (text, startTime, endTime) => {
    const draft = one(text);
    expect(draft).toMatchObject({ startTime, endTime, date: '2026-11-19' });
    expect(draft.title).toMatch(/^(讨论|夜间会议)$/);
    expect(readyCapture(draft)).toBe(true);
  });

  it('represents an explicit midnight start and deadline as next local day', () => {
    expect(one('明天24:00 发布')).toMatchObject({ date: '2026-11-20', startTime: '00:00', title: '发布' });
    expect(one('明天晚上十二点 截止报名')).toMatchObject({ date: '2026-11-20', startTime: '00:00', deadline: true,
      endTime: '', title: '报名' });
    expect(one('明天18点前 提交报告')).toMatchObject({ startTime: '18:00', deadline: true, title: '提交报告' });
    expect(one('明天晚上零点 发布')).toMatchObject({ date: '2026-11-20', startTime: '00:00', title: '发布' });
  });

  it.each([
    ['明天15点 1.5小时 开会', '16:30'],
    ['明天15点 持续1.25小时 开会', '16:15'],
    ['明天15点 90.0分钟 开会', '16:30'],
    ['明天15点 1.5小时30分钟 开会', '17:00'],
    ['明天23点 1.5小时 开会', '00:30'],
  ])('uses the entire decimal duration in %s', (text, endTime) => {
    const draft = one(text);
    expect(draft).toMatchObject({ title: '开会', endTime, date: '2026-11-19' });
    expect(readyCapture(draft)).toBe(true);
  });

  it.each(['明天15点 0.5分钟 开会', '明天15点 1.5.5小时 开会', '明天15点 -1.5小时 开会'])('rejects unrepresentable or malformed decimal duration: %s', text => {
    const draft = one(text);
    expect(draft.error).toBeTruthy();
    expect(readyCapture(draft)).toBe(false);
  });

  it('keeps a date-only deadline untimed rather than inventing midnight or an end of day', () => {
    const draft = one('明天 报名截止');
    expect(draft).toMatchObject({ title: '报名', target: 'agenda', date: '2026-11-19', deadline: true,
      startTime: '', endTime: '' });
    expect(readyCapture(draft)).toBe(true);
  });

  it('only splits supplied newlines and cleans list markers without losing source evidence', () => {
    const text = ' - 明天9点 开会\n2. 买牛奶 #家务\n\n• 后天 写报告';
    const drafts = parseCapture(text, today);
    expect(drafts.map(draft => draft.title)).toEqual(['开会', '买牛奶 #家务', '写报告']);
    expect(drafts[0].sourceText).toBe(' - 明天9点 开会');
    expect(drafts[1].target).toBe('task');
    expect(drafts[2].date).toBe('2026-11-20');
    expect(parseCapture(' ', today)).toEqual([]);
  });

  it.each([
    '明天25:00 开会', '明天15:99 开会', '明天24:01 开会', '明天下午十三点 开会',
    '2026-02-30 开会', '13月20日 开会', '11月32日 开会', '明天15: 开会',
    '明天15点到 开会', '明天15点到15点 开会', '明天15点 +0m 开会',
    '明天15点 +24h 开会', '明天 +1h 开会', '明天11月 开会', '明天15点 截止 +1h 开会',
    '明天15点-16: 开会', '明天15点60 开会',
    '明天下午零点 开会', '明天15:3 开会', '下周 开会', '2026-11- 开会',
  ])('keeps invalid or incomplete input unready: %s', text => {
    const draft = one(text);
    expect(draft.error).toBeTruthy();
    expect(readyCapture(draft)).toBe(false);
  });

  it('does not save an empty title or date/time-only input', () => {
    expect(readyCapture(one('明天下午三点'))).toBe(false);
    expect(readyCapture(one('- '))).toBe(false);
  });

  it('accepts valid leap days and rejects invalid references', () => {
    expect(readyCapture(one('2028-02-29 开会'))).toBe(true);
    expect(readyCapture(one('2027-02-29 开会'))).toBe(false);
    expect(readyCapture(parseCapture('明天 开会', '2026-02-30')[0])).toBe(false);
    expect(readyCapture(one('开会', '2026-02-30'))).toBe(false);
  });
});

describe('editable capture validation', () => {
  const draft = (patch: Partial<CaptureDraft>): CaptureDraft => ({ title: '会议', date: today, startTime: '15:00',
    endTime: '16:00', period: 'afternoon', deadline: false, target: 'agenda', quadrant: 'important-not-urgent',
    sourceText: '会议', suggestedDate: false, ...patch });

  it.each([
    { date: '2026-02-30' }, { startTime: '25:00' }, { endTime: '15:00' }, { startTime: '', endTime: '16:00' },
    { deadline: true, endTime: '16:00' }, { error: '需补全时间' }, { title: ' ' },
  ])('rejects an invalid edited draft %j', patch => expect(readyCapture(draft(patch))).toBe(false));

  it('accepts point events, untimed agenda, overnight ends and plain tasks', () => {
    expect(readyCapture(draft({ endTime: '' }))).toBe(true);
    expect(readyCapture(draft({ startTime: '', endTime: '' }))).toBe(true);
    expect(readyCapture(draft({ startTime: '23:00', endTime: '01:00' }))).toBe(true);
    expect(readyCapture(draft({ target: 'task', date: '', startTime: '', endTime: '' }))).toBe(true);
  });
});
