const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const SESSION_PATH = path.join(__dirname, '..', 'data', 'session.json');

async function login(page) {
  const email = process.env.PROFI_EMAIL;
  const password = process.env.PROFI_PASSWORD;

  if (!email || !password) {
    throw new Error('PROFI_EMAIL and PROFI_PASSWORD must be set in .env');
  }

  console.log('Logging in to profi.ru...');
  await page.goto('https://profi.ru/login/', { waitUntil: 'networkidle' });

  // Fill email field
  await page.fill('input[type="email"], input[name="email"], input[placeholder*="почт"], input[placeholder*="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');

  // Wait for redirect to dashboard
  await page.waitForURL(/profi\.ru\/(pro|profile|dashboard)/, { timeout: 15000 });
  console.log('Login successful.');
}

async function saveSession(context) {
  const state = await context.storageState();
  fs.mkdirSync(path.dirname(SESSION_PATH), { recursive: true });
  fs.writeFileSync(SESSION_PATH, JSON.stringify(state, null, 2));
}

async function scrapeLeads() {
  const headless = process.env.HEADLESS !== 'false';
  const leadsUrl = process.env.LEADS_URL || 'https://profi.ru/pro/leads/';

  const launchOptions = { headless };
  const contextOptions = {};

  // Reuse saved session if available
  if (fs.existsSync(SESSION_PATH)) {
    contextOptions.storageState = SESSION_PATH;
    console.log('Using saved session.');
  }

  const browser = await chromium.launch(launchOptions);
  const context = await browser.newContext({
    ...contextOptions,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();

  try {
    // Check if session is valid
    await page.goto(leadsUrl, { waitUntil: 'networkidle' });
    const isLoginPage = page.url().includes('/login');

    if (isLoginPage) {
      await login(page);
      await page.goto(leadsUrl, { waitUntil: 'networkidle' });
      await saveSession(context);
    }

    // Scroll to load lazy content
    await autoScroll(page);

    const leads = await extractLeads(page, leadsUrl);

    // Try to go through pagination
    const allLeads = [...leads];
    let nextPage = await getNextPageUrl(page);
    while (nextPage && allLeads.length < 200) {
      console.log(`Going to next page: ${nextPage}`);
      await page.goto(nextPage, { waitUntil: 'networkidle' });
      await autoScroll(page);
      const more = await extractLeads(page, nextPage);
      allLeads.push(...more);
      nextPage = await getNextPageUrl(page);
    }

    console.log(`Total leads found: ${allLeads.length}`);
    return allLeads;
  } catch (err) {
    // Save screenshot for debugging
    const screenshotPath = path.join(__dirname, '..', 'data', 'error.png');
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.error(`Error. Screenshot saved: ${screenshotPath}`);
    throw err;
  } finally {
    await browser.close();
  }
}

async function extractLeads(page, baseUrl) {
  return page.evaluate((base) => {
    const results = [];

    // profi.ru uses various selectors depending on the page version
    // We try multiple common patterns
    const selectors = [
      '[class*="order-card"]',
      '[class*="OrderCard"]',
      '[class*="lead-card"]',
      '[class*="LeadCard"]',
      '[data-qa*="order"]',
      '[class*="request-card"]',
      'article[class*="card"]',
      '[class*="task-card"]',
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
      // Extract ID from link or data attribute
      const linkEl = card.querySelector('a[href]');
      const href = linkEl ? linkEl.getAttribute('href') : null;
      const url = href ? (href.startsWith('http') ? href : `https://profi.ru${href}`) : base;

      // Generate stable ID from URL or text
      const idMatch = url.match(/\/(\d+)\/?/);
      const id = idMatch ? idMatch[1] : btoa(url).slice(0, 20);

      const titleEl =
        card.querySelector('h2, h3, [class*="title"], [class*="Title"], [class*="name"]');
      const title = titleEl ? titleEl.innerText.trim() : 'Без названия';

      const descEl = card.querySelector(
        '[class*="description"], [class*="Description"], [class*="text"], p'
      );
      const description = descEl ? descEl.innerText.trim() : '';

      const priceEl = card.querySelector('[class*="price"], [class*="Price"], [class*="budget"]');
      const price = priceEl ? priceEl.innerText.trim() : '';

      const locationEl = card.querySelector(
        '[class*="location"], [class*="Location"], [class*="city"], [class*="address"]'
      );
      const location = locationEl ? locationEl.innerText.trim() : '';

      const categoryEl = card.querySelector(
        '[class*="category"], [class*="Category"], [class*="tag"]'
      );
      const category = categoryEl ? categoryEl.innerText.trim() : '';

      const dateEl = card.querySelector('time, [class*="date"], [class*="Date"], [class*="time"]');
      const published_at = dateEl
        ? dateEl.getAttribute('datetime') || dateEl.innerText.trim()
        : '';

      if (title && title !== 'Без названия') {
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
    return href.startsWith('http') ? href : `https://profi.ru${href}`;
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
