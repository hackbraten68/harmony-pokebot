# Changelog

All notable changes to Pokébot: Kanto Adventures are documented here. The
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/). While the version is
below `1.0.0`, a minor bump can contain breaking changes.

## [0.2.0]

The first tagged snapshot: everything built since the initial `0.1.0` code.

### Added

- Gen I catalog with rarity balancing, animated catch sequences per ball and
  the full Kanto Pokédex with mini sprites.
- Persistent players with inventory, coins, catch and daily streaks, prestige
  and trainer numbers.
- Automatic spawning in Game Zone and Ambient modes with catch and flee
  results, encounter lures and field research.
- Economy: shop, crafting from berries and balls, Oak's Exchange, hype, daily
  rewards, cards and items.
- Headless economy simulation (`scripts/simulate-economy.mjs`) for balancing.
- Trainer profile with bag, inventory, stats and balance commands.
- Catch drops: successful catches can drop balls, berries or lures, shown in
  the private reply and the public caught message (`CATCH_DROP_CHANCE`).
- Announcements: `/announce` posts versioned Markdown to the announcement,
  guide and trainer chat channels; announcements are excluded from message
  retention.
- Season events that broadcast start and end from `src/data/events.json` with
  restart-safe dedupe.
- Message retention to keep channel history tidy.
- README banner, invite badge and Docker deployment for a Raspberry Pi.

### Changed

- A fled spawn only breaks the catch streak after all throws were used on it
  and no catch happened since. Stopping early protects the streak.
- Display names are used for players where available.
- Spawn messages drop the artwork once resolved to keep the result readable.

### Fixed

- Pokémon catalog files excluded by a broad gitignore rule are tracked again.
