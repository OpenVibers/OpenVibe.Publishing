'use strict';
/**
 * Every block is one entry of the registry (1.21, plan step R): TYPES, validate, render and toText are made from it,
 * describe() hands all of it out as plain JSON (an editor's form, the API guide, an agent's list), register() lets a
 * host add its own, and tabs, parts, columns, fold, divider and button are made of nothing but their entry.
 */
const assert = require('assert');
const { test } = require('node:test');
const blocks = require('../lib/blocks');
const marks = require('../lib/marks');

const draw = (md, opts) => blocks.render(blocks.parse(md), opts);
const wrong = (md) => blocks.validate(blocks.parse(md)).errors.map((e) => e.message);
const text = (md) => blocks.toText(blocks.parse(md));

// What 1.20.0 said it knew, by hand: the registry must say the same for each of them.
const WAS = {
    hero: [false, []], section: [false, []], figure: [true, ['src']], compare: [true, ['before', 'after']], gallery: [true, ['items']],
    clip: [true, ['id']], pic: [true, ['id']], video: [true, ['id']], audio: [false, ['src']], embed: [true, ['url']], callout: [false, ['tone']],
    stat: [true, ['value', 'label']], patchnotes: [true, []], infobox: [false, []], timeline: [false, []], quote: [false, []], stats: [false, []],
    cards: [false, []], steps: [false, []], chat: [false, []], marks: [false, []], file: [true, ['src']], files: [true, ['items']], chart: [true, ['from', 'x', 'y']],
};

test('TYPES and TYPE_NAMES are made from the registry, the old blocks first and as they were', () => {
    const names = Object.keys(WAS);
    assert.deepStrictEqual(blocks.TYPE_NAMES.slice(0, names.length), names);
    for (const name of names) assert.deepStrictEqual([blocks.TYPES[name].leaf, [...blocks.TYPES[name].requires]], WAS[name], name);
    for (const name of ['tabs', 'part', 'columns', 'fold', 'divider', 'button']) assert.ok(blocks.TYPES[name], name);
    assert.ok(Object.isFrozen(blocks.TYPES) && Object.isFrozen(blocks.TYPE_NAMES));
    assert.deepStrictEqual(blocks.describe().blocks.map((b) => b.name).slice(0, blocks.TYPE_NAMES.length), [...blocks.TYPE_NAMES]);
});

test('describe() is plain JSON: every block with its settings, defaults, choices, help and an example', () => {
    const guide = blocks.describe();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(guide)), guide);
    const icons = new Set(marks.names().icon);
    for (const b of guide.blocks) {
        assert.ok(b.title && b.about && b.example, b.name);
        if (icons.size) assert.ok(icons.has(b.icon), b.name + ' icon ' + b.icon + ' is one of openvibe.design/icons');
        assert.ok(['none', 'rows', 'words'].includes(b.body), b.name);
        for (const [key, s] of Object.entries(b.settings)) {
            assert.ok(blocks.SETTING_TYPES.includes(s.type) && s.label, b.name + ' ' + key);
            if (s.type === 'choice') assert.ok(s.choices.length && (s.default === undefined || s.choices.includes(s.default)), b.name + ' ' + key);
        }
        for (const key of blocks.TYPES[b.name].requires) assert.strictEqual(b.settings[key].required, true, b.name + ' ' + key);
        if (b.body === 'rows') assert.ok(b.rows.shape && b.example.includes(b.rows.example), b.name + ' shows its row in its example');
    }
    const file = guide.blocks.find((b) => b.name === 'file');
    assert.deepStrictEqual(file.settings.size, { type: 'choice', label: 'Size', help: 'card: the useful part; open: all of it; chip: in a line', choices: ['card', 'open', 'chip'], default: 'card' });
    assert.deepStrictEqual(Object.keys(guide.blocks.find((b) => b.name === 'figure').settings),
        ['src', 'alt', 'caption', 'credit', 'width', 'height', 'size', 'align', 'frame', 'ratio', 'focus', 'link']);
    assert.deepStrictEqual(guide.inline.map((i) => i.name), ['icon', 'file', 'ai']);
    assert.deepStrictEqual(guide.inline[0].settings.size.choices, [...marks.SETTINGS.size]);
    assert.ok(guide.inline.every((i) => i.write.startsWith('[[') && i.example.includes('[[')));
});

test('every example in the guide is right, draws, and is written back as it was', () => {
    const guide = blocks.describe();
    for (const item of [...guide.blocks, ...guide.inline]) {
        assert.deepStrictEqual(wrong(item.example), [], item.name);
        assert.ok(draw(item.example, { media: () => ({ width: 10, height: 10 }), urlFor: (id) => '/o/' + id }).length > 10, item.name);
        if (guide.blocks.includes(item)) assert.strictEqual(blocks.serialize(blocks.parse(item.example)), item.example + '\n', item.name);
    }
});

test('tabs: named parts, one shown at a time without script, all of them in the words', () => {
    const md = ':::tabs{title="Set it up"}\n:::part{title="Windows"}\nPress **Start**.\n:::\n:::part{title="Mac"}\nOpen the menu.\n:::\n:::';
    const html = draw(md);
    const group = /name="(ov-tabs-[a-z0-9]+-1)"/.exec(html)[1];
    assert.strictEqual((html.match(/<input class="ov-tabs-pick" type="radio"/g) || []).length, 2);
    assert.match(html, new RegExp('id="' + group + '-0" checked><input [^>]*id="' + group + '-1">'));
    assert.match(html, new RegExp('<label class="ov-tabs-name" for="' + group + '-1">Mac</label>'));
    assert.match(html, /<section class="ov-tabs-part" aria-label="Windows"><p>Press <strong>Start<\/strong>\.<\/p><\/section>/);
    const twice = draw(md + '\n\n' + md.replace('Mac', 'Linux'));
    const groups = [...twice.matchAll(/<input [^>]*name="([^"]+)"/g)].map((m) => m[1]);
    assert.strictEqual(new Set(groups).size, 2, 'two tabs on a page do not share their radios');
    assert.strictEqual(text(md), 'Set it up\nWindows:\nPress Start.\nMac:\nOpen the menu.');
    assert.deepStrictEqual(wrong(md), []);
    assert.deepStrictEqual(wrong(':::tabs\n:::part{title="One"}\nx\n:::\n:::'), ['tabs needs 2 to 8 parts, not 1']);
    assert.deepStrictEqual(wrong(':::tabs\nloose words\n:::part{title="A"}\nx\n:::\n:::part\ny\n:::\n:::'),
        ['tabs holds only parts: :::part{title="…"} … :::', 'tabs: part 2 needs a title, the name on its tab']);
    assert.deepStrictEqual(wrong(':::part{title="Alone"}\nx\n:::'), ['a part stands inside tabs or columns, not on its own']);
});

test('columns: two or three parts side by side, the wider one chosen; on a phone under each other (blocks.css)', () => {
    const md = ':::columns{split="wide-right"}\n:::part\nLeft.\n:::\n:::part{title="Note"}\nRight.\n:::\n:::';
    assert.strictEqual(draw(md), '<div class="ov-columns ov-columns-2 ov-columns-wide-right"><div class="ov-column"><p>Left.</p></div>'
        + '<div class="ov-column"><p class="ov-block-title" role="heading" aria-level="3">Note</p><p>Right.</p></div></div>');
    assert.match(draw(':::columns\n:::part\na\n:::\n:::part\nb\n:::\n:::part\nc\n:::\n:::'), /^<div class="ov-columns ov-columns-3">/);
    assert.deepStrictEqual(wrong(md), []);
    assert.deepStrictEqual(wrong(':::columns{split="middle"}\n:::part\na\n:::\n:::'), ['columns split must be even, wide-left or wide-right', 'columns needs 2 or 3 parts, not 1']);
    assert.ok(/@media \(min-width: 720px\)[\s\S]*\.ov-columns-2 \{ grid-template-columns/.test(require('fs').readFileSync(require.resolve('../blocks.css'), 'utf8')));
});

test('fold, divider and button take their settings from their entry, defaults and checks included', () => {
    assert.strictEqual(draw(':::fold{title="How we measured it"}\nSlowly.\n:::'), '<details class="ov-fold"><summary>How we measured it</summary><div class="ov-fold-body"><p>Slowly.</p></div></details>');
    assert.match(draw(':::fold{title="T" open}\nx\n:::'), /^<details class="ov-fold" open>/);
    assert.match(draw(':::fold{title="T" open="false"}\nx\n:::'), /^<details class="ov-fold">/);
    assert.deepStrictEqual(wrong(':::fold\nx\n:::'), ['"fold" needs title']);
    assert.strictEqual(draw(':::divider:::'), '<hr class="ov-divider ov-divider-line">');
    assert.strictEqual(draw(':::divider{look="dots"}:::'), '<hr class="ov-divider ov-divider-dots">');
    assert.strictEqual(draw(':::divider{look="wavy"}:::'), '<hr class="ov-divider ov-divider-line">', 'a wrong value draws the default');
    assert.deepStrictEqual(wrong(':::divider{look="wavy" colour="red"}:::'), ['divider look must be line, dots or space', 'divider does not know the setting "colour"; it knows look']);
    assert.strictEqual(draw(':::button{href="https://openvibe.live/" label="Go live"}:::'), '<p class="ov-button-row"><a class="ov-button ov-button-main" href="https://openvibe.live/" rel="nofollow ugc noopener">Go live</a></p>');
    assert.strictEqual(draw(':::button{href="/signup" label="Join" look="quiet"}:::'), '<p class="ov-button-row"><a class="ov-button ov-button-quiet" href="/signup">Join</a></p>');
    assert.strictEqual(draw(':::button{href="javascript:alert(1)" label="Hi"}:::'), '<p class="ov-button-row"><span class="ov-button ov-button-main">Hi</span></p>', 'never a script link');
    assert.deepStrictEqual(wrong(':::button{href="javascript:alert(1)" label="Hi"}:::'), ['button href must be a link: https://… or a path like /about']);
    assert.deepStrictEqual(wrong(':::button{label}:::'), ['"button" needs href', '"button" needs label']);
    assert.strictEqual(text(':::button{href="/signup" label="Join"}:::\n\n:::divider:::'), 'Join (/signup)');
});

test('register(): a host adds its own block (Community\'s poll) and every part of the library knows it', () => {
    const seen = [];
    const entry = blocks.register({
        name: 'poll', title: 'Poll', icon: 'chart', about: 'Readers pick one answer.',
        settings: {
            question: { type: 'text', label: 'Question', required: true, max: 120 },
            closes: { type: 'date', label: 'Closes' },
            show: { type: 'choice', label: 'Show results', choices: ['after', 'always'], default: 'after' },
        },
        rows: { shape: 'one answer a line', example: 'Yes' },
        example: ':::poll{question="Keep the new player?"}\nYes\nNo\n:::',
        validate(node, say) { if (rowsOf(node).length < 2) say('poll needs two answers or more'); },
        render(node, c) { seen.push(c.settings); return '<form class="cm-poll"><b>' + c.esc(c.settings.question) + '</b>' + rowsOf(node).map((r) => '<label>' + c.esc(r) + '</label>').join('') + '</form>'; },
        toText(node, c) { c.push(c.settings.question, ...rowsOf(node)); },
    });
    function rowsOf(node) { return (node.children[0] ? node.children[0].value : '').split('\n').filter(Boolean); }
    assert.strictEqual(entry.from, 'host');
    assert.deepStrictEqual(entry.settings.show, { type: 'choice', label: 'Show results', choices: ['after', 'always'], default: 'after' });
    assert.ok(blocks.TYPE_NAMES.includes('poll') && blocks.TYPES.poll.requires[0] === 'question');
    assert.deepStrictEqual(blocks.describe().blocks.find((b) => b.name === 'poll'), entry);
    const md = ':::poll{question="Keep <it>?" show="always"}\nYes\nNo\n:::';
    assert.strictEqual(draw(md), '<form class="cm-poll"><b>Keep &lt;it&gt;?</b><label>Yes</label><label>No</label></form>');
    assert.deepStrictEqual({ ...seen[0] }, { question: 'Keep <it>?', closes: null, show: 'always' });
    assert.strictEqual(text(md), 'Keep <it>?\nYes\nNo');
    assert.deepStrictEqual(wrong(md), []);
    assert.deepStrictEqual(wrong(':::poll{show="never" closes="soon" votes="3"}\nYes\n:::'), [
        '"poll" needs question', 'poll show must be after or always', 'poll closes must be a date (YYYY-MM-DD)',
        'poll does not know the setting "votes"; it knows question, closes, show', 'poll needs two answers or more']);
    assert.deepStrictEqual(wrong(':::poll{question="' + 'x'.repeat(121) + '"}\na\nb\n:::'), ['poll question is longer than 120 characters']);

    blocks.register({ name: 'broken', title: 'Broken', render() { throw new Error('host bug'); }, toText() { throw new Error('host bug'); }, validate() { throw new Error('host bug'); } });
    assert.strictEqual(draw('Before.\n\n:::broken:::\n\nAfter.'), '<p>Before.</p><p>After.</p>', 'a host\'s bug costs its block, never the page');
    assert.strictEqual(text('Before.\n\n:::broken:::\n\nAfter.'), 'Before.\nAfter.');
    assert.deepStrictEqual(wrong(':::broken:::'), ['broken could not be checked']);

    const refused = (spec, words) => assert.throws(() => blocks.register(spec), (err) => err instanceof TypeError && err.message.includes(words), words);
    refused({ name: 'poll', title: 'Again', render: () => '' }, 'there is a block called "poll" already');
    refused({ name: 'figure', title: 'Mine', render: () => '' }, 'already');
    refused({ name: 'Bad-Name', title: 'X', render: () => '' }, 'a block name is a-z');
    refused({ name: 'norender', title: 'X' }, 'needs render');
    refused({ name: 'notitle', render: () => '' }, 'needs a title');
    refused({ name: 'badtype', title: 'X', render: () => '', settings: { a: { type: 'html' } } }, 'the type is text, number');
    refused({ name: 'nochoices', title: 'X', render: () => '', settings: { a: { type: 'choice' } } }, 'a choice needs its choices');
    assert.ok(!blocks.TYPE_NAMES.includes('norender'), 'a refused block is not half there');
});
