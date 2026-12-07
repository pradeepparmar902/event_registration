/**
 * Built-in WhatsApp Baileys Service for event-checkin-app.
 * Stores session files outside OneDrive (~/.myevent-wa-sessions by default,
 * or WA_SESSIONS_DIR env var on cloud servers) so Windows/OneDrive file locks
 * never stall QR generation.
 */

const {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
} = require('@whiskeysockets/baileys');
const qrcode = require('qrcode');
const path = require('path');
const fs = require('fs');
const os = require('os');
const EventEmitter = require('events');
const pino = require('pino');

class WhatsAppBaileysService extends EventEmitter {
  constructor(options = {}) {
    super();
    const candidates = [
      options.sessionsDir,
      process.env.WA_SESSIONS_DIR,
      path.join(os.homedir(), '.myevent-wa-sessions'),
      path.join(os.tmpdir(), 'myevent-wa-sessions'),
      path.join(__dirname, '..', '..', 'data', 'wa-sessions'),
    ].filter(Boolean);

    this.sessionsDir = candidates[candidates.length - 1];
    for (const dir of candidates) {
      try {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        this.sessionsDir = dir;
        break;
      } catch (e) {
        // Try next writable directory
      }
    }
    this.sessions = new Map();
  }

  sanitizeSessionId(sessionId = 'default') {
    const clean = String(sessionId || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    return clean || 'default';
  }

  formatJid(to) {
    if (!to) throw new Error('Recipient number is required');
    let cleaned = String(to).trim();
    if (cleaned.endsWith('@s.whatsapp.net') || cleaned.endsWith('@g.us')) {
      return cleaned;
    }
    cleaned = cleaned.replace(/[^0-9]/g, '');
    return `${cleaned}@s.whatsapp.net`;
  }

  getStatus(sessionId = 'default') {
    const id = this.sanitizeSessionId(sessionId);
    const s = this.sessions.get(id);
    return s ? s.status : 'disconnected';
  }

  getUser(sessionId = 'default') {
    const id = this.sanitizeSessionId(sessionId);
    const s = this.sessions.get(id);
    return s && s.sock && s.sock.user ? s.sock.user : null;
  }

  getQrCode(sessionId = 'default') {
    const id = this.sanitizeSessionId(sessionId);
    const s = this.sessions.get(id);
    return s ? s.qrDataUrl : null;
  }

  getAllSessions() {
    const list = [];
    for (const [id, s] of this.sessions.entries()) {
      const user = s.sock?.user || null;
      const phone = user ? (user.id || '').split(':')[0].split('@')[0] : null;
      list.push({ sessionId: id, status: s.status, phone, user });
    }
    return list;
  }

  async startSession(sessionId = 'default', options = {}) {
    const id = this.sanitizeSessionId(sessionId);
    const fresh = !!options.fresh;
    const existing = this.sessions.get(id);

    if (fresh) {
      await this.disconnectSession(id);
    } else if (existing && (existing.status === 'connected' || existing.status === 'connecting' || existing.status === 'qr')) {
      return existing;
    }

    if (existing?.reconnectTimer) {
      clearTimeout(existing.reconnectTimer);
      existing.reconnectTimer = null;
    }

    if (existing?.sock) {
      try {
        existing.sock.ev.removeAllListeners('connection.update');
        existing.sock.end();
      } catch (e) {}
    }

    const session = {
      sessionId: id,
      sock: null,
      status: 'connecting',
      qrDataUrl: null,
      reconnectAttempts: 0,
      reconnectTimer: null,
    };
    this.sessions.set(id, session);
    this.emit('status', { sessionId: id, status: 'connecting' });

    const sessionFolder = path.join(this.sessionsDir, id);
    console.log(`[WhatsApp ${id}] Loading auth state from ${sessionFolder}...`);
    const { state, saveCreds } = await useMultiFileAuthState(sessionFolder);

    let version = [2, 3000, 1015901307];
    try {
      const latest = await fetchLatestBaileysVersion();
      if (latest && latest.version) version = latest.version;
    } catch (verErr) {
      console.warn(`[WhatsApp ${id}] Could not fetch latest WA version, using fallback:`, verErr.message);
    }
    console.log(`[WhatsApp ${id}] Connecting with WA Web v${version.join('.')}...`);

    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })),
      },
      printQRInTerminal: false,
      logger: pino({ level: 'silent' }),
      browser: ['Trainer Studio WhatsApp', 'Chrome', '11.0'],
      syncFullHistory: false,
      markOnlineOnConnect: false,
    });

    session.sock = sock;
    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          console.log(`[WhatsApp ${id}] QR code generated! Waiting for scan...`);
          const dataUrl = await qrcode.toDataURL(qr);
          session.status = 'qr';
          session.qrDataUrl = dataUrl;
          this.emit('qr', { sessionId: id, qrDataUrl: dataUrl, rawQr: qr });
          this.emit('status', { sessionId: id, status: 'qr' });
        } catch (err) {
          console.error(`[WhatsApp ${id}] Error generating QR code:`, err);
        }
      }

      if (connection === 'open') {
        session.status = 'connected';
        session.qrDataUrl = null;
        session.reconnectAttempts = 0;
        const user = sock.user;
        const phone = user ? (user.id || '').split(':')[0].split('@')[0] : 'unknown';
        console.log(`[WhatsApp ${id}] Connected! Phone: ${phone}`);
        this.emit('status', { sessionId: id, status: 'connected', user, phone });
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        session.status = 'disconnected';
        session.qrDataUrl = null;

        console.log(`[WhatsApp ${id}] Connection closed (code: ${statusCode}). Reconnect: ${shouldReconnect}`);
        this.emit('status', { sessionId: id, status: 'disconnected', code: statusCode });

        if (session.reconnectTimer) {
          clearTimeout(session.reconnectTimer);
          session.reconnectTimer = null;
        }

        if (shouldReconnect) {
          session.reconnectTimer = setTimeout(() => {
            session.reconnectTimer = null;
            this.startSession(id).catch(err => {
              console.error(`[WhatsApp ${id}] Reconnect failed:`, err.message);
            });
          }, 5000);
        } else {
          this.sessions.delete(id);
          this._removeSessionFolder(sessionFolder);
        }
      }
    });

    sock.ev.on('messages.upsert', ({ messages }) => {
      for (const m of messages) {
        if (!m.message || m.key.fromMe) continue;
        const sender = m.key.remoteJid;
        const body =
          m.message.conversation ||
          m.message.extendedTextMessage?.text ||
          m.message.imageMessage?.caption ||
          '';
        this.emit('message', {
          sessionId: id,
          sender,
          body,
          rawMessage: m,
          timestamp: m.messageTimestamp,
        });
      }
    });

    return session;
  }

  async sendMessage(sessionId = 'default', to, text) {
    const id = this.sanitizeSessionId(sessionId);
    const session = this.sessions.get(id);
    if (!session || session.status !== 'connected' || !session.sock) {
      throw new Error(`WhatsApp is not connected for session "${id}". Please scan the QR code first.`);
    }
    if (!text || String(text).trim() === '') {
      throw new Error('Message text cannot be empty.');
    }
    const jid = this.formatJid(to);
    const result = await session.sock.sendMessage(jid, { text: String(text) });
    return {
      ok: true,
      to: jid,
      messageId: result?.key?.id,
      timestamp: result?.messageTimestamp,
    };
  }

  async sendMedia(sessionId = 'default', to, media) {
    const id = this.sanitizeSessionId(sessionId);
    const session = this.sessions.get(id);
    if (!session || session.status !== 'connected' || !session.sock) {
      throw new Error(`WhatsApp is not connected for session "${id}".`);
    }
    const jid = this.formatJid(to);
    const result = await session.sock.sendMessage(jid, media);
    return {
      ok: true,
      to: jid,
      messageId: result?.key?.id,
    };
  }

  _removeSessionFolder(sessionFolder) {
    try {
      if (fs.existsSync(sessionFolder)) {
        const trashFolder = `${sessionFolder}_old_${Date.now()}`;
        fs.renameSync(sessionFolder, trashFolder);
        fs.rm(trashFolder, { recursive: true, force: true }, () => {});
      }
    } catch (e) {
      try { fs.rmSync(sessionFolder, { recursive: true, force: true }); } catch (_) {}
    }
  }

  async disconnectSession(sessionId = 'default') {
    const id = this.sanitizeSessionId(sessionId);
    const session = this.sessions.get(id);
    if (session) {
      if (session.reconnectTimer) {
        clearTimeout(session.reconnectTimer);
        session.reconnectTimer = null;
      }
      if (session.sock) {
        try { session.sock.ev.removeAllListeners('connection.update'); } catch (e) {}
        try { await session.sock.logout(); } catch (e) {}
        try { session.sock.end(); } catch (e) {}
      }
      this.sessions.delete(id);
    }
    const sessionFolder = path.join(this.sessionsDir, id);
    this._removeSessionFolder(sessionFolder);
    this.emit('status', { sessionId: id, status: 'disconnected' });
    return { ok: true, sessionId: id };
  }
}

module.exports = new WhatsAppBaileysService();
