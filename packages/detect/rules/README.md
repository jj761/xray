# Detection rules

One JSON file per technology, at `rules/<category>/<id>.json`. The folder must match the rule's
`category` and the file name its `id`. Every field is described in `docs/rules-schema.md`, and
`docs/rules-schema.json` is the JSON Schema an editor can use to check a rule as it is written.

Rules are written from each technology's public documentation and from signals seen in the
benchmark snapshots (`bench/detect/fixtures`), never copied from other rule sets.
