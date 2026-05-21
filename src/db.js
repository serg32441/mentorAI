const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'leads.json');

function load() {
  if (!fs.existsSync(DB_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function save(data) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function isNew(leadId) {
  return !load()[leadId];
}

function saveLead(lead) {
  const data = load();
  if (!data[lead.id]) {
    data[lead.id] = lead;
    save(data);
  }
}

function markNotified(leadId) {
  const data = load();
  if (data[leadId]) {
    data[leadId].notified = true;
    save(data);
  }
}

function getAllLeads(limit = 50) {
  const data = load();
  return Object.values(data)
    .sort((a, b) => (b.scraped_at || '').localeCompare(a.scraped_at || ''))
    .slice(0, limit);
}

module.exports = { isNew, saveLead, markNotified, getAllLeads };
