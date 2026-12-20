import { ArrowRightOnRectangleIcon } from '@heroicons/react/24/outline';
import type { NextPage } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { signIn, signOut, useSession } from 'next-auth/react';
import { useEffect } from 'react';

import { InfoChannelButton } from '~/components/InfoChannelButton';
import { Layout } from '~/components/Layout';
import { LocaleSelect } from '~/components/LocaleSelect';
import { env } from '~/env.mjs';
import enContent from '~/locales/en/index.json';
import fiContent from '~/locales/fi/index.json';
import { api } from '~/utils/api';

import FacebookLogo from '../../public/facebook.svg';
import HytkyLogo from '../../public/hytkylogo.svg';
import InstagramLogo from '../../public/instagram.svg';
import MailIcon from '../../public/mail.svg';
import Miukumauku from '../../public/miukumauku2.svg';
import SoundcloudLogo from '../../public/soundcloud.svg';

type IndexContent = {
  FollowUs: string;
  AskUsingEmail: string;
  JoinInfoChannel: string;
  MailingListTitle: string;
  MailingListText: string;
  UpcomingEvents: string;
  AboutUsText: string;
  RentalTitle: string;
  RentalText: string;
  SignIn: string;
  SignOut: string;
  LoggedInAs: string;
  GoToForum: string;
  Loading: string;
};

const Home: NextPage = () => {
  const router = useRouter();
  const { locale } = router;
  const content: IndexContent = locale === 'fi' ? fiContent : enContent;

  useEffect(() => {
    // Safari can keep a stale tab icon for / even after loading the right one
    // for /?icon=48. The /refresh-icon redirect gives it a fresh URL. Replacing
    // just the fragment after icon selection updates the saved icon for /.
    if (!router.isReady || location.search || location.hash !== '#refresh-icon')
      return;
    const refreshUrl = location.href;

    let timer: number | undefined;
    const schedule = () => {
      // Safari finishes saving the favicon asynchronously after window.load.
      timer = window.setTimeout(() => {
        if (location.href !== refreshUrl) return;
        router
          .replace('/', undefined, { shallow: true, scroll: false })
          .catch((error: unknown) =>
            console.error('Could not clear icon refresh link', error)
          );
      }, 1000);
    };
    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });

    const cancel = () => {
      window.removeEventListener('load', schedule);
      window.clearTimeout(timer);
    };
    router.events.on('routeChangeStart', cancel);
    return () => {
      router.events.off('routeChangeStart', cancel);
      cancel();
    };
  }, [router]);

  const hello = api.index.hello.useQuery(
    { locale: locale === 'fi' ? 'fi' : 'en' },
    { refetchInterval: (query) => query.state.data?.refreshAfterMs ?? false }
  );
  const { data: eventCount = 0 } = api.events.countUpcoming.useQuery();

  return (
    <Layout>
      <div className="container flex flex-col items-center justify-center space-y-3">
        <LocaleSelect style="mt-2" />
        <HytkyLogo className="scale-90" role="img" aria-label="HYTKY" />
        <div className="justify-center border-2 border-dotted border-orange-600 text-center">
          <h2 className="text-xs tracking-tight text-white">
            {content.FollowUs}
          </h2>
          <div className="flex flex-row gap-4 px-2">
            <a
              href="https://www.facebook.com/hytky/"
              target="_blank"
              rel="noreferrer"
            >
              <FacebookLogo
                width={25}
                height={25}
                role="img"
                aria-label="Facebook"
              />
            </a>
            <a
              href="https://www.instagram.com/hytkyry/"
              target="_blank"
              rel="noreferrer"
            >
              <InstagramLogo
                width={25}
                height={25}
                role="img"
                aria-label="Instagram"
              />
            </a>
            <a
              href="https://www.soundcloud.com/hytkyry"
              target="_blank"
              rel="noreferrer"
            >
              <SoundcloudLogo
                width={25}
                height={25}
                role="img"
                aria-label="SoundCloud"
              />
            </a>
          </div>
        </div>
        <span className="inline-block text-white">
          {' '}
          <MailIcon width={20} height={20} className="inline-block" />
          <span className="pl-2 tracking-tight text-white">
            {content.AskUsingEmail}: hytky
            <Miukumauku width={15} height={15} className="inline-block" />
            hytky.org
          </span>
        </span>
        <InfoChannelButton
          text={content.JoinInfoChannel}
          infochannellink={env.NEXT_PUBLIC_TG_INFO_CHANNEL}
        />
        <div className="grid gap-4 sm:grid-cols-1 md:grid-cols-2 md:gap-10">
          <Link
            className="relative flex max-w-xs flex-col justify-center gap-4 rounded-xl bg-white/10 p-4 text-center text-white hover:bg-white/20"
            href="/events"
          >
            <h3 className="py-4 text-2xl font-bold">
              {content.UpcomingEvents}
            </h3>
            {eventCount > 0 && (
              <span className="bg-oldschool-orange absolute top-2 right-2 min-w-6 rounded-full px-1.5 text-sm leading-6 font-bold text-black">
                {eventCount}
              </span>
            )}
          </Link>

          <Link
            className="flex max-w-xs flex-col gap-4 rounded-xl bg-white/10 p-4 text-center text-white hover:bg-white/20"
            href="/rental"
          >
            <h3 className="text-2xl font-bold">{content.RentalTitle}</h3>
            <div className="text-lg">{content.RentalText}</div>
          </Link>

          <Link
            className="flex max-w-xs flex-col gap-4 rounded-xl bg-white/10 p-4 text-center text-white hover:bg-white/20"
            href="/mailingList"
          >
            <h3 className="text-2xl font-bold break-words whitespace-normal">
              {content.MailingListTitle}
            </h3>
            <div className="text-lg">{content.MailingListText}</div>
          </Link>

          <Link
            className="flex max-w-xs flex-col gap-4 rounded-xl bg-white/10 p-4 text-center text-white hover:bg-white/20"
            href="/about"
          >
            <h3 className="text-2xl font-bold italic">HYTKY? →</h3>
            <div className="text-lg">{content.AboutUsText}</div>
          </Link>
        </div>
        <div className="flex flex-col items-center gap-2">
          <p className="text-center text-2xl text-white">
            {hello.data ? hello.data.greeting : content.Loading}
          </p>
          <AuthShowcase />
        </div>
      </div>
    </Layout>
  );
};

export default Home;

const AuthShowcase: React.FC = () => {
  const { data: sessionData } = useSession();

  const { locale } = useRouter();
  const content: IndexContent = locale === 'fi' ? fiContent : enContent;

  return (
    <div className="flex flex-col items-center justify-center gap-2 pt-2 pb-6">
      {sessionData && (
        <p className="text-center text-2xl text-white">
          {content.LoggedInAs} {sessionData.user.name}
        </p>
      )}
      <div className="flex flex-col items-center gap-2">
        {sessionData && (
          <Link
            className="rounded-full bg-white/10 px-10 py-3 font-semibold text-white no-underline transition hover:bg-white/20"
            href="/forum"
          >
            {content.GoToForum}
          </Link>
        )}
        <button
          className="flex items-center gap-2 rounded-full bg-white/10 px-10 py-3 font-semibold text-white no-underline transition hover:bg-white/20"
          onClick={sessionData ? () => void signOut() : () => void signIn()}
        >
          {sessionData && (
            <ArrowRightOnRectangleIcon className="h-5 w-5 shrink-0" />
          )}
          {sessionData ? content.SignOut : content.SignIn}
        </button>
      </div>
    </div>
  );
};
