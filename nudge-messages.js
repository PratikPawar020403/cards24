/* Editable Dealer Nudge Messages for slow players.
 * Replace strings in `gentle` (or add a `later` array for follow-up nudges in No timer mode).
 * Use {name} as a placeholder for the slow player's name.
 */
(function (root) {
  'use strict';

  var NUDGE_MESSAGES = {
    gentle: [
      "{name}, it's your turn.",
      "Take your time, {name}.",
      "The table is waiting, {name}.",
      "Whenever you're ready, {name}.",
      "Your move, {name}."
    ]
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = NUDGE_MESSAGES;
  else root.RummyNudgeMessages = NUDGE_MESSAGES;
})(typeof window !== 'undefined' ? window : globalThis);
