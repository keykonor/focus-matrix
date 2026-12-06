import { Fragment, type MouseEvent, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { readerUrl, type ReaderBlock } from '../readerContent';

type LinkError = (value: string) => void;

function openLink(url: string, onError: LinkError) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    void invoke('open_task_link', { url }).catch(error => onError(String(error)));
  };
}

function inline(value: string, onError: LinkError): ReactNode[] {
  const nodes: ReactNode[] = [];
  const token = /(!?)\[([^\]]*)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|\x60([^\x60]+)\x60|\*([^*\n]+)\*|https?:\/\/[^\s<>()\]，。；]+/g;
  let start = 0;
  for (const match of value.matchAll(token)) {
    nodes.push(value.slice(start, match.index));
    const [all, image, label, target, strong, code, emphasis] = match;
    const key = match.index;
    if (strong) nodes.push(<strong key={key}>{inline(strong, onError)}</strong>);
    else if (code) nodes.push(<code key={key}>{code}</code>);
    else if (emphasis) nodes.push(<em key={key}>{emphasis}</em>);
    else {
      const url = readerUrl(target ?? all);
      if (!url) nodes.push(label ?? all);
      else if (image) nodes.push(<a key={key} href={url} onClick={openLink(url, onError)}><img src={url} alt={label} loading="lazy" referrerPolicy="no-referrer" /></a>);
      else nodes.push(<a key={key} href={url} onClick={openLink(url, onError)}>{label || url}</a>);
    }
    start = key + all.length;
  }
  nodes.push(value.slice(start));
  return nodes;
}

const listItem = /^(?:(\d+)[.)]|[-+*])\s+(.+)$/;
const rule = /^(?:-{3,}|\*{3,}|_{3,})$/;
const imageExtension = /\.(?:png|jpe?g|webp|gif|avif)(?:[?#]|$)/i;
const sourceLabel = /^(?:图片来源|配图来源)/;
const exactLink = /^\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)$/;
const columns = (raw: string) => raw.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));

function parseImage(raw: string) {
  const wrap = raw.match(/^\[!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)\]\((https?:\/\/[^)\s]+)\)$/);
  const image = wrap ?? raw.match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)$/);
  const attached = raw.match(exactLink);
  const parts = image ?? (attached && imageExtension.test(attached[2]) && !sourceLabel.test(attached[1]) ? attached : null);
  const url = parts && readerUrl(parts[2]);
  return url && parts ? { label: parts[1], url, source: wrap ? readerUrl(wrap[3]) : '' } : undefined;
}

function imageSource(blocks: ReaderBlock[], index: number, url: string) {
  let end = index + 1;
  while (end < blocks.length && !blocks[end].level) end++;
  for (const block of blocks.slice(index + 1, Math.min(index + 4, end))) {
    const caption = block.raw.match(exactLink);
    const source = caption && sourceLabel.test(caption[1]) && readerUrl(caption[2]);
    if (source) return source;
    if (parseImage(block.raw)) break;
  }
  let start = index;
  while (start > 0 && !blocks[start].level) start--;
  const sources = blocks.slice(start, end).filter(block => !parseImage(block.raw))
    .flatMap(block => [...block.raw.matchAll(/(?<!!)\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g)])
    .map(([, label, href]) => ({ label, href: readerUrl(href) }))
    .filter(link => link.href && link.href !== url && !imageExtension.test(link.href));
  return sources.find(source => /官方|原文|原始/.test(source.label))?.href ?? sources[0]?.href ?? url;
}

function tableHeader(blocks: ReaderBlock[], index: number) {
  const raw = blocks[index].raw;
  if (!raw.includes('|') || !blocks[index + 1]) return false;
  const header = columns(raw);
  const separator = columns(blocks[index + 1].raw);
  return header.length >= 2 && header.length === separator.length && separator.every(cell => /^:?-{3,}:?$/.test(cell));
}

function isParagraph(blocks: ReaderBlock[], index: number) {
  const { raw, level } = blocks[index];
  return !level && !raw.startsWith('>') && !listItem.test(raw) && !rule.test(raw)
    && !tableHeader(blocks, index) && !parseImage(raw);
}

const location = ({ line }: ReaderBlock) => ({ 'data-reader-line': line, id: 'reader-line-' + line });

export function ReaderMarkdown({ blocks, onError }: { blocks: ReaderBlock[]; onError: LinkError }) {
  const items: ReactNode[] = [];
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    const { line, raw, level } = block;
    const props = location(block);
    const image = parseImage(raw);
    const item = raw.match(listItem);
    if (level) {
      const Heading = level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3';
      items.push(<Heading key={line} {...props}>
        {block.recency && <span className="reader-recency" data-recency={block.recency}>{block.recency === 'today' ? '今日' : '非今日'}</span>}
        {inline(raw.replace(/^#+\s+/, ''), onError)}
      </Heading>);
    } else if (image) {
      const source = image.source || imageSource(blocks, index, image.url);
      const attribution = blocks[index + 1]?.raw.match(exactLink);
      const captionBlock = !image.source && attribution && sourceLabel.test(attribution[1]) && readerUrl(attribution[2]) === source
        ? blocks[++index] : undefined;
      items.push(<figure key={line} {...props}>
        <a href={source} onClick={openLink(source, onError)}><img src={image.url} alt={image.label}
          loading="lazy" referrerPolicy="no-referrer" /></a>
        <figcaption {...(captionBlock ? location(captionBlock) : {})}>{image.label} · <a href={source} onClick={openLink(source, onError)}>打开图片来源</a></figcaption>
      </figure>);
    } else if (tableHeader(blocks, index)) {
      const header = columns(raw);
      index++;
      const rows: ReaderBlock[] = [];
      while (blocks[index + 1]?.raw.includes('|') && columns(blocks[index + 1].raw).length === header.length) rows.push(blocks[++index]);
      items.push(<div className="reader-table" key={line}><table><thead><tr {...props}>{header.map((cell, i) => <th scope="col" key={i}>{inline(cell, onError)}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.line} {...location(row)}>{columns(row.raw).map((cell, i) => <td key={i}>{inline(cell, onError)}</td>)}</tr>)}</tbody></table></div>);
    } else if (item) {
      const ordered = !!item[1];
      const Tag = ordered ? 'ol' : 'ul';
      const lines: { block: ReaderBlock; text: string }[] = [{ block, text: item[2] }];
      while (blocks[index + 1]?.line === blocks[index].line + 1) {
        const next = blocks[index + 1].raw.match(listItem);
        if (!next || !!next[1] !== ordered) break;
        lines.push({ block: blocks[++index], text: next[2] });
      }
      items.push(<Tag key={line}>{lines.map(row => <li key={row.block.line} {...location(row.block)}>{inline(row.text, onError)}</li>)}</Tag>);
    } else if (rule.test(raw)) {
      items.push(<hr key={line} {...props} />);
    } else if (raw.startsWith('>')) {
      const quote = [block];
      while (blocks[index + 1]?.line === blocks[index].line + 1 && blocks[index + 1].raw.startsWith('>')) quote.push(blocks[++index]);
      items.push(<blockquote key={line}>{quote.map((row, i) => <Fragment key={row.line}>{i > 0 && <br />}
        <span {...location(row)}>{inline(row.raw.slice(1).trim(), onError)}</span></Fragment>)}</blockquote>);
    } else {
      const paragraph = [block];
      while (blocks[index + 1]?.line === blocks[index].line + 1 && isParagraph(blocks, index + 1)) paragraph.push(blocks[++index]);
      items.push(<p key={line} {...props}>{inline(raw, onError)}{paragraph.slice(1).map(row => <Fragment key={row.line}><br />
        <span {...location(row)}>{inline(row.raw, onError)}</span></Fragment>)}</p>);
    }
  }
  return <Fragment>{items}</Fragment>;
}
