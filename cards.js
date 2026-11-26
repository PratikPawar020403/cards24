/* ==========================================================================
   Cards24 Clean High-Contrast Playing Card Kit (JavaScript / SVG)
   Visual language: Laminated white finish, clean DM Sans / Inter top-left
   rank + single bold suit icon for effortless overlap legibility, crisp
   heraldic court crests (K/Q/J), and refined Joker medallions.
   ========================================================================== */

(function (root) {
  'use strict';

  var CONFIG = {
    ranks: ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'],
    suits: ['spades', 'hearts', 'diamonds', 'clubs'],
    colors: {
      charcoal: '#111827',
      burgundy: '#dc2626',
      blue: '#165ba8',
      green: '#146c43',
      ivory: '#ffffff',
      border: '#cbd5e1',
      gold: '#d97706',
      emerald: '#114a2e'
    }
  };

  /* Suit Glyphs (24x24 crisp balanced vectors) */
  var PATH = [
    // 0: Spades (Black)
    'M12 1.8C8 7.3 2.4 10.4 2.4 15.1a4.7 4.7 0 0 0 8.1 3.3c-.1 1.7-.7 3.1-1.9 4.2h6.8c-1.2-1.1-1.8-2.5-1.9-4.2a4.7 4.7 0 0 0 8.1-3.3C21.6 10.4 16 7.3 12 1.8z',
    // 1: Hearts (Red)
    'M12 22C5.6 17.1 2.2 13.6 2.2 9.2a5.1 5.1 0 0 1 9.8-2.2A5.1 5.1 0 0 1 21.8 9.2c0 4.4-3.4 7.9-9.8 12.8z',
    // 2: Diamonds (Red)
    'M12 1.6c2.5 3.7 6.1 7.2 9.6 10.4-3.5 3.2-7.1 6.7-9.6 10.4C9.5 18.7 5.9 15.2 2.4 12 5.9 8.8 9.5 5.3 12 1.6z',
    // 3: Clubs (Black)
    'M12 1.8a4.7 4.7 0 0 0-3.7 7.7 4.7 4.7 0 1 0 2.5 8.4c-.1 1.8-.7 3.2-1.9 4.3h6.2c-1.2-1.1-1.8-2.5-1.9-4.3a4.7 4.7 0 1 0 2.5-8.4A4.7 4.7 0 0 0 12 1.8z'
  ];

  var spriteDone = false;
  function ensureSprite() {
    if (spriteDone || !root.document || !root.document.body) return;
    spriteDone = true;
    var s = '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>';
    for (var i = 0; i < 4; i++) {
      s += '<symbol id="rk-s' + i + '" viewBox="0 0 24 24"><path d="' + PATH[i] + '"/></symbol>';
    }
    s += '</defs></svg>';
    root.document.body.insertAdjacentHTML('afterbegin', s);
  }

  function glyph(suit, x, y, size, flip) {
    var h = size / 2, t = flip ? ' transform="rotate(180 ' + x + ' ' + y + ')"' : '';
    return '<use href="#rk-s' + suit + '" x="' + (x - h) + '" y="' + (y - h) + '" width="' + size + '" height="' + size + '"' + t + '/>';
  }

  /* --------------------------------------------------------------------------
     Component: AceCard
     Clean prominent center-right suit emblem balanced with jumbo top-left A.
     -------------------------------------------------------------------------- */
  function AceCard(suit) {
    return '<g opacity="0.92">' + glyph(suit, 64, 96, 36, 0) + '</g>';
  }

  /* --------------------------------------------------------------------------
     Component: NumberCard
     Clean crisp card face with subtle faint suit watermark on lower-right
     for visual balance when exposed, while keeping numbers razor sharp.
     -------------------------------------------------------------------------- */
  function NumberCard(suit) {
    return '<g opacity="0.06">' + glyph(suit, 68, 102, 42, 0) + '</g>';
  }

  /* --------------------------------------------------------------------------
     Component: FaceCard (Jack, Queen, King)
     Classic luxury playing-card heraldic vector artwork (no cartoon faces).
     Framed cleanly in lower-right (x: 42..93, y: 42..133) so top-left rank
     & suit remain 100% unobstructed when overlapped.
     -------------------------------------------------------------------------- */
  function FaceCard(suit, rank) {
    var isRed = suit === 1 || suit === 2;
    var primary = isRed ? '#b91c1c' : '#1e293b';
    var royal = isRed ? '#991b1b' : '#0f172a';
    var accent = '#b45309';
    var gold = '#eab308';
    var goldLight = '#fde047';

    var s = '<g>';
    // Ornate double-lined court portrait frame
    s += '<rect x="44" y="46" width="48" height="86" rx="5" fill="#f8fafc" stroke="' + gold + '" stroke-width="1.3"/>';
    s += '<rect x="47" y="49" width="42" height="80" rx="3" fill="none" stroke="' + primary + '" stroke-width="0.6" stroke-opacity="0.3"/>';
    // Subtle diagonal lattice background inside frame
    s += '<g stroke="' + gold + '" stroke-width="0.4" stroke-opacity="0.22">';
    s += '<line x1="47" y1="65" x2="89" y2="107"/><line x1="47" y1="83" x2="89" y2="125"/>';
    s += '<line x1="59" y1="49" x2="89" y2="79"/><line x1="89" y1="65" x2="47" y2="107"/>';
    s += '<line x1="89" y1="83" x2="47" y2="125"/><line x1="77" y1="49" x2="47" y2="79"/>';
    s += '</g>';

    if (rank === 13) {
      // KING: Ornate 5-point Sovereign Crown + Crossed Scepters
      s += '<line x1="53" y1="118" x2="83" y2="62" stroke="' + accent + '" stroke-width="1.6" stroke-linecap="round"/>';
      s += '<line x1="83" y1="118" x2="53" y2="62" stroke="' + accent + '" stroke-width="1.6" stroke-linecap="round"/>';
      // Crown dome velvet
      s += '<path d="M53 95 C55 81, 81 81, 83 95 Z" fill="' + royal + '"/>';
      // 5-point gold crown
      s += '<path d="M51 99 L49 77 L58 86 L68 72 L78 86 L87 77 L85 99 Z" fill="' + gold + '" stroke="' + accent + '" stroke-width="1"/>';
      s += '<rect x="51" y="96" width="34" height="5" rx="1.5" fill="' + goldLight + '" stroke="' + accent + '" stroke-width="0.8"/>';
      // Crown jewels
      s += '<circle cx="49" cy="76" r="2" fill="' + primary + '"/>';
      s += '<circle cx="68" cy="70" r="2.5" fill="' + primary + '"/>';
      s += '<circle cx="87" cy="76" r="2" fill="' + primary + '"/>';
      s += '<circle cx="68" cy="98.5" r="1.5" fill="' + primary + '"/>';
      s += '<circle cx="58" cy="98.5" r="1.2" fill="' + royal + '"/>';
      s += '<circle cx="78" cy="98.5" r="1.2" fill="' + royal + '"/>';
    } else if (rank === 12) {
      // QUEEN: Jeweled Tiara + Royal Fleur-de-lis Crest
      s += '<path d="M54 114 Q68 122 82 114 L78 103 L58 103 Z" fill="' + royal + '" opacity="0.16"/>';
      // Arched Tiara
      s += '<path d="M52 96 C52 78, 60 72, 68 67 C76 72, 84 78, 84 96 Z" fill="' + gold + '" stroke="' + accent + '" stroke-width="1"/>';
      s += '<path d="M56 94 C57 82, 63 77, 68 73 C73 77, 79 82, 80 94 Z" fill="' + royal + '"/>';
      // Center Fleur-de-lis
      s += '<path d="M68 64 C65 71, 63 78, 68 85 C73 78, 71 71, 68 64 Z" fill="' + goldLight + '" stroke="' + accent + '" stroke-width="0.7"/>';
      s += '<rect x="52" y="94" width="32" height="4.5" rx="1.5" fill="' + goldLight + '" stroke="' + accent + '" stroke-width="0.8"/>';
      // Pearls & rubies
      s += '<circle cx="68" cy="96.2" r="1.6" fill="' + primary + '"/>';
      s += '<circle cx="60" cy="96.2" r="1.2" fill="#ffffff"/>';
      s += '<circle cx="76" cy="96.2" r="1.2" fill="#ffffff"/>';
    } else {
      // JACK: Heraldic Knight Shield + Crossed Lance + Banner
      s += '<line x1="53" y1="118" x2="83" y2="62" stroke="' + accent + '" stroke-width="1.5" stroke-linecap="round"/>';
      // Crest shield
      s += '<path d="M54 71 H82 V91 C82 103, 68 111, 68 111 C68 111, 54 103, 54 91 Z" fill="' + royal + '" stroke="' + gold + '" stroke-width="1.5"/>';
      // Diagonal heraldic sash
      s += '<path d="M55 83 L71 71 H81 L55 92 Z" fill="' + goldLight + '" opacity="0.9"/>';
      // Plume crown atop shield
      s += '<path d="M60 70 C62 62, 74 62, 76 70 Z" fill="' + gold + '" stroke="' + accent + '" stroke-width="0.8"/>';
    }

    // Crisp miniature suit crest anchored at frame base
    s += '<g fill="' + primary + '">' + glyph(suit, 68, 119, 13, 0) + '</g>';
    s += '</g>';
    return s;
  }

  /* --------------------------------------------------------------------------
     Component: JokerCard
     Crisp geometric Joker star crest in lower-right; left J + ★ strip clear.
     -------------------------------------------------------------------------- */
  function JokerCard(id, color) {
    var col = color || (id % 2 === 1 ? CONFIG.colors.burgundy : CONFIG.colors.charcoal);
    var gold = '#eab308';

    var s = '<g>';
    s += '<rect x="44" y="48" width="48" height="82" rx="5" fill="#fffbeb" stroke="' + gold + '" stroke-width="1.2"/>';
    s += '<circle cx="68" cy="89" r="17" fill="none" stroke="' + gold + '" stroke-width="1.2"/>';
    var pts = [];
    for (var i = 0; i < 16; i++) {
      var a = i * Math.PI / 8;
      var r = (i % 2 === 0) ? 14 : 6.2;
      pts.push((68 + r * Math.cos(a)).toFixed(1) + ',' + (89 + r * Math.sin(a)).toFixed(1));
    }
    s += '<polygon points="' + pts.join(' ') + '" fill="' + col + '"/>';
    s += '<circle cx="68" cy="89" r="3.4" fill="' + gold + '"/>';
    s += '</g>';
    return s;
  }

  /* --------------------------------------------------------------------------
     Component: CardBack
     Deep emerald green with fine repeating geometric jali texture,
     double antique-gold border with corner brackets, and center lotus mandala.
     -------------------------------------------------------------------------- */
  function CardBack(theme) {
    var bg = (theme === 'burgundy') ? '#781d2d' : ((theme === 'navy') ? '#142542' : CONFIG.colors.emerald);
    var strokeJali = (theme === 'burgundy') ? '#932437' : ((theme === 'navy') ? '#1e3860' : '#165d3a');
    var dotJali = (theme === 'burgundy') ? '#56121f' : ((theme === 'navy') ? '#0c172a' : '#0d3a24');
    var gold = '#c8a452';

    var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 142" preserveAspectRatio="none">';
    s += '<defs>';
    s += '<pattern id="bk-jali" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">';
    s += '<rect width="8" height="8" fill="' + bg + '"/>';
    s += '<path d="M 0 4 L 4 0 L 8 4 L 4 8 Z" fill="none" stroke="' + strokeJali + '" stroke-width="0.6"/>';
    s += '<circle cx="4" cy="4" r="0.8" fill="' + dotJali + '"/>';
    s += '</pattern>';
    s += '</defs>';

    s += '<rect width="100" height="142" fill="url(#bk-jali)"/>';
    s += '<rect x="6.5" y="6.5" width="87" height="129" rx="5" fill="none" stroke="' + gold + '" stroke-width="1.2"/>';
    s += '<rect x="9.5" y="9.5" width="81" height="123" rx="3.5" fill="none" stroke="' + gold + '" stroke-width="0.7"/>';

    var corners = [
      [9.5, 9.5, 1, 1],
      [90.5, 9.5, -1, 1],
      [9.5, 132.5, 1, -1],
      [90.5, 132.5, -1, -1]
    ];
    corners.forEach(function (c) {
      var cx = c[0], cy = c[1], sx = c[2], sy = c[3];
      s += '<path d="M ' + cx + ' ' + (cy + 6 * sy) + ' L ' + (cx + 6 * sx) + ' ' + cy + '" fill="none" stroke="' + gold + '" stroke-width="0.9"/>';
      s += '<circle cx="' + (cx + 3 * sx) + '" cy="' + (cy + 3 * sy) + '" r="1" fill="' + gold + '"/>';
    });

    s += '<g transform="translate(50 71)" stroke="' + gold + '" fill="none">';
    s += '<circle r="2.2" fill="' + gold + '"/>';
    s += '<circle r="4.5" stroke-width="0.7"/>';
    s += '<circle r="8" stroke-width="0.7"/>';
    s += '<circle r="12.5" stroke-width="0.9"/>';

    for (var i = 0; i < 8; i++) {
      var a = i * Math.PI / 4;
      var a1 = (i - 0.35) * Math.PI / 4;
      var a2 = (i + 0.35) * Math.PI / 4;
      var rTip = 12.5, rBase = 4.5;
      var x0 = (rBase * Math.cos(a1)).toFixed(1), y0 = (rBase * Math.sin(a1)).toFixed(1);
      var xt = (rTip * Math.cos(a)).toFixed(1), yt = (rTip * Math.sin(a)).toFixed(1);
      var x1 = (rBase * Math.cos(a2)).toFixed(1), y1 = (rBase * Math.sin(a2)).toFixed(1);
      s += '<path d="M ' + x0 + ' ' + y0 + ' Q ' + (xt * 0.7) + ' ' + (yt * 0.7) + ' ' + xt + ' ' + yt + ' Q ' + (xt * 0.7) + ' ' + (yt * 0.7) + ' ' + x1 + ' ' + y1 + '" stroke-width="0.8"/>';
      s += '<circle cx="' + xt + '" cy="' + yt + '" r="0.7" fill="' + gold + '"/>';
    }
    for (var d = 0; d < 4; d++) {
      var da = (d + 0.5) * Math.PI / 2;
      var dist = 16.5;
      var dx = (dist * Math.cos(da)).toFixed(1), dy = (dist * Math.sin(da)).toFixed(1);
      s += '<circle cx="' + dx + '" cy="' + dy + '" r="1.2" fill="' + gold + '"/>';
    }
    s += '</g>';

    s += '</svg>';
    return s;
  }

  /* --------------------------------------------------------------------------
     Component: CardFront
     -------------------------------------------------------------------------- */
  function CardFront(info) {
    if (info.joker) {
      return JokerCard(info.id || 52);
    }
    if (info.rank === 1) {
      return AceCard(info.suit);
    }
    if (info.rank >= 2 && info.rank <= 10) {
      return NumberCard(info.suit, info.rank);
    }
    return FaceCard(info.suit, info.rank);
  }

  /* --------------------------------------------------------------------------
     Component: PlayingCard
     -------------------------------------------------------------------------- */
  function PlayingCard(id, info, o) {
    o = o || {};
    ensureSprite();

    var isJ = !!(info && info.joker);
    var suit = isJ ? 'j' : (info ? info.suit : 0);
    var rank = isJ ? 0 : (info ? info.rank : 1);
    var isRed = isJ ? (id % 2 === 1) : (suit === 1 || suit === 2);
    var isCourt = !isJ && rank >= 11;

    var cls = 'card su' + suit;
    if (isJ) cls += ' joker' + (isRed ? ' red-joker' : ' black-joker');
    if (isRed) cls += ' red';
    if (isCourt) cls += ' court';
    if (rank === 10) cls += ' rank-10';
    if (o.wild) cls += ' wild';
    if (o.cls) cls += ' ' + o.cls;

    var label = isJ
      ? (isRed ? 'Red Joker' : 'Black Joker')
      : (CONFIG.ranks[rank] + ' of ' + (CONFIG.suits[suit] || ''));

    if (isJ) {
      return '<div class="' + cls + '" data-card="' + id + '" role="img" aria-label="' + label + '">' +
        '<span class="tl joker-tl"><b>J</b><span class="jkr-sub">★</span></span>' +
        '<img class="joker-img" src="card-joker.webp" alt="" aria-hidden="true" draggable="false">' +
        '</div>';
    }

    var wildPip = o.wild ? '<span class="wild-pip" aria-hidden="true">★</span>' : '';
    var idx = '<b>' + CONFIG.ranks[rank] + '</b><svg class="ci" viewBox="0 0 24 24"><use href="#rk-s' + suit + '"/></svg>' + wildPip;
    if (isCourt) {
      var courtSrc = rank === 11 ? 'card-jack.webp' : (rank === 12 ? 'card-queen.webp' : 'card-king.webp');
      return '<div class="' + cls + '" data-card="' + id + '" role="img" aria-label="' + label + (o.wild ? ' (Wild Joker)' : '') + '">' +
        '<span class="tl">' + idx + '</span>' +
        '<img class="court-img" src="' + courtSrc + '" alt="" aria-hidden="true" draggable="false">' +
        '</div>';
    }
    return '<div class="' + cls + '" data-card="' + id + '" role="img" aria-label="' + label + (o.wild ? ' (Wild Joker)' : '') + '">' +
      '<span class="tl">' + idx + '</span>' +
      '<svg class="art" viewBox="0 0 100 142" preserveAspectRatio="xMidYMid meet">' +
      CardFront(info) +
      '</svg>' +
      '</div>';
  }

  /* --------------------------------------------------------------------------
     Component: CardDeck
     -------------------------------------------------------------------------- */
  function CardDeck() {
    var cards = [];
    for (var s = 0; s < 4; s++) {
      for (var r = 1; r <= 13; r++) {
        var id = s * 13 + (r - 1);
        cards.push(PlayingCard(id, { id: id, joker: false, suit: s, rank: r }, {}));
      }
    }
    cards.push(PlayingCard(52, { id: 52, joker: true, suit: -1, rank: 0 }, {}));
    cards.push(PlayingCard(53, { id: 53, joker: true, suit: -1, rank: 0 }, {}));
    return cards;
  }

  function setBack(theme) {
    if (!root.document) return;
    root.document.documentElement.style.setProperty(
      '--back-img',
      'url("data:image/svg+xml,' + encodeURIComponent(CardBack(theme)) + '")'
    );
  }

  function setDeck(style) {
    if (root.document) {
      root.document.documentElement.setAttribute('data-deck', style === 'four' ? 'four' : 'classic');
    }
  }

  root.RummyCards = {
    CONFIG: CONFIG,
    PlayingCard: PlayingCard,
    CardFront: CardFront,
    CardBack: CardBack,
    NumberCard: NumberCard,
    AceCard: AceCard,
    FaceCard: FaceCard,
    JokerCard: JokerCard,
    CardDeck: CardDeck,
    cardHTML: PlayingCard,
    setBack: setBack,
    setDeck: setDeck,
    backSVG: CardBack
  };

})(typeof window !== 'undefined' ? window : globalThis);
