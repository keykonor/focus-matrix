const MB = 1024 * 1024;
export const chatImageLimits = { count: 8, fileBytes: 10 * MB, batchBytes: 32 * MB };

export function validateChatImages(files: readonly File[]): void {
  const { count, fileBytes, batchBytes } = chatImageLimits;
  if (files.length > count) throw Error('每批最多添加 8 张截图。');
  if (files.some(file => !file.size || file.size > fileBytes)) throw Error('每张截图必须非空且不超过 10 MB。');
  if (files.some(file => !/^image\/(?:png|jpeg|webp)$/.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name))) {
    throw Error('请选择 PNG、JPEG 或 WebP 截图。');
  }
  if (files.reduce((bytes, file) => bytes + file.size, 0) > batchBytes) throw Error('每批截图合计不能超过 32 MB。');
}

export async function encodeChatImages(files: File[], signal: AbortSignal): Promise<string[]> {
  const images: string[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    const bitmap = await createImageBitmap(file);
    let image: Blob = file;
    try {
      const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
      if (scale < 1 || file.size > 1.5 * MB || !/^image\/(?:jpeg|png)$/.test(file.type)) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d', { alpha:false });
        if (!context) throw Error('无法读取图片像素。');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('无法压缩截图。')), 'image/jpeg', 0.9));
      }
    } finally { bitmap.close(); }
    if (image.size > 1.5 * MB) throw Error('图片压缩后仍超出视觉模型传输限制。');
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(image);
    });
    signal.throwIfAborted();
    images.push(data);
  }
  return images;
}
