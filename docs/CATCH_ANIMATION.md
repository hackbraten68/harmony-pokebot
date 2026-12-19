# Animated catch sequence

A short animated GIF for a throw: the Poké Ball flies toward the target and
either wobbles with sparkles (caught) or bounces away (fled).

**Verified on a live Harmony instance:** an animated GIF sent as a `file` part
(`fileType: image`) in an ephemeral interaction answer plays in the app. The
`/testgif` admin command sent a public animated sprite to confirm it.

## Variants

The agreed product variant is the **generic animation** without a Pokémon
sprite (two files, hosted once). Per-species rendering stays available for
development.

### Run it

```bash
npm run animation:render -- --generic --version v1 --out ./assets/animations
npm run animation:render -- --generic --out ./data/animations
npm run animation:render -- --species 25 --out ./data/animations
```

Options: `--generic` (no sprite), `--version <tag>` (versioned asset suffix,
skips metrics JSON), `--species <id>`, `--sprite <path-or-url>`,
`--out <dir>`, `--fps <n>` (default 15).

Versioned generic assets live in `assets/animations/`:
- `assets/animations/catch-generic-success-v1.gif`
- `assets/animations/catch-generic-fail-v1.gif`

Scratch outputs go to `data/`, which is gitignored.

## How it renders

- `src/catch-animation.mjs` draws every frame in pure Node: an optional sprite
  PNG (8-bit, non-interlaced, color types 0/2/3/6) is decoded and scaled with
  nearest-neighbor; the sky/grass background, Poké Ball and sparkles are
  painted; each frame is encoded as PNG with `node:zlib`.
- `ffmpeg` only assembles the frames into a palette-optimized GIF
  (`palettegen` + `paletteuse`). No image library is added to the bot.
- The renderer is a development tool. The bot never imports it at runtime.

## Measurements (x86_64, Node 22, 480×270, 15 fps)

| Variant | Outcome | Frames | Size | Render time |
|---|---|---|---|---|
| generic | success | 60 (4 s) | ≈ 48 KiB | ≈ 0.2 s |
| generic | fail | 45 (3 s) | ≈ 36 KiB | ≈ 0.1 s |
| Pikachu | success | 60 (4 s) | ≈ 76 KiB | ≈ 0.3 s |
| Pikachu | fail | 45 (3 s) | ≈ 79 KiB | ≈ 0.2 s |

Memory: about 75–100 MiB RSS for the whole CLI run. All GIFs are far below the
2 MB target.

## Harmony findings

- Interaction responses accept `content` in the same shape as a normal
  message (see `commands.md`, "Respond": `data` takes `content` and `embeds` as
  in Create message). A message content can be an array of parts, including a
  `file` part with a `url` and `fileType: "image"`.
- GIF playback in an ephemeral interaction answer was confirmed on a live
  instance with `/testgif`.
- **Hosting is the open blocker:** a `file` part references a URL. The bot has
  no HTTP server or image host, so the two generic GIFs must be hosted at a
  publicly reachable URL (public GitHub raw or a web host the operator owns).
  Do not add a server or external image host without approval.
- Inline `data:` URLs are not an option: the default message text limit is
  2000 characters (`rest.md:171`), far below the base64 size of a GIF.

## ARM64

- The GIF is a plain file; playback does not depend on the architecture.
- The renderer is pure JavaScript with no native modules, so it runs on
  `node:22` on ARM64 unchanged.
- `ffmpeg` is packaged for arm64 by Debian, Ubuntu and Alpine. It was **not**
  executed on ARM64 here (no arm64 emulation on the development machine);
  this is a documented expectation, not a measured result.

## Limitations

- No sound and no text in the animation; the result text stays in the message.
- The GIF needs a public URL before it can be shown in Harmony.
- Per-species animations (with the Pokémon sprite) are not part of the agreed
  product variant and would need considerably more hosting space.
