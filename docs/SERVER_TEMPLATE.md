# Kanto server template

[`pokebot-kanto-adventures.harmony-template.json`](../pokebot-kanto-adventures.harmony-template.json)
is a ready-to-import Harmony server template for a Pokémon community built
around this bot. It uses the `harmony.server-template` format, version 1.

## What the template creates

- **Server:** `Pokébot: Kanto Adventures`, public, category `gaming`, with a
  short description, seven rules and cross-server emojis enabled (needed for
  the custom ball emojis).
- **Roles:** `everyone` (default) and `Admin` (full permissions).
- **5 categories and 17 channels** – 11 text channels and 6 voice channels.
- **Automod:** mention spam, message flood and cross-channel spam enabled;
  invite blocking, slur presets and new-member restrictions prepared but
  disabled. Raid protection alerts only.
- **Welcome screen:** the Kanto welcome message, the seven rules with
  descriptions, and acceptance required before members can chat.
- **Settings:** system channel is `#🎒-trainer-lounge`, notifications default
  to mentions only.

## Structure

```
Pokébot: Kanto Adventures
│   public · gaming · cross-server emojis allowed
│
├── welcome
│   └── 📢-announcements                    Text
│
├── 🧪 PROFESSOR OAK'S LAB
│   ├── 📜-trainer-guide                    Text
│   └── 🎒-trainer-lounge                   Text  ← system channel
│
├── 🗺️ KANTO MAP                           ← Game Zone (spawns happen here)
│   ├── 🏡-pallet-town                      Text
│   ├── 🌲-viridian-forest                  Text
│   ├── ⛰️-mt-moon                          Text
│   ├── 👻-pokemon-tower                    Text
│   ├── 🌊-sea-routes                       Text
│   └── 🦋-safari-zone                      Text
│
├── 🏆 TRAINER HALL
│   ├── 🏅-indigo-plateau                   Text
│   └── ✨-shiny-showcase                   Text
│
└── Voice Channels
    ├── 🏥 Pokémon Center
    ├── 🔥 Campfire
    ├── 🚢 S.S. Anne
    ├── ⚔️ Battle Arena
    ├── 🔄 Trading Corner
    └── 🌙 Lavender Town

Roles: everyone, Admin
Automod enabled: mention spam, message flood, cross-channel spam
Welcome: rules + message, acceptance required
```

## Import and setup

1. Import the JSON in Harmony when creating a server (server template flow).
   The file is data only – do not add comments or extra fields to it.
2. Install the bot in the new server and make sure it can see and post in the
   six `🗺️ KANTO MAP` text channels.
3. Copy each channel ID (`GET /servers/{server.id}/channels` or the Harmony UI)
   into `.env`:

   ```env
   SPAWN_MODE=gamezone
   GAME_CHANNEL_IDS=<pallet-town>,<viridian-forest>,<mt-moon>,<pokemon-tower>,<sea-routes>,<safari-zone>
   GAME_SPAWN_MIN_MINUTES=5
   GAME_SPAWN_MAX_MINUTES=8
   GAME_MAX_ACTIVE_SPAWNS=1
   GAME_ROTATION=round-robin
   GAME_REQUIRE_ACTIVITY=false
   ```

   `GAME_CHANNEL_IDS` takes precedence over `GAME_CATEGORY_ID`. With
   `SPAWN_MODE=gamezone` no chat activity is needed for spawns, and the other
   channels never get spawns. If you want ambient spawns as well, use
   `SPAWN_MODE=both` and restrict them with `SPAWN_CHANNELS`.
4. Upload the ball emoji images to the server if you want the custom
   Poké/Great/Ultra Ball parts, then set `POKEBALL_EMOJI_NAME` and friends.
5. Run `npm test`, start the bot and verify a spawn in each of the six Kanto
   channels before inviting players.

## Template notes for admins

- `default_role` is `null`: new members receive no role until you assign one.
- Automod `alert_channel` is unset – set it if you want moderation alerts.
- `invite_permissions.who_can_create` is `everyone`; tighten it before opening
  the server if members should not create invites.
- The template ships only `everyone` and `Admin`. Add moderation or
  achievement roles (Gym Leader, Elite Four, Shiny Hunter, …) after import.
- The bot itself is not part of the template; installing it is a separate step.
