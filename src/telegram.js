const TelegramBot = require('node-telegram-bot-api');

let bot;

function getBot() {
  if (!bot) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || token.includes('xxxxxxx')) {
      throw new Error('TELEGRAM_BOT_TOKEN not configured in .env');
    }
    bot = new TelegramBot(token);
  }
  return bot;
}

async function sendLead(lead) {
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!chatId) {
    throw new Error('TELEGRAM_CHAT_ID not configured in .env');
  }

  const keywords = lead.matched_keywords ? `\n🏷 *Ключевые слова:* ${lead.matched_keywords}` : '';
  const price = lead.price ? `\n💰 *Цена:* ${lead.price}` : '';
  const location = lead.location ? `\n📍 *Место:* ${lead.location}` : '';
  const category = lead.category ? `\n📂 *Категория:* ${lead.category}` : '';
  const desc = lead.description
    ? `\n\n${lead.description.slice(0, 300)}${lead.description.length > 300 ? '...' : ''}`
    : '';

  const text =
    `🆕 *Новая заявка на проф.ру*\n\n` +
    `*${escapeMarkdown(lead.title)}*` +
    `${category}${price}${location}${keywords}` +
    `${desc ? `\n${escapeMarkdown(desc)}` : ''}` +
    `\n\n[Открыть заявку](${lead.url})`;

  await getBot().sendMessage(chatId, text, {
    parse_mode: 'Markdown',
    disable_web_page_preview: false,
  });
}

async function sendSummary(count) {
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!chatId) return;
  const text =
    count > 0
      ? `✅ Сбор завершён. Найдено новых подходящих заявок: *${count}*`
      : `ℹ️ Сбор завершён. Новых подходящих заявок нет.`;
  await getBot().sendMessage(chatId, text, { parse_mode: 'Markdown' });
}

function escapeMarkdown(text) {
  return text.replace(/([_*[\]()~`>#+=|{}.!\\-])/g, '\\$1');
}

module.exports = { sendLead, sendSummary };
