import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { createAnnouncementService, parseAnnouncement } from '../src/announcements.mjs'
import { openDatabase } from '../src/db.mjs'

const NOW = new Date('2026-02-01T00:00:00.000Z')
const CHANNELS = {
  announcementChannelId: 'announcement-channel',
  trainerGuideChannelId: 'guide-channel',
  trainerChatChannelId: 'chat-channel',
}

async function withService(run, { config = CHANNELS } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-announcements-'))
  const database = openDatabase()
  const sent = []
  const api = {
    async sendMessage(channelId, content) {
      sent.push({ channelId, content })
      return { id: `message-${sent.length}` }
    },
  }
  const service = createAnnouncementService({ api, database, config, directory, now: () => NOW })
  try {
    await writeFile(path.join(directory, 'hello-trainers.md'), '# Hello Trainers\n\nA new season starts.\n')
    await writeFile(path.join(directory, 'second-post.md'), '# Second Post\n\nMore news.\n')
    await run({ service, database, sent, directory })
  } finally {
    database.close()
    await rm(directory, { recursive: true, force: true })
  }
}

test('parses the title from the first heading and keeps the rest as body', () => {
  assert.deepEqual(parseAnnouncement('# Title line\n\nBody **text**.\n', 'slug'), {
    slug: 'slug',
    title: 'Title line',
    body: 'Body **text**.',
  })
  assert.throws(() => parseAnnouncement('No heading\nbody'), /# Title/)
  assert.throws(() => parseAnnouncement('# Only a title'), /body/)
})

test('lists and posts markdown announcements as text by default', async () => {
  await withService(async ({ service, database, sent }) => {
    assert.deepEqual(await service.list(), ['hello-trainers', 'second-post'])
    const result = await service.post({ slug: 'hello-trainers' })
    assert.equal(result.status, 'posted')
    assert.equal(result.title, 'Hello Trainers')
    assert.equal(result.channelId, 'announcement-channel')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].channelId, 'announcement-channel')
    assert.match(sent[0].content, /^\*\*Hello Trainers\*\*/)
    assert.match(sent[0].content, /A new season starts/)

    const row = database.raw.prepare('SELECT * FROM bot_messages WHERE id = ?').get('message-1')
    assert.equal(row.channel_id, 'announcement-channel')
    assert.equal(row.purpose, 'announcement:announcement')
    assert.equal(row.keep, 1, 'announcements are excluded from retention')
  })
})

test('posts cards when the caller supports them and routes to guide and chat', async () => {
  await withService(async ({ service, sent }) => {
    await service.post({ slug: 'hello-trainers', channel: 'guide', cards: true })
    await service.post({ slug: 'second-post', channel: 'chat' })
    assert.equal(sent[0].channelId, 'guide-channel')
    assert.equal(sent[0].content[0].type, 'card')
    assert.equal(sent[0].content[0].title, 'Hello Trainers')
    assert.equal(sent[0].content[0].footer, 'Trainer guide')
    assert.equal(sent[1].channelId, 'chat-channel')
    assert.equal(sent[1].content.includes('Second Post'), true)
  })
})

test('reports missing channels, unknown slugs and unknown channels without sending', async () => {
  await withService(async ({ service, sent }) => {
    assert.deepEqual(await service.post({ slug: 'hello-trainers', channel: 'nope' }), {
      status: 'unknown_channel',
      channel: 'nope',
    })
    assert.equal((await service.post({ slug: '../secret' })).status, 'invalid_slug')
    const missing = await service.post({ slug: 'does-not-exist' })
    assert.equal(missing.status, 'not_found')
    assert.deepEqual(missing.available, ['hello-trainers', 'second-post'])
    assert.equal(sent.length, 0)
  }, { config: { ...CHANNELS, announcementChannelId: null } })
})

test('send() posts dynamic broadcasts with their own purpose and keep flag', async () => {
  await withService(async ({ service, database, sent }) => {
    const result = await service.send({
      channel: 'chat',
      title: 'Winter event',
      body: 'Double spawns all weekend.',
      eyebrow: 'Season event',
      footer: 'Kanto Adventure',
      purpose: 'season-event',
      cards: true,
      keep: false,
    })
    assert.equal(result.status, 'posted')
    assert.equal(sent[0].channelId, 'chat-channel')
    assert.equal(sent[0].content[0].eyebrow, 'Season event')
    const row = database.raw.prepare('SELECT purpose, keep FROM bot_messages WHERE id = ?').get('message-1')
    assert.deepEqual({ ...row }, { purpose: 'season-event', keep: 0 })
    await assert.rejects(() => service.send({ channel: 'chat', title: '', body: 'x' }), /title/)
  })
})
