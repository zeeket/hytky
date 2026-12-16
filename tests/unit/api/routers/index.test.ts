import { indexRouter } from '~/server/api/routers/index';

describe('index.hello', () => {
  const caller = indexRouter.createCaller({
    session: null,
    prisma: jestPrisma.client,
    req: undefined,
  });
  const slogan = 'DIY techno culture since 1996.';
  const dayMs = 24 * 60 * 60 * 1000;

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    [
      '2026-06-19T00:00:00+03:00',
      'Hyvää Reivi-Juhannusta 2026',
      'Happy Rave Midsummer 2026',
    ],
    [
      '2027-06-25T00:00:00+03:00',
      'Hyvää Reivi-Juhannusta 2027',
      'Happy Rave Midsummer 2027',
    ],
    [
      '2026-12-24T00:00:00+02:00',
      'Hyvää Tekno-Joulua 2026',
      'Merry Techno Christmas 2026',
    ],
    [
      '2027-12-31T00:00:00+02:00',
      'Onnellista Uutta Vuotta 2027 Ja Tiskijukille Hyviä Laukkoja!',
      'Happy New Year 2027 and Happy Trainwrecks to All DJs!',
    ],
  ])(
    'serves both languages for exactly 24 hours from %s',
    async (start, fi, en) => {
      const midnight = Date.parse(start);
      jest.useFakeTimers({ now: midnight - 1 });
      expect(await caller.hello()).toEqual({
        greeting: slogan,
        refreshAfterMs: 1,
      });

      jest.setSystemTime(midnight);
      expect(await caller.hello({ locale: 'fi' })).toEqual({
        greeting: fi,
        refreshAfterMs: dayMs,
      });
      expect((await caller.hello({ locale: 'en' })).greeting).toBe(en);

      jest.setSystemTime(midnight + dayMs - 1);
      expect(await caller.hello()).toEqual({ greeting: fi, refreshAfterMs: 1 });

      jest.setSystemTime(midnight + dayMs);
      expect((await caller.hello({ locale: 'en' })).greeting).toBe(slogan);
    }
  );
});
