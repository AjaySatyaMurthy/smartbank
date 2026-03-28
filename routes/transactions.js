const express = require('express');
const { query, getDb } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const router = express.Router();

router.get('/balance', requireAuth, (req, res) => {
    const accounts = query('SELECT id, account_type, balance, status FROM accounts WHERE user_id = @user_id', { user_id: req.user.id });
    res.json({ accounts });
});

router.post('/deposit', requireAuth, (req, res) => {
    const { amount, account_id } = req.body;
    if (!amount || amount <= 0) return res.status(400).json({ error: 'Invalid amount' });

    const accounts = query('SELECT id, balance FROM accounts WHERE id = @id AND user_id = @user_id', { id: account_id, user_id: req.user.id });
    if (!accounts.length) return res.status(404).json({ error: 'Account not found' });

    const newBalance = accounts[0].balance + amount;
    query('UPDATE accounts SET balance = @balance WHERE id = @id', { balance: newBalance, id: account_id });
    query(
        `INSERT INTO transactions (account_id, type, amount, balance_after, description)
         VALUES (@account_id, 'deposit', @amount, @balance_after, @description)`,
        { account_id, amount, balance_after: newBalance, description: 'Cash deposit' }
    );

    res.json({ message: 'Deposit successful', balance: newBalance });
});

router.post('/transfer/verify', requireAuth, (req, res) => {
    const { amount, to_account_number, account_id } = req.body;
    if (!amount || amount <= 0) return res.status(400).json({ error: 'Invalid amount' });
    if (!to_account_number) return res.status(400).json({ error: 'Recipient account number required' });

    const senderAccounts = query('SELECT id, balance FROM accounts WHERE id = @id AND user_id = @user_id', { id: account_id, user_id: req.user.id });
    if (!senderAccounts.length) return res.status(404).json({ error: 'Sender account not found' });
    if (senderAccounts[0].balance < amount) return res.status(400).json({ error: 'Insufficient balance' });

    const recipientUser = query('SELECT id, full_name FROM users WHERE account_number = @acc', { acc: to_account_number });
    if (!recipientUser.length) return res.status(404).json({ error: 'Recipient account not found' });

    const otp = String(Math.floor(100000 + Math.random() * 900000));
    const expires_at = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    query('INSERT INTO otps (phone, otp_code, expires_at) VALUES (@phone, @otp_code, @expires_at)', { phone: req.user.phone, otp_code: otp, expires_at });
    console.log(`[Transfer OTP] ${req.user.phone}: ${otp}`);

    res.json({ message: 'OTP sent for transfer verification', recipient_name: recipientUser[0].full_name });
});

router.post('/transfer', requireAuth, (req, res) => {
    const { amount, to_account_number, account_id, otp, remarks, mode } = req.body;
    if (!amount || amount <= 0) return res.status(400).json({ error: 'Invalid amount' });
    if (!to_account_number) return res.status(400).json({ error: 'Recipient account number required' });

    if (otp) {
        const otpRecords = query(
            `SELECT id FROM otps WHERE phone = @phone AND otp_code = @otp AND used = 0 AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1`,
            { phone: req.user.phone, otp: otp }
        );
        if (!otpRecords.length) return res.status(400).json({ error: 'Invalid or expired OTP' });
        query('UPDATE otps SET used = 1 WHERE id = @id', { id: otpRecords[0].id });
    }

    const senderAccounts = query('SELECT id, balance FROM accounts WHERE id = @id AND user_id = @user_id', { id: account_id, user_id: req.user.id });
    if (!senderAccounts.length) return res.status(404).json({ error: 'Sender account not found' });
    if (senderAccounts[0].balance < amount) return res.status(400).json({ error: 'Insufficient balance' });

    const recipientUser = query('SELECT id FROM users WHERE account_number = @acc', { acc: to_account_number });
    if (!recipientUser.length) return res.status(404).json({ error: 'Recipient account not found' });

    const recipientAccounts = query('SELECT id, balance FROM accounts WHERE user_id = @user_id LIMIT 1', { user_id: recipientUser[0].id });
    if (!recipientAccounts.length) return res.status(404).json({ error: 'Recipient has no account' });

    const description = remarks ? `Fund transfer - ${mode || 'IMPS'} - ${remarks}` : `Fund transfer - ${mode || 'IMPS'}`;

    const db = getDb();
    let txnId;
    const transfer = db.transaction(() => {
        const senderNewBalance = senderAccounts[0].balance - amount;
        const recipientNewBalance = recipientAccounts[0].balance + amount;

        db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(senderNewBalance, account_id);
        db.prepare('UPDATE accounts SET balance = ? WHERE id = ?').run(recipientNewBalance, recipientAccounts[0].id);

        const result = db.prepare(`INSERT INTO transactions (account_id, type, amount, balance_after, description, ref_account)
                     VALUES (?, 'transfer_out', ?, ?, ?, ?)`).run(account_id, amount, senderNewBalance, description, to_account_number);
        txnId = result.lastInsertRowid;
        db.prepare(`INSERT INTO transactions (account_id, type, amount, balance_after, description, ref_account)
                     VALUES (?, 'transfer_in', ?, ?, ?, ?)`).run(recipientAccounts[0].id, amount, recipientNewBalance, 'Fund received', req.user.account_number);

        return senderNewBalance;
    });

    const newBalance = transfer();
    res.json({ message: 'Transfer successful', balance: newBalance, transaction_id: txnId });
});

router.get('/transactions', requireAuth, (req, res) => {
    const accounts = query('SELECT id FROM accounts WHERE user_id = @user_id', { user_id: req.user.id });
    if (!accounts.length) return res.json({ transactions: [] });

    const accountIds = accounts.map(a => a.id);
    const placeholders = accountIds.map((_, i) => `@id${i}`).join(',');
    const params = {};
    accountIds.forEach((id, i) => { params[`id${i}`] = id; });

    const transactions = query(
        `SELECT * FROM transactions WHERE account_id IN (${placeholders}) ORDER BY created_at DESC LIMIT 100`,
        params
    );
    res.json({ transactions });
});

router.get('/statement', requireAuth, (req, res) => {
    const { from, to } = req.query;
    const accounts = query('SELECT id FROM accounts WHERE user_id = @user_id', { user_id: req.user.id });
    if (!accounts.length) return res.json({ statement: [] });

    const accountIds = accounts.map(a => a.id);
    const placeholders = accountIds.map((_, i) => `@id${i}`).join(',');
    const params = {};
    accountIds.forEach((id, i) => { params[`id${i}`] = id; });

    let sql = `SELECT * FROM transactions WHERE account_id IN (${placeholders})`;
    if (from) { sql += ` AND created_at >= @from`; params.from = from; }
    if (to) { sql += ` AND created_at <= @to`; params.to = to; }
    sql += ` ORDER BY created_at DESC`;

    const statement = query(sql, params);
    res.json({ statement, user: req.user });
});

router.get('/mini-statement', requireAuth, (req, res) => {
    const accounts = query('SELECT id FROM accounts WHERE user_id = @user_id', { user_id: req.user.id });
    if (!accounts.length) return res.json({ transactions: [] });
    const accountIds = accounts.map(a => a.id);
    const placeholders = accountIds.map((_, i) => `@id${i}`).join(',');
    const params = {};
    accountIds.forEach((id, i) => { params[`id${i}`] = id; });
    const transactions = query(
        `SELECT * FROM transactions WHERE account_id IN (${placeholders}) ORDER BY created_at DESC LIMIT 5`,
        params
    );
    res.json({ transactions });
});

router.get('/beneficiaries', requireAuth, (req, res) => {
    const rows = query('SELECT * FROM saved_beneficiaries WHERE user_id = @uid ORDER BY created_at DESC', { uid: req.user.id });
    res.json({ beneficiaries: rows });
});

router.post('/beneficiaries', requireAuth, (req, res) => {
    const { account_number, name, ifsc } = req.body;
    if (!account_number) return res.status(400).json({ error: 'Account number required' });
    try {
        query('INSERT OR IGNORE INTO saved_beneficiaries (user_id, account_number, name, ifsc) VALUES (@uid, @acc, @name, @ifsc)',
            { uid: req.user.id, acc: account_number, name: name || null, ifsc: ifsc || null });
        res.json({ message: 'Beneficiary saved' });
    } catch(e) { res.json({ message: 'Beneficiary already exists' }); }
});

module.exports = router;
