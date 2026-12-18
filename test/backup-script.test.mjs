import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { openDatabase } from '../src/db.mjs'

const scriptPath = fileURLToPath(new URL('../scripts/backup-database.mjs', import.meta.url))

function runBackup(dbPath, backupDir) {
  return spawnSync(process.execPath, [scriptPath], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: {
      ...process.env,
      HARMONY_URL: 'https://harmony.example.com',
      HARMONY_BOT_TOKEN: 'harmony_bot_test-placeholder',
      DB_PATH: dbPath,
      BACKUP_DIR: backupDir,
    },
  })
}

async function withTemporaryDirectory(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-bot-backup-'))
  try {
    await run(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('creates a configured online backup through the supported CLI trigger', async () => {
  await withTemporaryDirectory(async (directory) => {
    const dbPath = path.join(directory, 'game.db')
    const backupDir = path.join(directory, 'backups')
    const database = openDatabase(dbPath)
    database.raw
      .prepare('INSERT INTO users (id, username, coins, created_at) VALUES (?, ?, ?, ?)')
      .run('user-1', 'Alice', 200, new Date().toISOString())
    database.close()

    const result = runBackup(dbPath, backupDir)
    assert.equal(result.status, 0, result.stderr)
    const files = await readdir(backupDir)
    assert.equal(files.length, 1)
    assert.match(files[0], /^harmony-bot-.*\.db$/)

    const backup = openDatabase(path.join(backupDir, files[0]))
    try {
      assert.equal(backup.raw.prepare('SELECT coins FROM users WHERE id = ?').get('user-1').coins, 200)
    } finally {
      backup.close()
    }
  })
})

test('does not create a new database when the configured source is missing', async () => {
  await withTemporaryDirectory(async (directory) => {
    const dbPath = path.join(directory, 'missing.db')
    const result = runBackup(dbPath, path.join(directory, 'backups'))
    assert.equal(result.status, 1)
    assert.match(result.stderr, /database does not exist/i)
    assert.equal(existsSync(dbPath), false)
  })
})
