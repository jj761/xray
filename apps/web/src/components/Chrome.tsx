import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { Link } from 'react-router';

/** The thin site bar on every page. */
export function SiteBar() {
  return (
    <header className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line px-5 py-2">
      <a href="/" className="text-[15px] font-semibold text-ink no-underline">
        Openhood
      </a>
      <nav aria-label="Site" className="ml-auto flex flex-wrap gap-x-4 text-[13px]">
        <Link to="/methodology">How it works</Link>
        <Link to="/scanner">About the scanner</Link>
        <Link to="/privacy">Privacy</Link>
      </nav>
    </header>
  );
}

export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:bg-bg focus:px-3 focus:py-2"
    >
      Skip to content
    </a>
  );
}

/** A plain text page in the same system: one column, readable line length. */
export function TextPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <SkipLink />
      <SiteBar />
      <main
        id="main"
        className="mx-auto max-w-[760px] px-5 pt-10 pb-16 text-[15px] [&_h2]:mt-8 [&_h2]:mb-2 [&_h2]:text-base [&_p]:max-w-[70ch]"
      >
        <h1 className="mt-0 mb-4 text-2xl">{title}</h1>
        {children}
      </main>
    </>
  );
}

/** Copies the address of this report or scan, and says so. */
export function CopyLink({ path }: { path: string }) {
  return (
    <button
      type="button"
      className="btn ml-auto"
      onClick={(e) => {
        const button = e.currentTarget;
        void navigator.clipboard.writeText(new URL(path, window.location.origin).toString()).then(
          () => {
            button.textContent = 'Link copied';
            setTimeout(() => (button.textContent = 'Copy link'), 2000);
          },
          () => {
            button.textContent = 'Copy failed';
          },
        );
      }}
    >
      Copy link
    </button>
  );
}

/** The landing page is a static page of its own: a route to / inside the app loads it. */
export function ToLanding() {
  useEffect(() => {
    window.location.replace('/');
  }, []);
  return null;
}
