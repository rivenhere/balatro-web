import { createRun } from '../../domain/entities/run.js';

/** Use case: submit a run, keeping one best record per player; cheat profiles (Unlock All) are skipped. */
export async function submitRun({ input, now, runs }) {
  const run = createRun(input, now);
  if (run.allUnlocked) return { ok: true, skipped: true };
  const { improved, best, rank } = await runs.saveBest(run);
  return { ok: true, rank, best, improved };
}
