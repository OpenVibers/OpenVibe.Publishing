'use strict';
/** Package shape: every subpath export loads alone, the root is lazy, no server code needs a browser. */
const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');
const pkg = require('../package.json');
const { suite } = require('./helpers/db');

const { test, run } = suite();
const ROOT = path.join(__dirname, '..');
// Modules only: a stylesheet or a browser script (./blocks.css, ./blocks-audio.js) is a file to serve, not code to load (test/blocks-css.test.js).
const SUBPATHS = Object.keys(pkg.exports).filter((k) => k !== '.' && k !== './package.json' && !k.endsWith('.css') && k !== './blocks-audio.js');   // the browser's player

test('every subpath export resolves to an existing module', () => {
    assert.deepStrictEqual(SUBPATHS.map((s) => s.slice(2)).sort(),
        ['ai', 'authorship', 'blocks', 'citations', 'discussion', 'index-hooks', 'ingest', 'layout', 'marks', 'media', 'publication', 'revisions', 'schedule', 'search-feed', 'search-relay', 'seo', 'ssr', 'taxonomy']);
    for (const s of SUBPATHS) assert.ok(require(`openvibe-publishing/${s.slice(2)}`), s);
});

test('each module loads alone in a fresh process, without loading a database driver or the SDK', () => {
    for (const s of SUBPATHS) {
        const code = `const Module = require('module'); const orig = Module._load;
            const banned = ['better-sqlite3', 'pg', '@electric-sql/pglite', 'openvibe-sdk/db'];
            Module._load = function (req, ...rest) { if (banned.includes(req)) throw new Error('loaded ' + req); return orig.call(this, req, ...rest); };
            require('openvibe-publishing/${s.slice(2)}'); console.log('ok');`;
        const r = spawnSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8' });
        assert.strictEqual(r.status, 0, `${s}: ${r.stderr}`);
    }
});

test('the root export is lazy and exposes every module', () => {
    const r = spawnSync(process.execPath, ['-e', `const p = require('openvibe-publishing');
        const before = Object.keys(require.cache).filter((f) => f.includes('/lib/')).length;
        const names = Object.keys(p); p.seo.evaluate; const after = Object.keys(require.cache).filter((f) => f.includes('/lib/')).length;
        console.log(JSON.stringify({ names, before, after, v: p.version }));`], { cwd: ROOT, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.before, 0);
    assert.ok(out.after > 0);
    assert.strictEqual(out.v, pkg.version);
    assert.deepStrictEqual(out.names.sort(), ['PublishingError', 'ai', 'authorship', 'blocks', 'citations', 'discussion', 'indexHooks', 'ingest', 'layout', 'marks', 'media', 'publication', 'revisions', 'schedule', 'schema', 'searchFeed', 'searchRelay', 'seo', 'ssr', 'taxonomy', 'version']);
});

test('the package owns no runtime: no listen(), no database of its own, no env config in lib/', () => {
    const fs = require('fs');
    for (const f of fs.readdirSync(path.join(ROOT, 'lib'))) {
        const src = fs.readFileSync(path.join(ROOT, 'lib', f), 'utf8');
        assert.doesNotMatch(src, /\.listen\(|new Database\(|createDb\(|process\.env|require\('(better-sqlite3|pg|@electric-sql\/pglite)'\)/, `${f} must take the consumer's handle, not open its own`);
    }
});

test('better-sqlite3 is gone from the package; openvibe-sdk is a peer (one copy of the data layer per service)', () => {
    for (const k of ['dependencies', 'peerDependencies', 'devDependencies', 'optionalDependencies']) assert.ok(!(pkg[k] || {})['better-sqlite3'], k);
    assert.strictEqual(pkg.peerDependencies['openvibe-sdk'], '>=0.15.0');
    // A release tag's tarball (the pin bot moves the version; any tag is fine, a branch or file: link is not).
    // A release pin: GitHub's archive, or our forge's (git.openvibe.codes, which the pin bot writes since 2026-11).
    assert.match(pkg.devDependencies['openvibe-sdk'], /^https:\/\/(codeload\.github\.com\/OpenVibers\/OpenVibe\.SDK\/tar\.gz\/refs\/tags\/v\d+\.\d+\.\d+|git\.openvibe\.codes\/api\/v1\/repos\/openvibers\/openvibe\.sdk\/archive\/v\d+\.\d+\.\d+\.tar\.gz)$/);
    assert.ok(!(pkg.dependencies || {})['openvibe-sdk']);
});

run();
