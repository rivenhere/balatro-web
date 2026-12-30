import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'bun:test';

import { ValidationError } from '../src/domain/errors.js';
import { EMPTY_SAVE, revisionOf } from '../src/domain/entities/save-snapshot.js';
import { GetSave } from '../src/application/use-cases/get-save.js';
import { GetStatus } from '../src/application/use-cases/get-status.js';
import { ListLeaderboard } from '../src/application/use-cases/list-leaderboard.js';
import { ListProgress } from '../src/application/use-cases/list-progress.js';
import { PutSave } from '../src/application/use-cases/put-save.js';
import { SubmitProgress } from '../src/application/use-cases/submit-progress.js';
import { SubmitRun } from '../src/application/use-cases/submit-run.js';
import {
  FixedClock,
  InMemoryProgressRepository,
  InMemoryRunRepository,
  InMemorySaveRepository,
} from './helpers/fakes.js';

const encode = (files) => Buffer.from(JSON.stringify({ version: 1, files }));
const b64 = (text) => Buffer.from(text).toString('base64');

describe('use cases (in-memory fake repositories, verifying dependency inversion)', () => {
  let clock;
  let runRepository;
  let progressRepository;
  let saveRepository;

  beforeEach(() => {
    clock = new FixedClock();
    runRepository = new InMemoryRunRepository();
    progressRepository = new InMemoryProgressRepository();
    saveRepository = new InMemorySaveRepository();
  });

  test('GetStatus returns service identity and version', () => {
    const result = new GetStatus({ version: '0.2' }).execute();
    assert.deepEqual(result, { ok: true, local: true, version: '0.2', save: true });
  });

  test('SubmitRun keeps the best score and returns the rank', () => {
    const submitRun = new SubmitRun({ runRepository, clock });
    assert.deepEqual(submitRun.execute({ name: 'A', score: 1450, ante: 3 }), {
      ok: true, rank: 1, best: 1450, improved: true,
    });
    assert.deepEqual(submitRun.execute({ name: 'A', score: 500 }), {
      ok: true, rank: 1, best: 1450, improved: false,
    });
    assert.deepEqual(submitRun.execute({ name: 'B', score: 3000 }), {
      ok: true, rank: 1, best: 3000, improved: true,
    });
    assert.deepEqual(submitRun.execute({ name: 'A', score: 4000 }), {
      ok: true, rank: 1, best: 4000, improved: true,
    });
  });

  test('SubmitRun throws ValidationError on invalid input', () => {
    const submitRun = new SubmitRun({ runRepository, clock });
    assert.throws(() => submitRun.execute({ name: '', score: 1 }), ValidationError);
    assert.throws(() => submitRun.execute({ name: 'A', score: -1 }), ValidationError);
    assert.equal(runRepository.count(), 0);
  });

  test('ListLeaderboard returns only the top 20 and maps public fields', () => {
    const submitRun = new SubmitRun({ runRepository, clock });
    for (let i = 1; i <= 25; i += 1) {
      submitRun.execute({ name: `P${i}`, score: i * 100, win: i === 25, profile_name: `Profile${i}` });
    }
    const result = new ListLeaderboard({ runRepository }).execute();
    assert.equal(result.ok, true);
    assert.equal(result.total, 25);
    assert.equal(result.top.length, 20);
    assert.equal(result.top[0].name, 'P25');
    assert.equal(result.top[0].win, true);
    assert.equal(result.top[0].profile_name, 'Profile25');
    assert.equal(result.top[19].name, 'P6');
    assert.equal(result.top[1].win, false);
  });

  test('SubmitProgress + ListProgress sort by completion', () => {
    const submitProgress = new SubmitProgress({ progressRepository, clock });
    const listProgress = new ListProgress({ progressRepository });

    submitProgress.execute({
      name: 'A',
      progress: {
        discovered: { h: 19, o: 340 },
        challenges: { h: 0, o: 20 },
        joker_stickers: { h: 2, o: 150 },
        deck_stakes: { h: 1, o: 120 },
      },
    });
    submitProgress.execute({
      name: 'B',
      progress: {
        discovered: { h: 170, o: 340 },
        challenges: { h: 10, o: 20 },
        joker_stickers: { h: 75, o: 150 },
        deck_stakes: { h: 60, o: 120 },
      },
    });
    submitProgress.execute({ name: 'C', progress: {} });

    const result = listProgress.execute();
    assert.deepEqual(result.players.map((p) => p.name), ['B', 'A', 'C']);
    assert.equal(result.players[0].pct, 50);
    assert.ok(Math.abs(result.players[1].pct - (100 * 22) / 630) < 1e-9);
    assert.equal(result.players[2].pct, 0);
  });

  test('GetSave initially returns four empty slot snapshots with their ETags', () => {
    const result = new GetSave({ saveRepository }).execute();
    assert.deepEqual(result.map((bucket) => bucket.slot), [0, 1, 2, 3]);
    for (const bucket of result) {
      assert.deepEqual(bucket.files, {});
      assert.equal(bucket.revision, revisionOf(EMPTY_SAVE));
    }
  });

  test('PutSave optimistic locking: success / conflict / idempotency / validation / slot independence', () => {
    const getSave = new GetSave({ saveRepository });
    const putSave = new PutSave({ saveRepository, clock });
    const first = encode({ 'profile.jkr': b64('hello') });
    const second = encode({ 'profile.jkr': b64('world') });
    const shared = encode({ 'settings.jkr': b64('settings') });

    // Validation failure never touches the repository (invalid slot / invalid snapshot)
    assert.throws(() => putSave.execute({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: Buffer.from('bad') }), ValidationError);
    assert.throws(() => putSave.execute({ slot: 9, expectedRevision: revisionOf(EMPTY_SAVE), payload: first }), ValidationError);
    assert.equal(saveRepository.writes, 0);

    // Wrong revision → conflict and no write
    assert.deepEqual(putSave.execute({ slot: 1, expectedRevision: '"deadbeef"', payload: first }), { status: 'conflict' });
    assert.equal(saveRepository.writes, 0);

    // Correct revision → write and return the new ETag
    const saved = putSave.execute({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: first });
    assert.deepEqual(saved, { status: 'saved', revision: revisionOf(first) });
    assert.equal(saveRepository.writes, 1);
    const afterFirst = getSave.execute();
    assert.equal(afterFirst[1].revision, revisionOf(first));
    assert.deepEqual(afterFirst[1].files, { 'profile.jkr': b64('hello') });

    // Retry with identical content (even if If-Match is stale) → idempotent success, no rewrite
    assert.deepEqual(putSave.execute({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: first }), {
      status: 'saved', revision: revisionOf(first),
    });
    assert.equal(saveRepository.writes, 1);

    // Stale revision + new content → conflict, current content unchanged
    assert.deepEqual(putSave.execute({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: second }), { status: 'conflict' });
    assert.deepEqual(getSave.execute()[1].files, { 'profile.jkr': b64('hello') });

    // Latest revision + new content → success
    assert.deepEqual(putSave.execute({ slot: 1, expectedRevision: revisionOf(first), payload: second }), {
      status: 'saved', revision: revisionOf(second),
    });
    assert.equal(saveRepository.writes, 2);
    assert.deepEqual(getSave.execute()[1].files, { 'profile.jkr': b64('world') });

    // Slots are independent: slot 2 stays empty; slot 0 (shared files) writes with an empty ETag without affecting slot 1
    assert.equal(getSave.execute()[2].revision, revisionOf(EMPTY_SAVE));
    assert.deepEqual(putSave.execute({ slot: 0, expectedRevision: revisionOf(EMPTY_SAVE), payload: shared }), {
      status: 'saved', revision: revisionOf(shared),
    });
    const afterShared = getSave.execute();
    assert.deepEqual(afterShared[0].files, { 'settings.jkr': b64('settings') });
    assert.equal(afterShared[1].revision, revisionOf(second));
  });
});
