const express = require('express');
const { query } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const router = express.Router();

const FD_RATES = { 6: 5.5, 12: 6.5, 24: 7.0, 36: 7.25, 60: 7.5 };
const RD_RATE = 6.0;

function fdMaturity(principal, rate, months) {
    const r = rate / 400;
    return Math.round(principal * Math.pow(1 + r, months / 3) * 100) / 100;
}

function rdMaturity(monthly, rate, months) {
    const r = rate / 1200;
    let total = 0;
    for (let i = 0; i < months; i++) {
        total += monthly * Math.pow(1 + r, months - i);
    }
    return Math.round(total * 100) / 100;
}

router.post('/fd/calculate', requireAuth, (req, res) => {
    const { amount, tenure_months } = req.body;
    if (!amount || amount < 1000) return res.status(400).json({ error: 'Minimum FD amount is ₹1,000' });
    const tenures = Object.keys(FD_RATES).map(Number);
    const closest = tenures.reduce((a, b) => Math.abs(b - tenure_months) < Math.abs(a - tenure_months) ? b : a);
    const rate = FD_RATES[closest] || 6.5;
    const maturity = fdMaturity(amount, rate, tenure_months);
    res.json({ interest_rate: rate, maturity_value: maturity, interest_earned: Math.round((maturity - amount) * 100) / 100 });
});

router.post('/fd/create', requireAuth, (req, res) => {
    const { amount, tenure_months, account_id, nominee_name } = req.body;
    if (!amount || amount < 1000) return res.status(400).json({ error: 'Minimum FD amount is ₹1,000' });
    if (!tenure_months || tenure_months < 1) return res.status(400).json({ error: 'Invalid tenure' });

    const accounts = query('SELECT id, balance FROM accounts WHERE id = @id AND user_id = @uid', { id: account_id, uid: req.user.id });
    if (!accounts.length) return res.status(404).json({ error: 'Account not found' });
    if (accounts[0].balance < amount) return res.status(400).json({ error: 'Insufficient balance' });

    const tenures = Object.keys(FD_RATES).map(Number);
    const closest = tenures.reduce((a, b) => Math.abs(b - tenure_months) < Math.abs(a - tenure_months) ? b : a);
    const rate = FD_RATES[closest] || 6.5;
    const maturity = fdMaturity(amount, rate, tenure_months);
    const maturity_date = new Date(Date.now() + tenure_months * 30 * 24 * 60 * 60 * 1000).toISOString();

    const newBal = accounts[0].balance - amount;
    query('UPDATE accounts SET balance = @b WHERE id = @id', { b: newBal, id: account_id });
    query(`INSERT INTO transactions (account_id, type, amount, balance_after, description) VALUES (@aid, 'fd_deposit', @amt, @bal, @desc)`,
        { aid: account_id, amt: amount, bal: newBal, desc: `Fixed Deposit - ${tenure_months} months @ ${rate}%` });
    query(`INSERT INTO fixed_deposits (user_id, account_id, deposit_type, amount, interest_rate, tenure_months, maturity_value, maturity_date, nominee_name)
           VALUES (@uid, @aid, 'FD', @amt, @rate, @tenure, @mat, @mdate, @nominee)`,
        { uid: req.user.id, aid: account_id, amt: amount, rate, tenure: tenure_months, mat: maturity, mdate: maturity_date, nominee: nominee_name || null });

    res.json({ message: 'Fixed Deposit created', interest_rate: rate, maturity_value: maturity, maturity_date });
});

router.post('/rd/create', requireAuth, (req, res) => {
    const { monthly_amount, tenure_months, account_id, nominee_name, auto_debit } = req.body;
    if (!monthly_amount || monthly_amount < 100) return res.status(400).json({ error: 'Minimum RD amount is ₹100/month' });
    if (!tenure_months || tenure_months < 6) return res.status(400).json({ error: 'Minimum RD tenure is 6 months' });

    const accounts = query('SELECT id FROM accounts WHERE id = @id AND user_id = @uid', { id: account_id, uid: req.user.id });
    if (!accounts.length) return res.status(404).json({ error: 'Account not found' });

    const maturity = rdMaturity(monthly_amount, RD_RATE, tenure_months);
    const maturity_date = new Date(Date.now() + tenure_months * 30 * 24 * 60 * 60 * 1000).toISOString();

    query(`INSERT INTO fixed_deposits (user_id, account_id, deposit_type, amount, monthly_amount, interest_rate, tenure_months, maturity_value, maturity_date, nominee_name, auto_debit)
           VALUES (@uid, @aid, 'RD', @amt, @monthly, @rate, @tenure, @mat, @mdate, @nominee, @auto_debit)`,
        { uid: req.user.id, aid: account_id, amt: monthly_amount * tenure_months, monthly: monthly_amount, rate: RD_RATE, tenure: tenure_months, mat: maturity, mdate: maturity_date, nominee: nominee_name || null, auto_debit: auto_debit ? 1 : 0 });

    res.json({ message: 'Recurring Deposit created', interest_rate: RD_RATE, maturity_value: maturity, monthly_amount, maturity_date });
});

router.get('/', requireAuth, (req, res) => {
    const deposits = query('SELECT * FROM fixed_deposits WHERE user_id = @uid ORDER BY created_at DESC', { uid: req.user.id });
    res.json({ deposits });
});

router.post('/:id/close', requireAuth, (req, res) => {
    const deposit = query('SELECT * FROM fixed_deposits WHERE id = @id AND user_id = @uid AND status = @status', { id: req.params.id, uid: req.user.id, status: 'active' });
    if (!deposit.length) return res.status(404).json({ error: 'Active deposit not found' });

    const d = deposit[0];
    const now = new Date();
    const created = new Date(d.created_at);
    const monthsHeld = Math.max(1, Math.floor((now - created) / (30 * 24 * 60 * 60 * 1000)));
    const penaltyRate = 1.0;
    const effectiveRate = Math.max(0, d.interest_rate - penaltyRate);
    let returnAmount;
    if (d.deposit_type === 'FD') {
        returnAmount = Math.round(fdMaturity(d.amount, effectiveRate, monthsHeld) * 100) / 100;
    } else {
        returnAmount = Math.round(d.monthly_amount * monthsHeld * (1 + effectiveRate / 100 * monthsHeld / 12) * 100) / 100;
    }

    const accounts = query('SELECT id, balance FROM accounts WHERE id = @id', { id: d.account_id });
    if (!accounts.length) return res.status(404).json({ error: 'Account not found' });

    const newBal = accounts[0].balance + returnAmount;
    query('UPDATE accounts SET balance = @b WHERE id = @id', { b: newBal, id: d.account_id });
    query('UPDATE fixed_deposits SET status = @status, closed_at = CURRENT_TIMESTAMP WHERE id = @id', { status: 'closed', id: d.id });
    query(`INSERT INTO transactions (account_id, type, amount, balance_after, description) VALUES (@aid, 'deposit', @amt, @bal, @desc)`,
        { aid: d.account_id, amt: returnAmount, bal: newBal, desc: `${d.deposit_type} premature closure (${monthsHeld}m held, ${penaltyRate}% penalty)` });

    res.json({ message: `${d.deposit_type} closed. ${formatINR(returnAmount)} credited to account.`, return_amount: returnAmount, balance: newBal });
});

function formatINR(n) { return '\u20b9' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2 }); }

module.exports = router;
