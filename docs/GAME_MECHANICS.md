# Game mechanics

This document describes the rules that are actually implemented in the bot.
Numbers live in `src/config.mjs` and can be overridden through `.env` where an
environment variable exists; the values below are the defaults.

## Core loop

1. A registered player sends a normal text message in an eligible channel. The
   bot records recent **human** activity; slash commands, bot messages, system
   messages and threads do not count.
2. On its randomized timer the scheduler picks an active channel and spawns one
   of the 151 Generation I species with its rarity. The public announcement
   shows the species, rarity, shiny marker when applicable, artwork and the
   `/catch` instruction.
3. Players throw balls with `/catch [ball]` while the spawn is active. Each
   player has at most three throws per spawn with a three-second cooldown. A
   throw consumes one ball, is recorded idempotently by interaction ID and
   never ends the spawn on a miss.
4. The first successful throw closes the spawn, creates an individual Pokémon
   instance, updates the Pokédex and pays coins. The channel sees the result in
   the edited spawn message; the player's slash-command reply is ephemeral and
   includes an animated capture or break-free GIF.
5. If nobody catches the Pokémon within the three-minute window, the spawn is
   marked expired and the channel message is edited to a flee result.

## Spawn rules

- Interval: randomized **20–40 minutes** (`SPAWN_MIN_MINUTES`,
  `SPAWN_MAX_MINUTES`).
- After a quiet period, the first fresh human activity brings the next attempt
  forward once to a randomized **5–10 minutes**
  (`QUICK_SPAWN_MIN_MINUTES`, `QUICK_SPAWN_MAX_MINUTES`). Set those bounds to
  `0` to disable the quick spawn.
- Eligibility: human text-channel activity in the last **30 minutes**, with an
  optional `SPAWN_CHANNELS` allow-list. No eligible channel means no spawn;
  missed spawns are never replayed in a burst.
- One active spawn per channel, and up to `GAME_MAX_ACTIVE_SPAWNS` (default 2)
  in the game zone. `SPAWN_WINDOW_SECONDS` controls the catch window (default
  **180 seconds**).
- Shiny is rolled once when the spawn is created at **1 / 512**, independent of
  rarity.
- Berries, lures and server events can shorten the interval per channel (see
  [Items and effects](#items-and-effects)).
- **Hype:** while many trainers chat, the interval shortens for both modes.
  Active users in the last 10 minutes map to 1× (0–1), 1.25× (2–4), 1.5×
  (5–9) and 2× (10+), capped by `HYPE_MAX_MULTIPLIER`. Hype never changes
  rarity, shiny odds or catch chance, and does not restrict channels. Crossing
  a level posts a card in `HYPE_ANNOUNCEMENT_CHANNEL_ID`.

## Flee messages

When a spawn flees, the public message becomes a single random one-liner from
`src/data/flee-lines.json` instead of repeating the spawn story. The pools are
weighted classic / meme / cheeky / Safari Zone lines (30/30/25/15), the last
five lines are avoided while alternatives exist, and species-specific easter
eggs are used about half the time. Safari Zone lines only appear in channels
listed in `SAFARI_CHANNEL_IDS`, and outside that channel the Safari weight is
redistributed. Every line names the Pokémon; a missing or invalid line file
falls back to `💨 <name> fled!`, so a flee edit never fails. The sparkle `✨`
is reserved for shiny spawns: stored lines may not contain it, and a shiny
flee is prefixed with `✨ SHINY:`, so a sparkle always means shiny.

## Rarity and species choice

Rarity is rolled first, then one species is chosen uniformly inside that tier,
excluding the recent-species buffer (default 10 entries). If a whole tier is in
the buffer, its oldest entry is released so the weights stay exact.

| Rarity | Spawn weight | Base catch chance | Catch reward | First catch (×3) |
|---|---:|---:|---:|---:|
| Common | 60 % | 60 % | 50 coins | 150 coins |
| Uncommon | 30 % | 40 % | 75 coins | 225 coins |
| Rare | 9 % | 20 % | 200 coins | 600 coins |
| Legendary | 1 % | 5 % | 600 coins | 1800 coins |

## Balls and catch chance

`catch chance = min(base rarity chance × ball multiplier, 0.90)`

| Ball | Price | Multiplier | Common | Uncommon | Rare | Legendary |
|---|---:|---:|---:|---:|---:|---:|
| Poké Ball | 25 | 1.0 | 60 % | 40 % | 20 % | 5 % |
| Great Ball | 75 | 1.5 | 90 %* | 60 % | 30 % | 7.5 % |
| Ultra Ball | 200 | 2.0 | 90 %* | 80 % | 40 % | 10 % |

\* capped at 90 %. The exception is the **Master Ball**: it is never sold, always
catches, and is earned at the day-30 daily milestone or once at 100 total catches.

Ball aliases: `poke` / `pb`, `great` / `gb`, `ultra` / `ub`. `/start` grants
**200 coins + 10 Poké Balls**; `/buy` accepts 1–100 balls per purchase.

### Catch drops

Every successful catch makes one weighted drop roll (`CATCH_DROP_CHANCE`,
default **35 %**). Misses and flees never drop. The item is written to the
inventory in the same transaction as the catch, so a retried interaction cannot
duplicate it.

| Drop | Weight | Share |
|---|---:|---:|
| Poké Ball | 60 | 60 % |
| Great Ball | 25 | 25 % |
| Ultra Ball | 10 | 10 % |
| Razz Berry | 2 | 2 % |
| Nanab Berry | 1 | 1 % |
| Lure | 1.5 | 1.5 % |
| Rare Lure | 0.4 | 0.4 % |
| Legendary Lure | 0.1 | 0.1 % |

At shop prices the expected value is about 65 coins per drop, or roughly 23
coins per successful catch at the default chance. A drop is shown both in the
private catch reply and in the public caught message. Master Balls never drop;
the day-30 daily and the one-time 100-catch milestone are their only sources.
Set `CATCH_DROP_CHANCE=0` to disable drops.

## Items and effects

Berries and lures are data-driven consumables in `src/data/items.json`. Using
one with `/use <item>` consumes it and creates a **channel effect** that
shortens the spawn interval in that channel for a limited time.

- Only **one rate item effect per channel** can run at once. A second use is
  rejected and does not consume the item.
- **Encounter lures** use a separate slot (`encounter_effects`), so one rate
  effect and one encounter lure can run in the same channel:
  - **Rare Lure** shifts rarity weight from Common/Uncommon to Rare (2× by
    default). Legendary weight is untouched and 60/30/9/1 remains the default
    without a lure.
  - **Legendary Lure** guarantees a legendary on the next spawn, limited to
    one use per week server-wide.
  Both are consumed by the next spawn in that channel – they have no timer.
  Activating one posts a notice to every channel in
  `LURE_ANNOUNCEMENT_CHANNEL_IDS`, naming and mentioning the trainer who used
  it.
- Server and weekend events use `scope = server` and may run alongside an item
  effect; their multipliers multiply.
- Effective interval:
  `max(floor, base / min(4, item multiplier × event multipliers))`
  with `SPAWN_EFFECT_MAX_MULTIPLIER` and the two floor settings.
- While a channel effect runs, spawn attempts in that mode are aimed at the
  affected channel.
- Rarity weights, shiny odds, catch chance and rewards are unaffected.
- The starting kit includes 2 Razz Berries and 1 Nanab Berry; players that
  existed before the items were added received them once via a meta-flagged
  grant.

Example items: Razz Berry (50 coins, 1.5× for 15 min), Nanab Berry (120, 2×
for 10 min), Lure (250, 2.5× for 20 min).

## Economy and progress

- `/daily`: once per UTC day. The reward grows with the streak
  (`100 + 10 × (day − 1)`); milestones at days 7/14/21/30 add coins and items.
  Reaching day 30 pays a Master Ball, raises prestige, restarts the streak and
  doubles later daily claims (flat ×2). Titles: Streak Geek → Streak Expert →
  Streak Master. Missing a day restarts at 1.
- Chat coins: +5 coins per qualifying message, at least five non-whitespace
  characters, 60-second cooldown and a UTC daily cap of 150 coins.
- Pokédex milestones, paid once per account:
  - 25 species → 250 coins + 3 Great Balls
  - 50 species → 500 coins + 3 Ultra Balls
  - 100 species → 1500 coins + 10 Ultra Balls
  - 151 species → 5000 coins + 25 Ultra Balls
- **Catch streak:** every successful catch extends it. It breaks as soon as
  the player misses with their last throw on a spawn, independent of the
  spawn's later fate (flee or another player's catch). Stopping early protects
  the streak. Coins: `min(25, (streak − 1) × 2)`; ball
  rewards at streak 2 (Poké Ball), 5 (Great Ball), 100 (Master Ball) and every
  other multiple of 10 (Ultra Ball). `/top streak` ranks the best streak, `/stats` shows the current
  and best streak.
- All balance changes are recorded in `transactions`; balances cannot become
  negative.

## Field research

- Three quests per player and UTC day, drawn deterministically (user ID + date)
  from `src/data/quests.json`, so a restart never rerolls them.
- Quest kinds: catch total, catch a type, catch a rarity, catch a shiny, reach
  a catch streak.
- Successful catches feed progress; a claimed quest stops progressing. The
  private catch reply reminds the trainer when a quest is complete, so the
  claim is not forgotten before the daily rotation.
- `/research` lists the day's quests and research points;
  `/research claim:<slot>` pays the reward once, in one transaction.
- Rewards are research points and items. Legendary and shiny quests are rare
  and pay much more.
- `/exchange [item]` spends research points on berries and lures (offers live
  in `src/data/exchange.json`). Redemptions are idempotent and points cannot go
  negative.
- `/craft [recipe]` combines berries and balls into lures (recipes live in
  `src/data/recipes.json`). Ingredients, the result and the idempotency record
  change in one transaction; a failed craft consumes nothing.

## Collection and Pokédex

Every successful catch inserts a row into `pokemon_instances` with its own ID,
owner, species, shiny flag, ball and spawn reference. The `dex` table tracks
unique species, caught count, shiny flag and first-catch metadata; duplicates
remain in the collection and are counted per species. `dex.caught` only counts
wild catches. `dex.traded` counts how many Pokémon of that species were
received through trades, so a species can be registered in the Pokédex
(*obtained*) without ever having been caught (*original catch*).

`/dex` is always **private** (ephemeral): a summary with per-rarity progress,
your caught species and the missing Dex numbers as ranges. `/dex grid` shows
the full 151-species grid, and `/dex detail` lists sprites without pagination –
caught species only by default, or filtered by `shiny`, species name or Dex
number, capped at 20 entries per answer. A shiny catch is marked with `✨`;
there are no separate shiny sprites. See [`POKEDEX.md`](POKEDEX.md).

## Trading

Two trainers swap exactly one Pokémon through the bot as an escrow. A trade row
moves through `open → accepted → completed`, with `cancelled` and `expired` as
the terminal alternatives. Every action runs in one `BEGIN IMMEDIATE` SQLite
transaction:

1. `/trade action:open user:<name>` creates the trade and posts a public invite
   mentioning the partner; the initiator may offer a Pokémon right away.
2. `/trade action:accept` lets the invited trainer join.
3. Each side offers one Pokémon with `/trade action:offer pokemon:<name|number|#tag>`.
   The offered instance is reserved in `trade_locks` (primary key on
   `instance_id`), so it can never be in two trades at once. A new offer
   increments `trades.version` and clears both confirmations.
4. `/trade action:confirm version:<n>` records the confirmation for exactly
   that version. When both sides confirmed the same version, the bot
   revalidates ownership, locks, fees, limits and equivalence inside the
   transaction, then swaps ownership, debits both fees, updates both Pokédexes,
   checks milestones and writes `pokemon_trades`.

Rules:

- 1:1 only, exact same rarity and shiny only for shiny. Level, EVs and gender
  are ignored on purpose.
- Both trainers pay the fee for the traded rarity; shiny doubles it:
  common 100, uncommon 250, rare 750, legendary 2500 coins per trainer.
  Fees are only debited on completion – cancelling or expiring is free.
- At most 10 completed trades per UTC day and 1 legendary trade per day per
  trainer; one open trade at a time; trades expire after 10 minutes.
- Accounts must be at least 24 h old and have 10 self-caught Pokémon.
- A Pokémon can be traded **once ever**: `pokemon_trades.instance_id` is a
  primary key, and any further offer is rejected. `original_owner_id` never
  changes.
- Receiving a species registers it as obtained (`dex.traded + 1`, `caught`
  unchanged, shiny flag raised) and can pay Pokédex milestones. Trades never
  trigger catch rewards, catch quests or catch streaks.
- When a trainer has `dex.caught > 0` for all 151 species, `users.unique_collector_at`
  is set once and the catch reply announces the Unique Collector.

## Commands

| Command | Visibility | Purpose |
|---|---|---|
| `/start` | private | Register and receive the starting kit |
| `/bal` | private | Coin balance and item totals |
| `/bag`, `/inv` | private | All balls and items you own |
| `/stats` | private | Trainer profile, collection and records |
| `/shop` | private | Ball and item prices |
| `/buy <ball\|item> [count]` | private | Buy balls or items |
| `/use <item>` | private | Apply a berry/lure effect in this channel |
| `/daily` | private | Claim the daily bonus |
| `/dex [filter] [detail] [grid]` | private | Pokédex summary, sprite list or 151 grid |
| `/catch [ball]` | private reply, public result | Throw at the active spawn |
| `/top [coins\|dex\|shinies\|streak]` | private | Server leaderboard |
| `/research [claim]` | private | Daily quests, progress and rewards |
| `/exchange [item]` | private | Spend research points on items |
| `/craft [recipe]` | private | Craft items from ingredients |
| `/trade [action] [user] [pokemon] [code] [version]` | private | Escrow trade with another trainer |
| `/whoami` | private | Show your Harmony user ID |
| `/help` | private | Command overview |
| `/spawn [species]` | admin | Force a spawn |
| `/announce post:<slug> [channel]` | admin | Post a versioned announcement to a configured channel |

Spawn announcements and their catch/flee edits are the only ordinary public
messages. Harmony has no prefix commands; everything else is an interaction.
When the instance reports the `cards` capability (Harmony 1.9.9+), `/top`
answers with a native card containing a ranking block; `/bal`, `/bag`/`/inv`,
`/stats`, `/shop`, `/buy` and `/daily` render wallet, bag, trainer and shop
cards; `/help` becomes a Gen-1-style menu card; the `/dex` overview
gets a summary card (completion progress, caught/shinies, next milestone); the
`/catch` outcome and the public caught message become catch cards (the
animation GIF and the face sprite stay separate file parts); `/trade` answers
with a trade card showing both offers, the confirmation state and the exact
confirm command; and spawn announcements use a card with the species, type
emoji, rarity and remaining time (the artwork stays a separate file part).
Older instances get the plain text versions. `GET /users/@me` and `READY` list
the capability.

## Intentionally not implemented

Team assembly, dojo/leveling, Pokémon levels, gender and dynamic per-spawn
artwork are future ideas. Nothing in the teaser or docs should imply they are
playable now.
