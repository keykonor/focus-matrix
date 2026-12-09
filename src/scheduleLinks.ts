import { invoke } from '@tauri-apps/api/core';
import { scheduleTextLimit } from './scheduleText';

interface Article { url: string; html: boolean; body: string }
const webLink = /https?:\/\/[^\s<>"“”`()[\]{}，。！？、；：]+/gi;
const linkAddress = (match: string) => match.replace(/[.,;!?]+$/, '');

function articleText(article: Article) {
  if (!article.html) return article.body.trim();
  // Template contents stay inert, including embedded scripts, images and frames.
  const template = document.createElement('template');
  template.innerHTML = article.body;
  const root = template.content;
  if (root.querySelector('input[type="password"]') && !root.querySelector('article')) return '';
  root.querySelectorAll('script,style,noscript,iframe,svg,nav,footer,form,template,[hidden]').forEach(el => el.remove());
  const content = root.querySelector('article,main,[role=main]') ?? root;
  content.querySelectorAll('p,div,section,li,br,h1,h2,h3,tr').forEach(el => el.after('\n'));
  return content.textContent?.replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim() ?? '';
}

export async function expandScheduleLinks(source: string, signal: AbortSignal, online = true) {
  const links = [...new Set(source.match(webLink)?.map(linkAddress) ?? [])];
  if (!links.length) return { text:source, unreadable:0 };
  signal.throwIfAborted();
  const pages = online ? await Promise.all(links.slice(0, 4).map(async url => {
    try {
      const article = await invoke<Article>('read_schedule_link', { url });
      const text = articleText(article);
      return text ? `【网页 ${new URL(article.url).hostname}】\n${text}` : '';
    } catch {
      return '';
    }
  })) : [];
  signal.throwIfAborted();
  let text = source.replace(webLink, match => match.slice(linkAddress(match).length)).trim();
  let unreadable = links.length;
  for (const page of pages) {
    if (!page || text.length + page.length + 2 > scheduleTextLimit) continue;
    text = text ? text + '\n\n' + page : page;
    unreadable--;
  }
  return { text, unreadable };
}
