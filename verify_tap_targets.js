const { chromium } = require('C:/Users/prati/.cache/jury/node_modules/playwright');
const path = require('path');

const VIEWPORTS = [
  { width: 1376, height: 768, label: '1376x768 Desktop' },
  { width: 932, height: 430, label: '932x430 Modern Mobile' },
  { width: 844, height: 390, label: '844x390 Standard Mobile' },
  { width: 740, height: 360, label: '740x360 Compact Mobile' },
  { width: 640, height: 270, label: '640x270 Ultra Compact' }
];

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Users/prati/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe',
    headless: true
  });
  const fileUrl = 'file:///' + path.resolve('Rummy.html').replace(/\\/g, '/');

  console.log('=== VERIFYING TAP TARGET SIZES (>= 44x44px) ===\n');
  let allPass = true;

  for (const vp of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, hasTouch: true });
    await page.goto(fileUrl);

    // Setup table with 5 players and mid-deal hand
    await page.evaluate(() => {
      const L = window.RummyLogic;
      const me = window.__RR.me;
      me.uid = 'u_p1';
      me.name = 'Wow';
      window.__RR.code = '7TD2';
      window.__RR.room = { code: '7TD2', hostId: 'u_p1', status: 'playing', mode: 'points', turnSecs: 30 };
      const players = {
        u_p1: { uid: 'u_p1', name: 'Wow', joinedAt: Date.now() },
        bot_1: { uid: 'bot_1', name: 'Rohan (bot)', bot: true },
        bot_2: { uid: 'bot_2', name: 'Kavya (bot)', bot: true },
        bot_3: { uid: 'bot_3', name: 'Vikram', bot: false, seen: Date.now() - 60000, joinedAt: Date.now() - 60000 },
        bot_4: { uid: 'bot_4', name: 'Aarav (bot)', bot: true }
      };
      window.__RR.players = players;
      const uids = Object.keys(players);
      const deal = L.newDeal({ order: uids, round: 0, mode: 'points', baseTotals: {}, now: Date.now() });
      deal.phase = 'play';
      deal.stage = 'draw';
      deal.turn = 'u_p1';
      deal.startedAt = Date.now() - 15000;
      deal.status['bot_2'] = 'dropped';
      deal.wild = 8;
      
      const g1 = [6, 7, 8];
      const g2 = [3, 16, 29, 42];
      const g3 = [19, 20, 11];
      const g4 = [41, 43];
      const g5 = [36];
      deal.hands['u_p1'] = [...g1, ...g2, ...g3, ...g4, ...g5];
      
      window.__RR.S = deal;
      window.__RR.layout = [g1, g2, g3, g4, g5];
      window.__RR.renderRoom();
      window.__RR.fitHand();
    });

    await page.waitForTimeout(100);

    const measurements = await page.evaluate(() => {
      const selectors = [
        { name: 'Table Back', sel: '[data-a="leave"]' },
        { name: 'Menu', sel: '[data-a="menu"]' },
        { name: 'Fullscreen', sel: '[data-a="fullscreen"]' },
        { name: 'Stock Pile', sel: '[data-a="stock"]' },
        { name: 'Open Discard Pile', sel: '[data-a="pickup"]' },
        { name: 'Finish Slot', sel: '[data-a="finish"]' },
        { name: 'Drop Button', sel: '[data-a="drop"]' },
        { name: 'Show Button', sel: '[data-a="declare"]' },
        { name: 'Group Button', sel: '[data-a="group"]' },
        { name: 'Discard Button', sel: '[data-a="discard"]' },
        { name: 'Sort Button', sel: '[data-a="sort"]' },
        { name: 'Auto Button', sel: '[data-a="auto"]' }
      ];

      const report = [];
      for (const item of selectors) {
        const el = document.querySelector(item.sel);
        if (!el) {
          report.push({ name: item.name, found: false, w: 0, h: 0, pass: false });
          continue;
        }
        const r = el.getBoundingClientRect();
        report.push({
          name: item.name,
          found: true,
          w: Math.round(r.width * 10) / 10,
          h: Math.round(r.height * 10) / 10,
          pass: r.width >= 43.5 && r.height >= 43.5
        });
      }

      // Check all cards in hand
      const cards = Array.from(document.querySelectorAll('#hand .card'));
      let cardsPass = true;
      let minCardW = 999, minCardH = 999;
      cards.forEach(c => {
        const r = c.getBoundingClientRect();
        if (r.width < minCardW) minCardW = r.width;
        if (r.height < minCardH) minCardH = r.height;
        if (r.width < 43.5 || r.height < 43.5) cardsPass = false;
      });

      report.push({
        name: `Hand Cards (${cards.length} cards)`,
        found: cards.length > 0,
        w: Math.round(minCardW * 10) / 10,
        h: Math.round(minCardH * 10) / 10,
        pass: cardsPass
      });

      return report;
    });

    console.log(`--- Viewport: ${vp.label} ---`);
    for (const m of measurements) {
      const status = m.pass ? 'PASS' : 'FAIL';
      if (!m.pass) allPass = false;
      console.log(`  [${status}] ${m.name.padEnd(25)}: ${m.w} x ${m.h} px`);
    }
    console.log('');
    await page.close();
  }

  console.log(`========================================`);
  console.log(`TAP TARGET AUDIT: ${allPass ? 'ALL PASSED (>= 44x44px everywhere)' : 'FAILURES DETECTED'}`);
  console.log(`========================================`);
  await browser.close();
})();
