import { ValidationError } from './errors.js';
import { cleanText } from './text.js';

/**
 * All tunable business settings live in the SQLite `settings` table, editable from the admin panel.
 * Values are normalized here (pure domain) before persistence.
 */
export const SETTING_DEFAULTS = Object.freeze({
  reg_mode: 'open',
  delete_grace_days: 7,
  rename_cooldown_days: 7,
  online_api_base: 'https://balatro.025060.xyz',
  ticket_email_enabled: 0,
  smtp_host: '',
  smtp_port: 587,
  smtp_secure: 0,
  smtp_user: '',
  smtp_pass: '',
  smtp_from: '',
});

export const SETTING_KEYS = Object.freeze(Object.keys(SETTING_DEFAULTS));

function asFlag(value) {
  if (value === true || value === 1 || value === '1' || value === 'true') return '1';
  if (value === false || value === 0 || value === '0' || value === 'false' || value === '' || value === null || value === undefined) return '0';
  throw new ValidationError('invalid boolean setting', 'invalid setting');
}

function asInt(value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ValidationError('invalid number setting', 'invalid setting');
  }
  return String(n);
}

/** Normalize one setting value to its stored string form; throws ValidationError on bad input. */
export function normalizeSetting(key, raw) {
  switch (key) {
    case 'reg_mode': {
      const mode = cleanText(raw, 16);
      if (mode !== 'open' && mode !== 'invite') throw new ValidationError('invalid reg mode', 'invalid setting');
      return mode;
    }
    case 'delete_grace_days':
      return asInt(raw, 1, 365);
    case 'rename_cooldown_days':
      return asInt(raw, 0, 365);
    case 'online_api_base': {
      const text = cleanText(raw, 200).replace(/\/+$/, '');
      if (text === '') return '';
      let parsed;
      try {
        parsed = new URL(text);
      } catch {
        throw new ValidationError('invalid online api base', 'invalid setting');
      }
      if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
        throw new ValidationError('invalid online api base', 'invalid setting');
      }
      if (parsed.search || parsed.hash) throw new ValidationError('invalid online api base', 'invalid setting');
      return text;
    }
    case 'ticket_email_enabled':
    case 'smtp_secure':
      return asFlag(raw);
    case 'smtp_port':
      return asInt(raw, 1, 65535);
    case 'smtp_host':
      return cleanText(raw, 200);
    case 'smtp_user':
      return cleanText(raw, 200);
    case 'smtp_pass':
      // Keep the raw value (may contain punctuation); bounded length
      if (raw === null || raw === undefined) return '';
      if (typeof raw !== 'string' || raw.length > 300) throw new ValidationError('invalid smtp password', 'invalid setting');
      return raw;
    case 'smtp_from': {
      const text = cleanText(raw, 200);
      if (text !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
        throw new ValidationError('invalid smtp from', 'invalid setting');
      }
      return text;
    }
    default:
      throw new ValidationError('unknown setting', 'invalid setting');
  }
}

/** Convert stored rows into the public admin-facing view (never exposes smtp_pass itself). */
export function settingsView(rows) {
  const get = (key) => rows[key] ?? String(SETTING_DEFAULTS[key]);
  return {
    reg_mode: get('reg_mode'),
    delete_grace_days: Number(get('delete_grace_days')),
    rename_cooldown_days: Number(get('rename_cooldown_days')),
    online_api_base: get('online_api_base'),
    ticket_email_enabled: get('ticket_email_enabled') === '1',
    smtp_host: get('smtp_host'),
    smtp_port: Number(get('smtp_port')),
    smtp_secure: get('smtp_secure') === '1',
    smtp_user: get('smtp_user'),
    smtp_pass_set: get('smtp_pass') !== '',
    smtp_from: get('smtp_from'),
  };
}

/** Public subset exposed to players (no SMTP credentials). */
export function publicSettingsView(rows) {
  const view = settingsView(rows);
  return {
    reg_mode: view.reg_mode,
    delete_grace_days: view.delete_grace_days,
    rename_cooldown_days: view.rename_cooldown_days,
    ticket_email_enabled: view.ticket_email_enabled,
    smtp_configured: view.smtp_host !== '' && view.smtp_from !== '',
  };
}
