function requireAuth(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    const { query } = require('../config/db');
    const user = query('SELECT id, account_number, full_name, phone, email, aadhaar, pan, address, kyc_status, preferred_lang, created_at, last_login_at, dob, profile_photo FROM users WHERE id = @id', { id: req.session.userId });
    if (!user.length) {
        req.session.destroy();
        return res.status(401).json({ error: 'User not found' });
    }
    req.user = user[0];
    next();
}

module.exports = { requireAuth };
