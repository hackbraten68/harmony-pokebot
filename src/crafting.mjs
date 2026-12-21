// Crafting recipes. Ingredients and results are data, not code: a new recipe
// is one JSON entry. Ingredients may be consumable items or balls.
import RECIPE_DATA from './data/recipes.json' with { type: 'json' }
import { BALLS } from './config.mjs'
import { ITEMS } from './items.mjs'

function normalize(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
}

function knownItem(id) {
  return ITEMS[id] ?? BALLS[id] ?? null
}

function validateRecipes(data) {
  if (!data || !Array.isArray(data.recipes) || data.recipes.length === 0) {
    throw new Error('Crafting must contain a non-empty recipes array')
  }
  const ids = new Set()
  return data.recipes.map((recipe) => {
    if (!recipe || typeof recipe.id !== 'string' || recipe.id.trim() === '') {
      throw new Error('Every recipe needs an id')
    }
    if (ids.has(recipe.id)) throw new Error(`Duplicate recipe id ${recipe.id}`)
    ids.add(recipe.id)

    if (!recipe.result || !knownItem(recipe.result.item)) {
      throw new Error(`Recipe ${recipe.id} needs a known result item`)
    }
    if (!Number.isSafeInteger(recipe.result.quantity) || recipe.result.quantity <= 0) {
      throw new Error(`Recipe ${recipe.id} needs a positive result quantity`)
    }

    const ingredients = recipe.ingredients
    if (!ingredients || typeof ingredients !== 'object' || Array.isArray(ingredients)) {
      throw new Error(`Recipe ${recipe.id} needs an ingredients object`)
    }
    const entries = Object.entries(ingredients)
    if (entries.length === 0) throw new Error(`Recipe ${recipe.id} needs at least one ingredient`)
    for (const [item, count] of entries) {
      if (!knownItem(item)) throw new Error(`Recipe ${recipe.id} uses unknown ingredient ${item}`)
      if (!Number.isSafeInteger(count) || count <= 0) {
        throw new Error(`Recipe ${recipe.id} needs a positive count for ${item}`)
      }
    }

    return Object.freeze({
      ...recipe,
      result: Object.freeze({ ...recipe.result }),
      ingredients: Object.freeze({ ...ingredients }),
    })
  })
}

export const CRAFTING_RECIPES = Object.freeze(validateRecipes(RECIPE_DATA))

export function itemLabel(id) {
  const item = knownItem(id)
  return `${item.emoji ? `${item.emoji} ` : ''}${item.name}`
}

export function itemEmoji(id) {
  return knownItem(id).emoji ?? '🛠️'
}

export function ingredientSummary(recipe) {
  return Object.entries(recipe.ingredients)
    .map(([item, count]) => `${count}× ${itemLabel(item)}`)
    .join(' + ')
}

export const CRAFTING_CHOICES = Object.freeze(
  CRAFTING_RECIPES.map((recipe) =>
    Object.freeze({
      name: `${itemLabel(recipe.result.item)} (${ingredientSummary(recipe)})`.slice(0, 100),
      value: recipe.id,
    }),
  ),
)

export function resolveRecipe(input) {
  if (!input) return null
  const normalized = normalize(input)
  for (const recipe of CRAFTING_RECIPES) {
    if (normalize(recipe.id) === normalized) return recipe
    const result = knownItem(recipe.result.item)
    if (normalize(result.name) === normalized) return recipe
    if ((result.aliases ?? []).some((alias) => normalize(alias) === normalized)) return recipe
  }
  return null
}
