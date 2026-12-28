/**
 * Bare bones page that shows the raw events of a scan. Development only; the real interface
 * is built in M7. It is served at /dev/raw when NODE_ENV is not production.
 */
export const RAW_EVENTS_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Openhood raw events</title>
<style>
  body { font: 14px/1.4 ui-monospace, monospace; margin: 2rem; max-width: 70rem; }
  input { width: 28rem; padding: .3rem; }
  pre { background: #f4f4f4; padding: .6rem; overflow: auto; }
  .t { color: #666; }
</style>
</head>
<body>
<h1>Openhood raw events</h1>
<form id="f">
  <input id="url" placeholder="example.com" autofocus>
  <button>Scan</button>
</form>
<p id="note"></p>
<div id="out"></div>
<script>
const out = document.getElementById('out');
const note = document.getElementById('note');
const start = performance.now();
const stamp = () => '+' + Math.round(performance.now() - start) + 'ms';
function log(label, body) {
  const pre = document.createElement('pre');
  pre.textContent = stamp() + '  ' + label + '\\n' + (body === undefined ? '' : JSON.stringify(body, null, 2));
  out.appendChild(pre);
}
function watch(scanId) {
  const es = new EventSource('/api/scans/' + scanId + '/events');
  for (const type of ['status', 'section', 'done', 'error']) {
    es.addEventListener(type, (e) => {
      log(type + '  id=' + e.lastEventId, JSON.parse(e.data));
      if (type === 'done' || type === 'error') es.close();
    });
  }
  es.onerror = () => log('connection error (the browser will retry)');
}
document.getElementById('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  out.textContent = '';
  const res = await fetch('/api/scans', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: document.getElementById('url').value }),
  });
  const body = await res.json();
  note.textContent = 'HTTP ' + res.status + ' ' + JSON.stringify(body);
  if (body.scanId) watch(body.scanId);
});
</script>
</body>
</html>
`;
