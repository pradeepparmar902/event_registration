/**
 * Persistent Server-Side WhatsApp Campaign Scheduler
 * Stores scheduled campaigns in JSON inside the writable sessions directory
 * and delivers them automatically at sendAt — even if the browser tab is closed.
 */

const fs = require('fs');
const path = require('path');
const { v4: uuid } = require('uuid');
const waService = require('./whatsappBaileys');

function resolveMediaSource(src) {
  if (!src || typeof src !== 'string') return null;
  const trimmed = src.trim();
  const dataMatch = trimmed.match(/^data:([^;]+);base64,(.+)$/);
  if (dataMatch) {
    return {
      source: Buffer.from(dataMatch[2], 'base64'),
      detectedMime: dataMatch[1],
    };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return { source: { url: trimmed }, detectedMime: null };
  }
  return null;
}

class WhatsAppScheduler {
  constructor() {
    this.filePath = path.join(waService.sessionsDir, 'scheduled_campaigns.json');
    this.jobs = [];
    this.activeJobIds = new Set();
    this._load();
    // Poll every 10 seconds for due campaigns
    this.timer = setInterval(() => this._tick(), 10000);
    if (this.timer.unref) this.timer.unref();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.jobs = parsed.map(j => {
            // If server crashed mid-send, mark as failed rather than duplicating sends
            if (j.status === 'sending') j.status = 'failed';
            return j;
          });
        }
      }
    } catch (e) {
      console.warn('[WhatsAppScheduler] Failed to load schedules:', e.message);
      this.jobs = [];
    }
  }

  _save() {
    try {
      // Keep last 100 jobs max
      if (this.jobs.length > 100) {
        this.jobs = this.jobs.slice(0, 100);
      }
      fs.writeFileSync(this.filePath, JSON.stringify(this.jobs, null, 2), 'utf8');
    } catch (e) {
      console.warn('[WhatsAppScheduler] Failed to persist schedules:', e.message);
    }
  }

  list(sessionId) {
    const sid = waService.sanitizeSessionId(sessionId || 'default');
    return this.jobs
      .filter(j => j.sessionId === sid)
      .map(j => ({
        ...j,
        // Avoid sending huge base64 data back on list polls
        media: j.media ? {
          hasImage: !!j.media.imageUrl,
          hasDocument: !!j.media.documentUrl,
          fileName: j.media.fileName || '',
        } : null,
      }));
  }

  create({ sessionId = 'default', subWsKey = '', sendAt, delayMinSec = 3, delayMaxSec = 7, snippet = '', recipients = [], media = null }) {
    const sid = waService.sanitizeSessionId(sessionId);
    const sendAtMs = Date.parse(sendAt);
    if (isNaN(sendAtMs)) {
      throw new Error('Invalid scheduled date/time.');
    }
    if (!Array.isArray(recipients) || !recipients.length) {
      throw new Error('At least one recipient is required.');
    }

    const minS = Math.max(1, Number(delayMinSec) || 3);
    const maxS = Math.max(minS, Number(delayMaxSec) || 7);

    const job = {
      id: 'sched_' + uuid().slice(0, 10),
      sessionId: sid,
      subWsKey: String(subWsKey || ''),
      createdAt: new Date().toISOString(),
      sendAt: new Date(sendAtMs).toISOString(),
      sendAtMs,
      delayMinSec: minS,
      delayMaxSec: maxS,
      snippet: String(snippet || '[Media attachment]').slice(0, 140),
      media: media || null,
      status: 'scheduled', // scheduled | sending | completed | failed | cancelled
      total: recipients.length,
      sent: 0,
      failed: 0,
      skipped: 0,
      error: '',
      completedAt: null,
      recipients: recipients.map(r => ({
        name: String(r.name || 'Participant'),
        phone: String(r.phone || ''),
        text: String(r.text || ''),
        status: 'pending',
        error: '',
      })),
    };

    this.jobs.unshift(job);
    this._save();
    // Trigger immediate check in case sendAt is right now
    setImmediate(() => this._tick());
    return job;
  }

  cancelOrDelete(id) {
    const idx = this.jobs.findIndex(j => j.id === id);
    if (idx === -1) return { ok: false, error: 'Schedule not found' };
    const job = this.jobs[idx];
    if (job.status === 'scheduled' || job.status === 'sending') {
      job.status = 'cancelled';
      job.completedAt = new Date().toISOString();
      this._save();
      return { ok: true, action: 'cancelled', id };
    }
    this.jobs.splice(idx, 1);
    this._save();
    return { ok: true, action: 'deleted', id };
  }

  _tick() {
    const now = Date.now();
    for (const job of this.jobs) {
      if (job.status === 'scheduled' && job.sendAtMs <= now && !this.activeJobIds.has(job.id)) {
        this._executeJob(job);
      }
    }
  }

  async _executeJob(job) {
    this.activeJobIds.add(job.id);
    job.status = 'sending';
    job.error = '';
    this._save();

    console.log(`[WhatsAppScheduler] Running scheduled campaign ${job.id} (${job.total} recipients) for session ${job.sessionId}`);

    try {
      // Auto-resume saved session if server restarted before scheduled time
      if (waService.getStatus(job.sessionId) !== 'connected') {
        const sessionFolder = path.join(waService.sessionsDir, job.sessionId);
        if (fs.existsSync(sessionFolder)) {
          console.log(`[WhatsAppScheduler] Auto-resuming saved WhatsApp session ${job.sessionId}...`);
          waService.startSession(job.sessionId).catch(() => {});
          for (let wait = 0; wait < 20; wait++) {
            if (waService.getStatus(job.sessionId) === 'connected') break;
            await new Promise(r => setTimeout(r, 1000));
          }
        }
      }

      const status = waService.getStatus(job.sessionId);
      if (status !== 'connected') {
        job.status = 'failed';
        job.error = 'WhatsApp was not connected at the scheduled time. Please connect via QR first.';
        job.completedAt = new Date().toISOString();
        this._save();
        this.activeJobIds.delete(job.id);
        return;
      }

      const docMedia = job.media ? resolveMediaSource(job.media.documentUrl) : null;
      const imgMedia = job.media ? resolveMediaSource(job.media.imageUrl) : null;

      for (let i = 0; i < job.recipients.length; i++) {
        if (job.status === 'cancelled') break;
        const rec = job.recipients[i];
        const digits = String(rec.phone || '').replace(/[^0-9]/g, '');

        if (!digits || digits.length < 10) {
          rec.status = 'skipped';
          rec.error = 'Invalid phone number';
          job.skipped++;
          this._save();
          continue;
        }

        try {
          if (docMedia) {
            await waService.sendMedia(job.sessionId, digits, {
              document: docMedia.source,
              mimetype: (job.media && job.media.mimetype) || docMedia.detectedMime || 'application/pdf',
              fileName: (job.media && job.media.fileName) || 'document.pdf',
              caption: rec.text || '',
            });
          } else if (imgMedia) {
            await waService.sendMedia(job.sessionId, digits, {
              image: imgMedia.source,
              caption: rec.text || '',
            });
          } else {
            await waService.sendMessage(job.sessionId, digits, rec.text);
          }
          rec.status = 'sent';
          job.sent++;
        } catch (err) {
          rec.status = 'failed';
          rec.error = err.message;
          job.failed++;
        }
        this._save();

        if (i < job.recipients.length - 1 && job.status !== 'cancelled') {
          const waitMs = (job.delayMinSec + Math.random() * (job.delayMaxSec - job.delayMinSec)) * 1000;
          await new Promise(r => setTimeout(r, waitMs));
        }
      }

      if (job.status !== 'cancelled') {
        job.status = job.sent > 0 || job.failed === 0 ? 'completed' : 'failed';
        job.completedAt = new Date().toISOString();
      }
      this._save();
      console.log(`[WhatsAppScheduler] Finished ${job.id}: sent=${job.sent}, failed=${job.failed}, skipped=${job.skipped}`);
    } catch (err) {
      job.status = 'failed';
      job.error = err.message;
      job.completedAt = new Date().toISOString();
      this._save();
    } finally {
      this.activeJobIds.delete(job.id);
    }
  }
}

module.exports = new WhatsAppScheduler();
