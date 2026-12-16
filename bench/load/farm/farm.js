// The load-test target farm's generated pages (PLAN.md section 13.1). Plain njs, run by nginx.
// Every site is synthetic and lives only on the private bench network.

function page(title, body) {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' +
    title +
    '</title></head><body><h1>' +
    title +
    '</h1>' +
    body +
    '</body></html>'
  );
}

function images(count, prefix) {
  let out = '';
  for (let i = 1; i <= count; i++)
    out += '<img alt="" width="8" height="8" src="' + prefix + i + '.bin">';
  return out;
}

// heavy: the page plus 119 resources of about 17 KB each, about 2 MB in 120 requests.
function heavy(r) {
  r.headersOut['Content-Type'] = 'text/html; charset=utf-8';
  r.return(200, page('Heavy farm page', images(119, '/r/')));
}

// huge: asks for 800 resources, more than a scan's request budget allows.
function huge(r) {
  r.headersOut['Content-Type'] = 'text/html; charset=utf-8';
  r.return(200, page('Huge farm page', images(800, '/r/')));
}

// slow: every response, the page and each of its 10 resources, waits 0.5 to 2 s.
function slow(r) {
  const delay = 500 + Math.floor(Math.random() * 1500);
  setTimeout(function () {
    if (r.uri === '/' || r.uri === '/index.html') {
      r.headersOut['Content-Type'] = 'text/html; charset=utf-8';
      r.return(200, page('Slow farm page', images(10, '/s/')));
    } else {
      r.headersOut['Content-Type'] = 'application/octet-stream';
      r.return(200, 'slow resource');
    }
  }, delay);
}

// hang: never answers in any time a scan could wait. njs ends a request whose handler returns
// without a reply, so a pending one hour timer is what holds it open.
function never(r) {
  setTimeout(function () {
    r.return(204);
  }, 3600000);
}

export default { heavy, huge, slow, never };
