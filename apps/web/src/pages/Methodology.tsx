import scoring from '../../../../docs/scoring.md?raw';
import { TextPage } from '../components/Chrome.js';
import { Markdown } from '../components/Markdown.js';

export function Methodology() {
  return (
    <TextPage title="How Openhood works">
      <p>
        A scan loads one page in a real browser, records every request it makes, runs Lighthouse and
        reads the headers, certificate and DNS records. The report is built from that record. This
        page shows exactly how each grade is worked out; the same text is in the project's
        <code className="mono"> docs/scoring.md</code>, and a test fails if it and the code
        disagree.
      </p>

      <h2>Rules the report keeps</h2>
      <ul className="pl-5">
        <li>
          Every grade comes from a function with named thresholds, listed below. There is no overall
          score.
        </li>
        <li>
          A server location is shown only when the address is not a CDN edge. Behind a CDN the
          report says the location cannot be known. Third-party servers are placed by country only.
        </li>
        <li>
          Missing data is shown as missing, with the reason. Nothing is filled in, estimated or
          hidden.
        </li>
        <li>Every technology the report names lists the signals that matched.</li>
      </ul>

      <Markdown source={scoring} />

      <h2>Data sources</h2>
      <ul className="pl-5">
        <li>Speed: Lighthouse, run by Openhood, and the Chrome UX Report API from Google.</li>
        <li>IP addresses to companies and approximate locations: DB-IP Lite, CC BY 4.0.</li>
        <li>Third-party companies and their categories: third-party-web, MIT.</li>
        <li>CDN address ranges: published by Cloudflare, Fastly and Amazon CloudFront.</li>
      </ul>
    </TextPage>
  );
}
