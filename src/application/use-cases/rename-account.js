import { ConflictError, DomainError, UnauthorizedError, ValidationError } from '../../domain/errors.js';
import { normalizeName } from '../../domain/text.js';

const DAY_MS = 86400000;

/**
 * Use case: change the account nickname, respecting the admin-configured cooldown and keeping the
 * online leaderboard name in sync. When the account is linked to the online board (it has a bound
 * cloud ID), the rename is forwarded first: online rejections (cooldown / name taken) block the
 * change so both names never drift apart. Local board rows and tickets join users, so they follow
 * the new nickname automatically.
 */
export async function renameAccount({ uid, input, now, users, online = null, cooldownDays = 7 }) {
  const user = users.findByUid(uid);
  if (!user) throw new UnauthorizedError('unauthorized');

  const nickname = normalizeName(input?.nickname ?? input?.new_name);
  if (nickname === user.nickname) return { ok: true, nickname };

  const nowMs = Date.parse(now);
  const cooldownMs = Math.max(0, Number(cooldownDays) || 0) * DAY_MS;
  if (cooldownMs > 0 && user.lastRenameAt) {
    const remainMs = Date.parse(user.lastRenameAt) + cooldownMs - nowMs;
    if (remainMs > 0) {
      throw new ConflictError('rename cooldown', 'rename cooldown', { remain_days: Math.ceil(remainMs / DAY_MS) });
    }
  }

  const other = users.findByNickname(nickname);
  if (other && other.uid !== uid) throw new ConflictError('nickname taken', 'nickname taken');

  if (user.onlineCid && online) {
    let res;
    try {
      res = await online.rename({ cid: user.onlineCid, name: nickname });
    } catch {
      throw new DomainError('online unavailable', 'online unavailable', 503);
    }
    const data = res?.data;
    if (!data || data.ok !== true) {
      if (data?.error === 'rename cooldown') {
        throw new ConflictError('rename cooldown', 'rename cooldown', {
          remain_days: Math.max(1, Math.ceil(Number(data.remainMs || 0) / DAY_MS)),
        });
      }
      if (data?.error === 'name taken') throw new ConflictError('online name taken', 'online name taken');
      if (data?.error === 'invalid name' || data?.error === 'invalid request') throw new ValidationError('invalid name');
      throw new DomainError('online unavailable', 'online unavailable', 503);
    }
  }

  users.updateNickname({ uid, nickname, renamedAt: now, updatedAt: now });
  return { ok: true, nickname };
}
