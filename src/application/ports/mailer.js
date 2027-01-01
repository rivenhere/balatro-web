/** Port: optional outbound email notification for ticket replies (SMTP settings from the DB). */
export class Mailer {
  /** True when SMTP host and sender are configured in the database settings. */
  isConfigured() {
    return false;
  }

  /** Send a plain-text notification; throws on transport errors. */
  async send(_message) {
    throw new Error('Mailer.send is not implemented');
  }
}
