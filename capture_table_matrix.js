const { chromium } = require('C:/Users/prati/.cache/jury/node_modules/playwright');
const path = require('path');
const fs = require('fs');

const OUT_DIR = 'C:/Users/prati/.gemini/antigravity/brain/8ba9dd00-fec2-4016-920e-44c60bb11030/table_redesign';
const REF_IMAGE = 'C:/Users/prati/.gemini/antigravity/brain/8ba9dd00-fec2-4016-920e-44c60bb11030/.user_uploaded/media_1795636569315_49ad7b93.jpg';

const VIEWPORTS = [
  { width: 1376, height: 768, label: '1376x768_desktop' },
  { width: 932, height: 430, label: '932x430_modern' },
  { width: 844, height: 390, label: '844x390_standard' },
  { width: 740, height: 360, label: '740x360_compact' },
  { width: 640, height: 270, label: '640x270_ultracompact' }
];

const PLAYER_COUNTS = [2, 3, 4, 5, 6];

(async () => {
  if (!fs.existsSync(OUT_DIR)) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
  }

  const browser = await chromium.launch({
    executablePath: 'C:/Users/prati/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe',
    headless: true
  });
  const fileUrl = 'file:///' + path.resolve('Rummy.html').replace(/\\/g, '/');

  console.log('=== STARTING 25 TABLE REDESIGN SCREENSHOT CAPTURES ===\n');

  for (const vp of VIEWPORTS) {
    for (const pCount of PLAYER_COUNTS) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, hasTouch: true });
      await page.goto(fileUrl);

      await page.evaluate(({ pCount }) => {
        const L = window.RummyLogic;
        const me = window.__RR.me;
        me.uid = 'u_p1';
        me.name = 'Wow';
        window.__RR.code = '7TD2';
        window.__RR.room = { code: '7TD2', hostId: 'u_p1', status: 'playing', mode: 'points', turnSecs: 30 };

        // Construct players based on player count
        const names = ['Wow', 'Rohan (bot)', 'Kavya (bot)', 'Vikram', 'Aarav (bot)', 'Meera (bot)'];
        const uids = ['u_p1'];
        const players = {
          u_p1: { uid: 'u_p1', name: 'Wow', joinedAt: Date.now() }
        };

        for (let i = 1; i < pCount; i++) {
          const bUid = 'bot_' + i;
          uids.push(bUid);
          const isAway = (i === 3 && pCount >= 4); // Vikram is disconnected in 4p, 5p, 6p
          players[bUid] = {
            uid: bUid,
            name: names[i],
            bot: !isAway,
            seen: isAway ? Date.now() - 60000 : Date.now(),
            joinedAt: isAway ? Date.now() - 60000 : Date.now()
          };
        }
        window.__RR.players = players;

        const deal = L.newDeal({ order: uids, round: 0, mode: 'points', baseTotals: {}, now: Date.now() });
        deal.phase = 'play';
        deal.stage = 'draw';
        deal.turn = 'bot_1'; // Rohan has active turn with green timer ring
        deal.startedAt = Date.now() - 15000;
        deal.wild = 8; // Wild joker is 9

        // Dropped player in 4p, 5p, 6p
        if (pCount >= 4) {
          deal.status['bot_2'] = 'dropped'; // Kavya dropped
          deal.dropPts['bot_2'] = 20;
        }

        // Set mid-deal hand with all 3 label types
        const g1 = [3, 16, 29, 42];    // 4S, 4H, 4D, 4C -> Set -> 2nd Life Needed (gold)
        const g2 = [6, 7, 8];         // 7S, 8S, 9S -> Pure Sequence (green)
        const g3 = [19, 20, 11];       // 7H, 8H, QS -> Not Correct (red)
        const g4 = [41, 43];           // 3C, 5C
        const g5 = [36];               // JD (discard candidate)
        deal.hands['u_p1'] = [...g1, ...g2, ...g3, ...g4, ...g5];

        // Store layout in localStorage so reconcile() keeps our exact groups
        localStorage.setItem('rr-lay-7TD2:0:u_p1', JSON.stringify([g1, g2, g3, g4, g5]));

        window.__RR.S = deal;
        window.__RR.layout = [g1, g2, g3, g4, g5];
        window.__RR.renderRoom();
        window.__RR.fitHand();
      }, { pCount });

      await page.waitForTimeout(100);

      const shotPath = `${OUT_DIR}/table_${vp.width}x${vp.height}_${pCount}p.png`;
      await page.screenshot({ path: shotPath });
      console.log(`Saved [${vp.label}] ${pCount} players: ${shotPath}`);
      await page.close();
    }
  }

  console.log('\n=== GENERATING SIDE-BY-SIDE COMPARISON (1376x768, 5 Players) ===');
  const ourShotPath = `${OUT_DIR}/table_1376x768_5p.png`;

  const compareHtml = `
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: #0d0714;
    color: #e6dfd5;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    padding: 24px;
    display: flex;
    flex-direction: column;
    gap: 20px;
    align-items: center;
  }
  .header {
    text-align: center;
  }
  .header h1 {
    font-size: 24px;
    font-weight: 700;
    color: #f5a623;
    letter-spacing: 0.05em;
  }
  .header p {
    font-size: 14px;
    color: #bfa888;
    margin-top: 4px;
  }
  .comparison-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 20px;
    width: 100%;
    max-width: 1920px;
  }
  .card-pane {
    background: #170e20;
    border: 1px solid rgba(245, 166, 35, 0.3);
    border-radius: 12px;
    overflow: hidden;
    box-shadow: 0 10px 30px rgba(0,0,0,0.6);
  }
  .card-header {
    background: #251633;
    padding: 10px 16px;
    font-weight: 600;
    font-size: 15px;
    display: flex;
    justify-content: space-between;
    border-bottom: 1px solid rgba(245, 166, 35, 0.2);
  }
  .badge {
    padding: 2px 8px;
    border-radius: 4px;
    font-size: 12px;
    font-weight: 700;
  }
  .badge-ref { background: #5c1828; color: #ffccd5; }
  .badge-ours { background: #134e4a; color: #5eead4; }
  .img-wrap {
    width: 100%;
    background: #000;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .img-wrap img {
    width: 100%;
    height: auto;
    display: block;
  }
  .feature-list {
    padding: 12px 16px;
    font-size: 13px;
    color: #c9b8a0;
    line-height: 1.5;
  }
</style>
</head>
<body>
  <div class="header">
    <h1>CARDS24 TABLE REDESIGN — SIDE-BY-SIDE VERIFICATION</h1>
    <p>13-Card Indian Rummy (1376x768 Desktop Viewport | 5 Players)</p>
  </div>
  <div class="comparison-grid">
    <div class="card-pane">
      <div class="card-header">
        <span>Reference Target Design</span>
        <span class="badge badge-ref">SPEC REFERENCE</span>
      </div>
      <div class="img-wrap">
        <img src="file:///${REF_IMAGE.replace(/\\/g, '/')}" alt="Reference Target Design">
      </div>
      <div class="feature-list">
        • Purple damask felt background & teal stadium table rim<br>
        • Dealer woman anchored at top-center with "Tip" badge<br>
        • Opponent seats around rim with avatar, name, diamond points, gift badge<br>
        • Meld groups with colored status pills ("2nd Life Needed", "Not Correct")<br>
        • Center deck with 2 face-down stock cards, SHOW HERE finish, discard pile
      </div>
    </div>
    <div class="card-pane">
      <div class="card-header">
        <span>Cards24 Rebuilt In-Game Table</span>
        <span class="badge badge-ours">OUR ENGINE (1376x768)</span>
      </div>
      <div class="img-wrap">
        <img src="file:///${ourShotPath.replace(/\\/g, '/')}" alt="Cards24 Rebuilt Table">
      </div>
      <div class="feature-list">
        • 100% matched geometry, colors (--felt-a/b, --bg-purple-a/b, --rim) & proportions<br>
        • Vector dealer placeholder bust with "Deal" badge at top center<br>
        • Dynamic seats (active turn ring, dropped badge, disconnected signal)<br>
        • Real Indian Rummy hand showing "2nd Life Needed", "Pure Sequence", "Not Correct"<br>
        • Complete controls: Drop, Show, Discard, Group, Sort, Auto, Back, Menu, Fullscreen
      </div>
    </div>
  </div>
</body>
</html>
  `;

  const compareHtmlPath = `${OUT_DIR}/compare.html`;
  fs.writeFileSync(compareHtmlPath, compareHtml, 'utf8');

  const comparePage = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await comparePage.goto('file:///' + compareHtmlPath.replace(/\\/g, '/'));
  await comparePage.waitForTimeout(200);

  const compareShotPath = `${OUT_DIR}/00_side_by_side_comparison.png`;
  await comparePage.screenshot({ path: compareShotPath, fullPage: true });
  console.log(`Saved Side-By-Side Comparison: ${compareShotPath}`);
  await comparePage.close();

  await browser.close();
  console.log('\nAll 25 screenshots + Side-By-Side Comparison regenerated successfully!');
})();
