(function () {
  'use strict';
  var L = window.RummyLogic;
  var $app = document.getElementById('app');

  /* ================= helpers ================= */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage may be blocked */ } }
  function rid(n) { var a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = ''; for (var i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)]; return s; }
  function toast(msg, info) {
    var el = document.createElement('div');
    el.className = 'toast' + (info ? ' info' : '');
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 2600);
  }

  /* ================= sound ================= */
  var audio = null, muted = lsGet('rr-muted') === '1';
  function sfx(kind) {
    if (muted) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      var notes = { draw: [[520, .05]], discard: [[330, .06]], nudge: [[440, .055]], turn: [[660, .08], [880, .1]], win: [[523, .12], [659, .12], [784, .12], [1047, .25]], err: [[180, .15]] }[kind] || [];
      var t = audio.currentTime;
      notes.forEach(function (n) {
        var o = audio.createOscillator(), g = audio.createGain();
        o.type = kind === 'err' ? 'sawtooth' : 'triangle'; o.frequency.value = n[0];
        g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.12, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + n[1]);
        o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + n[1] + .02); t += n[1] * .9;
      });
    } catch (e) { /* audio is optional */ }
  }

  /* ================= in-memory db (offline / same-browser play) ================= */
  function MemDB() {
    var docs = new Map(), subs = new Set(), ch = null;
    try { ch = new BroadcastChannel('rummy-mem-v1'); } catch (e) { ch = null; }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function parent(p) { return p.slice(0, p.lastIndexOf('/')); }
    function snap(p) { var d = docs.get(p); return { id: p.split('/').pop(), exists: d !== undefined, data: function () { return d === undefined ? undefined : clone(d); }, metadata: { fromCache: false, hasPendingWrites: false } }; }
    function colSnap(c) {
      var keys = []; docs.forEach(function (v, k) { if (parent(k) === c) keys.push(k); });
      keys.sort(); var ds = keys.map(snap);
      return { docs: ds, size: ds.length, empty: !ds.length, metadata: { fromCache: false, hasPendingWrites: false } };
    }
    function notify(p) { subs.forEach(function (s) { if (s.kind === 'doc' && s.path === p) s.fn(snap(p)); else if (s.kind === 'col' && s.path === parent(p)) s.fn(colSnap(s.path)); }); }
    function write(p, data, bc) {
      if (data === null) docs.delete(p); else docs.set(p, clone(data));
      notify(p);
      if (bc !== false && ch) ch.postMessage({ t: 'w', p: p, d: data });
    }
    if (ch) {
      ch.onmessage = function (e) {
        var m = e.data;
        if (m.t === 'w') write(m.p, m.d, false);
        else if (m.t === 'hello') ch.postMessage({ t: 'dump', docs: Array.from(docs.entries()) });
        else if (m.t === 'dump') m.docs.forEach(function (kv) { if (!docs.has(kv[0])) write(kv[0], kv[1], false); });
      };
      ch.postMessage({ t: 'hello' });
    }
    function sub(kind, path, fn) { var s = { kind: kind, path: path, fn: fn }; subs.add(s); setTimeout(function () { if (subs.has(s)) fn(kind === 'doc' ? snap(path) : colSnap(path)); }, 0); return function () { subs.delete(s); }; }
    function doc(path) {
      return {
        id: path.split('/').pop(), path: path,
        get: function () { return Promise.resolve(snap(path)); },
        set: function (d) { write(path, d); return Promise.resolve(); },
        update: function (d) { var cur = docs.get(path); if (cur === undefined) return Promise.reject({ code: 'invalid_argument' }); write(path, Object.assign({}, cur, d)); return Promise.resolve(); },
        delete: function () { write(path, null); return Promise.resolve(); },
        onSnapshot: function (fn) { return sub('doc', path, fn); }
      };
    }
    function collection(path) {
      return {
        path: path, doc: function (id) { return doc(path + '/' + (id || rid(12))); },
        get: function () { return Promise.resolve(colSnap(path)); },
        onSnapshot: function (fn) { return sub('col', path, fn); }
      };
    }
    return { doc: doc, collection: collection };
  }

  /* ================= realtime websocket db (online multiplayer) ================= */
  function SocketDB(url) {
    var docs = new Map(), subs = new Set(), ws = null, pingTimer = null, isConnected = false;
    var reqSeq = 0, pending = new Map(), writeQueue = [];

    function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
    function parent(p) { return p.slice(0, p.lastIndexOf('/')); }
    function snap(p) {
      var d = docs.get(p);
      return { id: p.split('/').pop(), exists: d !== undefined, data: function () { return d === undefined ? undefined : clone(d); }, metadata: { fromCache: false, hasPendingWrites: false } };
    }
    function colSnap(c) {
      var keys = []; docs.forEach(function (v, k) { if (parent(k) === c) keys.push(k); });
      keys.sort(); var ds = keys.map(snap);
      return { docs: ds, size: ds.length, empty: !ds.length, metadata: { fromCache: false, hasPendingWrites: false } };
    }

    function notify(p) {
      subs.forEach(function (s) {
        if (s.kind === 'doc' && s.path === p) s.fn(snap(p));
        else if (s.kind === 'col' && s.path === parent(p)) s.fn(colSnap(s.path));
      });
    }

    function send(obj) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify(obj)); } catch (e) {}
      } else if (ws && ws.readyState === WebSocket.CONNECTING) {
        writeQueue.push(obj);
      }
    }

    function request(kind, p) {
      return new Promise(function (resolve) {
        function exec() {
          if (!ws || ws.readyState !== WebSocket.OPEN) {
            resolve(kind === 'doc' ? snap(p) : colSnap(p));
            return;
          }
          var reqId = 'req_' + (++reqSeq);
          var timer = setTimeout(function () {
            pending.delete(reqId);
            resolve(kind === 'doc' ? snap(p) : colSnap(p));
          }, 3500);

          pending.set(reqId, function (m) {
            clearTimeout(timer);
            if (kind === 'doc') {
              if (m.exists && m.d !== null) docs.set(p, clone(m.d));
              else docs.delete(p);
              resolve(snap(p));
            } else {
              if (Array.isArray(m.docs)) {
                m.docs.forEach(function (item) {
                  docs.set(item.path, clone(item.data));
                });
              }
              resolve(colSnap(p));
            }
          });

          send({ t: 'get', reqId: reqId, kind: kind, p: p });
        }

        if (ws && ws.readyState === WebSocket.CONNECTING) {
          var chk = setInterval(function () {
            if (!ws || ws.readyState !== WebSocket.CONNECTING) {
              clearInterval(chk);
              exec();
            }
          }, 40);
        } else {
          exec();
        }
      });
    }

    function connect() {
      try {
        ws = new WebSocket(url);
      } catch (e) {
        return;
      }

      ws.onopen = function () {
        isConnected = true;
        subs.forEach(function (s) {
          send({ t: 'sub', kind: s.kind, p: s.path });
        });
        while (writeQueue.length > 0) {
          send(writeQueue.shift());
        }
        clearInterval(pingTimer);
        pingTimer = setInterval(function () { send({ t: 'ping' }); }, 20000);
      };

      ws.onmessage = function (ev) {
        try {
          var m = JSON.parse(ev.data);
          if (!m || !m.t) return;
          if (m.t === 'res' && m.reqId && pending.has(m.reqId)) {
            var handler = pending.get(m.reqId);
            pending.delete(m.reqId);
            handler(m);
            return;
          }
          if (m.t === 'snap') {
            if (m.exists && m.d !== null) docs.set(m.p, clone(m.d));
            else docs.delete(m.p);
            subs.forEach(function (s) {
              if (s.kind === 'doc' && s.path === m.p) s.fn(snap(m.p));
            });
          } else if (m.t === 'colSnap') {
            if (Array.isArray(m.docs)) {
              m.docs.forEach(function (item) {
                docs.set(item.path, clone(item.data));
              });
            }
            subs.forEach(function (s) {
              if (s.kind === 'col' && s.path === m.p) s.fn(colSnap(m.p));
            });
          }
        } catch (e) {}
      };

      ws.onclose = function () {
        isConnected = false;
        clearInterval(pingTimer);
        setTimeout(connect, 1500);
      };

      ws.onerror = function () {
        try { ws.close(); } catch (e) {}
      };
    }

    connect();

    function write(p, data) {
      if (data === null) docs.delete(p); else docs.set(p, clone(data));
      notify(p);
      send({ t: 'write', p: p, d: data });
    }

    function sub(kind, path, fn) {
      var s = { kind: kind, path: path, fn: fn };
      subs.add(s);
      send({ t: 'sub', kind: kind, p: path });
      setTimeout(function () {
        if (subs.has(s)) fn(kind === 'doc' ? snap(path) : colSnap(path));
      }, 0);
      return function () {
        subs.delete(s);
        var stillNeeded = false;
        subs.forEach(function (other) { if (other.kind === kind && other.path === path) stillNeeded = true; });
        if (!stillNeeded) send({ t: 'unsub', kind: kind, p: path });
      };
    }

    function doc(path) {
      return {
        id: path.split('/').pop(), path: path,
        get: function () { return request('doc', path); },
        set: function (d) { write(path, d); return Promise.resolve(); },
        update: function (d) {
          var cur = docs.get(path) || {};
          write(path, Object.assign({}, cur, d));
          return Promise.resolve();
        },
        delete: function () { write(path, null); return Promise.resolve(); },
        onSnapshot: function (fn) { return sub('doc', path, fn); }
      };
    }

    function collection(path) {
      return {
        path: path,
        doc: function (id) { return doc(path + '/' + (id || rid(12))); },
        get: function () { return request('col', path); },
        onSnapshot: function (fn) { return sub('col', path, fn); }
      };
    }

    return { doc: doc, collection: collection, connected: function () { return isConnected; } };
  }

  /* ================= session ================= */
  var db = null, offline = false, me = { uid: null, name: '' };
  var code = null, room = null, players = {}, S = null, unsubs = [];
  var sel = {}, lastDrawnId = null, layout = [], layoutKey = '', dismissed = '', rulesOpen = false, scoresOpen = false, confirmDrop = false, reactOpen = false, menuOpen = false;
  var felt = lsGet('rr-felt') || 'emerald', lastTurnKey = '', botTimer = null, botKey = '', seenReact = {}, wq = Promise.resolve();
  var backTheme = lsGet('rr-back') || 'emerald';
  var deckStyle = lsGet('rr-deck') || 'classic';
  if (window.RummyCards) { RummyCards.setBack(backTheme); RummyCards.setDeck(deckStyle); }
  var evCache = { key: '', ev: null }, playersSig = '', hb = null;
  var titleTimer = null, origTitle = 'Rummy Room', wasMineTurn = false;
  var leaveModalOpen = false, confirmWrongDeclareCard = null, immersiveMode = false, iosFsGuideOpen = false, iosFsGuideShown = false;
  var dealerAct = null, dealerBubble = null, bubbleTimer = null, lastAnimV = null, lastDealKey = '', endKey = '', animLockUntil = 0, renderPending = false;
  var dragIds = null, drag = null, didRealDrag = false, lastBuzz = -1;
  var pointerIsDown = false, deferredRender = false, activePointer = null, lastTapHandledAt = 0;
  var pendingBots = 0, dropBarEl = null, justGroupedIdx = -1;
  var nudgeState = { active: null, outTimer: null, hideTimer: null, consumed: {}, lastMsgByRoom: {}, turnBeforeMsg: {}, lastTrackKey: '', sessionJoinedAt: Date.now(), wasHidden: false, lastSkippedReason: null };
  var reduced = false; try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { reduced = false; }

  // Per-timer nudge schedule (seconds elapsed in the turn). Empty array disables nudges for that timer.
  var NUDGE_SCHEDULE = { 45: [15, 30, 40], 20: [], 30: [], 60: [], 0: [] };
  function computeNudgeDue(secs, nudgeIdx) {
    secs = secs == null ? 45 : +secs;
    var sched = NUDGE_SCHEDULE[secs];
    if (!Array.isArray(sched) || (nudgeIdx | 0) < 0 || (nudgeIdx | 0) >= sched.length) return null;
    return sched[nudgeIdx | 0] * 1000;
  }
  function hashNudgeSeed(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }
  function mulberry32(a) {
    a = a >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function pickSingleDeterministic(pool, roomCode, round, turnN, idxInTurn, forbidden) {
    var rng = mulberry32(hashNudgeSeed(String(roomCode || '') + '|' + round + '|' + turnN + '|' + idxInTurn));
    var start = Math.floor(rng() * pool.length);
    for (var step = 0; step < pool.length; step++) {
      var cand = pool[(start + step) % pool.length];
      if (!forbidden[cand]) return cand;
    }
    return pool[start];
  }
  function pickNudgeTemplate(messages, roomCode, round, turnN, nudgeIdx, lastMsgByRoom, turnBeforeMsg) {
    var pool = Array.isArray(messages) ? messages : [];
    if (!pool.length) return '';
    var turnKey = String(roomCode || '') + ':' + round + ':' + turnN;
    var beforeThisTurn = (turnBeforeMsg && turnBeforeMsg[turnKey] !== undefined)
      ? turnBeforeMsg[turnKey]
      : (lastMsgByRoom && roomCode ? lastMsgByRoom[roomCode] : null);

    var forbidden = {};
    if (beforeThisTurn) forbidden[beforeThisTurn] = true;
    var chosen = '';
    for (var k = 0; k <= nudgeIdx; k++) {
      chosen = pickSingleDeterministic(pool, roomCode, round, turnN, k, forbidden);
      if (pool.length > 1) forbidden[chosen] = true;
    }
    return chosen;
  }
  function evalDealerNudge(params) {
    var now = params.now, st = params.S, rm = params.room, pls = params.players || {};
    var dealEnd = params.dealUntil || 0, joinedAt = params.sessionJoinedAt || 0;
    var consumed = params.consumed || {}, lastMap = params.lastMsgByRoom || {}, turnBefore = params.turnBeforeMsg || {};
    var msgs = params.messages || (typeof window !== 'undefined' ? window.RummyNudgeMessages : null);
    if (!rm || rm.nudges === false) return null;
    if (!st || st.phase !== 'play' || !st.turn || !st.turnAt) return null;
    if (now < dealEnd) return null;
    var p = pls[st.turn];
    if (!p || p.bot) return null;
    if (st.status && st.status[st.turn] !== 'active') return null;

    var secs = rm.turnSecs == null ? 45 : +rm.turnSecs;
    var sched = NUDGE_SCHEDULE[secs];
    if (!Array.isArray(sched) || !sched.length) return null;

    var turnStart = Math.max(st.turnAt, dealEnd);
    var elapsed = now - turnStart;
    if (elapsed < 0) return null;

    // Pick the latest scheduled milestone that has elapsed
    var nudgeIdx = -1, offsetMs = null;
    for (var i = sched.length - 1; i >= 0; i--) {
      if (elapsed >= sched[i] * 1000) {
        nudgeIdx = i;
        offsetMs = sched[i] * 1000;
        break;
      }
    }
    if (nudgeIdx < 0 || offsetMs == null) return null;

    var fireAt = turnStart + offsetMs;
    if (now < fireAt) return null;
    if (fireAt < joinedAt) return null;
    if (now - fireAt > 5000) return null;

    var key = (rm.code || '') + ':' + st.round + ':' + st.turnN + ':' + st.turn + ':' + nudgeIdx;
    if (consumed[key]) return null;

    var tmpl = pickNudgeTemplate(msgs, rm.code, st.round, st.turnN, nudgeIdx, lastMap, turnBefore);
    if (!tmpl) return null;
    var rawName = ((p.name || 'Player') + '').replace(/\s*\(bot\)/i, '').trim() || 'Player';
    var text = tmpl.replace(/\{name\}/g, rawName);
    return {
      key: key,
      turnSeedKey: (rm.code || '') + ':' + st.round + ':' + st.turnN,
      roomCode: rm.code || '',
      nudgeIdx: nudgeIdx,
      fireAt: fireAt,
      isMine: st.turn === params.meUid,
      slowUid: st.turn,
      slowName: rawName,
      template: tmpl,
      text: text
    };
  }

  function isIOS() {
    return typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  }
  function isStandalonePWA() {
    if (window.navigator && window.navigator.standalone === true) return true;
    try {
      if (window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches)) return true;
    } catch (e) {}
    return false;
  }
  function getIOSBrowser() {
    if (isStandalonePWA()) return 'standalone';
    var ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    if (/CriOS/i.test(ua)) return 'chrome';
    if (/FxiOS/i.test(ua)) return 'firefox';
    if (/EdgiOS/i.test(ua)) return 'edge';
    if (/FBAN|FBAV|Instagram|WhatsApp|Line|MicroMessenger|musical_ly|BytedanceWebview|Snapchat/i.test(ua)) return 'inapp';
    if (isIOS() && !/Safari/i.test(ua)) return 'inapp';
    return 'safari';
  }
  function extractRoomCode(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    var m = s.match(/#r-([A-Za-z0-9]{4,6})/i) || s.match(/(?:^|[\/?&=])([A-Za-z0-9]{4,6})\/?$/);
    if (m && (s.length > 6 || /[#\/:?=&]/.test(s))) return m[1].toUpperCase();
    return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  }
  function maybeAutoOpenIOSGuide() {
    if (isIOS() && !isStandalonePWA() && !iosFsGuideShown && lsGet('rr-ios-install-seen') !== '1') {
      iosFsGuideShown = true;
      lsSet('rr-ios-install-seen', '1');
      iosFsGuideOpen = true;
    }
  }
  function iosInstallSheetHTML() {
    if (!iosFsGuideOpen) return '';
    var browser = getIOSBrowser();
    var title = 'Play Full Screen on iPhone';
    var intro = 'Install Cards24 to your Home Screen to play edge-to-edge without browser bars.';
    var stepsHTML = '';
    if (browser === 'inapp') {
      intro = 'In-app browsers (WhatsApp, Instagram, etc.) cannot install full-screen apps directly.';
      stepsHTML =
        '<li>Tap the <b>Open in Safari</b> (or Chrome) icon in the corner toolbar.</li>' +
        '<li>Once open in Safari/Chrome, tap <b>Share</b> &rarr; <b>Add to Home Screen</b>.</li>' +
        '<li>Open <b>Cards24</b> from the new Home Screen icon before joining a table.</li>';
    } else if (browser === 'chrome' || browser === 'edge') {
      stepsHTML =
        '<li>Tap the <b>Share</b> button in ' + (browser === 'chrome' ? 'Chrome’s address bar' : 'Edge’s toolbar') + '.</li>' +
        '<li>Scroll down and tap <b>Add to Home Screen</b> &rarr; <b>Add</b>.</li>' +
        '<li>Open <b>Cards24</b> from the Home Screen icon, then paste your room code.</li>';
    } else if (browser === 'firefox') {
      stepsHTML =
        '<li>Tap Firefox’s menu / <b>Share</b> button &rarr; <b>Add to Home Screen</b> (or open in <b>Safari</b> first).</li>' +
        '<li>Open <b>Cards24</b> from your Home Screen icon for true full-screen play.</li>';
    } else {
      stepsHTML =
        '<li>Tap Safari’s <b>Share</b> button (square with arrow pointing up).</li>' +
        '<li>Scroll down and tap <b>Add to Home Screen</b> &rarr; <b>Add</b>.</li>' +
        '<li>Open <b>Cards24</b> from your Home Screen icon before joining a game.</li>';
    }

    var shareSvg =
      '<div class="ios-share-diagram" aria-hidden="true">' +
        '<div class="ios-keycap">' +
          '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M12 3v12"/><polyline points="7 8 12 3 17 8"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>' +
          '</svg>' +
          '<span>Share</span>' +
        '</div>' +
        '<span class="ios-diagram-arrow">&rarr;</span>' +
        '<div class="ios-keycap add">' +
          '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
            '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>' +
          '</svg>' +
          '<span>Add to Home Screen</span>' +
        '</div>' +
      '</div>';

    return '<div class="ios-sheet-backdrop" data-a="closeiosfs">' +
      '<div class="ios-install-sheet" role="dialog" aria-modal="false" aria-label="Install Cards24 on iPhone" data-a="noop">' +
        '<div class="ios-sheet-handle"></div>' +
        '<div class="ios-sheet-head">' +
          '<h3>' + esc(title) + '</h3>' +
          '<button class="btn icon-btn small ghost" data-a="closeiosfs" aria-label="Close">✕</button>' +
        '</div>' +
        '<p class="ios-sheet-intro">' + esc(intro) + '</p>' +
        shareSvg +
        '<ol class="ios-sheet-steps">' + stepsHTML + '</ol>' +
        '<div class="ios-seat-note"><b>Important:</b> Your Home Screen app keeps a separate seat from Safari/Chrome. Install first before joining, or copy your friend’s room code and enter it inside the installed app.</div>' +
        '<div class="ios-sheet-foot">' +
          '<button class="btn gold ios-sheet-done" data-a="closeiosfs">Got it</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }
  function isNativeFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);
  }
  function isFullscreen() {
    return isNativeFullscreen() || immersiveMode;
  }
  function enterIOSImmersiveFallback() {
    if (isIOS()) {
      if (!isStandalonePWA()) {
        iosFsGuideOpen = true;
        menuOpen = false;
        rerender();
      }
      return;
    }
    immersiveMode = true;
    document.body.classList.add('immersive-mode');
    updateFullscreenBtn();
    fitHand();
    toast('Edge-to-edge full view enabled', true);
  }
  function exitImmersiveFallback() {
    immersiveMode = false;
    document.body.classList.remove('immersive-mode');
    updateFullscreenBtn();
    fitHand();
    toast('Standard view restored', true);
  }
  function toggleFullscreen() {
    if (isIOS()) {
      if (isStandalonePWA()) return;
      iosFsGuideOpen = true;
      menuOpen = false;
      rerender();
      return;
    }
    try {
      if (isNativeFullscreen()) {
        immersiveMode = false;
        document.body.classList.remove('immersive-mode');
        var ex = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
        if (ex) {
          var pExit = ex.call(document);
          if (pExit && typeof pExit.catch === 'function') pExit.catch(function () {});
        }
        updateFullscreenBtn();
        return;
      }
      if (immersiveMode) {
        exitImmersiveFallback();
        return;
      }
      var docEl = document.documentElement;
      var req = docEl.requestFullscreen || docEl.webkitRequestFullscreen || docEl.mozRequestFullScreen || docEl.msRequestFullscreen;
      if (req) {
        var res = null;
        try {
          res = req.call(docEl, { navigationUI: 'hide' });
        } catch (optErr) {
          res = req.call(docEl);
        }
        if (res && typeof res.then === 'function') {
          res.then(function () { updateFullscreenBtn(); }, function () { enterIOSImmersiveFallback(); });
        } else {
          setTimeout(function () {
            if (!isNativeFullscreen()) enterIOSImmersiveFallback();
            else updateFullscreenBtn();
          }, 120);
        }
      } else {
        enterIOSImmersiveFallback();
      }
    } catch (e) {
      enterIOSImmersiveFallback();
    }
  }

  function scheduleRenderRoom() {
    if (pointerIsDown) {
      deferredRender = true;
      return;
    }
    renderRoom();
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function enqueue(fn) {
    wq = wq.then(async function () {
      try { await fn(); } catch (e1) {
        await sleep(900);
        try { await fn(); } catch (e2) { toast('Move not saved, try again'); }
      }
    });
    return wq;
  }
  async function commit(next, prev, quiet) {
    var cur = await stateRef().get(), d = cur.exists ? cur.data() : null;
    if (d && prev && d.v !== prev.v) {
      if (d.v === next.v) return;
      S = d; scheduleRenderRoom();
      if (!quiet) toast('Move not saved, try again');
      return;
    }
    await stateRef().set(next);
  }
  function roomRef() { return db.doc('rooms/' + code); }
  function stateRef() { return db.doc('rooms/' + code + '/game/state'); }
  function playersCol() { return db.collection('rooms/' + code + '/players'); }
  function isHost() { return !!room && (room.hostId === me.uid || room.host === me.uid); }
  function sortedPlayers() { return Object.keys(players).map(function (k) { return players[k]; }).sort(function (a, b) { return a.joinedAt - b.joinedAt || (a.uid < b.uid ? -1 : 1); }); }
  function pname(u) { return (players[u] && players[u].name) || 'Player'; }
  function seatIdx(u) { var i = sortedPlayers().findIndex(function (p) { return p.uid === u; }); return i < 0 ? 0 : i % 6; }
  function avatar(u, big) { return '<span class="avatar av' + seatIdx(u) + '">' + esc(pname(u).charAt(0).toUpperCase()) + '</span>'; }

  async function boot() {
    var cl = window.claude, realDb = null, user = null;
    try { if (cl && cl.use) { realDb = await cl.use('db'); user = await cl.use('user'); } } catch (e) { realDb = null; }
    var saved = lsGet('rr-name') || '';
    if (realDb && user) {
      var v = await user.me();
      if (v && v.id) { db = realDb; me.uid = v.id; me.name = saved || v.name || ''; }
    }
    if (!db && (location.protocol === 'http:' || location.protocol === 'https:')) {
      try {
        var wsProto = location.protocol === 'https:' ? 'wss://' : 'ws://';
        var wsUrl = wsProto + location.host + '/ws';
        db = SocketDB(wsUrl);
        offline = false;
      } catch (err) {
        db = null;
      }
    }
    if (!db) {
      offline = true; db = MemDB();
    }
    var sid = lsGet('rr-uid');
    if (!sid) {
      try { sid = sessionStorage.getItem('rr-uid'); } catch (e) { sid = null; }
    }
    if (!sid) {
      sid = 'u_' + rid(8);
    }
    lsSet('rr-uid', sid);
    try { sessionStorage.setItem('rr-uid', sid); } catch (e) {}
    me.uid = me.uid || sid; me.name = saved;
    var h = (location.hash || '').match(/^#r-([A-Za-z0-9]{4,6})$/i);
    if (h && isStandalonePWA() && me.name) {
      var directCode = h[1].toUpperCase();
      try {
        var rs0 = await db.doc('rooms/' + directCode).get();
        if (rs0.exists) {
          var ps0 = await db.collection('rooms/' + directCode + '/players').get();
          var seated0 = ps0.docs.some(function (d) { return d.id === me.uid; });
          if (seated0 || ps0.size < 6) { await enterRoom(directCode); return; }
        }
      } catch (e) { /* fall through to home */ }
    }
    if (!h && me.name && lsGet('rr-auto') === '1') {
      var last = lsGet('rr-room');
      if (last) {
        try {
          var mine = await db.doc('rooms/' + last + '/players/' + me.uid).get(), rs = await db.doc('rooms/' + last).get();
          if (mine.exists && rs.exists) { await enterRoom(last); return; }
        } catch (e) { /* fall through to home */ }
      }
    }
    renderHome(h ? h[1].toUpperCase() : '');
  }

  /* ================= home ================= */
  function renderHome(prefill) {
    unsubAll(); code = null; room = null; players = {}; S = null;
    document.body.dataset.view = 'home';
    var resume = lsGet('rr-room');
    var cardAce = cardHTML(0);
    var cardKing = cardHTML(25);
    $app.innerHTML =
      '<div class="home">' +
        '<div class="home-backdrop"></div>' +
        '<div class="home-container">' +
          '<!-- Left: Brand / Salon Hero Area -->' +
          '<div class="home-hero">' +
            '<div class="hero-brand-header">' +
              '<div class="brand-cartouche">' +
                '<span class="brand-suit">♠</span>' +
                '<span class="brand-title">CARDS24</span>' +
                '<span class="brand-suit">♦</span>' +
              '</div>' +
            '</div>' +

            '<div class="hero-content">' +
              '<h1 class="hero-title">Your Table Awaits</h1>' +
              '<p class="hero-desc">Thirteen-card Indian Rummy in an exclusive private club. Create a room, share the code with friends, and take your seat at the table.</p>' +
            '</div>' +

            '<!-- Authentic Cards24 Mini Card Fan -->' +
            '<div class="hero-card-fan" aria-hidden="true">' +
              '<div class="hero-fan-card fan-back"><div class="card back"></div></div>' +
              '<div class="hero-fan-card fan-ace">' + cardAce + '</div>' +
              '<div class="hero-fan-card fan-king">' + cardKing + '</div>' +
            '</div>' +

            '<div class="hero-footer">' +
              '<button class="btn-rules-pill" data-a="rules">' +
                '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>' +
                'How to Play' +
              '</button>' +
              '<div class="hero-mode-pill ' + (offline ? 'offline' : 'online') + '">' +
                '<span class="mode-dot"></span>' +
                '<span class="mode-lbl">' + (offline ? 'Local Browser Mode' : 'Live Multiplayer') + '</span>' +
              '</div>' +
            '</div>' +
          '</div>' +

          '<!-- Right: Unified Game Access Panel -->' +
          '<div class="home-access-panel">' +
            '<div class="panel-inner">' +
              '<div class="panel-header">' +
                '<h2 class="panel-title">ENTER THE TABLE</h2>' +
                '<div class="panel-line"></div>' +
              '</div>' +

              '<!-- Player Name Input -->' +
              '<div class="field-block">' +
                '<label class="field-label" for="nm">YOUR NAME</label>' +
                '<div class="input-wrap">' +
                  '<input id="nm" type="text" maxlength="14" autocomplete="off" spellcheck="false" value="' + esc(me.name) + '" placeholder="e.g. Aarav">' +
                '</div>' +
              '</div>' +

              '<!-- Create Room Action -->' +
              '<div class="action-block">' +
                '<button class="btn-home-create" data-a="create">' +
                  '<span class="btn-primary-title">CREATE ROOM</span>' +
                  '<span class="btn-primary-sub">Start a new private 2–6 player table</span>' +
                '</button>' +
              '</div>' +

              '<!-- Divider -->' +
              '<div class="home-divider">' +
                '<span class="div-line"></span>' +
                '<span class="div-text">OR JOIN FRIENDS</span>' +
                '<span class="div-line"></span>' +
              '</div>' +

              '<!-- Join Room Action -->' +
              '<div class="field-block">' +
                '<label class="field-label" for="jc">ENTER ROOM CODE</label>' +
                '<div class="join-input-group">' +
                  '<input id="jc" class="input-code" type="text" maxlength="140" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="CODE OR LINK" aria-label="Room code" value="' + esc(prefill || '') + '">' +
                  '<button class="btn-home-join" data-a="join">JOIN</button>' +
                '</div>' +
              '</div>' +

              '<!-- Rejoin Previous Table (Conditional) -->' +
              (resume ? (
                '<div class="rejoin-card">' +
                  '<div class="rejoin-details">' +
                    '<span class="rejoin-label">PREVIOUS TABLE</span>' +
                    '<span class="rejoin-code">' + esc(resume) + '</span>' +
                  '</div>' +
                  '<button class="btn-home-rejoin" data-a="resume" data-code="' + esc(resume) + '">REJOIN</button>' +
                '</div>'
              ) : '') +

              '<!-- iOS PWA Tip (Conditional, never shown inside standalone) -->' +
              ((isIOS() && !isStandalonePWA()) ? (
                '<button type="button" class="ios-install-hint" data-a="iosfs">' +
                  '<strong>iPhone Full Screen:</strong> Tap <strong>Share</strong> &rarr; <strong>Add to Home Screen</strong> before joining a table.' +
                '</button>'
              ) : '') +

              '<!-- Offline Notice (Conditional) -->' +
              (offline ? (
                '<div class="offline-note">' +
                  'Tabs in this browser can join each other, and you can add AI bots.' +
                '</div>'
              ) : '') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' + iosInstallSheetHTML();
    maybeAutoOpenIOSGuide();
    if (iosFsGuideOpen && !$app.querySelector('.ios-install-sheet')) {
      $app.insertAdjacentHTML('beforeend', iosInstallSheetHTML());
    }
    if (isStandalonePWA() && !prefill && me.name) {
      setTimeout(function () {
        var jEl = document.getElementById('jc');
        if (jEl && document.activeElement !== document.getElementById('nm')) jEl.focus();
      }, 60);
    }
  }

  function readName() {
    var el = document.getElementById('nm');
    var n = (el ? el.value : me.name).trim().slice(0, 14);
    if (!n) { toast('Enter a name first.'); if (el) el.focus(); return null; }
    me.name = n; lsSet('rr-name', n);
    return n;
  }

  async function createRoom() {
    var n = readName(); if (!n) return;
    var c = null;
    for (var i = 0; i < 6; i++) {
      var t = rid(4), snap = await db.doc('rooms/' + t).get();
      if (!snap.exists) { c = t; break; }
    }
    if (!c) { toast('Could not find a free room code. Try again.'); return; }
    await db.doc('rooms/' + c).set({ code: c, hostId: me.uid, mode: 'points', turnSecs: 45, nudges: true, status: 'lobby', createdAt: Date.now() });
    await enterRoom(c);
  }

  async function joinRoom(c) {
    var n = readName(); if (!n) return;
    c = extractRoomCode(c);
    if (c.length < 4) { toast('Enter the 4-letter room code.'); return; }
    var snap = await db.doc('rooms/' + c).get();
    if (!snap.exists) { toast('No room with that code.'); return; }
    var ps = await db.collection('rooms/' + c + '/players').get();
    var already = ps.docs.some(function (d) { return d.id === me.uid; });
    if (!already && ps.size >= 6) { toast('That table is full (6 players).'); return; }
    await enterRoom(c);
  }

  async function enterRoom(c) {
    code = c; lsSet('rr-room', c);
    seenReact = {};
    reactOpen = false;
    nudgeState.consumed = {};
    nudgeState.turnBeforeMsg = {};
    nudgeState.sessionJoinedAt = Date.now();
    cancelNudgeBubble(true);
    try { history.replaceState(null, '', '#r-' + c); } catch (e) { /* hash is optional */ }
    var mine = await db.doc('rooms/' + c + '/players/' + me.uid).get();
    var base = mine.exists ? mine.data() : { joinedAt: Date.now() };
    await db.doc('rooms/' + c + '/players/' + me.uid).set({ uid: me.uid, name: me.name, joinedAt: base.joinedAt, bot: false, seen: Date.now() });
    lsSet('rr-auto', '1');
    unsubAll();
    var timer = null;
    unsubs.push(roomRef().onSnapshot(function (s) { room = s.exists ? s.data() : null; if (!room && code) { toast('This room no longer exists.'); lsSet('rr-room', ''); renderHome(); return; } scheduleRenderRoom(); }));
    unsubs.push(playersCol().onSnapshot(function (s) {
      var m = {}, sigObj = {}; s.docs.forEach(function (d) { var v = d.data(); m[d.id] = v; var c = Object.assign({}, v); delete c.seen; sigObj[d.id] = c; });
      players = m;
      pendingBots = 0;
      Object.keys(m).forEach(function (u) {
        var r = m[u].react;
        if (seenReact[u] === undefined) {
          seenReact[u] = r ? r.t : 0;
          return;
        }
        if (r && r.t && r.t !== seenReact[u]) {
          seenReact[u] = r.t;
          floatEmoji(r.e, u);
        }
      });
      var sig = JSON.stringify(sigObj);
      if (sig !== playersSig) { playersSig = sig; scheduleRenderRoom(); }
    }));
    unsubs.push(stateRef().onSnapshot(function (s) {
      var d = s.exists ? s.data() : null;
      if (S && d && d.round === S.round && d.v < S.v) return;
      S = d; scheduleRenderRoom();
    }));
    clearInterval(tick); tick = setInterval(onTick, 500);
    clearInterval(hb); hb = setInterval(beat, 10000);
  }
  var tick = null;
  function beat() { if (code && me.uid) { try { db.doc('rooms/' + code + '/players/' + me.uid).update({ seen: Date.now() }).catch(function () { /* left the room */ }); } catch (e) { /* ignore */ } } }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      nudgeState.wasHidden = true;
    } else {
      if (nudgeState.wasHidden) {
        nudgeState.wasHidden = false;
        nudgeState.sessionJoinedAt = Date.now();
      }
      stopTitleFlash();
      beat();
      if (code && room) renderRoom();
    }
  });
  function netBanner(off) {
    var el = document.getElementById('net');
    if (off && !el) { el = document.createElement('div'); el.id = 'net'; el.className = 'toast'; el.textContent = 'You are offline. Your seat is kept, and the game resumes when you reconnect.'; document.body.appendChild(el); }
    else if (!off && el) el.remove();
  }
  window.addEventListener('offline', function () { netBanner(true); });
  window.addEventListener('online', function () { netBanner(false); beat(); toast('Back online', true); });
  function unsubAll() { clearInterval(hb); unsubs.forEach(function (u) { try { u(); } catch (e) { /* already closed */ } }); unsubs = []; clearInterval(tick); clearTimeout(botTimer); botKey = ''; pendingBots = 0; cancelNudgeBubble(true); }

  /* ================= actions ================= */
  function leaveRoom() {
    if (!room) return renderHome();
    var isMidDeal = S && S.phase === 'play' && S.status[me.uid] === 'active';
    if (isMidDeal) {
      leaveModalOpen = true;
      renderRoom();
      return;
    }
    doLeaveRoom();
  }

  async function doLeaveRoom() {
    leaveModalOpen = false;
    stopTitleFlash();
    if (code && room && S && S.phase === 'play' && S.status[me.uid] === 'active') {
      try { await act({ type: 'leave' }); } catch (e) { /* ignore */ }
    }
    try { await db.doc('rooms/' + code + '/players/' + me.uid).delete(); } catch (e) { /* ignore */ }
    lsSet('rr-room', '');
    lsSet('rr-auto', '0');
    unsubAll();
    room = null; S = null; code = null;
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    renderHome();
    toast('You left the table.', true);
  }

  function addBot() {
    if (!code || !isHost()) return;
    if (sortedPlayers().length + pendingBots >= 6) {
      toast('Table is full (6 players max).');
      return;
    }
    var names = ['Aarav', 'Kavya', 'Rohan', 'Meera', 'Vikram', 'Isha'];
    var taken = {}; sortedPlayers().forEach(function (p) { taken[p.name] = 1; });
    var nm = names.filter(function (n) { return !taken[n + ' (bot)']; })[0] || 'Bot';
    var u = 'bot-' + rid(5);
    pendingBots++;
    if (room && room.status === 'lobby') renderLobby();
    enqueue(async function () {
      try {
        var ps = await playersCol().get();
        if (ps.size >= 6) {
          toast('Table is full (6 players max).');
          return;
        }
        await db.doc('rooms/' + code + '/players/' + u).set({ uid: u, name: nm + ' (bot)', joinedAt: Date.now(), bot: true });
      } finally {
        pendingBots = Math.max(0, pendingBots - 1);
      }
    });
  }
  function removePlayer(u) { enqueue(function () { return db.doc('rooms/' + code + '/players/' + u).delete(); }); }
  function setRoom(patch) { enqueue(function () { return roomRef().update(patch); }); }

  function eligibleOrder() {
    var base = (S && S.result && S.result.totals) || {}, limit = (S && S.limit) || L.MODES[room.mode].limit || 0;
    return sortedPlayers().filter(function (p) { return !(limit && (base[p.uid] || 0) >= limit); }).slice(0, 6).map(function (p) { return p.uid; });
  }
  function startDeal(fresh) {
    var order = eligibleOrder();
    if (order.length < 2) { toast('Need at least 2 players. Add a bot or wait for friends.'); return; }
    var base = fresh ? {} : Object.assign({}, (S && S.result && S.result.totals) || {});
    var limit = L.MODES[room.mode].limit, alive = 0;
    Object.keys(base).forEach(function (u) { if (!limit || base[u] < limit) alive = Math.max(alive, base[u]); });
    order.forEach(function (u) { if (base[u] === undefined) base[u] = limit ? alive : 0; });
    var round = fresh ? 0 : ((S && S.round) || 0) + 1;
    var deal = L.newDeal({ order: order, round: round, mode: room.mode, baseTotals: base, now: Date.now() });
    dismissed = ''; sel = {}; lastDrawnId = null; layout = []; layoutKey = '';
    if (offline) { S = deal; renderRoom(); }
    enqueue(async function () { await stateRef().set(deal); await roomRef().update({ status: 'playing' }); });
  }
  function backToLobby() {
    if (offline) { if (room) room.status = 'lobby'; S = null; renderRoom(); }
    enqueue(async function () { await stateRef().delete(); await roomRef().update({ status: 'lobby' }); });
    dismissed = '';
  }

  function act(a, opts) {
    opts = opts || {};
    if (!S || Date.now() < dealUntil) {
      if (Date.now() < dealUntil) toast('Cards are being dealt');
      return;
    }
    try {
      var pre = opts.skipFly ? null : captureFor(a), prev = S, next = L.apply(S, Object.assign({ uid: me.uid }, a), Date.now());
      S = next; confirmDrop = false;
      if (a.type !== 'drawStock' && a.type !== 'drawDiscard') cancelNudgeBubble(true);
      if (a.type === 'drawStock' || a.type === 'drawDiscard') {
        var nh = next.hands[me.uid] || [];
        lastDrawnId = nh.length ? nh[nh.length - 1] : null;
      } else {
        lastDrawnId = null;
      }
      sfx(a.type === 'discard' ? 'discard' : 'draw');
      animLockUntil = 0;
      renderRoom();
      if (!opts.skipFly) flyAfter(a, pre, next);
      enqueue(function () { return commit(next, prev, false); });
    } catch (e) {
      sfx('err');
      var msg = e.message || 'That move is not allowed.';
      if (msg.indexOf('picked up') >= 0) msg = 'You just picked this card up, choose another';
      else if (msg.indexOf('Joker') >= 0) msg = "Jokers can't be taken from the open pile";
      toast(msg);
    }
  }
  function actAs(uid, a) {
    try {
      var prev = S, next = L.apply(S, Object.assign({ uid: uid }, a), Date.now());
      S = next;
      if (a.type !== 'drawStock' && a.type !== 'drawDiscard') cancelNudgeBubble(true);
      renderRoom();
      enqueue(function () { return commit(next, prev, true); });
    } catch (e) { /* stale bot/timeout move, ignore */ }
  }
  var QUICK_CHAT_MESSAGES = [
    { text: 'jaldi khel', lines: ['jaldi', 'khel'], icon: '⚡' },
    { text: 'so gaya kya', lines: ['so gaya', 'kya'], icon: '😴' },
    { text: 'tumse na ho payega', lines: ['tumse na', 'ho payega'], icon: '😜' },
    { text: 'loveday ❤️', lines: ['loveday'], icon: '❤️' },
    { text: 'abe saal', lines: ['abe', 'saal'], icon: '😤' },
    { text: 'aur kitne der', lines: ['aur kitne', 'der'], icon: '⏳' },
    { text: 'BC', lines: ['BC'], icon: '🔥' },
    { text: 'MC', lines: ['MC'], icon: '💥' }
  ];
  var lastReactSentAt = 0;
  function qcSectorPath(cx, cy, rIn, rOut, degStart, degEnd) {
    var rad = Math.PI / 180;
    var a1 = degStart * rad, a2 = degEnd * rad;
    var x1o = cx + rOut * Math.cos(a1), y1o = cy + rOut * Math.sin(a1);
    var x2o = cx + rOut * Math.cos(a2), y2o = cy + rOut * Math.sin(a2);
    var x2i = cx + rIn * Math.cos(a2), y2i = cy + rIn * Math.sin(a2);
    var x1i = cx + rIn * Math.cos(a1), y1i = cy + rIn * Math.sin(a1);
    return 'M' + x1o.toFixed(2) + ' ' + y1o.toFixed(2) +
      ' A' + rOut + ' ' + rOut + ' 0 0 1 ' + x2o.toFixed(2) + ' ' + y2o.toFixed(2) +
      ' L' + x2i.toFixed(2) + ' ' + y2i.toFixed(2) +
      ' A' + rIn + ' ' + rIn + ' 0 0 0 ' + x1i.toFixed(2) + ' ' + y1i.toFixed(2) + ' Z';
  }
  function quickChatHTML() {
    var cx = 180, cy = 180, rIn = 74, rOut = 172, rMid = 126;
    var wedges = QUICK_CHAT_MESSAGES.map(function (item, idx) {
      var centerDeg = -90 + idx * 45;
      var d = qcSectorPath(cx, cy, rIn, rOut, centerDeg - 20.4, centerDeg + 20.4);
      var rad = centerDeg * (Math.PI / 180);
      var tx = cx + rMid * Math.cos(rad);
      var ty = cy + rMid * Math.sin(rad);
      var twoLines = item.lines.length > 1;
      var line1Y = twoLines ? (ty - 14) : (ty - 6);
      var line2Y = ty + 2;
      var iconY = twoLines ? (ty + 21) : (ty + 16);
      return '<g class="qc-wedge" data-a="quickmsg" data-idx="' + idx + '" role="menuitem" aria-label="' + esc(item.text) + '">' +
        '<path class="qc-wedge-bg" d="' + d + '"/>' +
        '<text class="qc-wedge-txt" x="' + tx.toFixed(1) + '" y="' + line1Y.toFixed(1) + '" text-anchor="middle" dominant-baseline="central">' + esc(item.lines[0]) + '</text>' +
        (twoLines ? '<text class="qc-wedge-txt" x="' + tx.toFixed(1) + '" y="' + line2Y.toFixed(1) + '" text-anchor="middle" dominant-baseline="central">' + esc(item.lines[1]) + '</text>' : '') +
        '<text class="qc-wedge-icon" x="' + tx.toFixed(1) + '" y="' + iconY.toFixed(1) + '" text-anchor="middle" dominant-baseline="central">' + item.icon + '</text>' +
      '</g>';
    }).join('');
    return '<div class="quickchat-backdrop" data-a="closereact" aria-hidden="true"></div>' +
      '<div class="quickchat-wheel" id="quickchat-wheel" data-a="noop" role="menu" aria-label="Quick chat">' +
        '<svg class="qc-svg" viewBox="0 0 360 360" aria-hidden="false">' +
          '<circle class="qc-outer-halo" cx="180" cy="180" r="174"/>' +
          wedges +
        '</svg>' +
        '<div class="qc-center-medallion" data-a="dealer" title="Close quick chat" role="button" aria-label="Close quick chat">' +
          '<img src="dealer-lady.png" class="qc-dealer-img" alt="Dealer">' +
        '</div>' +
        '<button type="button" class="qc-close-btn" data-a="closereact" aria-label="Close quick chat">✕</button>' +
      '</div>';
  }
  function react(e) {
    if (!e) return;
    var now = Date.now();
    if (now - lastReactSentAt < 350) return;
    lastReactSentAt = now;
    reactOpen = false;
    seenReact[me.uid] = now;
    if (code) {
      enqueue(function () { return db.doc('rooms/' + code + '/players/' + me.uid).update({ react: { e: e, t: now } }); });
    }
    renderRoom();
    floatEmoji(e, me.uid);
  }
  function floatEmoji(e, u) {
    if (!e) return;
    var prefix = (u && u !== me.uid && players && players[u]) ? (pname(u) + ': ') : '';
    dealerSay(prefix + e);
    dealerPlay('talk', 900);
  }

  /* ================= host driver: bots + turn timer ================= */
  var AWAY_MS = 30000, autoKey = '', autoAt = 0, awayKey = '', hkN = 0;
  function online(p) { return !!p && (p.bot || Date.now() - (p.seen || p.joinedAt || 0) < AWAY_MS); }
  function housekeeping() {
    if (!room) return;
    var ak = sortedPlayers().filter(function (p) { return !online(p); }).map(function (p) { return p.uid; }).join(',');
    if (ak !== awayKey) { awayKey = ak; renderRoom(); }
    if (Object.keys(players).length && !online(players[room.hostId])) {
      var cand = sortedPlayers().filter(function (p) { return !p.bot && online(p); })[0];
      if (cand && cand.uid === me.uid && room.hostId !== me.uid) { setRoom({ hostId: me.uid }); toast('The host is away. You are the host now.', true); }
    }
  }
  function onTick() {
    if (room && ++hkN % 10 === 0) housekeeping();
    var tEl = document.getElementById('timer');
    if (!S || (S.phase !== 'play' && S.phase !== 'meld') || !room) { if (tEl) tEl.textContent = '--:--'; cancelNudgeBubble(true); return; }
    var secs = room.turnSecs == null ? 45 : room.turnSecs;
    if (S.phase === 'meld') {
      cancelNudgeBubble(true);
      var mDue = (S.meldAt || Date.now()) + secs * 1000;
      var mLeft = secs ? Math.max(0, Math.ceil((mDue - Date.now()) / 1000)) : null;
      if (tEl) {
        if (mLeft === null) tEl.textContent = '--:--';
        else {
          var mm = Math.floor(mLeft / 60), ss = mLeft % 60;
          tEl.textContent = (mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss;
        }
      }
      var mcEl = document.getElementById('meld-countdown');
      if (mcEl) mcEl.textContent = mLeft === null ? 'No timer' : (mLeft + 's');
      if (secs && Date.now() >= mDue) {
        var amActive = S.order.indexOf(me.uid) >= 0 && S.status[me.uid] === 'active';
        var submitted = S.meldSubmitted && S.meldSubmitted[me.uid];
        var mKey = S.round + ':meld:' + me.uid;
        if (amActive && me.uid !== S.winner && !submitted && (autoKey !== mKey || Date.now() - autoAt > 4000)) {
          autoKey = mKey; autoAt = Date.now();
          act({ type: 'submitMeld', groups: layout });
          return;
        }
        var fWait = isHost() ? 600 : 2500 + 1500 * seatIdx(me.uid);
        var fKey = S.round + ':finishMeld';
        if (Date.now() - mDue >= fWait && (autoKey !== fKey || Date.now() - autoAt > 6000)) {
          autoKey = fKey; autoAt = Date.now();
          actAs(S.winner || me.uid, { type: 'finishMeld' });
        }
      }
      return;
    }
    var due = Math.max(S.turnAt, dealUntil) + secs * 1000;
    var left = secs ? Math.max(0, Math.ceil((due - Date.now()) / 1000)) : null;
    if (tEl) {
      var startT = S.startedAt || S.turnAt || Date.now();
      var elapsedSec = Math.max(0, Math.floor((Date.now() - startT) / 1000));
      var elMm = Math.floor(elapsedSec / 60);
      var elSs = elapsedSec % 60;
      var elTimeStr = (elMm < 10 ? '0' : '') + elMm + ':' + (elSs < 10 ? '0' : '') + elSs;
      tEl.textContent = elTimeStr;
    }

    checkSlowPlayerNudge(Date.now());

    var activeRings = document.querySelectorAll('.table-seat.turn .seat-turn-ring circle, .my-seat-avatar.turn .seat-turn-ring circle');
    if (activeRings.length && secs && left !== null) {
      var pct = Math.max(0, Math.min(1, left / secs));
      var circumference = 289;
      Array.prototype.forEach.call(activeRings, function (ring) {
        ring.style.strokeDasharray = circumference;
        ring.style.strokeDashoffset = (circumference * (1 - pct)).toFixed(1);
      });
    }
    if (S.turn === me.uid && left !== null && left > 0 && left <= 3 && left !== lastBuzz) {
      lastBuzz = left; sfx('draw');
      try { if (navigator.vibrate) navigator.vibrate(25); } catch (e) { /* no haptics */ }
    }
    var p = players[S.turn];
    if (secs && p && !p.bot && S.status[S.turn] === 'active') {
      /* Any connected player can enforce the timer, so a missing host cannot freeze the table. */
      var wait = isHost() ? 0 : 3000 + 2000 * seatIdx(me.uid), key = S.round + ':' + S.turnN + ':' + S.turn;
      if (Date.now() - due >= wait && (autoKey !== key || Date.now() - autoAt > 8000)) { autoKey = key; autoAt = Date.now(); actAs(S.turn, { type: 'auto' }); }
    }
  }
  function driveBots() {
    if (!S) return;
    if (S.phase === 'meld') {
      var pendingBot = S.order.find(function (u) {
        var bp = players[u];
        return bp && bp.bot && u !== S.winner && S.status[u] === 'active' && !(S.meldSubmitted && S.meldSubmitted[u]);
      });
      if (!pendingBot) return;
      var mKey = S.round + ':meldBot:' + pendingBot;
      if (botKey === mKey) return;
      botKey = mKey; clearTimeout(botTimer);
      botTimer = setTimeout(function () {
        if (!S || S.phase !== 'meld') return;
        if (S.meldSubmitted && S.meldSubmitted[pendingBot]) return;
        actAs(pendingBot, { type: 'submitMeld', groups: null });
      }, isHost() ? 1400 : 6500 + seatIdx(me.uid) * 1500);
      return;
    }
    if (S.phase !== 'play') return;
    var p = players[S.turn];
    if (!p || !p.bot || S.status[S.turn] !== 'active') return;
    var key = S.round + ':' + S.turnN + ':' + S.stage + ':' + S.turn;
    if (botKey === key) return;
    botKey = key; clearTimeout(botTimer);
    botTimer = setTimeout(function () {
      if (!S || S.phase !== 'play') return;
      var cur = S.round + ':' + S.turnN + ':' + S.stage + ':' + S.turn;
      if (cur !== key) return;
      var mv; try { mv = L.botMove(S, S.turn); } catch (e) { mv = { type: 'drawStock' }; }
      actAs(S.turn, mv);
    }, isHost() ? 900 + Math.random() * 700 : 7000 + seatIdx(me.uid) * 1500);
  }

  /* ================= hand layout ================= */
  function sortCards(ids) {
    return ids.slice().sort(function (a, b) {
      var A = L.INFO[a], B = L.INFO[b];
      if (A.joker !== B.joker) return A.joker ? 1 : -1;
      return A.suit - B.suit || A.rank - B.rank || a - b;
    });
  }
  function suitLayout(hand) {
    var by = {}, out = [];
    sortCards(hand).forEach(function (id) { var c = L.INFO[id], k = c.joker ? 'j' : c.suit; (by[k] = by[k] || []).push(id); });
    ['0', '1', '2', '3', 'j'].forEach(function (k) { if (by[k]) out.push(by[k]); });
    return out;
  }
  function reconcile(hand) {
    var key = code + ':' + S.round + ':' + me.uid;
    if (layoutKey !== key) {
      layoutKey = key; layout = [];
      var stored = lsGet('rr-lay-' + key);
      if (stored) { try { layout = JSON.parse(stored); } catch (e) { layout = []; } }
    }
    var have = {}; hand.forEach(function (id) { have[id] = 1; });
    var seen = {};
    layout = layout.map(function (g) { return g.filter(function (id) { if (have[id] && !seen[id]) { seen[id] = 1; return true; } return false; }); }).filter(function (g) { return g.length; });
    var extra = hand.filter(function (id) { return !seen[id]; });
    if (!layout.length || extra.length > 2) layout = suitLayout(hand);
    else extra.forEach(function (id) { layout.push([id]); });
    Object.keys(sel).forEach(function (id) { if (!have[id]) delete sel[id]; });
  }
  function saveLayout() {
    var key = (code && S && me && me.uid) ? (code + ':' + S.round + ':' + me.uid) : layoutKey;
    if (key) {
      layoutKey = key;
      lsSet('rr-lay-' + key, JSON.stringify(layout));
    }
  }
  function selIds() { return Object.keys(sel).map(Number); }

  function canGroupSelection() {
    var ids = selIds();
    if (!ids.length) return false;
    if (ids.length >= 2) return true;
    var singleId = ids[0];
    return layout.some(function (g) { return g.length > 1 && g.indexOf(singleId) >= 0; });
  }
  function groupSelected() {
    var ids = selIds(); if (!ids.length) return;
    var srcGroups = [], firstGi = -1;
    layout.forEach(function (g, gi) {
      if (g.some(function (id) { return !!sel[id]; })) {
        srcGroups.push(gi);
        if (firstGi < 0) firstGi = gi;
      }
    });
    if (firstGi < 0) return;

    // Selecting all cards of a single existing group: sort in place instead of moving it to the end
    if (srcGroups.length === 1 && ids.length === layout[firstGi].length) {
      layout[firstGi] = sortCards(ids);
      justGroupedIdx = firstGi;
      sel = {}; lastDrawnId = null; saveLayout(); renderRoom();
      return;
    }

    var splitWithinSingle = (srcGroups.length === 1);
    var nonEmptyBefore = 0;
    for (var i = 0; i < firstGi; i++) {
      if (layout[i].some(function (id) { return !sel[id]; })) nonEmptyBefore++;
    }
    var insertIdx = splitWithinSingle ? nonEmptyBefore + 1 : nonEmptyBefore;
    layout = layout.map(function (g) { return g.filter(function (id) { return !sel[id]; }); }).filter(function (g) { return g.length; });
    insertIdx = Math.max(0, Math.min(insertIdx, layout.length));
    layout.splice(insertIdx, 0, sortCards(ids));
    justGroupedIdx = insertIdx;
    sel = {}; lastDrawnId = null; saveLayout(); renderRoom();
  }
  function moveSelectedTo(gi) {
    var ids = selIds(); if (!ids.length || !layout[gi]) return;
    var targetGroup = layout[gi];
    layout = layout.map(function (g, i) {
      return i === gi ? sortCards(targetGroup.filter(function (id) { return !sel[id]; }).concat(ids)) : g.filter(function (id) { return !sel[id]; });
    });
    var nextTarget = layout[gi];
    layout = layout.filter(function (g) { return g.length; });
    justGroupedIdx = layout.indexOf(nextTarget);
    sel = {}; lastDrawnId = null; saveLayout(); renderRoom();
  }
  function autoArrange() {
    var hand = S.hands[me.uid];
    if (hand.length === 13) {
      var r = L.solve(hand, S.wild);
      var gs = r.groups.map(function (g) { return g.ids; }), used = {};
      r.groups.forEach(function (g) { g.ids.forEach(function (id) { used[id] = 1; }); });
      var rest = hand.filter(function (id) { return !used[id]; });
      layout = gs.concat(rest.length ? suitLayout(rest) : []);
    } else layout = suitLayout(hand);
    sel = {}; lastDrawnId = null; saveLayout(); renderRoom();
  }
  function sortBySuit() { layout = suitLayout(S.hands[me.uid]); sel = {}; lastDrawnId = null; saveLayout(); renderRoom(); }

  /* ================= card + hand rendering ================= */
  function cardHTML(id, extra) {
    if (id == null || !L.INFO[id]) return '<div class="card" style="opacity:.2"></div>';
    var c = L.INFO[id], wild = S ? S.wild : 0;
    var isWild = !c.joker && wild > 0 && c.rank === wild;
    var cls = (extra || '') + (dragIds && dragIds[id] ? ' ghosted' : '');
    if (window.RummyCards) return RummyCards.cardHTML(id, c, { wild: isWild, cls: cls.trim() });
    var sym = L.SUIT_SYM[c.suit] + '︎';
    return '<div class="card" data-card="' + id + '"><span class="tl">' + L.RANK_LBL[c.rank] + '<b>' + sym + '</b></span></div>';
  }
  var TAGS = ['Loose', 'Set', 'Sequence', 'Pure'];
  function tagFor(g) {
    if (g.length <= 1) return null;
    if (g.length === 2) return [0, 'Loose'];
    var t = L.classify(g, S.wild);
    return [t, t ? TAGS[t] : 'Invalid'];
  }

  function handStats(hand) {
    var pure = 0, seqs = 0, groups = layout.map(function (g) { return { g: g, t: g.length >= 3 ? L.classify(g, S.wild) : 0 }; });
    groups.forEach(function (x) { if (x.t === 3) pure++; if (x.t >= 2) seqs++; });
    var ok = pure >= 1 && seqs >= 2, dead = 0;
    groups.forEach(function (x) { var counts = x.t === 3 || x.t === 2 || (x.t === 1 && ok); if (!counts) x.g.forEach(function (id) { dead += L.pts(id, S.wild); }); });
    return { pure: pure, seqs: seqs, dead: Math.min(80, dead), ok: ok };
  }

  
  function chooseDeclareDiscard(hand) {
    var di = declareInfo(hand);
    var validDiscard = di ? di.find(function (e) { return e.valid; }) : null;
    if (validDiscard) return validDiscard.id;
    var evs = L.evalDiscards(hand, S.wild);
    evs.sort(function (a, b) { return a.cost - b.cost; });
    return evs[0] ? evs[0].id : hand[hand.length - 1];
  }

  function handleFinishWithCard(cardId) {
    if (cardId == null) return;
    var hand = S.hands[me.uid] || [];
    var rest = hand.filter(function (id) { return id !== cardId; });
    var solved = L.solve(rest, S.wild);
    if (solved.valid) {
      act({ type: 'declare', card: cardId });
    } else {
      confirmWrongDeclareCard = cardId;
      renderRoom();
    }
  }

  function declareInfo(hand) {
    if (hand.length !== 14) return null;
    var key = hand.slice().sort().join(',') + ':' + S.wild;
    if (evCache.key !== key) evCache = { key: key, ev: L.evalDiscards(hand, S.wild) };
    return evCache.ev;
  }

  /* ================= room render ================= */
  var lastHTMLKey = '';
  function renderRoom() {
    if (!code || !room) return;
    if (pointerIsDown) {
      deferredRender = true;
      return;
    }
    if (Date.now() < animLockUntil) {
      if (!renderPending) { renderPending = true; setTimeout(function () { renderPending = false; renderRoom(); }, animLockUntil - Date.now() + 20); }
      return;
    }
    if (!S || room.status === 'lobby') { renderLobby(); return; }
    renderTable();
    driveBots();
  }

  function renderLobby() {
    document.body.dataset.view = 'lobby';
    var ps = sortedPlayers(), host = isHost(), mode = room.mode || 'points';
    var seats = '';
    for (var i = 0; i < 6; i++) {
      var p = ps[i];
      if (p) {
        var isMe = p.uid === me.uid;
        var isRoomHost = p.uid === room.hostId;
        var isOnline = online(p);
        var initial = (p.name || 'P').trim().charAt(0).toUpperCase();
        var sIdx = seatIdx(p.uid);
        seats +=
          '<div class="lobby-seat taken' + (isMe ? ' seat-me' : '') + '">' +
            '<div class="lobby-avatar av' + sIdx + '">' +
              '<span class="avatar-initial">' + esc(initial) + '</span>' +
            '</div>' +
            '<div class="lobby-player-info">' +
              '<div class="lobby-player-name" title="' + esc(p.name) + '">' + esc(p.name) + '</div>' +
              '<div class="lobby-player-pills">' +
                (isRoomHost ? '<span class="pill gold">Host</span>' : '') +
                (isMe ? '<span class="pill ok">You</span>' : '') +
                (p.bot ? '<span class="pill bot">Bot</span>' : '') +
                (!isOnline ? '<span class="pill bad">Away</span>' : '') +
              '</div>' +
            '</div>' +
            (host && !isMe ? '<button class="btn-remove-player" data-a="remove" data-u="' + esc(p.uid) + '" aria-label="Remove ' + esc(p.name) + '" title="Remove player">✕</button>' : '') +
          '</div>';
      } else {
        seats +=
          '<div class="lobby-seat empty">' +
            '<div class="lobby-avatar empty-avatar">' +
              '<svg viewBox="0 0 24 24" class="empty-icon" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">' +
                '<path d="M12 5v14M5 12h14"/>' +
              '</svg>' +
            '</div>' +
            '<div class="lobby-player-info">' +
              '<div class="empty-seat-title">Open Seat</div>' +
              '<div class="empty-seat-desc">Waiting for player</div>' +
            '</div>' +
          '</div>';
      }
    }

    var modes = Object.keys(L.MODES).map(function (k) {
      var isSelected = mode === k;
      var tag = k === 'points' ? 'CLASSIC' : (k === 'pool101' ? 'POOL 101' : 'POOL 201');
      return (
        '<button class="mode-card' + (isSelected ? ' selected' : '') + '" data-a="mode" data-m="' + k + '" role="radio" aria-checked="' + isSelected + '" aria-pressed="' + isSelected + '" ' + (host ? '' : 'disabled') + '>' +
          '<div class="mode-radio-box">' +
            '<div class="mode-radio-circle">' +
              '<div class="mode-radio-dot"></div>' +
            '</div>' +
          '</div>' +
          '<div class="mode-content">' +
            '<div class="mode-title-row">' +
              '<span class="mode-title">' + esc(L.MODES[k].label) + '</span>' +
              '<span class="mode-tag">' + tag + '</span>' +
            '</div>' +
            '<div class="mode-blurb">' + esc(L.MODES[k].blurb) + '</div>' +
          '</div>' +
        '</button>'
      );
    }).join('');

    var ctaHTML = '';
    if (host) {
      if (ps.length < 2) {
        ctaHTML =
          '<div class="lobby-status-banner waiting">' +
            '<span class="status-pulse-dot"></span>' +
            '<div class="status-banner-text">' +
              '<div class="status-banner-title">WAITING FOR A SECOND PLAYER</div>' +
              '<div class="status-banner-sub">At least 2 players are required to deal cards</div>' +
            '</div>' +
          '</div>';
      } else {
        ctaHTML =
          '<button class="btn-deal-action" data-a="start">' +
            '<span class="deal-btn-shine"></span>' +
            '<svg class="deal-btn-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14v2H5z"/>' +
            '</svg>' +
            '<div class="deal-btn-text">' +
              '<span class="deal-btn-title">DEAL THE CARDS</span>' +
              '<span class="deal-btn-sub">Start round with ' + ps.length + ' players</span>' +
            '</div>' +
          '</button>';
      }
    } else {
      ctaHTML =
        '<div class="lobby-status-banner waiting non-host">' +
          '<span class="status-pulse-dot"></span>' +
          '<div class="status-banner-text">' +
            '<div class="status-banner-title">WAITING FOR HOST TO DEAL</div>' +
            '<div class="status-banner-sub">The host will begin once all players are ready</div>' +
          '</div>' +
        '</div>';
    }

    var timerOptions = [20, 30, 45, 60, 0].map(function (n) {
      return '<option value="' + n + '"' + ((room.turnSecs == null ? 45 : room.turnSecs) === n ? ' selected' : '') + '>' + (n ? n + ' seconds' : 'No timer') + '</option>';
    }).join('');

    $app.innerHTML =
      '<div class="lobby">' +
        '<div class="lobby-inner">' +
          '<header class="lobby-header-bar">' +
            '<div class="lobby-brand-group">' +
              '<span class="lobby-brand-title">CARDS24</span>' +
              '<span class="lobby-brand-sep">|</span>' +
              '<span class="lobby-brand-sub">TABLE LOBBY</span>' +
            '</div>' +
            '<div class="lobby-nav-actions">' +
              '<button class="btn lobby-nav-btn" data-a="rules" title="How to play Indian Rummy">' +
                '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>' +
                '<span>Rules</span>' +
              '</button>' +
              '<button class="btn lobby-nav-btn btn-leave" data-a="leave" title="Leave table">' +
                '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>' +
                '<span>Leave</span>' +
              '</button>' +
            '</div>' +
          '</header>' +

          '<div class="lobby-dashboard">' +
            '<div class="lobby-col lobby-col-left">' +
              '<div class="panel lobby-panel room-code-panel">' +
                '<div class="panel-eyebrow">ROOM CODE · SHARE WITH FRIENDS</div>' +
                '<div class="room-code-row">' +
                  '<div class="room-code-badge">' +
                    '<span class="room-code-val">' + esc(code) + '</span>' +
                  '</div>' +
                  '<div class="room-copy-actions">' +
                    '<button class="btn gold lobby-copy-btn" data-a="copy" title="Copy invite link">' +
                      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>' +
                      '<span>Copy invite link</span>' +
                    '</button>' +
                    '<button class="btn lobby-copy-btn lobby-copy-code-btn" data-a="copycode" title="Copy room code">' +
                      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' +
                      '<span>Copy room code</span>' +
                    '</button>' +
                  '</div>' +
                '</div>' +
                '<div class="room-code-hint">iPhone friends: install the app first, then enter the code.</div>' +
              '</div>' +

              '<div class="panel lobby-panel players-panel">' +
                '<div class="panel-header-row">' +
                  '<div class="players-count-box">' +
                    '<span class="panel-eyebrow">SEATED PLAYERS</span>' +
                    '<span class="players-count-chip">' + Math.min(ps.length, 6) + ' / 6</span>' +
                  '</div>' +
                  (host ? '<button class="btn lobby-addbot-btn" data-a="addbot" ' + (ps.length + pendingBots >= 6 ? 'disabled' : '') + ' title="Add computer player">' +
                    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>' +
                    '<span>' + (ps.length >= 6 ? 'Table Full' : 'Add Bot') + '</span>' +
                  '</button>' : '') +
                '</div>' +
                '<div class="lobby-seats-grid">' + seats + '</div>' +
              '</div>' +
            '</div>' +

            '<div class="lobby-col lobby-col-right">' +
              '<div class="lobby-action-slot">' + ctaHTML + '</div>' +

              '<div class="panel lobby-panel gametype-panel">' +
                '<div class="panel-eyebrow">GAME TYPE ' + (host ? '' : '<span class="host-badge">(HOST CHOOSES)</span>') + '</div>' +
                '<div class="modes-list" role="radiogroup" aria-label="Game Type">' + modes + '</div>' +

                '<div class="lobby-settings-bar">' +
                  '<div class="lobby-field timer-field">' +
                    '<label for="ts" class="setting-lbl">TURN TIMER</label>' +
                    '<div class="select-wrap">' +
                      '<select id="ts" data-a="timer" ' + (host ? '' : 'disabled') + '>' + timerOptions + '</select>' +
                      '<svg class="select-arrow" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>' +
                    '</div>' +
                  '</div>' +
                  '<div class="lobby-field nudges-field">' +
                    '<label for="dn" class="setting-lbl">DEALER NUDGES</label>' +
                    '<div class="select-wrap">' +
                      '<select id="dn" data-a="nudges" ' + (host ? '' : 'disabled') + '>' +
                        '<option value="1"' + (room.nudges !== false ? ' selected' : '') + '>On</option>' +
                        '<option value="0"' + (room.nudges === false ? ' selected' : '') + '>Off</option>' +
                      '</select>' +
                      '<svg class="select-arrow" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>' +
                    '</div>' +
                  '</div>' +
                  '<div class="lobby-field theme-field">' +
                    '<span class="setting-lbl">TABLE THEME</span>' +
                    '<button class="btn lobby-theme-btn" data-a="felt" title="Toggle table felt color">' +
                      '<span class="theme-swatch swatch-' + felt + '"></span>' +
                      '<span class="theme-name">FELT: <b>' + felt.toUpperCase() + '</b></span>' +
                    '</button>' +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</div>' +

          '</div>' +
        '</div>' +
      '</div>' + (rulesOpen ? rulesHTML() : '') + iosInstallSheetHTML();
  }

  function msgFor() {
    if (S.phase === 'ended') return ['Deal finished', ''];
    var turn = S.turn, mine = turn === me.uid, inGame = S.order.indexOf(me.uid) >= 0;
    if (!inGame) return ['Watching this deal', 'You will be dealt in next round.'];
    if (S.status[me.uid] !== 'active') return ['You dropped this deal', 'Waiting for the others to finish.'];
    if (mine) return S.stage === 'draw' ? ['Your turn: draw', 'Tap the stock or the open card.'] : ['Your turn: discard', 'Select one card, then Discard or Declare.'];
    return [pname(turn) + (S.stage === 'draw' ? ' is drawing' : ' is choosing a discard'), ''];
  }

  function logText(e) {
    var n = esc(pname(e.u)), c = e.c != null ? cardName(e.c) : '';
    return { stock: n + ' drew from the stock', pickup: n + ' took ' + c, discard: n + ' discarded ' + c, drop: n + ' dropped', leave: n + ' left the table', wrong_declare: '⚠️ ' + n + ' made a wrong declaration (+80 pts)', kick: n + ' timed out and dropped', declare: n + ' declared with ' + c }[e.a] || '';
  }
  function cardName(id) { var c = L.INFO[id]; return c.joker ? 'a Joker' : L.RANK_LBL[c.rank] + L.SUIT_SYM[c.suit] + '︎'; }

  /* ================= SVGs for Royal Haveli Theme ================= */
  var SILHOUETTE_SVG = '<svg class="sil-icon" viewBox="0 0 24 24" width="22" height="22"><path fill="rgba(248,244,230,0.85)" d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>';
  var SIGNAL_SVG = '<svg viewBox="0 0 24 24" class="signal-ico" width="16" height="16" fill="none" stroke="#e74c3c" stroke-width="2.2" stroke-linecap="round"><path d="M1 1l22 22M16.7 11a11 11 0 0 1 2.3 1.5M5 12.5a11 11 0 0 1 5.2-2.4M10.7 5a16 16 0 0 1 11.9 4M1.4 9a16 16 0 0 1 4.7-2.9M8.5 16.1a6 6 0 0 1 7 0M12 20h.01"/></svg>';

  var AVATAR_PALETTE = ['#204060', '#5c2d66', '#1e5f48', '#8a3324', '#7d4a25', '#1a525f'];
  function playerAvatarBg(u) {
    return AVATAR_PALETTE[seatIdx(u) % AVATAR_PALETTE.length];
  }

  var TROPHY_SVG = '<svg viewBox="0 0 24 24" class="hdr-ico" width="20" height="20" fill="none" stroke="#e6c678" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.45 1-1 1H8v4h8v-4h-1c-.55 0-1-.45-1-1v-2.34"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2z"/></svg>';
  var GEAR_SVG = '<svg viewBox="0 0 24 24" class="hdr-ico" width="20" height="20" fill="none" stroke="#e6c678" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  var FULLSCREEN_SVG = '<svg viewBox="0 0 24 24" class="hdr-ico" width="20" height="20" fill="none" stroke="#e6c678" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
  var EXIT_FULLSCREEN_SVG = '<svg viewBox="0 0 24 24" class="hdr-ico" width="20" height="20" fill="none" stroke="#e6c678" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6m10-10h-6V4m0 6 7-7M3 21l7-7"/></svg>';

  function updateFullscreenBtn() {
    var btns = document.querySelectorAll('[data-a="fullscreen"]');
    btns.forEach(function (btn) {
      if (btn.classList.contains('top-maroon-btn')) {
        btn.innerHTML = isFullscreen() ? EXIT_FULLSCREEN_SVG : FULLSCREEN_SVG;
      } else {
        btn.textContent = isFullscreen() ? 'Exit Fullscreen' : 'Fullscreen';
      }
    });
  }
  document.addEventListener('fullscreenchange', updateFullscreenBtn);
  document.addEventListener('webkitfullscreenchange', updateFullscreenBtn);

  function getGroupPill(g) {
    if (!g || g.length < 3) return null;
    var pureCount = 0, seqCount = 0;
    layout.forEach(function (grp) {
      if (grp.length >= 3) {
        var c = L.classify(grp, S.wild);
        if (c === 3) { pureCount++; seqCount++; }
        else if (c === 2) { seqCount++; }
      }
    });

    var t = L.classify(g, S.wild);
    if (t === 3) {
      return { cls: 'pill-green', text: '1st Life' };
    } else if (t === 2) {
      if (pureCount >= 1) {
        return { cls: 'pill-green', text: '2nd Life' };
      } else {
        return { cls: 'pill-gold', text: '2nd Life Needed' };
      }
    } else if (t === 1) {
      if (pureCount >= 1 && seqCount >= 2) {
        return { cls: 'pill-green', text: 'Valid Set' };
      } else {
        return { cls: 'pill-gold', text: '2nd Life Needed' };
      }
    } else {
      return { cls: 'pill-red', text: 'Not Correct' };
    }
  }

  function seatChipHTML(u, slot, is6p) {
    if (!u) return '';
    var p = players[u] || { uid: u, name: pname(u) };
    var st = S.status[u], n = (S.hands[u] || []).length;
    var totals = (S.result ? S.result.totals : S.baseTotals) || {};
    var tot = totals[u] || 0;
    var isTurn = S.phase === 'play' && S.turn === u && st === 'active';
    var isBot = !!(p && p.bot);
    var rawName = (p.name || 'Player').replace(/\s*\(bot\)/i, '').trim();
    var shortName = rawName.length > 9 ? rawName.slice(0, 9) + '…' : rawName;
    var isAway = p && !online(p);
    var isHostUser = (room && room.hostId === u);
    var isDealerUser = (S.order && S.order[S.dealer] === u);
    var bg = playerAvatarBg(u);

    var isLeftSlot = (slot === 'LM' || slot === 'TL' || slot === 'TL2');

    var cls = 'table-seat seat-chip opp slot-' + (slot || 'rim');
    if (isTurn) cls += ' turn';
    if (st !== 'active') cls += ' out';
    if (isAway) cls += ' away';
    if (is6p) cls += ' scale-82';

    var skipBtn = isHost() && isTurn && !isBot
      ? '<button class="btn small danger kick" data-a="kick" data-u="' + esc(u) + '" title="Skip">✕</button>'
      : '';

    return '<div class="' + cls + '" data-u="' + esc(u) + '" data-slot="' + (slot || 'rim') + '">' +
      '<div class="seat-name-wrap">' +
        '<span class="seat-player-name">' + esc(shortName) + '</span>' +
        (isBot ? '<span class="seat-bot-badge">BOT</span>' : '') +
        skipBtn +
      '</div>' +
      '<div class="seat-avatar-container">' +
        (isTurn ? '<div class="seat-turn-glow"></div><div class="seat-turn-ring-wrap"><svg class="seat-turn-ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="none" stroke="#2ecc71" stroke-width="4"/></svg></div>' : '') +
        (isDealerUser ? '<div class="seat-dealer-badge" title="Dealer">D</div>' : '') +
        '<div class="seat-avatar-disc" style="background-color:' + bg + ';">' +
          SILHOUETTE_SVG +
        '</div>' +
        (st !== 'active' ? '<div class="seat-status-tag ' + (st === 'dropped' ? 'tag-drop' : 'tag-out') + '">' + (st === 'dropped' ? 'DROP' : 'OUT') + '</div>' : '') +
        (isAway ? '<div class="seat-away-badge" title="Disconnected">' + SIGNAL_SVG + '</div>' : '') +
      '</div>' +
    '</div>';
  }

  function fitHand() {
    var handEl = document.getElementById('hand');
    if (!handEl) return;
    var cards = handEl.querySelectorAll('.card');
    if (!cards.length) return;
    var cw = cards[0].getBoundingClientRect().width || 60;
    var groups = handEl.querySelectorAll('.group');
    var G = groups.length || 1;
    var N = cards.length;
    var totalOverlaps = N - G;
    var availW = handEl.clientWidth - 20;

    var comfortableOverlap = -Math.round(cw * 0.44);

    if (totalOverlaps <= 0) {
      handEl.style.setProperty('--card-overlap', '0px');
      return;
    }

    var totalWWithComfortable = N * cw + totalOverlaps * comfortableOverlap + (G - 1) * 16;
    if (totalWWithComfortable <= availW) {
      handEl.style.setProperty('--card-overlap', comfortableOverlap + 'px');
      return;
    }

    var neededNegative = (N * cw + (G - 1) * 12) - availW;
    var overlap = - (neededNegative / totalOverlaps);
    var maxNegativeOverlap = -Math.round(cw * 0.49);
    var chosenOverlap = Math.max(maxNegativeOverlap, Math.min(comfortableOverlap, overlap));
    handEl.style.setProperty('--card-overlap', chosenOverlap.toFixed(1) + 'px');
  }

  function renderTable() {
    document.body.dataset.view = 'table';
    var inGame = S.order.indexOf(me.uid) >= 0, active = inGame && S.status[me.uid] === 'active';
    var mineTurn = S.phase === 'play' && S.turn === me.uid && active;
    var hand = inGame ? (S.hands[me.uid] || []) : [];
    if (inGame) reconcile(hand);
    var stats = handStats(hand), dInfo = mineTurn && S.stage === 'discard' ? declareInfo(hand) : null;
    var sugg = dInfo ? dInfo.filter(function (e) { return e.valid; }) : [];
    var selList = selIds(), pickSel = selList.length === 1 ? selList[0] : null;
    var declCard = null;
    if (sugg.length) { declCard = pickSel != null && sugg.some(function (e) { return e.id === pickSel; }) ? pickSel : sugg[0].id; }

    /* Opponents seating layout */
    var mIdx = S.order.indexOf(me.uid);
    var seatSeq = mIdx < 0 ? S.order.slice() : S.order.slice(mIdx + 1).concat(S.order.slice(0, mIdx));
    var seatAssignments = [];
    if (seatSeq.length === 1) {
      seatAssignments = [{ slot: 'TL', uid: seatSeq[0] }];
    } else if (seatSeq.length === 2) {
      seatAssignments = [{ slot: 'TL', uid: seatSeq[0] }, { slot: 'TR', uid: seatSeq[1] }];
    } else if (seatSeq.length === 3) {
      seatAssignments = [{ slot: 'LM', uid: seatSeq[0] }, { slot: 'TL', uid: seatSeq[1] }, { slot: 'RM', uid: seatSeq[2] }];
    } else if (seatSeq.length === 4) {
      seatAssignments = [{ slot: 'LM', uid: seatSeq[0] }, { slot: 'TL', uid: seatSeq[1] }, { slot: 'TR', uid: seatSeq[2] }, { slot: 'RM', uid: seatSeq[3] }];
    } else if (seatSeq.length >= 5) {
      seatAssignments = [
        { slot: 'LM', uid: seatSeq[0] },
        { slot: 'TL', uid: seatSeq[1] },
        { slot: 'TL2', uid: seatSeq[2] },
        { slot: 'TR', uid: seatSeq[3] },
        { slot: 'RM', uid: seatSeq[4] }
      ];
    }
    var is6p = (seatSeq.length >= 5);
    var seatsHTML = seatAssignments.map(function (s) {
      return seatChipHTML(s.uid, s.slot, is6p);
    }).join('');

    var totals = (S.result ? S.result.totals : S.baseTotals) || {};
    var myTot = totals[me.uid] || 0;
    var myRawName = (me.name || 'You').replace(/\s*\(bot\)/i, '').trim();
    var myShortName = myRawName.length > 8 ? myRawName.slice(0, 8) + '…' : myRawName;
    var myBg = playerAvatarBg(me.uid);

    /* Center piles */
    var top = S.discard[S.discard.length - 1];
    var canStock = mineTurn && S.stage === 'draw';
    var topWild = top !== undefined && (L.INFO[top].joker || L.INFO[top].rank === S.wild);
    var canPick = canStock && top !== undefined && !topWild;
    var canFinish = mineTurn && S.stage === 'discard';
    var msg = msgFor();

    var pilesHTML =
      '<div class="table-center-row">' +
        '<!-- Stock Pile -->' +
        '<div class="pile pile-stock ' + (canStock ? 'actionable' : '') + '" data-a="stock" title="Draw from Stock">' +
          '<div class="stock-cards-pair stack deck-3d' + (S.cut == null ? ' no-cut' : '') + '">' +
            (S.cut != null ? '<div class="stock-cut-under">' + cardHTML(S.cut, 'cut-card') + '<span class="cut-joker-tag">JOKER</span></div>' : '') +
            '<div class="card back stock-card card-1"></div>' +
          '</div>' +
        '</div>' +

        '<!-- SHOW HERE / Finish Slot -->' +
        '<div class="pile finish-pile ' + (canFinish ? 'actionable' : '') + '" data-a="finish" title="Show / Finish Slot">' +
          '<div class="show-here-slot' + (S.finish != null ? ' has-card' : '') + '">' +
            (S.finish != null ? cardHTML(S.finish) : '<span class="show-here-txt">SHOW<br>HERE</span>') +
          '</div>' +
        '</div>' +

        '<!-- Open Discard Pile -->' +
        '<div class="pile pile-discard ' + (canPick ? 'actionable' : '') + '" data-a="pickup" title="Draw from Open Discard">' +
          '<div class="discard-card-wrap">' +
            (top !== undefined ? cardHTML(top) : '<div class="card empty-card" style="opacity:.25"></div>') +
          '</div>' +
        '</div>' +
      '</div>';

    /* Status Banner on Felt */
    var bannerStatusText = '';
    if (S.phase === 'ended') {
      bannerStatusText = 'Deal Completed';
    } else if (S.phase === 'meld') {
      if (S.winner === me.uid) bannerStatusText = 'You won! Waiting for others to set cards…';
      else if (S.meldSubmitted && S.meldSubmitted[me.uid]) bannerStatusText = pname(S.winner) + ' won! Cards submitted';
      else bannerStatusText = pname(S.winner) + ' won! Set your cards to reduce points';
    } else if (S.turnN === 0 && !S.last) {
      bannerStatusText = 'Dealing Wild Joker';
    } else if (mineTurn) {
      bannerStatusText = (S.stage === 'draw' ? 'Your turn: draw a card' : 'Your turn: discard a card');
    } else if (S.turn) {
      bannerStatusText = pname(S.turn) + (S.stage === 'draw' ? ' is drawing...' : ' is choosing a discard...');
    } else {
      bannerStatusText = 'Playing Deal ' + (S.round + 1);
    }
    var statusBannerHTML = '<div class="table-status-banner"><span class="status-banner-text">' + esc(bannerStatusText) + '</span></div>';

    /* Dealer */
    var dealerHTML =
      '<div class="table-dealer-anchor dealer-cell" data-a="dealer" role="button" aria-label="Dealer quick chat" aria-expanded="' + (reactOpen ? 'true' : 'false') + '">' +
        '<img src="dealer-lady.png" class="table-dealer-img" alt="Dealer">' +
        '<div class="dealer-bubble-slot" aria-hidden="true"></div>' +
      '</div>';

    /* Main Hand */
    var handHTML = '';
    if (inGame && active) {
      var moveMode = selList.length > 0;
      handHTML = layout.map(function (g, gi) {
        var pill = getGroupPill(g), anySel = g.some(function (id) { return sel[id]; });
        var pillHTML = pill
          ? '<div class="group-pill-wrap"><span class="group-pill ' + pill.cls + '">' + pill.text + '</span></div>'
          : (moveMode && !anySel ? '<div class="group-pill-wrap"><span class="group-move-pill">+ Here</span></div>' : '');
        var gCls = 'group' + (moveMode && !anySel ? ' target' : '') + (gi === justGroupedIdx ? ' group-just-formed' : '');
        return '<div class="' + gCls + '" data-g="' + gi + '">' +
          '<div class="cards">' +
            g.map(function (id) {
              var cCls = (sel[id] ? 'sel' : '') + (mineTurn && S.stage === 'discard' && id === lastDrawnId ? ' just-drawn' : '');
              return cardHTML(id, cCls.trim());
            }).join('') +
          '</div>' +
          pillHTML +
        '</div>';
      }).join('');
      justGroupedIdx = -1;
    } else {
      handHTML = '<div class="hand-empty">' + (inGame ? 'You dropped this deal.' : 'You are watching this deal.') + '</div>';
      justGroupedIdx = -1;
    }

    /* Bottom Action Bar */
    var dropPts = S.draws[me.uid] === 0 ? (S.mode === 'pool201' ? 25 : 20) : (S.mode === 'pool201' ? 50 : 40);
    var dropValStr = dropPts.toLocaleString();

    var toastMsg = '';
    if (msg[1]) toastMsg = msg[1];
    else if (mineTurn && S.stage === 'discard') toastMsg = 'Select one card to discard or show';
    else if (mineTurn && S.stage === 'draw') toastMsg = 'Tap stock or open card to draw';

    var myAvatarHTML =
      '<div class="table-my-avatar" title="' + esc(me.name) + '">' +
        '<div class="seat-avatar-container my-seat-avatar' + (mineTurn ? ' turn' : '') + '">' +
          (mineTurn ? '<div class="seat-turn-ring-wrap"><svg class="seat-turn-ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="none" stroke="#22c55e" stroke-width="5"/></svg></div>' : '') +
          (S.order && S.order[S.dealer] === me.uid ? '<div class="seat-dealer-badge" title="Dealer">D</div>' : '') +
          '<div class="seat-avatar-disc" style="background-color:' + myBg + ';">' +
            SILHOUETTE_SVG +
          '</div>' +
        '</div>' +
      '</div>';

    var myDeadPts = (inGame && active) ? stats.dead : 0;
    var pointsBadgeHTML =
      '<div class="my-points-badge" title="Current Hand Deadwood Points">' +
        '<span class="pts-lbl">POINTS</span>' +
        '<span class="pts-val">' + myDeadPts + '</span>' +
      '</div>';

    var isMeldPhase = S.phase === 'meld';
    var myMeldSubmitted = isMeldPhase && !!(S.meldSubmitted && S.meldSubmitted[me.uid]);
    var canArrangeMeld = isMeldPhase && inGame && active && me.uid !== S.winner && !myMeldSubmitted;

    var bottomBarHTML = isMeldPhase
      ? '<footer class="table-bottom-bar">' +
          '<div class="bar-left-controls">' +
            '<span class="meld-phase-badge">' + (me.uid === S.winner ? '🏆 Winner' : (myMeldSubmitted ? '✓ Submitted' : 'Set Cards')) + '</span>' +
          '</div>' +
          '<div class="bar-center-wrap">' +
            pointsBadgeHTML +
            myAvatarHTML +
          '</div>' +
          '<div class="bar-right-controls">' +
            '<button class="game-btn btn-table-group" data-a="group" ' + (canArrangeMeld && canGroupSelection() ? '' : 'disabled') + '>Group</button>' +
            (canArrangeMeld
              ? '<button class="game-btn btn-table-submit-meld" data-a="submitmeld">Submit Cards</button>'
              : '<span class="meld-wait-note">Waiting…</span>') +
          '</div>' +
        '</footer>'
      : '<footer class="table-bottom-bar">' +
          '<div class="bar-left-controls">' +
            '<button class="game-btn btn-table-drop' + (confirmDrop ? ' confirm' : '') + '" data-a="drop" ' + (mineTurn && S.stage === 'draw' ? '' : 'disabled') + '>' +
              '<span class="btn-drop-title">' + (confirmDrop ? 'Confirm' : 'Drop') + '</span>' +
              '<span class="btn-drop-pts">' + dropValStr + '</span>' +
            '</button>' +
            '<button class="game-btn btn-table-show' + (declCard != null ? ' suggest' : '') + '" data-a="declare" ' + (mineTurn && S.stage === 'discard' ? '' : 'disabled') + '>' +
              'Show' +
            '</button>' +
          '</div>' +
          '<div class="bar-center-wrap">' +
            pointsBadgeHTML +
            myAvatarHTML +
          '</div>' +
          '<div class="bar-right-controls">' +
            '<button class="game-btn btn-table-group" data-a="group" ' + (canGroupSelection() ? '' : 'disabled') + '>Group</button>' +
            '<button class="game-btn btn-table-discard" data-a="discard" ' + (mineTurn && S.stage === 'discard' && pickSel != null ? '' : 'disabled') + '>Discard</button>' +
          '</div>' +
        '</footer>';

    var quickRailHTML =
      '<div class="table-quick-rail">' +
        '<button class="game-btn btn-rail-util" data-a="auto" title="Smart Auto-Arrange">' +
          '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>' +
          '<span>Auto</span>' +
        '</button>' +
      '</div>';

    /* Top Left & Top Right Bars */
    var modeNames = { points: 'Points Rummy', pool101: 'Pool 101', pool201: 'Pool 201' };
    var modeDisplayName = modeNames[S.mode] || 'Indian Rummy';

    var topLeftHTML =
      '<div class="table-top-left">' +
        '<button class="top-maroon-btn btn-back" data-a="leave" aria-label="Leave Table" title="Leave Table">' +
          '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M19 12H5M12 19l-7-7 7-7"/>' +
          '</svg>' +
        '</button>' +
        '<div class="table-round-info">' +
          '<span class="table-elapsed-timer" id="timer">--:--</span>' +
          '<span class="table-mode-meta">' + esc(modeDisplayName) + ' · Deal ' + (S.round + 1) + (S.mode.startsWith('pool') ? ' · Limit ' + (S.mode === 'pool101' ? '101' : '201') : '') + '</span>' +
        '</div>' +
      '</div>';

    var standalone = isStandalonePWA(), ios = isIOS();
    var fsTopBtn = standalone ? '' : (ios
      ? '<button class="top-maroon-btn btn-fullscreen btn-ios-install" data-a="iosfs" aria-label="Install / Full screen" title="Install / Full screen">' +
          '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#e6c678" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M12 3v12"/><polyline points="7 8 12 3 17 8"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>' +
          '</svg>' +
        '</button>'
      : '<button class="top-maroon-btn btn-fullscreen" data-a="fullscreen" aria-label="Toggle Fullscreen" title="Toggle Fullscreen">' +
          (isFullscreen() ? EXIT_FULLSCREEN_SVG : FULLSCREEN_SVG) +
        '</button>');

    var topRightHTML =
      '<div class="table-top-right">' +
        fsTopBtn +
        '<button class="top-maroon-btn btn-menu" data-a="menu" aria-label="Table Menu" title="Menu">' +
          '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M4 7h16M4 12h16M4 17h16"/>' +
          '</svg>' +
        '</button>' +
      '</div>';

    var leaveModalHTML = leaveModalOpen ?
      '<div class="modal" data-a="cancelleave"><div class="sheet" style="max-width:380px;text-align:center;">' +
      '<h3 style="color:var(--bad);margin-top:0;">Leave Table?</h3>' +
      '<p style="font-size:13.5px;color:var(--ink);">You are currently in an active deal.</p>' +
      '<p style="font-size:12px;color:var(--muted);">Leaving mid-deal forfeits your hand and adds drop points (+' + (S.draws[me.uid] === 0 ? 20 : 40) + ' pts). Are you sure you want to leave?</p>' +
      '<div class="row" style="justify-content:center;gap:12px;margin-top:16px;">' +
      '<button class="btn" data-a="cancelleave" style="min-width:90px;">Stay</button>' +
      '<button class="btn danger" data-a="confirmleave" style="min-width:120px;">Leave Table</button>' +
      '</div></div></div>' : '';

    var wrongModalHTML = confirmWrongDeclareCard != null ?
      '<div class="modal" data-a="cancelwrong"><div class="sheet" style="max-width:390px;text-align:center;">' +
      '<h3 style="color:var(--bad);margin-top:0;">Invalid Hand — Wrong Declaration?</h3>' +
      '<p style="font-size:13px;color:var(--ink);">Your 13 cards do not form a valid declaration (needs 1 pure sequence + 1 second sequence with 0 deadwood).</p>' +
      '<p style="font-size:12px;color:var(--muted);">In RajRummy rules, declaring an invalid hand carries an <b>80-point penalty</b>!</p>' +
      '<div class="row" style="justify-content:center;gap:12px;margin-top:16px;">' +
      '<button class="btn" data-a="cancelwrong" style="min-width:90px;">Keep Playing</button>' +
      '<button class="btn danger" data-a="confirmwrong" style="min-width:140px;">Declare (-80 Pts)</button>' +
      '</div></div></div>' : '';

    maybeAutoOpenIOSGuide();
    var iosFsModalHTML = iosInstallSheetHTML();

    var menuFsRow = isStandalonePWA() ? '' : (isIOS()
      ? '<button class="btn" data-a="iosfs">Install / Full screen</button>'
      : '<button class="btn" data-a="fullscreen">' + (isFullscreen() ? 'Exit Fullscreen' : 'Fullscreen') + '</button>');

    var menuModalHTML = menuOpen ?
      '<div class="modal" data-a="closemenu"><div class="sheet menu-sheet">' +
      '<div class="menu-head"><h3>Table Menu</h3><button class="btn icon-btn small ghost" data-a="closemenu">✕</button></div>' +
      '<div class="menu-buttons">' +
      '<button class="btn" data-a="scores">Scoreboard</button>' +
      '<button class="btn" data-a="rules">How to Play</button>' +
      '<button class="btn" data-a="auto">Auto Arrange Hand</button>' +
      '<button class="btn" data-a="cardback">Card Back (' + backTheme.toUpperCase() + ')</button>' +
      '<button class="btn" data-a="felt">Table Felt (' + felt.toUpperCase() + ')</button>' +
      menuFsRow +
      '<button class="btn" data-a="mute">' + (muted ? 'Unmute Sound' : 'Mute Sound') + '</button>' +
      '<button class="btn danger" data-a="leave">Leave Table</button>' +
      '</div></div></div>' : '';

    var winBannerHTML = isMeldPhase
      ? '<div class="win-celebration-banner" id="win-banner" aria-live="polite">' +
          '<span class="win-banner-trophy">' + TROPHY_SVG + '</span>' +
          '<div class="win-banner-copy">' +
            '<div class="win-banner-title">' + esc(S.winner === me.uid ? 'You Won the Deal!' : pname(S.winner) + ' Won the Deal!') + '</div>' +
            '<div class="win-banner-sub">' + (me.uid === S.winner ? 'Waiting for other players to arrange their cards' : 'Arrange your cards & tap Submit Cards to reduce points') + '</div>' +
          '</div>' +
          '<span class="win-banner-timer" id="meld-countdown">' + (room && room.turnSecs === 0 ? 'No timer' : ((room && room.turnSecs != null ? room.turnSecs : 45) + 's')) + '</span>' +
        '</div>'
      : '';

    var html =
      '<div class="shell table-screen-shell">' +
        topLeftHTML +
        topRightHTML +
        dealerHTML +
        '<div class="table-stadium-wrap">' +
          '<div class="dealer-name-pill">DEALER</div>' +
          '<div class="table-felt-oval royal-table" data-felt="' + felt + '">' +
            statusBannerHTML +
            pilesHTML +
          '</div>' +
        '</div>' +
        winBannerHTML +
        '<div class="seats-layer">' +
          seatsHTML +
        '</div>' +
        '<div class="hand-container" id="hand">' +
          handHTML +
        '</div>' +
        quickRailHTML +
        bottomBarHTML +
      '</div>' +
      menuModalHTML +
      (reactOpen ? quickChatHTML() : '') +
      (S.phase === 'ended' && dismissed !== S.round + ':' + (S.result.winner) ? resultHTML() : '') +
      (scoresOpen ? scoresHTML() : '') + (rulesOpen ? rulesHTML() : '') + leaveModalHTML + wrongModalHTML + iosFsModalHTML;

    var handEl = document.getElementById('hand'), keepScroll = handEl ? handEl.scrollLeft : 0;
    $app.innerHTML = html;
    var h2 = document.getElementById('hand'); if (h2) h2.scrollLeft = keepScroll;

    var trackKey = S.round + ':' + S.turnN + ':' + S.turn + ':' + S.phase + ':' + (S.status ? S.status[S.turn] : '');
    if (nudgeState.lastTrackKey && nudgeState.lastTrackKey !== trackKey) cancelNudgeBubble(true);
    nudgeState.lastTrackKey = trackKey;
    if (S.phase === 'play' && S.turn && S.status && S.status[S.turn] === 'active') restoreActiveBubble();
    else {
      cancelNudgeBubble(true);
      if (dealerBubble && Date.now() - dealerBubble.t < 2500) restoreActiveBubble();
    }

    var tk = S.round + ':' + S.turnN + ':' + S.turn;
    if (S.phase === 'play' && mineTurn && S.stage === 'draw' && tk !== lastTurnKey) sfx('turn');
    if ((S.phase === 'meld' || S.phase === 'ended') && lastTurnKey !== 'end' + S.round) { lastTurnKey = 'end' + S.round; sfx('win'); }
    else if (S.phase === 'play') lastTurnKey = tk;
    checkTurnAlert(mineTurn);
    postRender();
    onTick();
  }

  function scoresHTML() {
    var tot = (S.result ? S.result.totals : S.baseTotals) || {};
    var rows = Object.keys(tot).sort(function (a, b) { return tot[a] - tot[b]; }).map(function (u) {
      return '<div class="res-row" style="grid-template-columns:1fr 80px"><div class="nm">' + avatar(u) + '<span>' + esc(pname(u)) + '</span></div><div class="num">' + tot[u] + '</div></div>';
    }).join('');
    return '<div class="modal" data-a="closescores"><div class="sheet" style="width:min(420px,100%)"><h2>Scores</h2><p>' + (S.limit ? 'Out at ' + S.limit + ' points.' : 'Lowest total leads.') + '</p>' + rows + '<div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn" data-a="closescores">Close</button></div></div></div>';
  }

  function resultHTML() {
    var R = S.result, host = isHost();
    if (!R) return '';

    var winnerUid = R.winner;
    var wPlayer = players[winnerUid] || { name: 'Player' };
    var wIsBot = !!wPlayer.bot || /\(bot\)/i.test(wPlayer.name || '');
    var wIsMe = (winnerUid === me.uid);
    var wRawName = (wPlayer.name || 'Player').replace(/\s*\(bot\)/i, '').trim();
    var wDisplayName = wIsMe ? 'You' : wRawName;
    var wTitle = R.gameOver ? (wDisplayName + ' wins the game!') : (wDisplayName + ' won the deal');

    var wrongNotice = R.wrongDeclarer ?
      '<div class="results-alert bad">⚠️ ' + esc(pname(R.wrongDeclarer)) + ' made an invalid declaration (+80 penalty points).</div>' : '';
    var elimNotice = (R.elim && R.elim.length) ?
      '<div class="results-alert elim">Eliminated: ' + R.elim.map(function (u) { return esc(pname(u)); }).join(', ') + '</div>' : '';

    var order = S.order.slice().sort(function (a, b) {
      if (a === R.winner) return -1;
      if (b === R.winner) return 1;
      return (R.points[a] || 0) - (R.points[b] || 0);
    });

    var rows = order.map(function (u, ri) {
      var p = players[u] || { name: 'Player' };
      var isBot = !!p.bot || /\(bot\)/i.test(p.name || '');
      var isMe = (u === me.uid);
      var isPlayerHost = (room && (room.host === u || room.hostId === u));
      var rawName = (p.name || 'Player').replace(/\s*\(bot\)/i, '').trim();
      var shortName = rawName.length > 9 ? rawName.slice(0, 8) + '…' : rawName;

      var g = R.groups && R.groups[u];
      var handHTML = '';
      if (g) {
        var groupCards = (g.groups || []).map(function (ids) {
          return '<div class="res-card-group meld">' +
            ids.map(function (id) { return cardHTML(id, 'small'); }).join('') +
          '</div>';
        }).join('');

        var leftoverCards = (g.leftover && g.leftover.length) ?
          '<div class="res-card-group leftover" title="Unmatched Cards">' +
            g.leftover.map(function (id) { return cardHTML(id, 'small'); }).join('') +
          '</div>' : '';

        handHTML = '<div class="res-hand-lane">' + groupCards + leftoverCards + '</div>';
      } else {
        handHTML = '<div class="res-hand-lane"><span class="td-dropped-pill">Dropped</span></div>';
      }

      var pts = R.points[u] !== undefined ? R.points[u] : 0;
      var tot = (R.totals && R.totals[u] !== undefined) ? R.totals[u] : pts;
      var isWinner = (u === R.winner);

      return '<div class="results-row' + (isWinner ? ' winner-row' : '') + '">' +
        '<div class="td td-player">' +
          '<div class="res-avatar medallion">' + SILHOUETTE_SVG + '</div>' +
          '<div class="td-player-info">' +
            '<div class="td-name-row">' +
              '<span class="td-name" title="' + esc(rawName) + '">' + esc(shortName) + '</span>' +
              (isBot ? '<span class="chip-bot-badge">BOT</span>' : '') +
              (isPlayerHost ? '<span class="chip-host-badge">HOST</span>' : '') +
              (isMe ? '<span class="chip-you-badge">YOU</span>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="td td-hand">' + handHTML + '</div>' +
        '<div class="td td-deal"><span class="deal-pts' + (isWinner ? ' zero' : '') + '">' + (isWinner ? '0' : '+' + pts) + '</span></div>' +
        '<div class="td td-total"><span class="total-pts">' + tot + '</span></div>' +
      '</div>';
    }).join('');

    var btns = host
      ? (R.gameOver
          ? '<button class="btn gold results-btn" data-a="lobby">New game</button>'
          : '<button class="btn gold results-btn" data-a="next">Next deal</button><button class="btn results-btn" data-a="lobby">Back to lobby</button>')
      : '<span class="results-waiting-note">Waiting for host…</span>';

    return '<div class="modal results-modal">' +
      '<div class="sheet results-sheet">' +
        '<div class="results-header">' +
          '<div class="results-kicker">DEAL COMPLETED · ROUND RESULTS</div>' +
          '<div class="results-winner-banner">' +
            '<div class="winner-trophy-wrap">' + TROPHY_SVG + '</div>' +
            '<div class="winner-text-wrap">' +
              '<div class="winner-title-row">' +
                '<h2 class="winner-title">' + esc(wTitle) + '</h2>' +
                (wIsBot ? '<span class="chip-bot-badge">BOT</span>' : '') +
                (wIsMe ? '<span class="chip-you-badge">YOU</span>' : '') +
              '</div>' +
            '</div>' +
          '</div>' +
          wrongNotice + elimNotice +
        '</div>' +
        '<div class="results-body">' +
          '<div class="results-table">' +
            '<div class="results-thead">' +
              '<div class="th th-player">Player</div>' +
              '<div class="th th-hand">Final hand</div>' +
              '<div class="th th-deal">Deal</div>' +
              '<div class="th th-total">Total</div>' +
            '</div>' +
            '<div class="results-tbody">' + rows + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="results-footer">' +
          '<button class="btn ghost results-btn" data-a="closeres">View table</button>' +
          '<button class="btn results-btn" data-a="scores">Scoreboard</button>' +
          btns +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function rulesHTML() {
    return '<div class="modal" data-a="closerules"><div class="sheet"><h2>How to play</h2><div class="cols2"><div>' +
      '<h3>Goal</h3><p>Arrange your 13 cards into melds and declare first. Everyone else scores penalty points for cards left outside melds. Lowest total is best.</p>' +
      '<h3>Cards</h3><p>Two decks plus four printed jokers. Each player gets 13. One card is cut to pick the wild joker rank for the deal (if a printed joker is cut, Aces are wild). One card starts the open pile.</p>' +
      '<h3>Your turn</h3><ul><li>Draw one card from the stock or the open pile.</li><li>Then discard one card, or declare.</li><li>Jokers cannot be taken from the open pile, and you cannot throw back the card you just took from it.</li></ul>' +
      '<h3>Melds</h3><ul><li><b>Pure sequence:</b> 3 or more cards in a row, same suit, no joker standing in. A wild-rank card in its natural place still counts as pure.</li><li><b>Sequence:</b> same, but jokers may fill gaps.</li><li><b>Set:</b> 3 or 4 cards of one rank in different suits. Jokers may fill in.</li><li>Aces run low (A-2-3) or high (Q-K-A), never around the corner.</li></ul></div><div>' +
      '<h3>Declaring</h3><p>You need at least two sequences and one of them must be pure. Every other card must sit in a valid sequence or set. Draw your 14th card, then drop your discard into the Finish Slot or tap Declare. If your 13 cards qualify (at least 2 sequences including 1 pure sequence), any valid grouping is accepted! If you declare with an invalid hand, an 80-point penalty is applied as per RajRummy rules.</p>' +
      '<h3>Scoring</h3><ul><li>A, K, Q, J and 10 are worth 10. Number cards are face value. Jokers are 0.</li><li>Winner scores 0.</li><li>Others score their unmatched cards, up to 80. With no pure sequence, every card counts.</li><li>Drop before your first draw: 20. Drop after drawing: 40.</li><li>Run out of turn time twice in a row and you drop.</li></ul>' +
      '<h3>Game types</h3><ul><li><b>Points:</b> keep playing deals and keep a running total.</li><li><b>Pool 101 / 201:</b> reach the limit and you are out. Last one in wins.</li></ul>' +
      '<h3>Controls</h3><p>Tap cards to select them. Group puts them in a new meld. Tap a dashed meld to move selected cards into it. Smart arrange finds the best melds for you.</p></div></div>' +
      '<div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn gold" data-a="closerules">Got it</button></div></div></div>';
  }


  /* ================= dealer ================= */
  var QUIPS = [
    'Cards do not shuffle themselves, you know.',
    'I have seen that bluff before.',
    'Pure sequence first. Always.',
    'Keep your jokers close.',
    'Good luck. You will need a little of it.',
    'Take your time. The timer will not.',
    'Eyes on the open discard pile!',
    'Remember: an invalid declare costs 80 points.'
  ];
  var DEALER_HTML = '<div class="dealer-avatar">' +
    '<div class="dealer-frame">' +
      '<img src="dealer.png" alt="Dealer" class="dealer-img" draggable="false" onerror="this.src=\'dealer.jpg\'" />' +
      '<div class="dealer-nametag">DEALER</div>' +
    '</div>' +
  '</div>';

  function dealerHTML(o) {
    o = o || {};
    var now = Date.now(), cls = 'dealer', style = '--t0:-' + ((now % 6000) / 1000).toFixed(2) + 's;';
    if (o.home) cls += ' dealer-home';
    if (dealerAct && now - dealerAct.t < dealerAct.dur) { cls += ' ' + dealerAct.name; style += '--ad:-' + ((now - dealerAct.t) / 1000).toFixed(2) + 's;'; }
    var b = dealerBubble && now - dealerBubble.t < 4200 ? dealerBubble : null;
    if (b && now - b.t < 1800) cls += ' talk';
    var txt = o.staticText || (b && b.text), bub = '';
    if (txt) bub = '<div class="bubble" id="bubble" style="animation-delay:-' + (b && !o.staticText ? ((now - b.t) / 1000).toFixed(2) : '1') + 's">' + esc(txt) + '</div>';
    return '<div class="' + cls + '" style="' + style + '" data-a="dealer" title="Tap the dealer" role="img" aria-label="Dealer">' + DEALER_HTML + bub + '</div>';
  }
  function dealerPlay(name, dur) {
    dealerAct = { name: name, t: Date.now(), dur: dur };
    var d = document.querySelector('.dealer');
    if (d) { d.classList.remove(name); void d.getBoundingClientRect(); d.style.setProperty('--ad', '0s'); d.classList.add(name); setTimeout(function () { d.classList.remove(name); }, dur); }
  }
  function rectOverlapArea(a, b) {
    var x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    var y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return x * y;
  }
  function getSafeViewportBounds() {
    var vw = window.innerWidth || 844, vh = window.innerHeight || 390;
    var cs = null;
    try { cs = getComputedStyle(document.documentElement); } catch (e) {}
    var sat = cs ? (parseFloat(cs.getPropertyValue('--sat')) || 0) : 0;
    var sar = cs ? (parseFloat(cs.getPropertyValue('--sar')) || 0) : 0;
    var sab = cs ? (parseFloat(cs.getPropertyValue('--sab')) || 0) : 0;
    var sal = cs ? (parseFloat(cs.getPropertyValue('--sal')) || 0) : 0;
    return {
      left: Math.max(6, Math.round(sal) + 4),
      top: Math.max(4, Math.round(sat) + 2),
      right: vw - Math.max(6, Math.round(sar) + 4),
      bottom: vh - Math.max(6, Math.round(sab) + 4),
      vw: vw,
      vh: vh
    };
  }
  function collectBubbleObstacles() {
    var pad = 6;
    var selStr = [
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
      '.table-bottom-bar'
    ].join(', ');
    var els = document.querySelectorAll(selStr);
    var obs = [];
    for (var i = 0; i < els.length; i++) {
      var r = els[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        obs.push({
          left: r.left - pad,
          top: r.top - pad,
          right: r.right + pad,
          bottom: r.bottom + pad
        });
      }
    }
    return obs;
  }
  function placeBubble(b, d) {
    if (!b || !d || d.classList.contains('dealer-home')) return { placed: true, candidate: 'home' };
    var safe = getSafeViewportBounds();
    var dr = d.getBoundingClientRect();
    var img = d.querySelector('.table-dealer-img');
    var ir = img ? img.getBoundingClientRect() : dr;
    if ((!ir.width || ir.width < 12) && img && !img.complete) {
      img.addEventListener('load', function () {
        var cur = document.getElementById('bubble');
        if (cur && nudgeState.active) placeBubble(cur, d);
      }, { once: true });
    }
    if (!ir.width || ir.width < 12) {
      var estH = safe.vh <= 310 ? 44 : Math.min(150, Math.max(66, safe.vh * 0.19));
      var estW = Math.round(estH * 0.78);
      var estTop = safe.vh <= 310 ? 0 : Math.max(2, Math.min(10, safe.vh * 0.01));
      var estLeft = Math.round((safe.vw - estW) / 2);
      ir = { left: estLeft, right: estLeft + estW, top: estTop, bottom: estTop + estH, width: estW, height: estH };
    }

    var dealerBox = {
      left: ir.left + 2,
      right: ir.right - 2,
      top: ir.top,
      bottom: ir.top + ir.height
    };
    var obstacles = collectBubbleObstacles();
    obstacles.push(dealerBox);

    var card = b.querySelector('.dealer-bubble-card') || b;
    var headY = ir.top + ir.height * 0.28;
    var candidates = [
      { id: 'right', side: 'right', small: false, ellipsize: false },
      { id: 'left', side: 'left', small: false, ellipsize: false },
      { id: 'right-small', side: 'right', small: true, ellipsize: false },
      { id: 'left-small', side: 'left', small: true, ellipsize: false },
      { id: 'right-ellipsize', side: 'right', small: true, ellipsize: true },
      { id: 'left-ellipsize', side: 'left', small: true, ellipsize: true }
    ];

    var chosen = null;
    for (var ci = 0; ci < candidates.length; ci++) {
      var cand = candidates[ci];
      b.classList.toggle('small', cand.small);
      b.classList.toggle('ellipsize', cand.ellipsize);
      var bw = card.offsetWidth || (cand.small ? 170 : 220);
      var bh = card.offsetHeight || 36;
      var xOffsets = cand.side === 'right' ? [ir.right + 10, ir.right + 7, ir.right + 14] : [ir.left - 10 - bw, ir.left - 7 - bw, ir.left - 14 - bw];
      var yOffsets = [headY - bh * 0.45, safe.top, ir.top + 2, headY - bh * 0.25, ir.top + ir.height * 0.48 - bh * 0.5];

      for (var xi = 0; xi < xOffsets.length && !chosen; xi++) {
        var vx = xOffsets[xi];
        for (var yi = 0; yi < yOffsets.length; yi++) {
          var vy = yOffsets[yi];
          if (vx < safe.left || vx + bw > safe.right || vy < safe.top || vy + bh > safe.bottom) continue;
          var box = { left: vx, top: vy, right: vx + bw, bottom: vy + bh };
          var hit = false;
          for (var oi = 0; oi < obstacles.length; oi++) {
            if (rectOverlapArea(box, obstacles[oi]) > 0) { hit = true; break; }
          }
          if (!hit) {
            chosen = { cand: cand, vx: vx, vy: vy, bw: bw, bh: bh };
            break;
          }
        }
      }
      if (chosen) break;
    }

    if (!chosen) {
      nudgeState.lastSkippedReason = 'no-non-overlapping-slot';
      try {
        if (typeof console !== 'undefined' && console.debug) {
          console.debug('[dealer-nudge] skipped bubble at ' + safe.vw + 'x' + safe.vh + ': no non-overlapping candidate');
        }
      } catch (e) {}
      if (b.parentNode) b.remove();
      return { placed: false, skipped: true };
    }

    nudgeState.lastSkippedReason = null;
    b.classList.toggle('small', chosen.cand.small);
    b.classList.toggle('ellipsize', chosen.cand.ellipsize);
    b.dataset.side = chosen.cand.side;
    b.dataset.candidate = chosen.cand.id;
    var tx = Math.round(chosen.vx), ty = Math.round(chosen.vy);
    b.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0)';
    var tailTop = Math.max(8, Math.min(chosen.bh - 12, Math.round(headY - ty - 5)));
    card.style.setProperty('--tail-top', tailTop + 'px');
    return { placed: true, skipped: false, candidate: chosen.cand.id, x: tx, y: ty, width: chosen.bw, height: chosen.bh };
  }
  function cancelNudgeBubble(immediate) {
    clearTimeout(nudgeState.outTimer); nudgeState.outTimer = null;
    clearTimeout(nudgeState.hideTimer); nudgeState.hideTimer = null;
    var active = nudgeState.active;
    nudgeState.active = null;
    var el = document.getElementById('bubble');
    if (el && (!el.dataset || el.dataset.nudge === '1')) {
      if (immediate) {
        el.remove();
      } else {
        el.classList.add('leaving');
        setTimeout(function () { if (el.parentNode) el.remove(); }, 210);
      }
    }
    return active;
  }
  function mountTableBubble(text, durMs, isNudge, animEntered) {
    var d = document.querySelector('.dealer-cell, .dealer'); if (!d) return null;
    var isHome = d.classList.contains('dealer-home');
    var host = isHome ? d : (document.querySelector('.table-screen-shell') || document.body);
    var b = document.getElementById('bubble');
    if (!b) {
      b = document.createElement('div');
      b.className = isHome ? 'bubble' : 'dealer-bubble';
      b.id = 'bubble';
      b.setAttribute('role', 'status');
      b.setAttribute('aria-live', 'polite');
      if (!isHome) {
        var inner = document.createElement('div');
        inner.className = 'dealer-bubble-card';
        b.appendChild(inner);
      }
      host.appendChild(b);
    } else if (b.parentNode !== host) {
      host.appendChild(b);
    }
    b.classList.remove('leaving', 'entering');
    if (isNudge) b.dataset.nudge = '1'; else delete b.dataset.nudge;
    var targetEl = isHome ? b : (b.querySelector('.dealer-bubble-card') || b);
    targetEl.textContent = text;
    if (!isHome) {
      var res = placeBubble(b, d);
      if (!res || !res.placed) return null;
      if (animEntered) b.classList.add('entering');
    }
    return b;
  }
  function restoreActiveBubble() {
    var now = Date.now();
    if (nudgeState.active && now < nudgeState.active.expiresAt) {
      mountTableBubble(nudgeState.active.text, nudgeState.active.expiresAt - now, true, false);
      return;
    }
    if (dealerBubble && now - dealerBubble.t < 2500) {
      mountTableBubble(dealerBubble.text, 2500 - (now - dealerBubble.t), false, false);
    }
  }
  function showDealerNudge(res) {
    if (!res || !res.text) return false;
    cancelNudgeBubble(true);
    clearTimeout(bubbleTimer);
    dealerBubble = null;
    if (res.turnSeedKey && nudgeState.turnBeforeMsg[res.turnSeedKey] === undefined) {
      nudgeState.turnBeforeMsg[res.turnSeedKey] = res.roomCode ? (nudgeState.lastMsgByRoom[res.roomCode] || null) : null;
    }
    nudgeState.consumed[res.key] = true;
    if (res.roomCode && res.template) nudgeState.lastMsgByRoom[res.roomCode] = res.template;
    var stayMs = 3500;
    nudgeState.active = {
      key: res.key,
      text: res.text,
      isMine: !!res.isMine,
      startedAt: Date.now(),
      expiresAt: Date.now() + stayMs
    };
    if (res.isMine) {
      sfx('nudge');
      try { if (navigator.vibrate) navigator.vibrate(45); } catch (e) {}
    }
    mountTableBubble(res.text, stayMs, true, true);
    nudgeState.outTimer = setTimeout(function () {
      var el = document.getElementById('bubble');
      if (el && el.dataset && el.dataset.nudge === '1') el.classList.add('leaving');
    }, stayMs);
    nudgeState.hideTimer = setTimeout(function () {
      cancelNudgeBubble(true);
    }, stayMs + 220);
    return true;
  }
  function checkSlowPlayerNudge(now) {
    if (room && room.nudges === false) { cancelNudgeBubble(true); return null; }
    var msgs = typeof window !== 'undefined' ? window.RummyNudgeMessages : null;
    var res = evalDealerNudge({
      now: now == null ? Date.now() : now,
      S: S,
      room: room,
      players: players,
      meUid: me.uid,
      dealUntil: dealUntil,
      sessionJoinedAt: nudgeState.sessionJoinedAt,
      consumed: nudgeState.consumed,
      lastMsgByRoom: nudgeState.lastMsgByRoom,
      turnBeforeMsg: nudgeState.turnBeforeMsg,
      messages: msgs
    });
    if (!res) return null;
    showDealerNudge(res);
    return res;
  }
  function dealerSay(text) {
    cancelNudgeBubble(true);
    dealerBubble = { text: text, t: Date.now() };
    var d = document.querySelector('.dealer-cell, .dealer'); if (!d) return;
    mountTableBubble(text, 2500, false, true);
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(function () {
      var x = document.getElementById('bubble');
      if (x && (!x.dataset || x.dataset.nudge !== '1')) {
        if (d && d.classList.contains('dealer-home')) {
          x.textContent = 'Welcome to the table! Make a room and share the code.';
        } else {
          x.classList.add('leaving');
          setTimeout(function () { if (x.parentNode) x.remove(); }, 210);
        }
      }
      dealerBubble = null;
    }, 2500);
  }
  function wildLabel() { return S.wild === 1 && L.INFO[S.cut].joker ? 'Ace' : L.RANK_LBL[S.wild]; }

    /* ================= background tab alert ================= */
  function startTitleFlash() {
    if (titleTimer) return;
    var flag = false;
    titleTimer = setInterval(function () {
      document.title = flag ? 'YOUR TURN! - Cards24' : 'Cards24 - Indian Rummy';
      flag = !flag;
    }, 750);
  }

  function stopTitleFlash() {
    if (titleTimer) {
      clearInterval(titleTimer);
      titleTimer = null;
      document.title = origTitle;
    }
  }

  function checkTurnAlert(mineTurn) {
    if (mineTurn) {
      if (!wasMineTurn) {
        wasMineTurn = true;
        sfx('turn');
        try { if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 300]); } catch (e) {}
        if (document.hidden) startTitleFlash();
      }
    } else {
      wasMineTurn = false;
      stopTitleFlash();
    }
  }

  /* ================= animation helpers ================= */
  function rectOf(x) { var el = typeof x === 'string' ? document.querySelector(x) : x; return el ? el.getBoundingClientRect() : null; }
  function captureFor(a) {
    try {
      var r = null;
      if (a.type === 'drawStock') r = rectOf('.pile[data-a=stock] .stock-card.card-1') || rectOf('.pile[data-a=stock] .stack');
      else if (a.type === 'drawDiscard') r = rectOf('.pile[data-a=pickup] .card');
      else if (a.type === 'discard') r = rectOf('#hand [data-card="' + a.card + '"]');
      return r;
    } catch (e) { return null; }
  }
  function fly(from, to, html, o) {
    o = o || {};
    var f = from && from.getBoundingClientRect ? from.getBoundingClientRect() : from, t = to && to.getBoundingClientRect ? to.getBoundingClientRect() : to;
    if (!f || !t || reduced) { if (o.hide) o.hide.style.visibility = ''; if (o.done) o.done(); return; }
    var refW = (t.width && t.width > 20) ? t.width : (f.width && f.width > 20 ? f.width : 60);
    var refH = (t.height && t.height > 28) ? t.height : refW * 1.42;
    var w = refW, h = refH;
    var isBack = html.indexOf('class="back"') >= 0;
    var front = o.flip || (isBack ? '' : html), back = isBack ? html : '<div class="back"></div>';
    var startUp = !o.flip && !isBack, endUp = !!o.flip || startUp;
    var el = document.createElement('div'); el.className = 'flyer';
    el.style.width = w + 'px'; el.style.height = h + 'px';
    el.style.setProperty('--cw', w.toFixed(1) + 'px');
    el.style.setProperty('--ch', h.toFixed(1) + 'px');
    el.innerHTML = '<div class="fi"><div class="ff">' + front + '</div><div class="fb">' + back + '</div></div>';
    document.body.appendChild(el);
    var x0 = f.left + f.width / 2 - w / 2, y0 = f.top + f.height / 2 - h / 2, x1 = t.left + t.width / 2 - w / 2, y1 = t.top + t.height / 2 - h / 2;
    var naturalS0 = (f.width && w) ? (f.width / w) : 1;
    var s0 = o.s0 == null ? naturalS0 : o.s0, s1 = o.s1 == null ? 1 : o.s1, dur = o.dur || 320, rot = o.rot == null ? (x1 > x0 ? 6 : -6) : o.rot;
    var mx = (x0 + x1) / 2, my = (y0 + y1) / 2 - Math.min(34, Math.abs(y1 - y0) * .22 + 14);
    function T(x, y, sc, r) { return 'translate(' + x + 'px,' + y + 'px) scale(' + sc + ') rotate(' + r + 'deg)'; }
    var fi = el.firstChild; fi.style.transform = 'rotateY(' + (startUp ? 180 : 0) + 'deg)';
    if (o.hide) o.hide.style.visibility = 'hidden';
    var an = el.animate([{ transform: T(x0, y0, s0, 0) }, { transform: T(mx, my, Math.max(s0, s1) * 1.06, rot), offset: .5 }, { transform: T(x1, y1, s1, 0) }], { duration: dur, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' });
    if (startUp !== endUp) fi.animate([{ transform: 'rotateY(' + (startUp ? 180 : 0) + 'deg)' }, { transform: 'rotateY(' + (endUp ? 180 : 0) + 'deg)' }], { duration: dur * .82, easing: 'ease-in-out', fill: 'forwards' });
    var fin = false;
    function end() { if (fin) return; fin = true; el.remove(); if (o.hide) o.hide.style.visibility = ''; if (o.done) o.done(); }
    an.onfinish = end; setTimeout(end, dur + 500);
  }
  function flyAfter(a, pre, next) {
    try {
      if (!pre) return;
      var hand = next.hands[me.uid] || [];
      if (a.type === 'drawStock' || a.type === 'drawDiscard') {
        var id = hand[hand.length - 1], tgt = document.querySelector('#hand [data-card="' + id + '"]');
        if (!tgt) return;
        try { if (tgt.scrollIntoView) tgt.scrollIntoView({ behavior: 'instant', inline: 'nearest', block: 'nearest' }); } catch (e) {}
        if (a.type === 'drawStock') fly(pre, tgt, '<div class="back"></div>', { hide: tgt, flip: cardHTML(id), dur: 300 });
        else fly(pre, tgt, cardHTML(id), { hide: tgt, dur: 260 });
      } else if (a.type === 'discard') {
        var top = document.querySelector('.pile[data-a=pickup] .card');
        if (top) fly(pre, top, cardHTML(a.card), { hide: top, dur: 220 });
      }
    } catch (e) { /* animation is cosmetic */ }
  }
  function chipFor(u) { var all = document.querySelectorAll('.seat-chip, .opp'); for (var i = 0; i < all.length; i++) if (all[i].dataset.u === u) return all[i]; return null; }
  function fanHTML(n) { var h = ''; for (var i = 0; i < Math.min(n, 6); i++) h += '<i></i>'; return h; }
  function setSeatCount(u, n) { var chip = chipFor(u); if (!chip) return; var c = chip.querySelector('.chip-cards-cnt, .cnt'), fan = chip.querySelector('.mini-fan'); if (c) c.textContent = n; if (fan) fan.innerHTML = fanHTML(n); }
  function seatTarget(u) { var chip = chipFor(u); if (!chip) return null; var fan = chip.querySelector('.chip-avatar-wrap, .mini-fan, .avatar'); return (fan || chip).getBoundingClientRect(); }
  function remoteFlights() {
    var e = S.last; if (!e || e.u === me.uid) return;
    var to = seatTarget(e.u); if (!to) return;
    var stockR = rectOf('.pile[data-a=stock] .stock-card.card-1') || rectOf('.pile[data-a=stock] .stack'), openEl = document.querySelector('.pile[data-a=pickup] .card');
    if (e.a === 'stock') fly(stockR, to, '<div class="back"></div>', { s1: .42, dur: 300 });
    else if (e.a === 'pickup' && e.c != null && openEl) fly(openEl, to, cardHTML(e.c), { s1: .42, dur: 300 });
    else if (e.a === 'discard' && e.c != null && openEl) fly(to, openEl, '<div class="back"></div>', { flip: cardHTML(e.c), s0: .42, hide: openEl, dur: 340 });
  }
  var dealUntil = 0;
  function animateDeal() {
    var isReduced = false;
    try { isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { isReduced = false; }
    if (reduced || isReduced) return;
    var dealerEl = document.querySelector('.dealer-cell, .felt > .dealer'), sr = rectOf('.pile[data-a=stock] .stock-card.card-1') || rectOf('.pile[data-a=stock] .stack');
    if (!dealerEl || !sr) return;
    var dr = dealerEl.getBoundingClientRect(), origin = { left: dr.left + dr.width * .66, top: dr.top + dr.height * .74, width: 0, height: 0 };
    var si = S.order.indexOf(S.turn), seq = si < 0 ? S.order.slice() : S.order.slice(si).concat(S.order.slice(0, si)), n = seq.length;
    var mine = (S.hands[me.uid] || []).slice();
    var dealerNode = dealerEl; dealerNode.classList.add('dealing');
    var hidden = [];
    mine.forEach(function (id) { var el = document.querySelector('#hand [data-card="' + id + '"]'); if (el) { el.style.visibility = 'hidden'; hidden.push(el); } });
    var openId = S.discard[S.discard.length - 1], openEl = document.querySelector('.pile[data-a=pickup] .card'), cutEl = document.querySelector('.stock-cut-under .card, .wildbox .card');
    if (openEl) { openEl.style.visibility = 'hidden'; hidden.push(openEl); }
    if (cutEl) { cutEl.style.visibility = 'hidden'; hidden.push(cutEl); }
    var shown = {}; seq.forEach(function (u) { shown[u] = 0; if (u !== me.uid) setSeatCount(u, 0); });
    var back = '<div class="back"></div>';

    // Cap flyers: animate round-by-round so no more than n <= 6 <= 13 flyers are in flight simultaneously
    var roundStep = Math.max(90, Math.min(130, 1800 / 13));
    var flyDur = 250;
    var total = Math.round(13 * roundStep + flyDur + 500);
    dealUntil = Date.now() + total; animLockUntil = Math.max(animLockUntil, dealUntil);

    for (var r = 0; r < 13; r++) {
      (function (roundIdx) {
        setTimeout(function () {
          seq.forEach(function (u) {
            var isMe = u === me.uid, cid = isMe ? mine[roundIdx] : null;
            var to = isMe ? rectOf('#hand [data-card="' + cid + '"]') : seatTarget(u);
            if (!to) return;
            if (isMe) {
              fly(origin, to, back, {
                flip: cardHTML(cid),
                s0: .7,
                dur: flyDur,
                done: function () {
                  var el = document.querySelector('#hand [data-card="' + cid + '"]');
                  if (el) { el.style.visibility = ''; el.classList.add('fresh'); }
                  sfx('deal');
                }
              });
            } else {
              fly(origin, to, back, {
                s0: .7,
                s1: .42,
                dur: flyDur,
                done: function () {
                  shown[u]++;
                  setSeatCount(u, shown[u]);
                  sfx('deal');
                }
              });
            }
          });
        }, roundIdx * roundStep);
      })(r);
    }
    var afterRounds = 13 * roundStep + flyDur;
    setTimeout(function () { if (openEl) fly(origin, openEl, back, { flip: cardHTML(openId), dur: 320, hide: openEl }); }, afterRounds);
    setTimeout(function () { if (cutEl) fly(origin, cutEl, back, { flip: cardHTML(S.cut), dur: 340, hide: cutEl }); }, afterRounds + 140);
    setTimeout(function () {
      dealerNode.classList.remove('dealing');
      hidden.forEach(function (el) { el.style.visibility = ''; });
      seq.forEach(function (u) { if (u !== me.uid) setSeatCount(u, (S.hands[u] || []).length); });
    }, total);
  }
  function confetti(big) {
    if (reduced) return;
    var cv = document.createElement('canvas'); cv.width = window.innerWidth; cv.height = window.innerHeight;
    cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:90';
    document.body.appendChild(cv);
    var g = cv.getContext('2d'), cols = ['#f0b13f', '#ffd98a', '#c8232c', '#fbf9f3', '#4fd08c', '#8fb7ff'], ps = [], n = big ? 160 : 70, i;
    for (i = 0; i < n; i++) ps.push({ x: cv.width * (.2 + Math.random() * .6), y: cv.height * .35, vx: (Math.random() - .5) * 10, vy: -Math.random() * 11 - 3, s: 5 + Math.random() * 6, c: cols[i % cols.length], r: Math.random() * 6, vr: (Math.random() - .5) * .4 });
    var t0 = performance.now();
    (function frame(t) {
      g.clearRect(0, 0, cv.width, cv.height);
      ps.forEach(function (p) { p.vy += .28; p.x += p.vx; p.y += p.vy; p.r += p.vr; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * .6); g.restore(); });
      if (t - t0 < 2800) requestAnimationFrame(frame); else cv.remove();
    })(t0);
  }
  function dealerReact() {
    var e = S.last; if (!e) return;
    var n = pname(e.u);
    if (e.a === 'leave') { dealerSay(n + ' left the table.'); dealerPlay('talk', 1200); }
    else if (e.a === 'wrong_declare') { dealerSay('⚠️ Wrong declaration by ' + n + '! 80 penalty points.'); dealerPlay('clap', 1800); }
    else if (e.a === 'drop') dealerSay(n + ' steps out of this deal.');
    else if (e.a === 'kick') dealerSay('Time is up for ' + n + '.');
    else if (e.a === 'declare') { dealerSay(n + ' declares! Let us see the hands.'); dealerPlay('clap', 1800); }
    else if (e.a === 'pickup' && e.u !== me.uid && Math.random() < .3) dealerSay(n + ' likes that card.');
    else if (S.phase === 'play' && S.turn === me.uid && S.stage === 'draw' && e.u !== me.uid && e.a === 'discard') dealerSay('Your move, ' + (me.name || 'player') + '.');
    else if (S.stock.length === 8 && e.a === 'stock') dealerSay('Only a few cards left in the stock.');
  }
  function postRender() {
    fitHand();
    var dk = S.round + ':' + S.startedAt, fresh = lastAnimV === null, changed = S.v !== lastAnimV;
    var newDeal = S.phase === 'play' && S.turnN === 0 && !S.last && dk !== lastDealKey && Math.abs(Date.now() - S.startedAt) < 10000;
    if (newDeal) {
      lastDealKey = dk; endKey = ''; animateDeal(); dealerSay('Shuffled and dealt. The wild joker is ' + wildLabel() + '.');
    } else if (fresh) { lastDealKey = dk; endKey = S.phase === 'ended' ? dk : ''; }
    else if (changed) { remoteFlights(); dealerReact(); }
    if ((S.phase === 'meld' || S.phase === 'ended') && endKey !== dk && !fresh) {
      endKey = dk; var R = S.result;
      var w = S.phase === 'meld' ? S.winner : (R.gameOver ? R.champion : R.winner);
      confetti(w === me.uid); dealerPlay('clap', 2200);
      dealerSay(S.phase === 'meld'
        ? (pname(w) + ' won the deal! Set your cards.')
        : (pname(w) + (R.gameOver ? ' wins the game. Well played!' : ' takes the deal. Lovely hand!')));
    }
    lastAnimV = S.v;
  }

  /* ================= drag and drop ================= */
  function clearDropBar() {
    if (dropBarEl) {
      dropBarEl.remove();
      dropBarEl = null;
    }
  }
  function showDropBar(x, top, height) {
    if (!dropBarEl) {
      dropBarEl = document.createElement('div');
      dropBarEl.className = 'drop-insert-bar';
      document.body.appendChild(dropBarEl);
    }
    dropBarEl.style.left = Math.round(x - 2) + 'px';
    dropBarEl.style.top = Math.round(top) + 'px';
    dropBarEl.style.height = Math.round(Math.max(28, height)) + 'px';
  }
  function clearDragIndicators() {
    clearDropBar();
    document.body.classList.remove('is-dragging-card');
    var allActive = document.querySelectorAll('.drop-target-active, .over');
    Array.prototype.forEach.call(allActive, function (el) {
      el.classList.remove('drop-target-active');
      el.classList.remove('over');
    });
  }
  function ghostPos(ev) {
    if (drag && drag.ghost) {
      drag.ghost.style.transform = 'translate(' + (ev.clientX - drag.ox) + 'px,' + (ev.clientY - drag.oy) + 'px) rotate(-2deg)';
    }
  }
  function startDrag(ev) {
    var ids = sel[drag.id] ? selIds() : [drag.id];
    ids = sortCards(ids);
    drag.ids = ids; drag.on = true; dragIds = {}; ids.forEach(function (i) { dragIds[i] = 1; });
    var r = drag.el.getBoundingClientRect();
    drag.cardW = r.width || 60;
    drag.cardH = r.height || 85;
    drag.ox = (drag.cardW * Math.max(1, 1 + (ids.length - 1) * 0.48)) * 0.5;
    drag.oy = ev.pointerType === 'touch' ? drag.cardH * 0.65 : drag.cardH * 0.55;
    drag.origRect = r;

    var g = document.createElement('div'); g.className = 'dragghost';
    g.style.setProperty('--cw', Math.round(drag.cardW) + 'px');
    g.style.setProperty('--ch', Math.round(drag.cardH) + 'px');
    g.style.setProperty('--ghost-overlap', (-Math.round(drag.cardW * 0.52)) + 'px');
    g.innerHTML = ids.map(function (i) { return cardHTML(i); }).join('');
    document.body.appendChild(g); drag.ghost = g;
    ids.forEach(function (i) { var c = document.querySelector('#hand [data-card="' + i + '"]'); if (c) c.classList.add('ghosted'); });
    try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) { /* no haptics */ }

    document.body.classList.add('is-dragging-card');
    var inGame = S && S.order.indexOf(me.uid) >= 0 && S.status[me.uid] === 'active';
    var mineTurn = inGame && S.phase === 'play' && S.turn === me.uid;
    if (mineTurn && S.stage === 'discard' && ids.length === 1) {
      var openPile = document.querySelector('.table-center-row .pile.pile-discard, .pile[data-a=pickup]');
      if (openPile) openPile.classList.add('drop-target-active');
      var finishPile = document.querySelector('.table-center-row .pile.finish-pile, .finish-pile, [data-a=finish]');
      if (finishPile) finishPile.classList.add('drop-target-active');
    }
  }

  function computeHandDropSlot(x, y, excludeIds) {
    var handEl = document.getElementById('hand');
    if (!handEl) return null;
    var hr = handEl.getBoundingClientRect();
    if (x < hr.left - 28 || x > hr.right + 28 || y < hr.top - 28 || y > hr.bottom + 24) return null;

    var set = {};
    (excludeIds || []).forEach(function (i) { set[i] = 1; });
    var groups = Array.prototype.slice.call(handEl.querySelectorAll('.group'));

    for (var i = 0; i < groups.length; i++) {
      var gEl = groups[i];
      var gr = gEl.getBoundingClientRect();
      if (x >= gr.left - 6 && x <= gr.right + 6 && y >= gr.top - 24 && y <= gr.bottom + 24) {
        var cards = Array.prototype.slice.call(gEl.querySelectorAll('[data-card]'));
        var idx = 0;
        var barX = gr.left;
        var foundAfter = false;
        cards.forEach(function (c) {
          var cid = +c.dataset.card;
          var cr = c.getBoundingClientRect();
          if (set[cid]) return;
          if (x >= cr.left + cr.width * 0.42) {
            idx++;
            barX = cr.right;
            foundAfter = true;
          } else if (!foundAfter && idx === 0) {
            barX = cr.left;
          }
        });
        if (!foundAfter && cards.length) {
          var firstNonGhost = cards.find(function (c) { return !set[+c.dataset.card]; });
          barX = firstNonGhost ? firstNonGhost.getBoundingClientRect().left : gr.left;
        }
        return { kind: 'group', el: gEl, gi: +gEl.dataset.g, idx: idx, barX: barX, barTop: gr.top, barH: gr.height };
      }
    }

    // Between or outside groups -> create a new group at exact left-to-right position
    var newGi = 0;
    var bestBarX = hr.left + 8;
    var refTop = groups[0] ? groups[0].getBoundingClientRect().top : hr.top + 16;
    var refH = groups[0] ? groups[0].getBoundingClientRect().height : 64;
    for (var k = 0; k < groups.length; k++) {
      var kRect = groups[k].getBoundingClientRect();
      if (x > kRect.left + kRect.width * 0.5) {
        newGi++;
        bestBarX = kRect.right + 6;
      } else {
        bestBarX = k === 0 ? Math.max(hr.left + 6, kRect.left - 6) : (groups[k - 1].getBoundingClientRect().right + kRect.left) * 0.5;
        break;
      }
    }
    if (newGi === groups.length && groups.length) {
      bestBarX = groups[groups.length - 1].getBoundingClientRect().right + 6;
    }
    return { kind: 'hand', el: handEl, gi: newGi, barX: bestBarX, barTop: refTop, barH: refH };
  }

  function pointInRect(px, py, r, pad) {
    return px >= r.left - pad && px <= r.right + pad && py >= r.top - pad && py <= r.bottom + pad;
  }

  function getDropTarget(x, y) {
    var pad = 28;
    var gy = y + (drag && drag.cardH ? (drag.cardH * 0.5 - drag.oy) : 0);
    var openEl = document.querySelector('.table-center-row .pile.pile-discard, .pile[data-a=pickup]');
    if (openEl) {
      var r = openEl.getBoundingClientRect();
      if (pointInRect(x, y, r, pad) || pointInRect(x, gy, r, pad)) {
        return { kind: 'discard', el: openEl };
      }
    }
    var finEl = document.querySelector('.table-center-row .pile.finish-pile, .finish-pile, [data-a=finish]');
    if (finEl) {
      var fr = finEl.getBoundingClientRect();
      if (pointInRect(x, y, fr, pad) || pointInRect(x, gy, fr, pad)) {
        return { kind: 'finish', el: finEl };
      }
    }
    var handSlot = computeHandDropSlot(x, y, drag ? drag.ids : []);
    if (handSlot) return handSlot;

    var el = dropTarget(x, y);
    if (el) {
      if (el.closest('.pile.pile-discard, [data-a=pickup]')) return { kind: 'discard', el: openEl || el };
      if (el.closest('.finish-pile, [data-a=finish]')) return { kind: 'finish', el: finEl || el };
      var grp = el.closest('.group');
      if (grp) return { kind: 'group', el: grp, gi: +grp.dataset.g, idx: 0 };
      var inHand = el.closest('#hand');
      if (inHand) return { kind: 'hand', el: inHand, gi: layout.length };
    }
    return null;
  }

  function dropTarget(x, y) {
    if (drag && drag.ghost) drag.ghost.style.display = 'none';
    var el = document.elementFromPoint(x, y);
    if (drag && drag.ghost) drag.ghost.style.display = '';
    return el;
  }

  function animateCardToPile(cardId, startX, startY, targetEl, onComplete) {
    try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) {}
    var tr = targetEl ? targetEl.getBoundingClientRect() : { left: window.innerWidth * 0.7, top: window.innerHeight * 0.4, width: 60, height: 85 };
    var destX = tr.left + tr.width / 2;
    var destY = tr.top + tr.height / 2;

    var flyer = document.createElement('div');
    flyer.className = 'card-flying-discard';
    flyer.style.setProperty('--cw', Math.round(tr.width) + 'px');
    flyer.style.setProperty('--ch', Math.round(tr.height) + 'px');
    flyer.innerHTML = cardHTML(cardId);
    flyer.style.position = 'fixed';
    flyer.style.left = '0px';
    flyer.style.top = '0px';
    flyer.style.width = tr.width + 'px';
    flyer.style.height = tr.height + 'px';
    flyer.style.zIndex = '9999';
    flyer.style.pointerEvents = 'none';
    flyer.style.transform = 'translate(' + (startX - tr.width / 2) + 'px, ' + (startY - tr.height / 2) + 'px) scale(1.05) rotate(-2deg)';
    flyer.style.transition = 'transform 0.15s cubic-bezier(0.2, 0.8, 0.25, 1)';
    document.body.appendChild(flyer);

    requestAnimationFrame(function () {
      flyer.style.transform = 'translate(' + (destX - tr.width / 2) + 'px, ' + (destY - tr.height / 2) + 'px) scale(1.0) rotate(0deg)';
    });

    setTimeout(function () {
      flyer.remove();
      if (onComplete) onComplete();
    }, 160);
  }

  function slideCardBack(d, onComplete) {
    if (d && (d.origRect || d.el)) {
      var r = d.origRect || d.el.getBoundingClientRect();
      var fromX = (d.lastX != null ? d.lastX : d.x) || (r.left + r.width / 2);
      var fromY = (d.lastY != null ? d.lastY : d.y) || (r.top + r.height / 2);

      var flyer = document.createElement('div');
      flyer.className = 'card-sliding-back';
      flyer.style.setProperty('--cw', Math.round(r.width) + 'px');
      flyer.style.setProperty('--ch', Math.round(r.height) + 'px');
      flyer.innerHTML = cardHTML(d.id);
      flyer.style.position = 'fixed';
      flyer.style.left = '0px';
      flyer.style.top = '0px';
      flyer.style.width = r.width + 'px';
      flyer.style.height = r.height + 'px';
      flyer.style.zIndex = '9999';
      flyer.style.pointerEvents = 'none';
      flyer.style.transform = 'translate(' + (fromX - r.width / 2) + 'px, ' + (fromY - r.height / 2) + 'px) scale(1.04)';
      flyer.style.transition = 'transform 0.16s cubic-bezier(0.2, 0.8, 0.3, 1)';
      document.body.appendChild(flyer);

      requestAnimationFrame(function () {
        flyer.style.transform = 'translate(' + r.left + 'px, ' + r.top + 'px) scale(1.0)';
      });

      setTimeout(function () {
        flyer.remove();
        var ghosts = document.querySelectorAll('#hand .card.ghosted');
        Array.prototype.forEach.call(ghosts, function (c) { c.classList.remove('ghosted'); });
        renderRoom();
        if (onComplete) onComplete();
      }, 170);
    } else {
      renderRoom();
      if (onComplete) onComplete();
    }
  }

  function endDrag(ev, cancel) {
    if (!drag) return;
    var d = drag; drag = null;
    if (!d.on) return;

    clearDragIndicators();

    if (d.ghost) d.ghost.remove();
    dragIds = null;

    var inGame = S && S.order.indexOf(me.uid) >= 0 && S.status[me.uid] === 'active';
    var mineTurn = inGame && S.phase === 'play' && S.turn === me.uid;
    var dropX = (ev && ev.clientX != null) ? ev.clientX : d.lastX;
    var dropY = (ev && ev.clientY != null) ? ev.clientY : d.lastY;
    var dt = cancel ? null : getDropTarget(dropX, dropY);

    // 1. Drop on Open Discard Pile
    if (dt && dt.kind === 'discard') {
      if (Date.now() < dealUntil) {
        toast('Cards are being dealt');
        slideCardBack(d);
        return;
      }
      if (!mineTurn || !S || S.turn !== me.uid) {
        toast('Wait for your turn');
        slideCardBack(d);
        return;
      }
      if (S.stage !== 'discard') {
        toast('Draw a card first');
        slideCardBack(d);
        return;
      }
      if (d.ids && d.ids.length > 1) {
        toast('Select 1 card to discard');
        slideCardBack(d);
        return;
      }
      var cardToDiscard = (d.id != null) ? d.id : (d.ids ? d.ids[0] : null);
      if (cardToDiscard == null) {
        slideCardBack(d);
        return;
      }
      if (S.pickup === cardToDiscard) {
        toast('You just picked this card up, choose another');
        slideCardBack(d);
        return;
      }
      sel = {};
      animateCardToPile(cardToDiscard, dropX, dropY, dt.el, function () {
        act({ type: 'discard', card: cardToDiscard }, { skipFly: true });
      });
      return;
    }

    // 2. Drop on Finish Pile
    if (dt && dt.kind === 'finish') {
      if (Date.now() < dealUntil) {
        toast('Cards are being dealt');
        slideCardBack(d);
        return;
      }
      if (!mineTurn || !S || S.turn !== me.uid) {
        toast('Wait for your turn');
        slideCardBack(d);
        return;
      }
      if (S.stage !== 'discard') {
        toast('Draw a card before finishing');
        slideCardBack(d);
        return;
      }
      if (d.ids && d.ids.length > 1) {
        toast('Select 1 card to finish');
        slideCardBack(d);
        return;
      }
      var finishCard = (d.id != null) ? d.id : (d.ids ? d.ids[0] : null);
      handleFinishWithCard(finishCard);
      return;
    }

    // 3. Drop on Hand (Reorder into exact previewed slot)
    if (!dt || (dt.kind !== 'group' && dt.kind !== 'hand')) {
      slideCardBack(d);
      return;
    }

    var set = {};
    d.ids.forEach(function (i) { set[i] = 1; });

    if (dt.kind === 'group') {
      var target = layout[dt.gi];
      var idx = dt.idx != null ? dt.idx : 0;
      layout.forEach(function (g) { for (var i = g.length - 1; i >= 0; i--) if (set[g[i]]) g.splice(i, 1); });
      if (target) {
        Array.prototype.splice.apply(target, [Math.min(idx, target.length), 0].concat(d.ids));
      } else {
        layout.push(d.ids.slice());
      }
    } else {
      var rawGi = dt.gi != null ? dt.gi : layout.length;
      // Compute left group offset after stripping dragged cards
      var groupsBefore = 0;
      for (var bi = 0; bi < Math.min(rawGi, layout.length); bi++) {
        if (layout[bi].some(function (id) { return !set[id]; })) groupsBefore++;
      }
      layout.forEach(function (g) { for (var i = g.length - 1; i >= 0; i--) if (set[g[i]]) g.splice(i, 1); });
      var left = layout.filter(function (g) { return g.length; });
      left.splice(Math.min(groupsBefore, left.length), 0, d.ids.slice());
      layout = left;
    }

    layout = layout.filter(function (g) { return g.length; });
    sel = {}; saveLayout(); renderRoom();
  }

  document.addEventListener('pointerdown', function (ev) {
    if (ev.button > 0) return;
    if (activePointer && ev.pointerId !== activePointer.id) return;
    pointerIsDown = true;
    activePointer = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, moved: false };
    if (!S || S.phase !== 'play') return;
    var c = ev.target.closest('#hand [data-card]');
    if (c) drag = { id: +c.dataset.card, x: ev.clientX, y: ev.clientY, lastX: ev.clientX, lastY: ev.clientY, on: false, el: c };
  });

  document.addEventListener('pointermove', function (ev) {
    if (!activePointer || ev.pointerId !== activePointer.id) return;
    if (Math.hypot(ev.clientX - activePointer.x, ev.clientY - activePointer.y) >= 10) {
      activePointer.moved = true;
    }
    if (!drag) return;
    if (!drag.on) {
      if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 10) return;
      startDrag(ev);
    }
    ghostPos(ev);
    drag.lastX = ev.clientX;
    drag.lastY = ev.clientY;

    var inGame = S && S.order.indexOf(me.uid) >= 0 && S.status[me.uid] === 'active';
    var mineTurn = inGame && S.phase === 'play' && S.turn === me.uid;
    var canDropToPiles = mineTurn && S.stage === 'discard' && (!drag.ids || drag.ids.length === 1);

    var dt = getDropTarget(ev.clientX, ev.clientY);

    var prevGrp = document.querySelector('.group.over');
    var prevFin = document.querySelector('.finish-pile.over');
    var prevOpen = document.querySelector('.pile-discard.over');

    if (dt && dt.kind === 'discard' && canDropToPiles) {
      clearDropBar();
      if (prevGrp) prevGrp.classList.remove('over');
      if (prevFin) prevFin.classList.remove('over');
      if (dt.el) dt.el.classList.add('over');
    } else if (dt && dt.kind === 'finish' && canDropToPiles) {
      clearDropBar();
      if (prevGrp) prevGrp.classList.remove('over');
      if (prevOpen) prevOpen.classList.remove('over');
      if (dt.el) dt.el.classList.add('over');
    } else if (dt && dt.kind === 'group') {
      if (prevOpen) prevOpen.classList.remove('over');
      if (prevFin) prevFin.classList.remove('over');
      if (prevGrp && prevGrp !== dt.el) prevGrp.classList.remove('over');
      dt.el.classList.add('over');
      if (dt.barX != null) showDropBar(dt.barX, dt.barTop, dt.barH);
      else clearDropBar();
    } else if (dt && dt.kind === 'hand') {
      if (prevGrp) prevGrp.classList.remove('over');
      if (prevFin) prevFin.classList.remove('over');
      if (prevOpen) prevOpen.classList.remove('over');
      if (dt.barX != null) showDropBar(dt.barX, dt.barTop, dt.barH);
      else clearDropBar();
    } else {
      clearDropBar();
      if (prevGrp) prevGrp.classList.remove('over');
      if (prevFin) prevFin.classList.remove('over');
      if (prevOpen) prevOpen.classList.remove('over');
    }
  });

  document.addEventListener('touchmove', function (ev) {
    if (drag && drag.on && ev.cancelable) ev.preventDefault();
  }, { passive: false });

  document.addEventListener('pointerup', function (ev) {
    if (activePointer && ev.pointerId !== activePointer.id) return;
    var wasDragging = drag && drag.on;
    var tapPt = activePointer;
    activePointer = null;
    pointerIsDown = false;
    if (wasDragging) {
      didRealDrag = true;
      endDrag(ev, false);
    } else {
      drag = null;
    }

    if (!wasDragging && tapPt && ev.pointerId === tapPt.id) {
      var dist = Math.hypot(ev.clientX - tapPt.x, ev.clientY - tapPt.y);
      if (dist < 10) {
        handleTapOrAction(ev.target, ev);
      }
    }
    if (deferredRender) {
      deferredRender = false;
      requestAnimationFrame(function () {
        renderRoom();
      });
    }
  });

  document.addEventListener('pointercancel', function (ev) {
    if (activePointer && ev.pointerId !== activePointer.id) return;
    if (drag && drag.on) {
      endDrag(ev, true);
    } else {
      clearDragIndicators();
      drag = null;
    }
    activePointer = null;
    pointerIsDown = false;
    if (deferredRender) {
      deferredRender = false;
      requestAnimationFrame(function () {
        renderRoom();
      });
    }
  });

  window.addEventListener('blur', function () {
    if (drag && drag.on) endDrag(null, true);
    else { clearDragIndicators(); drag = null; }
    activePointer = null;
    pointerIsDown = false;
  });

  /* ================= targeted updates & event routing ================= */
  function updateHandSelection() {
    var handEl = document.getElementById('hand');
    if (!handEl) { renderRoom(); return; }
    var cards = handEl.querySelectorAll('.card');
    cards.forEach(function (c) {
      var cid = +c.dataset.card;
      c.classList.toggle('sel', !!sel[cid]);
    });
    var selList = selIds(), pickSel = selList.length === 1 ? selList[0] : null;
    var moveMode = selList.length > 0;
    handEl.querySelectorAll('.group').forEach(function (gEl) {
      var gi = +gEl.dataset.g;
      var grp = layout[gi] || [];
      var anySel = grp.some(function (id) { return !!sel[id]; });
      var isTgt = moveMode && !anySel;
      gEl.classList.toggle('target', isTgt);
      var existingMove = gEl.querySelector('.group-move-pill');
      var hasStaticPill = !!gEl.querySelector('.group-pill');
      if (!hasStaticPill) {
        if (isTgt && !existingMove) {
          gEl.insertAdjacentHTML('beforeend', '<div class="group-pill-wrap"><span class="group-move-pill">+ Here</span></div>');
        } else if (!isTgt && existingMove) {
          var wrap = existingMove.closest('.group-pill-wrap');
          if (wrap) wrap.remove();
        }
      }
    });
    var discardBtn = document.querySelector('[data-a="discard"]');
    var groupBtn = document.querySelector('[data-a="group"]');
    var inGame = S && S.order.indexOf(me.uid) >= 0 && S.status[me.uid] === 'active';
    var mineTurn = inGame && S.phase === 'play' && S.turn === me.uid;
    if (discardBtn) {
      if (mineTurn && S.stage === 'discard' && pickSel != null) discardBtn.removeAttribute('disabled');
      else discardBtn.setAttribute('disabled', 'disabled');
    }
    if (groupBtn) {
      if (canGroupSelection()) groupBtn.removeAttribute('disabled');
      else groupBtn.setAttribute('disabled', 'disabled');
    }
  }

  function handleTapOrAction(rawTarget, ev) {
    if (!rawTarget) return;
    lastTapHandledAt = Date.now();

    // Priority 1: Check for an action element with [data-a]
    var actionEl = rawTarget.closest('[data-a]');
    if (actionEl) {
      var a = actionEl.dataset.a;
      if (actionEl.classList.contains('modal') && rawTarget !== actionEl) return;
      if ((actionEl.disabled || actionEl.hasAttribute('disabled')) && a !== 'drop' && a !== 'declare' && a !== 'discard') {
        return;
      }
      executeAction(a, actionEl, ev);
      return;
    }

    // Priority 2: Check for moving selected cards when tapping target pill / "+ Here" chip
    var targetPill = rawTarget.closest('.group.target .group-pill-wrap');
    if (targetPill && selIds().length) {
      var tg = targetPill.closest('.group.target');
      if (tg) { moveSelectedTo(+tg.dataset.g); return; }
    }

    // Priority 3: Check for hand card selection strictly inside #hand
    var handCard = rawTarget.closest('#hand [data-card]');
    if (handCard) {
      if (!S || (S.phase !== 'play' && S.phase !== 'meld')) return;
      if (S.phase === 'meld' && (me.uid === S.winner || (S.meldSubmitted && S.meldSubmitted[me.uid]))) return;
      var id = +handCard.dataset.card;
      try { if (navigator.vibrate) navigator.vibrate(6); } catch (e) { /* no haptics */ }
      if (sel[id]) delete sel[id]; else sel[id] = 1;
      updateHandSelection();
      return;
    }

    // Priority 4: Moving selected cards to a target group container
    var g = rawTarget.closest('.group.target');
    if (g && !rawTarget.closest('[data-card]') && selIds().length) {
      moveSelectedTo(+g.dataset.g);
      return;
    }
  }

  function executeAction(a, el, ev) {
    switch (a) {
      case 'create': createRoom(); break;
      case 'join': joinRoom(document.getElementById('jc').value); break;
      case 'resume': document.getElementById('jc').value = el.dataset.code; joinRoom(el.dataset.code); break;
      case 'menu': menuOpen = true; renderRoom(); break;
      case 'closemenu': menuOpen = false; renderRoom(); break;
      case 'rules': menuOpen = false; rulesOpen = true; rerender(); break;
      case 'closerules': rulesOpen = false; rerender(); break;
      case 'scores': menuOpen = false; scoresOpen = true; renderRoom(); break;
      case 'closescores': scoresOpen = false; renderRoom(); break;
      case 'fullscreen': toggleFullscreen(); break;
      case 'iosfs':
        menuOpen = false;
        iosFsGuideOpen = true;
        lsSet('rr-ios-install-seen', '1');
        rerender();
        break;
      case 'closeiosfs':
        iosFsGuideOpen = false;
        lsSet('rr-ios-install-seen', '1');
        rerender();
        break;
      case 'noop':
        break;
      case 'dismisspwa':
        lsSet('rr-pwa-dismiss', '1');
        var ph = document.getElementById('pwa-hint');
        if (ph) ph.remove();
        break;
      case 'copy':
        var shareUrl = location.origin + location.pathname + '#r-' + code;
        try {
          navigator.clipboard.writeText(shareUrl).then(
            function () { toast('Invite link copied! Send to your friend.', true); },
            function () { toast('Link: ' + shareUrl, true); }
          );
        } catch (e) {
          toast('Link: ' + shareUrl, true);
        }
        break;
      case 'copycode':
        try {
          navigator.clipboard.writeText(code).then(
            function () { toast('Room code copied: ' + code, true); },
            function () { toast('Room code: ' + code, true); }
          );
        } catch (e) {
          toast('Room code: ' + code, true);
        }
        break;
      case 'leave': menuOpen = false; leaveRoom(); break;
      case 'addbot': addBot(); break;
      case 'remove': removePlayer(el.dataset.u); break;
      case 'mode':
        if (room && el.dataset.m) {
          room.mode = el.dataset.m;
          renderLobby();
        }
        setRoom({ mode: el.dataset.m });
        break;
      case 'start': startDeal(true); break;
      case 'next': startDeal(false); break;
      case 'lobby': backToLobby(); break;
      case 'closeres': dismissed = S.round + ':' + S.result.winner; renderRoom(); break;
      case 'stock':
        if (Date.now() < dealUntil) { toast('Cards are being dealt'); return; }
        if (!S || S.turn !== me.uid) { toast('Wait for your turn'); return; }
        if (S.stage === 'discard') { toast('You already drew a card. Choose a card to discard'); return; }
        act({ type: 'drawStock' });
        break;
      case 'pickup':
        if (Date.now() < dealUntil) { toast('Cards are being dealt'); return; }
        if (!S || S.turn !== me.uid) { toast('Wait for your turn'); return; }
        if (S.stage === 'discard') { toast('You already drew a card. Choose a card to discard'); return; }
        var top = S.discard[S.discard.length - 1];
        if (top !== undefined && (L.INFO[top].joker || L.INFO[top].rank === S.wild)) {
          toast("Jokers can't be taken from the open pile");
          return;
        }
        act({ type: 'drawDiscard' });
        break;
      case 'discard':
        if (Date.now() < dealUntil) { toast('Cards are being dealt'); return; }
        if (!S || S.turn !== me.uid) { toast('Wait for your turn'); return; }
        if (S.stage === 'draw') { toast('Tap the stock or the open card first'); return; }
        var s1 = selIds();
        if (s1.length !== 1) {
          toast('Select one card from your hand to discard');
          return;
        }
        if (S.pickup === s1[0]) {
          toast('You just picked this card up, choose another');
          return;
        }
        act({ type: 'discard', card: s1[0] });
        break;
      case 'finish':
        if (Date.now() < dealUntil) { toast('Cards are being dealt'); return; }
        if (!S || S.turn !== me.uid) { toast('Wait for your turn'); return; }
        if (S.stage !== 'discard') { toast('Draw a card before finishing'); return; }
        var fSel = selIds();
        var fHand = S.hands[me.uid] || [];
        var fCard = fSel.length === 1 ? fSel[0] : chooseDeclareDiscard(fHand);
        handleFinishWithCard(fCard);
        break;
      case 'declare':
        if (Date.now() < dealUntil) { toast('Cards are being dealt'); return; }
        if (!S || S.turn !== me.uid) { toast('Wait for your turn'); return; }
        if (S.stage !== 'discard') { toast('Draw a card before declaring'); return; }
        var di = declareInfo(S.hands[me.uid]), ok = di ? di.filter(function (e) { return e.valid; }) : [], pick = selIds()[0];
        var declCard = ok.some(function (e) { return e.id === pick; }) ? pick : (ok[0] && ok[0].id);
        var targetCard = pick != null ? pick : (declCard != null ? declCard : chooseDeclareDiscard(S.hands[me.uid]));
        handleFinishWithCard(targetCard);
        break;
      case 'confirmwrong':
        if (confirmWrongDeclareCard != null) {
          var wc = confirmWrongDeclareCard;
          confirmWrongDeclareCard = null;
          act({ type: 'declare', card: wc });
        }
        break;
      case 'cancelwrong':
        confirmWrongDeclareCard = null;
        renderRoom();
        break;
      case 'confirmleave':
        doLeaveRoom();
        break;
      case 'cancelleave':
        leaveModalOpen = false;
        renderRoom();
        break;
      case 'group': groupSelected(); break;
      case 'submitmeld':
        if (S && S.phase === 'meld') {
          act({ type: 'submitMeld', groups: layout });
        }
        break;
      case 'sort': sortBySuit(); break;
      case 'auto':
        autoArrange();
        toast('Hand auto-arranged', true);
        break;
      case 'drop':
        if (Date.now() < dealUntil) { toast('Cards are being dealt'); return; }
        if (!S || S.turn !== me.uid) { toast('Wait for your turn'); return; }
        if (S.stage !== 'draw') { toast('You can only drop before drawing'); return; }
        if (!confirmDrop) { confirmDrop = true; renderRoom(); setTimeout(function () { if (confirmDrop) { confirmDrop = false; renderRoom(); } }, 3000); }
        else act({ type: 'drop' });
        break;
      case 'kick': if (S) actAs(el.dataset.u, { type: 'kick' }); break;
      case 'react': reactOpen = true; renderRoom(); break;
      case 'closereact': reactOpen = false; renderRoom(); break;
      case 'emoji': react(el.dataset.e); break;
      case 'quickmsg':
        if (reactOpen) {
          var qIdx = +el.dataset.idx;
          var qItem = QUICK_CHAT_MESSAGES[qIdx];
          if (qItem) react(qItem.text);
        }
        break;
      case 'deck':
        deckStyle = deckStyle === 'classic' ? 'four' : 'classic';
        lsSet('rr-deck', deckStyle);
        if (window.RummyCards) RummyCards.setDeck(deckStyle);
        toast(deckStyle === 'four' ? 'Four-colour deck active' : 'Classic deck active');
        renderRoom();
        break;
      case 'cardback':
        var themes = ['emerald', 'burgundy', 'navy'];
        var bIdx = themes.indexOf(backTheme);
        backTheme = themes[(bIdx + 1) % themes.length];
        lsSet('rr-back', backTheme);
        if (window.RummyCards) RummyCards.setBack(backTheme);
        toast('Card back: ' + backTheme);
        renderRoom();
        break;
      case 'felt': felt = { emerald: 'crimson', crimson: 'midnight', midnight: 'emerald' }[felt]; lsSet('rr-felt', felt); renderRoom(); break;
      case 'dealer':
        if (code && room && S && S.phase !== 'lobby') {
          reactOpen = !reactOpen;
          renderRoom();
        } else {
          dealerSay(QUIPS[Math.floor(Math.random() * QUIPS.length)]);
          dealerPlay('clap', 900);
        }
        break;
      case 'mute': muted = !muted; lsSet('rr-muted', muted ? '1' : '0'); renderRoom(); break;
    }
  }

  document.addEventListener('click', function (ev) {
    if (didRealDrag) {
      didRealDrag = false;
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    if (Date.now() - lastTapHandledAt < 400) {
      return;
    }
    handleTapOrAction(ev.target, ev);
  });
  document.addEventListener('input', function (ev) {
    if (ev.target && ev.target.id === 'jc') {
      var val = ev.target.value || '';
      var cleaned = extractRoomCode(val);
      if (cleaned !== val) ev.target.value = cleaned;
    }
  });
  document.addEventListener('change', function (ev) {
    if (!ev.target.dataset) return;
    if (ev.target.dataset.a === 'timer') setRoom({ turnSecs: +ev.target.value });
    if (ev.target.dataset.a === 'nudges') setRoom({ nudges: ev.target.value !== '0' });
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && ev.target.id === 'jc') joinRoom(ev.target.value);
    if (ev.key === 'Escape') { menuOpen = false; rulesOpen = false; scoresOpen = false; reactOpen = false; iosFsGuideOpen = false; if (code) renderRoom(); else rerender(); }
  });
  function handleViewportRelayout() {
    fitHand();
    var d = document.querySelector('.dealer-cell');
    if (!d) return;
    if (nudgeState.active && Date.now() < nudgeState.active.expiresAt) {
      mountTableBubble(nudgeState.active.text, nudgeState.active.expiresAt - Date.now(), true, false);
    } else if (dealerBubble && Date.now() - dealerBubble.t < 2500) {
      mountTableBubble(dealerBubble.text, 2500 - (Date.now() - dealerBubble.t), false, false);
    } else {
      var b = document.getElementById('bubble');
      if (b) placeBubble(b, d);
    }
  }
  window.addEventListener('resize', handleViewportRelayout);
  window.addEventListener('orientationchange', handleViewportRelayout);
  function rerender() { if (code && room) renderRoom(); else { var jc = document.getElementById('jc'), nm = document.getElementById('nm'); var v = [jc ? jc.value : '', nm ? nm.value : '']; if (nm) me.name = v[1]; renderHome(v[0]); if (rulesOpen) { $app.insertAdjacentHTML('beforeend', rulesHTML()); } } }

  window.__RR = {
    get S() { return S; },
    set S(v) { S = v; },
    get db() { return db; },
    get room() { return room; },
    set room(v) { room = v; },
    get players() { return players; },
    set players(v) { players = v; },
    get me() { return me; },
    set me(v) { me = v; },
    get reactOpen() { return reactOpen; },
    get code() { return code; },
    set code(v) { code = v; },
    get menuOpen() { return menuOpen; },
    set menuOpen(v) { menuOpen = v; },
    get dismissed() { return dismissed; },
    set dismissed(v) { dismissed = v; },
    get sel() { return sel; },
    set sel(v) { sel = v; },
    get dealUntil() { return dealUntil; },
    set dealUntil(v) { dealUntil = v; },
    get confirmWrongDeclareCard() { return confirmWrongDeclareCard; },
    set confirmWrongDeclareCard(v) { confirmWrongDeclareCard = v; },
    get layout() { return layout; },
    set layout(v) { layout = v; },
    act: act,
    toast: toast,
    renderRoom: renderRoom,
    renderTable: renderTable,
    fitHand: fitHand,
    startDeal: startDeal,
    NUDGE_SCHEDULE: NUDGE_SCHEDULE,
    computeNudgeDue: computeNudgeDue,
    evalDealerNudge: evalDealerNudge,
    checkSlowPlayerNudge: checkSlowPlayerNudge,
    showDealerNudge: showDealerNudge,
    cancelNudgeBubble: cancelNudgeBubble,
    placeBubble: placeBubble,
    dealerSay: dealerSay,
    nudgeState: nudgeState,
    isIOS: isIOS,
    isStandalonePWA: isStandalonePWA,
    getIOSBrowser: getIOSBrowser,
    extractRoomCode: extractRoomCode
  };

  boot();
})();