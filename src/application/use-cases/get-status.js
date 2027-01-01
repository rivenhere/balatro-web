export async function getStatus({
  version,
  regMode = 'open',
  account = null,
  graceDays = 7,
  renameCooldownDays = 7,
  onlineBoardEnabled = true,
  ticketEmailEnabled = false,
  smtpConfigured = false,
}) {
  return {
    ok: true,
    local: true,
    version,
    save: true,
    reg_mode: regMode,
    delete_grace_days: graceDays,
    rename_cooldown_days: renameCooldownDays,
    online_board_enabled: onlineBoardEnabled,
    ticket_email_enabled: ticketEmailEnabled,
    smtp_configured: smtpConfigured,
    account,
  };
}
