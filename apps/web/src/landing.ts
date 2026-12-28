// The landing page's one form: send the address, then open the live scan or the stored report.
// Refusals are explained under the field, which keeps the address and the focus; waits go to the
// status line. The report and scan pages are the React app (app.html).

import { submitScan } from './lib/api.js';
import { intakeText, waitText } from './lib/messages.js';
import { placeLabels } from './lib/labels.js';
import { rememberOwn, rememberUrl } from './lib/visit.js';

const form = document.querySelector<HTMLFormElement>('form.scan');
const input = document.querySelector<HTMLInputElement>('#url');
const error = document.querySelector<HTMLElement>('#url-err');
const status = document.querySelector<HTMLElement>('[data-scan-status]');

function showError(text: string | null) {
  if (!input || !error) return;
  error.textContent = text ?? '';
  error.hidden = text === null;
  if (text === null) input.removeAttribute('aria-invalid');
  else {
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }
}

function showStatus(text: string) {
  if (status) status.textContent = text;
}

form?.addEventListener('submit', (e) => {
  e.preventDefault();
  void scan();
});

async function scan() {
  if (!input || !form) return;
  const url = input.value.trim();
  showError(null);
  showStatus('');
  if (url === '') {
    showError('Enter the address of a page, such as example.com.');
    return;
  }
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (button) button.disabled = true;
  const slow = setTimeout(() => showStatus('Sending'), 300);
  const result = await submitScan(url);
  clearTimeout(slow);
  showStatus('');
  if (button) button.disabled = false;
  switch (result.kind) {
    case 'started':
      rememberUrl(result.scanId, url);
      window.location.assign(`/scan/${result.scanId}`);
      return;
    case 'cached':
      rememberOwn(result.reportId);
      window.location.assign(`/r/${result.reportId}`);
      return;
    case 'refused':
      showError(intakeText(result.reason));
      return;
    case 'wait':
      showStatus(waitText(result.reason, result.retryAfter));
      return;
    case 'offline':
      showStatus('Openhood could not be reached. Check your connection and try again.');
  }
}

// The timeline in the hero's report window uses the same placement as the report itself: every
// label measured in the loaded font, stacked into the first row where it touches nothing, and
// placed again whenever the width or the font changes.
function placeTimeline() {
  // every lane is measured before any is changed, so the page is laid out once, not once a lane
  const lanes = [...document.querySelectorAll<HTMLElement>('.rp__labels')].map((lane) => {
    const items = [...lane.querySelectorAll<HTMLElement>(':scope > i')];
    const width = lane.clientWidth;
    const inputs = items.map((el) => ({
      x: (parseFloat(el.style.getPropertyValue('--x')) / 100) * width,
      width: el.offsetWidth,
    }));
    return { lane, items, placed: width === 0 ? undefined : placeLabels(inputs, width, 6, 6) };
  });
  for (const { lane, items, placed } of lanes) {
    if (placed === undefined) continue;
    lane.classList.toggle('is-unplaced', placed === null);
    if (!placed) continue;
    placed.forEach((p, i) => {
      const el = items[i]!;
      el.style.setProperty('--left', `${p.left}px`);
      el.style.setProperty('--r', String(p.row));
      el.classList.toggle('is-flipped', p.flipped);
    });
    lane.style.setProperty('--rows', String(Math.max(...placed.map((p) => p.row)) + 1));
  }
}

// The observer's first call comes after the first layout, so placing the labels never forces one.
const reportWindow = document.querySelector('.rp');
if (reportWindow) new ResizeObserver(placeTimeline).observe(reportWindow);
void document.fonts.ready.then(() => requestAnimationFrame(placeTimeline));
