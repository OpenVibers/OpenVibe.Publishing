'use strict';
// Plan-relay-log-1219 piece 5: a chat block's speakers link to their public chat log page on OpenVibe.Chat only when
// the destination is safe: relayed speakers on the archive's supported platforms (RS, Kick, Twitch, YouTube) keep
// ?platform=<platform>; a native OpenVibe speaker links only by a verified stable subject ([usr_...]) and never by a
// display name that can collide or go stale; guests, deleted accounts, Discord/untyped labels with no verified subject
// and unknown tags render plain. Names stay escaped text and URLs are encoded; events have no speaker link and toText
// keeps plain names.
const assert = require('assert');
const blocks = require('../lib/blocks');

const SUBJECT = 'usr_01J8ZQ4X3M000000000000000D';
const md = [
    ':::chat{title="Twelve minutes"}',
    '2GPSupreme (RS) · 9:46 pm: I had an agent analyzed it',
    '[RS] anon35005809 · 9:57 pm: hi',
    `Maticus (OV) [${SUBJECT}] · 9:56 pm: hello`,
    'Unverified (OV) · 9:55 pm: no stable subject',
    `Untyped [${SUBJECT}] · 9:54 pm: verified untyped speaker`,
    'Ana · 10:45: untyped plain',
    `Discord (Discord) [${SUBJECT}] · Dec 10: discord stays plain`,
    'Someone (Myspace) · 1:00 am: unknown tag',
    'guest · 1:00 am: guest stays plain',
    `deleted account [${SUBJECT}] · 1:01 am: deleted stays plain`,
    'loulz (Kick) · Dec 10: kick',
    'tw (Twitch) · Dec 10: twitch',
    'yt (YouTube) · Dec 10: youtube',
    '!! 9:56 pm: Banned from the channel',
    ':::',
].join('\n');
const tree = blocks.parse(md);
assert.deepStrictEqual(blocks.validate(tree).errors, []);
const html = blocks.render(tree);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const href = (name) => (new RegExp(`<a class="ov-chat-who" href="([^"]+)">${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</a>`).exec(html) || [])[1];
const plain = (name) => html.includes(`<span class="ov-chat-who">${esc(name)}</span>`);

assert.strictEqual(href('2GPSupreme'), 'https://openvibe.chat/logs/u/2GPSupreme?platform=rs');
assert.strictEqual(href('anon35005809'), 'https://openvibe.chat/logs/u/anon35005809?platform=rs');
assert.strictEqual(href('loulz'), 'https://openvibe.chat/logs/u/loulz?platform=kick');
assert.strictEqual(href('tw'), 'https://openvibe.chat/logs/u/tw?platform=twitch');
assert.strictEqual(href('yt'), 'https://openvibe.chat/logs/u/yt?platform=youtube');

// Native and untyped authors link by verified stable subject, never by their display name.
assert.strictEqual(href('Maticus'), `https://openvibe.chat/logs/u/${SUBJECT}`);
assert.strictEqual(href('Untyped'), `https://openvibe.chat/logs/u/${SUBJECT}`);
assert.ok(!/logs\/u\/Maticus/.test(html), 'a native name is never guessed into a person page');
for (const name of ['Unverified', 'Ana', 'Discord', 'Someone (Myspace)', 'guest', 'deleted account']) {
    assert.strictEqual(href(name), undefined, `${name} has no archive link`);
    assert.ok(plain(name), `${name} renders as plain text`);
}
assert.strictEqual((html.match(/class="ov-chat-who"/g) || []).length, 13, 'every speaker renders once; the event has none');
assert.ok(!/ov-chat-who/.test(html.split('ov-chat-event')[1].split('</li>')[0]), 'an event has no speaker link');

// Names are text, never markup, and special characters are encoded into the URL; a verified subject still links safely.
const tricky = blocks.render(blocks.parse(`:::chat\n" onmouseover="alert(1) · 1:00 am: hi\n[RS] <img src=x> · now: hi\n" onmouseover="alert(1) (OV) [${SUBJECT}] · now: hi\n:::`));
assert.ok(!/<img/.test(tricky) && !/" onmouseover=/.test(tricky), 'the name never closes an attribute');
assert.ok(tricky.includes('<span class="ov-chat-who">' + esc('" onmouseover="alert(1)') + '</span>'), 'an untyped name stays plain and escaped');
assert.match(tricky, /href="https:\/\/openvibe\.chat\/logs\/u\/%3Cimg%20src%3Dx%3E\?platform=rs"/);
assert.ok(tricky.includes(`<a class="ov-chat-who" href="https://openvibe.chat/logs/u/usr_01J8ZQ4X3M000000000000000D">${esc('" onmouseover="alert(1)')}</a>`));
assert.match(tricky, />&lt;img src=x&gt;<\/a>/);

// Feeds and search keep plain names (no hidden subject markers, no archive URLs).
const text = blocks.toText(tree);
assert.match(text, /^2GPSupreme \(RS\) · 9:46 pm: I had an agent analyzed it$/m);
assert.match(text, /^Maticus \(OV\) · 9:56 pm: hello$/m);
assert.match(text, /^Untyped · 9:54 pm: verified untyped speaker$/m);
assert.ok(!text.includes('openvibe.chat'), 'toText never adds links');
assert.ok(!text.includes(SUBJECT), 'stable subject markers stay out of reader text');

// A speaker with no platform and no verified subject stays plain, not guessed by display name; validation is unchanged.
const plainAna = blocks.render(blocks.parse(':::chat\nAna · 10:45: hello\n:::'));
assert.ok(plainAna.includes('<span class="ov-chat-who">Ana</span>'));
assert.strictEqual(blocks.validate(blocks.parse(':::chat\n · 9:45 pm: missing speaker\n:::')).ok, false);

// The link has a quiet rule in blocks.css: accent colour inherited from .ov-chat-who, underline on hover/focus only.
const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'blocks.css'), 'utf8');
assert.match(css, /\.ov-chat-who \{[^}]*color: var\(--accent, #3b82f6\);[^}]*text-decoration: none;/);
assert.match(css, /a\.ov-chat-who:hover, a\.ov-chat-who:focus-visible \{[^}]*text-decoration: underline;/);
console.log('chat-log-links: explicit relay filters kept, native links use verified stable subjects, unresolved/guest/deleted/Discord labels plain, safe escaping, plain text');
