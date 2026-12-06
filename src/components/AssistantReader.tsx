import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { excerptDate, excerptSource, issueLabel, questionContext, readerBlocks, searchBlocks, type ReaderBlock, type ReaderIssue } from '../readerContent';
import { importReaderFile, manualIssues, observeReaderLibrary, readLibraryUpdate, readerSetting, saveReaderSetting } from '../readerLibrary';
import { ReaderMarkdown } from './ReaderMarkdown';
import { ReaderSidebar } from './ReaderSidebar';
import './assistantReader.css';

export { loadReaderHomeSummary } from '../readerLibrary';
interface ReaderActions {
  onExtract: (text: string, date: string, source: string) => void;
  onExcerpt?: (text: string, date: string, source: string) => void | Promise<void>;
}

interface ReaderArticleProps extends ReaderActions {
  issue: ReaderIssue;
  blocks: ReaderBlock[];
  headings: ReaderBlock[];
  expanded: boolean;
  article: RefObject<HTMLElement | null>;
  jump: (line: number) => void;
}

function ReaderArticle({ issue, blocks, headings, expanded, article, jump, onExtract, onExcerpt }: ReaderArticleProps) {
  const [selection, setSelection] = useState({ text: '', line: 0 });
  const [query, setQuery] = useState('');
  const [hit, setHit] = useState(-1);
  const matches = useMemo(() => searchBlocks(blocks, query), [blocks, query]);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [asking, setAsking] = useState(false);
  const alive = useRef(false);
  const source = selection.text ? excerptSource(issue, blocks, selection.line) : '';
  useLayoutEffect(() => {
    alive.current = true;
    const el = article.current!;
    el.scrollTop = Number(readerSetting('scroll.' + issue.publicationId)) || 0;
    return () => { alive.current = false; };
  }, [issue.publicationId]);
  function remember() {
    const el = article.current!;
    const maximum = el.scrollHeight - el.clientHeight;
    saveReaderSetting('scroll.' + issue.publicationId, String(el.scrollTop));
    saveReaderSetting('percent.' + issue.publicationId, String(maximum > 0 ? Math.round(100 * el.scrollTop / maximum) : 0));
  }
  function captureSelection() {
    const selected = window.getSelection();
    const range = selected?.rangeCount ? selected.getRangeAt(0) : null;
    if (!range || !article.current?.contains(range.commonAncestorContainer)) return;
    const node = range.startContainer;
    const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
    const line = element?.closest('[data-reader-line]')?.getAttribute('data-reader-line');
    setSelection({ text: selected!.toString().trim(), line: Number(line) || blocks[0]?.line || 1 });
    setNotice('');
  }
  function findNext(delta: number) {
    if (!matches.length) return;
    const next = hit < 0 ? (delta > 0 ? 0 : matches.length - 1) : (hit + delta + matches.length) % matches.length;
    setHit(next);
    jump(matches[next].line);
  }
  async function ask() {
    if (!question.trim() || busy) return;
    setBusy(true); setAnswer(''); setNotice('');
    try {
      const context = questionContext(blocks, question, selection.text);
      const result = await invoke<string>('ask_reader', { question, context });
      if (alive.current) setAnswer(result);
    } catch (e) { if (alive.current) setNotice(String(e)); }
    finally { if (alive.current) setBusy(false); }
  }
  return <div className="reader-work">
    <div className="reader-tools">
      {!expanded && <label>本期目录 <select aria-label="本期目录" value="" onChange={e => jump(Number(e.target.value))}><option value="">跳到章节</option>
        {headings.map(b => <option key={b.line} value={b.line}>{b.text}</option>)}</select></label>}
      <div className="reader-find">
        <input type="search" aria-label="搜索本期正文" placeholder="搜索本期正文" value={query}
          onChange={e => { setQuery(e.target.value); setHit(-1); }} onKeyDown={e => { if (e.key === 'Enter') findNext(e.shiftKey ? -1 : 1); }} />
        {query && <><span aria-live="polite">{hit >= 0 ? (hit + 1) + '/' : ''}{matches.length} 段</span>
          <button disabled={!matches.length} aria-label="上一处" onClick={() => findNext(-1)}>↑</button>
          <button disabled={!matches.length} aria-label="下一处" onClick={() => findNext(1)}>↓</button></>}
      </div>
      <button onClick={() => setAsking(!asking)} aria-expanded={asking}>问本机模型</button>
    </div>
    <article aria-label="本期正文" ref={article} tabIndex={0} className="reader-body" onScroll={remember}
      onMouseUp={captureSelection} onKeyUp={captureSelection} onTouchEnd={() => requestAnimationFrame(captureSelection)}>
      <div className="reader-mail-paper"><ReaderMarkdown blocks={blocks} onError={setNotice} /></div>
    </article>
    {selection.text && <div className="reader-selection">
      <span title={selection.text}>“{selection.text}”</span>
      <button onClick={() => onExtract(selection.text, excerptDate(issue, blocks, selection.line), source)}>安排</button>
      <button onClick={() => { setQuery(selection.text); setHit(-1); }}>查找选段</button>
      {onExcerpt && <button onClick={async () => {
        try { await onExcerpt(selection.text, issue.date, source); if (alive.current) setNotice('已加入个人日报摘录。'); }
        catch (e) { if (alive.current) setNotice(String(e)); }
      }}>加入日报</button>}
    </div>}
    {asking && <section className="reader-ask" aria-label="本机阅读问答">
      <form onSubmit={e => { e.preventDefault(); void ask(); }}>
        <input aria-label="阅读问题" placeholder={selection.text ? '围绕选中段落提问…' : '围绕本期内容提问…'} maxLength={2000} value={question} onChange={e => setQuestion(e.target.value)} />
        <button disabled={busy || !question.trim()}>{busy ? '思考中…' : '提问'}</button>
      </form>
      {answer && <div className="reader-answer" aria-live="polite">{answer}</div>}
    </section>}
    {notice && <p className="reader-notice" role="status">{notice}</p>}
  </div>;
}

export function AssistantReader({ onExtract, onExcerpt, active, expanded, today }: ReaderActions & { active: boolean; expanded: boolean; today: string }) {
  const [published, setPublished] = useState<ReaderIssue[]>([]);
  const [manual, setManual] = useState(manualIssues);
  const [id, setId] = useState(() => readerSetting('current'));
  const [message, setMessage] = useState('');
  const [syncError, setSyncError] = useState('');
  const loadedRevision = useRef({ directory: '', revision: '' });
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [directory, setDirectory] = useState(() => readerSetting('directory'));
  const [viewedMonth, setViewedMonth] = useState<string>();
  const [emptyDate, setEmptyDate] = useState<string>();
  const filePicker = useRef<HTMLInputElement>(null);
  const article = useRef<HTMLElement>(null);
  const issues = [...published, ...manual.filter(m => !published.some(p => p.text === m.text))];
  const current = issues.find(item => item.publicationId === id) ?? issues[0];
  const selectedDate = (expanded ? emptyDate : undefined) ?? current?.date ?? today;
  const shown = expanded && emptyDate ? issues.find(issue => issue.date === emptyDate) : current;
  const blocks = useMemo(() => shown ? readerBlocks(shown.text, shown.date) : [], [shown?.text, shown?.date]);
  const newest = published[0];
  const headings = blocks.filter(block => block.level >= 1 && block.level <= 3 && block.text);
  const selectIssue = (issue: ReaderIssue) => {
    setId(issue.publicationId);
    setEmptyDate(undefined);
    setViewedMonth(undefined);
  };
  const selectDate = (date: string) => {
    const edition = current?.date === date ? current : issues.find(issue => issue.date === date);
    if (edition) selectIssue(edition);
    else {
      setEmptyDate(date);
      setViewedMonth(undefined);
    }
  };
  const jump = (line: number) =>
    article.current?.querySelector('[data-reader-line="' + line + '"]')?.scrollIntoView({ block: 'start' });
  useEffect(() => {
    if (!active) return;
    const cached = loadedRevision.current;
    const previous = cached.directory === directory ? cached.revision : '';
    if (!previous) setLoading(true);
    const watcher = observeReaderLibrary(
      previousRevision => readLibraryUpdate(directory, previousRevision),
      library => {
        if (library) {
          loadedRevision.current = { directory, revision: library.revision };
          setPublished(library.issues);
          saveReaderSetting('directory', directory);
        }
        setSyncError('');
        setLoading(false);
      },
      error => {
        setSyncError('无法读取已发布刊期。' + String(error));
        setLoading(false);
      },
      previous,
    );
    window.addEventListener('focus', watcher.refresh);
    document.addEventListener('visibilitychange', watcher.refresh);
    return () => {
      watcher.stop();
      window.removeEventListener('focus', watcher.refresh);
      document.removeEventListener('visibilitychange', watcher.refresh);
    };
  }, [active, directory, revision]);
  useEffect(() => {
    if (!current || loading) return;
    if (id !== current.publicationId) setId(current.publicationId);
    saveReaderSetting('current', current.publicationId);
  }, [current?.publicationId, id, loading]);
  async function choose() {
    try {
      const path = await invoke<string | null>('choose_reader_directory');
      if (path) { setDirectory(path); setRevision(v => v + 1); }
    } catch (error) { setMessage(String(error)); }
  }
  const theme = readerSetting('theme');
  const size = Number(readerSetting('size'));
  return <section className={'assistant-reader reader-theme-' + theme} aria-label="阅读室">
    <header className="reader-header"><div><h2>阅读室</h2>
      {!expanded && <select aria-label="选择刊期" value={current?.publicationId ?? ''} onChange={e => {
        const issue = issues.find(item => item.publicationId === e.target.value);
        if (issue) selectIssue(issue);
      }}>
        {issues.map(i => <option key={i.publicationId} value={i.publicationId}>{issueLabel(i)}</option>)}
        {!issues.length && <option value="">暂无刊期</option>}
      </select>}</div>
      <div className="reader-actions">
        {newest && shown?.publicationId !== newest.publicationId &&
          <button onClick={() => selectIssue(newest)}>查看最新刊期 · {newest.date}</button>}
        <button onClick={() => {
          loadedRevision.current = { directory, revision: '' };
          setRevision(v => v + 1);
        }} disabled={loading}>{loading ? '读取中…' : '刷新刊期'}</button>
        <button onClick={() => void choose()}>选择资料目录</button>
        <button onClick={() => filePicker.current?.click()}>导入旧稿</button>
        <input type="file" hidden ref={filePicker} accept=".md,.markdown,.txt,.json" onChange={async e => {
          const file = e.target.files?.[0]; e.target.value = '';
          if (!file) return;
          try {
            const result = await importReaderFile(file, published);
            setManual(result.issues);
            const imported = [...published, ...result.issues].find(issue => issue.publicationId === result.selected);
            if (imported) selectIssue(imported);
            setMessage('已导入 ' + file.name);
          } catch (error) { setMessage('导入失败。' + String(error)); }
        }} /></div></header>
    {syncError && <p role="status" className="reader-notice">{syncError}</p>}
    {message && <p role="status" className="reader-notice">{message}</p>}
    <div className="reader-layout">
      {expanded && <ReaderSidebar today={today} month={viewedMonth ?? selectedDate.slice(0, 7)} date={selectedDate}
        issues={issues} current={shown} headings={headings} onMonth={setViewedMonth} onDate={selectDate} onIssue={selectIssue} onJump={jump} />}
      <div className="reader-issue" style={size ? { '--reader-mail-size': size + 'px' } as CSSProperties : undefined}>
        {shown ? <ReaderArticle key={shown.publicationId} issue={shown} blocks={blocks} headings={headings}
          expanded={expanded} article={article} jump={jump} onExtract={onExtract} onExcerpt={onExcerpt} />
          : !loading && <p className="reader-empty">{issues.length || emptyDate ? '当天暂无日报。选择带圆点的日期查看。'
            : '选择 ai-daily-reader 的资料目录，或导入 Markdown、TXT 原稿及阅读室 JSON 备份。'}</p>}
      </div>
    </div>
  </section>;
}
