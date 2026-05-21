const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const readline = require('readline');

const SESSION_PATH = path.join(__dirname, '..', 'data', 'session.json');

async function waitForEnter() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question('Нажми Enter после того как вошёл в личный кабинет: ', () => {
      rl.close();
      resolve();
    });
  });
}

async function login(page, context) {
  const phone = process.env.PROFI_PHONE;
  if (!phone) throw new Error('PROFI_PHONE не указан в .env');

  console.log('Открываю страницу входа...');
  await page.goto('https://prm.profi.ru/backoffice/n.php', { waitUntil: 'load', timeout: 30000 });

  // Wait for phone input to appear
  const phoneInput = await page.waitForSelector(
    'input[type="tel"], input[name="phone"], input[placeholder*="телефон"], input[placeholder*="номер"], input[placeholder*="Телефон"]',
    { timeout: 15000 }
  ).catch(() => null);

  if (phoneInput) {
    await phoneInput.fill(phone);
    await page.click('button[type="submit"], button:has-text("Войти"), button:has-text("Далее"), button:has-text("Получить код"), button:has-text("Продолжить")');
  }

  console.log('\n=================================================');
  console.log('>>> Браузер открыт. Введи SMS-код на экране.');
  console.log('>>> Дождись загрузки личного кабинета.');
  console.log('>>> Потом вернись СЮДА и нажми Enter.');
  console.log('=================================================\n');

  await waitForEnter();

  console.log('Сохраняю сессию...');
  const state = await context.storageState();
  fs.mkdirSync(path.dirname(SESSION_PATH), { recursive: true });
  fs.writeFileSync(SESSION_PATH, JSON.stringify(state, null, 2));
  console.log('Сессия сохранена! При следующем запуске SMS не нужен.\n');
}

async function scrapeLeads() {
  const leadsUrl = process.env.LEADS_URL || 'https://prm.profi.ru/backoffice/';
  const hasSession = fs.existsSync(SESSION_PATH);

  // Show browser on first run (no session), hide on subsequent runs
  const headless = hasSession ? process.env.HEADLESS !== 'false' : false;

  const contextOptions = hasSession ? { storageState: SESSION_PATH } : {};

  if (!hasSession) {
    console.log('Первый запуск — браузер откроется на экране для входа.\n');
  } else {
    console.log('Использую сохранённую сессию.');
  }

  const browser = await chromium.launch({ headless });
  const context = await browser.newContext({
    ...contextOptions,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();

  try {
    if (!hasSession) {
      // First run — go straight to login
      await login(page, context);
      await page.goto(leadsUrl, { waitUntil: 'load', timeout: 30000 });
    } else {
      // Check if saved session still works
      await page.goto(leadsUrl, { waitUntil: 'load', timeout: 30000 });
      const url = page.url();
      if (url.includes('n.php') || url.includes('login')) {
        console.log('Сессия устарела, вхожу заново...');
        fs.unlinkSync(SESSION_PATH);
        await login(page, context);
        await page.goto(leadsUrl, { waitUntil: 'load', timeout: 30000 });
      }
    }

    await autoScroll(page);
    const allLeads = await extractLeads(page, leadsUrl);

    let nextPage = await getNextPageUrl(page);
    while (nextPage && allLeads.length < 200) {
      console.log(`Следующая страница: ${nextPage}`);
      await page.goto(nextPage, { waitUntil: 'load', timeout: 30000 });
      await autoScroll(page);
      allLeads.push(...(await extractLeads(page, nextPage)));
      nextPage = await getNextPageUrl(page);
    }

    console.log(`Всего заявок найдено: ${allLeads.length}`);
    return allLeads;
  } catch (err) {
    const screenshotPath = path.join(__dirname, '..', 'data', 'error.png');
    try { await page.screenshot({ path: screenshotPath, fullPage: true }); } catch {}
    console.error('Ошибка. Скриншот:', screenshotPath);
    throw err;
  } finally {
    await browser.close();
  }
}

async function extractLeads(page, baseUrl) {
  return page.evaluate((base) => {
    const selectors = [
      '[class*="order-card"]', '[class*="OrderCard"]',
      '[class*="lead-card"]',  '[class*="request-card"]',
      '[class*="task-card"]',  '[class*="Request"]',
      'article', 'tr[data-id]', '.order',
    ];
    let cards = [];
    for (const sel of selectors) {
      const found = document.querySelectorAll(sel);
      if (found.length > 0) { cards = Array.from(found); break; }
    }
    return cards.map((card) => {
      const linkEl = card.querySelector('a[href]');
      const href = linkEl ? linkEl.getAttribute('href') : null;
      const url = href ? (href.startsWith('http') ? href : `https://prm.profi.ru${href}`) : base;
      const idMatch = url.match(/\/(\d+)\/?/);
      const id = idMatch ? idMatch[1] : btoa(url).slice(0, 20);
      const get = (s) => { const el = card.querySelector(s); return el ? el.innerText.trim() : ''; };
      const title = get('h2, h3, [class*="title"], [class*="name"], [class*="subject"]');
      if (!title) return null;
      return {
        id, title, url,
        description: get('[class*="description"], [class*="text"], [class*="body"], p'),
        price:    get('[class*="price"], [class*="budget"], [class*="cost"]'),
        location: get('[class*="location"], [class*="city"], [class*="address"]'),
        category: get('[class*="category"], [class*="tag"], [class*="service"]'),
        published_at: (() => {
          const d = card.querySelector('time, [class*="date"]');
          return d ? d.getAttribute('datetime') || d.innerText.trim() : '';
        })(),
      };
    }).filter(Boolean);
  }, baseUrl);
}

async function getNextPageUrl(page) {
  return page.evaluate(() => {
    const next = document.querySelector('a[rel="next"], [class*="next"]:not([disabled])');
    if (!next) return null;
    const href = next.getAttribute('href');
    return href ? (href.startsWith('http') ? href : `https://prm.profi.ru${href}`) : null;
  });
}

async function autoScroll(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      let h = 0;
      const t = setInterval(() => {
        window.scrollBy(0, 400);
        h += 400;
        if (h >= document.body.scrollHeight - window.innerHeight) {
          clearInterval(t);
          resolve();
        }
      }, 200);
    });
  });
}

module.exports = { scrapeLeads };
