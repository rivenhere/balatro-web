import { ValidationError } from '../../domain/errors.js';
import { cleanText } from '../../domain/text.js';
import { normalizeResetCode } from './reset-password.js';

const CODE_TTL_MS = 15 * 60_000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Use case: email a one-time password-reset code when SMTP is configured.
 * Always answers { ok: true } for a valid email so the endpoint never reveals whether an
 * address is bound to an account (the code is delivered out of band).
 */
export async function requestPasswordReset({ input, now, users, mailer, resets, identity, logger }) {
  if (!mailer.isConfigured()) {
    throw new ValidationError('smtp not configured', 'smtp not configured');
  }
  const email = cleanText(input?.email, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new ValidationError('invalid email', 'invalid email');

  const user = users.findByEmail(email);
  if (user) {
    const code = identity.createResetCode();
    const expiresAt = new Date(Date.parse(now) + CODE_TTL_MS).toISOString();
    resets.create({ codeHash: identity.hashToken(normalizeResetCode(code)), uid: user.uid, expiresAt, createdAt: now });
    try {
      await mailer.send({
        to: email,
        subject: 'Balatro password reset code / 密码重置验证码',
        text: `Your password reset code is: ${code}\nIt expires in 15 minutes. If you did not request this, ignore this email.\n\n`
          + `您的密码重置验证码：${code}\n15 分钟内有效。若非本人操作请忽略此邮件。`,
      });
    } catch (error) {
      resets.deleteByUid(user.uid);
      logger?.error(`password reset email failed: ${error.message}`);
      throw new ValidationError('mail delivery failed', 'mail delivery failed');
    }
  }
  return { ok: true };
}
