# Pokédex sprites

`/dex` shows a compact, private collection view. Each row contains the National
Dex number, species name, caught count, an optional shiny marker and a small
face image directly below it.

## Assets

- All 151 Generation I PNGs live in `assets/pokedex/` and are checked into this
  repository. Filename format: `<three-digit-id>_<species-name>.png`, for
  example `001_bulbasaur.png` and `025_pikachu.png`.
- `assets/pokedex/unknown.png` is the placeholder for uncaught species: a
  translucent black dot on a transparent 114×104 canvas.
- No image is read from disk at runtime. The bot sends Harmony a `file` message
  part whose `url` points at the raw GitHub path
  `https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/pokedex/<filename>`.
  Set `POKEDEX_ASSET_BASE_URL` in `.env` if a different host serves the files.
- Sprite URLs are built from the local catalog. The test suite verifies that
  every catalog species has a matching checked-in PNG, so renames and new
  species fail loudly before release.
- Shiny catches use the same normal sprite plus a `✨` text marker; there are no
  separate shiny assets. This keeps the download and commit footprint small.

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

- 12 species per page (`POKEDEX_PAGE_SIZE` in `src/pokedex-assets.mjs`).
- Pages cover the full catalog, including uncaught species, so the layout is
  stable. Caught rows show `×<count>` and `✨` when shiny; uncaught rows show
  only the number and name plus `unknown.png`.
- Sorting is National Dex order. `filter` is applied first and accepts
  `shiny`, a species name or a one/three-digit Dex number. `page` defaults to
  `1` and is clamped to the last available page.
- Header: `📖 Pokédex: <caught>/151 species · Seite <page>/<pages>` plus the
  active filter. A footer on non-final pages says `Weiter: /dex page:<next>`.
- An empty collection returns `Your Pokédex is empty. Catch a Pokémon with
  /catch!` and no images. A filter with no matches returns a text-only error.
- `/dex` stays private/ephemeral; there is no public Pokédex showcase.

## Rollout checklist

1. Keep `assets/pokedex/` tracked and confirm the raw GitHub URL loads in a
   browser.
2. Run `npm test`; `test/pokedex-assets.test.mjs` checks the 1:1 catalog/asset
   mapping and `test/slash-commands.test.mjs` checks pages, filters and
   placeholders.
3. Restart the bot so the updated `/dex` options are registered with Harmony.
4. Try `/dex`, `/dex page:2` and `/dex filter:shiny` as a registered player.
