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
}

export function readerUrl(text: string) {
  try {
    const url = new URL(text);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function readerBlocks(text: string) {
  const blocks: ReaderBlock[] = [];
  let section = '';
  const lines = text.replace(/<heartbeat\b[^>]*>[\s\S]*?(?:<\/heartbeat>|$)/gi, '').split(/\r?\n/);
  lines.forEach((line, i) => {
    const raw = line.trim();
    if (!raw) return;
    const heading = raw.match(/^(#{1,6})\s+(.+)$/);
    const visible = (heading?.[2] ?? raw).replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\*\*|__|^\s*[-*]\s+|[*\x60]/g, '').trim();
    if (heading && heading[1].length <= 2) section = visible;
    blocks.push({ line: i + 1, raw, text: visible, level: heading?.[1].length ?? 0, section });
  });
  return blocks;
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
