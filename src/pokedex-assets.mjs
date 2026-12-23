// Local Pokédex sprite assets are served from the repo through a public raw
// URL. Gameplay never reads them from disk; only the URL is sent to Harmony.
// One detail message shows this many sprites at most; narrow the filter for more.
export const POKEDEX_DETAIL_LIMIT = 20
export const DEFAULT_POKEDEX_ASSET_BASE_URL =
  'https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/pokedex'

export function createPokedexAssets({
  baseUrl = DEFAULT_POKEDEX_ASSET_BASE_URL,
  shinyBaseUrl,
} = {}) {
  const base = String(baseUrl).replace(/\/+$/, '')
  const normalBase = `${base}/normal`
  const shinyBase = String(shinyBaseUrl ?? `${base}/shiny`).replace(/\/+$/, '')

  function spriteUrl(species, { shiny = false } = {}) {
    const id = Number(species?.id)
    const name = species?.name
    if (!Number.isInteger(id) || id < 1 || id > 151) return null
    if (typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return null
    const root = shiny && shinyBase ? shinyBase : normalBase
    return `${root}/${String(id).padStart(3, '0')}_${name}.png`
  }

  function placeholderUrl() {
    return `${base}/unknown.png`
  }

  // Optional face attachment for spawn result messages. Missing assets never
  // break a message: the caller simply gets null and keeps the text only.
  function spritePart(species, { shiny = false } = {}) {
    const url = spriteUrl(species, { shiny })
    if (!url) return null
    const name = typeof species.name === 'string' && species.name ? species.name : 'pokémon'
    const displayName = name.charAt(0).toUpperCase() + name.slice(1)
    return {
      type: 'file',
      url,
      fileType: 'image',
      altText: `${shiny ? 'Shiny ' : ''}${displayName}`,
    }
  }

  return { spriteUrl, placeholderUrl, spritePart }
}
