import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createExchangeService } from '../src/exchange-service.mjs'
import { createPlayerStore } from '../src/player-store.mjs'

function withExchange(run) {
  const database = openDatabase()
  const playerStore = createPlayerStore(database)
  playerStore.registerPlayer({ id: 'user-1', username: 'alice' })
  const service = createExchangeService({ database, playerStore })
  try {
    run({ database, playerStore, service })
  } finally {
    database.close()
  }
}

test('redeems an offer atomically and idempotently', () => {
  withExchange(({ database, playerStore, service }) => {
    database.raw.prepare('UPDATE users SET research_points = 100 WHERE id = ?').run('user-1')
    assert.equal(service.getPoints('user-1'), 100)

    const first = service.redeem({ userId: 'user-1', itemInput: 'rare-lure', eventId: 'e1' })
    assert.equal(first.status, 'redeemed')
    assert.equal(first.points, 60)
    assert.equal(playerStore.getItemCount('user-1', 'rare-lure'), 1)

    assert.equal(
      service.redeem({ userId: 'user-1', itemInput: 'rare-lure', eventId: 'e1' }).status,
      'duplicate',
    )
    assert.equal(service.getPoints('user-1'), 60)

    const second = service.redeem({ userId: 'user-1', itemInput: 'Rare Lure', eventId: 'e2' })
    assert.equal(second.status, 'redeemed')
    assert.equal(second.points, 20)

    const tooExpensive = service.redeem({
      userId: 'user-1',
      itemInput: 'legendary-lure',
      eventId: 'e3',
    })
    assert.equal(tooExpensive.status, 'not_enough')
    assert.equal(tooExpensive.points, 20)
    assert.equal(service.getPoints('user-1'), 20, 'a failed exchange costs nothing')

    assert.equal(
      service.redeem({ userId: 'user-1', itemInput: 'nope', eventId: 'e4' }).status,
      'unknown_offer',
    )
    assert.equal(
      service.redeem({ userId: 'ghost', itemInput: 'rare-lure', eventId: 'e5' }).status,
      'not_registered',
    )
  })
})
