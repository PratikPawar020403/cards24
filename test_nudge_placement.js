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
            '.dealer-name-pill',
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

        if (pc === 6 && (vp.label === '640x270' || vp.label === '844x390' || (vp.label === '1376x768' && c.key === 'short'))) {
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

  // ==================== PART 2: FAKE-CLOCK NUDGE SCHEDULE (45s ONLY: 20, 30, 40s) ====================
  const sPage = await browser.newPage({ viewport: { width: 1280, height: 720 }, hasTouch: true });
  await sPage.goto(fileUrl);
  const schedReport = await sPage.evaluate(() => {
    const RR = window.__RR, L = window.RummyLogic;
    const msgs = window.RummyNudgeMessages;
    const players = {
      u1: { uid: 'u1', name: 'Rohan', bot: false, joinedAt: 0, seen: 0 },
      u2: { uid: 'u2', name: 'Vikram', bot: false, joinedAt: 0, seen: 0 },
      bot1: { uid: 'bot1', name: 'Kavya (bot)', bot: true }
    };
    const turn0 = 100000;
    const baseState = { phase: 'play', round: 0, turnN: 1, turn: 'u1', stage: 'draw', turnAt: turn0, status: { u1: 'active', u2: 'active', bot1: 'active' } };
    const room45 = { code: 'ROOM45', turnSecs: 45, nudges: true };

    // 1. Check 45s exact triggers at 20, 30, 40s (and NOT at 19.9, 29.9, 39.9)
    const consumed = {}, lastMap = {}, turnBefore = {};
    const fired = [];
    for (let sec = 0; sec <= 44; sec += 0.5) {
      const now = turn0 + sec * 1000;
      const r = RR.evalDealerNudge({ now, S: baseState, room: room45, players, meUid: 'u1', dealUntil: 0, sessionJoinedAt: 90000, consumed, lastMsgByRoom: lastMap, turnBeforeMsg: turnBefore, messages: msgs });
      if (r) {
        if (turnBefore[r.turnSeedKey] === undefined) turnBefore[r.turnSeedKey] = lastMap[room45.code] || null;
        consumed[r.key] = true;
        lastMap[room45.code] = r.template;
        fired.push({ sec, idx: r.nudgeIdx, text: r.text, tmpl: r.template });
      }
    }

    // 2. Check next turn's 0 message never equals previous turn's 2 message
    const turn2State = { ...baseState, turnN: 2, turn: 'u2', turnAt: turn0 + 50000 };
    const nextTurn0 = RR.evalDealerNudge({ now: turn0 + 70000, S: turn2State, room: room45, players, meUid: 'u1', dealUntil: 0, sessionJoinedAt: 90000, consumed, lastMsgByRoom: lastMap, turnBeforeMsg: turnBefore, messages: msgs });

    // 3. Fire even AFTER player draws (stage === 'discard'), AND drawing does NOT cancel live bubble
    const realDateNow = Date.now;
    let fakeNow = turn0 + 19500;
    Date.now = () => fakeNow;
    try {
      RR.me.uid = 'u1'; RR.me.name = 'Rohan'; RR.code = 'DRAW';
      RR.room = { code: 'DRAW', hostId: 'u1', status: 'playing', mode: 'points', turnSecs: 45, nudges: true };
      RR.players = players;
      RR.nudgeState.consumed = {}; RR.nudgeState.lastMsgByRoom = {}; RR.nudgeState.turnBeforeMsg = {}; RR.nudgeState.sessionJoinedAt = turn0 - 5000;
      const liveDeal = L.newDeal({ order: ['u1', 'u2'], round: 0, mode: 'points', baseTotals: {}, now: turn0 });
      liveDeal.phase = 'play'; liveDeal.stage = 'draw'; liveDeal.turn = 'u1'; liveDeal.turnN = 3; liveDeal.turnAt = turn0;
      RR.S = liveDeal; RR.dealUntil = 0; RR.renderTable();
      fakeNow = turn0 + 20000;
      RR.checkSlowPlayerNudge(fakeNow); // 20s fires
      var bubbleAt20 = !!document.getElementById('bubble');
      RR.act({ type: 'drawStock' }, { skipFly: true }); // Drawing must NOT cancel!
      var bubbleAfterDraw = !!document.getElementById('bubble');
      fakeNow = turn0 + 30000;
      var nudgeAt30AfterDraw = RR.checkSlowPlayerNudge(fakeNow);
    } finally {
      Date.now = realDateNow;
    }

    // 4. Act (discard) at 25s -> turn ends -> 30s and 40s do NOT fire
    const c2 = {}, l2 = {}, tb2 = {};
    const early20 = RR.evalDealerNudge({ now: turn0 + 20000, S: baseState, room: room45, players, meUid: 'u1', dealUntil: 0, sessionJoinedAt: 90000, consumed: c2, lastMsgByRoom: l2, turnBeforeMsg: tb2, messages: msgs });
    c2[early20.key] = true;
    const endedTurnState = { ...baseState, turn: 'u2', turnN: 2, stage: 'draw', turnAt: turn0 + 25000 };
    const afterActTurn30 = RR.evalDealerNudge({ now: turn0 + 30000, S: endedTurnState, room: room45, players, meUid: 'u1', dealUntil: 0, sessionJoinedAt: 90000, consumed: c2, lastMsgByRoom: l2, turnBeforeMsg: tb2, messages: msgs });
    const afterActTurn40 = RR.evalDealerNudge({ now: turn0 + 40000, S: endedTurnState, room: room45, players, meUid: 'u1', dealUntil: 0, sessionJoinedAt: 90000, consumed: c2, lastMsgByRoom: tb2, turnBeforeMsg: tb2, messages: msgs });

    // 5. Other timer options (20, 30, 60, 0) & bots -> NO nudges
    const otherTimers = [20, 30, 60, 0].map((ts) => {
      for (let s = 1; s <= 120; s += 5) {
        const x = RR.evalDealerNudge({ now: turn0 + s * 1000, S: baseState, room: { code: 'OTH', turnSecs: ts, nudges: true }, players, meUid: 'u1', dealUntil: 0, sessionJoinedAt: 90000, consumed: {}, lastMsgByRoom: {}, turnBeforeMsg: {}, messages: msgs });
        if (x) return ts;
      }
      return null;
    });
    const botNudge = RR.evalDealerNudge({ now: turn0 + 20000, S: { ...baseState, turn: 'bot1' }, room: room45, players, meUid: 'u1', dealUntil: 0, sessionJoinedAt: 90000, consumed: {}, lastMsgByRoom: {}, turnBeforeMsg: {}, messages: msgs });

    // 6. Reconnect at 33s -> skips 20s and 30s, shows ONLY 40s nudge & matches Client A
    const reConnAt33 = RR.evalDealerNudge({ now: turn0 + 33000, S: baseState, room: room45, players, meUid: 'u2', dealUntil: 0, sessionJoinedAt: turn0 + 33000, consumed: {}, lastMsgByRoom: {}, turnBeforeMsg: {}, messages: msgs });
    const reConnAt38 = RR.evalDealerNudge({ now: turn0 + 38000, S: baseState, room: room45, players, meUid: 'u2', dealUntil: 0, sessionJoinedAt: turn0 + 33000, consumed: {}, lastMsgByRoom: {}, turnBeforeMsg: {}, messages: msgs });
    const reConnAt40 = RR.evalDealerNudge({ now: turn0 + 40000, S: baseState, room: room45, players, meUid: 'u2', dealUntil: 0, sessionJoinedAt: turn0 + 33000, consumed: {}, lastMsgByRoom: {}, turnBeforeMsg: {}, messages: msgs });

    return {
      fired,
      nextTurnTmpl: nextTurn0 && nextTurn0.template,
      bubbleAt20,
      bubbleAfterDraw,
      nudgeAt30Idx: nudgeAt30AfterDraw && nudgeAt30AfterDraw.nudgeIdx,
      afterActTurn30,
      afterActTurn40,
      otherTimers,
      botNudge,
      reConnAt33,
      reConnAt38,
      reConn40Tmpl: reConnAt40 && reConnAt40.template
    };
  });

  assert.deepStrictEqual(schedReport.fired.map((f) => [f.sec, f.idx]), [[20, 0], [30, 1], [40, 2]]);
  const tmpls = schedReport.fired.map((f) => f.tmpl);
  assert.strictEqual(new Set(tmpls).size, 3, 'All 3 nudges within same turn must be distinct');
  assert.notStrictEqual(schedReport.nextTurnTmpl, tmpls[2], 'Next turn 0 message must differ from previous turn 2 message');
  assert.strictEqual(schedReport.bubbleAt20, true);
  assert.strictEqual(schedReport.bubbleAfterDraw, true, 'Drawing card must NOT cancel active nudge bubble');
  assert.strictEqual(schedReport.nudgeAt30Idx, 1, '30s nudge must still fire after drawing');
  assert.strictEqual(schedReport.afterActTurn30, null);
  assert.strictEqual(schedReport.afterActTurn40, null);
  assert.deepStrictEqual(schedReport.otherTimers, [null, null, null, null], 'Only 45s timer nudges for now');
  assert.strictEqual(schedReport.botNudge, null);
  assert.strictEqual(schedReport.reConnAt33, null);
  assert.strictEqual(schedReport.reConnAt38, null);
  assert.strictEqual(schedReport.reConn40Tmpl, tmpls[2], 'Reconnect at 33s shows only 40s nudge matching other client');
  console.log('PASS: 45s 3-step schedule (20/30/40s), draw persistence, turn-end cancel, 20/30/60/0 silence, bot guard, 33s reconnect, and multi-client determinism!');

  await sPage.close();
  await browser.close();
})();
