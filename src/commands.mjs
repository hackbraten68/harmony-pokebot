import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Every *.mjs file in the commands directory is loaded and registered by name.
// A command module default-exports { name, description, execute(ctx) }.
export async function loadCommands(dir) {
  const commands = new Map()

  for (const file of await readdir(dir)) {
    if (!file.endsWith('.mjs') || file.startsWith('_')) continue

    const mod = await import(pathToFileURL(path.join(dir, file)).href)
    const command = mod.default

    if (!command?.name || typeof command.execute !== 'function') {
      console.warn(`Skipping ${file}: expected a default export with name and execute()`)
      continue
    }
    commands.set(command.name, command)
  }

  return commands
}
