// Local Pokédex sprite assets are served from the repo through a public raw
// URL. Gameplay never reads them from disk; only the URL is sent to Harmony.
export const POKEDEX_PAGE_SIZE = 12
export const DEFAULT_POKEDEX_ASSET_BASE_URL =
  'https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/pokedex'

export function createPokedexAssets({ baseUrl = DEFAULT_POKEDEX_ASSET_BASE_URL } = {}) {
  const base = String(baseUrl).replace(/\/+$/, '')

  function spriteUrl(species) {
    const id = Number(species?.id)
    const name = species?.name
    if (!Number.isInteger(id) || id < 1 || id > 151) return null
    if (typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return null
    return `${base}/${String(id).padStart(3, '0')}_${name}.png`
  }

  function placeholderUrl() {
    return `${base}/unknown.png`
  }

  return { spriteUrl, placeholderUrl }
}
