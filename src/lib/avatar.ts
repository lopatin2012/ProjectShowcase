export const AVATAR_MAX_FILE_BYTES = 8 * 1024 * 1024;
export const AVATAR_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

const AVATAR_OUTPUT_SIZE = 256;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export interface AvatarReadResult {
  ok: boolean;
  dataUrl?: string;
  error?: string;
}

const TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function resolveImageType(file: File): string {
  if (file.type && ALLOWED_TYPES.has(file.type)) return file.type;
  if (!file.type || file.type === 'application/octet-stream') {
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    return TYPE_BY_EXTENSION[extension] ?? file.type;
  }
  return file.type;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('file-read-failed'));
    reader.readAsDataURL(file);
  });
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
  const imageType = resolveImageType(file);
  if (!ALLOWED_TYPES.has(imageType)) {
    return { ok: false, error: 'Поддерживаются изображения PNG, JPG, WebP или GIF' };
  }
  if (file.size > AVATAR_MAX_FILE_BYTES) {
    return { ok: false, error: 'Файл слишком большой — максимум 8 МБ' };
  }

  try {
    // Data URL instead of URL.createObjectURL: CSP standalone-сервера разрешает
    // img-src 'self' data: и блокирует blob:, из-за чего загрузка аватара падала.
    const sourceUrl = await readFileAsDataUrl(file);
    const image = await loadImage(sourceUrl);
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
  }
}
