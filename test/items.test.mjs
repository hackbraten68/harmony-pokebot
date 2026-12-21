import test from 'node:test'
import assert from 'node:assert/strict'

import { ITEM_CHOICES, ITEMS, listItems, resolveItem } from '../src/items.mjs'

test('resolves items by id, display name and alias', () => {
  assert.equal(resolveItem('razz-berry').id, 'razz-berry')
  assert.equal(resolveItem('Razz Berry').id, 'razz-berry')
  assert.equal(resolveItem('razz').id, 'razz-berry')
  assert.equal(resolveItem('LURE').id, 'lure')
  assert.equal(resolveItem('nope'), null)
  assert.equal(resolveItem(undefined), null)
})

test('exposes the item catalog and slash-command choices', () => {
  assert.equal(listItems().length, 5)
  assert.ok(ITEMS['nanab-berry'].effect.multiplier > 1)
  assert.deepEqual(ITEM_CHOICES[0], { name: '🍓 Razz Berry', value: 'razz-berry' })
})
