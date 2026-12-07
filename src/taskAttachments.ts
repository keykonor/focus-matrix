import { invoke } from '@tauri-apps/api/core';
import { imageIds, visibleTaskText, withTaskImages } from './taskImages';
import { taskDocuments, withDocuments, type TaskDocument } from './taskDocuments';

export type ImportedTaskFile = TaskDocument & { kind?: 'image' | 'document' };
export const taskAttachmentTypes = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.rtf,.odt,.ods,.odp,.png,.jpg,.jpeg,.gif,.webp';

export async function importTaskFiles(files: File[]): Promise<ImportedTaskFile[]> {
  if (files.length > 64) throw Error('每次最多添加 64 个文件。');
  const selection = files.map(file => ({
    file, image: /\.(png|jpe?g|gif|webp)$/i.test(file.name) || file.type.startsWith('image/'),
  }));
  if (selection.some(({ file, image }) => file.size > (image ? 10 : 20) * 1024 * 1024)) {
    throw Error('附件超过大小限制（图片 10 MB，文档 20 MB）。');
  }
  const imported: ImportedTaskFile[] = [];
  for (const { file, image } of selection) {
    const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
    const id = await invoke<string>(image ? 'save_task_image' : 'save_task_document', { bytes, name: file.name });
    imported.push({ id, name: file.name, kind: image ? 'image' : 'document' });
  }
  return imported;
}

export function appendTaskAttachments(current: string, files: ImportedTaskFile[]): string {
  return withDocuments(
    withTaskImages(visibleTaskText(current), [...imageIds(current), ...files.filter(file => file.kind === 'image').map(file => file.id)]),
    [...taskDocuments(current), ...files.filter(file => file.kind !== 'image')],
  );
}
