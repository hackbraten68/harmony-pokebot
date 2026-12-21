import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createEffectStore } from '../src/effect-store.mjs'
import { createEncounterStore } from '../src/encounter-store.mjs'
import { createItemService } from '../src/item-service.mjs'
import { createPlayerStore } from '../src/player-store.mjs'

function withServices(run, { start = new Date('2026-01-01T00:00:00.000Z') } = {}) {
  const database = openDatabase()
  const playerStore = createPlayerStore(database)
  const effectStore = createEffectStore(database)
  const encounterStore = createEncounterStore(database)
  let current = start
  const itemService = createItemService({
    database,
    playerStore,
    effectStore,
    encounterStore,
    now: () => current,
  })
  try {
    run({
      database,
      playerStore,
      effectStore,
      encounterStore,
      itemService,
      advance: (ms) => { current = new Date(current.getTime() + ms) },
      now: () => current,
    })
  } finally {
    database.close()
  }
}

test('uses a berry atomically and rejects a second effect in the same channel', () => {
  withServices(({ playerStore, itemService, effectStore }) => {
    playerStore.registerPlayer({ id: 'user-1', username: 'alice' })
    playerStore.addItem('user-1', 'razz-berry', 2)

    const used = itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-1',
      itemInput: 'razz',
      eventId: 'event-1',
    })
    assert.equal(used.status, 'used')
    assert.equal(used.effect.multiplier, 1.5)
    assert.equal(used.effect.scope, 'channel')
    assert.equal(playerStore.getItemCount('user-1', 'razz-berry'), 1)

    const blocked = itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-1',
      itemInput: 'razz-berry',
      eventId: 'event-2',
    })
    assert.equal(blocked.status, 'effect_active')
    assert.equal(blocked.remainingMs, 15 * 60_000)
    assert.equal(playerStore.getItemCount('user-1', 'razz-berry'), 1, 'a rejected use costs nothing')

    const otherChannel = itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-2',
      itemInput: 'razz-berry',
      eventId: 'event-3',
    })
    assert.equal(otherChannel.status, 'used')
    assert.equal(playerStore.getItemCount('user-1', 'razz-berry'), 0)

    const duplicate = itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-1',
      itemInput: 'razz-berry',
      eventId: 'event-1',
    })
    assert.equal(duplicate.status, 'duplicate')
    assert.equal(effectStore.listActiveEffects(new Date('2026-01-01T00:00:00.000Z')).length, 2)
  })
})

test('reports unknown items and an empty inventory', () => {
  withServices(({ playerStore, itemService }) => {
    playerStore.registerPlayer({ id: 'user-1', username: 'alice' })
    assert.equal(
      itemService.useItem({ userId: 'user-1', channelId: 'c', itemInput: 'nope', eventId: 'e1' }).status,
      'unknown_item',
    )
    const missing = itemService.useItem({
      userId: 'user-1',
      channelId: 'c',
      itemInput: 'nanab',
      eventId: 'e2',
    })
    assert.equal(missing.status, 'no_item')
    assert.equal(missing.item.id, 'nanab-berry')
  })
})

test('queues one encounter lure per channel and enforces the legendary weekly limit', () => {
  withServices(({ playerStore, itemService, encounterStore }) => {
    playerStore.registerPlayer({ id: 'user-1', username: 'alice' })
    playerStore.addItem('user-1', 'rare-lure', 2)
    playerStore.addItem('user-1', 'legendary-lure', 2)
    playerStore.addItem('user-1', 'razz-berry', 1)

    const rare = itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-1',
      itemInput: 'rare-lure',
      eventId: 'event-1',
    })
    assert.equal(rare.status, 'used')
    assert.equal(encounterStore.getPending('channel-1').kind, 'rare_boost')

    const blocked = itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-1',
      itemInput: 'rare-lure',
      eventId: 'event-2',
    })
    assert.equal(blocked.status, 'effect_active')

    // A rate berry is a different slot and still works in the same channel.
    const berry = itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-1',
      itemInput: 'razz',
      eventId: 'event-3',
    })
    assert.equal(berry.status, 'used')

    const legendary = itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-2',
      itemInput: 'legendary',
      eventId: 'event-4',
    })
    assert.equal(legendary.status, 'used')
    assert.equal(encounterStore.getPending('channel-2').kind, 'legendary')

    const again = itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-3',
      itemInput: 'legendary',
      eventId: 'event-5',
    })
    assert.equal(again.status, 'weekly_limit')
    assert.equal(playerStore.getItemCount('user-1', 'legendary-lure'), 1)
  })
})

test('expires effects after their duration', () => {
  withServices(({ playerStore, itemService, effectStore, advance, now }) => {
    playerStore.registerPlayer({ id: 'user-1', username: 'alice' })
    playerStore.addItem('user-1', 'nanab-berry', 1)
    itemService.useItem({
      userId: 'user-1',
      channelId: 'channel-1',
      itemInput: 'nanab',
      eventId: 'event-1',
    })
    advance(9 * 60_000)
    assert.equal(effectStore.listActiveEffects(now()).length, 1)
    advance(60_000)
    assert.equal(effectStore.listActiveEffects(now()).length, 0)
    assert.equal(effectStore.expireEffects(now()), 1)
  })
})
