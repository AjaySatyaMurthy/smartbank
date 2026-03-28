const path = require('path');
const fs = require('fs');

let db;

function init() {
    const Database = require('better-sqlite3');
    const dbPath = path.join(__dirname, '..', 'banking.db');
    db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');

    const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
    db.exec(schema);

    const migrations = [
        'ALTER TABLE users ADD COLUMN last_login_at DATETIME',
        'ALTER TABLE users ADD COLUMN dob DATE',
        'ALTER TABLE users ADD COLUMN profile_photo TEXT',
        'ALTER TABLE users ADD COLUMN preferred_lang VARCHAR(5) DEFAULT \'en\'',
        'ALTER TABLE fixed_deposits ADD COLUMN nominee_name TEXT',
        'ALTER TABLE fixed_deposits ADD COLUMN auto_debit INTEGER DEFAULT 0',
        'ALTER TABLE fixed_deposits ADD COLUMN closed_at DATETIME',
        'ALTER TABLE gold_deposits ADD COLUMN withdrawn_at DATETIME',
    ];
    for (const sql of migrations) {
        try { db.exec(sql); } catch(e) {
            if (!e.message.includes('duplicate column name')) throw e;
        }
    }

    console.log('SQLite database initialized');
}

function query(sql, params = {}) {
    const stmt = db.prepare(sql);
    if (sql.trimStart().toUpperCase().startsWith('SELECT')) {
        return stmt.all(params);
    }
    return stmt.run(params);
}

function getDb() {
    return db;
}

module.exports = { init, query, getDb };
