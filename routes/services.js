const express = require('express');
const { query } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const router = express.Router();

const VALID_TYPES = ['kyc_update', 'pan_link', 'aadhaar_link', 'atm_card', 'cheque_book', 'complaint', 'bill_payment', 'passbook_update'];

router.post('/request', requireAuth, (req, res) => {
    const { type, details } = req.body;
    if (!VALID_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid service type' });

    if (type === 'pan_link' && details) {
        query('UPDATE users SET pan = @pan WHERE id = @id', { pan: details, id: req.user.id });
    }
    if (type === 'aadhaar_link' && details) {
        query('UPDATE users SET aadhaar = @aadhaar WHERE id = @id', { aadhaar: details, id: req.user.id });
    }
    if (type === 'kyc_update') {
        query('UPDATE users SET kyc_status = @status WHERE id = @id', { status: 'verified', id: req.user.id });
    }

    query(
        `INSERT INTO service_requests (user_id, type, details) VALUES (@user_id, @type, @details)`,
        { user_id: req.user.id, type, details: details || null }
    );

    res.json({ message: 'Service request submitted successfully' });
});

router.get('/requests', requireAuth, (req, res) => {
    const requests = query('SELECT * FROM service_requests WHERE user_id = @user_id ORDER BY created_at DESC', { user_id: req.user.id });
    res.json({ requests });
});

module.exports = router;
