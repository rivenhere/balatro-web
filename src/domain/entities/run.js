import { ValidationError } from '../errors.js';
import { cleanText, normalizeName, toBool, toInt } from '../text.js';

export const LEADERBOARD_SIZE = 20;

/**
 * Ante-run (single run) entity.
 * Input is the raw object reported by the client; output is a sanitized domain object (camelCase fields, decoupled from storage).
 */
export function createRun(input, nowIso) {
  const name = normalizeName(input?.name);

  const score = input?.score;
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) {
    throw new ValidationError('invalid score', 'invalid score');
  }

  return {
    name,
    cid: cleanText(input?.cid, 64),
    score,
    ante: toInt(input?.ante, 0, 100, 0),
    dollars: toInt(input?.dollars, 0, 1e9, 0),
    rounds: toInt(input?.rounds, 0, 1e6, 0),
    deck: cleanText(input?.deck, 64),
    win: toBool(input?.win) ? 1 : 0,
    date: cleanText(input?.date, 32),
    slot: toInt(input?.slot, 1, 3, 1),
    profileName: cleanText(input?.profile_name, 64),
    allUnlocked: toBool(input?.all_unlocked) ? 1 : 0,
    updatedAt: nowIso,
  };
}

/** Domain object → public board DTO (keeps the snake_case fields the frontend expects). */
export function toLeaderboardRow(run) {
  return {
    name: run.name,
    score: run.score,
    ante: run.ante,
    dollars: run.dollars,
    rounds: run.rounds,
    deck: run.deck,
    win: run.win === 1,
    date: run.date,
    slot: run.slot,
    profile_name: run.profileName,
  };
}
