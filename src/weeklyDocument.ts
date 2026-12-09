import { strToU8, zipSync } from 'fflate';

export interface WeeklyDocumentBlock { type: 'heading' | 'paragraph' | 'bullet'; text: string }
const section = /^(任务完成(?:情况)?|行程与侧重点|节奏与状态|给自己的鼓励|下周提醒)(?:[：:]\s*(.*))?$/;
const listMarker = /^(?:[-+*•]\s+|(?:\d{1,3}|[一二三四五六七八九十]+)[.．)、]\s*)/;

export function weeklyDocumentBlocks(report: string): WeeklyDocumentBlock[] {
  return report.split(/\r?\n/).flatMap((line): WeeklyDocumentBlock[] => {
    const trimmed = line.trim();
    if (!trimmed || /^(?:`{3,}|~{3,}|[-_*]{3,}$|\|[|: -]+$)/.test(trimmed)) return [];
    const heading = /^#{1,6}\s+/.test(trimmed);
    const bullet = listMarker.test(trimmed);
    let text = trimmed.replace(/^#{1,6}\s+|^>\s*/, '').replace(listMarker, '')
      .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/(\*\*|__|~~|`|\*|_)(\S(?:.*?\S)?)\1/g, '$2').trim();
    if (!text || /^(?:本周复盘|每周复盘|周复盘)[：:]?$/.test(text)) return [];
    if (text.startsWith('|') && text.endsWith('|')) {
      text = text.slice(1, -1).split('|').map(cell => cell.trim()).join(' · ');
    }
    const label = section.exec(text);
    if (label) return [{ type: 'heading', text: label[1] }, ...(label[2] ? [{ type: 'paragraph' as const, text: label[2] }] : [])];
    return [{ type: heading ? 'heading' : bullet ? 'bullet' : 'paragraph', text }];
  });
}

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const officeRel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const xmlChars: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const safeXml = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/[&<>]/g, character => xmlChars[character]);

function paragraph(text: string, style = 'Normal'): string {
  return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${safeXml(text)}</w:t></w:r></w:p>`;
}

export function createWeeklyDocx(range: string, blocks: WeeklyDocumentBlock[]): Uint8Array {
  const body = paragraph('本周复盘', 'Title') + paragraph(range, 'Subtitle') +
    blocks.map(block => paragraph(block.type === 'bullet' ? '•  ' + block.text : block.text,
      block.type === 'heading' ? 'Heading1' : block.type === 'bullet' ? 'ReviewBullet' : 'Normal')).join('');
  const parts = {
    '[Content_Types].xml': `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
    </Types>`,
    '_rels/.rels': `${xml}<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${officeRel}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `${xml}<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${officeRel}/styles" Target="styles.xml"/></Relationships>`,
    'word/document.xml': `${xml}<w:document xmlns:w="${word}"><w:body>${body}
      <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1250" w:right="1250" w:bottom="1250" w:left="1250" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>
    </w:body></w:document>`,
    'word/styles.xml': `${xml}<w:styles xmlns:w="${word}">
      <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="140" w:line="350" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Aptos" w:hAnsi="Aptos" w:eastAsia="Microsoft YaHei"/><w:sz w:val="22"/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="42"/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="280"/></w:pPr><w:rPr><w:color w:val="525D66"/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="100"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="ReviewBullet"><w:name w:val="Review bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="360" w:hanging="200"/></w:pPr></w:style>
    </w:styles>`,
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, content]) => [name, strToU8(content)])));
}
