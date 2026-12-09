import { dateFromKey, isDateKey, localDateKey } from './calendarModel';
import { chatPeriodForHour, chatTimeLabel, type ChatPreview } from './chatImport';

const weekdays = '日一二三四五六';

export function normalizeScreenshotText(source: string): string {
  return source.normalize('NFKC').split(/\r?\n/).map(line => line
    .replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '')
    .replace(/^\s*(\d{4})[ \t·•."“”]*年[ \t·•."“”]*(\d{1,2})[ \t·•."“”]*月[ \t·•."“”]*(\d{1,2})[ \t·•."“”]*[日号][ \t·•."“”。↵]*$/, '$1年$2月$3日')
    .replace(/(?<!\d)(\d{1,2})[ \t]*:[ \t·•.]*(\d{2})(?!\d)/g, '$1:$2')
    .replace(/^[ \t,，"“”·•.]+(?=\d{1,2}:\d{2})/, '')
    .replace(/(^全天|\d:\d{2})[ \t]*[·•.]{2,}[ \t]*/g, '$1 ')
    .replace(/[ \t]*↵[ \t]*$/, '')
    .trim()).join('\n');
}

export function buildChatExtractionInput(text: string, reference: string, images?: string[], referenceTime?: string): string {
  if (!isDateKey(reference)) throw Error('参考日期无效，请返回日历重新选择。');
  if (!text.trim() && !images?.length) throw Error('没有读到聊天文字。');
  if (text.length > 12_000) throw Error('每次最多提取 12,000 字，请分批导入。');
  const base = dateFromKey(reference);
  const monday = base.getDate() - (base.getDay() + 6) % 7;
  const weeks = /周[一二三四五六日天]|星期[一二三四五六日天]|周末/.test(text) ? ['上周', '本周', '下周', '下下周'].map((label, week) => {
    const days = Array.from({ length: 7 }, (_, day) => {
      const date = new Date(base.getFullYear(), base.getMonth(), monday + 7 * (week - 1) + day, 12);
      return localDateKey(date) + '（周' + weekdays[date.getDay()] + '）';
    });
    return label + ' ' + days.join('、');
  }) : [];
  const source = text.normalize('NFKC').trim().replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '');
  return JSON.stringify({ reference, ...(clock(referenceTime) ? { referenceTime } : {}), calendar: weeks, source,
    ...(images?.length ? { images } : {}) });
}

export function screenshotSources(text: string, screenshots: string[]) {
  return [text.trim(), ...screenshots.map((value, index) => value.trim() ? `【截图 ${index + 1}】\n${value}` : '')]
    .filter(Boolean).join('\n\n');
}

function readCloudEvents(output: string): { events: unknown[]; imageSources?: unknown } {
  const result = JSON.parse(output);
  if (!Array.isArray(result?.events)) throw Error('云端模型没有返回可预览的事项。');
  return result;
}

function cloudEntries(events: unknown[]): ChatPreview[] {
  return events.flatMap((value): ChatPreview[] => {
    if (!value || typeof value !== 'object') return [];
    const event = value as Record<string, unknown>;
    const title = typeof event.title === 'string' ? event.title.trim() : '';
    if (!title) return [];
    const time = clock(field(event.time, 16).replace(/^\d:/, '0$&'));
    const proposedEnd = clock(field(event.end, 16).replace(/^\d:/, '0$&'));
    const hour = time === undefined ? undefined : Number(time.slice(0, 2));
    const deadline = event.kind === 'deadline';
    const allDay = !deadline && !time && (event.allDay === true || /^全天/.test(title));
    const ambiguousDate = event.dateStatus === 'ambiguous';
    const period = event.period === 'morning' || event.period === 'afternoon' || event.period === 'evening' ? event.period : undefined;
    const reminder = event.remindMinutes;
    const location = field(event.location, 200);
    const address = field(event.address, 200);
    const preparation = field(event.preparation, 360);
    return [{
      text:[title, location && '地点 ' + location, address && '地址 ' + address, preparation && '准备 ' + preparation].filter(Boolean).join(' · '),
      date:!ambiguousDate && typeof event.date === 'string' && isDateKey(event.date.trim()) ? event.date.trim() : undefined,
      period:hour === undefined ? (allDay ? undefined : period) : chatPeriodForHour(hour),
      hour, minute:time === undefined ? undefined : Number(time.slice(3)),
      endTime:time && !deadline && proposedEnd !== time ? proposedEnd : undefined,
      deadline, ...(allDay && { allDay }), ...(ambiguousDate && { ambiguousDate }),
      remindMinutes:typeof reminder === 'number' && Number.isInteger(reminder) && reminder >= 0 && reminder <= 1440 ? reminder : undefined,
      repeat:event.repeat === 'daily' || event.repeat === 'weekly' ? event.repeat : undefined,
      sourceText:typeof event.source === 'string' ? event.source.trim() || undefined : undefined,
    }];
  });
}

export function previewCloudEvents(output: string) {
  return cloudEntries(readCloudEvents(output).events);
}

export function previewVisionEvents(output: string) {
  const { events, imageSources } = readCloudEvents(output);
  const excerpts = Array.isArray(imageSources) ? screenshotSources('', imageSources.map(text => typeof text === 'string' ? text : '')) : '';
  return { excerpts, entries:cloudEntries(events) };
}

function field(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, limit) : '';
}

function clock(value: unknown): string | undefined {
  const time = field(value, 16);
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : undefined;
}

function compact(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, '');
}

function taskDescription(value: unknown, limit: number): string {
  return field(value, limit)
    .split(/(?:^|[。；;·]|\s)\s*(?:分析|推理|推断|判断依据|日期依据|解释|说明)\s*[:：]/, 1)[0]
    .trim().replace(/[。；;]+$/, '');
}

function spokenNumber(value: string): number {
  if (/^\d+$/.test(value)) return Number(value);
  const digit = (symbol: string) => symbol === '两' ? 2 : '零一二三四五六七八九'.indexOf(symbol);
  if (!value.includes('十')) return digit(value);
  const [tens, units] = value.split('十');
  return (tens ? digit(tens) : 1) * 10 + (units ? digit(units) : 0);
}

function sourceClockTimes(source: string): Set<string> {
  const times = new Set<string>();
  const add = (hour: number, minute: number) => {
    if (hour >= 0 && hour < 24 && minute >= 0 && minute < 60) times.add(chatTimeLabel(hour, minute));
  };
  for (const clause of source.normalize('NFKC').split(/[\n，,。！？；!?;]/)) {
    const text = clause.replace(/([日号])晚(?=\s*[\d零一二两三四五六七八九十])/g, '$1晚上');
    for (const match of text.matchAll(/(?<!\d)(?:(上午|早上|凌晨|中午|下午|晚上|傍晚)\s*)?(\d{1,2})\s*:\s*(\d{2})(?!\d)(?:\s*([AP])\.?M\.?(?![a-z]))?/gi)) {
      let hour = Number(match[2]);
      if (match[4]) {
        if (hour < 1 || hour > 12) continue;
        hour = hour % 12 + (match[4].toLowerCase() === 'p' ? 12 : 0);
      } else if (hour < 12 && /中午|下午|晚上|傍晚/.test(match[1] ?? '')) {
        hour += 12;
      }
      add(hour, Number(match[3]));
    }
    for (const match of text.matchAll(/([零一二两三四五六七八九十\d]{1,3})\s*[点時时]\s*(?:(半)|([零一二两三四五六七八九十\d]{1,3})(?:\s*(刻)|分)?)?/g)) {
      let hour = spokenNumber(match[1]);
      const prefix = text.slice(0, match.index);
      const periods = [...prefix.matchAll(/凌晨|早上|上午|中午|下午|傍晚|晚上|今晚|明晚/g)];
      const period = periods.at(-1)?.[0];
      if (hour < 12 && !period) continue;
      if (hour < 12 && period && /中午|下午|傍晚|晚上|今晚|明晚/.test(period)) hour += 12;
      const minute = match[2] ? 30 : match[3] ? spokenNumber(match[3]) : 0;
      add(hour, match[4] ? minute * 15 : minute);
    }
  }
  return times;
}

const relativeDays = {
  大前天: -3, 前天: -2, 昨天: -1, 昨晚: -1, 今天: 0, 今早: 0, 今晚: 0,
  明天: 1, 明早: 1, 明晚: 1, 后天: 2, 大后天: 3,
};
const chatDateHeader = /^\[?(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?(?:\s+\d{1,2}\s*:\s*\d{2})?\]?$/;
const inlineChatTimestamp = /^\[?(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?\s+\d{1,2}\s*:\s*\d{2}\]?\s+(?=.{0,20}(?:明[天早晚]|今[天早晚]|后天|前天|昨[天晚]|星期|周))/;

const forwardedDateMarker = /【\s*(?:原(?:消息|通知)[\s:]+(\d{4}-\d{2}-\d{2})|(\d{4}-\d{2}-\d{2})\s+原(?:消息|通知))\s*】/g;
const forwardedDateHeader = new RegExp('^' + forwardedDateMarker.source + '$');
const unknownForwardedDate = /原(?:消息|通知)(?:发送)?(?:时间|日期)(?:不详|未知)|(?:没保留|未注明|没有)(?:原消息的)?(?:发送|消息)日期/;

function exactDurationDeadline(source: string) {
  const match = source.normalize('NFKC').trim().match(
    /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s+(\d{1,2})\s*:\s*(\d{2})\s+(\d{1,5})\s*(小时|分钟)(?:之)?内[。.!！]?$/,
  );
  if (!match) return;
  const [, year, month, day, hour, minute, amount, unit] = match;
  const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  if (!isDateKey(date) || !clock(hour.padStart(2, '0') + ':' + minute) || Number(amount) === 0) return;
  const start = dateFromKey(date);
  start.setHours(Number(hour), Number(minute), 0, 0);
  const end = new Date(start.getTime() + Number(amount) * (unit === '小时' ? 3_600_000 : 60_000));
  return { date: localDateKey(end), time: chatTimeLabel(end.getHours(), end.getMinutes()) };
}

function offsetDate(base: Date, days: number) {
  return localDateKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, 12));
}

function dateEvidence(source: string, reference?: string): string | undefined {
  const text = source.normalize('NFKC').replace(forwardedDateMarker, '')
    .replace(/(?<![\d零〇一二两三四五六七八九十])(?:(\d{4}|[零〇一二三四五六七八九]{4})\s*年\s*)?(\d{1,2}|[零一二两三四五六七八九十]{1,3})\s*月\s*(\d{1,2}|[零一二两三四五六七八九十]{1,3})\s*([日号])/g,
      (date: string, year: string | undefined, month: string, day: string, suffix: string) => {
        if (!/[零〇一二两三四五六七八九十]/.test(date)) return date;
        const numericYear = year?.replace(/[零〇一二三四五六七八九]/g,
          digit => digit === '〇' ? '0' : String('零一二三四五六七八九'.indexOf(digit)));
        return `${numericYear ? numericYear + '年' : ''}${spokenNumber(month)}月${spokenNumber(day)}${suffix}`;
      });
  const base = reference ? dateFromKey(reference) : undefined;
  const explicit = [...text.matchAll(/(?<!\d)(?:(\d{4})\s*[年./-]\s*)?(\d{1,2})\s*(?:月|[./-])\s*(\d{1,2})(?:\s*[日号]|(?=$|[^\d.:]))/g)]
    // “日期:11月17日” is a date. The minute field in “15:15-17” is not.
    .filter(match => !/\d\s*:\s*$/.test(text.slice(0, match.index)));
  const days = [...text.matchAll(/(?<![\d星])(?<!星期)(\d{1,2})\s*[日号]/g)]
    .filter(match => !explicit.some(date => match.index >= date.index && match.index < date.index + date[0].length));
  const tokens = [...text.matchAll(/大前天|大后天|前天|昨天|昨晚|今天|今早|今晚|明天|明早|明晚|后天|(上上|上|本|这|下下|下)?(?:周|星期)([一二三四五六日天])/g)];
  if (explicit.length + days.length > 1) return undefined;
  if (explicit.length + days.length && tokens.length && /或(?:者)?|待定|未定/.test(text)) return undefined;
  if (explicit.length || days.length) {
    const [, year, month, day] = explicit[0] ?? ['', '', base ? String(base.getMonth() + 1) : '', days[0][1]];
    if (!year && !base) return undefined;
    let numericYear = Number(year || base?.getFullYear());
    const numericMonth = Number(month);
    if (!year && base && base.getMonth() + 1 - numericMonth > 6) numericYear++;
    const key = [String(numericYear), month.padStart(2, '0'), day.padStart(2, '0')].join('-');
    return isDateKey(key) ? key : undefined;
  }
  if (!base) return undefined;
  if (tokens.length !== 1) return undefined;
  const [token, qualifier, weekday] = tokens[0];
  if (!weekday) return offsetDate(base, relativeDays[token as keyof typeof relativeDays]);
  const current = (base.getDay() + 6) % 7;
  const target = (weekdays.indexOf(weekday === '天' ? '日' : weekday) + 6) % 7;
  const week = qualifier === '上上' ? -2 : qualifier === '上' ? -1 : qualifier === '下下' ? 2 :
    qualifier === '下' || (!qualifier && target < current) ? 1 : 0;
  return offsetDate(base, target - current + week * 7);
}

type ScreenshotAgenda = { date: string; heading: string };
const agendaBreakfast = /^早餐(?:$|[\s(〈:])/;
const agendaAllDay = /^全天[\s:]*\S/;
const pairedDay = /^(?:我(?:们)?\s*)?(大前天|前天|昨天|今天|明天|大后天|后天|(?:上上|上|本|这|下下|下)?(?:周|星期)[一二三四五六日天]|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号])\s*(?=凌晨|早上|上午|中午|下午|傍晚|晚上)/;
const periodContinuation = /[,，、](?=\s*(?:凌晨|早上|上午|中午|下午|傍晚|晚上))/;
const elapsedDuration = /半(?:个)?\s*小时|(?:\d{1,5}|[一二两三四五六七八九十百]{1,4})\s*(?:个\s*)?(?:小时|分钟)/;
const afterDuration = new RegExp(`^(?:我(?:们)?|请|从现在起)?(${elapsedDuration.source})后`);
const independentDay = /大[前后]天|前天|昨天|昨晚|明[天早晚]|今[天早晚]|后天|(?:上上|上|本|这|下下|下)?(?:周|星期)[一二三四五六日天]|(?:\d{4}年)?\d{1,2}月/;
const clauseBoundary = new RegExp(`[。！？；!?;]|[,，、](?=\\s*(?:${independentDay.source}|(?:${elapsedDuration.source})后))`);

function splitDateGroup(text: string, base?: string) {
  const row = text.trim();
  const anchor = pairedDay.exec(row)?.[1];
  const parts = anchor ? row.split(periodContinuation) : [row];
  const sharedDate = anchor && parts.length > 1 ? { date:dateEvidence(anchor, base), evidence:anchor } : undefined;
  return parts.map(part => ({ text:part.trim(), sharedDate })).filter(part => part.text);
}

function sourceClauses(source: string, reference?: string, referenceTime?: string) {
  let base = reference;
  let baseTime = referenceTime;
  let section = 0;
  let screenshot = false;
  let document: string | undefined;
  let heading: ScreenshotAgenda | undefined;
  const clauses = source.normalize('NFKC').replace(/(中午|凌晨|上午|下午|晚上|早上|傍晚)\s*\r?\n[ \t]*(?=\d)/g, '$1').split(/\r?\n/).flatMap(line => {
    if (/^【截图 \d+】$/.test(line.trim())) {
      base = reference;
      baseTime = undefined;
      screenshot = true;
      document = undefined;
      heading = undefined;
      section++;
      return [];
    }
    const trimmed = line.trim();
    const file = trimmed.match(/^【文档 ([^】]+)】$/);
    if (file) {
      document = file[1];
      base = reference;
      baseTime = undefined;
      screenshot = false;
      heading = undefined;
      section++;
      return [];
    }
    const forwarded = trimmed.match(forwardedDateHeader);
    if (forwarded) {
      const key = forwarded[1] ?? forwarded[2];
      base = isDateKey(key) ? key : undefined;
      baseTime = undefined;
      heading = undefined;
      section++;
      return [];
    }
    if (unknownForwardedDate.test(trimmed)) {
      base = undefined;
      baseTime = undefined;
      heading = undefined;
      section++;
    }
    const header = trimmed.match(chatDateHeader) ?? trimmed.match(inlineChatTimestamp);
    if (header) {
      const key = [header[1], header[2].padStart(2, '0'), header[3].padStart(2, '0')].join('-');
      base = isDateKey(key) ? key : reference;
      const time = header[0].match(/(\d{1,2})\s*:\s*(\d{2})/);
      baseTime = time ? clock(time[1].padStart(2, '0') + ':' + time[2]) : undefined;
      heading = screenshot && header[0] === trimmed && !/[\[\]:]/.test(trimmed) && base === key
        ? { date:key, heading:trimmed }
        : undefined;
      if (section && header[0] === trimmed && !trimmed.includes(':') && base === key) {
        return [{ text: trimmed, base, baseTime, section, document, times: new Set<string>(), heading: undefined, sharedDate: undefined }];
      }
    }
    return trimmed.slice(header?.[0].length ?? 0).split(clauseBoundary)
      .flatMap(value => splitDateGroup(value, base))
      .map(row => ({ ...row, base, baseTime, section, document, times: sourceClockTimes(row.text), heading }));
  });
  const timedRows = new Map<ScreenshotAgenda, number>();
  for (const row of clauses) {
    if (row.heading && row.times.size && /^(?:(?:早上|上午|中午|下午|傍晚|晚上)\s*:?\s*)?\d{1,2}\s*:\s*\d{2}(?!\d)/.test(row.text)) {
      timedRows.set(row.heading, (timedRows.get(row.heading) ?? 0) + 1);
    }
  }
  // A dated timetable has multiple time-led rows. A lone date may be a chat timestamp.
  return clauses.map(row => ({ ...row, agenda: row.heading && (timedRows.get(row.heading) ?? 0) >= 2 ? row.heading : undefined }));
}

function inferPeriod(source: string) {
  const periods = new Set([...source.matchAll(/凌晨|早上|上午|今早|明早|中午|下午|傍晚|晚上|昨晚|今晚|明晚/g)]
    .map(([label]) => /凌晨|早上|上午|今早|明早/.test(label) ? 'morning' as const :
      /中午|下午/.test(label) ? 'afternoon' as const : 'evening' as const));
  return periods.size === 1 ? [...periods][0] : undefined;
}

function uniqueValue<T>(values: (T | undefined)[]): T | undefined {
  const found = new Set(values.filter((value): value is T => value !== undefined));
  return found.size === 1 ? [...found][0] : undefined;
}

function relativeClock(duration: string, base?: string, baseTime?: string) {
  if (!base || !baseTime) return;
  const amount = duration.match(/^(\d+|[一二两三四五六七八九十百]+)(?:个)?(小时|分钟)$/);
  const minutes = amount ? (/^\d+$/.test(amount[1]) ? Number(amount[1]) : spokenNumber(amount[1])) * (amount[2] === '小时' ? 60 : 1) : 30;
  if (!Number.isInteger(minutes) || minutes <= 0) return;
  const now = dateFromKey(base);
  now.setHours(Number(baseTime.slice(0, 2)), Number(baseTime.slice(3)), 0, 0);
  const target = new Date(now.getTime() + minutes * 60_000);
  return { date:localDateKey(target), time:chatTimeLabel(target.getHours(), target.getMinutes()) };
}

function explicitReminder(source: string) {
  if (/(?:不用|不要|不必|无需|不需要|取消)[^。；;，,]{0,20}(?:提醒|通知)/.test(source)) return;
  const evidence = compact(source);
  const duration = evidence.match(/(?:提前|(?:开始|活动|截止)前)(半小时|[\d一二两三四五六七八九十百]+(?:分钟|小时|天))(?:提醒|通知)/)
    ?? evidence.match(/(半小时|[\d一二两三四五六七八九十百]+(?:分钟|小时|天))前(?:提醒|通知)/);
  if (!duration) return /(?:开始|到点|到时|到期|准时)(?:时)?提醒/.test(evidence) ? 0 : undefined;
  if (duration[1] === '半小时') return 30;
  const [, amount, unit] = duration[1].match(/^(.+?)(分钟|小时|天)$/) ?? [];
  if (!amount) return;
  const minutes = (/^\d+$/.test(amount) ? Number(amount) : spokenNumber(amount)) * (unit === '天' ? 1440 : unit === '小时' ? 60 : 1);
  return Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440 ? minutes : undefined;
}

function structuredNoticeDate(source: string, title: string, time: string) {
  const lines = source.normalize('NFKC').split(/\r?\n/).map(line => line.trim());
  const dateIndex = uniqueValue(lines.flatMap((line, index) => chatDateHeader.test(line) ? [index] : []));
  if (dateIndex === undefined) return;
  const dateLine = lines[dateIndex];
  // Brackets or a clock on this line identify a message timestamp.
  if (/[\[\]:]/.test(dateLine)) return;
  const titleBeforeDate = compact(lines[dateIndex - 1] ?? '') === compact(title);
  const titleIndex = titleBeforeDate ? dateIndex - 1 : dateIndex + 1;
  const clockIndex = Math.max(dateIndex, titleIndex) + 1;
  const clockLine = lines[clockIndex] ?? '';
  if (compact(lines[titleIndex] ?? '') !== compact(title) ||
      !/^(?:(?:活动时间|会议时间|开始时间|时间)\s*:\s*)?\d{1,2}:\d{2}(?:\s*[-–—~到至]\s*\d{1,2}:\d{2})?(?:\s*开始)?$/.test(clockLine) ||
      !sourceClockTimes(clockLine).has(time)) return;
  const date = dateEvidence(dateLine);
  if (date) return { date, evidence: lines.slice(Math.min(dateIndex, titleIndex), clockIndex + 1).join('\n') };
}

function writtenClockRange(text: string) {
  const range = text.match(/(?<!\d)(\d{1,2}:[0-5]\d)\s*(?:[-–—~～到至])\s*(?:(次日|翌日|第二天)\s*)?(\d{1,2}:[0-5]\d)(?!\d)/);
  if (!range) return;
  const start = clock(range[1].padStart(5, '0'));
  const end = clock(range[3].padStart(5, '0'));
  if (start && end && (range[2] ? end < start : start < end)) return { start, end, overnight:Boolean(range[2]) };
}

// Read explicitly labeled agenda lines as siblings. A notice date applies
// to its agenda, while each line supplies its own clock and venue.
function bindNoticeSchedule(source: string, reference: string | undefined, previews: ChatPreview[], events: Record<string, unknown>[]) {
  const notes = source.normalize('NFKC').split(/\r?\n\s*\r?\n|^\s*【截图 \d+】\s*$/m).map(block => {
    const lines = block.split(/\r?\n|[；;]/).map(line => line.trim().replace(/^[^\p{L}\p{N}]+/u, '')).filter(Boolean);
    const dates = lines.filter(line => /^(?:活动日期|会议日期|日期|活动时间|会议时间|时间)\s*:/.test(line) ||
      /^(?:\d{4}[年./-])?\d{1,2}[月./-]\d{1,2}(?:日|号)?(?:\s*\([^)]+\))?$/.test(line));
    const date = uniqueValue(dates.map(line => dateEvidence(line, reference)));
    const mainTimes = lines.filter(line => /^(?:会议时间|活动时间|时间)\s*:/.test(line) && sourceClockTimes(line).size);
    if (!date || mainTimes.length !== 1) return;
    const timeLine = mainTimes[0];
    const range = writtenClockRange(timeLine);
    const start = range?.start ?? uniqueValue([...sourceClockTimes(timeLine)]);
    if (!start) return;
    const sessions = lines.flatMap(line => {
      const label = line.match(/^(晚宴|晚餐|午宴|午餐|茶歇|签到|合影|分组讨论|自由交流|闭幕)(?:时间)?\s*[:：]?\s*(?=(?:(?:\d{4}[年./-])?\d{1,2}[月./-]\d{1,2}|\d{1,2}[日号]|次日|翌日|明天|后天|早上|上午|下午|晚上|傍晚|\d{1,2}\s*:))/)?.[1];
      const span = writtenClockRange(line);
      const time = span?.start ?? uniqueValue([...sourceClockTimes(line)]);
      if (!label || !time) return [];
      const venue = line.match(/(?:[,，\s])(?:地点|会场|场地)\s*:\s*([^,，。；;]+)/)?.[1].trim();
      const sessionDate = dateEvidence(line, reference) ?? (/(?:次日|翌日)/.test(line) ? offsetDate(dateFromKey(date), 1) : date);
      return [{ label, line, time, end: span?.end, venue, date: sessionDate }];
    });
    if (!sessions.length) return;
    return { date, lines, timeLine, start, end: range?.end, sessions };
  }).filter(note => note !== undefined);

  const recovered: ChatPreview[] = [];
  const consumed = new Set<number>();
  for (const note of notes) {
    const heading = note.lines.slice(0, note.lines.indexOf(note.timeLine));
    const main = uniqueValue(events.map((event, index) => {
      if (event.kind !== 'event' || consumed.has(index)) return;
      const title = compact(field(event.title, 150));
      const start = clock(event.time);
      const matchesHeading = title && heading.some(line => compact(line).includes(title));
      const matchesSession = note.sessions.some(session => title.includes(session.label));
      return !matchesSession && (matchesHeading || (notes.length === 1 && start === note.start)) ? index : undefined;
    }));
    if (main !== undefined) {
      consumed.add(main);
      const hour = Number(note.start.slice(0, 2));
      previews[main] = { ...previews[main], date: note.date, hour, minute: Number(note.start.slice(3)),
        period: chatPeriodForHour(hour), endTime: note.end, sourceText: note.lines.filter(line => line === note.timeLine ||
          dateEvidence(line, reference) === note.date || compact(line).includes(compact(field(events[main].title, 150)))).join('\n') };
    }
    for (const session of note.sessions) {
      const hour = Number(session.time.slice(0, 2));
      const item: ChatPreview = { date: session.date, hour, minute: Number(session.time.slice(3)), period: chatPeriodForHour(hour),
        endTime: session.end, text: session.venue ? `${session.label} · 地点 ${session.venue}` : session.label, deadline: false,
        sourceText: note.lines.filter(line => line === session.line || (dateEvidence(line, reference) === note.date && !sourceClockTimes(line).size)).join('\n') };
      const matches = events.flatMap((event, index) => {
        if (consumed.has(index)) return [];
        const title = field(event.title, 150);
        if (!title.includes(session.label)) return [];
        const registration = /报名|接龙|登记|回复|确认/.test(title);
        const preview = previews[index];
        if (registration) {
          const untimedRsvp = note.lines.some((line, lineIndex) => /报名|接龙|登记|回复/.test(line) &&
            (line.includes(session.label) || note.lines[lineIndex - 1]?.includes(session.label)) &&
            !dateEvidence(line, reference) && !sourceClockTimes(line).size);
          return notes.length === 1 && untimedRsvp && !preview.date && preview.hour === undefined ? [index] : [];
        }
        if (event.kind !== 'event' || (preview.date && preview.date !== session.date)) return [];
        const eventTime = clock(event.time);
        if (preview.hour !== undefined && eventTime && eventTime !== session.time) return [];
        return notes.length === 1 || eventTime === session.time ? [index] : [];
      });
      if (matches.length === 1) {
        consumed.add(matches[0]);
        previews[matches[0]] = item;
      } else {
        recovered.push(item);
      }
    }
  }
  return [...previews, ...recovered].slice(0, 24);
}

function labeledDeadline(evidence: string, reference?: string): ChatPreview | undefined {
  // OCR can render lowercase L in “ddl” as uppercase I. Require a date
  // expression and a description so ordinary prose cannot become a deadline.
  const match = evidence.normalize('NFKC').match(/^(.{1,150}?)\s*(?:dd[lI]|截止(?:时间)?)\s*[:：为]?\s*(.+)$/i);
  if (!match) return;
  const schedule = match[2].trim();
  if (!/^(?:(?:\d{4}[年./-])?\d{1,2}[月./-]\d{1,2}|\d{1,2}[日号]|今[天早晚]|明[天早晚]|后天|(?:本|这|下)?(?:周|星期)[一二三四五六日天])/.test(compact(schedule))) return;
  let date = dateEvidence(schedule, reference);
  const midnight = /(?:[日号]|今晚|明晚)(?:夜里|晚上|晚)?(?:午夜|(?:十二|12)点(?:整)?|24:00)(?:前|截止)?$/.test(schedule) &&
    !/(?:[日号])(?:早|上午|中午|下午)/.test(schedule);
  // A bare “日12点” is ambiguous. Advance only for an explicitly late-night time.
  const nextMidnight = midnight && /晚|夜|午夜|24:00/.test(schedule);
  if (nextMidnight && date) date = offsetDate(dateFromKey(date), 1);
  const clockTimes = [...sourceClockTimes(schedule.replace(/([日号])晚(?=\d|[零一二两三四五六七八九十])/g, '$1晚上'))];
  const time = nextMidnight ? '00:00' : clockTimes.length === 1 ? clockTimes[0] : undefined;
  const hour = time ? Number(time.slice(0, 2)) : undefined;
  const period = hour === undefined ? inferPeriod(schedule) ?? (/[日号]晚(?:前|截止)?$/.test(schedule) ? 'evening' : undefined) : chatPeriodForHour(hour);
  return { text: match[1].trim(), date, hour, minute: time ? Number(time.slice(3)) : undefined,
    period, deadline: true, sourceText: evidence };
}

export function previewChatEvents(output: string, source: string, reference?: string, referenceTime?: string): ChatPreview[] {
  let result: unknown;
  try { result = JSON.parse(output); }
  catch { throw Error('本地模型未返回可读取的事项，请重试。'); }
  if (!result || typeof result !== 'object' || !('events' in result) || !Array.isArray(result.events)) {
    throw Error('本地模型返回的事项格式有误，请重试。');
  }
  const original = compact(source);
  const clauses = sourceClauses(source, reference && isDateKey(reference) ? reference : undefined, clock(referenceTime));
  const events = result.events.slice(0, 24).filter((value): value is Record<string, unknown> =>
    Boolean(value && typeof value === 'object' && taskDescription(value.title, 150) &&
      (value.kind === 'event' || value.kind === 'deadline')));
  if (!events.length) return clauses.flatMap(({ text, base, document }): ChatPreview[] => {
    const item = labeledDeadline(text, base);
    return item ? [{ ...item, sourceText: [document, item.sourceText].filter(Boolean).join('\n') }] : [];
  }).slice(0, 24);
  const durationDeadline = events.length === 1 && events[0].kind === 'deadline' ? exactDurationDeadline(source) : undefined;
  const activity = events.find(event => event.kind === 'event');
  const formDeadline = events.find(event => event.kind === 'deadline' && /填表|表格|提交|报送/.test(field(event.title, 150)));
  const activityPreparation = taskDescription(activity?.preparation, 360);
  // A single notice sometimes returns the form instructions on the activity and an empty deadline.
  const movePreparation = events.length === 2 && activity && formDeadline &&
    !taskDescription(formDeadline.preparation, 360) && /填表|填[写报].{0,12}表/.test(activityPreparation);
  const previews: ChatPreview[] = [];
  const representedRows = new Set<(typeof clauses)[number]>();
  for (const event of events) {
    let title = taskDescription(event.title, 150);
    const location = field(event.location, 200);
    const address = field(event.address, 200);
    let preparation = movePreparation ? (event === formDeadline ? activityPreparation : '') : taskDescription(event.preparation, 360);
    const duration = compact(title).match(/^(\d+(?:\.\d+)?(?:小时|分钟|天))期限$/)?.[1];
    if (duration && compact(preparation) === duration + '内完成') {
      title = preparation;
      preparation = '';
    } else if (preparation && compact(title) === compact(preparation)) {
      preparation = '';
    }
    const deadline = event.kind === 'deadline';
    const proposedTime = clock(event.time);
    const byTitle = clauses.filter(clause => compact(clause.text).includes(compact(title)));
    const quote = field(event.source, 600);
    const quoteText = compact(quote);
    const quoteMatchesTitle = byTitle.length === 0 || byTitle.some(clause =>
      compact(clause.text).includes(quoteText) || quoteText.includes(compact(clause.text)));
    const oldQuote = quoteText && quoteMatchesTitle && original.includes(quoteText) ? quote : undefined;
    const quoted = oldQuote?.replace(/^【截图 \d+】\s*/, '');
    const byTime = proposedTime ? clauses.filter(clause => clause.times.has(proposedTime)) : [];
    const matching = byTitle.length ? byTitle : quote ? [] : byTime;
    const bound = matching.length === 1 ? matching[0] : events.length === 1 && clauses.length === 1 ? clauses[0] : undefined;
    const quotedClauses = quoted ? clauses.filter(clause =>
      compact(quoted).includes(compact(clause.text)) || compact(clause.text).includes(compact(quoted))) : [];
    const quotedBases = new Set(quotedClauses.map(clause => clause.base));
    const ownRow = uniqueValue(quotedClauses) ?? bound;
    const groupedRow = ownRow?.sharedDate ? ownRow : undefined;
    const offsetDuration = ownRow && afterDuration.exec(compact(ownRow.text))?.[1];
    const offset = offsetDuration ? relativeClock(offsetDuration, ownRow.base, ownRow.baseTime) : undefined;
    const agendaRow = bound?.agenda ? bound : quotedClauses.length === 1 && quotedClauses[0].agenda ? quotedClauses[0] : undefined;
    if (agendaRow) representedRows.add(agendaRow);
    const evidence = (agendaRow ?? groupedRow ?? (offsetDuration ? ownRow : undefined))?.text ??
      (oldQuote !== quoted && bound?.text ? bound.text : quoted ?? bound?.text ?? (durationDeadline ? source : ''));
    const base = (agendaRow ?? groupedRow)?.base ?? (quoted && quotedBases.size === 1 ? [...quotedBases][0] : bound?.base);
    // A screenshot often puts the title, date and time in separate rows.
    // Only borrow metadata across rows for a single extracted event in one section.
    const nearby = !agendaRow && events.length === 1 && new Set(clauses.map(clause => clause.section)).size === 1 ? clauses : [];
    const nearbyDates = new Set(nearby.map(clause => dateEvidence(clause.text, clause.base)).filter(Boolean));
    const nearbyDate = nearbyDates.size === 1 ? [...nearbyDates][0] : undefined;
    const nearbyTimes = new Set(nearbyDates.size < 2 ? nearby.flatMap(clause => [...clause.times]) : []);
    const nearbyRanges = nearbyDates.size < 2 ? nearby.map(clause => writtenClockRange(clause.text)).filter(Boolean) : [];
    const range = writtenClockRange(evidence) ?? (nearbyRanges.length === 1 ? nearbyRanges[0] : undefined);
    const labeled = deadline ? labeledDeadline(evidence, base) : undefined;
    const evidenceTimes = sourceClockTimes(evidence);
    const allDay = !deadline && agendaAllDay.test(evidence);
    const rowTime = !deadline && (agendaRow || range?.overnight) ? range?.start ?? uniqueValue([...evidenceTimes]) : undefined;
    const time = allDay ? undefined : durationDeadline?.time ?? offset?.time ?? rowTime ?? (labeled?.hour !== undefined ? chatTimeLabel(labeled.hour, labeled.minute ?? 0) : undefined) ??
      (proposedTime ? (evidenceTimes.has(proposedTime) || nearbyTimes.has(proposedTime) ? proposedTime : undefined)
        : range?.start ?? uniqueValue([...evidenceTimes]) ?? uniqueValue([...nearbyTimes]));
    const explicitDate = labeled ? labeled.date : dateEvidence(evidence, base);
    const dateText = range?.overnight ? evidence.replace(/(?:次日|翌日|第二天)\s*(?=\d{1,2}:)/, '') : evidence;
    const mentionsDate = /\d{1,2}\s*[月日号]|明天|后天|今天|明早|明晚|今早|今晚|次日|翌日|(?:周|星期)[一二三四五六日天]/.test(dateText);
    const inheritedAgenda = !mentionsDate ? agendaRow?.agenda : undefined;
    const inheritedGroup = !mentionsDate ? groupedRow?.sharedDate : undefined;
    const missingAnchor = Boolean((offsetDuration && !offset) || (groupedRow?.sharedDate && !groupedRow.sharedDate.date));
    const ambiguousDate = (event.dateStatus === 'ambiguous' && !groupedRow?.sharedDate?.date && !offset) || (missingAnchor && !explicitDate) ||
      (!explicitDate && /(?:或|还没定|待定|不确定)/.test(evidence) && mentionsDate);
    const date = ambiguousDate ? undefined : durationDeadline?.date ?? offset?.date ??
      (labeled ? labeled.date : explicitDate ?? inheritedGroup?.date ?? inheritedAgenda?.date ?? nearbyDate);
    const notice = !date && !deadline && time && events.length === 1 && nearbyDates.size === 0
      ? structuredNoticeDate(source, title, time) : undefined;
    const rangeEnd = range?.start === time ? range?.end : undefined;
    const proposedEnd = (agendaRow || range?.overnight ? rangeEnd : undefined) ?? clock(event.end) ?? rangeEnd;
    const endTime = time && !deadline && proposedEnd && (proposedEnd > time || (range?.overnight && proposedEnd === rangeEnd)) &&
      (evidenceTimes.has(proposedEnd) || nearbyTimes.has(proposedEnd)) ? proposedEnd : undefined;
    const hour = time === undefined ? undefined : Number(time.slice(0, 2));
    const mealPeriod = agendaRow && agendaBreakfast.test(evidence) ? 'morning' : undefined;
    const period = hour !== undefined ? chatPeriodForHour(hour) : allDay ? undefined :
      labeled?.period ?? inferPeriod(evidence) ?? mealPeriod ?? uniqueValue(nearby.map(clause => inferPeriod(clause.text)));
    if (allDay && !title.startsWith('全天')) title = '全天' + title;
    const locationEvidence = agendaRow ? compact(evidence) : original;
    const text = [title, location && (!agendaRow || locationEvidence.includes(compact(location))) && '地点 ' + location,
      address && locationEvidence.includes(compact(address)) && '地址 ' + address,
      preparation && '准备 ' + preparation].filter(Boolean).join(' · ');
    const agendaEvidence = inheritedAgenda && !explicitDate && evidence ? [inheritedAgenda.heading, evidence].join('\n') : undefined;
    const document = (agendaRow ?? ownRow)?.document;
    const groupEvidence = inheritedGroup && [inheritedGroup.evidence, evidence].join('\n');
    const eventEvidence = notice?.evidence ?? agendaEvidence ?? groupEvidence ?? (nearby.length > 1 ? nearby.map(clause => clause.text).join('\n') : evidence);
    const remindMinutes = explicitReminder(evidence) ?? (bound?.text ? explicitReminder(bound.text) : undefined);
    const repeat = !deadline && /(?:每天|每日)/.test(evidence) ? 'daily' : !deadline && /(?:每周|每星期)/.test(evidence) ? 'weekly' : undefined;
    previews.push({ date: ambiguousDate ? undefined : date ?? notice?.date, period, hour, ...(allDay ? { allDay:true } : {}),
      ...(ambiguousDate ? { ambiguousDate:true } : {}), ...(remindMinutes !== undefined ? { remindMinutes } : {}), ...(repeat ? { repeat } : {}),
      minute: time === undefined ? undefined : Number(time.slice(3)), endTime, deadline, text,
      sourceText: [document, eventEvidence].filter(Boolean).join('\n') || undefined });
  }
  const recovered = clauses.flatMap((row): ChatPreview[] => {
    if (!row.agenda || representedRows.has(row) || row.times.size) return [];
    const allDay = agendaAllDay.test(row.text);
    if (!allDay && !agendaBreakfast.test(row.text)) return [];
    return [{ date:row.agenda.date, ...(allDay ? { allDay:true } : { period:'morning' }),
      deadline:false, text:row.text, sourceText:[row.agenda.heading, row.text].join('\n') }];
  });
  return [...bindNoticeSchedule(source, reference, previews, events), ...recovered].slice(0, 24);
}
