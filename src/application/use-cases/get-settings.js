import { settingsView } from '../../domain/settings.js';

/** Use case: read all settings for the admin panel (SMTP password is masked as smtp_pass_set). */
export async function getSettings({ settings }) {
  return { ok: true, settings: settingsView(settings.getAll()) };
}
