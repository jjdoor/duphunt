'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { candidatesBySize, duplicateSets, summarize, formatBytes, renderReport } = require('../src/core.js');

test('candidatesBySize keeps only files sharing a size', () => {
  const files = [
    { path: 'a', size: 10 }, { path: 'b', size: 10 },
    { path: 'c', size: 20 },
    { path: 'd', size: 30 }, { path: 'e', size: 30 },
  ];
  assert.deepEqual(candidatesBySize(files).map((f) => f.path).sort(), ['a', 'b', 'd', 'e']);
});

test('candidatesBySize: all-unique sizes → nothing to hash', () => {
  assert.deepEqual(candidatesBySize([{ path: 'a', size: 1 }, { path: 'b', size: 2 }]), []);
});

test('duplicateSets groups by hash, sorts by wasted desc', () => {
  const records = [
    { path: 'b.txt', size: 100, hash: 'aaa' },
    { path: 'a.txt', size: 100, hash: 'aaa' },
    { path: 'c.txt', size: 50, hash: 'bbb' }, // lone → not a duplicate
    { path: 'd.txt', size: 200, hash: 'ccc' },
    { path: 'e.txt', size: 200, hash: 'ccc' },
    { path: 'f.txt', size: 200, hash: 'ccc' },
  ];
  const sets = duplicateSets(records);
  assert.equal(sets.length, 2);
  assert.deepEqual(sets[0], { hash: 'ccc', size: 200, count: 3, wasted: 400, paths: ['d.txt', 'e.txt', 'f.txt'] });
  assert.deepEqual(sets[1], { hash: 'aaa', size: 100, count: 2, wasted: 100, paths: ['a.txt', 'b.txt'] });
});

test('duplicateSets: no duplicates → empty', () => {
  assert.deepEqual(duplicateSets([{ path: 'a', size: 1, hash: 'x' }, { path: 'b', size: 1, hash: 'y' }]), []);
});

test('duplicateSets sorts paths by Unicode code point (matches Python)', () => {
  const bmp = '￿', astral = String.fromCodePoint(0x10000);
  const sets = duplicateSets([
    { path: astral, size: 5, hash: 'h' },
    { path: bmp, size: 5, hash: 'h' },
  ]);
  assert.deepEqual(sets[0].paths, [bmp, astral]); // U+FFFF before U+10000
});

test('summarize totals groups, files, wasted', () => {
  const sets = duplicateSets([
    { path: 'a', size: 100, hash: 'x' }, { path: 'b', size: 100, hash: 'x' },
    { path: 'c', size: 200, hash: 'y' }, { path: 'd', size: 200, hash: 'y' }, { path: 'e', size: 200, hash: 'y' },
  ]);
  assert.deepEqual(summarize(sets), { groups: 2, files: 5, wasted: 500 });
});

test('formatBytes: units and one-decimal rounding (integer-tenths, matches Python)', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(2359296), '2.3 MB'); // 2.25 MB rounds half-up to 2.3
  assert.equal(formatBytes(1048576), '1.0 MB');
  assert.equal(formatBytes(1073741824), '1.0 GB');
});

test('formatBytes carries to the next unit when rounding hits 1024.0', () => {
  assert.equal(formatBytes(1048535), '1.0 MB'); // 1023.96 KB rounds up — carries to MB, not "1024.0 KB"
});

test('renderReport: no duplicates', () => {
  assert.equal(renderReport([]), 'no duplicate files found');
});

test('renderReport: header, groups, paths', () => {
  const sets = duplicateSets([
    { path: 'x/a.bin', size: 2048, hash: 'h1' }, { path: 'y/b.bin', size: 2048, hash: 'h1' },
  ]);
  const out = renderReport(sets);
  assert.match(out, /1 duplicate group\(s\), 2 files, 2\.0 KB reclaimable/);
  assert.match(out, /2\.0 KB × 2/);
  assert.match(out, /x\/a\.bin/);
  assert.match(out, /y\/b\.bin/);
});
