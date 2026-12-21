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

Catch animations resolve per ball: `/catch` looks up the thrown ball
(`pokeball`, `greatball`, `ultraball`, `masterball`), uses its GIF when one is
configured, and otherwise falls back to the generic animation. A ball-specific
`off` stays off – it does not fall back. The fallback chain lives in
`resolveCatchAnimation()` in `src/config.mjs`.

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
- `assets/animations/catch-generic-success-v2.gif`
- `assets/animations/catch-generic-fail-v2.gif`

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
2 MB target. The polished v2 generic GIFs are larger: success ≈ 97 KiB, fail
≈ 80 KiB (480×270).

## Harmony findings

- Interaction responses accept `content` in the same shape as a normal
  message (see `commands.md`, "Respond": `data` takes `content` and `embeds` as
  in Create message). A message content can be an array of parts, including a
  `file` part with a `url` and `fileType: "image"`.
- GIF playback in an ephemeral interaction answer was confirmed on a live
  instance.
- **Hosting:** the generic GIFs live in this repository under
  `assets/animations/` and are served via GitHub Raw:
  - `https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/animations/catch-generic-success-v2.gif`
  - `https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/animations/catch-generic-fail-v2.gif`
- **Per-ball assets** follow the same pattern, named
  `catch-<ball>-success-v<n>.gif` / `catch-<ball>-fail-v<n>.gif` (for example
  `catch-greatball-success-v1.gif`). They are wired through environment
  variables, not code:
  `CATCH_ANIMATION_GREATBALL_SUCCESS_URL`, `..._FAIL_URL`, and the same for
  `POKEBALL`, `ULTRABALL` and `MASTERBALL`. See `.env.example`.
- `/catch` attaches the matching GIF as a `file` part (`fileType: image`) on
  actual throws (`caught` or `miss`), and answers with plain text on guard
  responses (`no_spawn`, `cooldown`, `limit`, `no_ball`, etc.). Set
  `CATCH_ANIMATION_SUCCESS_URL=off` / `CATCH_ANIMATION_FAIL_URL=off` to disable
  the generic animation, or a per-ball `..._URL=off` to disable just that ball.
- When changing the animation later, bump the filename version suffix
  (for example `-v2.gif`) so clients do not see cached copies of `-v1.gif`.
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
- If the GitHub repository becomes private or unavailable, Harmony cannot load
  the default GIF URLs (override or set `off` via environment variables).
- Per-species animations (with the Pokémon sprite) are not part of the agreed
  product variant and would need considerably more hosting space.

## Planned improvements: visual polish & type-based biome backgrounds

The polished `v2` generic animations are in use, and per-ball GIFs can be
added without code changes. Two visual upgrades remain planned:

1. **Ball-specific animation sets:** Great Ball, Ultra Ball and Master Ball
   GIFs for each ball, then wire them via the `CATCH_ANIMATION_<BALL>_*_URL`
   variables. Missing ones fall back to the generic animation.
2. **Type-matched biome backgrounds:** instead of using a single grass scene for
   every encounter, select the background GIF according to the Pokémon's type
   (`species.types` in `src/data/pokemon-gen1.json`, with optional per-species
   overrides):
   - **Grassland / Meadow (`grassland`):** Grass, Bug, Normal, Flying (e.g.
     Caterpie, Oddish, Pidgey)
   - **Mountain / Rocky Crag (`mountain`):** Rock, Ground, Fighting (e.g.
     Geodude, Graveler, Onix, Machop)
   - **Water / Shoreline (`water`):** Water, Ice (e.g. Magikarp, Lapras)
   - **Volcanic / Ember Field (`volcano`):** Fire, Dragon (e.g. Charmander,
     Magmar)
   - **Urban / Power Lab (`urban`):** Electric, Poison, Psychic (e.g. Voltorb,
     Koffing, Abra)
   - **Night / Haunted Mist (`night`):** Ghost (e.g. Gastly, Haunter, Gengar)

Keeping animations grouped by **biome** (~6 biomes × 2 outcomes = 12 generic
GIFs, roughly 0.5–0.8 MB total in `assets/animations/`) gives each encounter a
fitting backdrop without bundling 302 per-species GIFs or third-party sprites.
New or updated assets should bump the version suffix (e.g.
`catch-mountain-success-v2.gif`) to avoid stale client caches.
