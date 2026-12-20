import { addDays, startOfDay } from 'date-fns';
import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import { z } from 'zod';

import { env } from '~/env.mjs';
import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
} from '~/server/api/trpc';

const timeZone = 'Europe/Helsinki';

const getGreeting = (date: Date, locale: 'fi' | 'en') => {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();

  // Finnish Midsummer Eve falls on the Friday between June 19 and 25.
  if (month === 6 && day >= 19 && day <= 25 && date.getDay() === 5) {
    return locale === 'fi'
      ? `Hyvää Reivi-Juhannusta ${year}`
      : `Happy Rave Midsummer ${year}`;
  }

  if (month === 12 && day === 24) {
    return locale === 'fi'
      ? `Hyvää Tekno-Joulua ${year}`
      : `Merry Techno Christmas ${year}`;
  }

  if (month === 12 && day === 31) {
    return locale === 'fi'
      ? `Onnellista Uutta Vuotta ${year} Ja Tiskijukille Hyviä Laukkoja!`
      : `Happy New Year ${year} and Happy Trainwrecks to All DJs!`;
  }

  return 'DIY techno culture since 1996.';
};

export const indexRouter = createTRPCRouter({
  hello: publicProcedure
    .input(z.object({ locale: z.enum(['fi', 'en']) }).optional())
    .query(({ input }) => {
      const now = new Date();
      const today = toZonedTime(now, timeZone);
      const midnight = fromZonedTime(startOfDay(addDays(today, 1)), timeZone);
      return {
        greeting: getGreeting(today, input?.locale ?? 'fi'),
        refreshAfterMs: midnight.getTime() - now.getTime(),
      };
    }),

  getSecretMessage: protectedProcedure.query(({ ctx }) => {
    return `(nro ${ctx.session.user.id}) Sinulla on pääsy foorumille osoitteessa ${env.NEXTAUTH_URL}/forum`;
  }),
});
