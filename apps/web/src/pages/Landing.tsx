import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { submitScan } from '../lib/api.js';
import { intakeText, waitText } from '../lib/messages.js';
import { SiteBar, SkipLink } from '../components/Chrome.js';

/** Example reports. They open real cached reports once the service is deployed (M10). */
const EXAMPLES = ['wikipedia.org', 'gov.uk', 'bbc.com'];

export function Landing() {
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function scan(url: string) {
    setError(null);
    setNotice(null);
    if (url.trim() === '') {
      setError('Enter the address of a page, such as example.com.');
      input.current?.focus();
      return;
    }
    setBusy(true);
    const result = await submitScan(url.trim());
    setBusy(false);
    switch (result.kind) {
      case 'started':
        void navigate(`/scan/${result.scanId}`, { state: { url: url.trim() } });
        return;
      case 'cached':
        void navigate(`/r/${result.reportId}`, { state: { own: true } });
        return;
      case 'refused':
        setError(intakeText(result.reason));
        input.current?.focus();
        return;
      case 'wait':
        setNotice(waitText(result.reason, result.retryAfter));
        return;
      case 'offline':
        setNotice('X-Ray could not be reached. Check your connection and try again.');
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void scan(input.current?.value ?? '');
  }

  return (
    <>
      <SkipLink />
      <SiteBar />
      <main id="main" className="mx-auto max-w-[1120px] px-5 pt-12 pb-16 text-[15px] sm:pt-14">
        <h1 className="m-0 max-w-[760px] text-[22px] leading-tight sm:text-[28px]">
          Inspect any public web page: what it runs on, how fast it loads, how it is secured and who
          it talks to.
        </h1>
        <p className="mt-3 mb-0 max-w-[680px] text-ink-2">
          X-Ray loads the page in a real browser, records every request, and explains what it found
          with the evidence. Results take about a minute.
        </p>

        <form className="mt-7 max-w-[760px]" onSubmit={onSubmit} noValidate>
          <label htmlFor="url" className="block text-sm font-medium">
            Page address
          </label>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <input
              ref={input}
              id="url"
              name="url"
              type="url"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              placeholder="https://example.com/a-page"
              aria-invalid={error !== null}
              aria-describedby={error ? 'url-error url-hint' : 'url-hint'}
              className="input min-w-0 flex-[1_1_320px]"
            />
            <button
              type="submit"
              className="btn btn-primary min-h-11 flex-none px-6 text-[15px]"
              disabled={busy}
            >
              {busy ? 'Starting' : 'Scan'}
            </button>
          </div>
          {error && (
            <p id="url-error" role="alert" className="mt-2 mb-0 flex gap-2">
              <span aria-hidden="true" className="mono font-medium">
                !
              </span>
              <span>{error}</span>
            </p>
          )}
          <p id="url-hint" className="note mt-1.5 mb-0">
            Public http or https pages only. If this page was scanned in the last 24 hours, you get
            that report straight away.
          </p>
          <p role="status" className="mt-2 mb-0">
            {notice}
          </p>
        </form>
        <p className="mt-3 mb-0 text-sm">
          Or open an example:{' '}
          {EXAMPLES.map((d, i) => (
            <span key={d}>
              <button
                type="button"
                className="mono cursor-pointer border-0 bg-transparent p-0 text-[13px] text-accent underline underline-offset-2"
                onClick={() => void scan(d)}
              >
                {d}
              </button>
              {i < EXAMPLES.length - 1 ? ', ' : ''}
            </span>
          ))}
          , or the <Link to="/r/sample">sample report</Link>.
        </p>

        <div className="mt-14 flex flex-wrap items-start gap-10">
          <section aria-labelledby="contains" className="min-w-0 flex-[3_1_480px]">
            <h2 id="contains" className="mt-0 mb-2 text-[15px]">
              What the report contains
            </h2>
            <table className="tbl [&_td]:text-sm [&_th]:text-sm">
              <thead>
                <tr>
                  <th scope="col" className="w-[20%]">
                    Part
                  </th>
                  <th scope="col" className="w-[52%]">
                    What it shows
                  </th>
                  <th scope="col" className="w-[28%]">
                    Graded
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row" className="font-medium">
                    Overview
                  </th>
                  <td>Final address, redirects, server answer, hosting company, screenshots</td>
                  <td className="text-muted">No</td>
                </tr>
                <tr>
                  <th scope="row" className="font-medium">
                    Tech stack
                  </th>
                  <td>Frameworks, platforms and services, each with the signals behind it</td>
                  <td className="text-muted">No</td>
                </tr>
                <tr>
                  <th scope="row" className="font-medium">
                    Speed
                  </th>
                  <td>
                    Lighthouse, real-user data where Google has it, every request in load order
                  </td>
                  <td>A to F, from Lighthouse</td>
                </tr>
                <tr>
                  <th scope="row" className="font-medium">
                    Security
                  </th>
                  <td>HTTPS, certificate, security headers, cookies, email records</td>
                  <td>A to F, from 100 points</td>
                </tr>
                <tr>
                  <th scope="row" className="font-medium">
                    Privacy
                  </th>
                  <td>Third-party companies contacted, and roughly where their servers are</td>
                  <td>A to F, by tracker count</td>
                </tr>
              </tbody>
            </table>
            <p className="note mt-2 mb-0">
              There is no overall score. Each grade comes with its reason.{' '}
              <Link to="/methodology">How grades are worked out</Link>
            </p>
          </section>
          <section aria-labelledby="does" className="min-w-0 flex-[2_1_300px]">
            <h2 id="does" className="mt-0 mb-2 text-[15px]">
              What the scanner does to the site
            </h2>
            <ul className="m-0 flex flex-col gap-1.5 pl-5 text-sm">
              <li>Reads robots.txt first and follows the rules written for it.</li>
              <li>
                Loads the page in a browser twice (desktop and phone), then up to 3 times for
                Lighthouse.
              </li>
              <li>Does not click, log in, submit forms or follow links to other pages.</li>
              <li>Names itself in its user agent so site owners can see it.</li>
              <li>Refuses private and internal addresses.</li>
            </ul>
            <p className="note mt-3 mb-0">
              Site owners can ask not to be scanned. <Link to="/scanner">About the scanner</Link>
            </p>
          </section>
        </div>
      </main>
      <footer className="note flex flex-wrap gap-4 border-t border-line px-5 py-3.5">
        <span>Reports can be opened by anyone with the link.</span>
        <Link to="/privacy">Privacy</Link>
      </footer>
    </>
  );
}
