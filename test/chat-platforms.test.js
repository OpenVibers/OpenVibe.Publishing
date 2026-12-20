'use strict';
// Chat lines name where they were said (1.12.0; the owner, 12-18: "add RS icon relay badge … add OV badge … add Kick
// badge"): `Who (RS) · when` or the relay's own `[RS] Who · when` draws a chip; an unknown tag stays in the name.
const assert = require('assert');
const blocks = require('../lib/blocks');

const src = [
    ':::chat{title="Twelve minutes"}',
    '2GPSupreme (RS) · 9:46 pm: I had an agent analyzed it',
    '[RS] anon35005809 · 9:57 pm: such a loser',
    'Maticus (OV) · 9:56 pm: you don’t just do it here',
    'loulz (Kick) · Dec 10: scrape kick dot com',
    'Someone (Myspace) · 1:00 am: hi',
    '!! 9:56 pm: Banned from the channel',
    ':::',
].join('\n');
const html = blocks.render(blocks.parse(src));
// 1.12.1: the chip holds the platform's mark when openvibe-shared is installed, its label otherwise (either way the label is in it)
const chip = (p, label) => `<span class="ov-chat-from ov-chat-from-${p}(?: ov-chat-from-icon)?" title="[^"]+">(?:<svg[\\s\\S]*?<\\/svg><span class="ov-sr">)?${label}(?:<\\/span>)?<\\/span>`;
assert.match(html, new RegExp(chip('rs', 'RS') + '<b class="ov-chat-who">2GPSupreme<\\/b>'));
assert.match(html, new RegExp(chip('rs', 'RS') + '<b class="ov-chat-who">anon35005809<\\/b>'), 'the relay prefix form');
assert.match(html, new RegExp(chip('ov', 'OV') + '<b class="ov-chat-who">Maticus</b>')), 'an OpenVibe display label alone does not link (verified subject required)';
assert.match(html, new RegExp(chip('kick', 'Kick') + '<b class="ov-chat-who">loulz<\\/b>'));
assert.match(html, /<b class="ov-chat-who">Someone \(Myspace\)<\/b>/, 'an unknown tag is part of the name');
// plan-relay-log-1219 item 5 guards: untagged single-token names link; relay platforms and spaced names do not.
const linked = blocks.render(blocks.parse(':::chat\nplainname · 1:00 am: hi\nMary Jane · 1:01 am: hey\n:::'));
assert.ok(!linked.includes('ov-chat-who-link') && !linked.includes('/logs/u/plainname'), 'unverified display labels stay plain');
assert.ok(!/logs\/u\/Mary/.test(linked), 'a spaced display name does not link');
assert.ok(!/logs\/u\/2GPSupreme/.test(html) && !/logs\/u\/loulz/.test(html), 'relay speakers do not link to an OpenVibe log page');
assert.strictEqual((html.match(/class="ov-chat-from /g) || []).length, 4);
assert.ok(!/ov-chat-from/.test(html.split('ov-chat-event')[1].split('</li>')[0]), 'an event has no chip');
// Review FIX #421: a speaker links only on a verified immutable subject token
// ([usr_...] Who / Who (usr_...)) resolved by the host's person(subject); display
// labels, guests and relay speakers stay plain. Dot-only and malformed-Unicode
// labels stay plain and never throw.
const USR = 'usr_' + 'A'.repeat(26);
const USR2 = 'usr_' + 'B'.repeat(26);
const person = (s) => (s === USR ? { name: 'Maticus', url: 'https://openvibe.chat/logs/u/Maticus' }
    : s === USR2 ? { name: 'plainname', url: 'https://openvibe.chat/logs/u/plainname' } : null);
const verified = blocks.render(blocks.parse([
    ':::chat',
    '[OV] Maticus (' + USR + ') · 9:56 pm: linked on verified subject',
    '[' + USR2 + '] plainname · 1:00 am: lead subject form',
    'guessed · 1:01 am: no subject, plain',
    '[' + USR + '] . · 1:03 am: dot-only label stays plain even with a subject',
    ':::',
].join('\n')), { person });
assert.ok(verified.includes('<a class="ov-chat-who-link" href="https://openvibe.chat/logs/u/Maticus">Maticus</a>'), 'verified subject + resolver links');
assert.ok(verified.includes('<a class="ov-chat-who-link" href="https://openvibe.chat/logs/u/plainname">plainname</a>'), 'lead subject form links');
assert.ok(!/logs\/u\/guessed/.test(verified), 'no subject, no link');
assert.strictEqual((verified.match(/ov-chat-who-link/g) || []).length, 2, 'exactly the two verified subjects link; dot-only never does');
const unresolved = blocks.render(blocks.parse(':::chat\n[OV] Maticus (' + USR + ') · 9:56 pm: hi\n:::'));
assert.ok(!unresolved.includes('ov-chat-who-link'), 'subject without a resolver stays plain');
const relaySubj = blocks.render(blocks.parse(':::chat\n[RS] anon (' + USR + ') · 9:56 pm: relay stays plain\n:::'), { person });
assert.ok(!relaySubj.includes('ov-chat-who-link'), 'relay speakers never link to an OpenVibe log page');
const malformedSrc = ':::chat\n[' + USR + '] Bad\ud800Name · 1:00 am: malformed unicode\n:::';
assert.doesNotThrow(() => blocks.render(blocks.parse(malformedSrc), { person }), 'malformed Unicode must not throw during rendering');
const malformed = blocks.render(blocks.parse(malformedSrc), { person });
assert.ok(!malformed.includes('ov-chat-who-link'), 'malformed-Unicode label stays unlinked');
assert.ok(malformed.includes('ov-chat'), 'the page renders despite the malformed label');
const asText = blocks.toText(blocks.parse(':::chat\n[OV] Maticus (' + USR + ') · 9:56 pm: kept in text\n:::'));
assert.ok(asText.includes('[' + USR + '] Maticus (OV) · 9:56 pm'), 'text feeds keep the verified subject: ' + asText);

const text = blocks.toText(blocks.parse(src));
assert.match(text, /2GPSupreme \(RS\) · 9:46 pm: I had an agent analyzed it/, 'feeds and search keep the platform');
const evil = blocks.render(blocks.parse(':::chat\n[RS] <img src=x> · now: hi\n:::'));
assert.ok(!/<img/.test(evil), 'names are escaped');
const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'blocks.css'), 'utf8');
Object.keys(blocks.CHAT_PLATFORMS).forEach((p) => assert.ok(css.includes(`.ov-chat-from-${p} {`), `a rule for ${p}`));
console.log('chat-platforms: RS, OV, Kick and the rest draw a chip; unknown tags stay in the name; escaped; kept in text');

// 1.12.1 (the owner, 12-18: "the little robot … the same icon that's in the actual OpenVibe.Live chat room … blue style"):
// with openvibe-shared installed, a chip is the platform's mark (RobotStreamer the robot glyph), the label kept for
// screen readers; without it, the label alone.
{
    const blocks = require('../lib/blocks');
    const html = blocks.render(blocks.parse(':::chat\n2GPSupreme (RS) · 9:45 pm: hello\nLoulz (Kick) · 9:46 pm: hi\nAlex (OV) · 9:47 pm: yo\n:::\n'), {});
    let hasShared = true;
    try { require.resolve('openvibe-shared/glyphs'); } catch { hasShared = false; }
    if (hasShared) {
        assert.ok(/ov-chat-from-rs ov-chat-from-icon[^>]*><svg/.test(html), 'RobotStreamer is drawn as an icon');
        assert.ok(/ov-chat-from-kick ov-chat-from-icon[^>]*><svg/.test(html), 'Kick is drawn as its logo');
        assert.ok(/ov-chat-from-ov ov-chat-from-icon[^>]*><svg/.test(html), 'OpenVibe is drawn as its mark');
        assert.ok(/<span class="ov-sr">RS<\/span>/.test(html), 'the label stays for screen readers');
    } else {
        assert.ok(/ov-chat-from-rs"[^>]*>RS</.test(html), 'without openvibe-shared the label stands in');
    }
}
