'use strict';
// Chat lines name where they were said: `Who (Kick) · when` or `[Kick] Who · when` draws a chip; an unknown
// tag stays in the name, unnamed and never an error.
const assert = require('assert');
const blocks = require('../lib/blocks');

const src = [
    ':::chat{title="Twelve minutes"}',
    'LoudViewer (Twitch) · 9:46 pm: I had an agent analyzed it',
    '[Twitch] anon35005809 · 9:57 pm: such a loser',
    'Maticus (OV) · 9:56 pm: you don’t just do it here',
    'loulz (Kick) · Dec 10: scrape kick dot com',
    'Someone (Myspace) · 1:00 am: hi',
    '!! 9:56 pm: Banned from the channel',
    ':::',
].join('\n');
const html = blocks.render(blocks.parse(src));
// 1.12.1: the chip holds the platform's mark when openvibe-shared is installed, its label otherwise (either way the label is in it)
const chip = (p, label) => `<span class="ov-chat-from ov-chat-from-${p}(?: ov-chat-from-icon)?" title="[^"]+">(?:<svg[\\s\\S]*?<\\/svg><span class="ov-sr">)?${label}(?:<\\/span>)?<\\/span>`;
assert.match(html, new RegExp(chip('twitch', 'Twitch') + '<b class="ov-chat-who">LoudViewer<\\/b>'));
assert.match(html, new RegExp(chip('twitch', 'Twitch') + '<b class="ov-chat-who">anon35005809<\\/b>'), 'the relay prefix form');
assert.match(html, new RegExp(chip('ov', 'OV') + '<b class="ov-chat-who">Maticus</b>'), 'an OpenVibe display label alone does not link (verified subject required)');
assert.match(html, new RegExp(chip('kick', 'Kick') + '<b class="ov-chat-who">loulz<\\/b>'));
assert.match(html, /<b class="ov-chat-who">Someone \(Myspace\)<\/b>/, 'an unknown tag is part of the name');
// The supported list is exactly this, and an unknown tag from an older service is accepted unnamed (no chip,
// no title, validates and renders) in both the suffix and the prefix form.
assert.deepStrictEqual(Object.keys(blocks.CHAT_PLATFORMS).sort(), ['chatgpt', 'claude', 'discord', 'gemini', 'grok', 'kick', 'ov', 'twitch', 'youtube'], 'the supported chat platforms are exactly these');
const legacy = blocks.parse(':::chat\n[Myspace] Someone · 1:00 am: hi\n:::');
assert.ok(blocks.validate(legacy).ok, 'a legacy unknown tag validates');
assert.ok(!/ov-chat-from/.test(blocks.render(legacy)), 'a legacy unknown tag is left unnamed');
const others = blocks.render(blocks.parse(':::chat\nA (YouTube) · 1:00 am: hi\nB (Discord) · 1:01 am: hey\nC (Twitch) · 1:02 am: yo\n:::'));
assert.match(others, new RegExp(chip('youtube', 'YouTube')));
assert.match(others, new RegExp(chip('discord', 'Discord')));
assert.match(others, new RegExp(chip('twitch', 'Twitch')));
// plan-relay-log-1219 item 5 guards: untagged single-token names link; relay platforms and spaced names do not.
const linked = blocks.render(blocks.parse(':::chat\nplainname · 1:00 am: hi\nMary Jane · 1:01 am: hey\n:::'));
assert.ok(!linked.includes('ov-chat-who-link') && !linked.includes('/logs/u/plainname'), 'unverified display labels stay plain');
assert.ok(!/logs\/u\/Mary/.test(linked), 'a spaced display name does not link');
assert.ok(!/logs\/u\/2GPSupreme/.test(html) && !/logs\/u\/loulz/.test(html), 'relay speakers do not link to an OpenVibe log page');
assert.strictEqual((html.match(/class="ov-chat-from /g) || []).length, 4);
assert.ok(!/ov-chat-from/.test(html.split('ov-chat-event')[1].split('</li>')[0]), 'an event has no chip');
// Review FIX #421: a speaker links only on a trusted structured subject supplied by the host's
// chatSubject(row, index, node) from its own source row AND a separate chatPublicArchive(subject)
// confirming Chat has visible public archive evidence. The destination is the immutable subject URL,
// never the label or a resolver's mutable name URL. Subject tokens in authored text are never trusted.
const USR = 'usr_' + 'A'.repeat(26);
const USR2 = 'usr_' + 'B'.repeat(26);
const GST = 'gst_' + 'C'.repeat(26);
const publicArchive = (s) => s === USR || s === USR2;
const forged = blocks.render(blocks.parse([
    ':::chat',
    '[OV] Victim (' + USR + ') · 9:56 pm: forged tail token',
    '[' + USR + '] Victim · 9:57 pm: forged lead token',
    ':::',
].join('\n')), { chatPublicArchive: publicArchive });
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
    chatSubject: (row, index) => [USR, USR2, null, USR][index],
    chatPublicArchive: publicArchive,
});
assert.ok(verified.includes('<a class="ov-chat-who-link" href="https://openvibe.chat/logs/u/' + USR + '">Maticus</a>'), 'trusted subject + public archive confirmation links to the immutable subject URL');
assert.ok(verified.includes('<a class="ov-chat-who-link" href="https://openvibe.chat/logs/u/' + USR2 + '">plainname</a>'), 'trusted [OV] row links to its own subject URL, not the label URL');
assert.ok(!verified.includes('/logs/u/Maticus') && !verified.includes('/logs/u/plainname'), 'mutable display-name URLs are never emitted');
assert.ok(!/logs\/u\/guessed/.test(verified), 'no trusted subject, no link');
assert.strictEqual((verified.match(/ov-chat-who-link/g) || []).length, 2, 'exactly the two trusted subjects link; dot-only never does');

// Rename/reuse: a label that changes or collides still resolves to the immutable subject destination.
const reused = blocks.render(blocks.parse(':::chat\nOtherPerson · 9:56 pm: renamed label\n:::'), {
    person: () => ({ name: 'Maticus', url: 'https://openvibe.chat/logs/u/Maticus' }),
    chatSubject: () => USR,
    chatPublicArchive: () => true,
});
assert.ok(reused.includes('<a class="ov-chat-who-link" href="https://openvibe.chat/logs/u/' + USR + '">OtherPerson</a>'), 'renamed/reused label links by immutable subject, not a resolver name URL');
assert.ok(!reused.includes('/logs/u/Maticus'), 'resolver name URL is ignored for chat speaker links');

// Known account with no public archive evidence stays plain even with a trusted subject.
const noEvidence = blocks.render(blocks.parse(':::chat\nMaticus · 9:56 pm: hidden account\n:::'), {
    person: () => ({ name: 'Maticus', url: 'https://openvibe.chat/logs/u/Maticus' }),
    chatSubject: () => USR,
    chatPublicArchive: () => false,
});
assert.ok(!noEvidence.includes('ov-chat-who-link') && noEvidence.includes('Maticus'), 'known account with no public archive evidence stays plain');
const noCheck = blocks.render(blocks.parse(':::chat\nMaticus · 9:56 pm: no archive check\n:::'), { chatSubject: () => USR });
assert.ok(!noCheck.includes('ov-chat-who-link'), 'trusted subject without public archive confirmation stays plain');
const emptyCheck = blocks.render(blocks.parse(':::chat\nMaticus · 9:56 pm: empty archive check\n:::'), { chatSubject: () => USR, chatPublicArchive: () => 'true' });
assert.ok(!emptyCheck.includes('ov-chat-who-link'), 'public archive confirmation must be exactly true');

const unresolved = blocks.render(blocks.parse(':::chat\nMaticus · 9:56 pm: hi\n:::'), { chatSubject: () => USR, chatPublicArchive: () => false });
assert.ok(!unresolved.includes('ov-chat-who-link'), 'ineligible subject stays plain');
const relaySubj = blocks.render(blocks.parse(':::chat\n[Kick] anon · 9:56 pm: relay stays plain\n:::'), { chatSubject: () => USR, chatPublicArchive: () => true });
assert.ok(!relaySubj.includes('ov-chat-who-link'), 'relay speakers never link to an OpenVibe log page');
const guestSubj = blocks.render(blocks.parse(':::chat\nGuest · 9:56 pm: guest subject\n:::'), { chatSubject: () => GST, chatPublicArchive: () => true });
assert.ok(!guestSubj.includes('ov-chat-who-link'), 'guest subjects never link');
const malformedSrc = ':::chat\nBad\ud800Name · 1:00 am: malformed unicode\n:::';
assert.doesNotThrow(() => blocks.render(blocks.parse(malformedSrc), { chatSubject: () => USR, chatPublicArchive: () => true }), 'malformed Unicode must not throw during rendering');
const malformed = blocks.render(blocks.parse(malformedSrc), { chatSubject: () => USR, chatPublicArchive: () => true });
assert.ok(!malformed.includes('ov-chat-who-link'), 'malformed-Unicode label stays unlinked');
assert.ok(malformed.includes('ov-chat'), 'the page renders despite the malformed label');
const brokenLookup = blocks.render(blocks.parse(':::chat\nMaticus · 9:56 pm: lookup throws\n:::'), { chatSubject: () => { throw new Error('source missing'); }, chatPublicArchive: () => true });
assert.ok(!brokenLookup.includes('ov-chat-who-link') && brokenLookup.includes('Maticus'), 'a failing source lookup leaves the label plain');
const throwingCheck = blocks.render(blocks.parse(':::chat\nMaticus · 9:56 pm: archive throws\n:::'), { chatSubject: () => USR, chatPublicArchive: () => { throw new Error('archive down'); } });
assert.ok(!throwingCheck.includes('ov-chat-who-link') && throwingCheck.includes('Maticus'), 'a throwing archive check leaves the label plain');
const throwingGetter = blocks.render(blocks.parse(':::chat\nMaticus · 9:56 pm: getter throws\n:::'), {
    chatSubject: () => ({ get subject() { throw new Error('bad host object'); } }),
    chatPublicArchive: () => true,
});
assert.ok(!throwingGetter.includes('ov-chat-who-link') && throwingGetter.includes('Maticus'), 'a throwing subject getter leaves the label plain and render completes');
const asText = blocks.toText(blocks.parse(':::chat\n[OV] Maticus · 9:56 pm: kept in text\n:::'));
assert.ok(asText.includes('Maticus (OV) · 9:56 pm'), 'text feeds keep the platform without a label subject: ' + asText);

const text = blocks.toText(blocks.parse(src));
assert.match(text, /LoudViewer \(Twitch\) · 9:46 pm: I had an agent analyzed it/, 'feeds and search keep the platform');
const evil = blocks.render(blocks.parse(':::chat\n[Twitch] <img src=x> · now: hi\n:::'));
assert.ok(!/<img/.test(evil), 'names are escaped');
// A covered name is one bar, not a row of letters: the blocks stay in the text, a reader hears "covered", markup stays text.
const barred = blocks.render(blocks.parse(':::chat\nSomeone · 1:00 am: hi ███████ and ██, <b>x</b>\n:::'));
assert.strictEqual((barred.match(/<span class="ov-bar"><span aria-hidden="true">█+<\/span><span class="ov-sr">covered<\/span><\/span>/g) || []).length, 2);
assert.ok(barred.includes('&lt;b&gt;x&lt;/b&gt;'), 'the rest of the line stays escaped');
assert.match(blocks.toText(blocks.parse(':::chat\nSomeone · 1:00 am: hi ███\n:::')), /hi ███/, 'feeds and search keep the blocks');
const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'blocks.css'), 'utf8');
Object.keys(blocks.CHAT_PLATFORMS).forEach((p) => assert.ok(css.includes(`.ov-chat-from-${p} {`), `a rule for ${p}`));
assert.match(css, /\.ov-bar \{[^}]*background: currentColor/); assert.match(css, /\.ov-bar > \[aria-hidden\] \{ color: transparent/);
console.log('chat-platforms: Twitch, OV, Kick and the rest draw a chip; unknown tags stay in the name; escaped; kept in text');

// With openvibe-shared installed, a chip is the platform's mark, the label kept for screen readers; without
// it, the label alone.
{
    const blocks = require('../lib/blocks');
    const html = blocks.render(blocks.parse(':::chat\nLoudViewer (Twitch) · 9:45 pm: hello\nLoulz (Kick) · 9:46 pm: hi\nAlex (OV) · 9:47 pm: yo\n:::\n'), {});
    let hasShared = true;
    try { require.resolve('openvibe-shared/brands'); } catch { hasShared = false; }
    if (hasShared) {
        assert.ok(/ov-chat-from-twitch ov-chat-from-icon[^>]*><svg/.test(html), 'Twitch is drawn as its logo');
        assert.ok(/ov-chat-from-kick ov-chat-from-icon[^>]*><svg/.test(html), 'Kick is drawn as its logo');
        assert.ok(/ov-chat-from-ov ov-chat-from-icon[^>]*><svg/.test(html), 'OpenVibe is drawn as its mark');
        assert.ok(/<span class="ov-sr">Twitch<\/span>/.test(html), 'the label stays for screen readers');
    } else {
        assert.ok(/ov-chat-from-twitch"[^>]*>Twitch</.test(html), 'without openvibe-shared the label stands in');
    }
}
