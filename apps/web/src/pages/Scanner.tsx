import policy from '../../../../docs/scanner-policy.md?raw';
import { TextPage } from '../components/Chrome.js';
import { Markdown } from '../components/Markdown.js';

/** Set at build time once the service has a contact address (docs/HUMAN_STEPS.md). */
const CONTACT = import.meta.env.VITE_CONTACT_EMAIL as string | undefined;

export function Scanner() {
  return (
    <TextPage title="About the scanner">
      <Markdown source={policy} />
      <h2>Asking not to be scanned</h2>
      {CONTACT ? (
        <p>
          Write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a> from an address at the domain, or add
          the <code className="mono">robots.txt</code> rule above. Requests are handled by hand.
        </p>
      ) : (
        <p>
          A contact address for opt-out requests has not been set up yet. Until then, the{' '}
          <code className="mono">robots.txt</code> rule above stops every scan.
        </p>
      )}
    </TextPage>
  );
}
