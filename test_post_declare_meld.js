const assert = require('assert');
const L = require('./logic');

// Helper: build a valid 13-card hand (plus 1 discard card) for a quick declare test
// Wild rank = 0 (no wild), using deck 0 cards:
// Pure seq 1: 0,1,2,3 (A♠,2♠,3♠,4♠)
// Seq 2: 13,14,15 (A♥,2♥,3♥)
// Set 1: 5,18,31 (6♠,6♥,6♦)
// Set 2: 8,21,34 (9♠,9♥,9♦)
// Extra discard: 12 (K♠)
const winnerHand = [0, 1, 2, 3, 13, 14, 15, 5, 18, 31, 8, 21, 34, 12];
// Loser hand: 1 pure seq (26,27,28 = A♦,2♦,3♦) + 1 pure seq (39,40,41 = A♣,2♣,3♣) + 7 loose cards
// If arranged properly, the two pure seqs count as 0 pts; only the 7 loose cards count.
const loserHand = [26, 27, 28, 39, 40, 41, 4, 6, 7, 9, 23, 37, 25];

const state = {
  phase: 'play',
  round: 0,
  mode: 'points',
  limit: 0,
  baseTotals: { u1: 0, u2: 0 },
  order: ['u1', 'u2'],
  dealer: 0,
  turn: 'u1',
  turnN: 1,
  turnAt: 10000,
  startedAt: 10000,
  stage: 'discard',
  wild: 0,
  cut: null,
  stock: [42, 43, 44],
  discard: [45],
  hands: { u1: winnerHand.slice(), u2: loserHand.slice() },
  status: { u1: 'active', u2: 'active' },
  draws: { u1: 1, u2: 1 },
  dropPts: {},
  pickup: null,
  log: [],
  v: 1
};

// 1. Valid declare enters 'meld' phase with winner & meldAt
const meldState = L.apply(state, { type: 'declare', uid: 'u1', card: 12 }, 25000);
assert.strictEqual(meldState.phase, 'meld', 'Valid declare with active opponents must enter meld phase');
assert.strictEqual(meldState.winner, 'u1');
assert.strictEqual(meldState.meldAt, 25000);
assert.strictEqual(meldState.meldSubmitted.u1.penalty, 0);
assert.strictEqual(meldState.meldSubmitted.u2, undefined);

// 2. Loser submits arranged groups -> transitions to 'ended' and scores arranged groups
const loserGroups = [
  [26, 27, 28],
  [39, 40, 41],
  [4, 6, 7, 9, 23, 37, 25]
];
const endedState = L.apply(meldState, { type: 'submitMeld', uid: 'u2', groups: loserGroups }, 40000);
assert.strictEqual(endedState.phase, 'ended', 'Submitting final player meld must end the round');
assert.strictEqual(endedState.result.winner, 'u1');
assert.strictEqual(endedState.result.points.u1, 0);
// 4=5♠(5), 6=7♠(7), 7=8♠(8), 9=10♠(10), 23=J♥(10), 37=Q♦(10), 25=K♥(10) => 60 pts
assert.strictEqual(endedState.result.points.u2, 60, 'Arranged pure sequences must reduce loser deadwood points');

// 3. Timeout fallback via finishMeld when loser didn't submit
const timedOutState = L.apply(meldState, { type: 'finishMeld', uid: 'u1' }, 70000);
assert.strictEqual(timedOutState.phase, 'ended');
assert.strictEqual(timedOutState.result.winner, 'u1');
assert.strictEqual(timedOutState.result.points.u2, 60);

console.log('PASS: Post-declare meld phase, arranged card scoring, and timeout finalization!');
