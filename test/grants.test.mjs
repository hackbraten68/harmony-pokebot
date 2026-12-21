import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { grantItemsOnce } from '../src/grants.mjs'
import { createPlayerStore } from '../src/player-store.mjs'

test('grants items to existing players exactly once', () => {
  const database = openDatabase()
  try {
    const playerStore = createPlayerStore(database)
    playerStore.registerPlayer({ id: 'user-1', username: 'alice' })
    playerStore.registerPlayer({ id: 'user-2', username: 'bob' })

    const items = { 'razz-berry': 2, 'nanab-berry': 1 }
    const first = grantItemsOnce({
      database,
      playerStore,
      key: 'starter_berries_granted_v1',
      items,
    })
    assert.deepEqual(first, { granted: true, players: 2 })
    assert.equal(playerStore.getItemCount('user-1', 'razz-berry'), 2)
    assert.equal(playerStore.getItemCount('user-2', 'nanab-berry'), 1)

    const second = grantItemsOnce({
      database,
      playerStore,
      key: 'starter_berries_granted_v1',
      items,
    })
    assert.deepEqual(second, { granted: false, players: 0 })
    assert.equal(playerStore.getItemCount('user-1', 'razz-berry'), 2)

    // Players registered after the grant keep their normal starter kit only.
    playerStore.registerPlayer({ id: 'user-3', username: 'carol' })
    grantItemsOnce({ database, playerStore, key: 'starter_berries_granted_v1', items })
    assert.equal(playerStore.getItemCount('user-3', 'razz-berry'), 0)
  } finally {
    database.close()
  }
})
