import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

let transporter = null;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function hasSmtpCredentials() {
  return Boolean(env.SMTP_USER && env.SMTP_PASS);
}

function getTransporter() {
  if (!transporter) {
    const port = Number(env.SMTP_PORT || 465);
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST || 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

function getSeverityBadgeStyle(severity) {
  const normalized = String(severity || 'WARNING').toUpperCase();
  if (normalized === 'CRITICAL') {
    return {
      bg: '#4c0519',
      border: '#f43f5e',
      text: '#fda4af',
    };
  }
  if (normalized === 'WARNING' || normalized === 'HIGH') {
    return {
      bg: '#451a03',
      border: '#f59e0b',
      text: '#fcd34d',
    };
  }
  return {
    bg: '#082f49',
    border: '#38bdf8',
    text: '#7dd3fc',
  };
}

/**
 * Sends a deduplicated dark-themed incident paging email to eligible company
 * `ADMIN` and `RESPONDER` recipients via `nodemailer`.
 * Falls back safely to structured dry-run logging if SMTP credentials are absent.
 */
export async function sendIncidentEmail({
  eventType,
  recipients,
  incident,
  serviceName,
  initialMessage,
  aiDiagnosis,
  timestampIso,
}) {
  if (!Array.isArray(recipients) || recipients.length === 0) {
    return { sent: false, dryRun: false, skipped: true, reason: 'NO_ELIGIBLE_RECIPIENTS' };
  }

  const baseUrl = (env.APP_BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
  const warRoomUrl = `${baseUrl}/incidents/${incident.id}`;
  const severity = String(incident.severity || 'WARNING').toUpperCase();
  const safeUtcTime = timestampIso || new Date().toISOString();

  const subject =
    eventType === 'CRITICAL_AI_DIAGNOSIS'
      ? `[AegisOps CRITICAL AI Diagnosis] ${serviceName}: ${incident.title}`
      : `[AegisOps ${severity}] ${serviceName}: ${incident.title}`;

  const recipientEmails = recipients.map((r) => r.email).filter(Boolean);
  const snippet = String(initialMessage || incident.title || '').slice(0, 500);

  const plainLines = [
    `AegisOps Incident Alert (${eventType})`,
    `Severity : ${severity}`,
    `Service  : ${serviceName}`,
    `Incident : ${incident.title}`,
    `Time UTC : ${safeUtcTime}`,
    snippet ? `Error    : ${snippet}` : '',
    aiDiagnosis?.rootCause ? `\nAI Root Cause (${aiDiagnosis.confidence ?? '?'}%): ${aiDiagnosis.rootCause}` : '',
    aiDiagnosis?.recommendedAction ? `Suggested Action: ${aiDiagnosis.recommendedAction}` : '',
    `\nOpen Incident War Room: ${warRoomUrl}`,
  ].filter(Boolean);

  if (!hasSmtpCredentials()) {
    logger.info('worker:email', 'SMTP credentials not configured; dry-run email logged', {
      eventType,
      incidentId: incident.id,
      subject,
      recipients: recipientEmails,
      serviceName,
      severity,
      hasAiDiagnosis: Boolean(aiDiagnosis?.rootCause),
      warRoomUrl,
    });
    return {
      sent: false,
      dryRun: true,
      recipientCount: recipientEmails.length,
      recipients: recipientEmails,
      subject,
      warRoomUrl,
    };
  }

  const badge = getSeverityBadgeStyle(severity);
  const diagnosisHtml = aiDiagnosis?.rootCause
    ? `
      <div style="margin-top:16px;padding:14px 16px;border-radius:10px;background:#1e1b4b;border:1px solid #6366f1;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#c4b5fd;margin-bottom:6px;">
          AI SRE Root-Cause Diagnosis (${escapeHtml(aiDiagnosis.confidence ?? '?')}% Confidence)
        </div>
        <div style="font-size:13px;line-height:1.5;color:#eef2ff;margin-bottom:8px;">
          <strong>Root Cause:</strong> ${escapeHtml(aiDiagnosis.rootCause)}
        </div>
        ${
          aiDiagnosis.recommendedAction
            ? `<div style="font-size:13px;line-height:1.5;color:#d1fae5;"><strong>Recommended Fix:</strong> ${escapeHtml(aiDiagnosis.recommendedAction)}</div>`
            : ''
        }
      </div>
    `
    : '';

  const html = `
    <div style="background:#020617;padding:28px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#e2e8f0;">
      <div style="max-width:600px;margin:0 auto;background:#0f172a;border:1px solid #1e293b;border-radius:14px;padding:24px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
          <span style="display:inline-block;padding:4px 10px;border-radius:6px;font-size:11px;font-weight:700;background:${badge.bg};border:1px solid ${badge.border};color:${badge.text};">
            ${escapeHtml(severity)}
          </span>
          <span style="font-size:12px;color:#94a3b8;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">
            ${escapeHtml(serviceName)}
          </span>
        </div>

        <h2 style="margin:0 0 8px 0;font-size:18px;line-height:1.35;color:#f8fafc;">
          ${escapeHtml(incident.title)}
        </h2>
        <p style="margin:0 0 16px 0;font-size:12px;color:#94a3b8;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">
          Event: ${escapeHtml(eventType)} &bull; Detected UTC: ${escapeHtml(safeUtcTime)}
        </p>

        ${
          snippet
            ? `<div style="padding:12px 14px;border-radius:8px;background:#020617;border:1px solid #1e293b;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.5;color:#fda4af;white-space:pre-wrap;">${escapeHtml(snippet)}</div>`
            : ''
        }

        ${diagnosisHtml}

        <div style="margin-top:22px;">
          <a href="${escapeHtml(warRoomUrl)}"
             style="display:inline-block;padding:11px 18px;border-radius:8px;background:#10b981;color:#020617;font-size:13px;font-weight:700;text-decoration:none;">
            Open Incident War Room &rarr;
          </a>
        </div>

        <p style="margin:20px 0 0 0;font-size:11px;color:#64748b;">
          Sent to ADMIN and RESPONDER teammates with Email Paging Alerts enabled. Manage your preference under AegisOps Settings.
        </p>
      </div>
    </div>
  `;

  const info = await getTransporter().sendMail({
    from: env.EMAIL_FROM || 'AegisOps Alerts <noreply@aegisops.local>',
    to: recipientEmails.join(', '),
    subject,
    text: plainLines.join('\n'),
    html,
  });

  logger.info('worker:email', 'Incident alert email sent', {
    eventType,
    incidentId: incident.id,
    messageId: info.messageId,
    recipientCount: recipientEmails.length,
    recipients: recipientEmails,
  });

  return {
    sent: true,
    dryRun: false,
    messageId: info.messageId,
    recipientCount: recipientEmails.length,
    recipients: recipientEmails,
    subject,
  };
}
