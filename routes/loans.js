const express = require('express');
const { query } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const router = express.Router();

const LOAN_RATES = {
    agriculture: 4.0,
    personal: 10.5,
    gold: 7.0,
    home: 8.5
};

function calculateEMI(principal, annualRate, tenureMonths) {
    const r = annualRate / 12 / 100;
    if (r === 0) return principal / tenureMonths;
    return (principal * r * Math.pow(1 + r, tenureMonths)) / (Math.pow(1 + r, tenureMonths) - 1);
}

router.post('/apply', requireAuth, (req, res) => {
    const { loan_type, principal, tenure_months, gold_deposit_id } = req.body;

    if (!LOAN_RATES[loan_type]) return res.status(400).json({ error: 'Invalid loan type' });
    if (!principal || principal <= 0) return res.status(400).json({ error: 'Invalid principal amount' });
    if (!tenure_months || tenure_months <= 0) return res.status(400).json({ error: 'Invalid tenure' });

    if (loan_type === 'gold' && gold_deposit_id) {
        const gd = query('SELECT id, status FROM gold_deposits WHERE id = @id AND user_id = @user_id', { id: gold_deposit_id, user_id: req.user.id });
        if (!gd.length || gd[0].status !== 'held') {
            return res.status(400).json({ error: 'Invalid gold deposit' });
        }
        query('UPDATE gold_deposits SET status = @status WHERE id = @id', { status: 'pledged', id: gold_deposit_id });
    }

    const rate = LOAN_RATES[loan_type];
    const emi = Math.round(calculateEMI(principal, rate, tenure_months) * 100) / 100;

    query(
        `INSERT INTO loans (user_id, loan_type, principal, interest_rate, tenure_months, emi, balance_due, status, gold_deposit_id)
         VALUES (@user_id, @loan_type, @principal, @interest_rate, @tenure_months, @emi, @balance_due, 'approved', @gold_deposit_id)`,
        {
            user_id: req.user.id, loan_type, principal, interest_rate: rate,
            tenure_months, emi, balance_due: emi * tenure_months,
            gold_deposit_id: gold_deposit_id || null
        }
    );

    res.json({ message: 'Loan approved', emi, interest_rate: rate });
});

router.get('/', requireAuth, (req, res) => {
    const loans = query('SELECT * FROM loans WHERE user_id = @user_id ORDER BY created_at DESC', { user_id: req.user.id });
    res.json({ loans });
});

router.get('/:id', requireAuth, (req, res) => {
    const loans = query('SELECT * FROM loans WHERE id = @id AND user_id = @user_id', { id: req.params.id, user_id: req.user.id });
    if (!loans.length) return res.status(404).json({ error: 'Loan not found' });

    const repayments = query('SELECT * FROM loan_repayments WHERE loan_id = @loan_id ORDER BY paid_at ASC', { loan_id: req.params.id });

    const l = loans[0];
    const r = l.interest_rate / 12 / 100;
    const schedule = [];
    let outstanding = l.principal;
    for (let i = 1; i <= l.tenure_months; i++) {
        const interestComponent = Math.round(outstanding * r * 100) / 100;
        const principalComponent = Math.round((l.emi - interestComponent) * 100) / 100;
        outstanding = Math.max(0, outstanding - principalComponent);
        const paid = repayments[i - 1] || null;
        schedule.push({ month: i, emi: l.emi, principal: principalComponent, interest: interestComponent, outstanding: Math.round(outstanding * 100) / 100, paid: !!paid, paid_at: paid ? paid.paid_at : null });
    }

    res.json({ loan: loans[0], repayments, schedule });
});

router.post('/:id/repay', requireAuth, (req, res) => {
    const { amount } = req.body;
    if (!amount || amount <= 0) return res.status(400).json({ error: 'Invalid amount' });

    const loans = query('SELECT * FROM loans WHERE id = @id AND user_id = @user_id AND status = @status', { id: req.params.id, user_id: req.user.id, status: 'approved' });
    if (!loans.length) return res.status(404).json({ error: 'Active loan not found' });

    const loan = loans[0];
    const newBalance = Math.max(0, loan.balance_due - amount);

    query('UPDATE loans SET balance_due = @balance, status = @status WHERE id = @id', {
        balance: newBalance,
        status: newBalance === 0 ? 'closed' : 'approved',
        id: loan.id
    });

    query('INSERT INTO loan_repayments (loan_id, amount) VALUES (@loan_id, @amount)', { loan_id: loan.id, amount });

    if (newBalance === 0 && loan.gold_deposit_id) {
        query('UPDATE gold_deposits SET status = @status WHERE id = @id', { status: 'returned', id: loan.gold_deposit_id });
    }

    res.json({ message: 'Repayment recorded', balance_due: newBalance });
});

module.exports = router;
