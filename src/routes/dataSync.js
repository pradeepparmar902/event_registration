const express = require('express');

const router = express.Router();

/**
 * Convert a Google Sheets URL, Google Drive share URL, or direct CSV URL
 * into a directly downloadable CSV URL.
 */
function normalizeSheetToCsvUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('Please enter a valid http(s) Google Sheets, Google Drive, or CSV URL.');
  }

  // Google Sheets: https://docs.google.com/spreadsheets/d/<ID>/edit#gid=<GID>
  const sheetMatch = url.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/i);
  if (sheetMatch) {
    const id = sheetMatch[1];
    const gidMatch = url.match(/[?&#]gid=([0-9]+)/i);
    const gid = gidMatch ? gidMatch[1] : '0';
    return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
  }

  // Google Drive file: https://drive.google.com/file/d/<ID>/view or ?id=<ID>
  const driveFileMatch =
    url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
    url.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i) ||
    url.match(/drive\.google\.com\/uc\?[^#]*id=([a-zA-Z0-9_-]+)/i);
  if (driveFileMatch) {
    return `https://drive.google.com/uc?export=download&id=${driveFileMatch[1]}`;
  }

  return url;
}

/**
 * RFC-4180 CSV parser (handles quoted commas, escaped quotes, CRLF/LF, UTF-8 BOM)
 */
function parseCsvText(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let val = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        val += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        val += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(val.trim());
        val = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(val.trim());
        rows.push(row);
        row = [];
        val = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(val.trim());
        rows.push(row);
        row = [];
        val = '';
      } else {
        val += ch;
      }
    }
  }
  if (val.length || row.length) {
    row.push(val.trim());
    rows.push(row);
  }
  return rows.filter(r => r.some(cell => cell !== ''));
}

router.post('/fetch-csv', async (req, res) => {
  const { url } = req.body || {};
  if (!url || !String(url).trim()) {
    return res.status(400).json({ ok: false, error: 'URL is required.' });
  }

  try {
    const downloadUrl = normalizeSheetToCsvUrl(url);
    const resp = await fetch(downloadUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 TrainerStudioDataSync/1.0' },
    });

    if (!resp.ok) {
      throw new Error(`Could not fetch file (HTTP ${resp.status}). Make sure Google Sheet/Drive sharing is set to "Anyone with the link → Viewer".`);
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const text = await resp.text();

    // Detect Google login / HTML error page
    if (contentType.includes('text/html') || /^\s*<!doctype html|^\s*<html/i.test(text)) {
      throw new Error('Google returned a sign-in or HTML page instead of CSV. Please open your Google Sheet → Share → General access → "Anyone with the link" (Viewer), then try again.');
    }

    const parsed = parseCsvText(text);
    if (parsed.length < 2) {
      throw new Error('CSV must contain a header row and at least 1 data row.');
    }

    const headers = parsed[0].map((h, i) => (h && h.trim()) || `Column_${i + 1}`);
    const rows = parsed.slice(1).map(r => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = r[idx] !== undefined ? r[idx] : '';
      });
      return obj;
    }).filter(obj => Object.values(obj).some(v => v !== ''));

    res.json({
      ok: true,
      sourceUrl: String(url).trim(),
      downloadUrl,
      headers,
      rows,
      syncedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

module.exports = router;
