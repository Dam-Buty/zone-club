import sharp from 'sharp'
import type { RelCrop } from './quiz-compose'

// Le Hess Quizz : images servies à la borne. Le détail recadré ne révèle pas l'image entière.

const DETAIL_WIDTH = 640
const REVEAL_WIDTH = 960

// Fenêtre en fractions de l'image, bornée à l'image, convertie en pixels entiers.
export async function cropDetail(bytes: Buffer, crop: RelCrop): Promise<Buffer> {
  const { width, height } = await sharp(bytes).metadata()
  if (!width || !height) throw new Error('Image illisible')
  const w = Math.min(width, Math.max(1, Math.round(crop.w * width)))
  const h = Math.min(height, Math.max(1, Math.round(crop.h * height)))
  const left = Math.min(width - w, Math.max(0, Math.round(crop.x * width)))
  const top = Math.min(height - h, Math.max(0, Math.round(crop.y * height)))
  return sharp(bytes)
    .extract({ left, top, width: w, height: h })
    .resize({ width: DETAIL_WIDTH })
    .jpeg()
    .toBuffer()
}

export async function revealImage(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes).resize({ width: REVEAL_WIDTH }).jpeg().toBuffer()
}
