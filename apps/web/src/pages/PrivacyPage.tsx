import { TextPage } from '../components/Chrome.js';

export function PrivacyPage() {
  return (
    <TextPage title="Privacy">
      <h2>What Openhood stores about a scan</h2>
      <ul className="pl-5">
        <li>The address that was scanned and the report: the sections, grades and screenshots.</li>
        <li>
          Cookie names, domains and flags the page set. Cookie values are never read or stored.
        </li>
        <li>
          The addresses of the servers the page contacted, to look up their company and country.
        </li>
      </ul>
      <h2>What Openhood stores about you</h2>
      <p>
        No account, no cookies and no analytics. To limit how many scans one person can start, your
        IP address is turned into a salted hash, and the salt changes every day. The raw address is
        not stored.
      </p>
      <h2>Who can see a report</h2>
      <p>
        Anyone with the link. Report links end in a random 10-character id, so they are hard to
        guess, but a link you share can be passed on.
      </p>
      <h2>How long reports are kept</h2>
      <p>Reports and their screenshots are deleted 90 days after the scan.</p>
    </TextPage>
  );
}
