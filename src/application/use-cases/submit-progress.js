import { toInt } from '../../domain/text.js';
import { parseProgressInput } from '../../domain/entities/progress.js';

/**
 * Use case: sync one player's progress snapshot (whitelisted fields); cheat profiles are skipped.
 * Logged-in accounts store per (uid, slot — default 1 until the game patch reports it);
 * anonymous submissions land on the shared legacy board.
 */
export async function submitProgress({ input, now, progress, userProgress, uid }) {
  const record = parseProgressInput(input, now);
  if (record.allUnlocked) return { ok: true, skipped: true };
  if (uid) {
    const slot = toInt(input?.slot, 1, 3, 1);
    await userProgress.put({ uid, slot, payload: record.payload, updatedAt: now });
    return { ok: true };
  }
  await progress.upsert(record);
  return { ok: true };
}
