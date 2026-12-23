# Concept: harmony-bot

Status: MVP rules frozen (except Phase 2 leveling mechanics, left open by choice).

## Guiding idea

An easy-to-join Pokémon-style collection game for a Harmony server: the bot
runs in the background, creates shared moments, and keeps people motivated
with rare discoveries, collection progress, and small daily challenges.

Deliberately **not a full Pokémon RPG**: nobody should have to play for hours
to make progress.

Trademark note: Pokémon names and sprites are protected. Fine for a private
server; before any public release the project should switch to its own
creature set.

## Core loop

1. **Spawn** – every 20–40 minutes a random Gen 1 Pokémon (151 species)
   appears in an active channel with artwork, name, and rarity.
2. **Catch** – registered players throw a purchased ball. Catch chance is a
   dice roll based on species rarity and ball multiplier.
3. **Reward** – a caught Pokémon is stored as an individual instance in the
   player's collection, updates their Pokédex, and awards coins.
4. **Economy** – earn coins through chat, `/daily`, catches, and milestones;
   spend them on stronger balls (and later consumables/cosmetics).

Persistent player collection and economy combined with short public spawn
rounds.

## Server scope and visibility

- **Single-server MVP (decided):** the data model is scoped to one Harmony
  server without `server_id` partitioning. This also fits Harmony's gateway
  cleanly, since `MESSAGE_CREATE` payloads carry `channel_id` and no
  `server_id` (`docs/build/gateway.md` in the Harmony repo). Multi-server
  isolation can be revisited later if needed.
- **Visibility – Variant A, logic only (decided):** everyone in the channel
  sees spawns and public catch attempts, while only registered players (`/start`)
  take part. Private status/shop actions use slash commands with ephemeral
  replies (`flags: 64`). Channel permission overrides are not managed by the
  bot because Harmony bots hold no roles, cannot assign roles to members, and
  cannot grant channel visibility on channels they only see via the installation
  channel list (`docs/build/permissions-rate-limits.md:104`).

## Species catalog and rarity

**Decided: explicit rarity tiers per species, decoupled from Base Stats.**

- Each of the 151 Gen 1 species lives in a static catalog (`1..151`) with:
  - `id`, `name`, `types`
  - explicit `rarity`: `common`, `uncommon`, `rare`, or `legendary`
  - Gen 1 `base_stats` (`hp`, `attack`, `defense`, `special`, `speed`)
  - normal and shiny artwork URLs
- Legendaries (Articuno, Zapdos, Moltres, Mewtwo, Mew) and iconic rare species
  are classified explicitly rather than derived from Base Stat Totals.
- Base stats are stored in the static catalog now and **reserved strictly for
  the future battle system**, so combat balance never distorts spawn or catch
  rates.

| Rarity | Spawn weight | Base catch chance | Catch reward |
|---|---|---|---|
| Common | 60 % | 60 % | 50 coins |
| Uncommon | 30 % | 40 % | 75 coins |
| Rare | 9 % | 20 % | 200 coins |
| Legendary | 1 % | 5 % | 600 coins |

Spawn probability is independent of catch chance. First catch of a new species
grants a **×3 coin bonus**.

## Spawn system

- Interval: 20–40 minutes (randomized within configurable bounds).
- Weighted rarity selection (60 % / 30 % / 9 % / 1 %), followed by a uniform
  pick within that rarity tier excluding recent repeats.
- Anti-repeat buffer: remember the last `N` spawned species (configurable,
  default 10) so the same Pokémon does not appear back-to-back.
- **Idle-safe scheduling (decided):**
  - Only channels with human chat activity within the last 30 minutes are
    eligible.
  - **No active channel means no spawn.** The scheduler waits for fresh
    activity and **never catches up** missed spawns after quiet periods (no
    post-idle spawn flood).
- At most one active spawn per channel (up to two in the game zone by
  default); a catch window of **3 minutes** by default, after which the
  Pokémon flees.
- `SPAWN_CHANNELS` (comma-separated channel UUIDs in `.env`) restricts where
  spawns may appear; if empty or `*`, any active text channel seen by the bot
  is eligible. The bot's Harmony installation decides which channels it can
  see (bots hold no roles; see `docs/SPAWN_SCHEDULER.md`).
- Later: dedicated spawn pools and multipliers for events.

## Catching

**Decided: multiple throws allowed, capped at 3 throws per player per spawn.**

- A spawn stays active until someone catches it or the catch window expires;
  a missed throw does **not** despawn the Pokémon.
- Each registered player may throw **at most 3 balls per spawn**, with a
  **3-second cooldown** between their throws. This keeps group encounters fun
  without making legendaries trivial when several players throw together.
- Every throw consumes 1 ball and runs inside a single atomic SQLite
  transaction (validate active spawn + 3-throw cap + cooldown + inventory ->
  deduct ball -> roll catch -> if caught, close spawn, create Pokémon instance,
  update Pokédex, award coins and milestones).
- Catch chance = `min(0.90, base_rarity_chance * ball_multiplier)`.
- Shiny chance = `1 / 512` (rolled when the Pokémon spawns).
- First successful throw wins the Pokémon and immediately closes the spawn.

## Individual Pokémon instances, duplicates, and Pokédex

**Decided: every caught Pokémon is stored as an individual instance.**

- Catching a Pokémon inserts a distinct row into `pokemon_instances` (unique
  ID, owner, original owner, species, shiny flag, ball used, spawn reference,
  timestamp) rather than only incrementing a counter.
- **Duplicates** are kept in the player's collection. In MVP they contribute to
  duplicate counts and collection stats; later they power trading, team
  selection for battles, and collection quests.
- **Pokédex goals:**
  - species progress (`42 / 151`)
  - per-species caught count, duplicate count, shiny count, and first-catch
    date
  - separate shiny collection progress
  - one-time milestone rewards at **25 / 50 / 100 / 151** unique species
- **Implemented view (decided):** `/dex` is private and pages through all 151
  species, 12 at a time. Caught species show their checked-in mini sprite,
  uncaught species a translucent black placeholder, and shinies a `✨` marker.
  See [`POKEDEX.md`](POKEDEX.md).
- **After 151 / 151:** there is **no mandatory prestige reset**. Players keep
  their collection permanently; endgame motivation comes from the Shiny
  Pokédex, badges, personal records, and seasonal/community events.

## Economy and anti-spam

Starting kit on `/start`: **200 coins + 10 Poké Balls**.

| Source | Reward | Rules |
|---|---|---|
| Chat activity | 5 coins / message | 60 s cooldown, **daily cap** (default 150 coins/day, UTC), at least 5 non-whitespace characters |
| `/daily` | 100 coins + streak growth | once per UTC day; milestones at 7/14/21/30, prestige at 30 |
| Catch | 25 / 50 / 150 / 500 coins | ×3 on first catch of that species |
| Pokédex milestones | Bonus coins / balls | One-time at 25 / 50 / 100 / 151 species |
| Catch drops | Balls, berries, lures | One weighted roll per successful catch (default 35 %) |

**Anti-spam filter for chat coins:**

- Bot accounts (`author.bot === true` or the bot's own `bot.id`), system
  messages and empty messages never grant chat-activity coins.
- Slash commands arrive via `INTERACTION_CREATE` rather than `MESSAGE_CREATE`
  and never trigger chat-activity coins either. The bot has no `!` prefix
  commands: Harmony only supports ephemeral replies on interaction callbacks.
- Both `coins_earned` and `coins_spent` are tracked for economy balancing;
  later phases add extra sinks (consumables, cosmetics, rotating shop offers).

| Item | Price | Catch multiplier |
|---|---|---|
| Poké Ball (`pokeball`) | 25 | 1.0× |
| Great Ball (`greatball`) | 75 | 1.5× |
| Ultra Ball (`ultraball`) | 200 | 2.0× |
| Master Ball (`masterball`) | not sold | guaranteed catch (day-30 daily reward) |

## XP and leveling (intentionally open for Phase 2)

**Status: open – deferred to Phase 2 design.**

Before locking in an XP/level formula, we want to revisit how the classic
Gen 1 Pokémon games handle leveling and decide what translates best to a chat
collection game (for example, per-Pokémon levels/experience groups on
`pokemon_instances` that later feed into v2 team battles, vs. or alongside a
trainer level).

Guiding constraint already agreed in principle: **leveling must not grant a
direct catch-rate bonus**, so veteran players do not snowball ahead of newer
members. Phase 1 MVP ships without XP/level calculations; `pokemon_instances`
and `users` can add XP/level columns cleanly via migration once the Gen 1
leveling model is chosen.

## Data model (SQLite, single-server MVP)

Uses Node 22's built-in `node:sqlite` (`DatabaseSync` + native `backup()`),
running in WAL mode.

```sql
users(
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  coins INTEGER NOT NULL DEFAULT 0,
  coins_earned INTEGER NOT NULL DEFAULT 0,
  coins_spent INTEGER NOT NULL DEFAULT 0,
  daily_at TEXT,
  last_coin_at TEXT,
  coins_today INTEGER NOT NULL DEFAULT 0,
  coins_day TEXT,
  created_at TEXT NOT NULL
)

inventory(
  user_id TEXT NOT NULL,
  item TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, item)
)

pokemon_instances(
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  original_owner_id TEXT NOT NULL,
  species_id INTEGER NOT NULL,
  shiny INTEGER NOT NULL DEFAULT 0,
  spawn_id TEXT,
  ball TEXT NOT NULL,
  caught_at TEXT NOT NULL
)

dex(
  user_id TEXT NOT NULL,
  species_id INTEGER NOT NULL,
  caught INTEGER NOT NULL DEFAULT 0,
  shiny INTEGER NOT NULL DEFAULT 0,
  first_instance_id TEXT,
  first_at TEXT NOT NULL,
  PRIMARY KEY (user_id, species_id)
)

spawns(
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  species_id INTEGER NOT NULL,
  rarity TEXT NOT NULL,
  shiny INTEGER NOT NULL DEFAULT 0,
  spawned_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  caught_by TEXT,
  caught_instance_id TEXT,
  status TEXT NOT NULL -- 'active' | 'caught' | 'expired'
)

throws(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE, -- Harmony message.id (idempotency)
  spawn_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  ball TEXT NOT NULL,
  chance REAL NOT NULL,
  rolled REAL NOT NULL,
  caught INTEGER NOT NULL,
  at TEXT NOT NULL
)

transactions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT UNIQUE,
  user_id TEXT NOT NULL,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  at TEXT NOT NULL
)

milestones(
  user_id TEXT NOT NULL,
  milestone INTEGER NOT NULL, -- 25 | 50 | 100 | 151
  claimed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, milestone)
)

meta(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
)
```

## Technical reliability and verified runtime assumptions

- **Idempotency:** every throw records the triggering Harmony `message.id` in
  `throws.event_id UNIQUE` (and coin/shop actions can record their event ID in
  `transactions.event_id UNIQUE`). If an event is ever delivered twice (e.g.
  overlapping connections), the duplicate is a safe no-op and never double-bills
  balls or double-pays rewards.
- **Restart recovery:** on boot, the bot queries `spawns WHERE status = 'active'`.
  Spawns past `expires_at` are marked `expired`; spawns still inside their
  catch window have their expiry timer re-armed for the remaining time, and
  the spawn scheduler starts a fresh interval timer without catch-up bursts.
- **Online backups:** instead of copying a live WAL file directly from the
  volume, backups use `backup(db, destPath)` from `node:sqlite` (SQLite's
  online backup API, verified in Node `v22.23.5`), exposed via an admin
  command and/or scheduled backup helper.
- **Admin access:** gated by `ADMIN_USER_IDS` (comma-separated Harmony user
  UUIDs in `.env`). Non-listed users cannot invoke admin commands (`/spawn`,
  backup).
- **Centralized config:** intervals, rarity weights, catch multipliers, ball
  prices, cooldowns, daily caps, and `ADMIN_USER_IDS` live in one config module.
- **Verified against Harmony (`harmony/docs/build/*`) and Node 22 (`v22.23.5`):**
  - `node:sqlite` works out of the box in Node 22 (`DatabaseSync`,
    `StatementSync`, and `backup` verified).
  - Slash commands (`PUT /commands` on `READY`) are global to the bot and
    idempotent. `INTERACTION_CREATE` is polled every 250 ms and must be
    acknowledged within **5 seconds** via `POST /interactions/{id}/callback`
    (`type: 4` direct reply or `type: 5` defer with `flags: 64`, allowing 15
    minutes for `PATCH /interactions/{id}/response`). Interactions are not
    replayed after a disconnect.
  - Attachments use URL-based `file` parts (`{ type: "file", url, fileType:
    "image", altText }`) on `POST /channels/{id}/messages`; there is no upload
    route.
  - Gateway reconnect has no session resume and does not replay missed events;
    a bot also receives its own `MESSAGE_CREATE` frames and must ignore
    `author.id === bot.id`.
  - MVP includes focused integration tests (`node:test`) for atomic/idempotent
    catch transactions, interaction callbacks (`flags: 64` + defer), image
    `file` message parts, and gateway reconnect recovery.

## Commands

### Slash – private (ephemeral, `flags: 64`)

| Command | Purpose |
|---|---|
| `/start` | Register + receive starting kit |
| `/help` | Command overview and rules |
| `/stats` | Trainer profile: ID, joined, money, collection, records |
| `/bal` | Wallet and item totals |
| `/bag`, `/inv` | Every ball and item you own |
| `/whoami` | Show your Harmony user ID |
| `/daily` | Claim 24 h daily coin bonus |
| `/shop` | List available balls and prices |
| `/announce` | Admin: post a versioned announcement |
| `/buy <ball\|item> [count]` | Purchase balls, berries or lures |
| `/use <item>` | Apply a per-channel spawn-rate effect |
| `/dex [filter] [detail] [grid]` | Pokédex progress, duplicates, shinies, mini sprites |
| `/research [claim]` | Daily field-research quests and rewards |
| `/exchange [item]` | Spend research points on items |
| `/craft [recipe]` | Craft items from ingredients |
| `/trade [action] [user] [pokemon] [code] [version]` | Escrow trade with another trainer |

### Slash – public

| Command | Purpose |
|---|---|
| `/catch [ball]` | Throw a ball at the channel's active spawn (max 3/spawn, 3 s cooldown) |
| `/top [coins\|dex\|shinies\|streak]` | Server leaderboard (private reply) |

### Slash – admin (`ADMIN_USER_IDS`)

| Command | Purpose |
|---|---|
| `/spawn [species]` | Trigger a spawn manually |

Spawn announcements are ordinary public channel messages. Private responses use
ephemeral interaction callbacks (`flags: 64`), because Harmony supports
ephemeral replies only there (`docs/build/commands.md`). `/catch` is also
answered ephemerally; the public result is the edited spawn message
(`🎉 Caught by …` / `💨 … fled!`).

## Roadmap

A looser, regularly updated ordering of these ideas lives in
[`ROADMAP.md`](../ROADMAP.md).

**Phase 1 – playable MVP**

- static Gen 1 catalog (151 species, explicit rarities, base stats stored for later)
- SQLite schema, migrations, and `node:sqlite` online backup helper
- idle-safe spawn loop + restart recovery
- atomic, idempotent `/catch` (max 3 throws/player/spawn, 3 s cooldown) + individual `pokemon_instances`
- slash commands (`flags: 64`): `/start`, `/help`, `/stats`, `/bal`, `/bag`, `/inv`, `/whoami`, `/daily`, `/shop`, `/buy`, `/dex`
- chat-activity coins (with anti-spam filter & daily cap), `/daily`, Pokédex milestones (25/50/100/151)
- `/top` leaderboard and `ADMIN_USER_IDS`-protected `/spawn`
- integration tests (`node:test`) for DB concurrency/idempotency, interactions, attachments, and reconnect

**Phase 2 – long-term motivation**

- catch-animation polish & Pokémon-type biome backgrounds (e.g. Bug/Grass in grassland, Rock/Ground like Geodude & Graveler in mountains, Water on shoreline; ~6 biome GIF pairs)
- Gen 1-inspired leveling/XP system (to be designed after revisiting classic Pokémon mechanics; no catch-rate bonus)
- daily & weekly missions (throw 3 balls, catch a Pokémon, discover a new species, catch 5 species, etc.)
- achievements and cosmetic badges
- extended shiny collection views and personal records
- additional coin sinks (consumables, cosmetics, rotating shop offers)

**Phase 3 – community**

- time-limited community events – e.g. **Safari Weekend** (2× rare spawn weight + a shared server goal like *"Catch 100 Pokémon together this weekend -> 250 coins for every participating player"*)
- extended leaderboards

## Future idea (v2): team battles & Harmony Activities

Harmony supports voice-channel **Activities** – currently one shared media
player per voice channel (`src/services/activities/activityService.ts` in the
Harmony repo; sources: file, URL, YouTube, SoundCloud, Spotify), with no bot
API in `docs/build/` yet.

v2 idea: let players assemble teams (up to 6 Pokémon from their
`pokemon_instances`) and battle another player's team – initially via chat
commands, and potentially on a Harmony Activity stage if Harmony adds a custom
app/bot surface for Activities.

**Strict scope boundary for MVP:**

- **Prepared in MVP data model:** individual `pokemon_instances` with owner
  tracking, plus static species `types` and Gen 1 `base_stats`.
- **Explicitly excluded from MVP:** movesets, type-effectiveness chart, combat
  loop/AI, team management UI/commands, and Harmony Activity integration.
