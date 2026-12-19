import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import {
  createCatchTimeline,
  crc32,
  decodePng,
  drawPokeball,
  encodePng,
  renderCatchAnimation,
} from '../src/catch-animation.mjs'

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0

function createSolidPng(width, height, [r, g, b, a]) {
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i += 1) rgba.set([r, g, b, a], i * 4)
  return encodePng({ width, height, rgba })
}

test('crc32 matches the reference check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926)
})

test('encodePng and decodePng round-trip an RGBA image', () => {
  const width = 3
  const height = 2
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    rgba.set([i * 10, 255 - i * 10, i * 5, i === 0 ? 0 : 255], i * 4)
  }

  const png = encodePng({ width, height, rgba })
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])

  const decoded = decodePng(png)
  assert.equal(decoded.width, width)
  assert.equal(decoded.height, height)
  assert.deepEqual([...decoded.rgba], [...rgba])
})

test('decodePng rejects data that is not a PNG', () => {
  assert.throws(() => decodePng(Buffer.from('not an image')), /Not a PNG file/)
})

test('drawPokeball paints a ball with a transparent outside', () => {
  const width = 80
  const height = 80
  const frame = new Uint8Array(width * height * 4)
  drawPokeball(frame, width, height, 40, 40, 24)

  const top = (30 * width + 40) * 4
  const bottom = (50 * width + 40) * 4
  const outside = (2 * width + 2) * 4
  const center = (40 * width + 40) * 4

  assert.ok(frame[top] > frame[top + 2], 'top half is red')
  assert.ok(frame[bottom] > 200 && frame[bottom + 1] > 200, 'bottom half is white')
  assert.equal(frame[outside + 3], 0, 'outside stays transparent')
  assert.ok(frame[center] > 200, 'button center is light')
})

test('success timeline ends the spawn and shows sparkles', () => {
  const timeline = createCatchTimeline({ outcome: 'success' })
  assert.equal(timeline.durationMs, 4000)
  assert.equal(timeline.stateAt(0).spriteAlpha, 1)
  assert.equal(timeline.stateAt(900).spriteAlpha, 1)
  assert.equal(timeline.stateAt(1400).spriteAlpha, 0, 'sprite disappeared into the ball')
  assert.equal(timeline.stateAt(1000).sparkle, 0)
  assert.ok(timeline.stateAt(3900).sparkle > 0.5)
})

test('fail timeline keeps the sprite and lets the ball bounce away', () => {
  const timeline = createCatchTimeline({ outcome: 'fail' })
  assert.equal(timeline.durationMs, 3000)
  assert.equal(timeline.stateAt(1500).spriteAlpha, 1)
  assert.equal(timeline.stateAt(1500).ballVisible, true)
  assert.equal(timeline.stateAt(2500).ballVisible, false)
})

test('renderCatchAnimation writes a playable GIF with a sprite', { skip: !hasFfmpeg && 'ffmpeg not available' }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'catch-animation-test-'))
  try {
    const outputPath = path.join(directory, 'catch.gif')
    const result = await renderCatchAnimation({
      spritePng: createSolidPng(16, 16, [200, 120, 40, 255]),
      outcome: 'fail',
      outputPath,
      fps: 10,
      width: 160,
      height: 90,
    })

    assert.equal(result.frames, 30)
    assert.ok(result.renderMs >= 0)
    const gif = await readFile(outputPath)
    assert.equal(gif.toString('ascii', 0, 4), 'GIF8')
    assert.equal(gif.length, result.bytes)
    assert.ok(gif.length > 0)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('renderCatchAnimation renders the generic animation without a sprite', { skip: !hasFfmpeg && 'ffmpeg not available' }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'catch-animation-test-'))
  try {
    const outputPath = path.join(directory, 'generic.gif')
    const result = await renderCatchAnimation({
      outcome: 'success',
      outputPath,
      fps: 10,
      width: 160,
      height: 90,
    })

    assert.equal(result.outcome, 'success')
    assert.equal(result.frames, 40)
    const gif = await readFile(outputPath)
    assert.equal(gif.toString('ascii', 0, 4), 'GIF8')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('renderCatchAnimation rejects an invalid sprite', async () => {
  await assert.rejects(
    renderCatchAnimation({ spritePng: 'not a png', outcome: 'fail', outputPath: '/tmp/x.gif' }),
    /spritePng must be a PNG buffer/,
  )
})
