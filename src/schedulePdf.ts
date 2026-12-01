import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { scheduleTextLimit } from './scheduleText';

GlobalWorkerOptions.workerSrc = workerUrl;

export async function pdfText(data: Uint8Array, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const assets = new URL('pdf-text/', document.baseURI);
  const task = getDocument({
    data, cMapUrl: assets.href + 'cmaps/', cMapPacked: true, standardFontDataUrl: assets.href + 'standard_fonts/',
    isEvalSupported: false, useSystemFonts: false,
  });
  let destruction: Promise<void> | undefined;
  const destroy = () => { destruction ??= task.destroy().catch(() => undefined); };
  signal.addEventListener('abort', destroy, { once: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 120) throw Error('PDF 超过 120 页，请拆分后导入。');
    const pages: string[] = [];
    let length = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
      length += text.length + 2;
      if (length > scheduleTextLimit) throw Error('PDF 正文超过 48,000 字，请拆分后导入。');
      pages.push(text);
      page.cleanup();
    }
    return pages.join('\n\n');
  } finally {
    signal.removeEventListener('abort', destroy);
    destroy();
    await destruction;
  }
}
