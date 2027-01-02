import { PasswordResetRepository } from '../../../application/ports/password-reset-repository.js';

const COLUMNS = 'code_hash, uid, expires_at, attempts, created_at';

function toDomain(row) {
  if (!row) return null;
  return {
    codeHash: row.code_hash,
    uid: row.uid,
    expiresAt: row.expires_at,
    attempts: row.attempts,
    createdAt: row.created_at,
  };
}

/** SQLite implementation of the PasswordResetRepository port. */
export class SqlitePasswordResetRepository extends PasswordResetRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      insert: db.prepare(`INSERT INTO password_resets(${COLUMNS}) VALUES(?,?,?,0,?)`),
      byUid: db.prepare(`SELECT ${COLUMNS} FROM password_resets WHERE uid = ?`),
      bump: db.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE code_hash = ?'),
      deleteByUid: db.prepare('DELETE FROM password_resets WHERE uid = ?'),
      deleteByHash: db.prepare('DELETE FROM password_resets WHERE code_hash = ?'),
    };
  }

  create({ codeHash, uid, expiresAt, createdAt }) {
    this.db.transaction(() => {
      this.statements.deleteByUid.run(uid);
      this.statements.insert.run(codeHash, uid, expiresAt, createdAt);
    });
  }

  findByUid(uid) {
    return toDomain(this.statements.byUid.get(uid));
  }

  bumpAttempts(codeHash) {
    this.statements.bump.run(codeHash);
  }

  deleteByUid(uid) {
    this.statements.deleteByUid.run(uid);
  }

  deleteByCodeHash(codeHash) {
    this.statements.deleteByHash.run(codeHash);
  }
}
