import { monthDays, shiftMonth } from '../calendarModel';
import { issueLabel, type ReaderBlock, type ReaderIssue } from '../readerContent';

interface ReaderSidebarProps {
  today: string;
  month: string;
  date: string;
  issues: ReaderIssue[];
  current?: ReaderIssue;
  headings: ReaderBlock[];
  onMonth: (month: string) => void;
  onDate: (date: string) => void;
  onIssue: (issue: ReaderIssue) => void;
  onJump: (line: number) => void;
}

export function ReaderSidebar({ today, month, date, issues, current, headings, onMonth, onDate, onIssue, onJump }: ReaderSidebarProps) {
  const counts = new Map<string, number>();
  for (const issue of issues) counts.set(issue.date, (counts.get(issue.date) ?? 0) + 1);
  const editions = issues.filter(issue => issue.date === date);
  const [year, monthNumber] = month.split('-').map(Number);
  return <aside className="reader-sidebar" aria-label="选刊与目录">
    <section className="reader-issue-calendar" aria-label="刊期日历">
      <header className="reader-month">
        <h3>{year} 年 {monthNumber} 月</h3>
        <button type="button" aria-label="阅读室上个月" onClick={() => onMonth(shiftMonth(month, -1))}>‹</button>
        <button type="button" aria-label="阅读室回到今天" onClick={() => onDate(today)}>今天</button>
        <button type="button" aria-label="阅读室下个月" onClick={() => onMonth(shiftMonth(month, 1))}>›</button>
      </header>
      <div className="reader-month-grid">
        {[...'一二三四五六日'].map(day => <span key={day} aria-hidden="true">{day}</span>)}
        {monthDays(month).map(day => {
          if (day > month + '-31') return null;
          if (!day.startsWith(month)) return <span key={day} aria-hidden="true" />;
          const count = counts.get(day) ?? 0;
          return <button key={day} type="button" data-issue-date={day} data-has-issue={count ? 'true' : undefined}
            aria-label={`${day}，${count} 篇日报`} aria-current={day === today ? 'date' : undefined}
            aria-pressed={day === date} onClick={() => onDate(day)}>{Number(day.slice(8))}</button>;
        })}
      </div>
    </section>
    <section className="reader-editions" aria-label="日期刊期">
      <h3>{date} · {editions.length} 篇日报</h3>
      {editions.length > 0 && <ul>{editions.map(issue => <li key={issue.publicationId}>
        <button type="button" title={issueLabel(issue)} data-issue-id={issue.publicationId} aria-current={issue === current ? 'true' : undefined}
          onClick={() => onIssue(issue)}>{issueLabel(issue)}</button>
      </li>)}</ul>}
    </section>
    {headings.length > 0 && <nav className="reader-toc" aria-label="本期目录">
      <h3>本期目录</h3>
      <ul>{headings.map(heading => <li key={heading.line}>
        <button type="button" data-jump-line={heading.line} data-heading-level={heading.level} onClick={() => onJump(heading.line)}>{heading.text}</button>
      </li>)}</ul>
    </nav>}
  </aside>;
}
