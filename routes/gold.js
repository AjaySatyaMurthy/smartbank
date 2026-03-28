const express = require('express');
const { query } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const router = express.Router();

const GOLD_RATE_PER_GRAM = { 18: 4500, 22: 5500, 24: 6200 };

router.get('/rates', (req, res) => {
    res.json({ rates: GOLD_RATE_PER_GRAM, unit: 'per gram' });
});

router.post('/deposit', requireAuth, (req, res) => {
    const { weight_grams, purity_carat } = req.body;
    if (!weight_grams || weight_grams <= 0) return res.status(400).json({ error: 'Invalid weight' });
    if (!GOLD_RATE_PER_GRAM[purity_carat]) return res.status(400).json({ error: 'Invalid purity. Use 18, 22, or 24' });

    const appraised_value = Math.round(weight_grams * GOLD_RATE_PER_GRAM[purity_carat] * 100) / 100;

    query(
        `INSERT INTO gold_deposits (user_id, weight_grams, purity_carat, appraised_value)
         VALUES (@user_id, @weight_grams, @purity_carat, @appraised_value)`,
        { user_id: req.user.id, weight_grams, purity_carat, appraised_value }
    );

    res.json({ message: 'Gold deposited successfully', appraised_value });
});

router.get('/deposits', requireAuth, (req, res) => {
    const deposits = query('SELECT * FROM gold_deposits WHERE user_id = @user_id ORDER BY deposited_at DESC', { user_id: req.user.id });
    res.json({ deposits });
});

router.post('/:id/withdraw', requireAuth, (req, res) => {
    const deposit = query('SELECT * FROM gold_deposits WHERE id = @id AND user_id = @uid AND status = @status', { id: req.params.id, uid: req.user.id, status: 'held' });
    if (!deposit.length) return res.status(404).json({ error: 'Gold deposit not found or not available for withdrawal' });

    query('UPDATE gold_deposits SET status = @status, withdrawn_at = CURRENT_TIMESTAMP WHERE id = @id', { status: 'returned', id: deposit[0].id });
    res.json({ message: 'Gold withdrawal successful. Please visit the branch to collect.', deposit: deposit[0] });
});

router.post('/:id/convert', requireAuth, (req, res) => {
    const deposit = query('SELECT * FROM gold_deposits WHERE id = @id AND user_id = @uid AND status = @status', { id: req.params.id, uid: req.user.id, status: 'held' });
    if (!deposit.length) return res.status(404).json({ error: 'Gold deposit not found or not available' });

    const currentRate = GOLD_RATE_PER_GRAM[deposit[0].purity_carat];
    const currentValue = Math.round(deposit[0].weight_grams * currentRate * 100) / 100;

    const accounts = query('SELECT id, balance FROM accounts WHERE user_id = @uid LIMIT 1', { uid: req.user.id });
    if (!accounts.length) return res.status(404).json({ error: 'No account found' });

    const newBal = accounts[0].balance + currentValue;
    query('UPDATE accounts SET balance = @b WHERE id = @id', { b: newBal, id: accounts[0].id });
    query('UPDATE gold_deposits SET status = @status, withdrawn_at = CURRENT_TIMESTAMP WHERE id = @id', { status: 'converted', id: deposit[0].id });
    query(`INSERT INTO transactions (account_id, type, amount, balance_after, description) VALUES (@aid, 'deposit', @amt, @bal, @desc)`,
        { aid: accounts[0].id, amt: currentValue, bal: newBal, desc: `Gold converted to cash (${deposit[0].weight_grams}g ${deposit[0].purity_carat}K)` });

    res.json({ message: 'Gold converted to cash successfully', credited_amount: currentValue, balance: newBal });
});

module.exports = router;
