const { chromium } = require('C:/Users/prati/.cache/jury/node_modules/playwright');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const NUDGE_LIST = require('./nudge-messages');

const VIEWPORTS = [
  { w: 640, h: 270, label: '640x270' },
  { w: 740, h: 360, label: '740x360' },
  { w: 844, h: 390, label: '844x390' },
  { w: 932, h: 430, label: '932x430' },
  { w: 1280, h: 720, label: '1280x720' },
  { w: 1376, h: 768, label: '1376x768' }
];
const PLAYER_COUNTS = [2, 3, 4, 5, 6];
const MAX_NAME_14 = 'Maximilian-Anderson'.slice(0, 14);
const SHORTEST_MSG = NUDGE_LIST.slice().sort((a, b) => a.length - b.length)[0].replace(/\{name\}/g, 'Rohan');
const LONGEST_TEMPLATE = NUDGE_LIST
  .map((t) => t.replace(/\{name\}/g, MAX_NAME_14))
  .sort((a, b) => b.length - a.length)[0];

const CASES = [
  { key: 'short', slowName: 'Rohan', text: SHORTEST_MSG },
  { key: '2line', slowName: 'Vikram', text: NUDGE_LIST[8].replace(/\{name\}/g, 'Vikram') },
  { key: 'longest14', slowName: MAX_NAME_14, text: LONGEST_TEMPLATE }
];

const SHOTS_DIR = 'C:/Users/prati/.gemini/antigravity/brain/8ba9dd00-fec2-4016-920e-44c60bb11030/scratch/nudge_placement_shots';
fs.mkdirSync(SHOTS_DIR, { recursive: true });

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Users/prati/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe',
    headless: true
  });
  const fileUrl = 'file:///' + path.resolve(__dirname, 'Rummy.html').replace(/\\/g, '/');

  const rows = [];
  let overlapFailures = 0;

  for (const vp of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: vp.w, height: vp.h }, hasTouch: true });
    await page.addInitScript(() => {
      window.__vibCount = 0;
      navigator.vibrate = () => { window.__vibCount++; return true; };
    });
    await page.goto(fileUrl);

    for (const pc of PLAYER_COUNTS) {
      for (const c of CASES) {
        const res = await page.evaluate(({ pc, slowName, msgText }) => {
          const L = window.RummyLogic, RR = window.__RR;
          const names = ['You', slowName, 'Kavya', 'Meera', 'Aarav', 'Isha'];
          const players = {};
          for (let i = 0; i < pc; i++) {
            const uid = i === 0 ? 'u1' : 'u' + (i + 1);
            players[uid] = { uid, name: names[i], bot: false, joinedAt: Date.now() - 10000, seen: Date.now() };
          }
          RR.me.uid = 'u1'; RR.me.name = 'You';
          RR.code = 'PLAC';
          RR.room = { code: 'PLAC', hostId: 'u1', status: 'playing', mode: 'points', turnSecs: 45, nudges: true };
          RR.players = players;
          RR.nudgeState.consumed = {};
          RR.nudgeState.sessionJoinedAt = Date.now() - 60000;
          const deal = L.newDeal({ order: Object.keys(players), round: 0, mode: 'points', baseTotals: {}, now: Date.now() - 31000 });
          deal.phase = 'play'; deal.stage = 'draw'; deal.turn = 'u2'; deal.turnAt = Date.now() - 31000;
          RR.S = deal;
          RR.dealUntil = 0;
          RR.renderTable();

          RR.showDealerNudge({
            key: `mat:${pc}:${msgText}`,
            roomCode: 'PLAC',
            nudgeIdx: 0,
            fireAt: Date.now(),
            isMine: false,
            slowUid: 'u2',
            slowName,
            template: msgText,
            text: msgText
          });

          const b = document.getElementById('bubble');
          if (!b) {
            return {
              placed: false,
              skippedReason: RR.nudgeState.lastSkippedReason,
              overlaps: [],
              inViewport: true,
              box: '-'
            };
          }

          const card = b.querySelector('.dealer-bubble-card') || b;
          const br = card.getBoundingClientRect();
          const vw = window.innerWidth, vh = window.innerHeight;
          const inViewport = br.left >= 0 && br.top >= 0 && br.right <= vw && br.bottom <= vh;

          const obsSel = [
            '.table-seat',
            '.seat-avatar-container',
            '.seat-name-wrap',
            '.seat-player-name',
            '.table-top-left',
            '.btn-back',
            '.table-elapsed-timer',
            '.table-mode-meta',
            '.table-top-right',
            '.top-maroon-btn',
            '.status-banner-text',
            '.table-center-row .pile',
            '.finish-pile',
            '.table-quick-rail',
            '.btn-rail-util',
            '#hand .card',
            '#hand .group-pill-wrap',
            '.table-bottom-bar',
            '.table-dealer-img'
          ].join(', ');
          const overlaps = [];
          document.querySelectorAll(obsSel).forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return;
            const ix = Math.max(0, Math.min(br.right, r.right) - Math.max(br.left, r.left));
            const iy = Math.max(0, Math.min(br.bottom, r.bottom) - Math.max(br.top, r.top));
            if (ix > 0.5 && iy > 0.5) {
              overlaps.push({ cls: el.className, px: Math.round(ix * iy) });
            }
          });

          return {
            placed: true,
            candidate: b.dataset.candidate || b.dataset.side || 'placed',
            inViewport,
            overlaps,
            box: `${Math.round(br.width)}x${Math.round(br.height)}`
          };
        }, { pc, slowName: c.slowName, msgText: c.text });

        const ok = res.placed ? (res.inViewport && res.overlaps.length === 0) : (res.skippedReason === 'no-non-overlapping-slot');
        if (!ok) overlapFailures++;
        rows.push({
          viewport: vp.label,
          players: `${pc}p`,
          msg: c.key,
          candidate: res.placed ? res.candidate : 'SKIPPED',
          box: res.box,
          status: ok ? 'PASS' : `FAIL (${JSON.stringify(res.overlaps)})`
        });

        if (pc === 6 && (vp.label === '640x270' || vp.label === '844x390')) {
          await page.waitForTimeout(180);
          await page.screenshot({ path: path.join(SHOTS_DIR, `placement_${vp.label}_6p_${c.key}.png`) });
        }
      }
    }

    // Also test live resize from 844x390 -> 640x270 on a currently visible bubble
    if (vp.label === '844x390') {
      await page.evaluate(() => {
        const RR = window.__RR;
        RR.showDealerNudge({
          key: 'resize-check',
          roomCode: 'PLAC',
          nudgeIdx: 0,
          fireAt: Date.now(),
          isMine: false,
          slowUid: 'u2',
          slowName: 'Rohan',
          template: 'Your move, {name}.',
          text: 'Your move, Rohan.'
        });
      });
      await page.setViewportSize({ width: 640, height: 270 });
      await page.waitForTimeout(60);
      const afterResize = await page.evaluate(() => {
        const b = document.getElementById('bubble');
        if (!b) return { ok: true, skipped: true };
        const br = (b.querySelector('.dealer-bubble-card') || b).getBoundingClientRect();
        return {
          ok: br.left >= 0 && br.top >= 0 && br.right <= window.innerWidth && br.bottom <= window.innerHeight,
          skipped: false
        };
      });
      assert.strictEqual(afterResize.ok, true, 'Bubble remains valid after resize');
    }

    await page.close();
  }

  console.log('\n=== COLLISION-PROOF DEALER BUBBLE PLACEMENT MATRIX ===');
  console.table(rows);
  assert.strictEqual(overlapFailures, 0, `Expected 0 collision failures across matrix, got ${overlapFailures}`);
  console.log(`\nALL ${rows.length} MATRIX CASES PASSED WITH ZERO OVERLAPS!`);
  await browser.close();
})();
