'use strict';

/**
 * duphunt core — pure duplicate-grouping + reporting. No fs, no hashing here.
 *
 * The CLI does the IO (walk the tree, stream-hash files); this module holds the
 * parts worth unit-testing: the size pre-filter (only files that share a size
 * with another need hashing), grouping hashed records into duplicate sets,
 * human byte formatting, and the report. Color is injected via a palette so the
 * module stays pure and the Node/Python builds render identically.
 */

/** Compare strings by Unicode code point (matches Python; JS's default sort is
 *  by UTF-16 code unit, which orders astral characters differently). */
function cmpCodePoint(a, b) {
  if (a === b) return 0;
  const aa = Array.from(a), bb = Array.from(b);
  const n = Math.min(aa.length, bb.length);
  for (let i = 0; i < n; i++) {
    const ca = aa[i].codePointAt(0), cb = bb[i].codePointAt(0);
    if (ca !== cb) return ca < cb ? -1 : 1;
  }
  return aa.length === bb.length ? 0 : aa.length < bb.length ? -1 : 1;
}

/**
 * From a list of {path, size}, return only the files that share their size with
 * at least one other file — i.e. the ones actually worth hashing. Files with a
 * unique size cannot have a duplicate, so they never need to be read.
 *
 * @param {Array<{path:string,size:number}>} files
 * @returns {Array<{path:string,size:number}>}
 */
function candidatesBySize(files) {
  const bySize = new Map();
  for (const f of files) {
    const arr = bySize.get(f.size);
    if (arr) arr.push(f);
    else bySize.set(f.size, [f]);
  }
  const out = [];
  for (const arr of bySize.values()) if (arr.length > 1) out.push(...arr);
  return out;
}

/**
 * Group hashed records into duplicate sets (same content hash, 2+ files).
 *
 * @param {Array<{path:string,size:number,hash:string}>} records
 * @returns {Array<{hash:string,size:number,count:number,wasted:number,paths:string[]}>}
 *          sorted by wasted bytes desc, then hash asc; paths sorted within each set.
 */
function duplicateSets(records) {
  const byHash = new Map();
  for (const r of records) {
    const e = byHash.get(r.hash);
    if (e) e.paths.push(r.path);
    else byHash.set(r.hash, { hash: r.hash, size: r.size, paths: [r.path] });
  }
  const sets = [];
  for (const e of byHash.values()) {
    if (e.paths.length > 1) {
      const paths = e.paths.slice().sort(cmpCodePoint);
      sets.push({ hash: e.hash, size: e.size, count: paths.length, wasted: e.size * (paths.length - 1), paths });
    }
  }
  sets.sort((a, b) => (b.wasted - a.wasted) || cmpCodePoint(a.hash, b.hash));
  return sets;
}

/** Headline counts for a list of duplicate sets. */
function summarize(sets) {
  let files = 0, wasted = 0;
  for (const s of sets) { files += s.count; wasted += s.wasted; }
  return { groups: sets.length, files, wasted };
}

/**
 * Format a byte count as a short human string (B/KB/MB/…). Rounds to one decimal
 * via integer tenths so the Node and Python builds produce identical strings
 * (`Number.toFixed` and Python's `format` round halves differently).
 */
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  let tenths = Math.floor(v * 10 + 0.5);
  if (tenths >= 10240 && i < units.length - 1) { tenths = 10; i++; } // carry: 1024.0 KB → 1.0 MB
  return `${Math.floor(tenths / 10)}.${tenths % 10} ${units[i]}`;
}

const _id = (s) => s;
const NO_PALETTE = { dim: _id, bold: _id, warn: _id };

/**
 * Render duplicate sets to a plain string.
 *
 * @param {Array} sets  output of duplicateSets
 * @param {{palette?:object}} [opts]
 * @returns {string}
 */
function renderReport(sets, opts = {}) {
  const p = { ...NO_PALETTE, ...(opts.palette || {}) };
  const s = summarize(sets);
  if (s.groups === 0) return p.dim('no duplicate files found');

  const lines = [p.bold(`${s.groups} duplicate group(s), ${s.files} files, ${formatBytes(s.wasted)} reclaimable`)];
  for (const set of sets) {
    lines.push('');
    lines.push('  ' + p.warn(`${formatBytes(set.size)} × ${set.count}`) + p.dim(`   ${formatBytes(set.wasted)} reclaimable`));
    for (const pth of set.paths) lines.push('    ' + pth);
  }
  return lines.join('\n');
}

module.exports = { cmpCodePoint, candidatesBySize, duplicateSets, summarize, formatBytes, renderReport };
