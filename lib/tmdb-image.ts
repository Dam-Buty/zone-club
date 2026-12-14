import { readFile, writeFile, mkdir } from 'fs/promises'
import { join } from 'path'

// Octets des images TMDB, avec le cache disque partagé par la route des affiches et par le Hess Quizz.
// Le cache survit aux redémarrages grâce au volume monté.
const CACHE_DIR = process.env.POSTER_CACHE_DIR || join(process.cwd(), '.poster-cache')

// Tailles TMDB valides
const VALID_SIZES = new Set(['w92', 'w154', 'w185', 'w200', 'w342', 'w500', 'w780', 'w1280', 'original'])

export class TmdbImageError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'TmdbImageError'
    this.status = status
  }
}

export async function getTmdbImageBytes(
  size: string,
  path: string,
): Promise<{ bytes: Buffer; contentType: string; cache: 'HIT' | 'MISS' }> {
  if (!VALID_SIZES.has(size)) throw new TmdbImageError('Invalid size', 400)

  // Le chemin doit ressembler à /aBcDeFg123.jpg
  if (!/^\/[a-zA-Z0-9]+\.\w+$/.test(path)) throw new TmdbImageError('Invalid path', 400)

  const cacheKey = `${size}${path}`
  const cachePath = join(CACHE_DIR, size, path.slice(1))

  // Cache disque d'abord
  try {
    const cached = await readFile(cachePath)
    const ext = path.split('.').pop()?.toLowerCase()
    const contentType = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png'
    return { bytes: cached, contentType, cache: 'HIT' }
  } catch {
    // Absent du cache : on va chercher chez TMDB
  }

  try {
    const res = await fetch(`https://image.tmdb.org/t/p/${cacheKey}`)
    if (!res.ok) throw new TmdbImageError('TMDB fetch failed', res.status)

    const buffer = Buffer.from(await res.arrayBuffer())
    const contentType = res.headers.get('content-type') || 'image/jpeg'

    // Écriture du cache sans bloquer ni faire échouer la requête
    mkdir(join(CACHE_DIR, size), { recursive: true })
      .then(() => writeFile(cachePath, buffer))
      .catch(() => {})

    return { bytes: buffer, contentType, cache: 'MISS' }
  } catch (err) {
    if (err instanceof TmdbImageError) throw err
    throw new TmdbImageError('Fetch error', 502)
  }
}
