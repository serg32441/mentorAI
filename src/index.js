require('dotenv').config();
const { scrapeLeads } = require('./scraper');
const { isNew, saveLead, markNotified } = require('./db');
const { getKeywords, matchesKeywords } = require('./filter');
const { sendLead, sendSummary } = require('./telegram');

async function run() {
  console.log('=== profi.ru leads scraper starting ===');
  const keywords = getKeywords();
  console.log(`Keywords: ${keywords.length ? keywords.join(', ') : '(all leads)'}`);

  let leads;
  try {
    leads = await scrapeLeads();
  } catch (err) {
    console.error('Scraping failed:', err.message);
    process.exit(1);
  }

  const useTelegram =
    process.env.TELEGRAM_BOT_TOKEN &&
    !process.env.TELEGRAM_BOT_TOKEN.includes('xxxxxxx') &&
    process.env.TELEGRAM_CHAT_ID;

  let newCount = 0;

  for (const lead of leads) {
    if (!isNew(lead.id)) continue;

    const { match, found } = matchesKeywords(lead, keywords);
    if (!match) continue;

    const now = new Date().toISOString();
    saveLead({
      ...lead,
      scraped_at: now,
      matched_keywords: found.join(', '),
      notified: 0,
    });

    newCount++;
    console.log(`[NEW] ${lead.title} | ${lead.url}`);

    if (useTelegram) {
      try {
        await sendLead({ ...lead, matched_keywords: found.join(', ') });
        markNotified(lead.id);
      } catch (err) {
        console.warn('Telegram send failed:', err.message);
      }
    }
  }

  console.log(`\nDone. New matching leads: ${newCount}`);

  if (useTelegram) {
    try {
      await sendSummary(newCount);
    } catch (err) {
      console.warn('Telegram summary failed:', err.message);
    }
  }
}

run();
