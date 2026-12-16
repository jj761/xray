import { Link } from 'react-router';
import { SiteBar, SkipLink } from '../components/Chrome.js';

export function NotFound() {
  return (
    <>
      <SkipLink />
      <SiteBar />
      <main id="main" className="mx-auto max-w-[760px] px-5 pt-10 pb-16">
        <h1 className="mt-0 mb-2 text-xl">There is no report at this link.</h1>
        <p className="m-0">
          It may have been deleted, since reports are kept for 90 days, or the link may be cut
          short.
        </p>
        <Link
          to="/"
          className="btn btn-primary mt-4 inline-flex min-h-10 items-center px-4 no-underline"
        >
          Scan a page
        </Link>
      </main>
    </>
  );
}
