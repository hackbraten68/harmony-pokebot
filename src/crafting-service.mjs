// Crafts items from ingredients. Ingredient consumption, the result item and
// the idempotency record change in one SQLite transaction.
import { CRAFTING_RECIPES, resolveRecipe } from './crafting.mjs'

function assertText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value.trim()
}

export function createCraftingService({
  database,
  playerStore,
  recipes = CRAFTING_RECIPES,
  now = () => new Date(),
} = {}) {
  if (!database?.raw || typeof database.transaction !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  if (!playerStore) throw new TypeError('player store is required')
  if (!Array.isArray(recipes)) throw new TypeError('recipes must be an array')
  const { raw } = database

  function craft({ userId, recipeInput, eventId } = {}) {
    const user = assertText(userId, 'user ID')
    const event = assertText(eventId, 'event ID')
    const recipe = resolveRecipe(recipeInput)
    if (!recipe) return { status: 'unknown_recipe' }

    return database.transaction(() => {
      if (raw.prepare('SELECT 1 FROM craft_events WHERE event_id = ?').get(event)) {
        return { status: 'duplicate' }
      }
      if (!raw.prepare('SELECT 1 FROM users WHERE id = ?').get(user)) {
        return { status: 'not_registered' }
      }

      const ingredientIds = Object.keys(recipe.ingredients)
      const placeholders = ingredientIds.map(() => '?').join(', ')
      const counts = new Map(
        raw
          .prepare(`SELECT item, count FROM inventory WHERE user_id = ? AND item IN (${placeholders})`)
          .all(user, ...ingredientIds)
          .map((row) => [row.item, row.count]),
      )
      const missing = ingredientIds
        .filter((item) => (counts.get(item) ?? 0) < recipe.ingredients[item])
        .map((item) => ({
          item,
          needed: recipe.ingredients[item],
          available: counts.get(item) ?? 0,
        }))
      if (missing.length > 0) return { status: 'missing', recipe, missing }

      const consume = raw.prepare(
        'UPDATE inventory SET count = count - ? WHERE user_id = ? AND item = ? AND count >= ?',
      )
      for (const [item, count] of Object.entries(recipe.ingredients)) {
        if (consume.run(count, user, item, count).changes !== 1) {
          throw new Error('Inventory changed during crafting')
        }
      }

      playerStore.addItem(user, recipe.result.item, recipe.result.quantity)
      raw
        .prepare(
          'INSERT INTO craft_events (event_id, user_id, recipe_id, result_item, at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(event, user, recipe.id, recipe.result.item, now().toISOString())

      return {
        status: 'crafted',
        recipe,
        inventory: playerStore.getItemCount(user, recipe.result.item),
      }
    })
  }

  return { craft, recipes }
}
