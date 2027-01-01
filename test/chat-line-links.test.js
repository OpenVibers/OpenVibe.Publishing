'use strict';
// A quoted chat line can open the line itself: `who · [when](https://…): words`
const assert = require('assert');
const blocks = require('../lib/blocks');

const html = (md) => blocks.render(blocks.parse(md), {});
const row = (when) => `:::chat\nGoosePilot (Kick) · ${when}: honk: loudly\n:::`;

const linked = html(row('[Dec 22, 2:52 pm](https://openvibe.chat/logs/m/l21655?tz=America/Los_Angeles&a=1)'));
assert.match(linked, /<a class="ov-chat-when ov-chat-open" href="https:\/\/openvibe\.chat\/logs\/m\/l21655\?tz=America\/Los_Angeles&amp;a=1"[^>]*><time>Dec 22, 2:52 pm<\/time><\/a>/);
assert.match(linked, /<b class="ov-chat-who">GoosePilot<\/b>/);
assert.match(linked, /<span class="ov-chat-text">honk: loudly<\/span>/);

// A plain time stays plain, and only https opens
assert.match(html(row('Dec 22, 2:52 pm')), /<time class="ov-chat-when">Dec 22, 2:52 pm<\/time>/);
['[now](javascript:alert(1))', '[now](http://openvibe.chat/x)', '[now](https://a"onclick=x)'].forEach((bad) => {
    assert.ok(!/<a /.test(html(row(bad))), bad);
});

// An event line too; feeds and search read the time, not the address
assert.match(html(':::chat\n!! [2:32 pm](https://openvibe.chat/logs/m/l1): banned\n:::'), /ov-chat-open/);
assert.strictEqual(blocks.toText(blocks.parse(row('[Dec 22](https://openvibe.chat/logs/m/l1)'))), 'GoosePilot (Kick) · Dec 22: honk: loudly');
assert.ok(blocks.validate(blocks.parse(row('[Dec 22](https://openvibe.chat/logs/m/l1)'))).ok);
// A timeline's time opens the same way
const steps = html(':::timeline\n[4:49 pm](https://openvibe.chat/logs/m/l2): He typed: honk\n4:50 pm: He left\n:::');
assert.match(steps, /<a class="ov-timeline-open" href="https:\/\/openvibe\.chat\/logs\/m\/l2"[^>]*><time class="ov-timeline-when"[^>]*>4:49 pm<\/time><\/a><span class="ov-timeline-text">He typed: honk</);
assert.strictEqual((steps.match(/ov-timeline-open/g) || []).length, 1);

// Lines from different days are drawn apart, and the break says by how much
const gaps = (whens) => [...html(':::chat\n' + whens.map((w) => `Goose (Kick) · ${w}: honk`).join('\n') + '\n:::').matchAll(/<li class="ov-chat-gap"><span>([^<]+)</g)].map((m) => m[1]);
assert.deepStrictEqual(gaps(['Dec 17, 9:55 pm', '[Dec 22, 2:52 pm](https://openvibe.chat/logs/m/l1)', 'Dec 22, 2:55 pm']), ['5 days later']);
assert.deepStrictEqual(gaps(['Dec 21, 9:57 pm', 'Dec 22, 12:44 am']), ['The next day']);
assert.deepStrictEqual(gaps(['Aug 16, 11:48 pm', 'Dec 16, 2:45 pm']), ['4 months later']);
assert.deepStrictEqual(gaps(['Dec 30, 9:00 pm', 'Jan 2, 9:00 pm']), ['3 days later'], 'over New Year');
assert.deepStrictEqual(gaps(['Dec 2, 2026', 'Dec 23, 2026']), ['3 weeks later']);
assert.deepStrictEqual(gaps(['2:31 pm', '9:07 am', 'later that night']), [], 'a time without a date never breaks');
console.log('chat line links and gaps: a quoted line opens in its log');
