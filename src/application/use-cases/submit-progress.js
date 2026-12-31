import { parseProgressInput } from '../../domain/entities/progress.js';

/** Use case: sync one player's progress snapshot (whitelisted fields); cheat profiles are skipped. */
export async function submitProgress({ input, now, progress }) {
  const record = parseProgressInput(input, now);
  if (record.allUnlocked) return { ok: true, skipped: true };
  await progress.upsert(record);
  return { ok: true };
}
