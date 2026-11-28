#!/usr/bin/env node
/**
 * Offline documentation gate.
 *
 * Documentation is part of the product: a broken link, a document that nothing
 * links to, or an internal planning reference makes the repository harder to
 * contribute to. This script keeps the Markdown honest without any network
 * access or third-party tooling, so it can run in `npm run ci`:
 *
 * 1. every relative link and image target in every committed `*.md` file must
 *    exist on disk (`http(s)`, `mailto:` and `#anchor` links are not fetched);
 * 2. a link to a Markdown file with `#anchor` must point at a real heading
 *    (GitHub heading-slug rules, including duplicate-heading suffixes);
 * 3. the root project files a public repository needs must exist;
 * 4. every page under `docs/` must be linked from `docs/README.md`, so the
 *    documentation index cannot silently fall behind the directory;
 * 5. documentation files must not reference internal planning artefacts
 *    (`spec §x`, `ruling Rxx`, `Task N`, `Plan 1/2`, "recon"). Public docs
 *    explain the rule in their own words; a reader has no such spec.
 *
 * Run with `npm run check:docs` (from the repository root).
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS_DIR = join(repoRoot, 'docs');
const DOCS_INDEX = join(DOCS_DIR, 'README.md');

/** Directories holding generated output or third-party code: never scan them. */
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.pytest_cache',
  'dist',
  'build',
  'snapshots',
  'coverage',
]);

/**
 * Files a public repository is expected to have, mapped to what they are for.
 * This is intentionally small: it catches a rename/delete that breaks the
 * project's front door, not every file we might ever add.
 */
const REQUIRED_ROOT_FILES = new Map([
  ['README.md', 'project overview and quick start'],
  ['CONTRIBUTING.md', 'contribution guide'],
  ['CODE_OF_CONDUCT.md', 'code of conduct'],
  ['LICENSE', 'the MIT code licence'],
  ['SECURITY.md', 'security policy'],
  ['CHANGELOG.md', 'change history'],
  ['AI_DISCLOSURE.md', 'AI-assistance policy'],
  ['docs/README.md', 'documentation index'],
]);

/**
 * Internal planning artefacts the public docs must not cite. Code comments may
 * keep their traceability references; reader-facing Markdown may not.
 */
const PLANNING_PATTERNS = [
  [/\bruling R\d+/i, 'internal ruling id ("ruling Rxx")'],
  [/\bspec §/i, 'internal spec reference ("spec §x")'],
  [/\bTask \d+\b/, 'internal task id ("Task N")'],
  [/\bPlan [12]\b/, 'internal plan name ("Plan 1/2")'],
  [/\brecon\b/i, 'internal research-pass name ("recon")'],
];

let problems = 0;

/**
 * @param {string} message
 */
function fail(message) {
  console.error(`check-docs: ${message}`);
  problems += 1;
}

function displayPath(file) {
  return relative(repoRoot, file).split(sep).join('/');
}

/** Recursively collect Markdown files, skipping generated and vendored trees. */
function findMarkdown(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        findMarkdown(join(dir, entry.name), files);
      }
    } else if (entry.name.toLowerCase().endsWith('.md')) {
      files.push(join(dir, entry.name));
    }
  }
  return files;
}

/** Remove fenced code blocks and HTML comments, keeping inline code intact. */
function stripFences(markdown) {
  const withoutComments = markdown.replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  let fence = null;
  for (const line of withoutComments.split(/\r?\n/)) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1][0];
      if (fence === null) {
        fence = marker;
        continue;
      }
      if (fence === marker) {
        fence = null;
        continue;
      }
    }
    if (fence === null) {
      out.push(line);
    }
  }
  return out.join('\n');
}

/** Remove fenced code blocks, inline code spans and HTML comments. */
function stripCode(markdown) {
  return stripFences(markdown).replace(/`+[^`]*`+/g, '');
}

/**
 * GitHub-style heading slugs, including `-1`, `-2` suffixes for duplicates.
 * @param {string} markdown
 * @returns {Set<string>}
 */
function anchorsFor(markdown) {
  const slugs = new Set();
  /** @type {Map<string, number>} */
  const seen = new Map();
  for (const line of stripFences(markdown).split(/\r?\n/)) {
    const heading = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading === null) {
      continue;
    }
    const text = heading[1]
      .replace(/`([^`]*)`/g, '$1')
      .replace(/<[^>]+>/g, '');
    const base = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s+/g, '-');
    if (base === '') {
      continue;
    }
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    slugs.add(count === 0 ? base : `${base}-${count}`);
  }
  return slugs;
}

/**
 * Extract every link target from a Markdown document: inline links and images,
 * `<a href>`/`<img src>` HTML, and reference definitions. Returns
 * `{ target, line }` records so failures point at a line number.
 * @param {string} markdown
 * @returns {{ target: string, line: number }[]}
 */
function linksIn(markdown) {
  const stripped = stripCode(markdown);
  /** @type {{ target: string, line: number }[]} */
  const links = [];
  const lineOf = (index) => stripped.slice(0, index).split('\n').length;
  const patterns = [
    /!?\[[^\]]*\]\(\s*(<[^>]*>|[^()\s]+)(?:\s+["'][^"']*["'])?\s*\)/g,
    /(?:href|src)="([^"]+)"/g,
    /^ {0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s+["'(].*)?$/gm,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(stripped)) !== null) {
      links.push({ target: match[1], line: lineOf(match.index) });
    }
  }
  return links;
}

const markdownFiles = findMarkdown(repoRoot);
const markdownByPath = new Map(markdownFiles.map((file) => [file, readFileSync(file, 'utf8')]));
const anchorsByPath = new Map(
  markdownFiles.map((file) => [file, anchorsFor(markdownByPath.get(file) ?? '')]),
);

// 1. Required public files.
for (const [file, role] of REQUIRED_ROOT_FILES) {
  if (!existsSync(join(repoRoot, file))) {
    fail(`missing required file ${file} (${role})`);
  }
}

// 2. Relative links, images and anchors.
let linkCount = 0;
for (const [file, markdown] of markdownByPath) {
  for (const { target, line } of linksIn(markdown)) {
    let cleaned = target.trim().replace(/^<|>$/g, '');
    if (cleaned === '' || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(cleaned)) {
      continue;
    }
    linkCount += 1;
    const hashIndex = cleaned.indexOf('#');
    const anchor = hashIndex === -1 ? '' : cleaned.slice(hashIndex + 1);
    const pathPart = hashIndex === -1 ? cleaned : cleaned.slice(0, hashIndex);
    const where = `${displayPath(file)}:${line}`;
    if (pathPart === '') {
      if (!anchorsByPath.get(file)?.has(anchor)) {
        fail(`${where}: anchor "#${anchor}" does not exist in ${displayPath(file)}`);
      }
      continue;
    }
    const withoutQuery = pathPart.split('?')[0];
    let decoded;
    try {
      decoded = decodeURIComponent(withoutQuery);
    } catch {
      decoded = withoutQuery;
    }
    const absolute = decoded.startsWith('/')
      ? join(repoRoot, decoded.slice(1))
      : resolve(dirname(file), decoded);
    if (!existsSync(absolute)) {
      fail(`${where}: link target does not exist: ${target}`);
      continue;
    }
    if (anchor !== '' && absolute.toLowerCase().endsWith('.md') && statSync(absolute).isFile()) {
      const targetAnchors =
        anchorsByPath.get(absolute) ?? anchorsFor(readFileSync(absolute, 'utf8'));
      if (!targetAnchors.has(anchor)) {
        fail(`${where}: anchor "#${anchor}" does not exist in ${displayPath(absolute)}`);
      }
    }
  }
}

// 3. Every docs page must be reachable from the documentation index.
if (!existsSync(DOCS_INDEX)) {
  fail('docs/README.md is missing, so there is no documentation index');
} else {
  const indexMarkdown = markdownByPath.get(DOCS_INDEX) ?? readFileSync(DOCS_INDEX, 'utf8');
  const indexed = new Set(
    linksIn(indexMarkdown)
      .map(({ target }) => target.trim().replace(/^<|>$/g, '').split('#')[0].split('?')[0])
      .filter((target) => target !== '' && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target))
      .map((target) => resolve(DOCS_DIR, decodeURIComponent(target))),
  );
  const docsPages = markdownFiles.filter(
    (file) =>
      (dirname(file) === DOCS_DIR || dirname(file).startsWith(DOCS_DIR + sep)) &&
      file !== DOCS_INDEX,
  );
  for (const page of docsPages) {
    if (!indexed.has(page)) {
      fail(`${displayPath(page)} is not linked from docs/README.md`);
    }
  }
  if (docsPages.length === 0) {
    fail('no documentation pages found under docs/ - refusing a vacuous pass');
  }
}

// 4. No internal planning references in reader-facing Markdown.
for (const [file, markdown] of markdownByPath) {
  const relativePath = displayPath(file);
  if (relativePath === 'AGENTS.md') {
    continue; // machine-local workspace instructions, not part of the repo
  }
  const lines = markdown.split(/\r?\n/);
  for (const [pattern, label] of PLANNING_PATTERNS) {
    for (const [index, line] of lines.entries()) {
      if (pattern.test(line)) {
        fail(`${relativePath}:${index + 1}: ${label} in reader-facing docs`);
      }
    }
  }
}

const docCount = markdownFiles.filter(
  (file) => dirname(file) === DOCS_DIR || dirname(file).startsWith(DOCS_DIR + sep),
).length;
if (problems > 0) {
  console.error(`\ncheck-docs: ${problems} problem(s) across ${markdownFiles.length} Markdown file(s).`);
  process.exit(1);
}
console.log(
  `check-docs: ok (${markdownFiles.length} Markdown files, ${linkCount} relative links, ${docCount} docs pages indexed)`,
);
