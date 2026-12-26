const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const nodemailer = require('nodemailer');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const app = express();
const PORT = process.env.PORT || 5000;
const ALLOW_DEMO_OTP = process.env.ALLOW_DEMO_OTP !== 'false';

app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Serve the static frontend when visiting http://localhost:5000 or deployed backend URL
app.use(express.static(path.join(__dirname, '..')));

// === SIMPLE JSON FILE STORE ===
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({ users: [], orders: [], bookings: [], contacts: [] }, null, 2));
  }
}

function readDb() {
  ensureDb();
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    return { users: [], orders: [], bookings: [], contacts: [] };
  }
}

function writeDb(db) {
  ensureDb();
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// === HELPERS ===
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, key] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(Buffer.from(key, 'hex'), derived);
}

function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return '+91' + digits;
  if (digits.length === 12 && digits.startsWith('91')) return '+' + digits;
  return '+' + digits;
}

function local10Digits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.slice(-10);
}

function sanitizeUser(user) {
  const { passwordHash, ...safe } = user;
  return safe;
}

// === IN-MEMORY OTP STORE ===
// key -> { codeHash, email, phone, name, pendingSignup, expiresAt, attempts }
const otpStore = new Map();

function hashOtp(code) {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

function isGmailConfigured() {
  return Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD && !process.env.GMAIL_USER.includes('yourgmail'));
}

function isSmsConfigured() {
  return Boolean(
    process.env.FAST2SMS_API_KEY ||
    (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER)
  );
}

async function sendGmailOtp(toEmail, name, code) {
  if (!isGmailConfigured()) return { sent: false, reason: 'GMAIL_USER / GMAIL_APP_PASSWORD not set in backend/.env' };
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD
    }
  });
  await transporter.sendMail({
    from: `"FoodieExpress 🍕" <${process.env.GMAIL_USER}>`,
    to: toEmail,
    subject: `${code} is your FoodieExpress OTP`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #eee;border-radius:12px;">
        <h2 style="color:#ff6347;margin:0 0 12px;">🍕 FoodieExpress Verification</h2>
        <p>Hi ${name || 'Foodie'},</p>
        <p>Your 6-digit login/verification OTP is:</p>
        <div style="font-size:28px;font-weight:bold;letter-spacing:6px;background:#fff3e0;color:#d84315;padding:14px 20px;border-radius:8px;text-align:center;margin:16px 0;">
          ${code}
        </div>
        <p style="color:#666;font-size:13px;">This OTP expires in 5 minutes. Never share it with anyone.</p>
      </div>
    `
  });
  return { sent: true };
}

async function sendSmsOtp(phone, code) {
  const tenDigit = local10Digits(phone);
  const e164 = normalizePhone(phone);

  // Provider 1: Fast2SMS (India)
  if (process.env.FAST2SMS_API_KEY) {
    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: process.env.FAST2SMS_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        route: 'otp',
        variables_values: String(code),
        numbers: tenDigit
      })
    });
    const data = await res.json();
    if (!res.ok || data.return === false) {
      throw new Error(data.message || 'Fast2SMS failed');
    }
    return { sent: true, provider: 'Fast2SMS' };
  }

  // Provider 2: Twilio
  if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER) {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
    const params = new URLSearchParams({
      To: e164,
      From: process.env.TWILIO_PHONE_NUMBER,
      Body: `Your FoodieExpress OTP is ${code}. Valid for 5 minutes.`
    });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString()
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error('Twilio error: ' + errText);
    }
    return { sent: true, provider: 'Twilio' };
  }

  return { sent: false, reason: 'FAST2SMS_API_KEY or TWILIO_* not set in backend/.env' };
}

// === ROUTES ===
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'FoodieExpress Backend API',
    gmailConfigured: isGmailConfigured(),
    smsConfigured: isSmsConfigured()
  });
});

// Send OTP to Gmail + Mobile Phone
app.post('/api/otp/send', async (req, res) => {
  try {
    const { email, phone, name, flow, password, address } = req.body || {};
    if (!email || !phone) {
      return res.status(400).json({ ok: false, error: 'Email and phone are required' });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const e164Phone = normalizePhone(phone);

    const db = readDb();
    if (flow === 'signup') {
      if (db.users.find(u => u.email === cleanEmail)) {
        return res.status(409).json({ ok: false, error: 'Email already registered. Please login.' });
      }
      if (!password || String(password).length < 6) {
        return res.status(400).json({ ok: false, error: 'Password must be at least 6 characters.' });
      }
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const key = `${flow || 'login'}:${cleanEmail}`;
    otpStore.set(key, {
      codeHash: hashOtp(code),
      email: cleanEmail,
      phone: e164Phone,
      name: name || cleanEmail.split('@')[0],
      pendingSignup: flow === 'signup' ? {
        name: String(name || '').trim(),
        email: cleanEmail,
        phone: e164Phone,
        passwordHash: hashPassword(String(password)),
        address: String(address || '').trim()
      } : null,
      expiresAt: Date.now() + 5 * 60 * 1000,
      attempts: 0
    });

    let gmailResult = { sent: false, reason: 'Not configured' };
    let smsResult = { sent: false, reason: 'Not configured' };

    try { gmailResult = await sendGmailOtp(cleanEmail, name, code); } catch (e) { gmailResult = { sent: false, reason: e.message }; }
    try { smsResult = await sendSmsOtp(e164Phone, code); } catch (e) { smsResult = { sent: false, reason: e.message }; }

    const includeDemo = ALLOW_DEMO_OTP && (!gmailResult.sent || !smsResult.sent);

    res.json({
      ok: true,
      gmailSent: gmailResult.sent,
      gmailDetail: gmailResult.sent ? 'Sent to Gmail' : gmailResult.reason,
      smsSent: smsResult.sent,
      smsDetail: smsResult.sent ? `Sent via ${smsResult.provider}` : smsResult.reason,
      demoOtp: includeDemo ? code : undefined
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Verify OTP (Login or Signup)
app.post('/api/otp/verify', (req, res) => {
  const { email, otp, flow } = req.body || {};
  if (!email || !otp) return res.status(400).json({ ok: false, error: 'Email and OTP required' });

  const cleanEmail = String(email).trim().toLowerCase();
  const key = `${flow || 'login'}:${cleanEmail}`;
  const entry = otpStore.get(key);

  if (!entry || Date.now() > entry.expiresAt) {
    otpStore.delete(key);
    return res.status(400).json({ ok: false, error: 'OTP expired or not requested. Please resend.' });
  }

  entry.attempts += 1;
  if (entry.attempts > 5) {
    otpStore.delete(key);
    return res.status(429).json({ ok: false, error: 'Too many invalid attempts. Please request a new OTP.' });
  }

  if (hashOtp(String(otp).trim()) !== entry.codeHash) {
    return res.status(400).json({ ok: false, error: 'Invalid 6-digit OTP.' });
  }

  otpStore.delete(key);
  const db = readDb();
  let user = db.users.find(u => u.email === cleanEmail);

  if (entry.pendingSignup && !user) {
    user = {
      id: Date.now(),
      ...entry.pendingSignup,
      joinDate: new Date().toISOString().split('T')[0],
      orders: 0,
      verified: true,
      avatar: entry.pendingSignup.name.charAt(0).toUpperCase()
    };
    db.users.push(user);
  } else if (!user) {
    const displayName = cleanEmail.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    user = {
      id: Date.now(),
      name: displayName,
      email: cleanEmail,
      phone: entry.phone,
      passwordHash: '',
      address: '',
      joinDate: new Date().toISOString().split('T')[0],
      orders: 0,
      verified: true,
      avatar: displayName.charAt(0).toUpperCase()
    };
    db.users.push(user);
  } else {
    user.phone = entry.phone || user.phone;
    user.verified = true;
  }

  writeDb(db);
  const token = crypto.randomBytes(24).toString('hex');
  res.json({ ok: true, user: sanitizeUser(user), token });
});

// Password Login
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ ok: false, error: 'Email and password required' });

  const db = readDb();
  const user = db.users.find(u => u.email === String(email).trim().toLowerCase());
  if (!user || !verifyPassword(String(password), user.passwordHash)) {
    return res.status(401).json({ ok: false, error: 'Invalid email or password' });
  }

  const token = crypto.randomBytes(24).toString('hex');
  res.json({ ok: true, user: sanitizeUser(user), token });
});

// Orders
app.post('/api/orders', (req, res) => {
  const { customer, items, paymentMethod, subtotal, tax, delivery, total, userId } = req.body || {};
  if (!customer?.name || !customer?.phone || !customer?.address || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ ok: false, error: 'Missing order or delivery details' });
  }

  const db = readDb();
  const orderId = 'FE' + Date.now().toString().slice(-8);
  const order = {
    orderId,
    customer,
    items,
    paymentMethod: paymentMethod || 'upi',
    subtotal,
    tax,
    delivery,
    total,
    status: 'confirmed',
    createdAt: new Date().toISOString()
  };
  db.orders.push(order);

  if (userId) {
    const user = db.users.find(u => u.id === userId);
    if (user) user.orders = (user.orders || 0) + 1;
  }

  writeDb(db);
  res.status(201).json({ ok: true, orderId, order });
});

app.get('/api/orders', (req, res) => {
  const db = readDb();
  res.json({ ok: true, orders: db.orders.slice(-50).reverse() });
});

// Table Bookings
app.get('/api/bookings/slots', (req, res) => {
  const { date } = req.query;
  const db = readDb();
  const booked = date
    ? db.bookings.filter(b => b.date === date).map(b => b.slot)
    : [];
  res.json({ ok: true, bookedSlots: booked });
});

app.post('/api/bookings', (req, res) => {
  const { name, phone, email, date, guests, occasion, slot, requests } = req.body || {};
  if (!name || !phone || !date || !slot) {
    return res.status(400).json({ ok: false, error: 'Missing reservation fields' });
  }

  const db = readDb();
  if (db.bookings.find(b => b.date === date && b.slot === slot)) {
    return res.status(409).json({ ok: false, error: 'This time slot is already booked for the selected date.' });
  }

  const bookingId = 'BK' + Date.now().toString().slice(-6);
  const booking = {
    bookingId,
    name,
    phone,
    email: email || '',
    date,
    guests: guests || '2 Guests',
    occasion: occasion || 'none',
    slot,
    requests: requests || '',
    createdAt: new Date().toISOString()
  };
  db.bookings.push(booking);
  writeDb(db);

  res.status(201).json({ ok: true, bookingId, booking });
});

// Contact Messages
app.post('/api/contact', (req, res) => {
  const { name, email, phone, subject, message } = req.body || {};
  if (!name || !email || !message) {
    return res.status(400).json({ ok: false, error: 'Name, email, and message are required' });
  }
  const db = readDb();
  const entry = {
    id: Date.now(),
    name,
    email,
    phone: phone || '',
    subject: subject || 'General Inquiry',
    message,
    createdAt: new Date().toISOString()
  };
  db.contacts.push(entry);
  writeDb(db);
  res.status(201).json({ ok: true, message: 'Message received!' });
});

app.listen(PORT, () => {
  ensureDb();
  console.log(`🍕 FoodieExpress Backend running on http://localhost:${PORT}`);
  console.log(`   Gmail OTP: ${isGmailConfigured() ? 'CONFIGURED' : 'DEMO (set GMAIL_USER & GMAIL_APP_PASSWORD in backend/.env)'}`);
  console.log(`   SMS OTP:   ${isSmsConfigured() ? 'CONFIGURED' : 'DEMO (set FAST2SMS_API_KEY or TWILIO_* in backend/.env)'}`);
});
