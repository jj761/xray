# Blocked-by-site fixtures

Each file is one HTTP answer reduced to what the detector reads: status, lowercased headers,
names of cookies set, and the start of the body. They are written by hand from the public
documentation and the publicly visible challenge pages of each vendor; bodies are shortened
to the parts that matter. No values from real visitors are included.

`expect` is the vendor the detector must report, or null when the answer must NOT be called
blocked (the negative cases matter as much: a plain 403 or a maintenance 503 is not a bot block).

`akamai-denied-no-server-header.json` follows a denial page seen during the detection benchmark
capture: Akamai sent only akamai-* headers and no server header. The site name, reference
numbers and the header that echoed the visitor's address were replaced.
