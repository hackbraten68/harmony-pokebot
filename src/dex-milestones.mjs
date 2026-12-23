// Shared Pokédex milestone payouts (based on ever-obtained species, whether
// caught or traded) and the Unique Collector recognition (151/151 species
// caught directly by the trainer without relying on trades).

export const KANTO_SPECIES_TOTAL = 151

export function claimDexMilestones({
  raw,
  userId,
  dexCount,
  milestones = [],
  eventPrefix,
  at,
} = {}) {
  const earned = []
  for (const milestone of milestones) {
    if (dexCount < milestone.count) continue
    const claimed = raw
      .prepare(`INSERT INTO milestones (user_id, milestone, claimed_at) VALUES (?, ?, ?)
        ON CONFLICT(user_id, milestone) DO NOTHING`)
      .run(userId, milestone.count, at)
    if (claimed.changes !== 1) continue

    const milestoneCoins = milestone.coins ?? 0
    if (milestoneCoins > 0) {
      raw
        .prepare('UPDATE users SET coins = coins + ?, coins_earned = coins_earned + ? WHERE id = ?')
        .run(milestoneCoins, milestoneCoins, userId)
      raw
        .prepare('INSERT INTO transactions (event_id, user_id, delta, reason, at) VALUES (?, ?, ?, ?, ?)')
        .run(`${eventPrefix}:milestone:${milestone.count}`, userId, milestoneCoins, 'milestone', at)
    }
    for (const [item, quantity] of Object.entries(milestone.items ?? {})) {
      raw
        .prepare(`INSERT INTO inventory (user_id, item, count) VALUES (?, ?, ?)
          ON CONFLICT(user_id, item) DO UPDATE SET count = inventory.count + excluded.count`)
        .run(userId, item, quantity)
    }
    earned.push({ count: milestone.count, coins: milestoneCoins, items: milestone.items ?? {} })
  }
  return earned
}

export function checkUniqueCollector({
  raw,
  userId,
  totalSpecies = KANTO_SPECIES_TOTAL,
  at,
} = {}) {
  const originalSpecies = raw
    .prepare('SELECT COUNT(*) AS count FROM dex WHERE user_id = ? AND caught > 0')
    .get(userId).count
  if (originalSpecies < totalSpecies) {
    return { unlocked: false, originalSpecies }
  }
  const updated = raw
    .prepare('UPDATE users SET unique_collector_at = ? WHERE id = ? AND unique_collector_at IS NULL')
    .run(at, userId)
  return { unlocked: updated.changes === 1, originalSpecies }
}
