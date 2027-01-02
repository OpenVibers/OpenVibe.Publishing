'use strict';
/**
 * Every post stays as it was. test/fixtures/blocks-corpus.json holds every body the block tests and the README
 * used on 1.20.0 (recorded from the suite itself), with a short hash of what parse, validate, render (with a host
 * that knows everything, and with none), toText, serialize and mediaIds gave then. The block registry (1.21) must
 * give the same bytes for each of them.
 *
 *   BLOCKS_CORPUS_WRITE=1 node test/blocks-corpus.test.js   writes the hashes again (only on purpose, from a release)
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const blocks = require('../lib/blocks');

const FILE = path.join(__dirname, 'fixtures', 'blocks-corpus.json');
const corpus = JSON.parse(fs.readFileSync(FILE, 'utf8'));

// A host that answers every question, the same way each time.
const gone = (id) => typeof id !== 'string' || /0{20}2$/.test(id) || id.endsWith('Z');
const HOST = Object.freeze({
    media: (id) => (gone(id) ? { broken: true } : { width: 1600, height: 900, alt: 'alt of ' + id, caption: id.endsWith('B') ? 'A caption' : null,
        credit: id.endsWith('A') ? { kind: 'ai', model: 'FLUX.1' } : { kind: 'source', author: 'Jane', authorUrl: 'https://example.org/jane', licence: 'CC BY 4.0' } }),
    urlFor: (id) => 'https://openvibe.media/o/' + id,
    person: (subject) => ({ name: 'Person ' + String(subject).slice(-4), url: 'https://openvibe.network/u/' + subject }),
    patchNotes: (from, to) => [{ site: 'Live', commits: [{ sha: 'abc1234', url: 'https://example.org/c/abc1234', title: 'A change ' + from + ' ' + to }] }],
    reactions: { 'blueprint-rework': { up: 3, down: 1 } },
    reactionAction: '/react', csrf: 'tok', signedIn: true, loginUrl: '/auth/login', path: '/p',
    chatSubject: (row, index) => (index === 0 ? 'usr_01J8ZQ4X3M000000000000000D' : null),
    chatPublicArchive: () => true,
    file: (id, attrs) => '<x-file id="' + id + '">' + JSON.stringify(attrs) + '</x-file>',
    chart: (attrs) => '<x-chart>' + JSON.stringify(attrs) + '</x-chart>',
    fileView: (id) => ({ v: 1, kind: 'table', name: 'sheet-' + String(id).slice(-3) + '.csv', bytes: 2048, facts: [{ label: 'Rows', value: '12' }], text: 'words of ' + id }),
    number: (id, expression) => (String(expression).startsWith('sum') ? 1234.5 : 42),
});
/** A short hash of what fn gave, or of the kind of error it threw (a tree a test broke on purpose throws a TypeError). */
const hash = (fn) => {
    let v;
    try { v = fn(); } catch (err) { v = 'throws ' + err.name; }
    return crypto.createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex').slice(0, 16);
};
function outputs(item) {
    const tree = () => (item.md !== undefined ? blocks.parse(item.md) : JSON.parse(JSON.stringify(item.tree)));
    return {
        parse: hash(tree),
        validate: hash(() => blocks.validate(tree())),
        host: hash(() => blocks.render(tree(), HOST)),
        bare: hash(() => blocks.render(tree())),
        text: hash(() => blocks.toText(tree(), HOST)),
        textBare: hash(() => blocks.toText(tree())),
        serialize: hash(() => blocks.serialize(tree())),
        mediaIds: hash(() => blocks.mediaIds(tree())),
    };
}

if (process.env.BLOCKS_CORPUS_WRITE) {
    const out = corpus.map((item) => ({ ...(item.md !== undefined ? { md: item.md } : { tree: item.tree }), was: outputs(item) }));
    fs.writeFileSync(FILE, '[\n' + out.map((o) => JSON.stringify(o)).join(',\n') + '\n]\n');
    console.log('wrote ' + out.length + ' bodies');
} else {
    test('the corpus holds the bodies of the block tests and the README', () => {
        assert.ok(corpus.length >= 140, corpus.length + ' bodies');
        for (const name of ['hero', 'section', 'figure', 'chat', 'stats', 'cards', 'marks', 'file', 'files', 'chart', 'audio', 'quote', 'timeline', 'infobox', 'gallery', 'embed']) {
            assert.ok(corpus.some((item) => item.md !== undefined && item.md.includes(':::' + name)), name);
        }
    });
    test('every body comes out byte for byte as it did on 1.20.0', () => {
        const changed = [];
        corpus.forEach((item, i) => {
            const now = outputs(item);
            for (const key of Object.keys(item.was)) if (now[key] !== item.was[key]) changed.push('#' + i + ' ' + key + ': ' + String(item.md || '').slice(0, 60).replace(/\n/g, '⏎'));
        });
        assert.deepStrictEqual(changed, []);
    });
}
