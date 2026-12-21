import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createCraftingService } from '../src/crafting-service.mjs'
import { createPlayerStore } from '../src/player-store.mjs'

function withCrafting(run) {
  const database = openDatabase()
  const playerStore = createPlayerStore(database)
  playerStore.registerPlayer({ id: 'user-1', username: 'alice' })
  const service = createCraftingService({ database, playerStore })
  try {
    run({ database, playerStore, service })
  } finally {
    database.close()
  }
}

test('crafts atomically and idempotently', () => {
  withCrafting(({ playerStore, service }) => {
    playerStore.addItem('user-1', 'razz-berry', 2)

    const first = service.craft({ userId: 'user-1', recipeInput: 'lure', eventId: 'e1' })
    assert.equal(first.status, 'crafted')
    assert.equal(first.inventory, 1)
    assert.equal(playerStore.getItemCount('user-1', 'lure'), 1)
    assert.equal(playerStore.getItemCount('user-1', 'razz-berry'), 0)
    assert.equal(playerStore.getItemCount('user-1', 'pokeball'), 9)

    assert.equal(
      service.craft({ userId: 'user-1', recipeInput: 'lure', eventId: 'e1' }).status,
      'duplicate',
    )
    assert.equal(playerStore.getItemCount('user-1', 'lure'), 1)

    const missing = service.craft({ userId: 'user-1', recipeInput: 'lure', eventId: 'e2' })
    assert.equal(missing.status, 'missing')
    assert.deepEqual(missing.missing, [
      { item: 'razz-berry', needed: 2, available: 0 },
    ])
    assert.equal(playerStore.getItemCount('user-1', 'pokeball'), 9, 'a failed craft costs nothing')

    playerStore.addItem('user-1', 'razz-berry', 1)
    const partial = service.craft({ userId: 'user-1', recipeInput: 'lure', eventId: 'e3' })
    assert.equal(partial.status, 'missing')
    assert.deepEqual(partial.missing, [
      { item: 'razz-berry', needed: 2, available: 1 },
    ])
    assert.equal(playerStore.getItemCount('user-1', 'pokeball'), 9, 'no partial consumption')

    assert.equal(
      service.craft({ userId: 'user-1', recipeInput: 'nope', eventId: 'e4' }).status,
      'unknown_recipe',
    )
    assert.equal(
      service.craft({ userId: 'ghost', recipeInput: 'lure', eventId: 'e5' }).status,
      'not_registered',
    )
  })
})

test('resolves recipes by result name and crafts compound recipes', () => {
  withCrafting(({ playerStore, service }) => {
    playerStore.addItem('user-1', 'lure', 1)
    playerStore.addItem('user-1', 'nanab-berry', 3)
    playerStore.addItem('user-1', 'greatball', 1)

    const result = service.craft({ userId: 'user-1', recipeInput: 'Rare Lure', eventId: 'e1' })
    assert.equal(result.status, 'crafted')
    assert.equal(result.recipe.result.item, 'rare-lure')
    assert.equal(playerStore.getItemCount('user-1', 'rare-lure'), 1)
    assert.equal(playerStore.getItemCount('user-1', 'lure'), 0)
    assert.equal(playerStore.getItemCount('user-1', 'nanab-berry'), 0)
    assert.equal(playerStore.getItemCount('user-1', 'greatball'), 0)
  })
})
