import { unzipSync } from 'fflate';
import { scheduleTextLimit } from './scheduleText';

export const scheduleDocumentAccept = '.docx,.pdf,.txt,.md,.csv';
const extensions = scheduleDocumentAccept.split(',');
const documentBytes = 20 * 1024 * 1024;

export function isScheduleDocument(file: File): boolean {
  return extensions.some(ext => file.name.toLowerCase().endsWith(ext));
}

export function validateScheduleDocuments(files: readonly File[]): void {
  if (files.length > 4) throw Error('每批最多添加 4 份文档。');
  if (files.some(file => !isScheduleDocument(file))) throw Error('请选择 DOCX、文本型 PDF、TXT、MD 或 CSV。');
  if (files.some(file => !file.size || file.size > documentBytes)) throw Error('每份文档必须非空且不超过 20 MB。');
}

function wordText(bytes: Uint8Array): string {
  const parts = unzipSync(bytes, { filter: file => file.name === 'word/document.xml' &&
    file.originalSize <= 4 * 1024 * 1024 && file.size <= 4 * 1024 * 1024 });
  if (!parts['word/document.xml']) throw Error('无法读取 Word 正文，文件可能受保护或正文过大。');
  const xml = new TextDecoder().decode(parts['word/document.xml']);
  if (/<!DOCTYPE/i.test(xml)) throw Error('不支持包含外部定义的 Word 文档。');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const namespace = document.documentElement.namespaceURI;
  const body = document.getElementsByTagNameNS(namespace, 'body')[0];
  if (!body) throw Error('无法读取 Word 正文，请确认文件是有效的 DOCX。');
  const lines: string[] = [];
  let previousRow: Element | null = null;
  for (const paragraph of body.getElementsByTagNameNS(namespace, 'p')) {
    const text = Array.from(paragraph.getElementsByTagNameNS(namespace, '*'), node =>
      node.localName === 't' ? node.textContent : node.localName === 'tab' ? ' ' : node.localName === 'br' ? '\n' : '').join('');
    if (!text.trim()) continue;
    let row = paragraph.parentElement;
    while (row && row !== body && row.localName !== 'tr') row = row.parentElement;
    if (row === body) row = null;
    if (row && row === previousRow) lines[lines.length - 1] += ' | ' + text;
    else lines.push(text);
    previousRow = row;
  }
  return lines.join('\n');
}

function plainText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030', { fatal: true }).decode(bytes); }
}

export async function readScheduleDocument(file: File, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  validateScheduleDocuments([file]);
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const name = file.name.toLowerCase();
  const text = (name.endsWith('.pdf') ? await (await import('./schedulePdf')).pdfText(bytes, signal) :
    name.endsWith('.docx') ? wordText(bytes) : plainText(bytes)).trim();
  if (!text) throw Error('文档没有可读取的文字。扫描件可截图后用 OCR。');
  if (text.length > scheduleTextLimit) throw Error('文档正文超过 48,000 字，请拆分后导入。');
  return text;
}

export function unpackScheduleDrop(buffer: ArrayBuffer): File[] {
  const files: File[] = [];
  const view = new DataView(buffer);
  for (let offset = 0; offset < buffer.byteLength;) {
    if (buffer.byteLength - offset < 8 || files.length >= 12) throw Error('拖入的文件数据不完整。');
    const nameSize = view.getUint32(offset, true);
    const size = view.getUint32(offset + 4, true);
    offset += 8;
    if (!nameSize || nameSize > 1024 || !size || size > documentBytes || nameSize + size > buffer.byteLength - offset) {
      throw Error('拖入的文件数据不完整。');
    }
    const name = new TextDecoder().decode(new Uint8Array(buffer, offset, nameSize));
    offset += nameSize;
    files.push(new File([buffer.slice(offset, offset + size)], name));
    offset += size;
  }
  return files;
}
