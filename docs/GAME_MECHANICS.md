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
5. If nobody catches the Pokémon within the two-minute window, the spawn is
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
- One active spawn per channel. `SPAWN_WINDOW_SECONDS` controls the catch window
  (default **120 seconds**).
- Shiny is rolled once when the spawn is created at **1 / 512**, independent of
  rarity.

## Rarity and species choice

Rarity is rolled first, then one species is chosen uniformly inside that tier,
excluding the recent-species buffer (default 10 entries). If a whole tier is in
the buffer, its oldest entry is released so the weights stay exact.

| Rarity | Spawn weight | Base catch chance | Catch reward | First catch (×3) |
|---|---:|---:|---:|---:|
| Common | 60 % | 60 % | 25 coins | 75 coins |
| Uncommon | 30 % | 40 % | 50 coins | 150 coins |
| Rare | 9 % | 20 % | 150 coins | 450 coins |
| Legendary | 1 % | 5 % | 500 coins | 1500 coins |

## Balls and catch chance

`catch chance = min(base rarity chance × ball multiplier, 0.90)`

| Ball | Price | Multiplier | Common | Uncommon | Rare | Legendary |
|---|---:|---:|---:|---:|---:|---:|
| Poké Ball | 25 | 1.0 | 60 % | 40 % | 20 % | 5 % |
| Great Ball | 75 | 1.5 | 90 %* | 60 % | 30 % | 7.5 % |
| Ultra Ball | 200 | 2.0 | 90 %* | 80 % | 40 % | 10 % |

\* capped at 90 %. There is deliberately no 100 % ball in the active game.

Ball aliases: `poke` / `pb`, `great` / `gb`, `ultra` / `ub`. `/start` grants
**200 coins + 10 Poké Balls**; `/buy` accepts 1–100 balls per purchase.

## Economy and progress

- `/daily`: +100 coins once per 24 hours.
- Chat coins: +5 coins per qualifying message, at least five non-whitespace
  characters, 60-second cooldown and a UTC daily cap of 150 coins.
- Pokédex milestones, paid once per account:
  - 25 species → 250 coins + 3 Great Balls
  - 50 species → 500 coins + 3 Ultra Balls
  - 100 species → 1500 coins + 10 Ultra Balls
  - 151 species → 5000 coins + 25 Ultra Balls
- All balance changes are recorded in `transactions`; balances cannot become
  negative.

## Collection and Pokédex

Every successful catch inserts a row into `pokemon_instances` with its own ID,
owner, species, shiny flag, ball and spawn reference. The `dex` table tracks
unique species, caught count, shiny flag and first-catch metadata; duplicates
remain in the collection and are counted per species.

`/dex [filter] [page]` is always **private** (ephemeral). It lists 12 species
per page in National Dex order, with a small sprite for caught species and a
translucent black placeholder for uncaught ones. A shiny catch is marked with
`✨`; there are no separate shiny sprites. Filters accept `shiny`, a species
name or a Dex number. The footer suggests the next page when more entries
match. See [`POKEDEX.md`](POKEDEX.md).

## Commands

| Command | Visibility | Purpose |
|---|---|---|
| `/start` | private | Register and receive the starting kit |
| `/bal` | private | Coins and ball inventory |
| `/stats` | private | Collection statistics |
| `/shop` | private | Ball prices |
| `/buy <ball> [count]` | private | Buy balls |
| `/daily` | private | Claim the daily bonus |
| `/dex [filter] [page]` | private | Pokédex with mini sprites |
| `/catch [ball]` | private reply, public result | Throw at the active spawn |
| `/top [coins\|dex\|shinies]` | public | Server leaderboard |
| `/whoami` | private | Show your Harmony user ID |
| `/help` | private | Command overview |
| `/spawn [species]` | admin | Force a spawn |

Spawn announcements and their catch/flee edits are the only ordinary public
messages. Harmony has no prefix commands; everything else is an interaction.

## Intentionally not implemented

Team assembly, dojo/leveling, Pokémon levels, gender, Master Ball and dynamic
per-spawn artwork are future ideas. Nothing in the teaser or docs should imply
they are playable now.
