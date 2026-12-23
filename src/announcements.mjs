// Posts versioned announcement documents from src/data/announcements/ to a
// configured channel and keeps them out of the message retention.
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { card } from './cards.mjs'

const DEFAULT_DIRECTORY = fileURLToPath(new URL('./data/announcements/', import.meta.url))
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const CHANNEL_KEYS = Object.freeze({
  announcement: 'announcementChannelId',
  guide: 'trainerGuideChannelId',
  chat: 'trainerChatChannelId',
})

// A post is a Markdown file: "# Title" on the first line, then the body.
export function parseAnnouncement(markdown, slug = null) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').trim().split('\n')
  const heading = /^#\s+(.+)$/.exec((lines[0] ?? '').trim())
  if (!heading) throw new Error('announcement must start with "# Title"')
  const title = heading[1].trim()
  const body = lines.slice(1).join('\n').trim()
  if (!body) throw new Error('announcement body is empty')
  return { slug, title, body }
}

export function createAnnouncementService({
  api,
  database,
  config = {},
  directory = DEFAULT_DIRECTORY,
  readFileFn = readFile,
  readdirFn = readdir,
  now = () => new Date(),
} = {}) {
  if (!api || typeof api.sendMessage !== 'function') {
    throw new TypeError('Harmony API with sendMessage is required')
  }
  if (!database?.raw || typeof database.raw.prepare !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }

  async function list() {
    const entries = await readdirFn(directory)
    return entries
      .filter((entry) => entry.endsWith('.md'))
      .map((entry) => entry.slice(0, -3))
      .filter((slug) => SLUG_PATTERN.test(slug))
      .sort()
  }

  // Shared by versioned posts and dynamic broadcasts (season events).
  async function send({
    channel = 'announcement',
    title,
    body,
    eyebrow = 'Pokébot update',
    footer = null,
    purpose = 'announcement',
    cards = false,
    keep = true,
  } = {}) {
    const channelKey = CHANNEL_KEYS[channel]
    if (!channelKey) return { status: 'unknown_channel', channel }
    const channelId = config[channelKey]
    if (!channelId) return { status: 'no_channel', channel }
    if (typeof title !== 'string' || title.trim() === '') {
      throw new TypeError('announcement title is required')
    }
    if (typeof body !== 'string' || body.trim() === '') {
      throw new TypeError('announcement body is required')
    }

    const content = cards
      ? [
          card({
            eyebrow,
            title: title.trim(),
            text: body.trim(),
            ...(footer ? { footer } : {}),
          }),
        ]
      : `**${title.trim()}**\n\n${body.trim()}`

    const message = await api.sendMessage(channelId, content)
    const messageId = typeof message?.id === 'string' ? message.id : null
    if (messageId) {
      database.raw
        .prepare(`INSERT INTO bot_messages (id, channel_id, purpose, sent_at, keep)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
        .run(messageId, channelId, purpose, now().toISOString(), keep ? 1 : 0)
    }
    return { status: 'posted', title: title.trim(), channel, channelId, messageId }
  }

  async function post({ slug, channel = 'announcement', cards = false } = {}) {
    if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) {
      return { status: 'invalid_slug', slug, available: await list().catch(() => []) }
    }
    if (!CHANNEL_KEYS[channel]) return { status: 'unknown_channel', channel }

    let markdown
    try {
      markdown = await readFileFn(path.join(directory, `${slug}.md`), 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      return { status: 'not_found', slug, available: await list().catch(() => []) }
    }

    const announcement = parseAnnouncement(markdown, slug)
    const result = await send({
      channel,
      title: announcement.title,
      body: announcement.body,
      footer:
        channel === 'guide' ? 'Trainer guide' : channel === 'chat' ? 'Trainer chat' : 'Announcements',
      purpose: `announcement:${channel}`,
      cards,
    })
    return { ...result, slug }
  }

  return { post, send, list }
}
