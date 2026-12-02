jest.mock('../../../lib/gemini', () => ({ generateJson: jest.fn() }));
const { generateJson } = require('../../../lib/gemini');
const { parseRules, cleanLlm, understandService, normalise } = require('../services/serviceIntent');

describe('service intent rules', () => {
  it.each([
    ['My AC is not cooling', 'ac-repairers'],
    ['a.c dripping water, need someone today', 'ac-repairers'],
    ['water dripping from the AC', 'ac-repairers'],
    ['inverter ac gas refill urgent', 'ac-repairers'],
    ['kitchen tap leaking', 'plumbers'],
    ['toilet flush broken', 'plumbers'],
    ['geyser not heating', 'plumbers'],
    ['water motor not working', 'plumbers'],
    ['bijli ka masla, switch se spark', 'electricians'],
    ['pankha nahi chal raha abhi', 'electricians'],
    ['fan and light not working', 'electricians'],
    // Cleaners, in English and Roman Urdu.
    ['ghar ki safai karwani hai', 'cleaners'],
    ['need a deep clean of the kitchen and bathroom', 'cleaners'],
    ['house cleaning before Eid', 'cleaners'],
    ['jharu pocha wali chahiye', 'cleaners'],
    ['sofa and carpet are very dirty', 'cleaners'],
    ['looking for a maid for weekly cleaning', 'cleaners'],
    // "water tank" belongs to plumbers, even when it needs cleaning.
    ['water tank cleaning', 'plumbers'],
  ])('%s → %s', (q, category) => {
    expect(parseRules(q)).toMatchObject({ category });
  });

  it('urgency words no longer ask for providers online right now', () => {
    expect(parseRules('pipe burst, urgent, abhi')).toEqual({ category: 'plumbers', candidates: [] });
  });

  it('finds no trade where there is none', () => {
    expect(parseRules('paint my bedroom wall')).toEqual({ category: null, candidates: [] });
  });

  it('offers the contenders on a tie instead of guessing', () => {
    // one strong word each: socket (electric) + pipe (plumbing)
    const r = parseRules('socket near the pipe');
    expect(r.category).toBeNull();
    expect(r.candidates.sort()).toEqual(['electricians', 'plumbers']);
  });

  it('matches whole words only ("back" is not "ac", "tapestry" is not "tap")', () => {
    expect(parseRules('back room tapestry').category).toBeNull();
  });

  it('normalises a/c and punctuation', () => {
    expect(normalise('A/C!! not   cooling')).toBe('ac not cooling');
  });
});

describe('Gemini second opinion', () => {
  beforeEach(() => generateJson.mockReset());

  it('keeps only one of the four trades', () => {
    expect(cleanLlm({ category: 'plumbers', urgent: true })).toEqual({ category: 'plumbers', candidates: [] });
    expect(cleanLlm({ category: 'cleaners' })).toEqual({ category: 'cleaners', candidates: [] });
    expect(cleanLlm({ category: 'carpenters' })).toBeNull();
    expect(cleanLlm({ category: 'none' })).toBeNull();
    expect(cleanLlm(null)).toBeNull();
    expect(cleanLlm('plumbers')).toBeNull();
  });

  it('is not asked when the rules already know', async () => {
    const r = await understandService('ceiling fan sparking');
    expect(r).toMatchObject({ source: 'rules', interpreted: { category: 'electricians' } });
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('is not asked for one or two words', async () => {
    await understandService('help please');
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('classifies a description the rules could not', async () => {
    generateJson.mockResolvedValue({ category: 'ac-repairers' });
    const r = await understandService('the room stays hot even on the lowest setting');
    expect(r).toEqual({ source: 'llm', interpreted: { category: 'ac-repairers', candidates: [] } });
    // only the text is sent — no user data
    expect(generateJson.mock.calls[0][0]).toContain('the room stays hot');
    // and the model is offered all four trades
    expect(generateJson.mock.calls[0][0]).toContain('"cleaners"');
  });

  it('falls back to the rules when the model fails or invents a trade', async () => {
    generateJson.mockResolvedValue(null);
    expect((await understandService('paint my bedroom wall please')).source).toBe('rules');
    generateJson.mockResolvedValue({ category: 'painters' });
    expect(await understandService('paint my living room wall please')).toEqual({
      source: 'rules',
      interpreted: { category: null, candidates: [] },
    });
  });
});
