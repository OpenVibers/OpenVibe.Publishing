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
assert.match(html, /<span class="ov-chat-from ov-chat-from-rs" title="Relayed from RobotStreamer">RS<\/span><b class="ov-chat-who">2GPSupreme<\/b>/);
assert.match(html, /<span class="ov-chat-from ov-chat-from-rs"[^>]*>RS<\/span><b class="ov-chat-who">anon35005809<\/b>/, 'the relay prefix form');
assert.match(html, /ov-chat-from-ov" title="On OpenVibe">OV<\/span><b class="ov-chat-who">Maticus<\/b>/);
assert.match(html, /ov-chat-from-kick" title="On Kick">Kick<\/span><b class="ov-chat-who">loulz<\/b>/);
assert.match(html, /<b class="ov-chat-who">Someone \(Myspace\)<\/b>/, 'an unknown tag is part of the name');
assert.strictEqual((html.match(/ov-chat-from /g) || []).length, 4);
assert.ok(!/ov-chat-from/.test(html.split('ov-chat-event')[1].split('</li>')[0]), 'an event has no chip');
const text = blocks.toText(blocks.parse(src));
assert.match(text, /2GPSupreme \(RS\) · 9:46 pm: I had an agent analyzed it/, 'feeds and search keep the platform');
const evil = blocks.render(blocks.parse(':::chat\n[RS] <img src=x> · now: hi\n:::'));
assert.ok(!/<img/.test(evil), 'names are escaped');
const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'blocks.css'), 'utf8');
Object.keys(blocks.CHAT_PLATFORMS).forEach((p) => assert.ok(css.includes(`.ov-chat-from-${p} {`), `a rule for ${p}`));
console.log('chat-platforms: RS, OV, Kick and the rest draw a chip; unknown tags stay in the name; escaped; kept in text');
