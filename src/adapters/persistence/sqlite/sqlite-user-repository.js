import { randomUUID } from 'node:crypto';

import { UserRepository } from '../../../application/ports/user-repository.js';

const COLUMNS = 'uid, nickname, email, is_admin, pubkey, privkey_enc, kdf_salt, nonce, recovery_hash, purge_at, created_at, updated_at';

function toDomain(row) {
  if (!row) return null;
  return {
    uid: row.uid,
    nickname: row.nickname,
    email: row.email || null,
    isAdmin: !!row.is_admin,
    pubkey: row.pubkey,
    privkeyEnc: { saltHex: row.kdf_salt, nonceHex: row.nonce, dataHex: row.privkey_enc },
    recoveryHash: row.recovery_hash,
    purgeAt: row.purge_at || null,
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
        `INSERT INTO users(${COLUMNS}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      ),
      countAdmins: db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1'),
      existsNickname: db.prepare('SELECT 1 FROM users WHERE nickname = ? COLLATE NOCASE'),
      byNickname: db.prepare(`SELECT ${COLUMNS} FROM users WHERE nickname = ? COLLATE NOCASE`),
      byUid: db.prepare(`SELECT ${COLUMNS} FROM users WHERE uid = ?`),
      updateIdentity: db.prepare(
        'UPDATE users SET privkey_enc = ?, kdf_salt = ?, nonce = ?, recovery_hash = ?, updated_at = ? WHERE uid = ?',
      ),
      setPurge: db.prepare('UPDATE users SET purge_at = ?, updated_at = ? WHERE uid = ?'),
      purgeDue: db.prepare(`SELECT ${COLUMNS} FROM users WHERE purge_at IS NOT NULL AND purge_at <= ?`),
      deleteSessions: db.prepare('DELETE FROM sessions WHERE uid = ?'),
      deleteRuns: db.prepare('DELETE FROM user_runs WHERE uid = ?'),
      deleteProgress: db.prepare('DELETE FROM user_progress WHERE uid = ?'),
      deleteSaves: db.prepare('DELETE FROM user_saves WHERE uid = ?'),
      deleteUser: db.prepare('DELETE FROM users WHERE uid = ?'),
      listAll: db.prepare('SELECT uid, nickname, email, is_admin, purge_at, created_at FROM users ORDER BY created_at ASC'),
    };
  }

  create(user) {
    const id = user.uid ?? randomUUID();
    this.statements.insert.run(
      id,
      user.nickname,
      user.email,
      user.isAdmin ? 1 : 0,
      Buffer.from(user.pubkey).toString('hex'),
      user.privkeyEnc.dataHex,
      user.privkeyEnc.saltHex,
      user.privkeyEnc.nonceHex,
      user.recoveryHash,
      null,
      user.createdAt,
      user.updatedAt,
    );
    return id;
  }

  countAdmins() {
    return Number(this.statements.countAdmins.get().n);
  }

  existsNickname(nickname) {
    const row = this.statements.existsNickname.get(nickname);
    return row !== null && row !== undefined;
  }

  findByNickname(nickname) {
    return toDomain(this.statements.byNickname.get(nickname));
  }

  findByUid(uid) {
    return toDomain(this.statements.byUid.get(uid));
  }

  updateIdentity({ uid, privkeyEnc, recoveryHash, updatedAt }) {
    this.statements.updateIdentity.run(
      privkeyEnc.dataHex,
      privkeyEnc.saltHex,
      privkeyEnc.nonceHex,
      recoveryHash,
      updatedAt,
      uid,
    );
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
    return this.statements.listAll.all().map((row) => ({
      uid: row.uid,
      nickname: row.nickname,
      email: row.email || null,
      isAdmin: !!row.is_admin,
      purgeAt: row.purge_at || null,
      createdAt: row.created_at,
    }));
  }
}
