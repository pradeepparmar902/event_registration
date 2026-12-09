/**
 * Built-in Email Service (Nodemailer SMTP) for event-checkin-app.
 * Stores per-trainer SMTP configuration outside OneDrive alongside WA sessions,
 * with environment-variable fallback (SMTP_HOST, SMTP_USER, SMTP_PASS, etc.).
 */

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const waService = require('./whatsappBaileys');

const PROVIDER_PRESETS = {
  gmail: { host: 'smtp.gmail.com', port: 465, secure: true },
  outlook: { host: 'smtp.office365.com', port: 587, secure: false },
  zoho: { host: 'smtp.zoho.com', port: 465, secure: true },
  yahoo: { host: 'smtp.mail.yahoo.com', port: 465, secure: true },
};

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Convert WhatsApp-style formatting (*bold*, _italic_, ~strike~) + URLs into clean HTML email body.
 */
function textToEmailHtml(text, bannerCid) {
  let html = escapeHtml(text || '');
  html = html.replace(/\*([^*]+)\*/g, '<strong>$1</strong>');
  html = html.replace(/_([^_]+)_/g, '<em>$1</em>');
  html = html.replace(/~([^~]+)~/g, '<s>$1</s>');
  html = html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" style="color:#059669;">$1</a>');
  html = html.replace(/\n/g, '<br>');
  const bannerHtml = bannerCid
    ? `<div style="margin-bottom:14px;"><img src="cid:${bannerCid}" alt="Header Banner" style="width:100%;max-width:600px;height:auto;border-radius:8px;display:block;"></div>`
    : '';
  return `<!DOCTYPE html><html><body style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1e293b;margin:0;padding:16px;max-width:620px;">${bannerHtml}${html}</body></html>`;
}

function buildBannerInlineAttachment(bannerSrc) {
  if (!bannerSrc || typeof bannerSrc !== 'string') return null;
  const src = bannerSrc.trim();
  const cid = 'trainer_header_banner';
  const dataMatch = src.match(/^data:([^;]+);base64,(.+)$/);
  if (dataMatch) {
    const mime = dataMatch[1] || 'image/jpeg';
    const ext = mime.includes('png') ? 'png' : 'jpg';
    return {
      cid,
      attachment: {
        filename: `header-banner.${ext}`,
        content: Buffer.from(dataMatch[2], 'base64'),
        contentType: mime,
        cid,
      },
    };
  }
  if (/^https?:\/\//i.test(src)) {
    return {
      cid,
      attachment: {
        filename: 'header-banner.jpg',
        path: src,
        cid,
      },
    };
  }
  return null;
}

function buildAttachmentFromMedia(media) {
  if (!media) return [];
  const list = [];
  const vidUrl = media.videoUrl && String(media.videoUrl).trim();
  const docUrl = media.documentUrl && String(media.documentUrl).trim();
  const imgUrl = media.imageUrl && String(media.imageUrl).trim();
  const src = vidUrl || docUrl || imgUrl;
  if (!src) return list;

  const dataMatch = src.match(/^data:([^;]+);base64,(.+)$/);
  if (dataMatch) {
    const mime = media.mimetype || dataMatch[1] || 'application/octet-stream';
    const ext = mime.includes('mp4') ? 'mp4' : (mime.includes('pdf') ? 'pdf' : (mime.includes('png') ? 'png' : (mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : 'bin')));
    list.push({
      filename: (media.fileName && String(media.fileName).trim()) || (vidUrl ? `video.${ext}` : (docUrl ? `document.${ext}` : `image.${ext}`)),
      content: Buffer.from(dataMatch[2], 'base64'),
      contentType: mime,
    });
  } else if (/^https?:\/\//i.test(src)) {
    const driveM = src.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) || src.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i);
    const finalUrl = driveM ? `https://drive.google.com/uc?export=download&id=${driveM[1]}` : src;
    list.push({
      filename: (media.fileName && String(media.fileName).trim()) || (vidUrl ? 'video.mp4' : (docUrl ? 'document.pdf' : 'image.jpg')),
      path: finalUrl,
    });
  }
  return list;
}

class EmailService {
  constructor() {
    this.configPath = path.join(waService.sessionsDir, 'email_configs.json');
    this.configs = {};
    this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.configPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        if (parsed && typeof parsed === 'object') this.configs = parsed;
      }
    } catch (e) {
      this.configs = {};
    }
  }

  _save() {
    try {
      fs.writeFileSync(this.configPath, JSON.stringify(this.configs, null, 2), 'utf8');
    } catch (e) {
      console.warn('[EmailService] Failed to save config:', e.message);
    }
  }

  _getEffectiveConfig(sessionId = 'default') {
    const sid = waService.sanitizeSessionId(sessionId);
    if (this.configs[sid] && this.configs[sid].user && this.configs[sid].pass) {
      return this.configs[sid];
    }
    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
      return {
        provider: 'env',
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || Number(process.env.SMTP_PORT) === 465,
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
        fromName: process.env.SMTP_FROM_NAME || 'Trainer Studio',
        fromEmail: process.env.SMTP_FROM || process.env.SMTP_USER,
      };
    }
    return null;
  }

  getStatus(sessionId = 'default') {
    const cfg = this._getEffectiveConfig(sessionId);
    if (!cfg) {
      return { configured: false, provider: null, fromEmail: null, fromName: null, host: null, port: null };
    }
    return {
      configured: true,
      provider: cfg.provider || 'custom',
      fromEmail: cfg.fromEmail || cfg.user,
      fromName: cfg.fromName || '',
      host: cfg.host,
      port: cfg.port,
      secure: !!cfg.secure,
    };
  }

  _createTransporter(cfg) {
    return nodemailer.createTransport({
      host: cfg.host,
      port: Number(cfg.port || 587),
      secure: !!cfg.secure,
      auth: { user: cfg.user, pass: cfg.pass },
    });
  }

  async saveConfig(sessionId = 'default', payload = {}) {
    const sid = waService.sanitizeSessionId(sessionId);
    const provider = String(payload.provider || 'gmail').toLowerCase();
    const preset = PROVIDER_PRESETS[provider] || {};

    const host = (payload.host || preset.host || '').trim();
    const port = Number(payload.port || preset.port || 587);
    const secure = typeof payload.secure === 'boolean' ? payload.secure : (preset.secure !== undefined ? preset.secure : port === 465);
    const user = String(payload.user || '').trim();
    const existing = this.configs[sid] || {};
    let pass = String(payload.pass || '').trim() || existing.pass || '';
    if (provider === 'gmail' && pass) {
      pass = pass.replace(/\s+/g, '');
    }
    const fromName = String(payload.fromName || '').trim();
    const fromEmail = String(payload.fromEmail || user).trim();

    if (!host || !user || !pass) {
      throw new Error('SMTP host, email/username, and password (or App Password) are required.');
    }

    const cfg = { provider, host, port, secure, user, pass, fromName, fromEmail };
    if (payload.verify !== false) {
      const transporter = this._createTransporter(cfg);
      await transporter.verify();
    }

    this.configs[sid] = cfg;
    this._save();
    return this.getStatus(sid);
  }

  clearConfig(sessionId = 'default') {
    const sid = waService.sanitizeSessionId(sessionId);
    delete this.configs[sid];
    this._save();
    return { ok: true };
  }

  async sendEmail(sessionId = 'default', { to, subject, text, html, media }) {
    const cfg = this._getEffectiveConfig(sessionId);
    if (!cfg) {
      throw new Error('Email SMTP is not configured yet. Click "⚙ Email SMTP" to connect Gmail/Outlook/SMTP.');
    }
    const cleanTo = String(to || '').trim();
    if (!cleanTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTo)) {
      throw new Error(`Invalid recipient email address: "${cleanTo || 'empty'}"`);
    }
    const transporter = this._createTransporter(cfg);
    const fromAddr = cfg.fromEmail || cfg.user;
    const fromHeader = cfg.fromName ? `"${cfg.fromName.replace(/"/g, '')}" <${fromAddr}>` : fromAddr;
    const attachments = buildAttachmentFromMedia(media);
    const bannerInfo = media && media.bannerImageUrl ? buildBannerInlineAttachment(media.bannerImageUrl) : null;
    if (bannerInfo) attachments.unshift(bannerInfo.attachment);
    const bodyText = String(text || '');
    const hasRichFormatting = !!bannerInfo || /(\*[^*]+\*|_[^_]+_|~[^~]+~|https?:\/\/)/i.test(bodyText);

    const mailOptions = {
      from: fromHeader,
      replyTo: fromAddr,
      to: cleanTo,
      subject: String(subject || 'Update from your Trainer').trim(),
      text: bodyText,
      ...(html ? { html } : (hasRichFormatting ? { html: textToEmailHtml(bodyText, bannerInfo ? bannerInfo.cid : null) } : {})),
      ...(attachments.length ? { attachments } : {}),
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(`[EmailService] Sent to ${cleanTo} | subject="${mailOptions.subject}" | response=${info.response}`);

    return { ok: true, to: cleanTo, messageId: info.messageId, response: info.response };
  }
}

module.exports = new EmailService();
