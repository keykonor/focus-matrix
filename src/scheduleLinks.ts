import { invoke } from '@tauri-apps/api/core';
import { scheduleTextLimit } from './scheduleText';

interface Article { url: string; html: boolean; body: string }

function articleText(article: Article) {
  if (!article.html) return article.body.trim();
  // Template contents stay inert, including embedded scripts, images and frames.
  const template = document.createElement('template');
  template.innerHTML = article.body;
  const root = template.content;
  root.querySelectorAll('script,style,noscript,iframe,svg,nav,footer,form,template,[hidden]').forEach(el => el.remove());
  const content = root.querySelector('article,main,[role=main]') ?? root;
  content.querySelectorAll('p,div,section,li,br,h1,h2,h3,tr').forEach(el => el.after('\n'));
  return content.textContent?.replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim() ?? '';
}

export async function expandScheduleLinks(source: string, signal: AbortSignal) {
  const links = [...new Set(source.split(/\r?\n/).map(line => line.trim()).filter(line => /^https?:\/\/\S+$/i.test(line)))];
  if (links.length > 4) throw Error('每批最多读取 4 个网页链接。');
  const sections = [source];
  for (const url of links) {
    signal.throwIfAborted();
    const article = await invoke<Article>('read_schedule_link', { url });
    signal.throwIfAborted();
    const text = articleText(article);
    if (!text) throw Error('网页没有可读取的正文，请粘贴相关段落或截图。');
    sections.push('【网页 ' + article.url + '】\n' + text);
    if (sections.join('\n\n').length > scheduleTextLimit) throw Error('本批正文超过 48,000 字，请分批导入。');
  }
  return sections.join('\n\n');
}
