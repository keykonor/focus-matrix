import type { ChatPreview } from './chatImport';

export const scheduleTextLimit = 48_000;
const chunkSize = 6000;
const overlap = 400;

export function splitScheduleText(source: string): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < source.length) {
    let end = Math.min(start + chunkSize, source.length);
    if (end < source.length) {
      const line = source.lastIndexOf('\n', end - 1);
      if (line >= end - 1000) end = line + 1;
      else if (/[\uD800-\uDBFF]/.test(source[end - 1])) end--;
    }
    const chunk = source.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end === source.length) break;
    const line = source.lastIndexOf('\n', end - overlap);
    start = line >= end - overlap * 2 ? line + 1 : end - overlap;
    if (/[\uDC00-\uDFFF]/.test(source[start])) start--;
  }
  return chunks;
}

export function scheduleBatches(sources: readonly { name?: string; text: string }[]) {
  const batches: { text: string; document: boolean }[] = [];
  for (const source of sources) {
    const name = source.name?.replace(/[\r\n】]/g, ' ').slice(0, 255);
    for (const chunk of splitScheduleText(source.text)) {
      const text = name ? `【文档 ${name}】\n${chunk}` : chunk;
      const batch = batches.at(-1);
      if (batch && batch.text.length + text.length + 2 <= chunkSize) {
        batch.text += '\n\n' + text;
        batch.document ||= Boolean(name);
      } else {
        batches.push({ text, document:Boolean(name) });
      }
    }
  }
  return batches;
}

export function mergeSchedulePreviews(entries: ChatPreview[]): ChatPreview[] {
  const unique = new Map<string, ChatPreview>();
  for (const entry of entries) {
    const text = entry.text.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/[。.!！]+$/, '');
    const key = JSON.stringify([entry.date, entry.period, entry.hour, entry.minute, entry.endTime, Boolean(entry.deadline), text]);
    if (!unique.has(key)) unique.set(key, entry);
  }
  return [...unique.values()];
}
