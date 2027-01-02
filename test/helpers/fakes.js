import { Clock } from '../../src/application/ports/clock.js';
import { ProgressRepository } from '../../src/application/ports/progress-repository.js';
import { SettingsRepository } from '../../src/application/ports/settings-repository.js';
import { TicketRepository } from '../../src/application/ports/ticket-repository.js';
import { Mailer } from '../../src/application/ports/mailer.js';
import { PasswordResetRepository } from '../../src/application/ports/password-reset-repository.js';
import { RunRepository } from '../../src/application/ports/run-repository.js';
import { SaveRepository } from '../../src/application/ports/save-repository.js';
import {
  EMPTY_SAVE,
  revisionOf,
} from '../../src/domain/entities/save-snapshot.js';
import { SETTING_DEFAULTS } from '../../src/domain/settings.js';

export class FixedClock extends Clock {
  constructor(iso = '2026-12-30T10:00:00Z') {
    super();
    this.iso = iso;
  }

  nowIso() {
    return this.iso;
  }
}

export class InMemoryRunRepository extends RunRepository {
  constructor() {
    super();
    this.runs = new Map();
  }

  saveBest(run) {
    const previous = this.runs.get(run.name);
    const improved = previous === undefined || run.score > previous.score;
    if (improved) this.runs.set(run.name, run);
    const best = this.runs.get(run.name).score;
    const better = [...this.runs.values()].filter((item) => item.score > best).length;
    return { improved, best, rank: 1 + better };
  }

  listTop(limit) {
    return [...this.runs.values()]
      .sort((a, b) => b.score - a.score || (a.updatedAt < b.updatedAt ? -1 : 1))
      .slice(0, limit);
  }

  count() {
    return this.runs.size;
  }

}

export class InMemoryProgressRepository extends ProgressRepository {
  constructor() {
    super();
    this.records = new Map();
  }

  upsert(record) {
    this.records.set(record.name, record);
  }

  listPayloads() {
    return [...this.records.values()].map((record) => record.payload);
  }

}

export class InMemorySaveRepository extends SaveRepository {
  constructor() {
    super();
    this.snapshots = new Map();
    this.writes = 0;
  }

  read(slot) {
    const snapshot = this.snapshots.get(slot);
    if (snapshot === undefined) {
      const payload = Buffer.from(EMPTY_SAVE);
      return { payload, revision: revisionOf(payload) };
    }
    return {
      payload: Buffer.from(snapshot.payload),
      revision: snapshot.revision,
    };
  }

  write({ slot, payload, revision }) {
    this.writes += 1;
    this.snapshots.set(slot, { payload: Buffer.from(payload), revision });
  }
}

// ---------- v1 account fakes ----------

import { UserRunRepository } from '../../src/application/ports/user-run-repository.js';
import { UserProgressRepository } from '../../src/application/ports/user-progress-repository.js';
import { UserSaveRepository } from '../../src/application/ports/user-save-repository.js';
import { UserRepository } from '../../src/application/ports/user-repository.js';
import { SessionRepository } from '../../src/application/ports/session-repository.js';
import { InviteRepository } from '../../src/application/ports/invite-repository.js';

export class InMemoryUserRunRepository extends UserRunRepository {
  constructor() {
    super();
    this.runs = new Map(); // "uid:slot" -> run
    this.nicknames = new Map(); // uid -> display nickname
  }

  saveBest(run) {
    const key = `${run.uid}:${run.slot}`;
    const previous = this.runs.get(key);
    const improved = previous === undefined || run.score > previous.score;
    if (improved) this.runs.set(key, run);
    const best = this.runs.get(key).score;
    const bests = new Map();
    for (const item of this.runs.values()) {
      bests.set(item.uid, Math.max(bests.get(item.uid) ?? -Infinity, item.score));
    }
    const better = [...bests.values()].filter((score) => score > best).length;
    return { improved, best, rank: 1 + better };
  }

  listTop(limit) {
    const bestByUid = new Map();
    for (const run of this.runs.values()) {
      const current = bestByUid.get(run.uid);
      if (current === undefined || run.score > current.score) bestByUid.set(run.uid, run);
    }
    return [...bestByUid.values()]
      .sort((a, b) => b.score - a.score || (a.updatedAt < b.updatedAt ? -1 : 1))
      .slice(0, limit)
      .map((run) => ({ ...run, name: this.nicknames.get(run.uid) ?? run.uid }));
  }

  count() {
    return new Set([...this.runs.values()].map((run) => run.uid)).size;
  }

  careerStats(uid) {
    let rounds = 0;
    let wins = 0;
    for (const run of this.runs.values()) {
      if (run.uid !== uid) continue;
      rounds += run.rounds;
      wins += run.win === 1 ? 1 : 0;
    }
    return { rounds, wins };
  }

  listAll() {
    return [...this.runs.values()]
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      .map((run) => ({ ...run, nickname: this.nicknames.get(run.uid) ?? run.uid }));
  }

  remove(uid, slot) {
    this.runs.delete(`${uid}:${slot}`);
  }
}

export class InMemoryUserProgressRepository extends UserProgressRepository {
  constructor() {
    super();
    this.records = new Map(); // "uid:slot" -> { uid, slot, payload, updatedAt }
    this.nicknames = new Map();
  }

  put(record) {
    this.records.set(`${record.uid}:${record.slot}`, record);
  }

  listAll() {
    return [...this.records.values()]
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      .map((record) => ({ ...record, nickname: this.nicknames.get(record.uid) ?? record.uid }));
  }

  remove(uid, slot) {
    this.records.delete(`${uid}:${slot}`);
  }
}

export class InMemoryUserSaveRepository extends UserSaveRepository {
  constructor() {
    super();
    this.snapshots = new Map(); // "uid:slot" -> { payload, revision, updatedAt, deviceId }
    this.writes = 0;
  }

  read(uid, slot) {
    const snapshot = this.snapshots.get(`${uid}:${slot}`);
    if (snapshot === undefined) {
      const payload = Buffer.from(EMPTY_SAVE);
      return { payload, revision: revisionOf(payload) };
    }
    return {
      payload: Buffer.from(snapshot.payload),
      revision: snapshot.revision,
      updatedAt: snapshot.updatedAt,
      deviceId: snapshot.deviceId,
    };
  }

  write({ uid, slot, payload, revision, updatedAt, deviceId = null }) {
    this.writes += 1;
    this.snapshots.set(`${uid}:${slot}`, {
      payload: Buffer.from(payload),
      revision,
      updatedAt,
      deviceId,
    });
  }
}

export class InMemoryUserRepository extends UserRepository {
  constructor() {
    super();
    this.users = new Map(); // uid -> domain user
    this.nextId = 0;
  }

  create(user) {
    const uid = user.uid ?? `uid-${this.nextId++}`;
    const role = user.role === 'owner' || user.role === 'admin' ? user.role : (user.isAdmin ? 'admin' : 'player');
    const permissions = role === 'admin' && Array.isArray(user.permissions) ? [...user.permissions] : [];
    this.users.set(uid, { lockedAt: null, ...user, role, permissions, isAdmin: role !== 'player', uid });
    return uid;
  }

  countAdmins() {
    return [...this.users.values()].filter((user) => (user.role ?? (user.isAdmin ? 'admin' : 'player')) !== 'player').length;
  }

  existsUsername(username) {
    if (!username) return false;
    return [...this.users.values()].some((user) => String(user.username || '').toLowerCase() === username.toLowerCase());
  }

  existsNickname(nickname) {
    return [...this.users.values()].some((user) => user.nickname.toLowerCase() === nickname.toLowerCase());
  }

  existsEmail(email) {
    if (!email) return false;
    return [...this.users.values()].some((user) => user.email && user.email.toLowerCase() === email.toLowerCase());
  }

  findByUsername(username) {
    if (!username) return null;
    return [...this.users.values()].find((user) => String(user.username || '').toLowerCase() === username.toLowerCase()) ?? null;
  }

  findByNickname(nickname) {
    return [...this.users.values()].find((user) => user.nickname.toLowerCase() === nickname.toLowerCase()) ?? null;
  }

  findByEmail(email) {
    if (!email) return null;
    return [...this.users.values()].find((user) => user.email && user.email.toLowerCase() === email.toLowerCase()) ?? null;
  }

  findByUid(uid) {
    return this.users.get(uid) ?? null;
  }

  updatePassword({ uid, passSalt, passHash, updatedAt }) {
    const user = this.users.get(uid);
    if (user) this.users.set(uid, { ...user, passSalt, passHash, updatedAt });
  }

  updateUsername({ uid, username, updatedAt }) {
    const user = this.users.get(uid);
    if (user) this.users.set(uid, { ...user, username, updatedAt });
  }

  updateNickname({ uid, nickname, renamedAt, updatedAt }) {
    const user = this.users.get(uid);
    if (user) this.users.set(uid, { ...user, nickname, lastRenameAt: renamedAt, updatedAt });
  }

  updateEmail({ uid, email, updatedAt }) {
    const user = this.users.get(uid);
    if (user) this.users.set(uid, { ...user, email: email ?? null, updatedAt });
  }

  setLocked({ uid, lockedAt, updatedAt }) {
    const user = this.users.get(uid);
    if (user) this.users.set(uid, { ...user, lockedAt: lockedAt ?? null, updatedAt });
  }

  setRole({ uid, role, permissions, updatedAt }) {
    const user = this.users.get(uid);
    if (!user) return;
    this.users.set(uid, {
      ...user,
      role,
      permissions: role === 'admin' && Array.isArray(permissions) ? [...permissions] : [],
      isAdmin: role !== 'player',
      updatedAt,
    });
  }

  findByOnlineCid(onlineCid) {
    if (!onlineCid) return null;
    return [...this.users.values()].find((user) => user.onlineCid === onlineCid) ?? null;
  }

  setOnlineCid({ uid, onlineCid, updatedAt }) {
    const user = this.users.get(uid);
    if (user) this.users.set(uid, { ...user, onlineCid, updatedAt });
  }

  setPurgeAt({ uid, purgeAt, updatedAt }) {
    const user = this.users.get(uid);
    if (user) this.users.set(uid, { ...user, purgeAt, updatedAt });
  }

  listPurgeDue(nowIso) {
    return [...this.users.values()].filter((user) => user.purgeAt !== null && user.purgeAt <= nowIso);
  }

  purge(uid) {
    this.users.delete(uid);
  }

  listAll() {
    return [...this.users.values()].map((user) => {
      const role = user.role ?? (user.isAdmin ? 'admin' : 'player');
      return {
        uid: user.uid,
        username: user.username ?? '',
        nickname: user.nickname,
        email: user.email ?? null,
        role,
        permissions: role === 'admin' && Array.isArray(user.permissions) ? [...user.permissions] : [],
        isAdmin: role !== 'player',
        purgeAt: user.purgeAt ?? null,
        lockedAt: user.lockedAt ?? null,
        createdAt: user.createdAt ?? null,
      };
    });
  }
}

export class InMemorySessionRepository extends SessionRepository {
  constructor() {
    super();
    this.sessions = new Map(); // tokenHash -> session
  }

  create(session) {
    this.sessions.set(session.tokenHash, { ...session });
  }

  findByTokenHash(tokenHash) {
    return this.sessions.get(tokenHash) ?? null;
  }

  delete(tokenHash) {
    this.sessions.delete(tokenHash);
  }

  deleteByUid(uid) {
    for (const [hash, session] of [...this.sessions]) {
      if (session.uid === uid) this.sessions.delete(hash);
    }
  }

  touch(tokenHash, lastSeen) {
    const session = this.sessions.get(tokenHash);
    if (session) session.lastSeen = lastSeen;
  }
}

export class InMemoryInviteRepository extends InviteRepository {
  constructor() {
    super();
    this.invites = new Map();
  }

  findByCode(code) {
    const invite = this.invites.get(code);
    return invite ? { ...invite } : null;
  }

  markUsed(code, uid, nowIso) {
    const invite = this.invites.get(code);
    if (invite) this.invites.set(code, { ...invite, usedBy: uid, usedAt: nowIso });
  }

  create(code, nowIso) {
    this.invites.set(code, { code, createdAt: nowIso, usedBy: null, usedAt: null });
  }

  list() {
    return [...this.invites.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
}

/** Identity fake: deterministic password hashing and token generation (no real KDF in unit tests). */
export class InMemoryIdentity {
  constructor() {
    this.counter = 0;
  }

  hashPassword(password) {
    this.counter += 1;
    return {
      saltHex: `salt-${this.counter}`,
      hashHex: `hash(${String(password)})`,
    };
  }

  verifyPassword(password, _saltHex, hashHex) {
    return hashHex === `hash(${String(password)})`;
  }

  createSessionToken() {
    this.counter += 1;
    return `token-${this.counter}`;
  }

  createUid() {
    this.counter += 1;
    return `uid-${this.counter}`;
  }

  createOnlineCid() {
    this.counter += 1;
    return `bal-${String(this.counter).padStart(4, '0')}-0000-0000`;
  }

  createInviteCode() {
    this.counter += 1;
    return `INV-CODE-${String(this.counter).padStart(4, '0')}`;
  }

  createTicketId() {
    this.counter += 1;
    return `ticket-${this.counter}`;
  }

  createTicketCode() {
    this.counter += 1;
    const n = String(this.counter).padStart(15, '0');
    return `TK-${n.slice(0, 5)}-${n.slice(5, 10)}-${n.slice(10, 15)}`;
  }

  createResetCode() {
    this.counter += 1;
    return `RSTC${String(this.counter).padStart(6, '0')}`;
  }

  hashToken(token) {
    return `hash(${token})`;
  }

  hexTokensEqual(a, b) {
    return a === b;
  }
}

export class InMemoryPasswordResetRepository extends PasswordResetRepository {
  constructor() {
    super();
    this.codes = new Map();
  }

  create({ codeHash, uid, expiresAt, createdAt }) {
    for (const [hash, row] of this.codes) {
      if (row.uid === uid) this.codes.delete(hash);
    }
    this.codes.set(codeHash, { codeHash, uid, expiresAt, attempts: 0, createdAt });
  }

  findByUid(uid) {
    for (const row of this.codes.values()) {
      if (row.uid === uid) return { ...row };
    }
    return null;
  }

  bumpAttempts(codeHash) {
    const row = this.codes.get(codeHash);
    if (row) row.attempts += 1;
  }

  deleteByUid(uid) {
    for (const [hash, row] of this.codes) {
      if (row.uid === uid) this.codes.delete(hash);
    }
  }

  deleteByCodeHash(codeHash) {
    this.codes.delete(codeHash);
  }
}

export class InMemorySettingsRepository extends SettingsRepository {
  constructor() {
    super();
    this.values = { ...SETTING_DEFAULTS };
  }

  getAll() {
    return { ...this.values };
  }

  get(key) {
    return this.values[key] ?? null;
  }

  set(key, value, _nowIso) {
    this.values[key] = String(value);
  }
}

export class InMemoryTicketRepository extends TicketRepository {
  constructor() {
    super();
    this.tickets = new Map();
  }

  create(ticket) {
    this.tickets.set(ticket.id, { ...ticket, reply: null, repliedAt: null, readAt: null });
    return ticket.id;
  }

  findById(id) {
    return this.tickets.get(id) ?? null;
  }

  findByCodeHash(codeHash) {
    return [...this.tickets.values()].find((t) => t.codeHash === codeHash) ?? null;
  }

  listMine(uid, guestCid) {
    return [...this.tickets.values()]
      .filter((t) => (uid && t.uid === uid) || (!uid && t.uid === null && t.guestCid && t.guestCid === guestCid))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  listAll() {
    return [...this.tickets.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  setReply({ id, reply, repliedAt }) {
    const t = this.tickets.get(id);
    if (t) this.tickets.set(id, { ...t, reply, repliedAt, readAt: null });
  }

  markRead({ id, readAt }) {
    const t = this.tickets.get(id);
    if (t) this.tickets.set(id, { ...t, readAt });
  }

  countUnread(uid, guestCid) {
    return this.listMine(uid, guestCid).filter((t) => t.reply !== null && t.readAt === null).length;
  }

  delete(id) {
    this.tickets.delete(id);
  }
}

export class InMemoryMailer extends Mailer {
  constructor() {
    super();
    this.configured = false;
    this.sent = [];
  }

  isConfigured() {
    return this.configured;
  }

  async send(message) {
    this.sent.push(message);
    return true;
  }
}

export class InMemoryOnlineBoard {
  constructor() {
    this.calls = [];
    this.fail = false;
    this.enabled = true;
    this.renameReply = { status: 200, data: { ok: true } };
    this.leaveReply = { status: 200, data: { ok: true } };
    this.listReply = { status: 200, data: { ok: true, players: [] } };
    this.progressReply = { status: 200, data: { ok: true, players: [] } };
    this.submitReply = { status: 200, data: { ok: true } };
  }

  isEnabled() {
    return this.enabled !== false;
  }

  checkName(name) {
    this.calls.push({ method: 'checkName', params: { name } });
    if (this.fail) throw new Error('online board unreachable');
    return Promise.resolve({ status: 200, data: { ok: true } });
  }

  async rename(params) {
    this.calls.push({ method: 'rename', params });
    if (this.fail) throw new Error('online board unreachable');
    return this.renameReply;
  }

  async leave(params) {
    this.calls.push({ method: 'leave', params });
    if (this.fail) throw new Error('online board unreachable');
    return this.leaveReply;
  }

  async listLeaderboard(query) {
    this.calls.push({ method: 'listLeaderboard', params: query });
    if (this.fail) throw new Error('online board unreachable');
    return this.listReply;
  }

  async submitScore(input) {
    this.calls.push({ method: 'submitScore', params: input });
    if (this.fail) throw new Error('online board unreachable');
    return this.submitReply;
  }

  async getProgress() {
    this.calls.push({ method: 'getProgress', params: {} });
    if (this.fail) throw new Error('online board unreachable');
    return this.progressReply;
  }

  async submitProgress(input) {
    this.calls.push({ method: 'submitProgress', params: input });
    if (this.fail) throw new Error('online board unreachable');
    return this.submitReply;
  }
}
