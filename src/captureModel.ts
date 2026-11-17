import type { MemoPeriod, QuadrantType } from './types';
import { dateFromKey, isDateKey, localDateKey } from './calendarModel';

export interface CaptureDraft {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  period: MemoPeriod;
  deadline: boolean;
  target: 'task' | 'agenda';
  quadrant: QuadrantType;
  sourceText: string;
  error?: string;
  suggestedDate: boolean;
}

const numbers = '0-9零〇一二两三四五六七八九十';
const durationNumber = '(?:\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十]+)';
const periodPattern = '凌晨|清晨|早晨|早上|上午|中午|下午|傍晚|晚上|晚间|晚|夜里|夜间|午夜';
const clockPattern = new RegExp(`(?:(${periodPattern})\\s*)?(?:(\\d{1,3})[:：](\\d{0,3})|([${numbers}]{1,4})(?:点|时)(?:(半|一刻|三刻)|([${numbers}]{1,4})分?)?)`, 'g');

function numberValue(value: string): number {
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  const digits = '零一二三四五六七八九';
  const normalized = value.replace(/两/g, '二').replace(/〇/g, '零');
  if (/^[零一二三四五六七八九]+$/.test(normalized)) {
    return Number([...normalized].map(char => digits.indexOf(char)).join(''));
  }
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(normalized)) {
    const [tens, units] = normalized.split('十');
    return (tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0);
  }
  return NaN;
}

function shiftDate(date: string, days: number): string {
  if (!isDateKey(date)) return date;
  const shifted = dateFromKey(date);
  shifted.setDate(shifted.getDate() + days);
  return localDateKey(shifted);
}

function dateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function periodForHour(hour: number): MemoPeriod {
  return hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
}

function namedPeriod(name: string): MemoPeriod {
  return /^(凌晨|清晨|早晨|早上|上午|午夜)$/.test(name) ? 'morning'
    : /^(中午|下午)$/.test(name) ? 'afternoon' : 'evening';
}

interface Clock {
  text: string;
  index: number;
  marker: string;
  hour: number;
  minute: number;
  valid: boolean;
}

function readClocks(text: string): Clock[] {
  return [...text.matchAll(clockPattern)].map(match => {
    const hour = numberValue(match[2] ?? match[4]);
    const minute = match[3] !== undefined ? Number(match[3]) : match[5] === '半' ? 30
      : match[5] === '一刻' ? 15 : match[5] === '三刻' ? 45 : match[6] ? numberValue(match[6]) : 0;
    return { text: match[0], index: match.index!, marker: match[1] ?? '', hour, minute,
      valid: Number.isInteger(hour) && hour >= 0 && hour <= 24 && Number.isInteger(minute) && minute >= 0 && minute < 60
        && (hour !== 24 || minute === 0) && (match[3] === undefined || match[3].length === 2) };
  });
}

function hourWithPeriod(clock: Clock, inherited = ''): number {
  const marker = clock.marker || inherited;
  if (marker && clock.hour > 12) return clock.marker ? NaN : clock.hour;
  if (/^(中午|下午|傍晚)$/.test(marker) && clock.hour === 0) return NaN;
  if (/^(下午|傍晚|晚上|晚间|晚|夜里|夜间)$/.test(marker)) {
    if (clock.hour === 0) return 24;
    return clock.hour === 12 ? (/^(下午|傍晚)$/.test(marker) ? 12 : 24) : clock.hour + 12;
  }
  if (/^(凌晨|午夜)$/.test(marker) && clock.hour === 12) return 0;
  if (marker === '中午' && clock.hour >= 1 && clock.hour < 12) return clock.hour + 12;
  return clock.hour;
}

function timeKey(hour: number, minute: number): string {
  return `${String(hour % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function minutesForDuration(value: string): number {
  const compact = value.replace(/\s/g, '').replace(/^(持续|时长为?|用时)/, '');
  const plus = /^\+(\d+(?:\.\d+)?)([mh])$/i.exec(compact);
  if (plus) return Number(plus[1]) * (plus[2].toLowerCase() === 'h' ? 60 : 1);
  const parts = new RegExp(`^(?:(${durationNumber}个?半?|半个?)小时)?(?:(${durationNumber})分钟)?$`).exec(compact);
  if (!parts) return NaN;
  const hours = (parts[1] ?? '').replace(/个/g, '');
  return (hours ? (hours.endsWith('半') ? (hours === '半' ? 0 : numberValue(hours.slice(0, -1))) + 0.5 : numberValue(hours)) * 60 : 0)
    + (parts[2] ? numberValue(parts[2]) : 0);
}

function parseLine(sourceText: string, today: string, contextDate?: string): CaptureDraft {
  const draft: CaptureDraft = { title: '', date: contextDate ?? '', startTime: '', endTime: '', period: 'afternoon',
    deadline: false, target: contextDate !== undefined ? 'agenda' : 'task', quadrant: 'important-not-urgent',
    sourceText, suggestedDate: contextDate !== undefined };
  const fail = (message: string) => { draft.error ??= message; };
  // Unsupported project/mention tokens are literal title text, including date-like tokens.
  const literalTokens: string[] = [];
  let text = sourceText.trim().replace(/^(?:[-*•●]\s*|\d+[.)、]\s*|[（(]\d+[）)]\s*|\[[ xX]\]\s*)/, '')
    .replace(/[#@][^\s]+/g, token => `\uE000${literalTokens.push(token) - 1}\uE001`);
  // Normalize compact local day/period aliases only after protecting literal #/@ tokens.
  text = text.replace(/[今明][早晚]/g, alias => `${alias[0] === '明' ? '明天' : '今天'}${alias[1] === '早' ? '早上' : '晚上'}`);
  if (!isDateKey(today)) fail('参考日期无效，请核对日期');
  let explicitDate = false;
  const consumeDate = (pattern: RegExp, resolve: (match: RegExpExecArray) => string) => {
    const match = pattern.exec(text);
    if (!match) return;
    if (explicitDate) { fail('一条记录包含多个日期，请拆分或核对'); return; }
    draft.date = resolve(match);
    explicitDate = true;
    draft.suggestedDate = false;
    draft.target = 'agenda';
    text = text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length);
    if (!isDateKey(draft.date)) fail('日期无效，请核对年月日');
  };
  consumeDate(/(?<!\d)(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/,
    match => dateKey(Number(match[1]), Number(match[2]), Number(match[3])));
  consumeDate(new RegExp(`(?:([${numbers}]{4})年)?([${numbers}]{1,3})月([${numbers}]{1,3})[日号]`),
    match => dateKey(match[1] ? numberValue(match[1]) : Number(today.slice(0, 4)), numberValue(match[2]), numberValue(match[3])));
  consumeDate(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/,
    match => dateKey(Number(today.slice(0, 4)), Number(match[1]), Number(match[2])));
  consumeDate(/大后天|后天|明天|今天|今日|明日/,
    match => shiftDate(today, /大后天/.test(match[0]) ? 3 : /后天/.test(match[0]) ? 2 : /明/.test(match[0]) ? 1 : 0));
  consumeDate(/(下下|下|本|这|今)?(?:周|星期|礼拜)([一二三四五六日天1-7])/,
    match => {
      const weekday = /[1-7]/.test(match[2]) ? Number(match[2]) : match[2] === '天' ? 7 : '一二三四五六日'.indexOf(match[2]) + 1;
      const current = (dateFromKey(today).getDay() + 6) % 7 + 1;
      const offset = match[1] === '下下' ? 14 : match[1] === '下' ? 7 : 0;
      return shiftDate(today, match[1] ? weekday - current + offset : (weekday - current + 7) % 7);
    });
  if (!explicitDate && contextDate !== undefined && !isDateKey(contextDate)) fail('参考日期无效，请核对日期');
  // Leftover date-shaped fragments must not silently become savable title text.
  if (new RegExp(`(?:\\d{4}[-/]\\d|(?:^|\\s)[${numbers}]+[年月日号](?=\\s|$|[${numbers}])|(?:下下|下|本|这|今)?(?:周|星期|礼拜)(?=\\s|$)|今天|明天|后天)`).test(text)) {
    fail('日期尚未完整或有多个日期，请核对');
  }

  // Match a whole decimal quantity; never reinterpret the trailing 5 in 1.5 as five hours.
  const durations = [...text.matchAll(new RegExp(`(?<![\\d.])(?:持续|时长为?|用时)?\\s*(?:\\+\\s*\\d+(?:\\.\\d+)?\\s*[mh]\\b|(?:${durationNumber}个?半?|半个?)小时(?:${durationNumber}分钟)?|${durationNumber}分钟)`, 'gi'))];
  let duration: number | undefined;
  if (durations.length > 1) fail('请只指定一个时长');
  if (durations.length) {
    duration = minutesForDuration(durations[0][0]);
    if (!Number.isInteger(duration) || duration <= 0 || duration >= 1440) fail('时长应大于零且少于24小时');
    text = text.replace(durations[0][0], ' ');
  }

  const clocks = readClocks(text);
  const standalonePeriod = new RegExp(`^\\s*(${periodPattern})(?=\\s|$|[，,:：])`).exec(text)
    ?? (explicitDate || contextDate ? new RegExp(`^\\s*(${periodPattern.replace('|晚|', '|')})`).exec(text) : null);
  const marker = clocks[0]?.marker || standalonePeriod?.[1] || '';
  if (marker) draft.period = namedPeriod(marker);
  if (clocks.length > 2) fail('一条记录包含多个时刻，请拆分或核对');
  if (clocks.some(clock => !clock.valid)) fail('时间无效或尚未完整，请核对时和分');
  const first = clocks[0];
  const startHour = first ? hourWithPeriod(first, marker) : NaN;
  if (first && !Number.isFinite(startHour)) fail('时间与早晚时段不一致，请核对');
  if (first && first.valid && Number.isFinite(startHour)) {
    draft.startTime = timeKey(startHour, first.minute);
    draft.period = periodForHour(startHour % 24);
  }
  const second = clocks[1];
  if (first && second) {
    const between = text.slice(first.index + first.text.length, second.index);
    const connector = /^\s*(?:到|至|[-~～—–])\s*(次日|翌日|第二天)?\s*$/.exec(between);
    if (!connector) fail('请用“到”连接起止时间，或拆分记录');
    const nextDay = Boolean(connector?.[1]);
    let inherited = nextDay ? '' : (first.marker || marker);
    // A late-night range to a small unqualified hour crosses midnight.
    if (!second.marker && startHour >= 18 && second.hour < 6) inherited = '';
    const endHour = hourWithPeriod(second, inherited);
    if (!Number.isFinite(endHour)) fail('结束时间与早晚时段不一致，请核对');
    if (second.valid && Number.isFinite(endHour)) draft.endTime = timeKey(endHour, second.minute);
    if (nextDay && endHour * 60 + second.minute >= startHour * 60 + first.minute) fail('跨日时长须少于24小时');
    if (duration !== undefined) fail('请只指定结束时间或时长');
    text = text.slice(0, first.index) + ' ' + text.slice(second.index + second.text.length);
  } else if (first) {
    const following = text.slice(first.index + first.text.length);
    if (/^\s*(?:到|至|[-~～—–])/.test(following)) fail('请补全结束时间');
    if (/^\s*(?:前|之前|以前)/.test(following)) {
      draft.deadline = true;
      text = text.slice(0, first.index) + ' ' + following.replace(/^\s*(?:之前|以前|前)/, '');
    } else text = text.slice(0, first.index) + ' ' + following;
  }
  if (duration !== undefined) {
    if (!draft.startTime) fail('请补全开始时间后使用时长');
    else if (Number.isInteger(duration) && duration > 0 && duration < 1440) {
      const endMinutes = startHour * 60 + first.minute + duration;
      draft.endTime = timeKey(Math.floor(endMinutes / 60), endMinutes % 60);
    }
  }
  if (/(截止|截至)/.test(text)) {
    draft.deadline = true;
    text = text.replace(/(?:截止|截至)(?:时间)?\s*[:：]?/g, ' ');
  }
  if (draft.deadline && draft.endTime) fail('截止事项不能同时设置结束时间或时长');
  if (new RegExp(`(?:\\d+[:：]|[${numbers}]+(?:点|时)|[${numbers}.]+(?:小时|分钟)|持续|时长|\\+\\s*\\d)`).test(text)) fail('时间或时长尚未完整，请核对');
  if (standalonePeriod) text = text.replace(standalonePeriod[0], ' ');
  const quadrant = /(?:象限\s*[:：]?\s*|\[)(重要不紧急|重要紧急|不重要不紧急|紧急不重要)\]?/.exec(text);
  if (quadrant) {
    const names: Record<string, QuadrantType> = { 重要不紧急: 'important-not-urgent', 重要紧急: 'important-urgent',
      不重要不紧急: 'not-important-not-urgent', 紧急不重要: 'urgent-not-important' };
    draft.quadrant = names[quadrant[1]];
    text = text.replace(quadrant[0], ' ');
  }
  // Clock-only quick captures visibly use today's date rather than discard their time in a task.
  if (!explicitDate && !contextDate && first) {
    draft.date = today;
    draft.target = 'agenda';
    draft.suggestedDate = true;
  }
  if (first && startHour === 24) draft.date = shiftDate(draft.date, 1);
  draft.title = text.replace(/^[\s,，;；:：、。.!！?？—–-]+|[\s,，;；:：、。.!！?？—–-]+$/g, '').replace(/\s+/g, ' ')
    .replace(/\uE000(\d+)\uE001/g, (_match, index: string) => literalTokens[Number(index)]);
  if (!draft.title) fail('请填写事项内容');
  if (draft.startTime && draft.endTime === draft.startTime) fail('结束时间不能等于开始时间');
  return draft;
}

/** Called only after the UI has chosen line-by-line capture for a multiline input. */
export function parseCapture(text: string, today: string, contextDate?: string): CaptureDraft[] {
  return text.split(/\r?\n/).filter(line => line.trim()).map(line => parseLine(line, today, contextDate));
}

export function readyCapture(draft: CaptureDraft): boolean {
  if (!draft || draft.error || !draft.title.trim()) return false;
  if (draft.target === 'agenda' && !isDateKey(draft.date)) return false;
  const validTime = (time: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
  if (draft.startTime && !validTime(draft.startTime)) return false;
  if (draft.endTime && (!validTime(draft.endTime) || !draft.startTime || draft.endTime === draft.startTime || draft.deadline)) return false;
  return true;
}
