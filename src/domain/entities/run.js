import { ValidationError } from '../errors.js';
import { cleanText, parseScore, toInteger } from '../text.js';

export const MAX_NAME_LENGTH = 32;

/**
 * Ante-run (single run) entity.
 * Input is the raw object reported by the client; output is a sanitized domain object (camelCase fields, decoupled from storage).
 */
export function parseRunInput(data, nowIso) {
  const name = cleanText(data.name, MAX_NAME_LENGTH);
  if (!name) throw new ValidationError('name required');

  const score = parseScore(data.score);
  if (score === null) throw new ValidationError('invalid score');

  return Object.freeze({
    name,
    cid: cleanText(data.cid, 64),
    score,
    ante: toInteger(data.ante),
    dollars: toInteger(data.dollars),
    rounds: toInteger(data.rounds),
    deck: cleanText(data.deck, 64),
    win: data.win === true ? 1 : 0,
    date: cleanText(data.date, 32),
    slot: toInteger(data.slot),
    profileName: cleanText(data.profile_name, 64),
    updatedAt: nowIso,
  });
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
