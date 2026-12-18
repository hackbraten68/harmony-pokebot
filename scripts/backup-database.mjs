import { existsSync } from 'node:fs'
import path from 'node:path'

import { loadConfig } from '../src/config.mjs'
import { openDatabase } from '../src/db.mjs'

const config = loadConfig()
const sourcePath = path.resolve(config.dbPath)

if (!existsSync(sourcePath)) {
  console.error(`SQLite database does not exist: ${sourcePath}`)
  process.exitCode = 1
} else {
  let database
  try {
    database = openDatabase(config.dbPath)
    const backup = await database.backupTo(config.backupDir)
    console.log(`Created SQLite backup: ${backup.path} (${backup.pages} pages)`)
  } catch (error) {
    console.error(`SQLite backup failed: ${error.message}`)
    process.exitCode = 1
  } finally {
    database?.close()
  }
}
