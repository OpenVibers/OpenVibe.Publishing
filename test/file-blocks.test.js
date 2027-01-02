'use strict';
/**
 * Files in a post (ask 166, layer 4): :::file, :::files, :::chart, the inline [[file:med_…#R12|words]] and numbers read from a
 * file in :::stat / :::stats. The library draws no file: the host's options.file / options.chart / options.number do, and
 * without them a file is a plain link with its name and a number is "not known".
 */
const assert = require('assert');
const { test } = require('node:test');
const blocks = require('openvibe-publishing/blocks');

const M = 'med_01J8ZQ4X3M000000000000000A';
const N = 'med_01J8ZQ4X3M000000000000000B';
const view = (name, more = {}) => ({ v: 1, reader: 1, kind: 'table', id: M, name, mime: 'text/csv', bytes: 2048, title: null,
    facts: [{ label: 'Rows', value: '1,204' }, { label: 'Columns', value: 6 }], text: 'name status\nalice affected', ...more });
const host = (over = {}) => ({ urlFor: (id) => 'https://openvibe.media/o/' + id, fileView: (id) => view(id === M ? 'accounts.csv' : 'errors.log'), ...over });
const messages = (src) => blocks.validate(blocks.parse(src)).errors.map((e) => e.message);

test('a file, a shelf, a chart and an inline file link parse and pass', () => {
    const src = [
        ':::file{src="' + M + '" size="open" title="Affected accounts" caption="From the audit" at="R12" columns="name, status" where="status=affected&region!=eu" sort="-amount" rows="10"}:::',
        'The twelfth row: [[file:' + M + '#R12|the twelfth row]], lines [[file:' + N + '#L40-52]], and [[file:' + N + ']].',
        ':::files{items="' + M + ' ' + N + '" title="Evidence"}:::',
        ':::chart{from="' + M + '" x="day" y="errors" kind="line" caption="Errors a day"}:::',
        ':::file{src="' + M + '" show="mine" who="username"}:::',
    ].join('\n');
    const tree = blocks.parse(src);
    assert.deepStrictEqual(tree.children.map((c) => c.type), ['file', 'text', 'files', 'chart', 'file']);
    assert.deepStrictEqual(blocks.validate(tree), { ok: true, errors: [] });
    assert.strictEqual(tree.children[0].attrs.where, 'status=affected&region!=eu');
});

test('validate says every mistake in plain words and names an attribute it does not know', () => {
    const got = messages([
        ':::file{src="med_nope" size="huge" colour="red" at="R0" rows="1e9" sort="-" show="all"}:::',
        ':::file{src="' + M + '" at="L52-40" columns="a,b=c" where="no condition" title}:::',
        ':::file{src="' + M + '" show="mine"}:::',
        ':::file{src="' + M + '" who="username"}:::',
        ':::file{src="' + M + '"}\nwords inside\n:::',
        ':::files{items="' + M + ' javascript:alert(1)" onclick="x"}:::',
        ':::files{items="' + Array.from({ length: 51 }, () => M).join(' ') + '"}:::',
        ':::chart{from="' + M + '" x="day" kind="pie"}:::',
        ':::file{}:::',
        'See [[file:med_123|this]] and [[file:' + M + '#R0|that]].',
    ].join('\n'));
    const want = [
        'file src must be a Media object id (med_...)',
        'file size must be card, open or chip',
        'file does not know the attribute "colour"',
        'file at must be a row R12, lines L40-52, a page P3, a path /like/this or a time 1:23',
        'file rows must be a number from 1 to 200',
        'file sort needs a column name',
        'file show must be mine',
        'file at ends before it starts',
        'file columns is a column name: no , = & { } < or >',
        'file where is "column=value" (or column!=value), several joined by &',
        'file title needs a value',
        'file show="mine" needs who: the column that holds the OpenVibe name or id',
        'file who only counts with show="mine"',
        'file takes no words inside: write them in caption="…"',
        'files items "javascript:alert(1)" is not a Media object id (med_...)',
        'files does not know the attribute "onclick"',
        'files items holds more than 50 files',
        '"chart" needs y',
        'chart kind must be bar, line or share',
        '"file" needs src',
        'a file link is [[file:med_…#R12|words]]: "[[file:med_123|this" is not one',
        'the place in the file link to ' + M + ' must be a row R12, lines L40-52, a page P3, a path /like/this or a time 1:23',
    ];
    for (const w of want) assert.ok(got.includes(w), 'missing: ' + w + '\n got: ' + got.join(' | '));
});

test('the host draws the file and gets only the attributes it knows, with good values', () => {
    const asked = [];
    const html = blocks.render(blocks.parse(':::file{src="' + M + '" size="card" at="R0" colour="red" constructor="x" rows="10" where="a=b"}:::'),
        host({ file: (id, attrs) => { asked.push([id, attrs]); return '<div class="drawn">card</div>'; } }));
    assert.strictEqual(html, '<div class="drawn">card</div>');
    assert.deepStrictEqual(asked, [[M, { src: M, size: 'card', rows: '10', where: 'a=b' }]]);
    assert.ok(Object.isFrozen(asked[0][1]));
});

test('without a host, or when it says null or throws, a file is a plain link with its name', () => {
    const tree = blocks.parse(':::file{src="' + M + '" caption="The <b>audit</b>"}:::');
    for (const file of [undefined, () => null, () => '', () => 42, () => { throw new Error('down'); }]) {
        const html = blocks.render(tree, host({ file }));
        assert.match(html, /<a class="ov-file-link" href="https:\/\/openvibe\.media\/o\/med_01J8ZQ4X3M000000000000000A" rel="noopener">accounts\.csv<\/a>/);
        assert.match(html, /<figcaption>The &lt;b&gt;audit&lt;\/b&gt;<\/figcaption>/);
    }
    // No model and no link: the name is the title, or "File"; a javascript: link is never written.
    const bare = blocks.render(blocks.parse(':::file{src="' + M + '" title="<script>x</script>"}:::'), { urlFor: () => 'javascript:alert(1)' });
    assert.ok(!bare.includes('<script>') && !bare.includes('javascript:'), bare);
    assert.match(bare, /<span class="ov-file-link">&lt;script&gt;x&lt;\/script&gt;<\/span>/);
    assert.match(blocks.render(blocks.parse(':::file{src="' + M + '"}:::'), {}), /<span class="ov-file-link">File<\/span>/);
    // A src that is not a Media id draws nothing and asks no host.
    assert.strictEqual(blocks.render(blocks.parse(':::file{src="https://evil.example/x"}:::'), host({ file: () => { throw new Error('asked'); } })), '');
});

test('show="mine" keeps the file private: its plain form links nowhere, its words stay out of feeds', () => {
    const mine = blocks.parse(':::file{src="' + M + '" show="mine" who="username"}:::');
    const plain = blocks.render(mine, host());
    assert.ok(!plain.includes('href='), plain);
    assert.match(plain, /accounts\.csv/);
    let asked = null;
    blocks.render(mine, host({ file: (id, attrs) => { asked = attrs; return null; } }));
    assert.deepStrictEqual(asked, { src: M, show: 'mine', who: 'username' });
    const text = blocks.toText(mine, host());
    assert.match(text, /accounts\.csv/);
    assert.match(text, /Rows: 1,204/);
    assert.ok(!text.includes('alice'), text);
    // show="mine" without who is never drawn whole by the host, and links nowhere either.
    const half = blocks.parse(':::file{src="' + M + '" show="mine"}:::');
    assert.ok(!blocks.render(half, host({ file: () => '<table>everyone</table>' })).includes('everyone'));
    assert.ok(!blocks.render(half, host()).includes('href='));
    assert.ok(!blocks.toText(half, host()).includes('alice'));
});

test('a shelf lists its files through the host in their line size, with the count and size', () => {
    const tree = blocks.parse(':::files{items="' + M + ', ' + N + '" title="Evidence"}:::');
    const sizes = [];
    const drawn = blocks.render(tree, host({ file: (id, attrs) => { sizes.push(attrs.size); return id === M ? '<i>one</i>' : null; } }));
    assert.deepStrictEqual(sizes, ['line', 'line']);
    assert.match(drawn, /<p class="ov-files-head">2 files, 4 KB<\/p>/);
    assert.match(drawn, /<li><i>one<\/i><\/li><li><figure class="ov-file-plain ov-file-line"[^>]*><a class="ov-file-link"[^>]*>errors\.log<\/a>/);
    assert.match(blocks.render(tree, {}), /<p class="ov-files-head">2 files<\/p>/);
});

test('a chart is the host\'s; without one it is a link to its file', () => {
    const tree = blocks.parse(':::chart{from="' + M + '" x="day" y="errors" kind="bar" oops="1"}:::');
    let asked = null;
    assert.strictEqual(blocks.render(tree, host({ chart: (attrs) => { asked = attrs; return '<svg></svg>'; } })), '<svg></svg>');
    assert.deepStrictEqual(asked, { from: M, x: 'day', y: 'errors', kind: 'bar' });
    const plain = blocks.render(tree, host({ chart: () => null }));
    assert.match(plain, /<figure class="ov-file-plain ov-chart"[^>]*><a class="ov-file-link"[^>]*>accounts\.csv<\/a><figcaption>Chart of errors by day<\/figcaption>/);
});

test('an inline file link is a chip by the host, else a link with its words; code keeps it as written', () => {
    const tree = blocks.parse('See [[file:' + M + '#R12|row <12> & "more"]], [[file:' + N + ']] and `[[file:' + M + ']]`.\n\n```\n[[file:' + N + ']]\n```');
    const chips = [];
    const html = blocks.render(tree, host({ file: (id, attrs) => { chips.push([id, attrs]); return null; } }));
    assert.deepStrictEqual(chips, [[M, { size: 'chip', at: 'R12', text: 'row <12> & "more"' }], [N, { size: 'chip' }]]);
    assert.match(html, /<a class="ov-file-chip" href="https:\/\/openvibe\.media\/o\/med_01J8ZQ4X3M000000000000000A" data-media-id="med_01J8ZQ4X3M000000000000000A" data-at="R12" rel="noopener">row &lt;12&gt; &amp; &quot;more&quot;<\/a>/);
    assert.match(html, /<a class="ov-file-chip"[^>]*>errors\.log<\/a>/);
    assert.match(html, /<code>\[\[file:med_01J8ZQ4X3M000000000000000A\]\]<\/code>/);
    assert.match(html, /<pre><code>\[\[file:med_01J8ZQ4X3M000000000000000B\]\]/);
    assert.match(blocks.render(tree, host({ file: (id, a) => '<b data-at="' + (a.at || '') + '">chip</b>' })), /See <b data-at="R12">chip<\/b>/);
    // A place that is not one is dropped, never handed on.
    assert.match(blocks.render(blocks.parse('[[file:' + M + '#R0|x]]'), {}), /<span class="ov-file-chip" data-media-id="[^"]+">x<\/span>/);
});

test('a number read from a file is the host\'s answer, or "not known": never a wrong number', () => {
    const src = [
        ':::stats{from="' + M + '" title="Who is affected"}',
        'Affected: {rows where status=affected}',
        'Paid out: {sum amount} → {sum amount where status=paid}',
        'Odd: {median x}',
        'Plain: 12',
        ':::',
        ':::stat{from="' + M + '" value="rows" label="accounts in the file"}:::',
    ].join('\n');
    const tree = blocks.parse(src);
    const asked = [];
    const number = (id, expr, parsed) => {
        asked.push([id, expr, parsed]);
        return { 'rows where status=affected': 1204, 'sum amount': '€ 3,410.50', rows: 98765 }[expr] ?? null;
    };
    const html = blocks.render(tree, { number });
    assert.match(html, /Affected<\/span><span class="ov-stats-nums"><span class="ov-stats-value">1,204</);
    assert.match(html, /<span class="ov-stats-from">€ 3,410\.50<\/span><span class="ov-stats-arrow" aria-label="to">→<\/span><span class="ov-stats-value">not known</);
    assert.match(html, /Odd<\/span><span class="ov-stats-nums"><span class="ov-stats-value">not known</);
    assert.match(html, /Plain<\/span><span class="ov-stats-nums"><span class="ov-stats-value">12</);
    assert.match(html, /<span class="ov-stat-value">98,765<\/span>/);
    assert.deepStrictEqual(asked[0], [M, 'rows where status=affected', { op: 'rows', column: null, where: [{ column: 'status', op: '=', value: 'affected' }] }]);
    assert.ok(!asked.some(([, e]) => e === 'median x'), 'an expression it cannot read is not asked');
    assert.strictEqual(blocks.toText(tree, { number }), 'Who is affected\nAffected: 1,204\nPaid out: € 3,410.50 → not known\nOdd: not known\nPlain: 12\n98,765 accounts in the file');

    // Anything but a finite number or a short string with a digit is not known: NaN, Infinity, objects, promises, throws, words.
    for (const answer of [NaN, Infinity, {}, [1], Promise.resolve(5), 'lots', '9'.repeat(41), undefined]) {
        assert.match(blocks.render(tree, { number: () => answer }), /Affected<\/span><span class="ov-stats-nums"><span class="ov-stats-value">not known</, String(answer));
    }
    assert.match(blocks.render(tree, { number: () => { throw new Error('down'); } }), /<span class="ov-stat-value">not known<\/span>/);
    assert.match(blocks.render(tree, {}), /<span class="ov-stat-value">not known<\/span>/);
    // A host's string is text: escaped.
    assert.match(blocks.render(tree, { number: () => '<b>1</b>' }), /&lt;b&gt;1&lt;\/b&gt;/);
    // Without from, braces are what the author wrote.
    assert.match(blocks.render(blocks.parse(':::stats\nScore: {x}\n:::'), { number: () => 1 }), /<span class="ov-stats-value">\{x\}</);
    // A stats from that is not a Media id reads nothing.
    assert.match(blocks.render(blocks.parse(':::stats{from="x"}\nA: {rows}\n:::'), { number: () => 1 }), /not known/);
    assert.ok(messages(':::stats{from="x"}\nA: {rows}\n:::').includes('stats from must be a Media object id (med_...)'));
    assert.ok(messages(src).includes('stats: "{median x}" is not a number it can read; write {rows}, {rows where column=value} or {sum column}'));
});

test('numberExpression reads rows, sum, avg, min and max with where; nothing else', () => {
    assert.deepStrictEqual(blocks.numberExpression('sum total paid where status = paid&year!=2025'), {
        op: 'sum', column: 'total paid', where: [{ column: 'status', op: '=', value: 'paid' }, { column: 'year', op: '!=', value: '2025' }],
    });
    assert.deepStrictEqual(blocks.numberExpression(' rows '), { op: 'rows', column: null, where: [] });
    for (const bad of ['', 'sum', 'rows amount', 'median x', 'rows where', 'rows where x', 'sum a,b', 'x'.repeat(201), null, 42]) {
        assert.strictEqual(blocks.numberExpression(bad), null, String(bad));
    }
});

test('toText gives a file\'s name, facts and plain words, a shelf\'s names, a chart\'s words', () => {
    const tree = blocks.parse([
        ':::file{src="' + M + '" caption="The audit"}:::',
        'Row [[file:' + M + '#R12|twelve]] and [[file:' + N + ']].',
        ':::files{items="' + M + ' ' + N + '"}:::',
        ':::chart{from="' + N + '" x="day" y="errors"}:::',
    ].join('\n'));
    assert.strictEqual(blocks.toText(tree, host()), [
        'accounts.csv', 'The audit', 'Rows: 1,204 · Columns: 6', 'name status\nalice affected',
        'Row twelve and errors.log.',
        '2 files', 'accounts.csv: Rows: 1,204 · Columns: 6', 'errors.log: Rows: 1,204 · Columns: 6',
        'Chart of errors by day, from errors.log',
    ].join('\n'));
    assert.strictEqual(blocks.toText(blocks.parse(':::file{src="' + M + '"}:::')), 'File');
    // A model's problem is said; its words are cut at 8 KB; a broken model is no model.
    const long = blocks.toText(blocks.parse(':::file{src="' + M + '"}:::'), { fileView: () => view('big.txt', { text: 'x'.repeat(20000), problem: 'Cut at 200 rows.' }) });
    assert.ok(long.includes('Cut at 200 rows.') && long.length < 8192 + 100, String(long.length));
    for (const fileView of [() => 'nope', () => [], () => Promise.resolve(view('a')), () => { throw new Error('down'); }]) {
        assert.strictEqual(blocks.toText(blocks.parse(':::file{src="' + M + '"}:::'), { fileView }), 'File');
    }
});

test('serialize writes file blocks back so they parse the same, a " in a title too', () => {
    const src = [
        ':::file{src="' + M + '" title=\'The "affected" list\' where="status=affected" show="mine" who="username"}:::',
        '',
        'See [[file:' + M + '#R12|the row]].',
        '',
        ':::files{items="' + M + ' ' + N + '"}:::',
        ':::chart{from="' + M + '" x="day" y="errors"}:::',
        ':::stats{from="' + M + '"}',
        'Affected: {rows where status=affected}',
        ':::',
    ].join('\n');
    const tree = blocks.parse(src);
    assert.strictEqual(tree.children[0].attrs.title, 'The "affected" list');
    assert.deepStrictEqual(blocks.parse(blocks.serialize(tree)), tree);
    assert.strictEqual(blocks.serialize(tree), src + '\n');
});

test('mediaIds names every Media object a body names, with the block it stands in; code names none', () => {
    const src = [
        ':::figure{src="' + M + '" alt="A"}:::',
        ':::gallery{items="' + M + ' ' + N + '"}:::',
        ':::section{id="s"}',
        ':::file{src="' + N + '"}:::',
        'Inline [[file:' + N + '#R2|row]] and `[[file:' + M + ']]`.',
        ':::',
        ':::chart{from="' + M + '" x="a" y="b"}:::',
        ':::stats{from="' + N + '"}\nA: {rows}\n:::',
        ':::figure{src="' + M + '"}:::',
        ':::figure{src="med_short"}:::',
        '```',
        ':::file{src="' + M + '"}:::',
        '```',
    ].join('\n');
    const want = [
        { id: M, block: 'figure', attr: 'src' }, { id: M, block: 'gallery', attr: 'items' }, { id: N, block: 'gallery', attr: 'items' },
        { id: N, block: 'file', attr: 'src' }, { id: N, block: 'text', attr: null }, { id: M, block: 'chart', attr: 'from' }, { id: N, block: 'stats', attr: 'from' },
    ];
    assert.deepStrictEqual(blocks.mediaIds(src), want);
    assert.deepStrictEqual(blocks.mediaIds(blocks.parse(src)), want);
    for (const bad of [null, undefined, 42, {}, [], { type: 'root', children: [null, 'x', { attrs: 'nope' }] }]) assert.deepStrictEqual(blocks.mediaIds(bad), []);
    // A body nested ten thousand blocks deep is read without running out of stack.
    const deep = ':::section\n'.repeat(10000) + ':::file{src="' + M + '"}:::';
    assert.deepStrictEqual(blocks.mediaIds(deep), [{ id: M, block: 'file', attr: 'src' }]);
});
