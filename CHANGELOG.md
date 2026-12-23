# Changelog

All notable changes to Pokébot: Kanto Adventures are documented here. The
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/). While the version is
below `1.0.0`, a minor bump can contain breaking changes.

## [Unreleased]

### Added

- Optional daily catch digest (`DIGEST_ENABLED`, `DIGEST_CHANNEL_ID`,
  `DIGEST_HOUR_UTC`): previous UTC day's catches, trainers, shinies, top
  trainers, rarest catch and new Pokédex entries, posted once per day.
- `/dex` accepts numeric ranges (`001-003`) for sprite lists and the grid.
- The private catch reply reminds the trainer when a research quest is
  complete, including the `/research claim:<slot>` hint.
- `/trade` plays the classic link-cable animation on completion (new
  `EVENT_ANIMATION_TRADE_URL`); `/exchange` keeps the warp-portal.
- Shiny face sprites (`assets/pokedex/shiny/`) are now used for shiny results
  and in `/dex detail`; `POKEDEX_SHINY_ASSET_BASE_URL` overrides their host.
- Pokédex face sprites are now grouped symmetrically as `assets/pokedex/normal/`
  and `assets/pokedex/shiny/` (the shared placeholder stays at the root).
- A Master Ball is now the reward for a 100 catch streak.
- Player-to-player trading (`/trade`): 1:1 escrow trades with matching
  rarity and shiny status, per-rarity fees paid by both trainers, daily and
  legendary limits, offer-versioned confirmations, reserved Pokémon and a
  permanent one-trade-per-Pokémon rule.
- The Pokédex now records obtained species separately from original catches
  (`📖 obtained` vs `🎯 original catches`), and a one-time **Unique Collector**
  notice unlocks when all 151 species were caught personally.
- Immutable per-Pokémon trade history (`pokemon_trades`) and trade audit rows;
  admins can inspect recent trades with `/trade action:history`.

### Changed

- The catch streak now breaks on the third miss of a spawn, regardless of
  whether the spawn later flees or is caught by another player. A catch on
  another spawn no longer protects the streak.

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
