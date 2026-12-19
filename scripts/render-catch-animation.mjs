// Renders the animated catch sequence as GIF files.
//
//   node scripts/render-catch-animation.mjs --generic --out ./data/animations
//   node scripts/render-catch-animation.mjs --generic --version v1 --out ./assets/animations
//   node scripts/render-catch-animation.mjs --species 25 --out ./data/animations
//
// This is a development tool: the bot never runs it. It needs Node 22 and
// ffmpeg on PATH; --species also needs network access to download the sprite.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { renderCatchAnimation } from '../src/catch-animation.mjs'
import { getPokemonById } from '../src/pokemon.mjs'

function parseArgs(argv) {
  const args = {
    species: 25,
    out: './data/animations',
    fps: 15,
    sprite: null,
    generic: false,
    version: null,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=')
    if (key === '--generic') {
      args.generic = true
      continue
    }
    const value = inline ?? argv[i + 1]
    if (key === '--species') {
      args.species = Number(value)
    } else if (key === '--out') {
      args.out = value
    } else if (key === '--fps') {
      args.fps = Number(value)
    } else if (key === '--sprite') {
      args.sprite = value
    } else if (key === '--version') {
      args.version = value
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`)
    }
    if (inline === undefined) i += 1
  }
  return args
}

async function loadSprite(species, spriteArg) {
  if (spriteArg) {
    if (/^https?:\/\//.test(spriteArg)) {
      const response = await fetch(spriteArg)
      if (!response.ok) throw new Error(`Sprite download failed: HTTP ${response.status}`)
      return Buffer.from(await response.arrayBuffer())
    }
    return readFile(spriteArg)
  }
  const url = species?.artwork?.normal
  if (!url) throw new Error(`No artwork URL for species ${species?.id}`)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Sprite download failed: HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

const args = parseArgs(process.argv.slice(2))

let spritePng = null
let label = 'generic'
if (!args.generic) {
  const species = getPokemonById(args.species)
  if (!species) throw new Error(`Unknown species: ${args.species}`)
  spritePng = await loadSprite(species, args.sprite)
  label = String(species.id)
}

await mkdir(args.out, { recursive: true })

const suffix = args.version ? `-${args.version}` : ''
const results = []
for (const outcome of ['success', 'fail']) {
  const outputPath = path.join(args.out, `catch-${label}-${outcome}${suffix}.gif`)
  const result = await renderCatchAnimation({ spritePng, outcome, outputPath, fps: args.fps })
  results.push(result)
  console.log(
    `${outcome.padEnd(7)} ${outputPath}  ${(result.bytes / 1024).toFixed(1)} KiB  ` +
      `${result.frames} frames  ${result.renderMs} ms`,
  )
}

if (!args.version) {
  await writeFile(
    path.join(args.out, `catch-${label}-metrics.json`),
    `${JSON.stringify({ target: label, generic: args.generic, generatedAt: new Date().toISOString(), results }, null, 2)}\n`,
  )
}

const maxBytes = Math.max(...results.map((result) => result.bytes))
console.log(`max size ${(maxBytes / 1024).toFixed(1)} KiB, RSS ${(process.memoryUsage().rss / 1024 / 1024).toFixed(0)} MiB`)
