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
