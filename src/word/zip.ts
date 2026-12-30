/* A .docx file is a zip of small text files and pictures. These two functions pack and unpack one. */

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(data: Uint8Array) {
  let c = 0xffffffff
  for (const b of data) c = TABLE[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

type Bytes = Uint8Array<ArrayBuffer>

export function writeZip(files: { name: string; data: Bytes | string }[]): Blob {
  const enc = new TextEncoder()
  const parts: Bytes[] = []
  const index: Bytes[] = []
  let at = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data
    const crc = crc32(data)
    // The same fields go in front of the file and in the list at the end.
    const fields = (v: DataView, o: number) => {
      v.setUint16(o, 20, true) // version needed
      v.setUint16(o + 2, 0x0800, true) // names are UTF-8
      v.setUint16(o + 4, 0, true) // stored as it is
      v.setUint16(o + 6, 0, true)
      v.setUint16(o + 8, 0x21, true) // 1 January 1980
      v.setUint32(o + 10, crc, true)
      v.setUint32(o + 14, data.length, true)
      v.setUint32(o + 18, data.length, true)
      v.setUint16(o + 22, name.length, true)
    }
    const head = new Uint8Array(30 + name.length)
    const hv = new DataView(head.buffer)
    hv.setUint32(0, 0x04034b50, true)
    fields(hv, 4)
    head.set(name, 30)
    const entry = new Uint8Array(46 + name.length)
    const ev = new DataView(entry.buffer)
    ev.setUint32(0, 0x02014b50, true)
    ev.setUint16(4, 20, true)
    fields(ev, 6)
    ev.setUint32(42, at, true)
    entry.set(name, 46)
    parts.push(head, data)
    index.push(entry)
    at += head.length + data.length
  }
  const size = index.reduce((n, e) => n + e.length, 0)
  const end = new Uint8Array(22)
  const v = new DataView(end.buffer)
  v.setUint32(0, 0x06054b50, true)
  v.setUint16(8, files.length, true)
  v.setUint16(10, files.length, true)
  v.setUint32(12, size, true)
  v.setUint32(16, at, true)
  return new Blob([...parts, ...index, end])
}

/** A small file can claim to unpack into gigabytes; this much is plenty for a document. */
const MAX_UNPACKED = 300_000_000

export interface Zip {
  has: (name: string) => boolean
  bytes: (name: string) => Promise<Bytes | null>
  text: (name: string) => Promise<string | null>
}

export function readZip(buf: ArrayBuffer): Zip {
  const v = new DataView(buf)
  let end = buf.byteLength - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('not a zip')
  const entries = new Map<string, { method: number; packed: number; at: number }>()
  const dec = new TextDecoder()
  let p = v.getUint32(end + 16, true)
  for (let n = v.getUint16(end + 10, true); n > 0 && v.getUint32(p, true) === 0x02014b50; n--) {
    const len = v.getUint16(p + 28, true)
    entries.set(dec.decode(new Uint8Array(buf, p + 46, len)).replace(/^\//, ''), { method: v.getUint16(p + 10, true), packed: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) })
    p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
  }
  let left = MAX_UNPACKED
  const bytes = async (name: string): Promise<Bytes | null> => {
    const e = entries.get(name)
    if (!e) return null
    const from = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true)
    const raw = new Uint8Array(buf, from, e.packed)
    if (e.method === 0) return raw
    if (e.method !== 8) throw new Error('unknown packing')
    const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
    const chunks: Bytes[] = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      left -= value.length
      if (left < 0) {
        void reader.cancel()
        throw new Error('too large')
      }
      chunks.push(value as Bytes)
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer())
  }
  return {
    has: (name) => entries.has(name),
    bytes,
    text: async (name) => {
      const b = await bytes(name)
      return b && new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8').decode(b)
    },
  }
}
