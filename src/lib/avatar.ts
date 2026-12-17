export const AVATAR_MAX_FILE_BYTES = 8 * 1024 * 1024;
export const AVATAR_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

const AVATAR_OUTPUT_SIZE = 256;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export interface AvatarReadResult {
  ok: boolean;
  dataUrl?: string;
  error?: string;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image-load-failed'));
    image.src = url;
  });
}

/** Reads an image file, center-crops it to a square and returns a compact data URL. */
export async function fileToAvatarDataUrl(file: File): Promise<AvatarReadResult> {
  if (!ALLOWED_TYPES.has(file.type)) {
    return { ok: false, error: 'Поддерживаются изображения PNG, JPG, WebP или GIF' };
  }
  if (file.size > AVATAR_MAX_FILE_BYTES) {
    return { ok: false, error: 'Файл слишком большой — максимум 8 МБ' };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    if (!sourceWidth || !sourceHeight) {
      return { ok: false, error: 'Не удалось прочитать изображение' };
    }

    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_OUTPUT_SIZE;
    canvas.height = AVATAR_OUTPUT_SIZE;
    const context = canvas.getContext('2d');
    if (!context) {
      return { ok: false, error: 'Не удалось обработать изображение' };
    }

    const scale = Math.max(AVATAR_OUTPUT_SIZE / sourceWidth, AVATAR_OUTPUT_SIZE / sourceHeight);
    const drawWidth = Math.max(1, Math.round(sourceWidth * scale));
    const drawHeight = Math.max(1, Math.round(sourceHeight * scale));

    context.fillStyle = '#12265f';
    context.fillRect(0, 0, AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE);
    context.drawImage(
      image,
      Math.round((AVATAR_OUTPUT_SIZE - drawWidth) / 2),
      Math.round((AVATAR_OUTPUT_SIZE - drawHeight) / 2),
      drawWidth,
      drawHeight,
    );

    let dataUrl = canvas.toDataURL('image/webp', 0.86);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    }

    return { ok: true, dataUrl };
  } catch {
    return { ok: false, error: 'Не удалось прочитать изображение' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
