import { invoke } from '@tauri-apps/api/core';
import { localDateKey } from './calendarModel';
import { importDate, issueLabel, type ReaderIssue } from './readerContent';

export interface ReaderLibrary { directory: string; revision: string; issues: ReaderIssue[] }
const prefix = 'zhixu.reader.';
export function readerSetting(key: string) { return localStorage.getItem(prefix + key) ?? ''; }
export function saveReaderSetting(key: string, value: string) { localStorage.setItem(prefix + key, value); }

export function readLibrary(directory = readerSetting('directory')) {
  return invoke<ReaderLibrary>('read_reader_library', { directory: directory || null, revision: null });
}

export function readLibraryUpdate(directory: string, revision: string) {
  return invoke<ReaderLibrary | null>('read_reader_library', { directory: directory || null, revision: revision || null });
}

export function observeReaderLibrary(
  load: (revision: string) => Promise<ReaderLibrary | null>,
  onResult: (library: ReaderLibrary | null) => void,
  onError: (error: unknown) => void,
  revision = '',
) {
  let pending = false;
  let stopped = false;

  async function refresh() {
    if (pending || stopped) return;
    pending = true;
    try {
      const library = await load(revision);
      if (stopped) return;
      if (library) revision = library.revision;
      onResult(library);
    } catch (error) {
      if (!stopped) onError(error);
    } finally {
      pending = false;
    }
  }

  void refresh();
  const timer = setInterval(refresh, 3000);
  return { refresh, stop() { stopped = true; clearInterval(timer); } };
}
export function manualIssues(): ReaderIssue[] {
  const stored = readerSetting('imports');
  return stored ? JSON.parse(stored) : [];
}
export async function loadReaderHomeSummary() {
  const manual = manualIssues();
  const issued = await readLibrary().catch(() => ({ issues: [] as ReaderIssue[] }));
  const latest = issued.issues[0] ?? manual[0];
  const previous = [...issued.issues, ...manual].find(item => item.publicationId === readerSetting('current'));
  const position = previous && Number(readerSetting('percent.' + previous.publicationId));
  return { latest: latest ? issueLabel(latest) : '', lastRead: previous ? issueLabel(previous) + ' · ' + (position || 0) + '%' : '' };
}

interface LegacyIssue { id?: string; publicationId?: string; date?: string; text?: string; published?: boolean }
interface Backup {
  schema?: string;
  state?: {
    issues?: LegacyIssue[]; currentId?: string; positions?: Record<string, { y?: number }>;
    size?: number; theme?: string; dark?: boolean;
  };
}

export async function importReaderFile(file: File, published: ReaderIssue[]) {
  const content = await file.text();
  if (!content.trim()) throw new Error('文件内容为空。');
  const isBackup = /\.json$/i.test(file.name);
  const backup: Backup = isBackup ? JSON.parse(content) : {};
  const state = backup.state;
  if (isBackup && (backup.schema !== 'ai-daily-reader/backup' || !Array.isArray(state?.issues))) {
    throw new Error('请选择阅读室导出的 JSON 备份或 Markdown、TXT 原稿。');
  }
  const oldIssues: LegacyIssue[] = state?.issues ?? [{ text: content }];
  const next = manualIssues();
  const today = localDateKey();
  let selected = '';
  const positions: [string, string][] = [];
  for (const old of oldIssues) {
    if (typeof old?.text !== 'string' || !old.text.trim()) continue;
    let issue = [...published, ...next].find(i => i.text === old.text || i.publicationId === old.publicationId);
    if (!issue && !old.published) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(old.text));
      const id = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
      issue = { publicationId: 'import-' + id, date: importDate(old.text, today), edition: 1, text: old.text };
      next.unshift(issue);
    }
    if (!issue) continue;
    if (!selected || old.id === state?.currentId) selected = issue.publicationId;
    const y = old.id && state?.positions?.[old.id]?.y;
    if (typeof y === 'number' && Number.isFinite(y) && y >= 0) positions.push(['scroll.' + issue.publicationId, String(y)]);
  }
  saveReaderSetting('imports', JSON.stringify(next));
  for (const [key, value] of positions) saveReaderSetting(key, value);
  if (typeof state?.size === 'number' && Number.isFinite(state.size)) saveReaderSetting('size', String(Math.min(30, Math.max(18, state.size))));
  const theme = state?.theme || (state?.dark ? 'dark' : '');
  if (theme && ['dark', 'light', 'green', 'paper'].includes(theme)) saveReaderSetting('theme', theme);
  return { selected, issues: next };
}
