/* Editable Dealer Nudge Messages for slow players.
 * Use {name} as a placeholder for the slow player's name.
 */
(function (root) {
  'use strict';

  var NUDGE_MESSAGES = [
    'abe khel na {name}',
    'Kal khelega ky ? {name}',
    'kitne time lagega ?',
    'jaldi khel kal subhe panvel jana hai',
    'abe saale',
    'loveday ❤️',
    '{name}, cards ghoorne se achhe nahi honge.',
    '{name}, game khatam karna hai aaj hi.',
    'Dealer ko neend aa rahi hai, {name}.',
    '{name}, so gaya kya beta?',
    'Bhai {name}, jaldi kar, sabko ghar jaana hai.',
    '{name}, game dekh, phone nahi!',
    '{name}, tu itna slow kyun hai bhai?'
  ];

  if (typeof module !== 'undefined' && module.exports) module.exports = NUDGE_MESSAGES;
  else root.RummyNudgeMessages = NUDGE_MESSAGES;
})(typeof window !== 'undefined' ? window : globalThis);
