import assert from 'node:assert/strict';
import { describe, test } from 'bun:test';

import { ValidationError } from '../src/domain/errors.js';
import {
  buildProgressEntry,
  compareProgressEntries,
  parseProgressInput,
} from '../src/domain/entities/progress.js';
import {
  createRun,
  toLeaderboardRow,
} from '../src/domain/entities/run.js';
import {
  EMPTY_SAVE,
  MAX_FILES,
  MAX_SAVE_BYTES,
  bucketOfPath,
  canonicalSave,
  parseSlot,
  partitionFiles,
  revisionOf,
  validateSavePayload,
} from '../src/domain/entities/save-snapshot.js';
import {
  cleanText,
  isPlainObject,
  isValidCid,
  isValidEmail,
  isValidName,
  normalizeName,
  requireCid,
  requireEmail,
  toBool,
  toInt,
  toNumber,
} from '../src/domain/text.js';

const NOW = '2026-12-30T10:00:00Z';

describe('domain/text', () => {
  test('cleanText strips control characters, trims, and truncates', () => {
    assert.equal(cleanText('  a\u0000b\u007fc\t '), 'abc');
    assert.equal(cleanText('😀😀😀', 2), '😀');
    assert.equal(cleanText('abcdef', 3), 'abc');
    assert.equal(cleanText(123, 3), '');
    assert.equal(cleanText(null, 3), '');
  });

  test('normalizeName collapses spaces and rejects invalid names', () => {
    assert.equal(normalizeName('  Lightning  Penguin357  '), 'Lightning Penguin357');
    assert.equal(normalizeName('a\0b'), 'ab');
    assert.equal(isValidName(''), false);
    assert.equal(isValidName('a'.repeat(21)), false);
    assert.equal(isValidName('中文昵称 123'), true);
    // markup-significant characters are refused at the input boundary (defence in depth on top of output escaping)
    for (const bad of ['<svg/onload=1>', 'a<b', 'Tom & Jerry', '"quoted"', "it's", 'a`b']) {
      assert.equal(isValidName(bad), false, `${bad} should be rejected`);
    }
    assert.throws(() => normalizeName(''), ValidationError);
  });

  test('validates cid and email', () => {
    assert.equal(requireCid('bal_abc123'), 'bal_abc123');
    assert.equal(isValidCid('a'), false);
    assert.equal(isValidCid('bad cid!'), false);
    assert.equal(requireEmail('a@example.com'), 'a@example.com');
    assert.equal(isValidEmail('bad@'), false);
  });

  test('numeric, boolean, and object helpers', () => {
    assert.equal(toInt('3.9', 0, 10, 0), 3);
    assert.equal(toInt(-5, 0, 10, 0), 0);
    assert.equal(toInt(50, 0, 10, 0), 10);
    assert.equal(toInt('abc', 0, 10, 7), 7);
    assert.equal(toNumber(-1, 100, 0), 0);
    assert.equal(toNumber(250, 100, 0), 100);
    assert.equal(toNumber('x', 100, 0), 0);
    assert.equal(toBool(true), true);
    assert.equal(toBool('true'), true);
    assert.equal(toBool(1), true);
    assert.equal(toBool('false'), false);
    assert.equal(toBool(0), false);
    assert.equal(isPlainObject({}), true);
    assert.equal(isPlainObject([]), false);
    assert.equal(isPlainObject(null), false);
  });
});

describe('domain/entities/run', () => {
  const valid = {
    name: 'LightningPenguin357',
    cid: 'bal-0001',
    score: 1450,
    ante: 3,
    dollars: 20,
    rounds: 9,
    deck: 'RedDeck',
    win: false,
    date: '2026-12-30T10:00:00Z',
    slot: 1,
    profile_name: 'P1',
  };

  test('sanitizes and builds the domain object', () => {
    const run = createRun({ ...valid, win: true, ante: 3.9, extra: 'ignored' }, NOW);
    assert.equal(run.name, 'LightningPenguin357');
    assert.equal(run.score, 1450);
    assert.equal(run.ante, 3);
    assert.equal(run.win, 1);
    assert.equal(run.profileName, 'P1');
    assert.equal(run.allUnlocked, 0);
    assert.equal(run.updatedAt, NOW);
    assert.equal('extra' in run, false);
  });

  test('missing fields get safe defaults; slot is clamped to 1..3', () => {
    const minimal = createRun({ name: 'a', score: 1 }, NOW);
    assert.equal(minimal.cid, '');
    assert.equal(minimal.deck, '');
    assert.equal(minimal.slot, 1);
    assert.equal(minimal.profileName, '');
    assert.equal(minimal.date, '');
    assert.equal(minimal.allUnlocked, 0);
    assert.equal(createRun({ name: 'a', score: 1, slot: 0 }, NOW).slot, 1);
    assert.equal(createRun({ name: 'a', score: 1, slot: 9 }, NOW).slot, 3);
    assert.equal(createRun({ name: 'a', score: 1, win: 'true' }, NOW).win, 1);
    assert.equal(createRun({ name: 'a', score: 1, all_unlocked: true }, NOW).allUnlocked, 1);
  });

  test('throws ValidationError on invalid input', () => {
    for (const badName of ['', '   ', 'a'.repeat(21), '<b>']) {
      assert.throws(() => createRun({ ...valid, name: badName }, NOW), (error) => (
        error instanceof ValidationError && error.message === 'invalid name'
      ));
    }
    for (const bad of ['abc', -1, true, null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => createRun({ ...valid, score: bad }, NOW), (error) => (
        error instanceof ValidationError && error.message === 'invalid score'
      ));
    }
  });

  test('toLeaderboardRow outputs the snake_case fields expected by the frontend', () => {
    const row = toLeaderboardRow(createRun(valid, NOW));
    assert.deepEqual(row, {
      name: 'LightningPenguin357',
      score: 1450,
      ante: 3,
      dollars: 20,
      rounds: 9,
      deck: 'RedDeck',
      win: false,
      date: '2026-12-30T10:00:00Z',
      slot: 1,
      profile_name: 'P1',
    });
  });
});

describe('domain/entities/progress', () => {
  const progress = {
    discovered: { h: 19, o: 340 },
    challenges: { h: 0, o: 20 },
    joker_stickers: { h: 2, o: 150 },
    deck_stakes: { h: 1, o: 120 },
  };

  test('whitelists the four dimensions and drops other fields', () => {
    const record = parseProgressInput({
      name: ' LightningPenguin357 ',
      cid: 'bal-0001',
      progress: {
        ...progress,
        discovered: { h: -5, o: 'x' },
        extra: { h: 999, o: 999 },
      },
      synced_at: '',
      all_unlocked: false,
    }, NOW);

    const entry = JSON.parse(record.payload);
    assert.equal(record.name, 'LightningPenguin357');
    assert.equal(record.cid, 'bal-0001');
    assert.equal(record.allUnlocked, 0);
    assert.equal(record.updatedAt, NOW);
    assert.deepEqual(entry, {
      name: 'LightningPenguin357',
      progress: {
        discovered: { h: 0, o: 0 },
        challenges: { h: 0, o: 20 },
        joker_stickers: { h: 2, o: 150 },
        deck_stakes: { h: 1, o: 120 },
      },
      synced_at: NOW,
    });
  });

  test('missing dimensions default to zero, valid synced_at is kept', () => {
    const record = parseProgressInput({
      name: 'a',
      progress: { discovered: { h: 1, o: 2 } },
      synced_at: '2026-01-01T00:00:00Z',
    }, NOW);
    const entry = JSON.parse(record.payload);
    assert.deepEqual(entry.progress.challenges, { h: 0, o: 0 });
    assert.equal(entry.synced_at, '2026-01-01T00:00:00Z');
  });

  test('throws ValidationError on invalid input', () => {
    assert.throws(() => parseProgressInput({ name: '', progress }, NOW), /name required/);
    for (const bad of [undefined, null, [], 'x', 5]) {
      assert.throws(() => parseProgressInput({ name: 'a', progress: bad }, NOW), /progress required/);
    }
  });

  test('buildProgressEntry computes completion; bad data returns null', () => {
    const entry = buildProgressEntry(JSON.stringify({ name: 'a', progress }));
    assert.equal(entry.pct, (100 * 22) / 630);
    assert.equal(buildProgressEntry('not json'), null);
    assert.equal(buildProgressEntry('{"name":"a","progress":[]}'), null);
    assert.equal(buildProgressEntry('[]'), null);
  });

  test('compareProgressEntries sorts by completion desc, then name asc', () => {
    const players = [
      { name: 'b', pct: 50 },
      { name: 'c', pct: 0 },
      { name: 'a', pct: 50 },
      { name: 'd', pct: 3.5 },
    ];
    players.sort(compareProgressEntries);
    assert.deepEqual(players.map((p) => p.name), ['a', 'b', 'd', 'c']);
  });
});

describe('domain/entities/save-snapshot', () => {
  const file = (content) => Buffer.from(content).toString('base64');
  const snapshot = (files, extra = {}) => Buffer.from(JSON.stringify({ version: 1, files, ...extra }));

  test('empty snapshot and revisionOf match the Python ETag', () => {
    assert.equal(EMPTY_SAVE.toString('utf8'), '{"version":1,"files":{}}');
    assert.equal(
      revisionOf(EMPTY_SAVE),
      '"2c456ac66a6d5d46dcee43ad4cda7ffc3cf3852e925005ce17afbc8cbe1c6432"',
    );
  });

  test('valid snapshot passes validation (relative paths within a slot)', () => {
    assert.doesNotThrow(() => validateSavePayload(snapshot({
      'settings.jkr': file('hello'),
      'profile.jkr': file('profile'),
      'save.jkr': '',
    })));
  });

  test('slot parsing, path bucketing, and per-slot partitioning', () => {
    assert.equal(parseSlot('0'), 0);
    assert.equal(parseSlot('3'), 3);
    assert.equal(parseSlot(2), 2);
    for (const bad of ['4', '-1', '1.0', '01', '', 'x', 4, -1, 1.5, null, undefined]) {
      assert.equal(parseSlot(bad), null, `${String(bad)} should be invalid`);
    }

    assert.deepEqual(bucketOfPath('1/profile.jkr'), { slot: 1, key: 'profile.jkr' });
    assert.deepEqual(bucketOfPath('3/sub/save.jkr'), { slot: 3, key: 'sub/save.jkr' });
    assert.deepEqual(bucketOfPath('settings.jkr'), { slot: 0, key: 'settings.jkr' });
    assert.deepEqual(bucketOfPath('metrics.jkr'), { slot: 0, key: 'metrics.jkr' });

    const buckets = partitionFiles({
      'settings.jkr': 'c2V0dGluZ3M=',
      '1/profile.jkr': 'cDE=',
      '2/profile.jkr': 'cDI=',
      '2/save.jkr': 'czI=',
    });
    assert.deepEqual(buckets[0], { 'settings.jkr': 'c2V0dGluZ3M=' });
    assert.deepEqual(buckets[1], { 'profile.jkr': 'cDE=' });
    assert.deepEqual(buckets[2], { 'profile.jkr': 'cDI=', 'save.jkr': 'czI=' });
    assert.deepEqual(buckets[3], {});

    // Canonical serialization: sorted keys, matching the frontend canonical()
    assert.equal(
      canonicalSave({ 'b.jkr': 'Yg==', 'a.jkr': 'YQ==' }).toString('utf8'),
      '{"version":1,"files":{"a.jkr":"YQ==","b.jkr":"Yg=="}}',
    );
  });

  test('rejects invalid formats, versions, and structures', () => {
    const badCases = [
      [Buffer.from('not json'), 'invalid json'],
      [Buffer.from([0xff, 0xfe, 0xfd]), 'invalid json'],
      [Buffer.from('[]'), 'unsupported save format'],
      [Buffer.from('{"version":2,"files":{}}'), 'unsupported save format'],
      [Buffer.from('{"version":1}'), 'invalid files map'],
      [Buffer.from('{"version":1,"files":[]}'), 'invalid files map'],
      [snapshot({ 'a.jkr': 123 }), 'invalid save entry'],
      [snapshot({ '': file('x') }), 'invalid save entry'],
      [snapshot({ '../evil': file('x') }), 'invalid save entry'],
      [snapshot({ '1/../evil': file('x') }), 'invalid save entry'],
      // Slot snapshots must not carry a 1/ 2/ 3/ prefix (a root file literally named "1" is allowed)
      [snapshot({ '1/profile.jkr': file('x') }), 'invalid save entry'],
      [snapshot({ '2/save.jkr': file('x') }), 'invalid save entry'],
      [snapshot({ '3/sub/meta.jkr': file('x') }), 'invalid save entry'],
      [snapshot({ '/etc/passwd': file('x') }), 'invalid save entry'],
      [snapshot({ 'a\\b': file('x') }), 'invalid save entry'],
      [snapshot({ 'has space': file('x') }), 'invalid save entry'],
      [snapshot({ ['k'.repeat(257)]: file('x') }), 'invalid save entry'],
      [snapshot({ 'ok.jkr': '!!!' }), 'invalid save entry'],
      [snapshot({ 'ok.jkr': 'abc' }), 'invalid save entry'],
      [snapshot({ 'ok.jkr': 'aGVs bG8=' }), 'invalid save entry'],
    ];
    for (const [payload, message] of badCases) {
      assert.throws(() => validateSavePayload(payload), (error) => (
        error instanceof ValidationError && error.message === message
      ));
    }
  });

  test('file count limit 128, size limit 8 MiB', () => {
    const files = {};
    for (let i = 0; i <= MAX_FILES; i += 1) files[`${i}.jkr`] = '';
    assert.throws(() => validateSavePayload(snapshot(files)), /invalid files map/);

    const exact = {};
    for (let i = 0; i < MAX_FILES; i += 1) exact[`${i}.jkr`] = '';
    assert.doesNotThrow(() => validateSavePayload(snapshot(exact)));

    const huge = Buffer.alloc(MAX_SAVE_BYTES + 1, 0x20);
    assert.throws(() => validateSavePayload(huge), /save too large/);
  });
});
