import { normalizeSetting, settingsView } from '../../domain/settings.js';

/**
 * Use case: apply a partial settings update from the admin panel.
 * An empty smtp_pass string means "keep the stored password" so the masked form never clears it.
 */
export async function updateSettings({ input, now, settings }) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('invalid settings patch');
  }
  const changes = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'smtp_pass' && (value === '' || value === undefined)) continue;
    changes[key] = normalizeSetting(key, value);
  }
  const dbSettings = settings.getAll();
  for (const [key, value] of Object.entries(changes)) {
    settings.set(key, value, now);
    dbSettings[key] = value;
  }
  return { ok: true, settings: settingsView(dbSettings) };
}
