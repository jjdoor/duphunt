#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('../src/core.js');

const VERSION = require('../package.json').version;

// ----- tiny color helpers (no dep) -----
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const col = (c, s) => (useColor ? `\x1b[${c}m${s}\x1b[0m` : s);
const red = (s) => col('31', s), yellow = (s) => col('33', s);
const dim = (s) => col('2', s), bold = (s) => col('1', s);
const palette = { dim, bold, warn: yellow };

const HELP = `${bold('duphunt')} — find duplicate files by content, anywhere. Zero install, cross-platform.

${bold('Usage')}
  duphunt [path...]              Scan one or more dirs/files (default: current dir)

${bold('Options')}
  --json            Machine-readable output (groups + summary)
  --quiet           Print only the one-line summary
  --min-size <n>    Ignore files smaller than n bytes (default 1 — skips empties)
  --follow          Follow symlinks (default: skip them)
  --exit-code       Exit 1 if any duplicates are found (for CI gates)
  -h, --help        Show this help
  -v, --version     Show version

${bold('How')}  groups files by size, then SHA-256 hashes only the size-collisions.
${bold('Exit')}  0 ok · 1 duplicates found (with --exit-code) · 2 error
`;

function fail(msg) {
  process.stderr.write(red(`duphunt: ${msg}\n`));
  process.exit(2);
}

function hashFile(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(65536);
    let bytes;
    while ((bytes = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, bytes));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

// Recursively collect { path, size } for regular files, skipping symlinks unless
// `follow`. Each physical file/dir is visited at most once per scan (keyed on its
// real path) so overlapping/repeated roots and symlink aliases don't double-count
// or loop. Genuine hard links keep distinct real paths, so they still surface.
// Unreadable entries are skipped rather than aborting the whole scan.
function collect(entry, minSize, follow, out, seen) {
  let st;
  try { st = follow ? fs.statSync(entry) : fs.lstatSync(entry); }
  catch { return; }
  if (!follow && st.isSymbolicLink()) return;
  let real;
  try { real = fs.realpathSync(entry); }
  catch { return; }
  if (seen.has(real)) return;
  seen.add(real);
  if (st.isDirectory()) {
    let entries;
    try { entries = fs.readdirSync(entry, { withFileTypes: true }); }
    catch { return; }
    const base = entry.endsWith(path.sep) ? entry.slice(0, -1) : entry;
    for (const e of entries) collect(base + path.sep + e.name, minSize, follow, out, seen);
  } else if (st.isFile()) {
    if (st.size >= minSize) out.push({ path: entry, size: st.size });
  }
}

function main() {
  const argv = process.argv.slice(2);
  let json = false, quiet = false, follow = false, exitCode = false, minSize = 1;
  const paths = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { for (i++; i < argv.length; i++) paths.push(argv[i]); break; }
    else if (a === '-h' || a === '--help') { process.stdout.write(HELP); process.exit(0); }
    else if (a === '-v' || a === '--version') { process.stdout.write(VERSION + '\n'); process.exit(0); }
    else if (a === '--json') json = true;
    else if (a === '--quiet') quiet = true;
    else if (a === '--follow') follow = true;
    else if (a === '--exit-code') exitCode = true;
    else if (a === '--min-size') {
      const v = argv[++i];
      if (v === undefined || !/^\d+$/.test(v)) fail('--min-size needs a non-negative integer');
      minSize = Number(v);
    } else if (a.startsWith('-')) fail(`unknown option: ${a} (try --help)`);
    else paths.push(a);
  }
  if (paths.length === 0) paths.push('.');

  const files = [];
  const seen = new Set();
  for (const root of paths) {
    if (!fs.existsSync(root)) fail(`no such file or directory: ${root}`);
    collect(root, minSize, follow, files, seen);
  }

  const records = [];
  for (const f of core.candidatesBySize(files)) {
    try { records.push({ path: f.path, size: f.size, hash: hashFile(f.path) }); }
    catch { /* unreadable — skip */ }
  }

  const sets = core.duplicateSets(records);
  const s = core.summarize(sets);

  if (json) {
    process.stdout.write(JSON.stringify({ groups: sets, summary: s }, null, 2) + '\n');
  } else if (quiet) {
    process.stdout.write((s.groups === 0
      ? 'no duplicate files found'
      : `${s.groups} groups, ${s.files} files, ${core.formatBytes(s.wasted)} reclaimable`) + '\n');
  } else {
    process.stdout.write(core.renderReport(sets, { palette }) + '\n');
  }

  process.exit(exitCode && s.groups > 0 ? 1 : 0);
}

main();
