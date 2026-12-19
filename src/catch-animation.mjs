// Dev-time renderer for the animated catch sequence.
//
// Runtime gameplay never imports this module: it is used by
// scripts/render-catch-animation.mjs (and tests) to draw PNG frames in pure
// Node and assemble them into a GIF with ffmpeg. No runtime dependency is
// added to the bot.

import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { deflateSync, inflateSync } from 'node:zlib'

const execFileAsync = promisify(execFile)

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData))
  return Buffer.concat([length, typeAndData, crc])
}

export function encodePng({ width, height, rgba }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new TypeError('PNG width and height must be positive integers')
  }
  if (rgba.length !== width * height * 4) throw new TypeError('RGBA data does not match the dimensions')

  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // RGBA
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0 // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1)
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

export function decodePng(buffer) {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Not a PNG file')

  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  let palette = null
  let transparency = null
  const idat = []

  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    offset += 12 + length

    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'PLTE') {
      palette = data
    } else if (type === 'tRNS') {
      transparency = data
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
  }

  if (bitDepth !== 8) throw new Error(`Unsupported PNG bit depth: ${bitDepth}`)
  if (interlace !== 0) throw new Error('Interlaced PNGs are not supported')
  if (![0, 2, 3, 6].includes(colorType)) throw new Error(`Unsupported PNG color type: ${colorType}`)

  const channels = { 0: 1, 2: 3, 3: 1, 6: 4 }[colorType]
  const stride = width * channels
  const raw = inflateSync(Buffer.concat(idat))
  const pixels = Buffer.alloc(stride * height)

  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]
    const source = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const row = pixels.subarray(y * stride, (y + 1) * stride)
    const previous = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? row[x - channels] : 0
      const up = previous ? previous[x] : 0
      const upLeft = previous && x >= channels ? previous[x - channels] : 0
      const value = source[x]
      row[x] =
        filter === 0 ? value
          : filter === 1 ? (value + left) & 0xff
            : filter === 2 ? (value + up) & 0xff
              : filter === 3 ? (value + ((left + up) >> 1)) & 0xff
                : (value + paeth(left, up, upLeft)) & 0xff
    }
  }

  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    const out = i * 4
    if (colorType === 6) {
      rgba.set(pixels.subarray(i * 4, i * 4 + 4), out)
    } else if (colorType === 2) {
      rgba[out] = pixels[i * 3]
      rgba[out + 1] = pixels[i * 3 + 1]
      rgba[out + 2] = pixels[i * 3 + 2]
      rgba[out + 3] = 255
    } else if (colorType === 0) {
      rgba[out] = rgba[out + 1] = rgba[out + 2] = pixels[i]
      rgba[out + 3] = 255
    } else {
      const index = pixels[i]
      rgba[out] = palette[index * 3]
      rgba[out + 1] = palette[index * 3 + 1]
      rgba[out + 2] = palette[index * 3 + 2]
      rgba[out + 3] = transparency && index < transparency.length ? transparency[index] : 255
    }
  }

  return { width, height, rgba }
}

function blendPixel(frame, width, height, x, y, r, g, b, alpha) {
  if (x < 0 || y < 0 || x >= width || y >= height || alpha <= 0) return
  const index = (y * width + x) * 4
  const a = Math.min(1, alpha)
  frame[index] = Math.round(r * a + frame[index] * (1 - a))
  frame[index + 1] = Math.round(g * a + frame[index + 1] * (1 - a))
  frame[index + 2] = Math.round(b * a + frame[index + 2] * (1 - a))
  frame[index + 3] = Math.max(frame[index + 3], Math.round(255 * a))
}

export function drawPokeball(frame, width, height, cx, cy, radius) {
  const outline = 2.5
  for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
    for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const distance = Math.hypot(dx, dy)
      if (distance > radius) continue

      let color
      if (distance > radius - outline || Math.abs(dy) < 2.2) {
        color = [26, 26, 30]
      } else if (dy < 0) {
        color = [222, 48, 48]
      } else {
        color = [242, 242, 242]
      }
      if (distance <= radius * 0.34) {
        color = distance > radius * 0.25 ? [26, 26, 30] : [250, 250, 250]
      }
      blendPixel(frame, width, height, x, y, color[0], color[1], color[2], 1)
    }
  }
}

function drawSprite(frame, width, height, sprite, dx, dy, size, alpha) {
  if (alpha <= 0 || size <= 1) return
  const scale = size / Math.max(sprite.width, sprite.height)
  const drawWidth = Math.max(1, Math.round(sprite.width * scale))
  const drawHeight = Math.max(1, Math.round(sprite.height * scale))
  for (let y = 0; y < drawHeight; y += 1) {
    const sourceY = Math.min(sprite.height - 1, Math.floor((y * sprite.height) / drawHeight))
    for (let x = 0; x < drawWidth; x += 1) {
      const sourceX = Math.min(sprite.width - 1, Math.floor((x * sprite.width) / drawWidth))
      const source = (sourceY * sprite.width + sourceX) * 4
      const sourceAlpha = (sprite.rgba[source + 3] / 255) * alpha
      if (sourceAlpha <= 0.02) continue
      blendPixel(
        frame,
        width,
        height,
        Math.round(dx) + x,
        Math.round(dy) + y,
        sprite.rgba[source],
        sprite.rgba[source + 1],
        sprite.rgba[source + 2],
        sourceAlpha,
      )
    }
  }
}

function drawBackground(frame, width, height) {
  for (let y = 0; y < height; y += 1) {
    const ratio = y / height
    let color
    if (ratio < 0.68) {
      const t = ratio / 0.68
      color = [Math.round(150 + 60 * t), Math.round(205 + 20 * t), Math.round(245 - 30 * t)]
    } else {
      color = ratio < 0.7 ? [120, 190, 120] : [86, 160, 92]
    }
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4
      frame[index] = color[0]
      frame[index + 1] = color[1]
      frame[index + 2] = color[2]
      frame[index + 3] = 255
    }
  }
}

function drawSparkles(frame, width, height, cx, cy, progress) {
  if (progress <= 0) return
  const radius = 30 + progress * 70
  const alpha = Math.max(0, 1 - progress)
  for (let index = 0; index < 8; index += 1) {
    const angle = (index / 8) * Math.PI * 2 + progress
    const x = Math.round(cx + Math.cos(angle) * radius)
    const y = Math.round(cy + Math.sin(angle) * radius * 0.7)
    for (let offset = -4; offset <= 4; offset += 1) {
      const strength = (1 - Math.abs(offset) / 5) * alpha
      blendPixel(frame, width, height, x + offset, y, 255, 230, 90, strength)
      blendPixel(frame, width, height, x, y + offset, 255, 230, 90, strength)
    }
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function lerp(from, to, ratio) {
  return from + (to - from) * ratio
}

function easeOutCubic(value) {
  return 1 - (1 - value) ** 3
}

function easeInCubic(value) {
  return value ** 3
}

// Pure description of one moment of the sequence; rendering reads only this.
export function createCatchTimeline({ outcome = 'success', width = 480, height = 270 } = {}) {
  const success = outcome === 'success'
  const durationMs = success ? 4000 : 3000
  const hitMs = 900
  const sprite = { cx: width / 2, cy: Math.round(height * 0.42), size: Math.round(height * 0.6) }
  const target = { x: width / 2, y: Math.round(height * 0.6) }

  function stateAt(timeMs) {
    const time = clamp(timeMs, 0, durationMs)
    const flight = clamp(time / hitMs, 0, 1)
    const eased = easeOutCubic(flight)
    let ballX = lerp(70, target.x, eased)
    let ballY = lerp(height - 20, target.y, eased) - Math.sin(Math.PI * flight) * 130
    let ballVisible = true
    let spriteScale = 1
    let spriteAlpha = 1
    let spriteOffsetX = 0
    let sparkle = 0

    if (time >= hitMs) {
      if (success) {
        ballX = target.x
        ballY = target.y
        spriteScale = Math.max(0, 1 - easeInCubic(clamp((time - hitMs) / 400, 0, 1)))
        spriteAlpha = spriteScale
        if (time > 1300) {
          const wobble = Math.sin(((time - 1300) / 180) * Math.PI)
          ballX = target.x + wobble * 6
        }
        sparkle = time > 3500 ? clamp((time - 3500) / 500, 0, 1) : 0
      } else {
        const shake = time < hitMs + 300 ? Math.sin((time - hitMs) / 30) * 5 : 0
        spriteOffsetX = shake
        if (time < 1200) {
          ballX = target.x
          ballY = target.y
        } else if (time < 2200) {
          const bounce = (time - 1200) / 1000
          ballX = lerp(target.x, width - 40, bounce)
          ballY = lerp(target.y, height - 10, bounce) - Math.sin(Math.PI * bounce) * 80
        } else {
          ballVisible = false
        }
      }
    }

    return { ballX, ballY, ballVisible, spriteScale, spriteAlpha, spriteOffsetX, sparkle }
  }

  return { outcome: success ? 'success' : 'fail', durationMs, hitMs, sprite, target, stateAt }
}

export async function renderCatchAnimation({
  spritePng = null,
  outcome = 'success',
  outputPath,
  fps = 15,
  width = 480,
  height = 270,
  ffmpegPath = 'ffmpeg',
}) {
  if (spritePng !== null && !Buffer.isBuffer(spritePng)) {
    throw new TypeError('spritePng must be a PNG buffer or null for a generic animation')
  }
  if (typeof outputPath !== 'string' || outputPath.trim() === '') {
    throw new TypeError('outputPath is required')
  }

  const startedAt = process.hrtime.bigint()
  const sprite = spritePng === null ? null : decodePng(spritePng)
  const timeline = createCatchTimeline({ outcome, width, height })
  const frames = Math.max(1, Math.round((timeline.durationMs / 1000) * fps))
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-catch-animation-'))

  try {
    for (let index = 0; index < frames; index += 1) {
      const timeMs = (index / fps) * 1000
      const state = timeline.stateAt(timeMs)
      const frame = new Uint8Array(width * height * 4)
      drawBackground(frame, width, height)
      if (sprite) {
        drawSprite(
          frame,
          width,
          height,
          sprite,
          timeline.sprite.cx - timeline.sprite.size / 2 + state.spriteOffsetX,
          timeline.sprite.cy - timeline.sprite.size / 2,
          timeline.sprite.size,
          state.spriteAlpha,
        )
      }
      if (state.ballVisible) drawPokeball(frame, width, height, state.ballX, state.ballY, 22)
      drawSparkles(frame, width, height, state.ballX, state.ballY, state.sparkle)

      await writeFile(
        path.join(directory, `frame-${String(index).padStart(4, '0')}.png`),
        encodePng({ width, height, rgba: frame }),
      )
    }

    await mkdir(path.dirname(path.resolve(outputPath)), { recursive: true })
    await execFileAsync(ffmpegPath, [
      '-y',
      '-loglevel', 'error',
      '-framerate', String(fps),
      '-i', path.join(directory, 'frame-%04d.png'),
      '-vf', 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3',
      '-loop', '0',
      outputPath,
    ])

    const info = await stat(outputPath)
    return {
      outputPath,
      outcome: timeline.outcome,
      frames,
      fps,
      width,
      height,
      durationMs: timeline.durationMs,
      renderMs: Number((process.hrtime.bigint() - startedAt) / 1_000_000n),
      bytes: info.size,
      rssBytes: process.memoryUsage().rss,
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
