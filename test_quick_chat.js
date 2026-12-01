const { chromium } = require('C:/Users/prati/.cache/jury/node_modules/playwright');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const EXPECTED_MESSAGES = [
  'jaldi khel',
  'so gaya kya',
  'tumse na ho payega',
  'loveday ❤️',
  'abe saal',
  'aur kitne der',
  'BC',
  'MC'
];

const SHOTS_DIR = 'C:/Users/prati/.gemini/antigravity/brain/8ba9dd00-fec2-4016-920e-44c60bb11030/quick_chat_shots';
fs.mkdirSync(SHOTS_DIR, { recursive: true });

async function waitForServer(port, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) return true;
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not start in time');
}

(async () => {
  const port = 3099;
  const serverProc = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore'
  });

  let browser;
  try {
    await waitForServer(port);
    const baseUrl = `http://127.0.0.1:${port}/Rummy.html`;

    browser = await chromium.launch({
      executablePath: 'C:/Users/prati/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe',
      headless: true
    });

    // ==================== 1. SINGLE-CLIENT INTERACTIONS & RESPONSIVE CHECKS ====================
    const ctx1 = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true });
    const page1 = await ctx1.newPage();
    await page1.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    // Create room, add a bot, and start deal
    await page1.fill('#nm', 'Aarav');
    await page1.click('[data-a="create"]');
    await page1.waitForSelector('[data-a="addbot"]');
    await page1.click('[data-a="addbot"]');
    await page1.waitForFunction(() => {
      const btn = document.querySelector('[data-a="start"]');
      return btn && !btn.disabled;
    });
    await page1.click('[data-a="start"]');
    await page1.waitForSelector('.table-dealer-anchor');
    // Wait for deal animation lock to settle
    await page1.waitForTimeout(1600);

    // Clear any initial deal bubble so we can assert clean message sends
    await page1.evaluate(() => {
      const b = document.getElementById('bubble');
      if (b) b.remove();
    });

    // Test 1: Click dealer opens radial menu
    await page1.click('.table-dealer-anchor');
    await page1.waitForSelector('#quickchat-wheel');
    let isOpen = await page1.evaluate(() => window.__RR.reactOpen);
    assert.strictEqual(isOpen, true, 'Dealer click must open radial menu');

    // Capture screenshot of open radial menu on 844x390 landscape
    await page1.waitForTimeout(250);
    await page1.screenshot({ path: path.join(SHOTS_DIR, 'quickchat_844x390.png') });

    // Test 2: All 8 messages are visible and selectable
    const labels = await page1.evaluate(() => {
      return Array.from(document.querySelectorAll('.qc-wedge')).map((g) => g.getAttribute('aria-label'));
    });
    assert.deepStrictEqual(labels, EXPECTED_MESSAGES, 'All 8 predefined messages must be present in order');

    // Test 3: X button closes menu without sending anything
    await page1.click('.qc-close-btn');
    await page1.waitForFunction(() => !document.getElementById('quickchat-wheel'));
    assert.strictEqual(await page1.evaluate(() => window.__RR.reactOpen), false, 'X must close menu');
    assert.strictEqual(await page1.evaluate(() => !!document.getElementById('bubble')), false, 'X must not send a message');

    // Test 4: Reopen and click outside (backdrop) closes without sending
    await page1.click('.table-dealer-anchor');
    await page1.waitForSelector('#quickchat-wheel');
    await page1.mouse.click(20, 200);
    await page1.waitForFunction(() => !document.getElementById('quickchat-wheel'));
    assert.strictEqual(await page1.evaluate(() => !!document.getElementById('bubble')), false, 'Outside click must not send a message');

    // Test 5: Reopen and click center dealer medallion toggles closed without sending
    await page1.click('.table-dealer-anchor');
    await page1.waitForSelector('#quickchat-wheel');
    await page1.click('.qc-center-medallion');
    await page1.waitForFunction(() => !document.getElementById('quickchat-wheel'));
    assert.strictEqual(await page1.evaluate(() => !!document.getElementById('bubble')), false, 'Toggling dealer closed must not send a message');

    // Test 6: Selecting a message sends exactly one message & displays via existing .dealer-bubble
    await page1.click('.table-dealer-anchor');
    await page1.waitForSelector('#quickchat-wheel');
    await page1.click('.qc-wedge[data-idx="0"]'); // "jaldi khel"
    await page1.waitForFunction(() => !document.getElementById('quickchat-wheel'));
    await page1.waitForSelector('#bubble.dealer-bubble .dealer-bubble-card');
    await page1.waitForTimeout(200);
    await page1.screenshot({ path: path.join(SHOTS_DIR, 'quickchat_sent_bubble_844x390.png') });
    const bubbleText = await page1.textContent('#bubble.dealer-bubble .dealer-bubble-card');
    assert.strictEqual(bubbleText, 'jaldi khel', 'Selected message must appear in existing .dealer-bubble');

    // Test 7: Existing game controls & card interactions still work
    const stockExists = await page1.evaluate(() => !!document.querySelector('[data-a="stock"]'));
    assert.strictEqual(stockExists, true, 'Stock pile must remain intact');
    const firstCard = await page1.locator('#hand [data-card]').first();
    await firstCard.click();
    const selCount = await page1.evaluate(() => document.querySelectorAll('#hand .card.sel').length);
    assert.strictEqual(selCount, 1, 'Card selection must still work normally');

    // Test 8: Responsive bounds check across viewports
    for (const vp of [
      { width: 640, height: 360 },
      { width: 740, height: 360 },
      { width: 844, height: 390 },
      { width: 932, height: 430 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 }
    ]) {
      await page1.setViewportSize(vp);
      await page1.click('.table-dealer-anchor');
      await page1.waitForSelector('#quickchat-wheel');
      const rect = await page1.evaluate(() => {
        const r = document.getElementById('quickchat-wheel').getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      });
      assert(rect.left >= -1 && rect.top >= -1 && rect.right <= vp.width + 1 && rect.bottom <= vp.height + 1,
        `Wheel out of bounds at ${vp.width}x${vp.height}: ${JSON.stringify(rect)}`);
      if (vp.width === 1440) {
        await page1.waitForTimeout(250);
        await page1.screenshot({ path: path.join(SHOTS_DIR, 'quickchat_1440x900.png') });
      }
      await page1.click('.qc-close-btn');
      await page1.waitForFunction(() => !document.getElementById('quickchat-wheel'));
    }

    // ==================== 2. MULTIPLAYER DELIVERY CHECK (TWO CLIENTS) ====================
    const roomCode = await page1.evaluate(() => window.__RR.room.code);
    const ctx2 = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true });
    const page2 = await ctx2.newPage();
    await page2.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page2.fill('#nm', 'Vikram');
    await page2.fill('#jc', roomCode);
    await page2.click('[data-a="join"]');
    await page2.waitForSelector('.table-dealer-anchor');
    await page2.waitForTimeout(500);

    // Wait >350ms debounce and have Player 1 send "tumse na ho payega" (index 2)
    await page1.waitForTimeout(450);
    await page1.click('.table-dealer-anchor');
    await page1.waitForSelector('#quickchat-wheel');
    await page1.click('.qc-wedge[data-idx="2"]');

    // Player 2 must receive and display "Aarav: tumse na ho payega" in #bubble
    await page2.waitForFunction(() => {
      const el = document.querySelector('#bubble.dealer-bubble .dealer-bubble-card');
      return el && el.textContent.includes('tumse na ho payega');
    }, { timeout: 6000 });
    const remoteText = await page2.textContent('#bubble.dealer-bubble .dealer-bubble-card');
    assert.strictEqual(remoteText, 'Aarav: tumse na ho payega', 'Remote player must receive quick chat message via existing multiplayer sync');

    console.log('PASS: Dealer quick chat open/toggle/close, 8 messages, single send, existing .dealer-bubble display, multiplayer delivery, card controls, and all responsive viewports!');

    await ctx1.close();
    await ctx2.close();
  } finally {
    if (browser) await browser.close();
    serverProc.kill();
  }
})();
