import { NextRequest, NextResponse } from 'next/server'
import { getTmdbImageBytes, TmdbImageError } from '@/lib/tmdb-image'

// Browser cache: 30 days (posters are immutable per TMDB path)
const BROWSER_CACHE = 'public, max-age=2592000, immutable'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const segments = (await params).path
  if (!segments || segments.length < 2) {
    return NextResponse.json({ error: 'Missing size/path' }, { status: 400 })
  }

  const size = segments[0]
  const posterPath = '/' + segments.slice(1).join('/')

  try {
    const { bytes, contentType, cache } = await getTmdbImageBytes(size, posterPath)
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': BROWSER_CACHE,
        'X-Poster-Cache': cache,
      },
    })
  } catch (err) {
    if (err instanceof TmdbImageError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    return NextResponse.json({ error: 'Fetch error' }, { status: 502 })
  }
}
