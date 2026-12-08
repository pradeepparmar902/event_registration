const express = require('express');
const emailService = require('../services/emailService');

const router = express.Router();

router.get('/status', (req, res) => {
  const sessionId = req.query.sessionId || 'default';
  res.json({ ok: true, ...emailService.getStatus(sessionId) });
});

router.post('/config', async (req, res) => {
  const sessionId = req.body.sessionId || 'default';
  try {
    const status = await emailService.saveConfig(sessionId, req.body || {});
    res.json({ ok: true, ...status });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/test', async (req, res) => {
  const sessionId = req.body.sessionId || 'default';
  try {
    const status = emailService.getStatus(sessionId);
    const to = (req.body.to && String(req.body.to).trim()) || status.fromEmail;
    if (!to) throw new Error('Please configure SMTP first or provide a test recipient email.');
    const result = await emailService.sendEmail(sessionId, {
      to,
      subject: '✅ Test Email — Trainer Studio CRM',
      text: 'Hi! Your Email SMTP connection in Trainer Studio is working properly. You can now send & schedule campaigns via Email and WhatsApp together!',
    });
    res.json({ ok: true, result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/send', async (req, res) => {
  const { sessionId = 'default', to, subject, text, html, bannerImageUrl, imageUrl, videoUrl, documentUrl, fileName, mimetype } = req.body || {};
  try {
    const media = (bannerImageUrl || imageUrl || videoUrl || documentUrl) ? { bannerImageUrl, imageUrl, videoUrl, documentUrl, fileName, mimetype } : null;
    const result = await emailService.sendEmail(sessionId, { to, subject, text, html, media });
    res.json({ ok: true, result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/disconnect', (req, res) => {
  const sessionId = req.body.sessionId || 'default';
  res.json(emailService.clearConfig(sessionId));
});

module.exports = router;
