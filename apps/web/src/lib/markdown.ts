// A small Markdown reader for our own docs (docs/scoring.md and docs/scanner-policy.md), so the
// methodology and scanner pages show the same text the repository does. It handles only what
// those files use: headings, paragraphs, lists, tables, quotes and code blocks. The result is
// plain data that React renders as elements, so no HTML string is ever injected.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong'; v: string }
  | { t: 'link'; v: string; href: string };

export type Block =
  | { t: 'heading'; level: 1 | 2 | 3; text: Inline[]; id: string }
  | { t: 'paragraph'; text: Inline[] }
  | { t: 'list'; items: Inline[][] }
  | { t: 'quote'; text: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] };

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    const s = m[0];
    if (s.startsWith('`')) out.push({ t: 'code', v: s.slice(1, -1) });
    else if (s.startsWith('**')) out.push({ t: 'strong', v: s.slice(2, -2) });
    else {
      const [, label, href] = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(s)!;
      out.push({ t: 'link', v: label!, href: href! });
    }
    last = m.index + s.length;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => parseInline(c.trim()));

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      i++;
      continue;
    }
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      const text = heading[2]!.trim();
      blocks.push({
        t: 'heading',
        level: heading[1]!.length as 1 | 2 | 3,
        text: parseInline(text),
        id: slug(text),
      });
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith('```')) body.push(lines[i++]!);
      i++;
      blocks.push({ t: 'code', v: body.join('\n') });
      continue;
    }
    if (line.startsWith('|')) {
      const head = cells(line);
      i += 2; // the header row and the separator row
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i]!.startsWith('|')) rows.push(cells(lines[i++]!));
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    if (/^[-*] /.test(line)) {
      const items: string[] = [];
      while (i < lines.length && (/^[-*] /.test(lines[i]!) || /^ {2,}\S/.test(lines[i]!))) {
        const l = lines[i++]!;
        if (/^[-*] /.test(l)) items.push(l.slice(2).trim());
        else items[items.length - 1] += ` ${l.trim()}`;
      }
      blocks.push({ t: 'list', items: items.map(parseInline) });
      continue;
    }
    if (line.startsWith('>')) {
      const body: string[] = [];
      while (i < lines.length && lines[i]!.startsWith('>'))
        body.push(lines[i++]!.replace(/^>\s?/, ''));
      blocks.push({ t: 'quote', text: parseInline(body.join(' ')) });
      continue;
    }
    const body: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== '' &&
      !/^(#{1,3} |```|\||[-*] |>)/.test(lines[i]!)
    ) {
      body.push(lines[i++]!.trim());
    }
    blocks.push({ t: 'paragraph', text: parseInline(body.join(' ')) });
  }
  return blocks;
}
