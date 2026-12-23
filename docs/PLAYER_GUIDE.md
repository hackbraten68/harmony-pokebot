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
   talking normally keeps the server alive. A spawn stays for three minutes.
3. Throw with `/catch`, `/catch poke`, `/catch great`, `/catch ultra` or
   `/catch master`. You get up to three throws per spawn, three seconds apart.
   A miss does not end the encounter; the first hit wins the Pokémon for that
   thrower.
4. Check your progress with `/dex`, your wallet with `/bal`, your items with
   `/bag`, and statistics with `/stats`.

All slash-command replies are private. Only spawn announcements and their
final `Caught`/`Fled` edits appear in the channel.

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

Successful catches can also drop an item: mostly Poké Balls, sometimes a berry
or lure, and very rarely a Rare or Legendary Lure. A missed throw never drops
anything. Every first catch of a new species pays triple coins. `/daily` gives 100 coins
every 24 hours, and normal chat messages earn 5 coins (with a cooldown and a
daily cap). Reaching 25, 50, 100 and 151 unique species pays one-time coin and
ball milestones.

Catch streaks add a small coin bonus on every catch: `+2` per streak level, up
to `+25`. Streak 2 pays a Poké Ball, streak 5 a Great Ball, every 10th catch
in a row an Ultra Ball and a 100 catch streak a Master Ball. A streak breaks as soon as you miss with your last
throw on a spawn – three misses on one Pokémon – no matter whether it later
flees or is caught by another player. Stopping early protects the streak.
Check the current and best streak in `/stats`
and the ranking in `/top streak`.

While many trainers chat, the server enters **hype** and wild Pokémon appear
faster (up to 2×). Hype never changes rarity, shiny odds or catch chances; a
card in the trainer lounge announces each new hype level.

## Field research

`/research` shows three daily quests per UTC day: catch Pokémon, catch a type,
catch a rarity, reach a streak, or find a shiny. They rotate at midnight UTC.
Completed quests are claimed with `/research claim:<slot>` and pay research
points plus occasional items. Rare quests (shiny, legendary) pay much more.

Spend the points with `/exchange`: it lists the offers (berries, lures, Rare
and Legendary Lures) and redeems one with `/exchange item:<name>`.

`/craft` turns berries and balls into stronger lures: it lists the recipes and
crafts one with `/craft recipe:<name>`. Missing ingredients are shown per item,
and a failed craft never consumes anything.

## Daily rewards

`/daily` can be claimed once per UTC day. Consecutive days build a streak: the
coin reward grows by 10 per day, with big milestone rewards on days 7, 14, 21
and 30. Day 30 pays a **Master Ball** (always catches), grants a prestige title
(Streak Geek → Streak Expert → Streak Master) and doubles all later daily
claims. Missing a day restarts the streak at 1.

## Berries and lures

`/shop` also lists berries and lures. Buy them with `/buy` and activate one
with `/use <item>` in the channel where you want faster spawns. An effect
lasts 10–20 minutes depending on the item, works in both spawn modes, and only
one item effect can run per channel at a time – using another while one is
active is rejected without consuming it. Server or weekend events can stack on
top, up to a 4× total multiplier. Rarity, shiny odds and catch chances are
unchanged.

New trainers start with 2 Razz Berries and 1 Nanab Berry.

Two special lures use a separate slot and can run alongside a berry:

- **Rare Lure** – the next spawn in the channel has boosted Rare odds.
- **Legendary Lure** – the next spawn is a guaranteed Legendary, once per
  week per server.

## Commands

| Command | Purpose |
|---|---|
| `/start` | Register once and receive the starting kit |
| `/help` | Command overview |
| `/bal` | Coin balance and item totals |
| `/bag`, `/inv` | All balls and items you own |
| `/stats` | Trainer profile, collection and records |
| `/shop` | Ball and item prices |
| `/buy <ball\|item> [count]` | Buy balls, berries or lures |
| `/use <item>` | Boost spawns in this channel for a while |
| `/daily` | Claim the daily bonus |
| `/dex [filter] [detail] [grid]` | Private Pokédex: summary, sprite list or 151 grid |
| `/catch [ball]` | Throw at the active spawn |
| `/top [coins\|dex\|shinies\|streak]` | Server leaderboard |
| `/research [claim]` | Daily quests and rewards |
| `/exchange [item]` | Spend research points on items |
| `/craft [recipe]` | Craft items from ingredients |
| `/trade [action] [user] [pokemon] [code] [version]` | Trade Pokémon with another trainer |
| `/whoami` | Show your user ID |

Admin-only: `/spawn [species]` forces a spawn by name or National Dex number,
and `/announce post:<slug> [channel]` posts a Markdown announcement from
`src/data/announcements/` (see [`ANNOUNCEMENTS.md`](ANNOUNCEMENTS.md)).

## Pokédex

`/dex` summarizes your progress: counts per rarity, your caught species and
the missing Dex numbers as ranges. `/dex grid` shows all 151 as a compact grid
(`●` caught, `✦` shiny, `·` missing), and `/dex detail` shows the caught
species as small face sprites. `/dex filter:shiny`, `/dex filter:pikachu` or
`/dex filter:25` narrows it to matching sprites (at most 20 per answer).
`/dex` is always private.

`/dex` is always private. It counts a species you received through a trade as
**obtained** (`⇄`), but only wild catches count as **original catches** – the
summary shows both numbers.

## Trading

You can swap one Pokémon with another trainer. Both offers are held safely by
the bot until both of you confirm; nothing can be lost or pulled out twice.

```
/trade action:open user:<name> [pokemon]
/trade action:accept code:<code>
/trade action:offer pokemon:<name|number|#tag> [code]
/trade action:confirm code:<code> version:<n>
/trade action:cancel [code]
```

- Both Pokémon must have the **same rarity**, and shiny only trades for shiny.
- Both trainers pay a fee (common 100, uncommon 250, rare 750, legendary 2500
  coins; shiny doubles it). Nothing is charged if the trade is cancelled or
expires.
- Limit: 10 trades per day, 1 legendary trade per day, one trade at a time,
  10 minutes to finish it. Your account must be 24 h old and have caught 10
  Pokémon yourself.
- A Pokémon can only be traded **once in its life** – after that it stays with
  its new trainer forever.
- A traded species fills your Pokédex as obtained and can complete Dex
  milestones, but it never counts as a catch, a catch streak or research.
- If you complete all 151 species by catching every one yourself, you unlock
the one-time **Unique Collector** notice.

## FAQ

**Nothing spawns.** Spawns need at least one normal human text message in an
eligible channel in the last 30 minutes. Slash commands and idle channels do
not count; after a quiet period the next spawn is pulled forward once.

**My catch reply shows text instead of a ball emoji.** The ball emoji images
must be uploaded to Harmony and their names configured by the server operator.
If an emoji cannot be resolved, the bot falls back to plain text and the catch
still succeeds.

**I missed the spawn.** Three minutes is short; keep `/catch` ready. The
channel message changes to a flee result when the window expires.

For the full rules and balancing tables, see [`GAME_MECHANICS.md`](GAME_MECHANICS.md).
