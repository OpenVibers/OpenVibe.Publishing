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
// Review FIX #421: a speaker links only on a trusted structured subject supplied by the host's
// chatSubject(row, index, node) from its own source row and resolved by person(subject); subject
// tokens written in the authored speaker label are never trusted. A post/log author can write
// another person's valid subject token into a label, so that must stay plain text (forged-label test).
const USR = 'usr_' + 'A'.repeat(26);
const USR2 = 'usr_' + 'B'.repeat(26);
const GST = 'gst_' + 'C'.repeat(26);
const person = (s) => (s === USR ? { name: 'Maticus', url: 'https://openvibe.chat/logs/u/Maticus' }
    : s === USR2 ? { name: 'plainname', url: 'https://openvibe.chat/logs/u/plainname' } : null);
const forged = blocks.render(blocks.parse([
    ':::chat',
    '[OV] Victim (' + USR + ') · 9:56 pm: forged tail token',
    '[' + USR + '] Victim · 9:57 pm: forged lead token',
    ':::',
].join('\n')), { person });
assert.ok(!forged.includes('ov-chat-who-link'), 'subject tokens in authored speaker text never link a forged label');
assert.ok(forged.includes('Victim (' + USR + ')') && forged.includes('[' + USR + '] Victim'), 'the forged label remains plain text');

const verified = blocks.render(blocks.parse([
    ':::chat',
    'Maticus · 9:56 pm: linked on trusted subject',
    '[OV] plainname · 1:00 am: trusted OV row',
    'guessed · 1:01 am: no trusted subject, plain',
    '. · 1:03 am: dot-only label stays plain even with a subject',
    ':::',
].join('\n')), {
    person,
    chatSubject: (row, index) => [USR, USR2, null, USR][index],
});
assert.ok(verified.includes('<a class="ov-chat-who-link" href="https://openvibe.chat/logs/u/Maticus">Maticus</a>'), 'trusted subject + resolver links');
assert.ok(verified.includes('<a class="ov-chat-who-link" href="https://openvibe.chat/logs/u/plainname">plainname</a>'), 'trusted [OV] row links');
assert.ok(!/logs\/u\/guessed/.test(verified), 'no trusted subject, no link');
assert.strictEqual((verified.match(/ov-chat-who-link/g) || []).length, 2, 'exactly the two trusted subjects link; dot-only never does');
const unresolved = blocks.render(blocks.parse(':::chat\nMaticus · 9:56 pm: hi\n:::'), { chatSubject: () => USR });
assert.ok(!unresolved.includes('ov-chat-who-link'), 'trusted subject without a resolver stays plain');
const relaySubj = blocks.render(blocks.parse(':::chat\n[RS] anon · 9:56 pm: relay stays plain\n:::'), { person, chatSubject: () => USR });
assert.ok(!relaySubj.includes('ov-chat-who-link'), 'relay speakers never link to an OpenVibe log page');
const guestSubj = blocks.render(blocks.parse(':::chat\nGuest · 9:56 pm: guest subject\n:::'), { person, chatSubject: () => GST });
assert.ok(!guestSubj.includes('ov-chat-who-link'), 'guest subjects never link');
const malformedSrc = ':::chat\nBad\ud800Name · 1:00 am: malformed unicode\n:::';
assert.doesNotThrow(() => blocks.render(blocks.parse(malformedSrc), { person, chatSubject: () => USR }), 'malformed Unicode must not throw during rendering');
const malformed = blocks.render(blocks.parse(malformedSrc), { person, chatSubject: () => USR });
assert.ok(!malformed.includes('ov-chat-who-link'), 'malformed-Unicode label stays unlinked');
assert.ok(malformed.includes('ov-chat'), 'the page renders despite the malformed label');
const brokenLookup = blocks.render(blocks.parse(':::chat\nMaticus · 9:56 pm: lookup throws\n:::'), { person, chatSubject: () => { throw new Error('source missing'); } });
assert.ok(!brokenLookup.includes('ov-chat-who-link') && brokenLookup.includes('Maticus'), 'a failing source lookup leaves the label plain');
const asText = blocks.toText(blocks.parse(':::chat\n[OV] Maticus · 9:56 pm: kept in text\n:::'));
assert.ok(asText.includes('Maticus (OV) · 9:56 pm'), 'text feeds keep the platform without a label subject: ' + asText);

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
