const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const readline = require('readline');

const SESSION_PATH = path.join(__dirname, '..', 'data', 'session.json');
const LOGIN_URL = 'https://prm.profi.ru/backoffice/n.php';

async function waitForUserInput(prompt) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function login(page, context) {
  const phone = process.env.PROFI_PHONE;
  if (!phone) throw new Error('PROFI_PHONE must be set in .env');

  console.log('Открываю страницу входа...');
  await page.goto(LOGIN_URL, { waitUntil: 'networkidle' });

  // Fill phone number
  const phoneInput = await page.waitForSelector(
    'input[type="tel"], input[name="phone"], input[placeholder*="телефон"], input[placeholder*="номер"]',
    { timeout: 10000 }
  );
  await phoneInput.fill(phone);

  // Click send SMS / next button
  await page.click('button[type="submit"], button:has-text("Войти"), button:has-text("Далее"), button:has-text("Получить код")');

  // Check if there's a password field (no SMS needed)
  const hasPassword = await page.waitForSelector('input[type="password"]', { timeout: 5000 }).catch(() => null);

  if (hasPassword) {
    const password = process.env.PROFI_PASSWORD || '';
    if (!password) throw new Error('PROFI_PASSWORD must be set in .env');
    await hasPassword.fill(password);
    await page.click('button[type="submit"]');
  } else {
    // SMS code required — browser is visible, user types it
    console.log('\n>>> Введи SMS-код в браузере, который открылся на экране.');
    console.log('>>> Когда войдёшь в личный кабинет — вернись сюда и нажми Enter.\n');
    await waitForUserInput('Нажми Enter после того как вошёл в аккаунт: ');
  }

  // Wait until we're inside the dashboard (not on login page)
  await page.waitForURL((url) => !url.href.includes('login') && !url.href.includes('n.php'), {
    timeout: 30000,
  }).catch(() => {});

  console.log('Вход выполнен. Сохраняю сессию...');
  await saveSession(context);
  console.log('Сессия сохранена — при следующем запуске SMS не понадобится.');
}

async function saveSession(context) {
  const state = await context.storageState();
  fs.mkdirSync(path.dirname(SESSION_PATH), { recursive: true });
  fs.writeFileSync(SESSION_PATH, JSON.stringify(state, null, 2));
}

async function isSessionValid(page) {
  try {
    await page.goto(process.env.LEADS_URL || LOGIN_URL, { waitUntil: 'networkidle', timeout: 20000 });
    const url = page.url();
    return !url.includes('n.php') && !url.includes('login');
  } catch {
    return false;
  }
}

async function scrapeLeads() {
  const leadsUrl = process.env.LEADS_URL || 'https://prm.profi.ru/backoffice/';

  const hasSession = fs.existsSync(SESSION_PATH);

  // First run or session expired — show browser so user can enter SMS
  const headless = hasSession ? process.env.HEADLESS !== 'false' : false;

  if (!hasSession) {
    console.log('Первый запуск — браузер откроется на экране для входа по SMS.');
  }

  const contextOptions = {};
  if (hasSession) {
    contextOptions.storageState = SESSION_PATH;
    console.log('Использую сохранённую сессию.');
  }

  const browser = await chromium.launch({ headless, args: ['--start-maximized'] });
  const context = await browser.newContext({
    ...contextOptions,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();

  try {
    const valid = await isSessionValid(page);

    if (!valid) {
      // Session expired or first run
      if (hasSession) {
        console.log('Сессия устарела. Выполняю вход заново...');
        fs.unlinkSync(SESSION_PATH);
      }
      await login(page, context);
      await page.goto(leadsUrl, { waitUntil: 'networkidle' });
    }

    await autoScroll(page);

    const leads = await extractLeads(page, leadsUrl);
    const allLeads = [...leads];

    let nextPage = await getNextPageUrl(page);
    while (nextPage && allLeads.length < 200) {
      console.log(`Следующая страница: ${nextPage}`);
      await page.goto(nextPage, { waitUntil: 'networkidle' });
      await autoScroll(page);
      const more = await extractLeads(page, nextPage);
      allLeads.push(...more);
      nextPage = await getNextPageUrl(page);
    }

    console.log(`Всего заявок найдено: ${allLeads.length}`);
    return allLeads;
  } catch (err) {
    const screenshotPath = path.join(__dirname, '..', 'data', 'error.png');
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.error(`Ошибка. Скриншот страницы сохранён: ${screenshotPath}`);
    throw err;
  } finally {
    await browser.close();
  }
}

async function extractLeads(page, baseUrl) {
  return page.evaluate((base) => {
    const results = [];

    const selectors = [
      '[class*="order-card"]',
      '[class*="OrderCard"]',
      '[class*="lead-card"]',
      '[class*="LeadCard"]',
      '[data-qa*="order"]',
      '[class*="request-card"]',
      '[class*="task-card"]',
      '[class*="Request"]',
      'article',
      'tr[data-id]',
      '.order',
    ];

    let cards = [];
    for (const sel of selectors) {
      const found = document.querySelectorAll(sel);
      if (found.length > 0) {
        cards = Array.from(found);
        break;
      }
    }

    for (const card of cards) {
      const linkEl = card.querySelector('a[href]');
      const href = linkEl ? linkEl.getAttribute('href') : null;
      const url = href
        ? href.startsWith('http')
          ? href
          : `https://prm.profi.ru${href}`
        : base;

      const idMatch = url.match(/\/(\d+)\/?/) || card.dataset.id;
      const id = idMatch ? (Array.isArray(idMatch) ? idMatch[1] : idMatch) : btoa(url).slice(0, 20);

      const titleEl = card.querySelector('h2, h3, [class*="title"], [class*="Title"], [class*="name"], [class*="subject"]');
      const title = titleEl ? titleEl.innerText.trim() : '';

      const descEl = card.querySelector('[class*="description"], [class*="text"], [class*="body"], p');
      const description = descEl ? descEl.innerText.trim() : '';

      const priceEl = card.querySelector('[class*="price"], [class*="budget"], [class*="cost"]');
      const price = priceEl ? priceEl.innerText.trim() : '';

      const locationEl = card.querySelector('[class*="location"], [class*="city"], [class*="address"]');
      const location = locationEl ? locationEl.innerText.trim() : '';

      const categoryEl = card.querySelector('[class*="category"], [class*="tag"], [class*="service"]');
      const category = categoryEl ? categoryEl.innerText.trim() : '';

      const dateEl = card.querySelector('time, [class*="date"], [class*="time"]');
      const published_at = dateEl ? dateEl.getAttribute('datetime') || dateEl.innerText.trim() : '';

      if (title) {
        results.push({ id, title, description, category, price, location, url, published_at });
      }
    }

    return results;
  }, baseUrl);
}

async function getNextPageUrl(page) {
  return page.evaluate(() => {
    const next = document.querySelector(
      'a[rel="next"], [class*="pagination"] a[aria-label*="след"], [class*="next"]:not([disabled])'
    );
    if (!next) return null;
    const href = next.getAttribute('href');
    if (!href) return null;
    return href.startsWith('http') ? href : `https://prm.profi.ru${href}`;
  });
}

async function autoScroll(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      let totalHeight = 0;
      const distance = 400;
      const timer = setInterval(() => {
        window.scrollBy(0, distance);
        totalHeight += distance;
        if (totalHeight >= document.body.scrollHeight - window.innerHeight) {
          clearInterval(timer);
          resolve();
        }
      }, 200);
    });
  });
}

module.exports = { scrapeLeads };
