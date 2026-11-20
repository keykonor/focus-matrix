import { Fragment, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { readerUrl, type ReaderBlock } from '../readerContent';

type LinkError = (value: string) => void;
function inline(value: string, onError: LinkError): ReactNode[] {
  const nodes: ReactNode[] = [];
  const token = /(!?)\[([^\]]*)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|\x60([^\x60]+)\x60|\*([^*\n]+)\*|https?:\/\/[^\s<>()\]，。；]+/g;
  let start = 0;
  for (const match of value.matchAll(token)) {
    nodes.push(value.slice(start, match.index));
    const [all, image, label, target, strong, code, emphasis] = match;
    const key = match.index;
    if (strong) nodes.push(<strong key={key}>{strong}</strong>);
    else if (code) nodes.push(<code key={key}>{code}</code>);
    else if (emphasis) nodes.push(<em key={key}>{emphasis}</em>);
    else {
      const url = readerUrl(target ?? all);
      if (!url) nodes.push(label ?? all);
      else if (image) nodes.push(<img key={key} src={url} alt={label} loading="lazy" referrerPolicy="no-referrer" />);
      else nodes.push(<a key={key} href={url} onClick={e => {
        e.preventDefault();
        void invoke('open_task_link', { url }).catch(error => onError(String(error)));
      }}>{label || url}</a>);
    }
    start = key + all.length;
  }
  nodes.push(value.slice(start));
  return nodes;
}

const cells = (raw: string) => raw.replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
export function ReaderMarkdown({ blocks, onError }: { blocks: ReaderBlock[]; onError: LinkError }) {
  const items: ReactNode[] = [];
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    const { line, raw, level } = block;
    const props = { 'data-reader-line': line, id: 'reader-line-' + line };
    if (raw.startsWith('|') && /^\|?\s*:?-+:?\s*\|/.test(blocks[index + 1]?.raw ?? '')) {
      index++;
      const rows: ReaderBlock[] = [];
      while (blocks[index + 1]?.raw.startsWith('|')) rows.push(blocks[++index]);
      items.push(<div className="reader-table" key={line}><table><thead><tr {...props}>{cells(raw).map((cell, i) => <th key={i}>{inline(cell, onError)}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.line} data-reader-line={row.line} id={'reader-line-' + row.line}>{cells(row.raw).map((cell, i) => <td key={i}>{inline(cell, onError)}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    if (/^[-*_]{3,}$/.test(raw)) { items.push(<hr key={line} {...props} />); continue; }
    if (level) {
      const Heading = (['h2', 'h3', 'h4', 'h5', 'h6', 'h6'] as const)[level - 1];
      items.push(<Heading key={line} {...props}>{inline(raw.replace(/^#+\s+/, ''), onError)}</Heading>);
      continue;
    }
    const ordered = /^\d+[.)]\s+/.test(raw);
    const list = ordered ? /^\d+[.)]\s+/ : /^[-*+]\s+/;
    if (list.test(raw)) {
      const Tag = ordered ? 'ol' : 'ul';
      const lines = [block];
      while (blocks[index + 1] && list.test(blocks[index + 1].raw)) lines.push(blocks[++index]);
      items.push(<Tag key={line}>{lines.map(item => <li key={item.line} data-reader-line={item.line} id={'reader-line-' + item.line}>{inline(item.raw.replace(list, ''), onError)}</li>)}</Tag>);
      continue;
    }
    if (raw.startsWith('>')) items.push(<blockquote key={line} {...props}>{inline(raw.replace(/^>\s?/, ''), onError)}</blockquote>);
    else items.push(<p key={line} {...props}>{inline(raw, onError)}</p>);
  }
  return <Fragment>{items}</Fragment>;
}
