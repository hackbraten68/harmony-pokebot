# Roadmap

A loose, living list of where the bot could go. Grouping is intentionally
laissez-faire: **Next** is the current focus, **Later** is designed but not
scheduled, **Someday** is an idea worth keeping, **Blocked** depends on
something outside this repo. See [`docs/CONCEPT.md`](docs/CONCEPT.md) for the
design rationale and [`docs/GAME_MECHANICS.md`](docs/GAME_MECHANICS.md) for
what is playable today.

## Guiding constraints

- Keep the approved rarity balancing (60/30/9/1) and catch mechanics intact.
- Leveling, teams and battles must never grant a direct catch-rate bonus.
- Slash-command replies stay private; only spawn messages are public.
- No extra services: images come from the repo or existing Harmony
  infrastructure, and everything runs in one bot process with one SQLite
  database.
- No hard species filters that starve a rarity tier.

## Shipped (v1 MVP)

- 151 Gen I species with explicit rarities, anti-repeat buffer and 1/512
  shinies.
- Spawn lifecycle for **ambient** and **game zone** modes, including restart
  recovery, persisted game zone cap and round-robin cursor.
- `/catch` with three throws per spawn, cooldown, idempotent transactions and
  animated catch GIFs.
- Economy: `/shop`, `/buy`, `/daily`, chat coins, milestones and `/top`.
- Pokédex: 151 status grid, filtered sprite detail and mini face sprites on
  catches.
- Flee one-liners with weighted pools, species easter eggs and Safari Zone
  lines.
- Berries and lures with per-channel spawn-rate effects, a one-item-per-channel
  rule and server-event stacking (data-driven item catalog).
- Up to four concurrent game zone spawns (default two) with a three-minute
  catch window.
- Hype multiplier: faster spawns while many trainers are active, announced in a
  configurable channel.
- Encounter lures in their own slot: Rare Lure rarity shift and a weekly
  guaranteed Legendary Lure.
- Daily field research: deterministic quests, catch-driven progress, research
  points and item rewards.
- Oak's Exchange: research points redeemable for berries and encounter lures.
- Crafting: berries and balls combine into lures; recipes live in
  `src/data/recipes.json`.
- Trainer profile with sequential trainer IDs, relative join age and a full
  inventory view (`/bag`, `/inv`).
- Admin announcements from versioned Markdown files (`/announce`), with
  channel-specific targets and season-event broadcasts kept out of retention.
- Catch-streak rewards with coin bonuses, milestone balls and a `/top` board.
- Weighted catch drops: balls dominate, berries and Rare/Legendary Lures are
  the rare payoff, rolled only on a successful catch.
- Daily streak with UTC-day rewards, 7/14/21/30 milestones, Master Ball and
  prestige titles at day 30.
- Message and database retention: bot messages deleted after 30 days, local
  history pruned and the WAL checkpointed.
- Kanto server template plus admin documentation.

## Next

- **Biome type weighting** – within the rolled rarity tier, prefer species
  whose types match the channel's biome (initial multiplier 4x, configurable);
  tier probabilities stay untouched.
- **Apply the open player-guide corrections** – spawn conditions, rarity
  wording and the private `/top` reply.
- **Multi-category game zone** – support `GAME_CATEGORY_IDS` so the full Kanto
  structure can live in several categories without listing every channel.

## Later

- **Per-biome encounter tables** – authentic route-style species lists with
  their own weights, once type weighting proves fun.
- **Kanto Journey** – cosmetic route progress (Pallet Town → Indigo Plateau),
  later usable for quests.
- **XP and leveling** – design a Gen I-inspired model first; no catch-rate
  bonus.
- **Missions** – daily/weekly goals such as throwing balls, catching, or
  discovering a species.
- **Achievements and badges** – collection, shiny and streak milestones.
- **Shiny showcase posts** – opt-in announcements when a shiny is caught.
- **Extended shiny views and personal records**.
- **More coin sinks and items** – type lures, repels, cosmetics, rotating shop
  offers (the item catalog is data-driven, so new berries are a JSON entry).
- **Random item rewards for catch streaks** – replace the streak coin bonus
  with a weighted item pool once the distribution is decided.
- **Team assembly and dojo** – up to six Pokémon from `pokemon_instances`,
  with a separate team/dojo progression layer.
- **Trading** – player-to-player trades built on individual instances.
- **Battles** – chat battles first; a Harmony Activities stage only if
  Harmony adds a bot surface for it.
- **Seasonal events** – Safari Weekend, community goals and time-limited
  multipliers.
- **Extended and seasonal leaderboards** – more `/top` boards, monthly or
  seasonal rankings.
- **More Harmony integrations** – reactions and threads where the game
  actually needs them.
- **Harmony-side retention for game channels** – a per-channel message
  retention setting (or a careful ops job) so non-bot messages do not grow
  forever.

## Someday

- **More Kanto locations** – the server template can grow new channels without
  code changes; only `GAME_CHANNEL_IDS` changes.
- **Cross-server events** – explicitly out of scope while the data model is
  single-server, but worth remembering.
- **A public Pokédex showcase** – currently private by decision; revisit only
  if players ask for it.

## Blocked / deliberately deferred

- **Other 100 % catch guarantees** – the Master Ball is in (day-30 daily
  reward, guaranteed catch); every other guarantee needs a product decision.
- **Dynamic per-spawn cards with level/gender** – blocked by bot-controlled
  image hosting; Harmony attachments are URL-only.
- **Custom per-server spawn artwork** – would need hosting and moderation.
