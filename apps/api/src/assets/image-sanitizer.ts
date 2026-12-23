import { BadRequestException } from '@nestjs/common';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
export const MAX_DIMENSION = 4096;

export interface SanitizedImage {
  data: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
}

/**
 * Validates by magic bytes (never trusts filename/Content-Type), decodes, applies EXIF
 * orientation, then re-encodes. Re-encoding drops ALL metadata (EXIF, GPS, XMP, ICC comments)
 * and any trailing/polyglot payload.
 */
export async function sanitizeImage(input: Buffer, maxBytes: number): Promise<SanitizedImage> {
  if (input.length === 0 || input.length > maxBytes) throw new BadRequestException('File size not allowed');
  const ft = await fileTypeFromBuffer(input);
  if (!ft || !ALLOWED.has(ft.mime)) throw new BadRequestException('Unsupported image type');
  try {
    const img = sharp(input, { failOn: 'error', limitInputPixels: 50_000_000 }).rotate().resize({
      width: MAX_DIMENSION,
      height: MAX_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true,
    });
    // WebP stays WebP (keeps alpha, far smaller than PNG: try-on results and product shots arrive as WebP)
    if (ft.mime === 'image/webp') {
      const { data, info } = await img.webp({ quality: 88, alphaQuality: 100 }).toBuffer({ resolveWithObject: true });
      return { data, mimeType: 'image/webp', width: info.width, height: info.height };
    }
    const keepAlpha = ft.mime === 'image/png';
    const { data, info } = keepAlpha
      ? await img.png({ compressionLevel: 8 }).toBuffer({ resolveWithObject: true })
      : await img.jpeg({ quality: 90, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    return { data, mimeType: keepAlpha ? 'image/png' : 'image/jpeg', width: info.width, height: info.height };
  } catch {
    throw new BadRequestException('Image could not be decoded');
  }
}
