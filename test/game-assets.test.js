import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'bun:test';

import { assertGameAssets, gameAssetsDir, hasGameAssets } from '../src/infrastructure/game-assets.js';

describe('startup game package check', () => {
  let webDir;
  let loveDir;

  beforeEach(() => {
    webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-assets-test-'));
    loveDir = gameAssetsDir(webDir);
    fs.mkdirSync(loveDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(webDir, { recursive: true, force: true });
  });

  const write = (name, bytes = 'x') => fs.writeFileSync(path.join(loveDir, name), bytes);

  test('accepts a non-empty game.love', () => {
    assert.equal(hasGameAssets(webDir), false);
    write('game.love', 'love-archive');
    assert.equal(hasGameAssets(webDir), true);
    assert.doesNotThrow(() => assertGameAssets(webDir));
  });

  test('accepts both split parts when game.love itself is absent', () => {
    write('game.love.part1', 'first-half');
    assert.equal(hasGameAssets(webDir), false);
    assert.throws(() => assertGameAssets(webDir), /game\.love not found/);
    write('game.love.part2', 'second-half');
    assert.equal(hasGameAssets(webDir), true);
    assert.doesNotThrow(() => assertGameAssets(webDir));
  });

  test('rejects empty files and a package placed outside the game/love directory', () => {
    write('game.love', '');
    assert.equal(hasGameAssets(webDir), false);
    write('game.love.part1', '');
    write('game.love.part2', 'second-half');
    assert.equal(hasGameAssets(webDir), false);

    // the site root is not the right place: the check only looks at <web-dir>/game/love
    fs.rmSync(loveDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(webDir, 'game'), { recursive: true });
    fs.writeFileSync(path.join(webDir, 'game', 'game.love'), 'wrong-dir');
    assert.equal(hasGameAssets(webDir), false);
    assert.throws(() => assertGameAssets(webDir), /bun run build:love/);
  });
});
