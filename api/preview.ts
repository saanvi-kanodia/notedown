/* Looks up the title, description and picture a web page publishes about itself, for link previews.
   A browser may not read other sites' pages, so this runs on the server: Vercel serves it at /api/preview,
   and vite.config.ts serves the same code while running locally. Nothing is stored. */

import { lookup as dnsLookup } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import type { Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

export interface Preview {
  title: string
  description: string
  image: string
  site: string
}

const TIMEOUT = 8000
const MAX_REDIRECTS = 4
const MAX_HTML = 1_500_000

/* ---------- Only public addresses ---------- */

const blocked = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4')
// Ranges inside 2000::/3 that are reserved or can carry a private IPv4 address.
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) blocked.addSubnet(net, bits, 'ipv6')
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

export function isPublic(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return !blocked.check(ip, 'ipv4')
  if (kind === 6) return globalV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6')
  return false
}

/** The connection uses the very address checked here, so a name cannot change its answer in between. */
const publicLookup: LookupFunction = (host, options, done) => {
  dnsLookup(host, { ...options, all: true }, (err, found) => {
    if (err) return done(err, '')
    const list = found as unknown as { address: string; family: number }[]
    if (!list.length || !list.every((a) => isPublic(a.address))) return done(new Error('not a public address'), '')
    if (options.all) done(null, list)
    else done(null, list[0].address, list[0].family)
  })
}

export function allowedUrl(value: string, base?: URL): URL | null {
  let url: URL
  try {
    url = new URL(value, base)
  } catch {
    return null
  }
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return null
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && !isPublic(host)) return null
  return url
}

/* ---------- Fetching ---------- */

function request(url: URL, signal: AbortSignal): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const get = url.protocol === 'https:' ? https.get : http.get
    get(
      url,
      {
        signal,
        lookup: publicLookup,
        agent: false,
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; NoteDownPreview/1.0)',
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'en',
          'accept-encoding': 'gzip, deflate, br',
        },
      },
      resolve,
    ).on('error', reject)
  })
}

/** Reads the page up to the end of its head, where these details live, and never more than the cap. */
async function readHead(res: http.IncomingMessage): Promise<string> {
  const enc = (res.headers['content-encoding'] ?? '').trim().toLowerCase()
  const unzip = enc === 'gzip' || enc === 'x-gzip' ? createGunzip() : enc === 'br' ? createBrotliDecompress() : enc === 'deflate' ? createInflate() : null
  let body: Readable = res
  if (unzip) {
    res.on('error', (e) => unzip.destroy(e))
    body = res.pipe(unzip)
  }
  const chunks: Buffer[] = []
  let size = 0
  let tail = ''
  try {
    for await (const chunk of body as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      size += chunk.length
      const seen = tail + chunk.toString('latin1')
      if (size >= MAX_HTML || /<\/head/i.test(seen)) break
      tail = seen.slice(-8)
    }
  } finally {
    res.destroy()
    unzip?.destroy()
  }
  const bytes = Buffer.concat(chunks).subarray(0, MAX_HTML)
  const charset =
    /charset=["']?([\w-]+)/i.exec(res.headers['content-type'] ?? '')?.[1] ?? /<meta[^>]{0,200}charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 4096).toString('latin1'))?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

/* ---------- Reading the details ---------- */

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•',
}
/** Accented letters are a letter and an accent: &eacute; is e + ´. */
const ACCENT: Record<string, string> = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', ring: '\u030a', cedil: '\u0327' }
const named = (name: string) => {
  const accent = ACCENT[name.slice(1).toLowerCase()]
  return accent ? (name[0] + accent).normalize('NFC') : NAMED[name.toLowerCase()]
}
const decode = (s: string) =>
  s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, dec, hex, name) => {
    if (name) return named(name) ?? all
    const code = dec ? Number(dec) : parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
const clean = (s: string | undefined, max: number) => {
  const chars = [...decode(s ?? '').replace(/\s+/g, ' ').trim()]
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : chars.join('')
}

export function readPreview(html: string, url: URL): Preview | null {
  const meta = new Map<string, string>()
  const lower = html.toLowerCase()
  let at = 0
  for (let n = 0; n < 400 && (at = lower.indexOf('<meta', at)) !== -1; n++) {
    at += 5
    const attrs = new Map<string, string>()
    // One attribute at a time, so a ">" inside a quoted value does not end the tag early.
    const attr = /[\s/]*(?:([^\s=>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?|(>))/y
    const tag = html.slice(at, at + 8000)
    for (let m = attr.exec(tag); m && !m[5]; m = attr.exec(tag)) attrs.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '')
    const key = (attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase()
    const value = attrs.get('content')?.trim()
    if (key && value && !meta.has(key)) meta.set(key, value)
  }
  const open = /<title(?:\s[^>]{0,300})?>/i.exec(html)
  let title = ''
  if (open) {
    const from = open.index + open[0].length
    const to = lower.indexOf('</title', from)
    if (to !== -1) title = html.slice(from, Math.min(to, from + 2000))
  }
  const pick = (...keys: string[]) => keys.map((k) => meta.get(k)).find(Boolean)

  const found = clean(pick('og:title', 'twitter:title') ?? title, 200)
  if (!found) return null
  const src = pick('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src')
  const image = src ? allowedUrl(decode(src), url) : null
  // The app loads pictures over https only.
  if (image) image.protocol = 'https:'
  return {
    title: found,
    description: clean(pick('og:description', 'twitter:description', 'description'), 300),
    image: image && image.href.length <= 2000 ? image.href : '',
    site: clean(pick('og:site_name'), 80) || url.hostname.replace(/^www\./, ''),
  }
}

export async function lookUp(address: string): Promise<Preview | null> {
  const signal = AbortSignal.timeout(TIMEOUT)
  let url = allowedUrl(address)
  for (let hop = 0; url && hop <= MAX_REDIRECTS; hop++) {
    const res = await request(url, signal)
    const status = res.statusCode ?? 0
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy()
      url = allowedUrl(res.headers.location, url)
      continue
    }
    if (status !== 200 || !/^\s*(text\/html|application\/xhtml\+xml)/i.test(res.headers['content-type'] ?? '')) {
      res.destroy()
      return null
    }
    return readPreview(await readHead(res), url)
  }
  return null
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

/** The address comes in the body, not the web address, so it stays out of request logs. */
export async function POST(req: Request): Promise<Response> {
  // Only this site's own pages may ask; asking as JSON also makes browsers block other sites.
  const from = req.headers.get('sec-fetch-site')
  if (from && from !== 'same-origin') return reply(403, { error: 'forbidden' })
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return reply(415, { error: 'json only' })
  let address: unknown
  try {
    const text = await req.text()
    if (text.length > 5000) return reply(413, { error: 'too long' })
    address = (JSON.parse(text) as { url?: unknown } | null)?.url
  } catch {
    return reply(400, { error: 'bad request' })
  }
  if (typeof address !== 'string' || !allowedUrl(address)) return reply(400, { error: 'bad address' })
  try {
    const preview = await lookUp(address)
    return preview ? reply(200, preview) : reply(404, { error: 'no preview' })
  } catch {
    // Unreachable, too slow or not public: the reason is not passed on.
    return reply(404, { error: 'no preview' })
  }
}
