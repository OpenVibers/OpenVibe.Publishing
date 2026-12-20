'use strict';
// Plan-relay-log-1219 piece 5: a chat block's speaker name links to that person's public chat log page on
// OpenVibe.Chat. Relayed speakers on the archive's platforms (RS, Kick, Twitch, YouTube) are narrowed with
// ?platform=<platform> like Chat's own author links; OpenVibe accounts, Discord and unknown tags link to the plain
// person page. Names stay escaped text and URLs are encoded; events have no speaker link and toText keeps plain names.
const assert = require('assert');
const blocks = require('../lib/blocks');

const md = [
    ':::chat{title="Twelve minutes"}',
    '2GPSupreme (RS) · 9:46 pm: I had an agent analyzed it',
    '[RS] anon35005809 · 9:57 pm: hi',
    'Maticus (OV) · 9:56 pm: hello',
    'loulz (Kick) · Dec 10: kick',
    'tw (Twitch) · Dec 10: twitch',
    'yt (YouTube) · Dec 10: youtube',
    'Discord (Discord) · Dec 10: discord',
    'Someone (Myspace) · 1:00 am: unknown tag',
    '!! 9:56 pm: Banned from the channel',
    ':::',
].join('\n');
const tree = blocks.parse(md);
assert.deepStrictEqual(blocks.validate(tree).errors, []);
const html = blocks.render(tree);

const href = (name) => (new RegExp(`<a class="ov-chat-who" href="([^"]+)">${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</a>`).exec(html) || [])[1];
assert.strictEqual(href('2GPSupreme'), 'https://openvibe.chat/logs/u/2GPSupreme?platform=rs');
assert.strictEqual(href('anon35005809'), 'https://openvibe.chat/logs/u/anon35005809?platform=rs');
assert.strictEqual(href('Maticus'), 'https://openvibe.chat/logs/u/Maticus', 'OpenVibe account');
assert.strictEqual(href('loulz'), 'https://openvibe.chat/logs/u/loulz?platform=kick');
assert.strictEqual(href('tw'), 'https://openvibe.chat/logs/u/tw?platform=twitch');
assert.strictEqual(href('yt'), 'https://openvibe.chat/logs/u/yt?platform=youtube');
assert.strictEqual(href('Discord'), 'https://openvibe.chat/logs/u/Discord', 'Discord is not a public archive relay platform');
assert.strictEqual(href('Someone (Myspace)'), 'https://openvibe.chat/logs/u/Someone%20(Myspace)', 'unknown tag: no platform filter');
assert.strictEqual((html.match(/class="ov-chat-who"/g) || []).length, 8, 'each chat speaker links once; the event has none');
assert.ok(!/ov-chat-who/.test(html.split('ov-chat-event')[1].split('</li>')[0]), 'an event has no speaker link');

// Names are text, never markup, and special characters are encoded into the URL.
const tricky = blocks.render(blocks.parse(':::chat\n" onmouseover="alert(1) · 1:00 am: hi\n[RS] <img src=x> · now: hi\n:::'));
assert.ok(!/<img/.test(tricky) && !/" onmouseover=/.test(tricky), 'the name never closes an attribute');
assert.match(tricky, /href="https:\/\/openvibe\.chat\/logs\/u\/%22%20onmouseover%3D%22alert\(1\)"/);
assert.match(tricky, /href="https:\/\/openvibe\.chat\/logs\/u\/%3Cimg%20src%3Dx%3E\?platform=rs"/);
assert.match(tricky, />&lt;img src=x&gt;<\/a>/);

// Feeds and search keep plain names, not the archive URL.
const text = blocks.toText(tree);
assert.match(text, /^2GPSupreme \(RS\) · 9:46 pm: I had an agent analyzed it$/m);
assert.ok(!text.includes('openvibe.chat'), 'toText never adds links');

// A speaker with no platform still links; events and missing-speaker refusal are unchanged.
assert.ok(blocks.render(blocks.parse(':::chat\nAna · 10:45: hello\n:::')).includes('<a class="ov-chat-who" href="https://openvibe.chat/logs/u/Ana">Ana</a>'));
assert.strictEqual(blocks.validate(blocks.parse(':::chat\n · 9:45 pm: missing speaker\n:::')).ok, false);

// The link has a quiet rule in blocks.css: accent colour inherited from .ov-chat-who, underline on hover/focus only.
const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'blocks.css'), 'utf8');
assert.match(css, /\.ov-chat-who \{[^}]*color: var\(--accent, #3b82f6\);[^}]*text-decoration: none;/);
assert.match(css, /\.ov-chat-who:hover, \.ov-chat-who:focus-visible \{[^}]*text-decoration: underline;/);
console.log('chat-log-links: speaker names link to OpenVibe.Chat person pages with relay filters, safe escaping, plain text');
