'use strict';
// Chat lines name where they were said (1.12.0; the owner, 12-18: "add RS icon relay badge … add OV badge … add Kick
// badge"): `Who (RS) · when` or the relay's own `[RS] Who · when` draws a chip; an unknown tag stays in the name.
const assert = require('assert');
const blocks = require('../lib/blocks');

const src = [
    ':::chat{title="Twelve minutes"}',
    'LoudViewer (RS) · 9:46 pm: I had an agent analyzed it',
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
assert.match(html, new RegExp(chip('rs', 'RS') + '<b class="ov-chat-who">LoudViewer<\\/b>'));
assert.match(html, new RegExp(chip('rs', 'RS') + '<b class="ov-chat-who">anon35005809<\\/b>'), 'the relay prefix form');
assert.match(html, new RegExp(chip('ov', 'OV') + '<b class="ov-chat-who">Maticus<\\/b>'));
assert.match(html, new RegExp(chip('kick', 'Kick') + '<b class="ov-chat-who">loulz<\\/b>'));
assert.match(html, /<b class="ov-chat-who">Someone \(Myspace\)<\/b>/, 'an unknown tag is part of the name');
assert.strictEqual((html.match(/class="ov-chat-from /g) || []).length, 4);
assert.ok(!/ov-chat-from/.test(html.split('ov-chat-event')[1].split('</li>')[0]), 'an event has no chip');
const text = blocks.toText(blocks.parse(src));
assert.match(text, /LoudViewer \(RS\) · 9:46 pm: I had an agent analyzed it/, 'feeds and search keep the platform');
const evil = blocks.render(blocks.parse(':::chat\n[RS] <img src=x> · now: hi\n:::'));
assert.ok(!/<img/.test(evil), 'names are escaped');
// A covered name is one bar, not a row of letters: the blocks stay in the text, a reader hears "covered", markup stays text.
const barred = blocks.render(blocks.parse(':::chat\nSomeone · 1:00 am: hi ███████ and ██, <b>x</b>\n:::'));
assert.strictEqual((barred.match(/<span class="ov-bar"><span aria-hidden="true">█+<\/span><span class="ov-sr">covered<\/span><\/span>/g) || []).length, 2);
assert.ok(barred.includes('&lt;b&gt;x&lt;/b&gt;'), 'the rest of the line stays escaped');
assert.match(blocks.toText(blocks.parse(':::chat\nSomeone · 1:00 am: hi ███\n:::')), /hi ███/, 'feeds and search keep the blocks');
const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'blocks.css'), 'utf8');
Object.keys(blocks.CHAT_PLATFORMS).forEach((p) => assert.ok(css.includes(`.ov-chat-from-${p} {`), `a rule for ${p}`));
assert.match(css, /\.ov-bar \{[^}]*background: currentColor/); assert.match(css, /\.ov-bar > \[aria-hidden\] \{ color: transparent/);
console.log('chat-platforms: RS, OV, Kick and the rest draw a chip; unknown tags stay in the name; escaped; kept in text');

// 1.12.1 (the owner, 12-18: "the little robot … the same icon that's in the actual OpenVibe.Live chat room … blue style"):
// with openvibe-shared installed, a chip is the platform's mark (RobotStreamer the robot glyph), the label kept for
// screen readers; without it, the label alone.
{
    const blocks = require('../lib/blocks');
    const html = blocks.render(blocks.parse(':::chat\nLoudViewer (RS) · 9:45 pm: hello\nLoulz (Kick) · 9:46 pm: hi\nAlex (OV) · 9:47 pm: yo\n:::\n'), {});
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
