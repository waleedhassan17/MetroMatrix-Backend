/**
 * "My AC is dripping water and not cooling" → { category: 'ac-repairers' }.
 * "ghar ki safai karwani hai"               → { category: 'cleaners' }.
 *
 * Customers describe a problem, not a trade. Rules first: weighted keyword
 * signals per trade (English and Roman-Urdu — bijli, pankha, nalka, thanda,
 * safai…), strong words (the trade's own nouns) outweighing weak ones that
 * several trades share ("water", "motor"). Gemini is consulted only when the
 * rules found no trade at all in a sentence-length description, and its
 * answer must be one of the four trades or it is ignored. Cached for a day.
 *
 * Urgency words no longer change anything: search is ranked by distance,
 * rating and completion record only, never by who is online this minute.
 */
const crypto = require('crypto');
const { getOrSet } = require('../../../lib/cache');
const { k } = require('../../../lib/redis');
const { generateJson } = require('../../../lib/gemini');

const LABELS = { electricians: 'Electrician', plumbers: 'Plumber', 'ac-repairers': 'AC technician', cleaners: 'Cleaner' };

const SIGNALS = {
  'ac-repairers': {
    strong: ['ac', 'acs', 'aircon', 'air conditioner', 'air conditioning', 'split', 'hvac', 'gas refill', 'gas filling', 'compressor'],
    weak: ['cooling', 'thanda', 'thandi', 'condenser', 'remote', 'outdoor unit', 'indoor unit'],
  },
  plumbers: {
    strong: [
      'plumber', 'plumbing', 'leak', 'leaks', 'leaking', 'leakage', 'pipe', 'pipes', 'tap', 'taps', 'faucet', 'drain',
      'clogged', 'toilet', 'flush', 'commode', 'geyser', 'nalka', 'nali', 'gutter', 'sewer', 'sewerage', 'washbasin',
      'basin', 'sink', 'shower', 'water tank',
    ],
    weak: ['water', 'pani', 'motor', 'pump', 'tank', 'bathroom', 'blocked', 'drip', 'dripping', 'pressure'],
  },
  electricians: {
    strong: [
      'electrician', 'electric', 'electrical', 'wiring', 'rewiring', 'short circuit', 'breaker', 'fuse', 'socket',
      'switch', 'switches', 'switchboard', 'db box', 'distribution board', 'bijli', 'ups', 'earthing', 'tripping',
      'spark', 'sparking', 'sparks',
    ],
    weak: ['light', 'lights', 'bulb', 'tube light', 'fan', 'pankha', 'plug', 'power', 'inverter', 'generator', 'voltage', 'wire', 'wires', 'shock', 'meter'],
  },
  // "water tank" stays with plumbers, so the two trades never compete for it.
  cleaners: {
    strong: ['cleaner', 'cleaners', 'cleaning', 'deep clean', 'safai', 'safayi', 'jharu', 'pocha', 'maid'],
    weak: ['clean', 'dust', 'dusty', 'dirty', 'sofa', 'carpet', 'mopping', 'mop'],
  },
};

function normalise(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\ba[./]c\b\.?/g, 'ac') // a.c / a/c / a.c.
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const has = (text, phrase) => new RegExp(`(^| )${phrase.replace(/ /g, ' +')}( |$)`).test(text);

/** Scores per trade, best first. */
function scoreTrades(text) {
  return Object.entries(SIGNALS)
    .map(([category, { strong, weak }]) => ({
      category,
      score: strong.filter((w) => has(text, w)).length * 3 + weak.filter((w) => has(text, w)).length,
    }))
    .sort((a, b) => b.score - a.score);
}

function parseRules(input) {
  const text = normalise(input);
  const scores = scoreTrades(text);
  const [top, second] = scores;
  const confident = top.score > 0 && top.score > second.score && (top.score >= 2 || second.score === 0);
  return {
    category: confident ? top.category : null,
    // When it is a toss-up, offer the contenders instead of guessing.
    candidates: confident ? [] : scores.filter((s) => s.score > 0 && s.score === top.score).map((s) => s.category),
  };
}

function cleanLlm(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const category = Object.prototype.hasOwnProperty.call(LABELS, raw.category) ? raw.category : null;
  if (!category) return null;
  return { category, candidates: [] };
}

async function understandService(query) {
  const q = String(query || '').trim().slice(0, 200);
  if (!q) return { interpreted: { category: null, candidates: [] }, source: 'rules' };
  const key = k('nlq', 'svc', 'v2', crypto.createHash('sha1').update(normalise(q)).digest('hex'));
  return getOrSet(key, 24 * 60 * 60, async () => {
    const rules = parseRules(q);
    if (rules.category || rules.candidates.length || q.split(/\s+/).length < 3) return { interpreted: rules, source: 'rules' };
    const llm = cleanLlm(
      await generateJson(
        'A customer in Pakistan describes a home repair problem (English or Roman Urdu). ' +
          'Classify it as one of: "electricians", "plumbers", "ac-repairers", "cleaners", or "none". ' +
          'Answer JSON only: {"category": string}. ' +
          `Description: ${JSON.stringify(q)}`
      )
    );
    if (llm) return { interpreted: llm, source: 'llm' };
    return { interpreted: rules, source: 'rules' };
  });
}

module.exports = { understandService, parseRules, cleanLlm, normalise, LABELS, SIGNALS };
