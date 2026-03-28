const express = require('express');
const bcrypt = require('bcrypt');
const { query } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const router = express.Router();

// In-memory rate limiter: max 5 attempts per IP per 15 minutes
const rateLimitStore = new Map();
function rateLimit(req, res, next) {
    const key = req.ip;
    const now = Date.now();
    const windowMs = 15 * 60 * 1000;
    const max = 5;

    const record = rateLimitStore.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > record.resetAt) {
        record.count = 0;
        record.resetAt = now + windowMs;
    }
    record.count++;
    rateLimitStore.set(key, record);

    if (record.count > max) {
        return res.status(429).json({ error: 'Too many attempts. Please try again later.' });
    }
    next();
}

function generateAccountNumber() {
    const prefix = '7890';
    const suffix = String(Math.floor(10000000 + Math.random() * 90000000));
    return prefix + suffix;
}

function generateOTP() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

router.post('/register', async (req, res) => {
    try {
        const { full_name, phone, email, password, address, preferred_lang } = req.body;
        if (!full_name || !phone || !password) {
            return res.status(400).json({ error: 'Name, phone, and password are required' });
        }

        const existing = query('SELECT id FROM users WHERE phone = @phone', { phone });
        if (existing.length) {
            return res.status(400).json({ error: 'Phone number already registered' });
        }

        let account_number;
        do {
            account_number = generateAccountNumber();
        } while (query('SELECT id FROM users WHERE account_number = @acc', { acc: account_number }).length);

        const password_hash = await bcrypt.hash(password, 10);

        const result = query(
            `INSERT INTO users (account_number, full_name, phone, email, password_hash, address, preferred_lang)
             VALUES (@account_number, @full_name, @phone, @email, @password_hash, @address, @preferred_lang)`,
            { account_number, full_name, phone, email: email || null, password_hash, address: address || null, preferred_lang: preferred_lang || 'en' }
        );

        const userId = result.lastInsertRowid;

        query(
            `INSERT INTO accounts (user_id, account_type, balance) VALUES (@user_id, 'savings', 0.00)`,
            { user_id: userId }
        );

        req.session.userId = userId;
        res.json({ message: 'Account created successfully', account_number });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Registration failed' });
    }
});

router.post('/login', rateLimit, async (req, res) => {
    try {
        const { phone, password } = req.body;
        if (!phone || !password) {
            return res.status(400).json({ error: 'Phone and password are required' });
        }

        const users = query('SELECT id, password_hash FROM users WHERE phone = @phone', { phone });
        if (!users.length) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        const valid = await bcrypt.compare(password, users[0].password_hash);
        if (!valid) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        try { query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = @id', { id: users[0].id }); } catch(e) {}
        req.session.userId = users[0].id;
        res.json({ message: 'Login successful' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Login failed' });
    }
});

router.post('/logout', (req, res) => {
    req.session.destroy();
    res.json({ message: 'Logged out' });
});

router.post('/send-otp', rateLimit, (req, res) => {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'Phone is required' });

    const otp = generateOTP();
    const expires_at = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    query('INSERT INTO otps (phone, otp_code, expires_at) VALUES (@phone, @otp_code, @expires_at)',
        { phone, otp_code: otp, expires_at });

    // In production, send via SMS gateway. For now, log server-side only.
    console.log(`[OTP] ${phone}: ${otp}`);
    res.json({ message: 'OTP sent successfully' });
});

router.post('/verify-otp', rateLimit, (req, res) => {
    const { phone, otp } = req.body;
    if (!phone || !otp) return res.status(400).json({ error: 'Phone and OTP are required' });

    const records = query(
        `SELECT id FROM otps WHERE phone = @phone AND otp_code = @otp AND used = 0 AND expires_at > datetime('now')
         ORDER BY id DESC LIMIT 1`,
        { phone, otp }
    );

    if (!records.length) {
        return res.status(400).json({ error: 'Invalid or expired OTP' });
    }

    query('UPDATE otps SET used = 1 WHERE id = @id', { id: records[0].id });
    res.json({ message: 'OTP verified', verified: true });
});

router.post('/profile/update', requireAuth, (req, res) => {
    const { full_name, email, address, dob, preferred_lang, profile_photo } = req.body;
    if (full_name) query('UPDATE users SET full_name = @v WHERE id = @id', { v: full_name, id: req.user.id });
    if (email !== undefined) query('UPDATE users SET email = @v WHERE id = @id', { v: email || null, id: req.user.id });
    if (address !== undefined) query('UPDATE users SET address = @v WHERE id = @id', { v: address || null, id: req.user.id });
    if (dob !== undefined) {
        try { query('UPDATE users SET dob = @v WHERE id = @id', { v: dob || null, id: req.user.id }); } catch(e) {}
    }
    if (preferred_lang) {
        try { query('UPDATE users SET preferred_lang = @v WHERE id = @id', { v: preferred_lang, id: req.user.id }); } catch(e) {}
    }
    if (profile_photo !== undefined) {
        try { query('UPDATE users SET profile_photo = @v WHERE id = @id', { v: profile_photo || null, id: req.user.id }); } catch(e) {}
    }
    res.json({ message: 'Profile updated successfully' });
});

router.post('/change-password', requireAuth, async (req, res) => {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password) return res.status(400).json({ error: 'Both passwords are required' });
    if (new_password.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });

    const users = query('SELECT password_hash FROM users WHERE id = @id', { id: req.user.id });
    const valid = await bcrypt.compare(current_password, users[0].password_hash);
    if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });

    const newHash = await bcrypt.hash(new_password, 10);
    query('UPDATE users SET password_hash = @hash WHERE id = @id', { hash: newHash, id: req.user.id });
    res.json({ message: 'Password changed successfully' });
});

// OTP login: requires prior OTP verification via /verify-otp
router.post('/otp-login', rateLimit, (req, res) => {
    const { phone, otp } = req.body;
    if (!phone || !otp) return res.status(400).json({ error: 'Phone and OTP are required' });

    const records = query(
        `SELECT id FROM otps WHERE phone = @phone AND otp_code = @otp AND used = 0 AND expires_at > datetime('now')
         ORDER BY id DESC LIMIT 1`,
        { phone, otp }
    );
    if (!records.length) return res.status(401).json({ error: 'Invalid or expired OTP' });

    query('UPDATE otps SET used = 1 WHERE id = @id', { id: records[0].id });

    const users = query('SELECT id FROM users WHERE phone = @phone', { phone });
    if (!users.length) return res.status(401).json({ error: 'No account found with this phone number' });

    try { query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = @id', { id: users[0].id }); } catch(e) {}
    req.session.userId = users[0].id;
    res.json({ message: 'Login successful' });
});

router.get('/me', requireAuth, (req, res) => {
    const account = query('SELECT id, account_type, balance, status FROM accounts WHERE user_id = @user_id', { user_id: req.user.id });
    res.json({ user: req.user, accounts: account });
});

module.exports = router;
