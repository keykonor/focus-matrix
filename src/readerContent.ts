import { isDateKey } from './calendarModel';

export interface ReaderIssue {
  publicationId: string;
  date: string;
  edition: number;
  text: string;
}
export interface ReaderBlock {
  line: number;
  raw: string;
  text: string;
  level: number;
  section: string;
  recency?: 'today' | 'earlier';
}

export function readerUrl(text: string) {
  try {
    const url = new URL(text);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

const story = /^\d{1,2}\s*(?:[｜|、．]|\.\s+)\s*\S/;
const storyDateField = /^消息日期\s*[:：]\s*(\d{4}-\d{2}-\d{2})$/;
const windowNote = /^(?:检索范围|时效性?说明)(?:\s|[:：]|$)/;
const headerMetadata = /^(?:日报短标题|判断短标题|信息截止|信息范围|(?:重点|优先)检索(?:窗口)?|重点窗口|补充(?:窗口|观察(?:窗口)?)|本(?:次|期)精选)(?:\s|[:：]|$)/;
const headerSection = /^(?:(?:今日)?核心判断|(?:今日)?重要情报总览)/;

function dateTag(blocks: ReaderBlock[], index: number, issueDate: string): ReaderBlock['recency'] {
  const heading = blocks[index];
  let event = false;
  let inferred: string | undefined;
  for (let i = index + 1; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.level && (block.level <= heading.level || story.test(block.text))) break;
    const metadata = block.text.match(storyDateField)?.[1];
    if (metadata) return isDateKey(metadata) ? (metadata === issueDate ? 'today' : 'earlier') : undefined;
    if (block.text.startsWith('【')) event = block.text.startsWith('【事件】');
    if (inferred || (!event && !/^(?:原始日期|(?:20\d{2}\s*年\s*)?\d{1,2}\s*月)/.test(block.text))) continue;
    const date = block.text.match(/(?<!\d)(?:(20\d{2})\s*[年/-]\s*)?(\d{1,2})\s*(?:月\s*(\d{1,2})\s*日|[-/]\s*(\d{1,2})(?!\d))/);
    if (!date) continue;
    const month = Number(date[2]);
    const year = date[1] ? Number(date[1]) : Number(issueDate.slice(0, 4)) - Number(month > Number(issueDate.slice(5, 7)));
    const candidate = [year, String(month).padStart(2, '0'), (date[3] ?? date[4]).padStart(2, '0')].join('-');
    if (isDateKey(candidate)) inferred = candidate;
  }
  return inferred ? (inferred === issueDate ? 'today' : 'earlier') : undefined;
}

export function readerBlocks(text: string, issueDate?: string) {
  const blocks: ReaderBlock[] = [];
  let section = '';
  let header = true;
  let skippingNote = false;
  const dailyIssueDate = /^#\s+《?AI\s*前沿发展日报/im.test(text) ? issueDate : undefined;
  const lines = text.replace(/<heartbeat\b[^>]*>[\s\S]*?(?:<\/heartbeat>|$)/gi, '').split(/\r?\n/);
  lines.forEach((line, i) => {
    const raw = line.trim();
    const plain = raw.replace(/^>+\s*/, '').replaceAll('**', '').trim();
    const heading = raw.match(/^(#{1,6})\s+(.+)$/);
    if (!raw || heading || headerSection.test(plain) || raw.startsWith('- ') || raw.startsWith('|')) skippingNote = false;
    if (heading && heading[1].length > 1) header = false;
    if (dailyIssueDate && windowNote.test(plain)) skippingNote = true;
    if (!raw || skippingNote || (dailyIssueDate && header && headerMetadata.test(plain))) return;
    const visible = (heading?.[2] ?? raw).replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\*\*|__|^\s*[-*]\s+|[*\x60]/g, '').trim();
    if (heading && heading[1].length <= 2) section = visible;
    blocks.push({ line: i + 1, raw, text: visible, level: heading?.[1].length ?? 0, section });
  });
  if (!dailyIssueDate) return blocks;
  for (const [index, block] of blocks.entries()) {
    if (block.level >= 2 && story.test(block.text)) block.recency = dateTag(blocks, index, dailyIssueDate);
  }
  return blocks.filter(block => !storyDateField.test(block.text));
}

export function excerptDate(issue: ReaderIssue, blocks: ReaderBlock[], line: number) {
  const index = blocks.findIndex(block => block.line === line);
  for (let i = index; i >= 0; i--) {
    const block = blocks[i];
    const reference = block.text.match(/(?:参考日期|通知日期|发送日期|原文日期)\s*[:：]\s*(.+)/);
    if (reference) return importDate(reference[1], issue.date);
    if (block.level > 0 && block.level <= 2) break;
  }
  return issue.date;
}

export function issueLabel(issue: ReaderIssue) {
  const intro = issue.text.slice(0, 500);
  const title = intro.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? '阅读稿';
  const number = intro.match(/第\s*[\d一二三四五六七八九十百]+\s*期/)?.[0];
  return [title, number, issue.date, issue.edition > 1 ? '版本 ' + issue.edition : ''].filter(Boolean).join(' · ');
}

export function searchBlocks(blocks: ReaderBlock[], query: string) {
  const needle = query.trim().toLocaleLowerCase();
  return needle ? blocks.filter(block => block.text.toLocaleLowerCase().includes(needle)) : [];
}

export function excerptSource(issue: ReaderIssue, blocks: ReaderBlock[], line: number) {
  const section = blocks.find(block => block.line === line)?.section;
  const links = new Set<string>();
  for (const block of blocks.filter(block => block.section === section)) {
    for (const match of block.raw.matchAll(/(?<!!)\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)) {
      const url = readerUrl(match[1]);
      if (url) links.add(url);
    }
  }
  return [issueLabel(issue), section, issue.publicationId + '#L' + line, ...[...links].slice(0, 4)].filter(Boolean).join(' · ');
}

export function questionContext(blocks: ReaderBlock[], query: string, selection: string) {
  const lower = query.toLocaleLowerCase();
  const terms = new Set(lower.match(/[a-z0-9]+/g) ?? []);
  for (const [word] of lower.matchAll(/[\p{Script=Han}]+/gu)) {
    if (word.length === 1) terms.add(word);
    for (let i = 0; i + 1 < word.length; i++) terms.add(word.slice(i, i + 2));
  }
  const ranked = blocks.map(block => {
    const value = (block.text + ' ' + block.section).toLocaleLowerCase();
    const score = [...terms].reduce((sum, term) => sum + Number(value.includes(term)), 0);
    return { block, score };
  }).filter(item => item.score).sort((a, b) => b.score - a.score);
  const candidates = ranked.length ? ranked.slice(0, 10).map(item => item.block) : blocks;
  const evidence = candidates.map(block => 'L' + block.line + ' ' + block.text).join('\n');
  return [selection ? '选段：' + selection.slice(0, 4500) : '', evidence].filter(Boolean).join('\n').slice(0, 11000);
}

export function importDate(text: string, today: string) {
  const header = text.split(/\r?\n/).filter(Boolean).slice(0, 2).join(' ');
  const date = header.match(/\b(\d{4})\s*[-年/.]\s*(\d{1,2})\s*[-月/.]\s*(\d{1,2})/);
  if (!date) return today;
  const key = [date[1], date[2].padStart(2, '0'), date[3].padStart(2, '0')].join('-');
  return isDateKey(key) ? key : today;
}
