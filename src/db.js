const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'leads.db');

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.exec(`
      CREATE TABLE IF NOT EXISTS leads (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        category TEXT,
        price TEXT,
        location TEXT,
        url TEXT,
        published_at TEXT,
        scraped_at TEXT NOT NULL,
        matched_keywords TEXT,
        notified INTEGER DEFAULT 0
      );
    `);
  }
  return db;
}

function isNew(leadId) {
  const row = getDb().prepare('SELECT id FROM leads WHERE id = ?').get(leadId);
  return !row;
}

function saveLead(lead) {
  const stmt = getDb().prepare(`
    INSERT OR IGNORE INTO leads
      (id, title, description, category, price, location, url, published_at, scraped_at, matched_keywords, notified)
    VALUES
      (@id, @title, @description, @category, @price, @location, @url, @published_at, @scraped_at, @matched_keywords, @notified)
  `);
  stmt.run(lead);
}

function markNotified(leadId) {
  getDb().prepare('UPDATE leads SET notified = 1 WHERE id = ?').run(leadId);
}

function getUnnotified() {
  return getDb().prepare('SELECT * FROM leads WHERE notified = 0').all();
}

function getAllLeads(limit = 50) {
  return getDb().prepare('SELECT * FROM leads ORDER BY scraped_at DESC LIMIT ?').all(limit);
}

module.exports = { isNew, saveLead, markNotified, getUnnotified, getAllLeads };
