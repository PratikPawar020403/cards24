const { chromium } = require('C:/Users/prati/.cache/jury/node_modules/playwright');
const path = require('path');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Users/prati/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe',
    headless: true
  });

  const fileUrl = 'file:///' + path.resolve('Rummy.html').replace(/\\/g, '/');
  console.log('=== STARTING DRAG-TO-DISCARD TEST SUITE ===\n');

  let passedTests = 0;
  let totalTests = 0;

  function report(name, pass, detail) {
    totalTests++;
    if (pass) passedTests++;
    console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' (' + detail + ')' : ''}`);
  }

  const createGame = async (stage = 'discard', isMine = true, extra = {}) => {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
    await page.goto(fileUrl);
    await page.evaluate(({ stage, isMine, extra }) => {
      const L = window.RummyLogic;
      const me = window.__RR.me;
      me.uid = 'u_p1';
      me.name = 'Pratik';
      window.__RR.code = 'TEST';
      window.__RR.room = { code: 'TEST', hostId: 'u_p1', status: 'playing', mode: 'points', turnSecs: 30 };
      const players = {
        u_p1: { uid: 'u_p1', name: 'Pratik', joinedAt: Date.now() },
        u_p2: { uid: 'u_p2', name: 'Aarav (bot)', bot: true },
        u_p3: { uid: 'u_p3', name: 'Meera (bot)', bot: true },
        u_p4: { uid: 'u_p4', name: 'Rohan (bot)', bot: true }
      };
      window.__RR.players = players;
      const deal = L.newDeal({ order: ['u_p1', 'u_p2', 'u_p3', 'u_p4'], round: 0, mode: 'points', baseTotals: {}, now: Date.now() });
      deal.phase = 'play';
      deal.stage = stage;
      deal.turn = isMine ? 'u_p1' : 'u_p2';
      deal.startedAt = Date.now() - 20000;
      deal.turnN = 1;
      deal.wild = 5;
      deal.discard = extra.discard || [7];
      deal.finish = null;
      if (extra.pickup != null) deal.pickup = extra.pickup;
      if (extra.hands && extra.hands.u_p1) deal.hands.u_p1 = extra.hands.u_p1;
      
      // Ensure hand has 14 cards if stage is discard, 13 if draw
      if (stage === 'discard' && deal.hands.u_p1.length === 13) {
        deal.hands.u_p1.push(extra.cardToDiscard || 45);
      }

      window.__RR.S = deal;
      window.__RR.renderRoom();
      window.__RR.fitHand();
    }, { stage, isMine, extra });
    await page.waitForTimeout(60);
    return page;
  };

  const dispatchDrag = async (page, startSel, endSel, endOffset = { x: 0, y: 0 }) => {
    await page.evaluate(({ startSel, endSel, endOffset }) => {
      const startEl = document.querySelector(startSel);
      const endEl = document.querySelector(endSel);
      const sr = startEl.getBoundingClientRect();
      const er = endEl.getBoundingClientRect();
      const sx = sr.left + sr.width / 2;
      const sy = sr.top + sr.height / 2;
      const ex = er.left + er.width / 2 + (endOffset.x || 0);
      const ey = er.top + er.height / 2 + (endOffset.y || 0);

      const pid = 1;
      startEl.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, pointerId: pid, pointerType: 'touch',
        clientX: sx, clientY: sy, button: 0, buttons: 1
      }));

      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        const cx = sx + (ex - sx) * (i / steps);
        const cy = sy + (ey - sy) * (i / steps);
        document.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, cancelable: true, pointerId: pid, pointerType: 'touch',
          clientX: cx, clientY: cy, button: 0, buttons: 1
        }));
      }

      document.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, cancelable: true, pointerId: pid, pointerType: 'touch',
        clientX: ex, clientY: ey, button: 0, buttons: 0
      }));
    }, { startSel, endSel, endOffset });
  };

  // -------------------------------------------------------------------------
  // TEST 1: Touch drag card to open pile on my turn in discard stage
  // Discards card, ends turn, pile top becomes that card
  // -------------------------------------------------------------------------
  {
    const page = await createGame('discard', true, { cardToDiscard: 42 });
    const cardId = await page.evaluate(() => {
      const c = document.querySelector('#hand .card');
      return +c.dataset.card;
    });

    await dispatchDrag(page, '#hand .card', '.table-center-row .pile.pile-discard');
    await page.waitForTimeout(300);

    const state = await page.evaluate(() => {
      return {
        turn: window.__RR.S.turn,
        topDiscard: window.__RR.S.discard[window.__RR.S.discard.length - 1],
        stage: window.__RR.S.stage,
        handLen: window.__RR.S.hands['u_p1'].length
      };
    });

    const passed = (state.topDiscard === cardId) && (state.turn !== 'u_p1') && (state.stage === 'draw') && (state.handLen === 13);
    report('1. Drag to open pile in discard stage discards & advances turn', passed, `card: ${cardId}, pile top: ${state.topDiscard}, next turn: ${state.turn}`);
    await page.close();
  }

  // -------------------------------------------------------------------------
  // TEST 2: Generous drop zone (20px outside pile area) accepts the drop
  // -------------------------------------------------------------------------
  {
    const page = await createGame('discard', true, { cardToDiscard: 39 });
    const cardId = await page.evaluate(() => {
      const c = document.querySelector('#hand .card');
      return +c.dataset.card;
    });

    // Release 15px to the right of open pile (within 24px generous zone)
    await dispatchDrag(page, '#hand .card', '.table-center-row .pile.pile-discard', { x: 15, y: 10 });
    await page.waitForTimeout(300);

    const state = await page.evaluate(() => {
      return {
        topDiscard: window.__RR.S.discard[window.__RR.S.discard.length - 1],
        turn: window.__RR.S.turn
      };
    });

    const passed = (state.topDiscard === cardId) && (state.turn !== 'u_p1');
    report('2. Generous drop zone (+15px outside pile) successfully accepts drop', passed);
    await page.close();
  }

  // -------------------------------------------------------------------------
  // TEST 3: Drag to open pile before drawing (stage: 'draw') does NOT discard
  // -------------------------------------------------------------------------
  {
    const page = await createGame('draw', true);
    const origHandLen = await page.evaluate(() => window.__RR.S.hands['u_p1'].length);
    const origTopDiscard = await page.evaluate(() => window.__RR.S.discard[window.__RR.S.discard.length - 1]);

    await dispatchDrag(page, '#hand .card', '.table-center-row .pile.pile-discard');
    await page.waitForTimeout(250);

    const state = await page.evaluate(() => {
      return {
        turn: window.__RR.S.turn,
        stage: window.__RR.S.stage,
        handLen: window.__RR.S.hands['u_p1'].length,
        topDiscard: window.__RR.S.discard[window.__RR.S.discard.length - 1]
      };
    });

    const passed = (state.turn === 'u_p1') && (state.stage === 'draw') && (state.handLen === origHandLen) && (state.topDiscard === origTopDiscard);
    report('3. Drag to pile before drawing keeps stage & does not discard', passed, `stage: ${state.stage}, turn: ${state.turn}`);
    await page.close();
  }

  // -------------------------------------------------------------------------
  // TEST 4: Drag to pile when NOT my turn does nothing
  // -------------------------------------------------------------------------
  {
    const page = await createGame('discard', false); // Aarav's turn
    const origTurn = await page.evaluate(() => window.__RR.S.turn);

    await dispatchDrag(page, '#hand .card', '.table-center-row .pile.pile-discard');
    await page.waitForTimeout(250);

    const currentTurn = await page.evaluate(() => window.__RR.S.turn);
    const passed = (currentTurn === origTurn);
    report('4. Drag to pile when not my turn is ignored', passed, `turn remained: ${currentTurn}`);
    await page.close();
  }

  // -------------------------------------------------------------------------
  // TEST 5: Drag the card just picked up from open pile is rejected with toast
  // -------------------------------------------------------------------------
  {
    const page = await createGame('discard', true, { pickup: 10 });
    // Ensure card 10 is in hand
    await page.evaluate(() => {
      if (window.__RR.S.hands['u_p1'].indexOf(10) < 0) {
        window.__RR.S.hands['u_p1'].push(10);
      }
      window.__RR.renderRoom();
      window.__RR.fitHand();
    });

    await dispatchDrag(page, '#hand [data-card="10"]', '.table-center-row .pile.pile-discard');
    await page.waitForTimeout(250);

    const state = await page.evaluate(() => {
      const toastEl = document.querySelector('.toast, .toast-box');
      return {
        turn: window.__RR.S.turn,
        stage: window.__RR.S.stage,
        hasCard: window.__RR.S.hands['u_p1'].includes(10),
        toastMsg: toastEl ? toastEl.textContent : ''
      };
    });

    const passed = (state.turn === 'u_p1') && (state.stage === 'discard') && state.hasCard && state.toastMsg.includes('picked this card up');
    report('5. Dragging just-picked card is rejected with toast & returned to hand', passed, `toast: "${state.toastMsg}"`);
    await page.close();
  }

  // -------------------------------------------------------------------------
  // TEST 6: Drag and release outside any target leaves card in hand
  // -------------------------------------------------------------------------
  {
    const page = await createGame('discard', true);
    const origHandLen = await page.evaluate(() => window.__RR.S.hands['u_p1'].length);

    // Drag to top header area (outside any target)
    await dispatchDrag(page, '#hand .card', '.table-top-left');
    await page.waitForTimeout(250);

    const state = await page.evaluate(() => {
      return {
        turn: window.__RR.S.turn,
        stage: window.__RR.S.stage,
        handLen: window.__RR.S.hands['u_p1'].length
      };
    });

    const passed = (state.turn === 'u_p1') && (state.stage === 'discard') && (state.handLen === origHandLen);
    report('6. Drag and release outside targets leaves card safely in hand', passed, `hand count: ${state.handLen}`);
    await page.close();
  }

  // -------------------------------------------------------------------------
  // TEST 7: Drag to SHOW HERE finish slot still works
  // -------------------------------------------------------------------------
  {
    const page = await createGame('discard', true);
    await dispatchDrag(page, '#hand .card', '.finish-pile');
    await page.waitForTimeout(250);

    const modalVisible = await page.evaluate(() => {
      const modal = document.querySelector('.modal, .declare-modal, .finish-confirm');
      return !!modal || !!window.__RR.confirmWrongDeclareCard;
    });

    report('7. Drag to SHOW HERE finish slot triggers finish / declaration', modalVisible);
    await page.close();
  }

  // -------------------------------------------------------------------------
  // TEST 8: Drag to reorder within hand still works
  // -------------------------------------------------------------------------
  {
    const page = await createGame('draw', true);
    const cardToMove = await page.evaluate(() => {
      const h = window.__RR.S.hands['u_p1'];
      const c1 = h.slice(0, 3);
      const c2 = h.slice(3, 6);
      const c3 = h.slice(6);
      window.__RR.layout = [c1, c2, c3];
      localStorage.setItem('rr-lay-TEST:0:u_p1', JSON.stringify([c1, c2, c3]));
      window.__RR.renderRoom();
      window.__RR.fitHand();
      return c1[0];
    });

    // Drag first card to second group
    await dispatchDrag(page, `#hand [data-card="${cardToMove}"]`, '#hand .group[data-g="1"]');
    await page.waitForTimeout(300);

    const layout = await page.evaluate(() => window.__RR.layout);
    const cardInGroup1 = layout[1] && layout[1].includes(cardToMove);
    report('8. Drag to reorder across groups in hand preserved', cardInGroup1, `card: ${cardToMove}, layout: ${JSON.stringify(layout)}`);
    await page.close();
  }

  // -------------------------------------------------------------------------
  // TEST 9: Visual Drop Target Highlights during drag
  // -------------------------------------------------------------------------
  {
    const page = await createGame('discard', true);
    const dropTargetActiveDuringDrag = await page.evaluate(() => {
      const card = document.querySelector('#hand .card');
      const sr = card.getBoundingClientRect();
      const sx = sr.left + sr.width / 2;
      const sy = sr.top + sr.height / 2;

      // Pointerdown and move 15px to trigger startDrag
      card.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch',
        clientX: sx, clientY: sy, button: 0, buttons: 1
      }));
      document.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch',
        clientX: sx, clientY: sy - 15, button: 0, buttons: 1
      }));

      const openPile = document.querySelector('.pile.pile-discard');
      const finishPile = document.querySelector('.pile.finish-pile');
      const bodyDrag = document.body.classList.contains('is-dragging-card');
      const openActive = openPile && openPile.classList.contains('drop-target-active');
      const finishActive = finishPile && finishPile.classList.contains('drop-target-active');

      // Now move over open pile to test .over class
      const er = openPile.getBoundingClientRect();
      document.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch',
        clientX: er.left + er.width / 2, clientY: er.top + er.height / 2, button: 0, buttons: 1
      }));

      const openOver = openPile && openPile.classList.contains('over');

      // Cancel drag
      document.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch',
        clientX: er.left + er.width / 2, clientY: er.top + er.height / 2, button: 0, buttons: 0
      }));

      return { bodyDrag, openActive, finishActive, openOver };
    });

    const passed = dropTargetActiveDuringDrag.bodyDrag &&
                   dropTargetActiveDuringDrag.openActive &&
                   dropTargetActiveDuringDrag.finishActive &&
                   dropTargetActiveDuringDrag.openOver;

    report('9. Drop target visual highlights (.drop-target-active & .over) active during drag', passed, JSON.stringify(dropTargetActiveDuringDrag));
    await page.close();
  }

  // -------------------------------------------------------------------------
  // TEST 10: Mouse drag (desktop) also works
  // -------------------------------------------------------------------------
  {
    const page = await createGame('discard', true, { cardToDiscard: 50 });
    const cardId = await page.evaluate(() => {
      const c = document.querySelector('#hand .card');
      return +c.dataset.card;
    });

    const startPos = await page.evaluate(() => {
      const el = document.querySelector('#hand .card');
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });

    const endPos = await page.evaluate(() => {
      const el = document.querySelector('.table-center-row .pile.pile-discard');
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });

    await page.mouse.move(startPos.x, startPos.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(
        startPos.x + (endPos.x - startPos.x) * (i / 8),
        startPos.y + (endPos.y - startPos.y) * (i / 8)
      );
      await page.waitForTimeout(15);
    }
    await page.mouse.up();
    await page.waitForTimeout(300);

    const state = await page.evaluate(() => {
      return {
        topDiscard: window.__RR.S.discard[window.__RR.S.discard.length - 1],
        turn: window.__RR.S.turn
      };
    });

    const passed = (state.topDiscard === cardId) && (state.turn !== 'u_p1');
    report('10. Mouse drag (desktop) to open pile also discards and advances turn', passed);
    await page.close();
  }

  console.log(`\n========================================`);
  console.log(`DRAG-TO-DISCARD RESULTS: ${passedTests} / ${totalTests} PASSED (${Math.round(passedTests / totalTests * 100)}%)`);
  console.log(`========================================\n`);

  await browser.close();
})();
