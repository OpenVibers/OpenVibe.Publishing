'use strict';
// Plan-relay-log-1219 piece 5: a chat block's speakers link to their public chat log page on OpenVibe.Chat only when
// the destination is safe. Explicit relayed speakers on the archive's supported platforms (RS, Kick, Twitch, YouTube)
// keep ?platform=<platform>. A native speaker links only when the caller supplies its verified archive row
// (`chatAuthor(row)` → account with a stable usr_ subject), never by a marker or display name in editable Markdown.
// Guests, deleted accounts, Discord/unknown-platform speakers and unresolved labels stay plain. No identity hint is
// ever written into the block or survives serialization, toText, feeds, JSON or search text.
const assert = require('assert');
const blocks = require('../lib/blocks');

const SUBJECT = 'usr_01J8ZQ4X3M000000000000000D';
const md = [
    ':::chat{title="Twelve minutes"}',
    '2GPSupreme (RS) · 9:46 pm: I had an agent analyzed it',
    '[RS] anon35005809 · 9:57 pm: hi',
    'Maticus (OV) · 9:56 pm: hello',
    'Unverified (OV) · 9:55 pm: no archive row',
    'Untyped · 9:54 pm: verified untyped speaker',
    'Ana · 10:45: untyped plain',
    'Discord (Discord) · Dec 10: discord stays plain',
    'Someone (Myspace) · 1:00 am: unknown tag',
    'guest · 1:00 am: guest stays plain',
    'deleted account · 1:01 am: deleted stays plain',
    'loulz (Kick) · Dec 10: kick',
    'tw (Twitch) · Dec 10: twitch',
    'yt (YouTube) · Dec 10: youtube',
    '!! 9:56 pm: Banned from the channel',
    ':::',
].join('\n');
const tree = blocks.parse(md);
assert.deepStrictEqual(blocks.validate(tree).errors, []);
const archive = new Map([
    ['Maticus|9:56 pm|hello', { author: { kind: 'account', name: 'Maticus', subjectId: SUBJECT } }],
    ['Unverified|9:55 pm|no archive row', { author: { kind: 'anon', name: 'guest' } }],
    ['Untyped|9:54 pm|verified untyped speaker', { kind: 'account', subjectId: SUBJECT }],
    ['Discord|Dec 10|discord stays plain', { kind: 'account', subjectId: SUBJECT }],
    ['Someone (Myspace)|1:00 am|unknown tag', { kind: 'account', subjectId: SUBJECT }],
    ['guest|1:00 am|guest stays plain', { kind: 'account', subjectId: SUBJECT }],
    ['deleted account|1:01 am|deleted stays plain', { kind: 'deleted', subjectId: SUBJECT }],
]);
const looked = [];
const chatAuthor = (row) => { looked.push(row); return archive.get(`${row.who}|${row.when}|${row.text}`) || null; };
const html = blocks.render(tree, { chatAuthor });
assert.ok(looked.some((r) => r.who === 'Maticus' && r.platform === 'ov' && r.text === 'hello'), 'the archive lookup receives the parsed row');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const href = (name) => (new RegExp(`<a class="ov-chat-who" href="([^"]+)">${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</a>`).exec(html) || [])[1];
const plain = (name) => html.includes(`<span class="ov-chat-who">${esc(name)}</span>`);

// Explicit supported relay filters are preserved for all four relay platforms.
assert.strictEqual(href('2GPSupreme'), 'https://openvibe.chat/logs/u/2GPSupreme?platform=rs');
assert.strictEqual(href('anon35005809'), 'https://openvibe.chat/logs/u/anon35005809?platform=rs');
assert.strictEqual(href('loulz'), 'https://openvibe.chat/logs/u/loulz?platform=kick');
assert.strictEqual(href('tw'), 'https://openvibe.chat/logs/u/tw?platform=twitch');
assert.strictEqual(href('yt'), 'https://openvibe.chat/logs/u/yt?platform=youtube');

// Native/untyped authors link by the archive row's stable subject; a marker or name in Markdown never links.
assert.strictEqual(href('Maticus'), `https://openvibe.chat/logs/u/${SUBJECT}`);
assert.strictEqual(href('Untyped'), `https://openvibe.chat/logs/u/${SUBJECT}`);
assert.ok(!/logs\/u\/Maticus/.test(html), 'a native name is never guessed into a person page');
for (const name of ['Unverified', 'Ana', 'Discord', 'Someone (Myspace)', 'guest', 'deleted account']) {
    assert.strictEqual(href(name), undefined, `${name} has no archive link`);
    assert.ok(plain(name), `${name} renders as plain text`);
}
assert.strictEqual((html.match(/class="ov-chat-who"/g) || []).length, 13, 'every speaker renders once; the event has none');
assert.ok(!/ov-chat-who/.test(html.split('ov-chat-event')[1].split('</li>')[0]), 'an event has no speaker link');

// No inline marker may open a native archive page; markers are not a supported author syntax.
const marked = blocks.render(blocks.parse(`:::chat\nMaticus (OV) [${SUBJECT}] · 9:56 pm: hello\n:::`), {});
assert.ok(!marked.includes('/logs/u/'), 'an inline marker cannot create a native link');
const noLookup = blocks.render(blocks.parse(md), {});
assert.ok(!/href="[^"]*\/logs\/u\/[^"]*"/.test(noLookup.split('Maticus')[1].split('</li>')[0]), 'without a verified archive row a native speaker is plain');
assert.ok(noLookup.includes('<span class="ov-chat-who">Maticus (OV)</span>') || noLookup.includes('<span class="ov-chat-who">Maticus</span>'), 'native name stays plain without lookup');

// Identity hints are never generated into the source, toText, serialization, JSON or search text.
const serialized = blocks.serialize(tree);
assert.strictEqual(serialized, md + '\n', 'parse → serialize round-trips without adding identity hints');
assert.ok(!serialized.includes(SUBJECT) && !serialized.includes('usr_01J8ZQ4X3M'), 'no subject marker survives serialization');
const text = blocks.toText(tree);
assert.match(text, /^2GPSupreme \(RS\) · 9:46 pm: I had an agent analyzed it$/m);
assert.match(text, /^Maticus \(OV\) · 9:56 pm: hello$/m);
assert.ok(!text.includes('openvibe.chat'), 'toText never adds links');
assert.ok(!text.includes(SUBJECT), 'stable subjects stay out of reader/search text');
const json = JSON.stringify(tree);
assert.ok(!json.includes(SUBJECT), 'the block JSON carries no identity hint');

// Names are text, never markup, and special characters are encoded into the URL.
const tricky = blocks.render(blocks.parse(':::chat\n" onmouseover="alert(1) · 1:00 am: hi\n[RS] <img src=x> · now: hi\n:::'), {});
assert.ok(!/<img/.test(tricky) && !/" onmouseover=/.test(tricky), 'the name never closes an attribute');
assert.ok(tricky.includes('<span class="ov-chat-who">' + esc('" onmouseover="alert(1)') + '</span>'), 'an untyped name stays plain and escaped');
assert.match(tricky, /href="https:\/\/openvibe\.chat\/logs\/u\/%3Cimg%20src%3Dx%3E\?platform=rs"/);
assert.match(tricky, />&lt;img src=x&gt;<\/a>/);

// Validation is unchanged.
assert.strictEqual(blocks.validate(blocks.parse(':::chat\n · 9:45 pm: missing speaker\n:::')).ok, false);

// A speaker with no platform and no verified archive row stays plain; quiet link CSS underlines links only.
const plainAna = blocks.render(blocks.parse(':::chat\nAna · 10:45: hello\n:::'));
assert.ok(plainAna.includes('<span class="ov-chat-who">Ana</span>'));
const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'blocks.css'), 'utf8');
assert.match(css, /\.ov-chat-who \{[^}]*color: var\(--accent, #3b82f6\);[^}]*text-decoration: none;/);
assert.match(css, /a\.ov-chat-who:hover, a\.ov-chat-who:focus-visible \{[^}]*text-decoration: underline;/);
console.log('chat-log-links: explicit relay filters kept, native links use verified archive subject rows (never Markdown markers), unresolved/guest/deleted/Discord/unknown labels plain, no identity hints in source/JSON/text');
