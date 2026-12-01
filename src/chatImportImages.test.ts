import { unpackScheduleDrop } from './scheduleDocuments';
import { describe, expect, it } from 'vitest';
import { validateChatImages } from './chatImportImages';

describe('batch screenshots', () => {
  it('reads multiple native drag frames in order and rejects a truncated frame', async () => {
    const frame = (name: string, bytes: number[]) => {
      const label = new TextEncoder().encode(name);
      const packet = new Uint8Array(8 + label.length + bytes.length);
      const view = new DataView(packet.buffer);
      view.setUint32(0, label.length, true);
      view.setUint32(4, bytes.length, true);
      packet.set(label, 8);
      packet.set(bytes, 8 + label.length);
      return packet;
    };
    const packet = Uint8Array.of(...frame('截图.png', [17, 18]), ...frame('通知.docx', [42]));
    const files = unpackScheduleDrop(packet.buffer);
    expect(files.map(file => file.name)).toEqual(['截图.png', '通知.docx']);
    expect(await Promise.all(files.map(async file => [...new Uint8Array(await file.arrayBuffer())]))).toEqual([[17, 18], [42]]);
    expect(() => unpackScheduleDrop(packet.slice(0, -1).buffer)).toThrow('文件数据不完整');
  });

  it('limits the number of queued files', () => {
    const file = new File(['image'], 'screenshot.png', { type: 'image/png' });
    expect(() => validateChatImages(Array(8).fill(file))).not.toThrow();
    expect(() => validateChatImages(Array(9).fill(file))).toThrow('每批最多添加 8 张截图');
  });
});
