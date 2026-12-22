/**
 * Branded sign-in emails. Every message has a plain-text part (read by the outbox and simple mail apps)
 * and an HTML part built from inline styles that common mail apps display reliably.
 */

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] || 'there'

function layout({ preheader, heading, paragraphs, code, codeLabel, steps = [], button, footnote }) {
  const paragraphHtml = paragraphs.map((text) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#33405c;">${text}</p>`).join('')
  const codeHtml = code
    ? `<div style="margin:22px 0;text-align:center;">
        <div style="font-size:11px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#6b7590;margin-bottom:8px;">${escapeHtml(codeLabel)}</div>
        <div style="display:inline-block;padding:14px 22px;border-radius:14px;background:#eef4fd;border:1px solid #c9dcf5;font-family:'Courier New',Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:.22em;color:#13213a;">${escapeHtml(code)}</div>
      </div>`
    : ''
  const stepsHtml = steps.length
    ? `<ol style="margin:0 0 16px;padding-left:20px;font-size:15px;line-height:1.6;color:#33405c;">${steps.map((step) => `<li style="margin-bottom:4px;">${step}</li>`).join('')}</ol>`
    : ''
  const buttonHtml = button
    ? `<div style="margin:8px 0 20px;"><a href="${escapeHtml(button.href)}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#8db9f0;color:#13213a;font-weight:700;font-size:14px;text-decoration:none;">${escapeHtml(button.label)}</a></div>`
    : ''
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:#f2f1fa;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <span style="display:none!important;opacity:0;color:transparent;max-height:0;overflow:hidden;">${escapeHtml(preheader)}</span>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f1fa;padding:28px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
        <tr><td style="padding:0 6px 14px;">
          <span style="font-size:18px;font-weight:800;letter-spacing:.2em;color:#13213a;">SENTRA<span style="color:#2f659d;">VA</span></span>
          <span style="display:block;margin-top:3px;font-size:10px;font-weight:700;letter-spacing:.22em;text-transform:uppercase;color:#6b7590;">Construction Safety &amp; EHS</span>
        </td></tr>
        <tr><td style="background:#ffffff;border:1px solid #dad6ec;border-radius:18px;padding:28px 26px;">
          <div style="height:4px;width:56px;border-radius:4px;background:linear-gradient(90deg,#8db9f0,#f5b69e);background-color:#8db9f0;margin-bottom:18px;"></div>
          <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:#1f2438;">${escapeHtml(heading)}</h1>
          ${paragraphHtml}${codeHtml}${stepsHtml}${buttonHtml}
          ${footnote ? `<p style="margin:18px 0 0;padding-top:14px;border-top:1px solid #e8e5f3;font-size:13px;line-height:1.5;color:#6b7590;">${footnote}</p>` : ''}
        </td></tr>
        <tr><td style="padding:14px 6px 0;font-size:11px;line-height:1.5;color:#7d86a0;">Sent by SENTRAVA for your construction site. Please do not reply to this email.</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`
}

function text(lines) {
  return `${lines.filter((line) => line !== null && line !== undefined).join('\n')}\n\n— SENTRAVA · Construction Safety & EHS\n`
}

export function resetCodeEmail({ name, code, minutes }) {
  return {
    kind: 'reset-code',
    subject: 'Reset your SENTRAVA password',
    text: text([
      `Hi ${firstName(name)},`,
      '',
      'Use this code to reset your SENTRAVA password:',
      '',
      `    ${code}`,
      '',
      `The code works once, for ${minutes} minutes.`,
      'If you did not ask for this, you can ignore this email. Your password stays the same.',
    ]),
    html: layout({
      preheader: `Your reset code works for ${minutes} minutes.`,
      heading: 'Reset your password',
      paragraphs: [`Hi ${escapeHtml(firstName(name))},`, 'Enter this code on the SENTRAVA sign-in page to choose a new password.'],
      code, codeLabel: 'Your reset code',
      footnote: `The code works once, for ${minutes} minutes. If you did not ask for this, you can ignore this email: your password stays the same.`,
    }),
  }
}

export function activationCodeEmail({ name, code, minutes }) {
  return {
    kind: 'email-check',
    subject: 'Confirm your email for SENTRAVA',
    text: text([
      `Hi ${firstName(name)},`,
      '',
      'Enter this code to confirm your email and finish setting up your SENTRAVA account:',
      '',
      `    ${code}`,
      '',
      `The code works once, for ${minutes} minutes.`,
      'If you did not try to set up an account, you can ignore this email.',
    ]),
    html: layout({
      preheader: `Your email code works for ${minutes} minutes.`,
      heading: 'Confirm your email',
      paragraphs: [`Hi ${escapeHtml(firstName(name))},`, 'Enter this code to confirm your email and finish setting up your SENTRAVA account.'],
      code, codeLabel: 'Your email code',
      footnote: `The code works once, for ${minutes} minutes. If you did not try to set up an account, you can ignore this email.`,
    }),
  }
}

export function accessCodeEmail({ name, code, accessLabel, projectNames, expiresOn, appUrl, invitedBy }) {
  const projects = projectNames.length ? projectNames.join(', ') : 'all projects'
  const link = appUrl ? `${appUrl}/#activate=${encodeURIComponent(code)}` : ''
  return {
    kind: 'access-code',
    subject: 'Your SENTRAVA access code',
    text: text([
      `Hi ${firstName(name)},`,
      '',
      `${invitedBy || 'Your site administrator'} has given you access to SENTRAVA as ${accessLabel} for ${projects}.`,
      '',
      'Your access code:',
      '',
      `    ${code}`,
      '',
      'How to start:',
      `1. Open ${link || 'the SENTRAVA sign-in page'}`,
      '2. Choose "First time here? Activate your account".',
      '3. Enter the access code and your email, then pick a username and password.',
      '',
      `The code works once and expires on ${expiresOn}.`,
    ]),
    html: layout({
      preheader: `Your access code for SENTRAVA expires on ${expiresOn}.`,
      heading: 'You are invited to SENTRAVA',
      paragraphs: [
        `Hi ${escapeHtml(firstName(name))},`,
        `${escapeHtml(invitedBy || 'Your site administrator')} has given you access to SENTRAVA as <strong>${escapeHtml(accessLabel)}</strong> for ${escapeHtml(projects)}.`,
      ],
      code, codeLabel: 'Your access code',
      steps: [
        `Open ${link ? `<a href="${escapeHtml(link)}" style="color:#2f659d;">the SENTRAVA sign-in page</a>` : 'the SENTRAVA sign-in page'}.`,
        'Choose <strong>First time here? Activate your account</strong>.',
        'Enter the access code and your email, then pick a username and password.',
      ],
      button: link ? { href: link, label: 'Activate my account' } : null,
      footnote: `The code works once and expires on ${escapeHtml(expiresOn)}. Keep it private: anyone with the code can use it.`,
    }),
  }
}

export function passwordChangedEmail({ name, username }) {
  return {
    kind: 'password-changed',
    subject: 'Your SENTRAVA password was changed',
    text: text([
      `Hi ${firstName(name)},`,
      '',
      `The password for your SENTRAVA account (${username}) was just changed, and you were signed out on other devices.`,
      'If this was you, there is nothing else to do.',
      'If it was not you, tell your site administrator straight away.',
    ]),
    html: layout({
      preheader: 'Your password was changed.',
      heading: 'Your password was changed',
      paragraphs: [
        `Hi ${escapeHtml(firstName(name))},`,
        `The password for your SENTRAVA account (<strong>${escapeHtml(username)}</strong>) was just changed, and you were signed out on other devices.`,
        'If this was you, there is nothing else to do.',
      ],
      footnote: 'If it was not you, tell your site administrator straight away.',
    }),
  }
}
