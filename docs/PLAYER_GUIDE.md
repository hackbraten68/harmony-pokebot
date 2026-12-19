# Player guide

Welcome! This bot is a casual Generation I collection game inside your Harmony
server. Wild Pokémon appear in chat, you throw balls at them, and you build a
Pokédex of all 151 original species.

## Getting started

1. Send `/start` in any channel where the bot can reply. You receive **200
   coins** and **10 Poké Balls** once. Use `/whoami` if you need your Harmony
   user ID for admin setup.
2. Wait for a public spawn announcement like `🌿 A wild Pikachu appeared!`.
   Spawns only happen in channels with recent human chat activity, so just
   talking normally keeps the server alive. A spawn stays for two minutes.
3. Throw with `/catch`, `/catch poke`, `/catch great` or `/catch ultra`. You
   get up to three throws per spawn, three seconds apart. A miss does not end
   the encounter; the first hit wins the Pokémon for that thrower.
4. Check your progress with `/dex`, your wallet with `/bal`, and statistics
   with `/stats`.

All slash-command replies are private. Only spawn announcements and their
final `Caught`/`Fled` edits appear in the channel, plus the public `/top`
leaderboard.

## Balls and catching

| Ball | Price | Alias | Catch power |
|---|---:|---|---|
| Poké Ball | 25 | `poke`, `pb` | Rare species 20 %, common 60 % |
| Great Ball | 75 | `great`, `gb` | Rare species 30 %, common capped at 90 % |
| Ultra Ball | 200 | `ultra`, `ub` | Rare species 40 %, common capped at 90 % |

Rarity tiers and their base chances are Common 60 %, Uncommon 30 %, Rare 9 %
and Legendary 1 %. The ball multiplier is capped at a 90 % final chance, so
even the best ball is not a guaranteed catch. Shinies are rare (1/512) and get
a `✨` marker. Stronger balls cost more at `/shop`; buy 1–100 at a time with
`/buy ultra 10`.

Every first catch of a new species pays triple coins. `/daily` gives 100 coins
every 24 hours, and normal chat messages earn 5 coins (with a cooldown and a
daily cap). Reaching 25, 50, 100 and 151 unique species pays one-time coin and
ball milestones.

## Commands

| Command | Purpose |
|---|---|
| `/start` | Register once and receive the starting kit |
| `/help` | Command overview |
| `/bal` | Coin balance and ball inventory |
| `/stats` | Total catches, unique species, shinies |
| `/shop` | Ball prices |
| `/buy <ball> [count]` | Buy balls |
| `/daily` | Claim the daily bonus |
| `/dex [filter] [detail]` | Private Pokédex: overview or sprite list |
| `/catch [ball]` | Throw at the active spawn |
| `/top [coins\|dex\|shinies]` | Public leaderboard |
| `/whoami` | Show your user ID |

Admin-only: `/spawn [species]` forces a spawn by name or National Dex number.

## Pokédex

`/dex` shows all 151 species at once as a compact grid: `●` caught, `✦` shiny,
`·` missing – followed by your caught species with counts. `/dex detail` shows
the caught species as small face sprites, and `/dex filter:shiny`,
`/dex filter:pikachu` or `/dex filter:25` narrows it to matching sprites (at
most 20 per answer). `/dex` is always private.

## FAQ

**Nothing spawns.** Spawns need at least one normal human text message in an
eligible channel in the last 30 minutes. Slash commands and idle channels do
not count; after a quiet period the next spawn is pulled forward once.

**My catch reply shows text instead of a ball emoji.** The ball emoji images
must be uploaded to Harmony and their names configured by the server operator.
If an emoji cannot be resolved, the bot falls back to plain text and the catch
still succeeds.

**I missed the spawn.** Two minutes is short; keep `/catch` ready. The channel
message changes to a flee result when the window expires.

For the full rules and balancing tables, see [`GAME_MECHANICS.md`](GAME_MECHANICS.md).
