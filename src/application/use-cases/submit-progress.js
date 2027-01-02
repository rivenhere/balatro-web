import { toInt } from '../../domain/text.js';
import { buildProgressEntry, parseProgressInput } from '../../domain/entities/progress.js';

/**
 * Use case: sync one player's progress snapshot (whitelisted fields); cheat profiles are skipped.
 * Logged-in accounts store per (uid, slot — default 1 until the game patch reports it);
 * anonymous submissions land on the shared legacy board.
 *
 * Voluntary-fun-board consistency check (not strict anti-cheat): a snapshot that reports full
 * discovery while the account has essentially no real play record (no wins and <5 summed rounds)
 * is stored but flagged `suspicious` for the admin panel. The board keeps showing it — admins
 * decide (e.g. imports/legitimate saves surface here too).
 */
const MIN_REAL_ROUNDS = 5;

export async function submitProgress({ input, now, progress, userProgress, userRuns, uid }) {
  const record = parseProgressInput(input, now);
  if (record.allUnlocked) return { ok: true, skipped: true };
  if (uid) {
    const slot = toInt(input?.slot, 1, 3, 1);
    let suspicious = false;
    const entry = buildProgressEntry(record.payload);
    const discovered = entry?.progress?.discovered;
    if (entry && discovered && discovered.o > 0 && discovered.h >= discovered.o) {
      const career = await userRuns.careerStats(uid);
      suspicious = career.wins === 0 && career.rounds < MIN_REAL_ROUNDS;
    }
    await userProgress.put({ uid, slot, payload: record.payload, suspicious: suspicious ? 1 : 0, updatedAt: now });
    return { ok: true };
  }
  await progress.upsert(record);
  return { ok: true };
}
