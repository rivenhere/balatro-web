/** Port: persistent application settings (SQLite `settings` table). Values are normalized strings. */
export class SettingsRepository {
  /** All stored rows as { [key]: string } (defaults filled in by the adapter). */
  getAll() {
    throw new Error('SettingsRepository.getAll is not implemented');
  }

  /** One normalized string value, or the domain default when unset. */
  get(_key) {
    throw new Error('SettingsRepository.get is not implemented');
  }
  /** Persist one normalized value. */
  set(_key, _value, _nowIso) {
    throw new Error('SettingsRepository.set is not implemented');
  }
}
