import fs from 'node:fs';
import path from 'node:path';

/**
 * Startup check for the patched game package: the Docker image ships without game.love (it is not
 * stored in the repository), so deployments provide it at <web-dir>/game/love/ — either the whole
 * game.love or the two split files game.love.part1 + game.love.part2 used by static hosts.
 */
export function gameAssetsDir(webDir) {
  return path.join(webDir, 'game', 'love');
}

function nonEmptyFile(dir, name) {
  try {
    const stat = fs.statSync(path.join(dir, name));
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/** True when game.love or both split parts are present (and non-empty) in <web-dir>/game/love. */
export function hasGameAssets(webDir) {
  const dir = gameAssetsDir(webDir);
  if (nonEmptyFile(dir, 'game.love')) return true;
  return nonEmptyFile(dir, 'game.love.part1') && nonEmptyFile(dir, 'game.love.part2');
}

/** Throw a clear startup error when the game package is missing. */
export function assertGameAssets(webDir) {
  if (hasGameAssets(webDir)) return;
  const dir = gameAssetsDir(webDir);
  throw new Error(
    `game.love not found in ${dir}. Place game.love there, or both game.love.part1 and game.love.part2 `
    + '(patch it with: bun run patch:love -- <base-game.love>).',
  );
}
