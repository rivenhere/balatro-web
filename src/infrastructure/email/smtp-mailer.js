import nodemailer from 'nodemailer';

import { Mailer } from '../../application/ports/mailer.js';

/**
 * SMTP mailer driven entirely by the database `settings` table (no environment variables).
 * Transport is created per message so settings edits take effect immediately.
 */
export function createSmtpMailer({ settings }) {
  function transportConfig() {
    const rows = settings.getAll();
    const host = rows.smtp_host;
    if (!host) return null;
    const user = rows.smtp_user;
    return {
      host,
      port: Number(rows.smtp_port),
      secure: rows.smtp_secure === '1',
      auth: user ? { user, pass: rows.smtp_pass } : undefined,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 8000,
      from: rows.smtp_from || user,
    };
  }

  return new class DatabaseConfiguredMailer extends Mailer {
    isConfigured() {
      return transportConfig() !== null;
    }

    async send({ to, subject, text }) {
      const cfg = transportConfig();
      if (cfg === null) return false;
      const transport = nodemailer.createTransport(cfg);
      await transport.sendMail({ from: cfg.from, to, subject, text });
      return true;
    }
  }();
}
