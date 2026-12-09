import { withAuth } from 'next-auth/middleware';

export default withAuth(
  (req) => {
    // eslint-disable-line no-unused-vars
  },
  {
    callbacks: {
      authorized: ({ token }) => !!token,
    },
  }
);

export const config = { matcher: ['/forum/:path*'] };
