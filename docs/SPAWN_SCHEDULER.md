# Spawn scheduler

The spawn scheduler creates and expires spawns. Catching, ball consumption and
rewards live in `src/catch-service.mjs` and the `/catch` command.

## Scheduling and eligibility

- One `setTimeout` scheduler runs per bot process. Gateway reconnects do not
  start another scheduler.
- The default interval is randomized from 20 to 40 minutes. Set
  `SPAWN_MIN_MINUTES` and `SPAWN_MAX_MINUTES` to change the bounds.
- After a quiet period, the first human activity brings the next attempt
  forward once to a randomized 5–10 minutes (`QUICK_SPAWN_MIN_MINUTES` /
  `QUICK_SPAWN_MAX_MINUTES`; `0` disables it). It replaces the pending timer
  instead of adding a second one, and later messages do not keep resetting it.
- A channel is eligible after human text-channel activity within the last 30
  minutes. Bot and system messages, the bot's own messages, and threads do not
  refresh activity.
- `SPAWN_CHANNELS` optionally limits eligible channels to a comma-separated
  list of channel IDs. Set it to `*` (or leave it empty) for server-wide
  spawns in every text channel the bot can see.
- Server-wide access is granted in Harmony, not here: a bot holds no roles, so
  its installation (permission flags plus an optional channel list) and
  `@everyone` decide what it can see. Under **Server settings → Advanced
  settings → Server bots → Channels**, either clear the channel list
  ("Channels @everyone can view") or list every channel. Chat coins already
  count in every channel the bot can see, independent of `SPAWN_CHANNELS`.
- If no channel is eligible at a timer tick, the scheduler waits for a new
  randomized interval. It does not queue or replay missed spawns.

## Game zone mode

- `SPAWN_MODE` selects `ambient`, `gamezone` or `both` (default `both`).
  Ambient keeps the rules above; the game zone runs its own timer.
- Game zone channels come from `GAME_CHANNEL_IDS` when set. Explicit IDs take
  precedence and skip category discovery entirely. Otherwise the bot resolves
  the text channels (`type: 0`) whose `category_id`/`parent_id` matches
  `GAME_CATEGORY_ID` via `GET /servers/{id}/channels`; this requires
  `HARMONY_SERVER_ID`.
- The game zone interval defaults to 1–2 minutes (`GAME_SPAWN_MIN_MINUTES`,
  `GAME_SPAWN_MAX_MINUTES`). It ignores chat activity unless
  `GAME_REQUIRE_ACTIVITY=true`.
- Up to `GAME_MAX_ACTIVE_SPAWNS` (default 2, maximum 4) game zone spawns can be
  active at once. The cap is checked inside the same SQLite transaction that
  creates the spawn, so it also holds after a restart or with overlapping
  timers. Round-robin position is stored in the `meta` table
  (`gamezone_round_robin_next`) and survives restarts.
- A spawn stays catchable for `SPAWN_WINDOW_SECONDS` (default 180). Overlap
  only happens when the spawn interval is shorter than that window.
- Game zone channels are excluded from ambient selection, and messages there
  do not arm the ambient quick spawn. Chat coins still apply.
- An invalid category, missing server ID or a category without text channels
  disables only the game zone (with a logged error); ambient keeps running.
  There is no silent fallback to other channels.
- Spawn creation reserves the channel and game zone slot synchronously inside
  one SQLite transaction before any Harmony request, so overlapping timers
  cannot violate either constraint.

## Spawn choice and lifecycle

- Select a rarity tier with the approved 60/30/9/1 weights, then select a
  species in that tier while excluding the recent-species buffer. The buffer
  defaults to 10 and can be set with `ANTI_REPEAT_HISTORY` (maximum 150 of the
  151-species catalog). If a whole tier is still in the buffer, its oldest
  entry is released; the tier weights are never renormalized.
- Roll shiny once at the configured odds (default 1/512) and persist the result
  before attempting to announce it.
- A spawn is stored as `active` for three minutes by default. `SPAWN_WINDOW_SECONDS`
  changes the lifetime. The per-channel partial unique index prevents two
  active spawns in the same channel.
- The announcement contains the species, rarity, shiny marker when applicable,
  artwork URL when available, and the `/catch` instruction. Missing
  artwork produces a text-only announcement.
- On delivery failure, the scheduler marks the spawn `expired`. A spawn without
  a persisted message ID is also expired on restart, so it is never blindly
  reannounced. Successful active spawns recover their existing expiry timers.
- One minute before expiry the spawn message is edited once with the updated
  timer (`⏳ Time remaining: 1 minute`). Harmony has no live countdown, and a
  single edit stays far below the rate limit. The edit is skipped when the
  spawn was already caught, and it is re-armed after a restart.
- Expiry updates the SQLite status to `expired` and edits the original spawn
  message to `💨 <name> fled!` (keeping its artwork). When a player catches the
  Pokémon instead, the status becomes `caught` and the catch command edits the
  same message to `🎉 Caught by <player> with a <ball>!`. A caught spawn's expiry
  timer fires later but changes nothing.
- Harmony has no width or height option for message images: a `file` part is
  shown at the image's natural size. The official artwork is large; the catalog
  also stores a 96×96 sprite fallback if a smaller spawn image is preferred.
  The *Pokédex* uses separate checked-in 114×104 face sprites from
  `assets/pokedex/normal/` and `assets/pokedex/shiny/`; see [`POKEDEX.md`](POKEDEX.md).

The local species catalog is the only runtime source of Pokémon metadata. The
scheduler makes no PokéAPI calls. Image URL availability and redistribution
rights are separate concerns; the catalog stores URLs, not image binaries.
