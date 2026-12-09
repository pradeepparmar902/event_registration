const express = require('express');
const waService = require('../services/whatsappBaileys');
const waScheduler = require('../services/whatsappScheduler');

const router = express.Router();

function normalizeDriveDownloadUrl(url) {
  const m =
    url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
    url.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i);
  if (m) return `https://drive.google.com/uc?export=download&id=${m[1]}`;
  return url;
}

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
    return { source: { url: normalizeDriveDownloadUrl(trimmed) }, detectedMime: null };
  }
  return null;
}

router.get('/status', (req, res) => {
  const sessionId = req.query.sessionId || 'default';
  const status = waService.getStatus(sessionId);
  const user = waService.getUser(sessionId);
  const phone = user ? (user.id || '').split(':')[0].split('@')[0] : null;
  const qr = waService.getQrCode(sessionId);
  res.json({ sessionId, status, phone, qr, user });
});

router.get('/sessions', (req, res) => {
  res.json({ sessions: waService.getAllSessions() });
});

router.post('/connect', async (req, res) => {
  const sessionId = req.body.sessionId || 'default';
  const fresh = !!req.body.fresh;
  try {
    waService.startSession(sessionId, { fresh }).catch(err => {
      console.error(`[WhatsApp Connect Error ${sessionId}]`, err.message);
      waService.emit('error', { sessionId, error: err.message });
    });
    res.json({ ok: true, sessionId, fresh });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/qr-stream', (req, res) => {
  const sessionId = waService.sanitizeSessionId(req.query.sessionId || 'default');

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const qr = waService.getQrCode(sessionId);
  if (qr) {
    res.write(`data: ${JSON.stringify({ type: 'qr', qr })}\n\n`);
  }

  const initialStatus = waService.getStatus(sessionId);
  const initialUser = waService.getUser(sessionId);
  const initialPhone = initialUser ? (initialUser.id || '').split(':')[0].split('@')[0] : null;
  res.write(`data: ${JSON.stringify({ type: 'status', status: initialStatus, phone: initialPhone })}\n\n`);

  const onQr = (data) => {
    if (data.sessionId === sessionId) {
      res.write(`data: ${JSON.stringify({ type: 'qr', qr: data.qrDataUrl })}\n\n`);
    }
  };
  const onStatus = (data) => {
    if (data.sessionId === sessionId) {
      res.write(`data: ${JSON.stringify({ type: 'status', status: data.status, phone: data.phone })}\n\n`);
    }
  };
  const onError = (data) => {
    if (data.sessionId === sessionId) {
      res.write(`data: ${JSON.stringify({ type: 'error', error: data.error })}\n\n`);
    }
  };

  waService.on('qr', onQr);
  waService.on('status', onStatus);
  waService.on('error', onError);

  req.on('close', () => {
    waService.off('qr', onQr);
    waService.off('status', onStatus);
    waService.off('error', onError);
  });
});

router.post('/send', async (req, res) => {
  const {
    sessionId = 'default',
    to,
    text,
    bannerImageUrl,
    imageUrl,
    videoUrl,
    documentUrl,
    fileName,
    mimetype,
  } = req.body;

  if (!to) {
    return res.status(400).json({ error: 'Field "to" (phone number) is required.' });
  }
  if (!text && !bannerImageUrl && !imageUrl && !videoUrl && !documentUrl) {
    return res.status(400).json({ error: 'Provide "text", "bannerImageUrl", "imageUrl", "videoUrl", or "documentUrl".' });
  }

  try {
    let result;
    const bannerMedia = resolveMediaSource(bannerImageUrl);
    const vidMedia = resolveMediaSource(videoUrl);
    const docMedia = resolveMediaSource(documentUrl);
    const imgMedia = resolveMediaSource(imageUrl);
    const hasExtraAttachment = !!(vidMedia || docMedia || imgMedia);

    // If Header Banner is enabled:
    // - No other attachment: send 1 single image message (Banner on top + full message as caption)
    // - With another attachment (PDF/Video/Image): send Banner + Message first, then follow with the attachment
    if (bannerMedia) {
      result = await waService.sendMedia(sessionId, to, {
        image: bannerMedia.source,
        caption: text || '',
      });
      if (hasExtraAttachment) {
        if (vidMedia) {
          result = await waService.sendMedia(sessionId, to, {
            video: vidMedia.source,
            mimetype: mimetype || vidMedia.detectedMime || 'video/mp4',
            caption: '',
          });
        } else if (docMedia) {
          result = await waService.sendMedia(sessionId, to, {
            document: docMedia.source,
            mimetype: mimetype || docMedia.detectedMime || 'application/pdf',
            fileName: (fileName && String(fileName).trim()) || 'document.pdf',
            caption: '',
          });
        } else if (imgMedia) {
          result = await waService.sendMedia(sessionId, to, {
            image: imgMedia.source,
            caption: '',
          });
        }
      }
    } else if (vidMedia) {
      result = await waService.sendMedia(sessionId, to, {
        video: vidMedia.source,
        mimetype: mimetype || vidMedia.detectedMime || 'video/mp4',
        caption: text || '',
      });
    } else if (docMedia) {
      result = await waService.sendMedia(sessionId, to, {
        document: docMedia.source,
        mimetype: mimetype || docMedia.detectedMime || 'application/pdf',
        fileName: (fileName && String(fileName).trim()) || 'document.pdf',
        caption: text || '',
      });
    } else if (imgMedia) {
      result = await waService.sendMedia(sessionId, to, {
        image: imgMedia.source,
        caption: text || '',
      });
    } else {
      result = await waService.sendMessage(sessionId, to, text);
    }
    res.json({ ok: true, result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/disconnect', async (req, res) => {
  const sessionId = req.body.sessionId || 'default';
  try {
    const result = await waService.disconnectSession(sessionId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Scheduled Campaigns API ──
router.get('/schedules', (req, res) => {
  const sessionId = req.query.sessionId || 'default';
  res.json({ ok: true, schedules: waScheduler.list(sessionId) });
});

router.post('/schedules', (req, res) => {
  try {
    const job = waScheduler.create(req.body || {});
    res.status(201).json({ ok: true, schedule: job });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.delete('/schedules/:id', (req, res) => {
  const result = waScheduler.cancelOrDelete(req.params.id);
  if (!result.ok) return res.status(404).json(result);
  res.json(result);
});

module.exports = router;
