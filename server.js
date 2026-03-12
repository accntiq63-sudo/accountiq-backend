require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const crypto     = require('crypto');
const nodemailer = require('nodemailer');
const { v4: uuidv4 } = require('uuid');
const { createClient } = require('@supabase/supabase-js');

const app  = express();
const PORT = process.env.PORT || 3000;

// ══════════════════════════════════════════════
//  SUPABASE CLIENT
//  Uses service role key — full DB access
// ══════════════════════════════════════════════
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// ══════════════════════════════════════════════
//  NODEMAILER (email)
// ══════════════════════════════════════════════
const mailer = nodemailer.createTransport({
  host:   process.env.SMTP_HOST  || 'smtp.gmail.com',
  port:   parseInt(process.env.SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// ══════════════════════════════════════════════
//  MIDDLEWARE
//  IMPORTANT: raw body must be captured BEFORE
//  express.json() for webhook signature verification
// ══════════════════════════════════════════════
app.use((req, res, next) => {
  if (req.path === '/api/webhooks/paystack') {
    let raw = '';
    req.on('data', chunk => raw += chunk);
    req.on('end', () => { req.rawBody = raw; next(); });
  } else {
    next();
  }
});

app.use(express.json());
app.use(cors({ origin: '*' }));

// ══════════════════════════════════════════════
//  HELPERS
// ══════════════════════════════════════════════
function ghs(pesewas) {
  return 'GHS ' + (pesewas / 100).toLocaleString('en-GH', { minimumFractionDigits: 2 });
}

function nextId() {
  const n = Math.floor(Math.random() * 99999) + 1;
  return 'AIQ-' + new Date().getFullYear() + '-' + String(n).padStart(5, '0');
}

// ══════════════════════════════════════════════
//  EMAIL TEMPLATES
// ══════════════════════════════════════════════
function clientReceiptEmail(r) {
  return {
    from:    process.env.EMAIL_FROM || 'AccountIQ Consults <payments@accountiq.com.gh>',
    to:      r.email,
    subject: `Payment Receipt — ${r.id} | AccountIQ Consults`,
    html: `
<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<style>
  body { font-family: Arial, sans-serif; background: #f0f4f8; margin: 0; padding: 24px; }
  .card { background: white; max-width: 560px; margin: 0 auto; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 16px rgba(0,0,0,0.08); }
  .top  { height: 5px; background: linear-gradient(90deg, #c9a84c, #e8d27a, #c9a84c); }
  .hd   { background: #0f1923; padding: 28px 32px; }
  .logo { font-size: 20px; font-weight: 700; color: white; }
  .logo em { color: #c9a84c; font-style: normal; }
  .bd   { padding: 28px 32px; }
  .pill { display: inline-block; background: #edf7f2; color: #1a6b45; padding: 4px 14px; border-radius: 100px; font-size: 12px; font-weight: 700; letter-spacing: 0.05em; margin-bottom: 20px; }
  .amt  { background: #fdf8ee; border: 1px solid #e8d5a3; border-radius: 8px; padding: 18px; text-align: center; margin-bottom: 20px; }
  .amt-l{ font-size: 11px; color: #8fa3b8; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 6px; }
  .amt-v{ font-size: 32px; font-weight: 700; color: #c9a84c; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
  td    { padding: 9px 0; font-size: 13.5px; border-bottom: 1px solid #e8edf3; }
  td:first-child { color: #8fa3b8; width: 40%; }
  td:last-child  { color: #0f1923; font-weight: 500; }
  .ref  { background: #f5f5f5; border-radius: 6px; padding: 10px 14px; font-family: monospace; font-size: 12px; color: #4a6480; margin-bottom: 20px; }
  .ft   { background: #f8f9fb; padding: 18px 32px; font-size: 12px; color: #8fa3b8; text-align: center; line-height: 1.7; }
</style></head>
<body>
<div class="card">
  <div class="top"></div>
  <div class="hd"><div class="logo">Account<em>IQ</em> Consults</div></div>
  <div class="bd">
    <div class="pill">✓ Payment Confirmed</div>
    <div class="amt">
      <div class="amt-l">Amount Paid</div>
      <div class="amt-v">${ghs(r.amount)}</div>
    </div>
    <table>
      <tr><td>Receipt No.</td><td>${r.id}</td></tr>
      <tr><td>Client</td><td>${r.name}</td></tr>
      <tr><td>Service</td><td>${r.service}</td></tr>
      <tr><td>Date Paid</td><td>${new Date(r.paid_at).toLocaleDateString('en-GH', { day: 'numeric', month: 'long', year: 'numeric' })}</td></tr>
      <tr><td>Method</td><td>${r.method || 'Paystack'}</td></tr>
    </table>
    <div class="ref">Transaction Ref: ${r.paystack_ref || '—'}</div>
    <p style="font-size:13px;color:#4a6480;line-height:1.7">
      Thank you for your payment. This email is your official receipt.<br>
      Please keep it for your records.
    </p>
  </div>
  <div class="ft">
    AccountIQ Consults · Accra, Ghana<br>
    info@accountiq.com.gh · +233 30 000 0000
  </div>
</div>
</body></html>`
  };
}

function adminAlertEmail(r) {
  return {
    from:    process.env.EMAIL_FROM || 'AccountIQ Consults <payments@accountiq.com.gh>',
    to:      process.env.ADMIN_EMAIL,
    subject: `💰 Payment Received: ${ghs(r.amount)} from ${r.name} — ${r.id}`,
    html: `
<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<style>
  body { font-family: Arial, sans-serif; background: #f0f4f8; margin: 0; padding: 24px; }
  .card { background: white; max-width: 560px; margin: 0 auto; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 16px rgba(0,0,0,0.08); }
  .top  { height: 5px; background: #2dd4a0; }
  .hd   { background: #0f1923; padding: 22px 28px; display: flex; align-items: center; gap: 12px; }
  .hd-icon { font-size: 28px; }
  .hd-title { color: white; font-size: 16px; font-weight: 700; }
  .hd-sub   { color: #7d97b0; font-size: 12px; margin-top: 3px; }
  .bd   { padding: 24px 28px; }
  .amt  { background: #f0fff8; border: 1px solid #2dd4a0; border-radius: 8px; padding: 16px; text-align: center; margin-bottom: 20px; }
  .amt-v{ font-size: 28px; font-weight: 700; color: #1a6b45; }
  table { width: 100%; border-collapse: collapse; }
  td    { padding: 8px 0; font-size: 13px; border-bottom: 1px solid #e8edf3; }
  td:first-child { color: #8fa3b8; width: 38%; }
  td:last-child  { color: #0f1923; font-weight: 500; }
  .ft   { background: #f8f9fb; padding: 14px 28px; font-size: 11.5px; color: #8fa3b8; text-align: center; }
</style></head>
<body>
<div class="card">
  <div class="top"></div>
  <div class="hd">
    <div class="hd-icon">💰</div>
    <div><div class="hd-title">Payment Received</div><div class="hd-sub">AccountIQ Consults — Admin Alert</div></div>
  </div>
  <div class="bd">
    <div class="amt"><div class="amt-v">${ghs(r.amount)}</div></div>
    <table>
      <tr><td>Receipt No.</td><td>${r.id}</td></tr>
      <tr><td>Client</td><td>${r.name}</td></tr>
      <tr><td>Email</td><td>${r.email}</td></tr>
      <tr><td>Phone</td><td>${r.phone || '—'}</td></tr>
      <tr><td>Service</td><td>${r.service}</td></tr>
      <tr><td>Gateway Ref</td><td style="font-family:monospace;font-size:12px">${r.paystack_ref || '—'}</td></tr>
      <tr><td>Paid At</td><td>${new Date(r.paid_at).toLocaleString('en-GH')}</td></tr>
      <tr><td>Settlement</td><td>T+1 business day to your Paystack balance</td></tr>
    </table>
  </div>
  <div class="ft">Log in to your Paystack dashboard to view the transaction.</div>
</div>
</body></html>`
  };
}

// ══════════════════════════════════════════════
//  SEND EMAILS (idempotent — checks status first)
// ══════════════════════════════════════════════
async function sendPaymentEmails(r) {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.log('[Email] SMTP not configured — skipping');
    return;
  }
  try {
    await mailer.sendMail(clientReceiptEmail(r));
    console.log('[Email] Receipt sent to', r.email);
  } catch (e) {
    console.error('[Email] Client receipt failed:', e.message);
  }
  if (process.env.ADMIN_EMAIL) {
    try {
      await mailer.sendMail(adminAlertEmail(r));
      console.log('[Email] Admin alert sent to', process.env.ADMIN_EMAIL);
    } catch (e) {
      console.error('[Email] Admin alert failed:', e.message);
    }
  }
}

// ══════════════════════════════════════════════
//  ROUTES
// ══════════════════════════════════════════════

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'AccountIQ Payment Server', time: new Date().toISOString() });
});

// GET all requests
app.get('/api/requests', async (req, res) => {
  try {
    let query = supabase.from('payment_requests').select('*').order('created_at', { ascending: false });
    if (req.query.status) query = query.eq('status', req.query.status);
    if (req.query.search) {
      const q = req.query.search;
      query = query.or(`name.ilike.%${q}%,email.ilike.%${q}%,id.ilike.%${q}%`);
    }
    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET single request
app.get('/api/requests/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('payment_requests').select('*').eq('id', req.params.id).single();
    if (error) throw error;
    res.json(data);
  } catch (e) {
    res.status(404).json({ error: 'Not found' });
  }
});

// POST create request
app.post('/api/requests', async (req, res) => {
  try {
    const { name, email, phone, service, amount, method } = req.body;
    if (!name || !email || !service || !amount) {
      return res.status(400).json({ error: 'name, email, service, amount are required' });
    }
    const rec = {
      id:         nextId(),
      name, email,
      phone:      phone || null,
      service,
      amount:     Math.round(Number(amount)),
      method:     method || null,
      status:     'pending',
      paystack_ref: null,
      paid_at:    null,
    };
    const { data, error } = await supabase.from('payment_requests').insert(rec).select().single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PATCH update request
app.patch('/api/requests/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('payment_requests').update(req.body).eq('id', req.params.id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE request
app.delete('/api/requests/:id', async (req, res) => {
  try {
    const { error } = await supabase.from('payment_requests').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ deleted: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET analytics
app.get('/api/analytics', async (req, res) => {
  try {
    const { data, error } = await supabase.from('payment_requests').select('*');
    if (error) throw error;
    const paid    = data.filter(r => r.status === 'paid');
    const pending = data.filter(r => r.status === 'pending');
    const now     = new Date();
    const ms      = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    res.json({
      total_collected: paid.reduce((s, r) => s + r.amount, 0),
      paid_count:      paid.length,
      pending_count:   pending.length,
      outstanding:     pending.reduce((s, r) => s + r.amount, 0),
      clients:         new Set(data.map(r => r.email)).size,
      this_month:      paid.filter(r => r.paid_at >= ms).reduce((s, r) => s + r.amount, 0),
      collection_rate: data.length ? Math.round(paid.length / data.length * 100) : 0,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ══════════════════════════════════════════════
//  PAYSTACK VERIFY (browser callback fallback)
// ══════════════════════════════════════════════
app.get('/api/pay/verify', async (req, res) => {
  const ref = req.query.reference;
  if (!ref) return res.status(400).json({ error: 'reference required' });

  try {
    // Ask Paystack to confirm the transaction
    const pRes = await fetch(`https://api.paystack.co/transaction/verify/${ref}`, {
      headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` }
    });
    const pData = await pRes.json();

    if (!pData.status || pData.data?.status !== 'success') {
      return res.status(402).json({ error: 'Payment not successful', data: pData });
    }

    const txData = pData.data;
    const reqId  = txData.metadata?.custom_fields?.find(f => f.variable_name === 'receipt_number')?.value
                   || ref.split('-').slice(0, -1).join('-');

    // Check if already marked paid (idempotent)
    const { data: existing } = await supabase
      .from('payment_requests').select('status').eq('id', reqId).single();

    if (existing?.status === 'paid') {
      return res.json({ status: 'already_paid', id: reqId });
    }

    // Mark as paid
    const { data: updated } = await supabase
      .from('payment_requests')
      .update({ status: 'paid', paystack_ref: ref, paid_at: new Date().toISOString(), method: txData.channel || 'paystack' })
      .eq('id', reqId).select().single();

    if (updated) await sendPaymentEmails(updated);

    res.json({ status: 'paid', id: reqId });
  } catch (e) {
    console.error('[Verify]', e);
    res.status(500).json({ error: e.message });
  }
});

// ══════════════════════════════════════════════
//  PAYSTACK WEBHOOK
//  Server-to-server payment confirmation.
//  Paystack retries for 72 hours if no 200.
//  HMAC-SHA512 signature verified on every event.
// ══════════════════════════════════════════════
app.post('/api/webhooks/paystack', async (req, res) => {
  // 1. Verify signature immediately
  const sig      = req.headers['x-paystack-signature'];
  const secret   = process.env.PAYSTACK_SECRET_KEY;
  const expected = crypto.createHmac('sha512', secret).update(req.rawBody).digest('hex');

  if (sig !== expected) {
    console.warn('[Webhook] Signature mismatch — rejected');
    return res.status(401).json({ error: 'Invalid signature' });
  }

  // 2. Respond 200 immediately (Paystack requires this within 5 seconds)
  res.status(200).json({ received: true });

  // 3. Process asynchronously
  try {
    const event = JSON.parse(req.rawBody);
    console.log('[Webhook] Event:', event.event, event.data?.reference);

    if (event.event !== 'charge.success') return;

    const tx    = event.data;
    const ref   = tx.reference;
    const reqId = tx.metadata?.custom_fields?.find(f => f.variable_name === 'receipt_number')?.value
                  || ref.split('-').slice(0, -1).join('-');

    // Idempotency check — skip if already paid
    const { data: existing } = await supabase
      .from('payment_requests').select('id, status').eq('id', reqId).single();

    if (!existing) {
      console.warn('[Webhook] Request not found:', reqId);
      return;
    }
    if (existing.status === 'paid') {
      console.log('[Webhook] Already paid — skipping:', reqId);
      return;
    }

    // Mark as paid in Supabase
    const { data: updated, error } = await supabase
      .from('payment_requests')
      .update({
        status:       'paid',
        paystack_ref: ref,
        paid_at:      new Date(tx.paid_at || Date.now()).toISOString(),
        method:       tx.channel || 'paystack',
      })
      .eq('id', reqId)
      .select()
      .single();

    if (error) { console.error('[Webhook] DB update failed:', error); return; }

    console.log('[Webhook] ✅ Marked paid:', reqId, ghs(updated.amount));

    // Send emails
    await sendPaymentEmails(updated);

  } catch (e) {
    console.error('[Webhook] Processing error:', e.message);
  }
});

// ══════════════════════════════════════════════
//  START
// ══════════════════════════════════════════════
app.listen(PORT, () => {
  console.log(`\n🚀  AccountIQ Payment Server running on port ${PORT}`);
  console.log(`📡  Supabase: ${process.env.SUPABASE_URL ? '✅ configured' : '❌ missing SUPABASE_URL'}`);
  console.log(`💳  Paystack: ${process.env.PAYSTACK_SECRET_KEY ? '✅ configured' : '❌ missing PAYSTACK_SECRET_KEY'}`);
  console.log(`📧  Email:    ${process.env.SMTP_USER ? '✅ configured' : '⚠️  SMTP not set (emails disabled)'}\n`);
});
