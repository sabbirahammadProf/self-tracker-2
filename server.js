// Self Tracker — Node.js Notification Server
// Render.com এ deploy করো
// Features:
// - Firestore থেকে alarms check করে OneSignal দিয়ে push পাঠায়
// - প্রতি 14 মিনিটে নিজেকে ping করে — sleep হয় না ✅
// - App বন্ধ, screen off থাকলেও কাজ করে ✅

const express = require('express');
const admin = require('firebase-admin');
const app = express();
app.use(express.json());

// CORS
app.use(function(req, res, next) {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// Firebase Admin init
const serviceAccount = {
  projectId: process.env.FIREBASE_PROJECT_ID,
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
};
admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const db = admin.firestore();

const ONESIGNAL_APP_ID = '6e7e9836-799b-44ef-ad02-c26fbe66247f';
const ONESIGNAL_API_KEY = 'os_v2_app_nz7jqntztnco7licyjx34zrep4jwchfk7onejsncbz3ddyv5sefqzdadjcwqc56675e2aidev2mdbqnxkghuzwjc7ifrhbjjxqujodq';
const PORT = process.env.PORT || 3000;
const SERVER_URL = process.env.RENDER_EXTERNAL_URL || 'http://localhost:' + PORT;

// ===== OneSignal Push =====
async function sendOneSignalPush(osPlayerId, taskTitle, taskId) {
  const payload = {
    app_id: ONESIGNAL_APP_ID,
    include_subscription_ids: [osPlayerId],
    headings: { en: '🔴 TASK TO DO' },
    contents: { en: taskTitle },
    data: { taskId: taskId },
    priority: 10,
    ttl: 3600,
  };
  const res = await fetch('https://onesignal.com/api/v1/notifications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Key ' + ONESIGNAL_API_KEY,
    },
    body: JSON.stringify(payload),
  });
  return res.json();
}

// ===== API Routes =====

// Health check
app.get('/', function(req, res) {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Schedule alarm
app.post('/schedule', async function(req, res) {
  try {
    const { userId, taskId, taskTitle, fireAt, osPlayerId } = req.body;
    if (!userId || !taskId || !taskTitle || !fireAt) {
      return res.status(400).json({ error: 'userId, taskId, taskTitle, fireAt required' });
    }
    await db.collection('users').doc(userId)
      .collection('pendingAlarms').doc(taskId).set({
        taskId, taskTitle, fireAt,
        osPlayerId: osPlayerId || '',
        sent: false,
        createdAt: new Date().toISOString(),
      });
    console.log('[Schedule]', taskTitle, 'at', fireAt);
    res.json({ ok: true, scheduled: true });
  } catch (e) {
    console.error('[Schedule Error]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Cancel alarm
app.post('/cancel', async function(req, res) {
  try {
    const { userId, taskId } = req.body;
    if (!userId || !taskId) return res.status(400).json({ error: 'userId, taskId required' });
    await db.collection('users').doc(userId)
      .collection('pendingAlarms').doc(taskId).delete();
    console.log('[Cancel]', taskId);
    res.json({ ok: true, cancelled: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ===== Alarm Checker — প্রতি 30 সেকেন্ডে run করো =====
async function checkAlarms() {
  try {
    const now = new Date();
    const from = new Date(now.getTime() - 60 * 1000); // 1 মিনিট আগে

    const usersSnap = await db.collection('users').get();
    for (const userDoc of usersSnap.docs) {
      const alarmsSnap = await db.collection('users').doc(userDoc.id)
        .collection('pendingAlarms')
        .where('fireAt', '<=', now.toISOString())
        .where('fireAt', '>=', from.toISOString())
        .where('sent', '==', false)
        .get();

      for (const alarmDoc of alarmsSnap.docs) {
        const alarm = alarmDoc.data();
        try {
          if (alarm.osPlayerId) {
            const result = await sendOneSignalPush(alarm.osPlayerId, alarm.taskTitle, alarm.taskId);
            console.log('[Alarm Sent]', alarm.taskTitle, '->', result.id || result.errors);
          }
          await alarmDoc.ref.update({ sent: true });
        } catch (e) {
          console.error('[Alarm Error]', e.message);
        }
      }
    }
  } catch (e) {
    console.error('[checkAlarms Error]', e.message);
  }
}

// প্রতি 30 সেকেন্ডে alarm check করো
setInterval(checkAlarms, 30 * 1000);

// ===== Self Ping — Render sleep এড়াতে =====
// Render free tier 15 মিনিট inactive থাকলে sleep করে
// প্রতি 14 মিনিটে নিজেকে ping করলে জেগে থাকে ✅
setInterval(async function() {
  try {
    await fetch(SERVER_URL + '/');
    console.log('[Self-Ping] Awake at', new Date().toISOString());
  } catch (e) {
    console.warn('[Self-Ping] Failed:', e.message);
  }
}, 14 * 60 * 1000); // 14 মিনিট

app.listen(PORT, function() {
  console.log('Self Tracker Server running on port', PORT);
  console.log('Server URL:', SERVER_URL);
  // Startup এ একবার alarm check করো
  checkAlarms();
});
