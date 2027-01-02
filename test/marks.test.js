'use strict';
/**
 * Icons and logos anywhere in a post's words, a row of logos, and how a picture stands (2027-01-02, the owner: "how to
 * add icons and branding … custom icons interconnected with openvibe.design … more powerful and versatile").
 */
const assert = require('assert');
const blocks = require('../lib/blocks');
const marks = require('../lib/marks');

const A = 'med_01MB0000000000000000000001', GONE = 'med_01MB0000000000000000000002';
const opts = { urlFor: (id) => 'https://openvibe.media/o/' + id, media: (id) => (id === GONE ? { broken: true } : { width: 1632, height: 918, alt: 'x', caption: null }) };
const draw = (md) => blocks.render(blocks.parse(md), opts);
const wrong = (md) => blocks.validate(blocks.parse(md)).errors.map((e) => e.message);
const check = (name, fn) => { fn(); console.log('  ✓ ' + name); };

check('one way to write it finds our own icons, brands, AI apps and our sites; a prefix picks the set', () => {
    for (const [name, set] of [['live', 'icon'], ['twitch', 'brand'], ['kick', 'brand'], ['youtube', 'brand'], ['claude', 'ai'], ['community', 'site'], ['fa-eye', 'icon'], ['firefox', 'brand'], ['twitter', 'brand']]) {
        const f = marks.find('icon', name);
        assert.ok(f && f.set === set && f.svg.startsWith('<svg'), `${name} is a ${set}`);
    }
    assert.strictEqual(marks.find('brand', 'live'), null);
    assert.strictEqual(marks.find('site', 'Live').title, 'OpenVibe.Live');
    for (const name of [...marks.names().icon, ...marks.names().brand]) assert.ok(marks.find('icon', name).svg.length > 60, name);
});

check('drawn in prose, headings, lists, table cells, titles and rows; never in code or an attribute', () => {
    const md = ['## [[icon:live color=accent]] Going live', '', 'To [[icon:twitch]] Twitch and [[icon:kick|Kick]].', '', '- [[icon:check color=good]] **Chat.** stays', '', '| Where | What |', '|---|---|', '| [[brand:youtube]] YouTube | stays |', '',
        'Write `[[icon:twitch]]` for it.', '', '```', '[[icon:kick]]', '```', '', ':::stats{title="[[icon:chart]] Numbers"}', '[[icon:users]] People: 12', ':::', '', `:::figure{src="${A}" alt="The [[icon:twitch|Twitch]] page"}:::`].join('\n');
    const html = draw(md);
    assert.strictEqual((html.match(/class="ov-mk /g) || []).length, 7);
    assert.match(html, /<h\d[^>]*><span class="ov-mk ov-mk-plain ov-mk-m ov-mk-c-accent" aria-hidden="true"><svg/);
    assert.match(html, /<span class="ov-mk-name"><span class="ov-mk ov-mk-tile ov-mk-m" style="--ov-mk:#53fc19;--ov-mk-on:#10131a"[^>]*>.*?<\/span>Kick<\/span>/);
    assert.match(html, /<code>\[\[icon:twitch\]\]<\/code>/);
    assert.ok(html.includes('[[icon:kick]]'), 'a code block keeps it as it was written');
    assert.match(html, /alt="The Twitch page"/);
    assert.strictEqual(draw('To [[icon:nope-nope]] here and [[icon:nope-nope|there]]').replace(/<[^>]*>/g, '').trim(), 'To  here and there', 'no brackets on a page people read');
    assert.deepStrictEqual(wrong(md), []);
    const text = blocks.toText(blocks.parse(md));
    assert.ok(!/\[\[(?!icon:(?:twitch|kick)\]\])/.test(text) && text.includes('To Twitch and Kick.') && text.includes('Going live'), text);
});

check('a summary, a feed and a word count never hold the brackets', () => {
    const ssr = require('../lib/ssr');
    assert.strictEqual(ssr.markdownToText('## [[icon:live]] Going live\n\nTo [[icon:twitch|Twitch]], [[icon:kick size=l]] Kick and [[ai:Claude]].'), 'Going live To Twitch, Kick and Claude.');
});

check('settings: size, look and colour; a dark logo can be seen on a dark page', () => {
    assert.match(draw('[[icon:live size=xl look=round color=#9146ff]]'), /ov-mk-round ov-mk-xl" style="--ov-mk:#9146ff;--ov-mk-on:#fff"/);
    assert.match(draw('[[icon:github]]'), /ov-mk-tile ov-mk-m" style="--ov-mk:#181717;--ov-mk-on:#fff"/);
    assert.match(draw('[[icon:github look=plain]]'), /<span class="ov-mk ov-mk-plain ov-mk-m" aria-hidden="true">/);
    assert.match(draw('[[icon:twitch look=plain]]'), /style="--ov-mk:#9146ff"/);
});

check('a picture of your own as an icon; one that is gone leaves its words', () => {
    assert.match(draw(`A [[icon:${A} size=l|Pippy]] here`), new RegExp(`<img src="https://openvibe\\.media/o/${A}" alt=""[^>]*></span>Pippy</span>`));
    assert.match(draw(`A [[icon:${GONE}|Pippy]] here`), /A Pippy here/);
});

check('nothing written into it reaches the page as markup', () => {
    for (const md of ['[[icon:live|<img src=x onerror=1>]]', '[[icon:live color=red;x]]', '[[icon:"><script>]]', '[[icon:live size=l" onload=1]]', ':::marks\ntwitch | <b>x</b> | <script>1</script> | javascript:alert(1)\n:::', `:::figure{src="${A}" alt="a" focus="left;background:url(x)" ratio="1:1;x" link="javascript:1" size="wide evil"}:::`]) {
        const html = draw(md);
        const tags = (html.match(/<[^>]*>/g) || []).join('');
        assert.ok(!/<script|<b>x|onerror|onload|javascript:|background:url|evil|;x/.test(tags), tags);
    }
});

check('mistakes are said in words, with the names that are near', () => {
    assert.deepStrictEqual(wrong('To [[icon:twich]].'), ['there is no icon called "twich"; near it: twitch (all of them: openvibe.design/icons)']);
    assert.match(wrong('[[icon:live size=huge]]')[0], /size is s, m, l, xl, not "huge"/);
    assert.match(wrong('[[icon:]]')[0], /an icon is \[\[icon:name\]\]/);
    assert.deepStrictEqual(wrong('In `[[icon:twich]]` code'), []);
    assert.match(wrong(':::callout{tone="tip" title="[[icon:nope-nope]] x"}\ny\n:::')[0], /no icon called "nope-nope"/);
});

check('marks: a row of logos, calm without words, cards with them, each may be a link', () => {
    const big = ':::marks{title="Where you still stream"}\ntwitch: Your stream goes there as before\nkick | Kick | And there | https://kick.com/\nyoutube\n:::';
    const html = draw(big);
    assert.match(html, /class="ov-marks ov-marks-big"/);
    assert.match(html, /<b>Twitch<\/b><span>Your stream goes there as before<\/span>/);
    assert.match(html, /<a class="ov-marks-item" href="https:\/\/kick\.com\/"/);
    assert.match(html, /<b>YouTube<\/b>/);
    assert.strictEqual(blocks.toText(blocks.parse(big)), 'Where you still stream\nTwitch: Your stream goes there as before\nKick: And there (https://kick.com/)\nYouTube');
    assert.ok(!draw(':::marks{items="twitch kick live"}:::').includes("ov-marks-big"));
    assert.strictEqual(blocks.serialize(blocks.parse(big)), big + '\n');
    assert.match(wrong(':::marks\ntwich: x\n:::')[0], /row 1: there is no icon called "twich"; near it: twitch/);
    assert.match(wrong(':::marks{}:::')[0], /needs at least one row/);
});

check('a card keeps its parts when an icon with words stands in one', () => {
    assert.match(draw(':::cards\ngood | [[icon:twitch|Twitch]] | Stays | note\n:::'), /ov-card-kicker"><span class="ov-mk-name">.*<\/span><\/span><span class="ov-card-title">Stays<\/span><span class="ov-card-note">note</);
});

check('a picture: size, place, frame, shape, what stays visible, a link', () => {
    const html = draw(`:::figure{src="${A}" alt="a" size="wide" ratio="16:9" focus="left top" frame="browser" link="https://openvibe.live/"}:::`);
    assert.match(html, /<figure class="ov-media ov-figure ov-is-wide ov-is-frame-browser ov-has-ratio"[^>]* style="--ov-ratio:16 \/ 9;--ov-focus:left top"><a href="https:\/\/openvibe\.live\/"[^>]*><img /);
    assert.match(draw(`:::gallery{items="${A} ${A}" ratio="1:1" focus="30% 20%"}:::`), /--ov-ratio:1 \/ 1;--ov-focus:30% 20%/);
    assert.match(draw(`:::hero{art="${A}" ratio="21:9" focus="left"}\n# T\n:::`), /ov-hero-art ov-has-ratio"[^>]*--ov-focus:left/);
    const plain = draw(`:::figure{src="${A}" alt="a"}:::`);
    assert.match(plain, /<figure class="ov-media ov-figure" data-media-id="[^"]*" data-state="available"><img /, 'without settings it is what it was');
    assert.deepStrictEqual(wrong(`:::figure{src="${A}" size="huge" ratio="9" focus="here" align="left"}:::`).length, 4);
    assert.deepStrictEqual(wrong(`:::figure{src="${A}" size="small" align="right" ratio="9:16" focus="50% 0%" frame="phone"}:::`), []);
});
console.log('marks: all checks passed');
