# Announcements and season events

The bot can post curated messages to three channels and keep season-event
broadcasts in sync with `src/data/events.json`.

## Channels

| Channel key | Environment variable | Purpose |
|---|---|---|
| `announcement` | `ANNOUNCEMENT_CHANNEL_ID` | Release notes and general updates |
| `guide` | `TRAINER_GUIDE_CHANNEL_ID` | Trainer guide updates |
| `chat` | `TRAINER_CHAT_CHANNEL_ID` | Short season-event and boost broadcasts |

All three are optional. A post to an unconfigured channel is rejected with a
clear message and nothing is sent. Channel IDs are UUIDs from Harmony; they are
not secrets, but they live in `.env`, which is gitignored.

## Posting an announcement

Announcements are Markdown files in `src/data/announcements/`. The file name is
the slug used by the command:

```md
# Trainer Guide · December 2026

**Become a Trainer**
Use `/start` to create your Trainer Profile...
```

- The first line must be `# Title`. It becomes the card title.
- Everything after it is the body.
- Add a new file for every update. Existing files stay as history.

Admins post a file with:

```
/announce post:trainer-guide
/announce post:trainer-guide channel:guide
/announce post:economy-update channel:announcement
```

`post` is the file name without `.md`. `channel` defaults to `announcement` and
accepts `announcement`, `guide` or `chat`.

The command is restricted to the user IDs in `ADMIN_USER_IDS`. It answers
ephemerally with the target channel and the Harmony message ID.

When the instance supports the `cards` capability, the post is a native card
with the title and body. Older instances receive a plain text message with a
bold title.

## Retention

Announcement messages are recorded in `bot_messages` with `keep = 1`. The
retention job skips them, so they stay until an admin deletes them. Normal bot
messages still follow `MESSAGE_RETENTION_DAYS` (default 30).

Season-event broadcasts use `keep = 0` by default and disappear with the normal
retention. Pass `keep` when that should change.

## Season events

`src/data/events.json` lists planned events:

```json
{
  "events": [
    {
      "id": "winter-weekend",
      "title": "Winter Weekend",
      "text": "Double spawns in every channel all weekend.",
      "start": "2026-12-19T00:00:00.000Z",
      "end": "2026-12-21T23:59:59.000Z"
    }
  ]
}
```

- `id` is a slug and must be unique.
- `start` and `end` are ISO timestamps; `end` must be after `start`.
- The broadcaster runs at startup and every minute. It posts one start message
  when the event begins and one end message when it ends.
- Every phase is recorded in `event_broadcasts`, so restarts never repeat a
  message.
- If the event ended before its start message was ever posted, nothing is sent.
- If the chat channel is not configured, the phase is retried later instead of
  being marked as sent.
- Invalid entries fail the load with a clear error in the log; the rest of the
  bot keeps running.

The broadcast is informational. It does not change spawn rates or rewards.
Mechanical boosts belong to the effect stores and should be balanced in the
economy simulation first (`npm run economy:simulate`).

## Adding a new post

1. Create `src/data/announcements/<slug>.md` with a `# Title`.
2. Keep it reasonably short; very long posts may hit the client's card text
   limit even though the bot sends them in one part.
3. Run `npm test`.
4. Deploy, then post with `/announce post:<slug>` as an admin.
