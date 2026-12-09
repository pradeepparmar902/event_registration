require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

async function start() {
  try {
    if (process.env.DATABASE_URL) {
      await require('./db').init();
    } else {
      console.warn('DATABASE_URL not set — skipping Postgres init (Firebase + built-in WhatsApp will still run).');
    }
  } catch (err) {
    console.warn('Postgres init skipped/failed (Firebase + built-in WhatsApp will still run):', err.message);
  }

  const authRoutes = require('./routes/auth');
  const eventRoutes = require('./routes/events');
  const publicRoutes = require('./routes/public');
  const whatsappRoutes = require('./routes/whatsapp');
  const emailRoutes = require('./routes/email');
  const dataSyncRoutes = require('./routes/dataSync');

  const app = express();
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(cors());
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

  app.use('/api/auth', authRoutes);
  app.use('/api/events', eventRoutes);       // organizer-side, requires login
  app.use('/api/public', publicRoutes);      // attendee-side, no auth
  app.use('/api/whatsapp', whatsappRoutes);  // built-in WhatsApp Baileys engine
  app.use('/api/email', emailRoutes);        // built-in Email SMTP engine
  app.use('/api/data-sync', dataSyncRoutes); // Google Sheets / Drive CSV sync

  app.get('/health', (req, res) => res.json({ ok: true, whatsappBuiltin: true, emailBuiltin: true, dataSyncBuiltin: true }));

  const PORT = process.env.PORT || 4000;
  const server = app.listen(PORT, () => {
    console.log(`Event & Trainer Studio listening on http://localhost:${PORT} (WhatsApp built-in at /api/whatsapp)`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. Another instance of the app is already running at http://localhost:${PORT}`);
      process.exit(1);
    }
    throw err;
  });
}

start();
