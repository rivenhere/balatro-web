import { randomUUID } from 'node:crypto';

import { UserRepository } from '../../../application/ports/user-repository.js';

const COLUMNS = 'uid, username, nickname, email, is_admin, role, permissions, pass_salt, pass_hash, purge_at, last_rename_at, online_cid, locked_at, created_at, updated_at';

function parsePermissions(raw) {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function roleOfRow(row) {
  if (row.role === 'owner' || row.role === 'admin' || row.role === 'player') return row.role;
  return row.is_admin ? 'admin' : 'player';
}

function toDomain(row) {
  if (!row) return null;
  const role = roleOfRow(row);
  return {
    uid: row.uid,
    username: row.username || '',
    nickname: row.nickname,
    email: row.email || null,
    role,
    permissions: role === 'admin' ? parsePermissions(row.permissions) : [],
    isAdmin: role !== 'player',
    passSalt: row.pass_salt,
    passHash: row.pass_hash,
    purgeAt: row.purge_at || null,
    lastRenameAt: row.last_rename_at || null,
    onlineCid: row.online_cid || null,
    lockedAt: row.locked_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** SQLite implementation of the UserRepository port (users table). */
export class SqliteUserRepository extends UserRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      insert: db.prepare(
        'INSERT INTO users(uid, username, nickname, email, is_admin, role, permissions, pass_salt, pass_hash, purge_at, last_rename_at, online_cid, created_at, updated_at) '
        + 'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      ),
      countAdmins: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role <> 'player'"),
      existsUsername: db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE'),
      existsNickname: db.prepare('SELECT 1 FROM users WHERE nickname = ? COLLATE NOCASE'),
      existsEmail: db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE'),
      byUsername: db.prepare(`SELECT ${COLUMNS} FROM users WHERE username = ? COLLATE NOCASE`),
      byNickname: db.prepare(`SELECT ${COLUMNS} FROM users WHERE nickname = ? COLLATE NOCASE`),
      byEmail: db.prepare(`SELECT ${COLUMNS} FROM users WHERE email = ? COLLATE NOCASE`),
      byUid: db.prepare(`SELECT ${COLUMNS} FROM users WHERE uid = ?`),
      updatePassword: db.prepare(
        'UPDATE users SET pass_salt = ?, pass_hash = ?, updated_at = ? WHERE uid = ?',
      ),
      updateUsername: db.prepare('UPDATE users SET username = ?, updated_at = ? WHERE uid = ?'),
      updateNickname: db.prepare(
        'UPDATE users SET nickname = ?, last_rename_at = ?, updated_at = ? WHERE uid = ?',
      ),
      updateEmail: db.prepare('UPDATE users SET email = ?, updated_at = ? WHERE uid = ?'),
      setLocked: db.prepare('UPDATE users SET locked_at = ?, updated_at = ? WHERE uid = ?'),
      setRole: db.prepare('UPDATE users SET role = ?, permissions = ?, is_admin = ?, updated_at = ? WHERE uid = ?'),
      byOnlineCid: db.prepare(`SELECT ${COLUMNS} FROM users WHERE online_cid = ?`),
      setOnlineCid: db.prepare('UPDATE users SET online_cid = ?, updated_at = ? WHERE uid = ?'),
      setPurge: db.prepare('UPDATE users SET purge_at = ?, updated_at = ? WHERE uid = ?'),
      purgeDue: db.prepare(`SELECT ${COLUMNS} FROM users WHERE purge_at IS NOT NULL AND purge_at <= ?`),
      deleteSessions: db.prepare('DELETE FROM sessions WHERE uid = ?'),
      deleteRuns: db.prepare('DELETE FROM user_runs WHERE uid = ?'),
      deleteProgress: db.prepare('DELETE FROM user_progress WHERE uid = ?'),
      deleteSaves: db.prepare('DELETE FROM user_saves WHERE uid = ?'),
      deleteUser: db.prepare('DELETE FROM users WHERE uid = ?'),
      listAll: db.prepare('SELECT uid, username, nickname, email, is_admin, role, permissions, purge_at, locked_at, created_at FROM users ORDER BY created_at ASC'),
    };
  }

  create(user) {
    const id = user.uid ?? randomUUID();
    const role = user.role === 'owner' || user.role === 'admin'
      ? user.role
      : (user.isAdmin ? 'admin' : 'player');
    const permissions = role === 'admin' && Array.isArray(user.permissions) ? user.permissions : [];
    this.statements.insert.run(
      id,
      user.username,
      user.nickname,
      user.email,
      role !== 'player' ? 1 : 0,
      role,
      JSON.stringify(permissions),
      user.passSalt,
      user.passHash,
      null,
      null,
      null,
      user.createdAt,
      user.updatedAt,
    );
    return id;
  }

  countAdmins() {
    return Number(this.statements.countAdmins.get().n);
  }

  existsUsername(username) {
    if (!username) return false;
    const row = this.statements.existsUsername.get(username);
    return row !== null && row !== undefined;
  }

  existsNickname(nickname) {
    const row = this.statements.existsNickname.get(nickname);
    return row !== null && row !== undefined;
  }

  existsEmail(email) {
    if (!email) return false;
    const row = this.statements.existsEmail.get(email);
    return row !== null && row !== undefined;
  }

  findByUsername(username) {
    if (!username) return null;
    return toDomain(this.statements.byUsername.get(username));
  }

  findByNickname(nickname) {
    return toDomain(this.statements.byNickname.get(nickname));
  }

  findByEmail(email) {
    if (!email) return null;
    return toDomain(this.statements.byEmail.get(email));
  }

  findByUid(uid) {
    return toDomain(this.statements.byUid.get(uid));
  }

  updatePassword({ uid, passSalt, passHash, updatedAt }) {
    this.statements.updatePassword.run(passSalt, passHash, updatedAt, uid);
  }

  updateUsername({ uid, username, updatedAt }) {
    this.statements.updateUsername.run(username, updatedAt, uid);
  }

  updateNickname({ uid, nickname, renamedAt, updatedAt }) {
    this.statements.updateNickname.run(nickname, renamedAt, updatedAt, uid);
  }

  updateEmail({ uid, email, updatedAt }) {
    this.statements.updateEmail.run(email ?? null, updatedAt, uid);
  }

  setLocked({ uid, lockedAt, updatedAt }) {
    this.statements.setLocked.run(lockedAt ?? null, updatedAt, uid);
  }

  setRole({ uid, role, permissions, updatedAt }) {
    const stored = role === 'admin' && Array.isArray(permissions) ? JSON.stringify(permissions) : null;
    this.statements.setRole.run(role, stored, role !== 'player' ? 1 : 0, updatedAt, uid);
  }

  findByOnlineCid(onlineCid) {
    if (!onlineCid) return null;
    return toDomain(this.statements.byOnlineCid.get(onlineCid));
  }

  setOnlineCid({ uid, onlineCid, updatedAt }) {
    this.statements.setOnlineCid.run(onlineCid, updatedAt, uid);
  }

  setPurgeAt({ uid, purgeAt, updatedAt }) {
    this.statements.setPurge.run(purgeAt, updatedAt, uid);
  }

  listPurgeDue(nowIso) {
    return this.statements.purgeDue.all(nowIso).map(toDomain);
  }

  purge(uid) {
    this.db.transaction(() => {
      this.statements.deleteSessions.run(uid);
      this.statements.deleteRuns.run(uid);
      this.statements.deleteProgress.run(uid);
      this.statements.deleteSaves.run(uid);
      this.statements.deleteUser.run(uid);
    });
  }

  listAll() {
    return this.statements.listAll.all().map((row) => {
      const role = roleOfRow(row);
      return {
        uid: row.uid,
        username: row.username || '',
        nickname: row.nickname,
        email: row.email || null,
        role,
        permissions: role === 'admin' ? parsePermissions(row.permissions) : [],
        isAdmin: role !== 'player',
        purgeAt: row.purge_at || null,
        lockedAt: row.locked_at || null,
        createdAt: row.created_at,
      };
    });
  }
}
