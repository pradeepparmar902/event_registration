/**
 * Persistent Server-Side WhatsApp Campaign Scheduler
 * Stores scheduled campaigns in JSON inside the writable sessions directory
 * and delivers them automatically at sendAt — even if the browser tab is closed.
 */

const fs = require('fs');
const path = require('path');
const { v4: uuid } = require('uuid');
const waService = require('./whatsappBaileys');
const emailService = require('./emailService');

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
    const driveM = trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) || trimmed.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i);
    const finalUrl = driveM ? `https://drive.google.com/uc?export=download&id=${driveM[1]}` : trimmed;
    return { source: { url: finalUrl }, detectedMime: null };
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

  create({ sessionId = 'default', subWsKey = '', sendAt, delayMinSec = 3, delayMaxSec = 7, channels = ['whatsapp'], snippet = '', recipients = [], media = null }) {
    const sid = waService.sanitizeSessionId(sessionId);
    const sendAtMs = Date.parse(sendAt);
    if (isNaN(sendAtMs)) {
      throw new Error('Invalid scheduled date/time.');
    }
    if (!Array.isArray(recipients) || !recipients.length) {
      throw new Error('At least one recipient is required.');
    }
    const cleanChannels = Array.isArray(channels) && channels.length
      ? [...new Set(channels.filter(c => c === 'whatsapp' || c === 'email'))]
      : ['whatsapp'];
    if (!cleanChannels.length) {
      throw new Error('Select at least one channel (WhatsApp or Email).');
    }

    const minS = Math.max(1, Number(delayMinSec) || 3);
    const maxS = Math.max(minS, Number(delayMaxSec) || 7);

    const job = {
      id: 'sched_' + uuid().slice(0, 10),
      sessionId: sid,
      subWsKey: String(subWsKey || ''),
      channels: cleanChannels,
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
        email: String(r.email || ''),
        subject: String(r.subject || ''),
        text: String(r.text || ''),
        media: r.media || null,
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

    const channels = Array.isArray(job.channels) && job.channels.length ? job.channels : ['whatsapp'];
    const useWa = channels.includes('whatsapp');
    const useEmail = channels.includes('email');

    console.log(`[WhatsAppScheduler] Running scheduled campaign ${job.id} (${channels.join('+')}, ${job.total} recipients) for session ${job.sessionId}`);

    try {
      let waReady = false;
      if (useWa) {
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
        waReady = waService.getStatus(job.sessionId) === 'connected';
      }

      const emailReady = useEmail ? emailService.getStatus(job.sessionId).configured : false;

      if (useWa && !waReady && (!useEmail || !emailReady)) {
        job.status = 'failed';
        job.error = 'WhatsApp was not connected at the scheduled time. Please connect via QR first.';
        job.completedAt = new Date().toISOString();
        this._save();
        this.activeJobIds.delete(job.id);
        return;
      }
      if (useEmail && !emailReady && (!useWa || !waReady)) {
        job.status = 'failed';
        job.error = 'Email SMTP was not configured at the scheduled time.';
        job.completedAt = new Date().toISOString();
        this._save();
        this.activeJobIds.delete(job.id);
        return;
      }

      for (let i = 0; i < job.recipients.length; i++) {
        if (job.status === 'cancelled') break;
        const rec = job.recipients[i];
        const effMedia = rec.media || job.media || null;
        const bannerMedia = effMedia ? resolveMediaSource(effMedia.bannerImageUrl) : null;
        const vidMedia = effMedia ? resolveMediaSource(effMedia.videoUrl) : null;
        const docMedia = effMedia ? resolveMediaSource(effMedia.documentUrl) : null;
        const imgMedia = effMedia ? resolveMediaSource(effMedia.imageUrl) : null;
        const hasExtraAttachment = !!(vidMedia || docMedia || imgMedia);
        const digits = String(rec.phone || '').replace(/[^0-9]/g, '');
        const emailAddr = String(rec.email || '').trim();
        const notes = [];
        let anySent = false;
        let anyFailed = false;

        if (useWa) {
          if (!waReady) {
            anyFailed = true;
            notes.push('WA: not connected');
          } else if (!digits || digits.length < 10) {
            notes.push('WA: invalid phone');
          } else {
            try {
              if (bannerMedia) {
                await waService.sendMedia(job.sessionId, digits, {
                  image: bannerMedia.source,
                  caption: rec.text || '',
                });
                if (hasExtraAttachment) {
                  if (vidMedia) {
                    await waService.sendMedia(job.sessionId, digits, {
                      video: vidMedia.source,
                      mimetype: (effMedia && effMedia.mimetype) || vidMedia.detectedMime || 'video/mp4',
                      caption: '',
                    });
                  } else if (docMedia) {
                    await waService.sendMedia(job.sessionId, digits, {
                      document: docMedia.source,
                      mimetype: (effMedia && effMedia.mimetype) || docMedia.detectedMime || 'application/pdf',
                      fileName: (effMedia && effMedia.fileName) || 'document.pdf',
                      caption: '',
                    });
                  } else if (imgMedia) {
                    await waService.sendMedia(job.sessionId, digits, {
                      image: imgMedia.source,
                      caption: '',
                    });
                  }
                }
              } else if (vidMedia) {
                await waService.sendMedia(job.sessionId, digits, {
                  video: vidMedia.source,
                  mimetype: (effMedia && effMedia.mimetype) || vidMedia.detectedMime || 'video/mp4',
                  caption: rec.text || '',
                });
              } else if (docMedia) {
                await waService.sendMedia(job.sessionId, digits, {
                  document: docMedia.source,
                  mimetype: (effMedia && effMedia.mimetype) || docMedia.detectedMime || 'application/pdf',
                  fileName: (effMedia && effMedia.fileName) || 'document.pdf',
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
              anySent = true;
              notes.push('WA ✅');
            } catch (err) {
              anyFailed = true;
              notes.push(`WA ❌ ${err.message}`);
            }
          }
        }

        if (useEmail) {
          if (!emailReady) {
            anyFailed = true;
            notes.push('Email: not configured');
          } else if (!emailAddr || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailAddr)) {
            notes.push('Email: missing/invalid');
          } else {
            try {
              await emailService.sendEmail(job.sessionId, {
                to: emailAddr,
                subject: rec.subject || 'Update from your Trainer',
                text: rec.text || '',
                media: effMedia,
              });
              anySent = true;
              notes.push('Email ✅');
            } catch (err) {
              anyFailed = true;
              notes.push(`Email ❌ ${err.message}`);
            }
          }
        }

        if (anySent) {
          rec.status = 'sent';
          rec.error = anyFailed ? notes.join(' • ') : '';
          job.sent++;
        } else if (anyFailed) {
          rec.status = 'failed';
          rec.error = notes.join(' • ');
          job.failed++;
        } else {
          rec.status = 'skipped';
          rec.error = notes.join(' • ') || 'No valid contact';
          job.skipped++;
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
