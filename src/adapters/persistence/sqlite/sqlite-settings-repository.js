import { SettingsRepository } from '../../../application/ports/settings-repository.js';
import { SETTING_DEFAULTS } from '../../../domain/settings.js';

/** SQLite implementation of the SettingsRepository port. */
export class SqliteSettingsRepository extends SettingsRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      all: db.prepare('SELECT key, value FROM settings'),
      byKey: db.prepare('SELECT value FROM settings WHERE key = ?'),
      upsert: db.prepare(
        'INSERT INTO settings(key, value, updated_at) VALUES(?, ?, ?) '
        + 'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      ),
    };
  }

  getAll() {
    const rows = { ...SETTING_DEFAULTS };
    for (const { key, value } of this.statements.all.all()) {
      if (Object.prototype.hasOwnProperty.call(SETTING_DEFAULTS, key)) rows[key] = value;
    }
    return rows;
  }

  get(key) {
    const row = this.statements.byKey.get(key);
    return row ? row.value : (SETTING_DEFAULTS[key] ?? null);
  }

  set(key, value, nowIso) {
    this.statements.upsert.run(key, value, nowIso);
  }
}
