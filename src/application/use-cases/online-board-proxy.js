import { DomainError, UnauthorizedError } from '../../domain/errors.js';
import { cleanText } from '../../domain/text.js';
import { ensureOnlineCid } from './online-identity.js';

/**
 * Use cases behind /api/local/online/*: self-hosted pages never call the online board directly.
 * The local server proxies reads/writes with the account's bound cloud ID and nickname, so the
 * online name always matches the local account name, and online reads work without CORS.
 */

function unavailable() {
  return new DomainError('online unavailable', 'online unavailable', 503);
}

/** Public online leaderboard list; the account's nickname is used as "me". */
export async function onlineListLeaderboard({ account = null, query, online }) {
  const params = {};
  const n = cleanText(query?.n, 10);
  if (n) params.n = n;
  const expand = cleanText(query?.expand, 8);
  if (expand) params.expand = expand;
  if (account && account.nickname) params.me = account.nickname;
  try {
    return await online.listLeaderboard(params);
  } catch {
    throw unavailable();
  }
}

/** Public online progress board. */
export async function onlineListProgress({ online }) {
  try {
    return await online.getProgress();
  } catch {
    throw unavailable();
  }
}

/** Submit an ante run or progress snapshot with the account's nickname + bound cloud ID. */
export async function onlineSubmitBoard({ kind, uid, input, now, users, identity, online }) {
  const user = users.findByUid(uid);
  if (!user) throw new UnauthorizedError('unauthorized');
  const cid = ensureOnlineCid({ uid, candidateCid: input?.cid, now, users, identity });
  const payload = { ...input, name: user.nickname, cid };
  try {
    return kind === 'progress' ? await online.submitProgress(payload) : await online.submitScore(payload);
  } catch {
    throw unavailable();
  }
}

/** Leave the online board for the bound cloud ID (optionally deleting scores/progress). */
export async function onlineLeave({ uid, input, now, users, identity, online }) {
  const user = users.findByUid(uid);
  if (!user) throw new UnauthorizedError('unauthorized');
  const cid = ensureOnlineCid({ uid, candidateCid: input?.cid, now, users, identity });
  const raw = input?.deleteScores;
  const deleteScores = raw === undefined ? true : (raw === true || raw === 'true' || raw === 1 || raw === '1');
  try {
    return await online.leave({ cid, deleteScores });
  } catch {
    throw unavailable();
  }
}
