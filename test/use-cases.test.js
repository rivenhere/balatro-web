import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'bun:test';

import { ValidationError } from '../src/domain/errors.js';
import { EMPTY_SAVE, revisionOf } from '../src/domain/entities/save-snapshot.js';
import { getSave } from '../src/application/use-cases/get-save.js';
import { getStatus } from '../src/application/use-cases/get-status.js';
import { listLeaderboard } from '../src/application/use-cases/list-leaderboard.js';
import { listProgress } from '../src/application/use-cases/list-progress.js';
import { putSave } from '../src/application/use-cases/put-save.js';
import { submitProgress } from '../src/application/use-cases/submit-progress.js';
import { submitRun } from '../src/application/use-cases/submit-run.js';
import {
  InMemoryProgressRepository,
  InMemoryRunRepository,
  InMemorySaveRepository,
  InMemoryUserProgressRepository,
  InMemoryUserRunRepository,
  InMemoryUserSaveRepository,
} from './helpers/fakes.js';

const NOW = '2026-12-30T10:00:00Z';
const encode = (files) => Buffer.from(JSON.stringify({ version: 1, files }));
const b64 = (text) => Buffer.from(text).toString('base64');

describe('use cases (in-memory fake repositories, verifying dependency inversion)', () => {
  let runs;
  let progress;
  let saves;
  let userSaves;
  let userRuns;
  let userProgress;

  beforeEach(() => {
    runs = new InMemoryRunRepository();
    progress = new InMemoryProgressRepository();
    saves = new InMemorySaveRepository();
    userSaves = new InMemoryUserSaveRepository();
    userRuns = new InMemoryUserRunRepository();
    userProgress = new InMemoryUserProgressRepository();
  });

  test('getStatus returns service identity and version', async () => {
    const result = await getStatus({ version: '1.0' });
    assert.deepEqual(result, {
      ok: true, local: true, version: '1.0', save: true, reg_mode: 'open', delete_grace_days: 7,
      rename_cooldown_days: 7, online_board_enabled: true, ticket_email_enabled: false, smtp_configured: false, account: null,
    });
    const withAccount = await getStatus({ version: '1.0', regMode: 'invite', account: { uid: 'u1', nickname: 'A', email: null, purge_at: null } });
    assert.equal(withAccount.reg_mode, 'invite');
    assert.equal(withAccount.account.nickname, 'A');
  });

  test('submitRun keeps the best score and returns the rank', async () => {
    const submit = (input) => submitRun({ input, now: NOW, runs });
    assert.deepEqual(await submit({ name: 'A', score: 1450, ante: 3 }), {
      ok: true, rank: 1, best: 1450, improved: true,
    });
    assert.deepEqual(await submit({ name: 'A', score: 500 }), {
      ok: true, rank: 1, best: 1450, improved: false,
    });
    assert.deepEqual(await submit({ name: 'B', score: 3000 }), {
      ok: true, rank: 1, best: 3000, improved: true,
    });
    assert.deepEqual(await submit({ name: 'A', score: 4000 }), {
      ok: true, rank: 1, best: 4000, improved: true,
    });
  });

  test('submitRun skips cheat profiles and rejects invalid input', async () => {
    assert.deepEqual(
      await submitRun({ input: { name: 'Cheat', score: 99999, all_unlocked: true }, now: NOW, runs }),
      { ok: true, skipped: true },
    );
    await assert.rejects(() => submitRun({ input: { name: '', score: 1 }, now: NOW, runs }), ValidationError);
    await assert.rejects(() => submitRun({ input: { name: 'A', score: -1 }, now: NOW, runs }), ValidationError);
    assert.equal(runs.count(), 0);
  });

  test('listLeaderboard returns only the top 20 and maps public fields', async () => {
    for (let i = 1; i <= 25; i += 1) {
      await submitRun({
        input: { name: `P${i}`, score: i * 100, win: i === 25, profile_name: `Profile${i}` },
        now: NOW,
        runs,
      });
    }
    const result = await listLeaderboard({ runs, userRuns });
    assert.equal(result.ok, true);
    assert.equal(result.total, 25);
    assert.equal(result.top.length, 20);
    assert.equal(result.top[0].name, 'P25');
    assert.equal(result.top[0].win, true);
    assert.equal(result.top[0].profile_name, 'Profile25');
    assert.equal(result.top[19].name, 'P6');
    assert.equal(result.top[1].win, false);
  });

  test('account boards: per-uid best across slots, nickname from the account', async () => {
    const submit = (input, uid) => submitRun({ input, now: NOW, runs, userRuns, uid });
    userRuns.nicknames.set('u1', 'Alice');
    userRuns.nicknames.set('u2', 'Bob');
    await submit({ name: 'ignored', score: 1000, slot: 1 }, 'u1');
    await submit({ name: 'ignored', score: 1500, slot: 2 }, 'u1');
    await submit({ name: 'ignored', score: 1200, slot: 1 }, 'u2');
    const board = await listLeaderboard({ runs, userRuns });
    assert.equal(board.total, 2);
    assert.deepEqual(board.top.map((row) => row.name), ['Alice', 'Bob']);
    assert.equal(board.top[0].score, 1500);
    // Legacy anonymous rows merge into the same board
    await submitRun({ input: { name: 'Guest', score: 2000 }, now: NOW, runs });
    const merged = await listLeaderboard({ runs, userRuns });
    assert.equal(merged.top[0].name, 'Guest');
    assert.equal(merged.total, 3);
  });

  test('submitProgress + listProgress sort by completion', async () => {
    const submit = (input) => submitProgress({ input, now: NOW, progress });
    await submit({
      name: 'A',
      progress: {
        discovered: { h: 19, o: 340 },
        challenges: { h: 0, o: 20 },
        joker_stickers: { h: 2, o: 150 },
        deck_stakes: { h: 1, o: 120 },
      },
    });
    await submit({
      name: 'B',
      progress: {
        discovered: { h: 170, o: 340 },
        challenges: { h: 10, o: 20 },
        joker_stickers: { h: 75, o: 150 },
        deck_stakes: { h: 60, o: 120 },
      },
    });
    await submit({ name: 'C', progress: {} });

    const result = await listProgress({ progress, userProgress });
    assert.deepEqual(result.players.map((p) => p.name), ['B', 'A', 'C']);
    assert.equal(result.players[0].pct, 50);
    assert.ok(Math.abs(result.players[1].pct - (100 * 22) / 630) < 1e-9);
    assert.equal(result.players[2].pct, 0);
  });

  test('account progress: stored per (uid, slot) and shown under the nickname', async () => {
    userProgress.nicknames.set('u1', 'Alice');
    await submitProgress({
      input: { name: 'ignored', progress: { discovered: { h: 10, o: 10 } } },
      now: NOW,
      progress,
      userProgress,
      userRuns,
      uid: 'u1',
    });
    assert.equal(userProgress.records.size, 1);
    const result = await listProgress({ progress, userProgress });
    assert.deepEqual(result.players.map((p) => p.name), ['Alice']);
    assert.equal(result.players[0].pct, 100);
  });

  test('getSave initially returns four empty slot snapshots with their ETags', async () => {
    const result = await getSave({ saves });
    assert.deepEqual(result.map((bucket) => bucket.slot), [0, 1, 2, 3]);
    for (const bucket of result) {
      assert.deepEqual(bucket.files, {});
      assert.equal(bucket.revision, revisionOf(EMPTY_SAVE));
    }
  });

  test('putSave optimistic locking: success / conflict / idempotency / validation / slot independence', async () => {
    const put = (args) => putSave({ now: NOW, saves, ...args });
    const first = encode({ 'profile.jkr': b64('hello') });
    const second = encode({ 'profile.jkr': b64('world') });
    const shared = encode({ 'settings.jkr': b64('settings') });

    // Validation failure never touches the repository (invalid slot / invalid snapshot)
    await assert.rejects(
      () => put({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: Buffer.from('bad') }),
      ValidationError,
    );
    await assert.rejects(
      () => put({ slot: 9, expectedRevision: revisionOf(EMPTY_SAVE), payload: first }),
      ValidationError,
    );
    assert.equal(saves.writes, 0);

    // Wrong revision → conflict and no write
    assert.deepEqual(
      await put({ slot: 1, expectedRevision: '"deadbeef"', payload: first }),
      { status: 'conflict' },
    );
    assert.equal(saves.writes, 0);

    // Correct revision → write and return the new ETag
    const saved = await put({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: first });
    assert.deepEqual(saved, { status: 'saved', revision: revisionOf(first) });
    assert.equal(saves.writes, 1);
    const afterFirst = await getSave({ saves });
    assert.equal(afterFirst[1].revision, revisionOf(first));
    assert.deepEqual(afterFirst[1].files, { 'profile.jkr': b64('hello') });

    // Retry with identical content (even if If-Match is stale) → idempotent success, no rewrite
    assert.deepEqual(
      await put({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: first }),
      { status: 'saved', revision: revisionOf(first) },
    );
    assert.equal(saves.writes, 1);

    // Stale revision + new content → conflict, current content unchanged
    assert.deepEqual(
      await put({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: second }),
      { status: 'conflict' },
    );
    assert.deepEqual((await getSave({ saves }))[1].files, { 'profile.jkr': b64('hello') });

    // Latest revision + new content → success
    assert.deepEqual(
      await put({ slot: 1, expectedRevision: revisionOf(first), payload: second }),
      { status: 'saved', revision: revisionOf(second) },
    );
    assert.equal(saves.writes, 2);
    assert.deepEqual((await getSave({ saves }))[1].files, { 'profile.jkr': b64('world') });

    // Slots are independent: slot 2 stays empty; slot 0 (shared files) writes with an empty ETag without affecting slot 1
    assert.equal((await getSave({ saves }))[2].revision, revisionOf(EMPTY_SAVE));
    assert.deepEqual(
      await put({ slot: 0, expectedRevision: revisionOf(EMPTY_SAVE), payload: shared }),
      { status: 'saved', revision: revisionOf(shared) },
    );
    const afterShared = await getSave({ saves });
    assert.deepEqual(afterShared[0].files, { 'settings.jkr': b64('settings') });
    assert.equal(afterShared[1].revision, revisionOf(second));
  });

  test('putSave for account slots locks against the real (uid, slot) revision on every write', async () => {
    const uid = 'uid-1';
    const put = (args) => putSave({ now: NOW, saves, userSaves, uid, ...args });
    const first = encode({ 'profile.jkr': b64('run-1') });
    const second = encode({ 'profile.jkr': b64('run-2') });

    // First write against the empty slot succeeds
    assert.deepEqual(
      await put({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: first }),
      { status: 'saved', revision: revisionOf(first) },
    );
    assert.equal(userSaves.writes, 1);
    assert.equal(saves.writes, 0);

    // The second write must compare against the stored row, not an empty snapshot:
    // latest ETag → success (regression: reading the row with the wrong key always returned the empty ETag)
    assert.deepEqual(
      await put({ slot: 1, expectedRevision: revisionOf(first), payload: second }),
      { status: 'saved', revision: revisionOf(second) },
    );
    assert.equal(userSaves.writes, 2);
    assert.deepEqual((await getSave({ saves, userSaves, uid }))[1].files, { 'profile.jkr': b64('run-2') });

    // Stale ETag after another device wrote → conflict, no overwrite
    assert.deepEqual(
      await put({ slot: 1, expectedRevision: revisionOf(first), payload: first }),
      { status: 'conflict' },
    );
    assert.equal(userSaves.writes, 2);
    assert.deepEqual((await getSave({ saves, userSaves, uid }))[1].files, { 'profile.jkr': b64('run-2') });

    // Identical content is still an idempotent success
    assert.deepEqual(
      await put({ slot: 1, expectedRevision: '"stale"', payload: second }),
      { status: 'saved', revision: revisionOf(second) },
    );
    assert.equal(userSaves.writes, 2);
  });

  test('deleting a game profile clears its account slot (empty snapshot) without touching other slots', async () => {
    const uid = 'uid-del';
    const put = (args) => putSave({ now: NOW, saves, userSaves, uid, ...args });
    const p1 = encode({ 'profile.jkr': b64('p1') });
    const p2 = encode({ 'profile.jkr': b64('p2') });
    await put({ slot: 1, expectedRevision: revisionOf(EMPTY_SAVE), payload: p1 });
    await put({ slot: 2, expectedRevision: revisionOf(EMPTY_SAVE), payload: p2 });

    // The frontend uploads the emptied slot (game deleted the profile's .jkr files) with its ETag.
    assert.deepEqual(
      await put({ slot: 2, expectedRevision: revisionOf(p2), payload: EMPTY_SAVE }),
      { status: 'saved', revision: revisionOf(EMPTY_SAVE) },
    );

    // Next boot reads slot 2 back as an empty file map, so the deleted profile stays deleted.
    const slots = await getSave({ saves, userSaves, uid });
    assert.deepEqual(slots[2].files, {});
    assert.deepEqual(slots[1].files, { 'profile.jkr': b64('p1') });

    // A stale page still holding the old ETag cannot resurrect or overwrite the deleted slot.
    assert.deepEqual(
      await put({ slot: 2, expectedRevision: revisionOf(p2), payload: p2 }),
      { status: 'conflict' },
    );
  });
});
