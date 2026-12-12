import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const buildDir = path.resolve(__dirname, '..', 'build')
fs.mkdirSync(buildDir, { recursive: true })

function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

/**
 * Renders a crisp high-DPI macOS/Windows squircle DeskPulse icon PNG buffer at any size.
 */
function renderIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  const half = size / 2
  const pad = size * 0.06
  const boxHalf = half - pad
  const radius = size * 0.22

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1)
    raw[rowStart] = 0
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4
      const cx = x + 0.5 - half
      const cy = y + 0.5 - half

      // Signed distance to rounded square (Apple squircle approximation)
      const qx = Math.abs(cx) - (boxHalf - radius)
      const qy = Math.abs(cy) - (boxHalf - radius)
      const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius

      if (outDist > 1.2) continue
      const edgeAlpha = outDist > -0.5 ? Math.max(0, Math.min(1, 0.5 - outDist)) : 1

      // Rich VisionOS obsidian-indigo to sky-cyan gradient background
      const u = (x / size) * 0.65 + (y / size) * 0.35
      let r = 24 + u * 26
      let g = 28 + u * 54
      let b = 68 + u * 115

      // Radial vibrant indigo-cyan core glow
      const distNorm = Math.hypot(cx, cy) / boxHalf
      const radialGlow = Math.max(0, 1 - distNorm * 1.08)
      r += radialGlow * (99 - r) * 0.78
      g += radialGlow * (132 - g) * 0.78
      b += radialGlow * (250 - b) * 0.92

      // Top-left glossy specular sheen
      const sheenDist = Math.hypot(cx + boxHalf * 0.32, cy + boxHalf * 0.42) / (boxHalf * 0.95)
      const sheen = Math.max(0, 1 - sheenDist)
      r += sheen * sheen * 75
      g += sheen * sheen * 95
      b += sheen * sheen * 110

      // Outer pulse ring (luminous white-cyan)
      const ringRadius = boxHalf * 0.52
      const ringThick = boxHalf * 0.082
      const ringDiff = Math.abs(Math.hypot(cx, cy) - ringRadius)
      if (ringDiff < ringThick + 1.2) {
        const ringAlpha = Math.max(0, Math.min(1, (ringThick - ringDiff + 0.8) / 1.6))
        r = r + (248 - r) * ringAlpha * 0.95
        g = g + (252 - g) * ringAlpha * 0.95
        b = b + (255 - b) * ringAlpha * 0.98
      }

      // Inner 4-point sparkle star
      const starSize = boxHalf * 0.29
      const sx = Math.abs(cx) / starSize
      const sy = Math.abs(cy) / starSize
      const starVal = Math.pow(sx, 0.62) + Math.pow(sy, 0.62)
      if (starVal < 1.08) {
        const starAlpha = Math.max(0, Math.min(1, (1.02 - starVal) * 14))
        r = r + (255 - r) * starAlpha
        g = g + (255 - g) * starAlpha
        b = b + (255 - b) * starAlpha
      }

      // Subtle inner specular hairline border
      if (outDist > -size * 0.018 && outDist <= 0.4) {
        r = Math.min(255, r + 48)
        g = Math.min(255, g + 56)
        b = Math.min(255, b + 70)
      }

      raw[px] = Math.max(0, Math.min(255, Math.round(r)))
      raw[px + 1] = Math.max(0, Math.min(255, Math.round(g)))
      raw[px + 2] = Math.max(0, Math.min(255, Math.round(b)))
      raw[px + 3] = Math.round(255 * edgeAlpha)
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

/**
 * Wraps multiple PNG sizes into a standard Windows multi-resolution .ico file.
 */
function buildIcoFromPngs(pngEntries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // ICO type
  header.writeUInt16LE(pngEntries.length, 4)

  const dirEntries = []
  let offset = 6 + pngEntries.length * 16
  for (const { size, png } of pngEntries) {
    const entry = Buffer.alloc(16)
    entry[0] = size >= 256 ? 0 : size
    entry[1] = size >= 256 ? 0 : size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4) // planes
    entry.writeUInt16LE(32, 6) // bit depth
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    dirEntries.push(entry)
    offset += png.length
  }

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.png)])
}

const png512 = renderIconPng(512)
fs.writeFileSync(path.join(buildDir, 'icon.png'), png512)

const icoSizes = [16, 32, 48, 64, 128, 256]
const icoBuf = buildIcoFromPngs(icoSizes.map((size) => ({ size, png: renderIconPng(size) })))
fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuf)

console.log('Generated build/icon.png (512x512) and build/icon.ico (16..256)')
