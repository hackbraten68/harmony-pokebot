# Pokédex sprites

`/dex` shows a compact, private collection view. Each row contains the National
Dex number, species name, caught count, an optional shiny marker and a small
face image directly below it.

## Assets

- All 151 Generation I PNGs live in `assets/pokedex/normal/` and are checked
  into this repository. Filename format:
  `<three-digit-id>_<species-name>.png`, for example `001_bulbasaur.png` and
  `025_pikachu.png`.
- Shiny face sprites live in `assets/pokedex/shiny/` with the same filenames
  (plus `unknown.png`). They are only referenced when a shiny is involved.
  `POKEDEX_SHINY_ASSET_BASE_URL` overrides their host; it defaults to
  `<POKEDEX_ASSET_BASE_URL>/shiny`.
- `assets/pokedex/unknown.png` is the placeholder for uncaught species: a
  translucent black dot on a transparent 114×104 canvas.
- No image is read from disk at runtime. The bot sends Harmony a `file` message
  part whose `url` points at the raw GitHub path
  `https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/pokedex/normal/<filename>`.
  Set `POKEDEX_ASSET_BASE_URL` in `.env` if a different host serves the files
  (it is the root above `normal/` and `shiny/`).
- Sprite URLs are built from the local catalog. The test suite verifies that
  every catalog species has a matching checked-in PNG, so renames and new
  species fail loudly before release.
- Shiny faces come from the `shiny/` set; the text additionally carries a `✨`
  marker. Keeping a separate set doubles the commit footprint, so the shiny
  sprites are optional: a missing folder only affects shiny results.

## Rendering details

- A Harmony `file` part accepts only a URL, not an upload. Images are rendered
  at their natural size (these sprites are 114×104) and consecutive `file`
  parts appear as separate attachments under their text lines.
- Harmony's text renderer does not support markdown tables or `![alt](url)`
  images, so the layout is a text line followed by one image part per species.
- Custom emoji parts are not used here: Harmony downgrades emoji parts without
  a resolvable server emoji ID back to text, and 151 extra server emojis would
  exceed the practical emoji limit.

## Command behavior

- Default `/dex` is a summary: caught species with `×<count>` (capped at 40,
  then `…and N more`) and missing Dex numbers as ranges (capped at 10 ranges
  plus `…`).
- When Harmony supports `cards`, a summary card precedes that text: completion
  percentage, a progress block, caught instances, shiny species, per-rarity
  progress (Common/Uncommon/Rare/Legendary) and the next Pokédex milestone.
  Without cards the same rarity lines are plain text.
- `/dex grid` keeps the full 151 overview: a code-block grid, 15 cells per
  line, with `● caught`, `✦ shiny` and `· missing`. It is framed by its own
  card (progress plus legend) when cards are supported.
- `/dex detail` shows a sprite list with no pagination. Without a filter it
  lists only caught species; `filter` accepts `shiny`, a species name or a
  one/three-digit Dex number. A filter implies detail; detail wins over grid.
- At most 20 sprites per detail answer (`POKEDEX_DETAIL_LIMIT` in
  `src/pokedex-assets.mjs`). If more match, the footer says
  `N more – narrow it with /dex filter:<name|number|shiny>`.
- Header: `📖 Pokédex: <caught>/151 species · Caught only` or `· Filter: <f>`,
  plus `<shown>/<matches> shown` when capped.
- An empty collection returns `Your Pokédex is empty. Catch a Pokémon with
  /catch!` and no images. A filter with no matches returns a text-only error.
- `/dex` stays private/ephemeral; there is no public Pokédex showcase.

## Rollout checklist

1. Keep `assets/pokedex/` tracked and confirm the raw GitHub URL loads in a
   browser.
2. Run `npm test`; `test/pokedex-assets.test.mjs` checks the 1:1 catalog/asset
   mapping and `test/slash-commands.test.mjs` checks the summary, grid, filters,
   placeholders and the 20-sprite cap.
3. Restart the bot so the updated `/dex` options are registered with Harmony.
4. Try `/dex`, `/dex grid`, `/dex detail` and `/dex filter:shiny` as a
   registered player.
