# Local Pokémon Catalog

## Reason for existence

Define how the Gen I species catalog is imported, validated, and used without
making PokéAPI part of normal gameplay.

## Data contract

`src/data/pokemon-gen1.json` is the version-controlled catalog for National Dex
IDs 1–151. Its metadata records import time, PokéAPI v2, importer version,
species count, and artwork-check status. `src/pokemon.mjs` loads only this local
JSON at runtime. It does not make network requests.

Each record preserves the canonical PokéAPI ID, name, and URL. `baseStats` and
`types` represent Generation I values where PokéAPI provides historical
snapshots. `currentBaseStats` and `currentTypes` preserve PokéAPI's current
values separately. This avoids treating modern Special Attack and Special
Defense as the original single Special stat.

PokéAPI's `past_stats` provides the Generation I `special` value and historical
stat changes. The importer takes the oldest historical value for other stats,
or the current value when no historical change is recorded. The resulting
five-stat records were cross-checked against the Generation I data in
[Pokémon Showdown](https://github.com/smogon/pokemon-showdown/blob/master/data/mods/gen1/pokedex.ts)
for all 151 species (0 mismatches). Historical types use the oldest
`past_types` snapshot when present; current values remain in `currentTypes`.

Per-species rarity is independent from stats. The current mapping is explicitly
listed in `src/data/gen1-rarity-map.json` and is **approved**; its rationale and
approved assignment counts are recorded in
[`GEN1_RARITY_PROPOSAL.md`](./GEN1_RARITY_PROPOSAL.md). The tier weights and
catch/economy rules remain in `src/config.mjs`.

## Artwork and fallback

The importer reads artwork URLs from PokéAPI's sprite data, which points to the
[PokeAPI/sprites repository](https://github.com/PokeAPI/sprites):

1. Official artwork, shiny official artwork, and Generation VII icon.
2. The corresponding regular or shiny sprite; the regular sprite is also the
   icon fallback.
3. If no image URL is available, callers can send a text-only message.

`getSpawnArtworkUrl(id, shiny)` selects the shiny image when available and
falls back to normal artwork. `createPokemonSpawnPresentation(id, { shiny })`
keeps `✨ SHINY POKÉMON! ✨` in the message content even when the image falls
back to normal artwork. The spawn system must persist its shiny boolean once
when it creates a spawn; it must not reroll on retries or message edits.
Harmony already accepts URL-based file message parts through the existing API
wrapper; this catalog does not add a separate upload path.

The sync command checks candidate image URLs before writing the catalog. It
stores URLs only; it does not download the sprite repository. Public
availability is not a license grant. Pokémon names and artwork rights are not
cleared by this work; review them separately before any public release.

## Update and verification

Run from the repository root:

```sh
npm run pokemon:sync
npm test
```

The sync command fetches IDs 1–151 with bounded concurrency, validates API
identity, stats, types, rarity coverage, and sprite URLs, records provenance
metadata, then atomically replaces the catalog. A failed request or incomplete
record leaves the previous catalog untouched. `npm run pokemon:sync -- --skip-artwork-check` skips live
image checks but still validates URL formats; use it only when the image host is
unavailable.

No API calls belong in spawn, catch, Pokédex, statistics, or reward processing.

**Verify:** `npm test` validates the checked-in 151-entry catalog, historical
stat mapping, artwork fallback behavior, rarity completeness, and tier weights.
