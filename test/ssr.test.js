'use strict';
const assert = require('assert');
const ssr = require('../lib/ssr');
const { diffText } = require('../lib/diff');
const { suite } = require('./helpers/db');

const { test, run } = suite();

test('markdown tables (12-10: the dev blog\'s results table came out as pipes): header, alignment as classes, escaped cells', () => {
    const html = ssr.renderMarkdown(['| | Old | New |', '|---|:---:|---:|', '| **HLS** | never <b> | 1.2 s |', '| JSMPEG | `x` | ok \\| yes |', '', 'after'].join('\n'));
    assert.strictEqual(html, '<div class="md-table"><table><thead><tr><th></th><th class="md-center">Old</th><th class="md-right">New</th></tr></thead>'
        + '<tbody><tr><td><strong>HLS</strong></td><td class="md-center">never &lt;b&gt;</td><td class="md-right">1.2 s</td></tr>'
        + '<tr><td>JSMPEG</td><td class="md-center"><code>x</code></td><td class="md-right">ok | yes</td></tr></tbody></table></div>\n<p>after</p>');
    assert.doesNotMatch(ssr.renderMarkdown('| a |\n|---|\n| b |'), /style=/, 'never an inline style (strict CSPs)');
    assert.strictEqual(ssr.renderMarkdown('a | b in prose\nnot a table'), '<p>a | b in prose<br>\nnot a table</p>', 'a pipe in prose stays prose');
    assert.match(ssr.renderMarkdown('Before\n| h |\n|---|\n| c |'), /<p>Before<\/p>\n<div class="md-table">/, 'a table ends the paragraph before it');
});

test('markdown soft breaks (12-10): off by default; on, a newline is a space and two spaces or a backslash break the line', () => {
    assert.strictEqual(ssr.renderMarkdown('one line\nnext line'), '<p>one line<br>\nnext line</p>', 'today\'s behaviour unchanged');
    assert.strictEqual(ssr.renderMarkdown('one line\nnext line', { softBreaks: true }), '<p>one line next line</p>');
    assert.strictEqual(ssr.renderMarkdown('keep  \nbreak\\\nback', { softBreaks: true }), '<p>keep<br> break<br> back</p>');
    assert.strictEqual(ssr.renderMarkdown('- item one\n  goes on', { softBreaks: true }), '<ul><li>item one goes on</li></ul>');
});

test('html`` escapes interpolations unless raw()', () => {
    const name = '<img src=x onerror=alert(1)>';
    const out = String(ssr.html`<h1>${name}</h1>${ssr.raw('<em>ok</em>')}${null}${['a', '<b>']}`);
    assert.strictEqual(out, '<h1>&lt;img src=x onerror=alert(1)&gt;</h1><em>ok</em>a&lt;b&gt;');
    assert.strictEqual(ssr.escapeHtml(`"'&`), '&quot;&#39;&amp;');
});

test('markdown: the supported subset renders; raw HTML and unsafe links do not', () => {
    const src = [
        '# Title', '', 'Some **bold**, *em*, ~~gone~~ and `code <x>`.', '',
        '- one', '- two', '', '1. first', '2. second', '', '> quoted', '', '---', '',
        '```js', 'const a = "<b>";', '```', '',
        '[site](https://openvibe.wiki/p) [bad](javascript:alert(1)) <script>alert(1)</script>',
        'Bare https://example.org/x?a=1&b=2.',
    ].join('\n');
    const html = ssr.renderMarkdown(src);
    assert.match(html, /<h2>Title<\/h2>/, '# is demoted: the page owns <h1>');
    assert.match(html, /<strong>bold<\/strong>, <em>em<\/em>, <del>gone<\/del> and <code>code &lt;x&gt;<\/code>/);
    assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
    assert.match(html, /<ol><li>first<\/li><li>second<\/li><\/ol>/);
    assert.match(html, /<blockquote><p>quoted<\/p><\/blockquote>/);
    assert.match(html, /<pre><code class="language-js">const a = &quot;&lt;b&gt;&quot;;<\/code><\/pre>/);
    assert.match(html, /<a href="https:\/\/openvibe.wiki\/p" rel="nofollow ugc noopener">site<\/a>/);
    assert.doesNotMatch(html, /href="javascript/);
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /<a href="https:\/\/example.org\/x\?a=1&amp;b=2" rel="nofollow ugc noopener">https:\/\/example.org\/x\?a=1&amp;b=2<\/a>\./);
    assert.match(ssr.renderMarkdown('[a](/local)', { rel: 'noopener' }), /<a href="\/local" rel="noopener">a<\/a>/);
    assert.doesNotMatch(ssr.renderMarkdown('[a](//evil.test)'), /<a /);
    assert.doesNotMatch(ssr.renderMarkdown('[x](https://a.test/"onmouseover="alert(1))'), /" onmouseover|"onmouseover="alert/);
});

test('markdown: pathological input renders in linear time (no ReDoS)', () => {
    let codeRuns = '';
    for (let k = 1; codeRuns.length < 60000; k++) codeRuns += `a${'`'.repeat(k)}`;
    const cases = {
        heading: `# a${' '.repeat(6000)}x`,
        fence: `\`\`\`${' '.repeat(60000)}!`,
        strong: '**x '.repeat(40000),
        underscore: ' __x'.repeat(40000),
        strike: '~~x '.repeat(40000),
        codeRuns,
    };
    for (const [name, src] of Object.entries(cases)) {
        const started = Date.now();
        ssr.renderMarkdown(src);
        const ms = Date.now() - started;
        assert.ok(ms < 1000, `renderMarkdown ${name} took ${ms}ms`);
    }
    const started = Date.now();
    ssr.markdownToText('['.repeat(100000));
    assert.ok(Date.now() - started < 1000, `markdownToText took ${Date.now() - started}ms`);
});

test('markdown: code spans, emphasis and headings keep their meaning', () => {
    assert.strictEqual(ssr.renderMarkdown('# Title ##  '), '<h2>Title</h2>');
    assert.strictEqual(ssr.renderMarkdown('## a # b #'), '<h3>a # b</h3>');
    assert.strictEqual(ssr.renderMarkdown('```  js  \nx\n```'), '<pre><code class="language-js">x</code></pre>');
    assert.strictEqual(ssr.renderMarkdown('``a`b`` and `c` ``d`'), '<p><code>a`b</code> and <code>c</code> `<code>d</code></p>');
    assert.strictEqual(ssr.renderMarkdown('**a** **b **c** ~~d~~ x__y__ __z__'), '<p><strong>a</strong> <strong>b **c</strong> <del>d</del> x__y__ <strong>z</strong></p>');
    assert.strictEqual(ssr.markdownToText('[a [b](https://x.test) c'), '[a b c');
});

test('terms hook sees the completed HTML and can return mentions for JSON-LD', () => {
    const seen = [];
    const hook = (html, opts) => {
        seen.push({ html, opts });
        return { html: html.replace('</p>', ' <a href="https://openvibe.live/">OpenVibe.Live</a></p>'), mentions: [{ id: 'site:live', label: 'OpenVibe.Live', url: 'https://openvibe.live/' }] };
    };
    const src = 'Use **Connect** and `Connect` in code.\n\n- Connect too';
    const detail = ssr.renderMarkdownWithTerms(src, { rel: 'noopener', headingShift: 0, terms: hook });
    assert.strictEqual(seen.length, 1, 'the hook runs once on the full HTML');
    assert.strictEqual(seen[0].opts.rel, 'noopener');
    assert.strictEqual(seen[0].opts.headingShift, 0);
    assert.match(seen[0].html, /<strong>Connect<\/strong>.*<code>Connect<\/code>/);
    assert.match(seen[0].html, /<ul><li>Connect too<\/li><\/ul>/);
    assert.strictEqual(detail.html, hook(seen[0].html, seen[0].opts).html);
    assert.deepStrictEqual(detail.mentions, [{ id: 'site:live', label: 'OpenVibe.Live', url: 'https://openvibe.live/' }]);
    assert.strictEqual(ssr.renderMarkdown(src, { terms: { linkHtml: (html) => html.replace('Connect', 'Linked') } }).includes('Linked'), true, 'an object with linkHtml works too');
    // A stateful object hook keeps its receiver: extracting linkHtml and calling it bare loses `this`.
    const stateful = {
        calls: 0,
        linkHtml(html, opts) {
            this.calls += 1;
            return { html: html.replace('Connect', `<a data-call="${this.calls}" rel="${opts.rel}">Connect</a>`), mentions: [{ id: 'stateful' }] };
        },
    };
    const statefulOut = ssr.renderMarkdownWithTerms('Connect', { terms: stateful, rel: 'noopener' });
    assert.strictEqual(stateful.calls, 1);
    assert.match(statefulOut.html, /data-call="1" rel="noopener"/);
    assert.deepStrictEqual(statefulOut.mentions, [{ id: 'stateful' }]);

    // The documented Shared adapter supplies the compiled matcher and keeps the shared linker as receiver.
    const matcher = { version: 'v1', terms: [{ id: 'connect', label: 'OpenVibe Connect', url: 'https://connect.openvibe.link/' }] };
    const shared = {
        linkHtml(html, options) {
            assert.strictEqual(this, shared, 'the Shared linker is called with its own receiver');
            assert.strictEqual(options.matcher, matcher, 'the adapter supplies the compiled matcher');
            assert.strictEqual(options.self, 'https://blog.example/connect');
            assert.strictEqual(options.density, 60);
            if (!options.matcher) return { html, mentions: [] };
            return {
                html: html.replace('<p>We use Connect every day.</p>', '<p>We use <a class="ov-term" href="https://connect.openvibe.link/">Connect</a> every day.</p>'),
                mentions: [{ id: 'connect', label: 'OpenVibe Connect', url: 'https://connect.openvibe.link/' }],
            };
        },
    };
    const sharedSrc = '# Connect\n\nWe use Connect every day.\n\n> Connect\n\n`Connect` stays code.\n\n[Connect](https://example.org) stays a link.';
    const sharedOut = ssr.renderMarkdownWithTerms(sharedSrc, {
        terms: ssr.createSharedTermsHook(shared, { matcher, self: 'https://blog.example/connect', density: 60 }),
    });
    assert.match(sharedOut.html, /<p>We use <a class="ov-term" href="https:\/\/connect\.openvibe\.link\/">Connect<\/a> every day\.<\/p>/);
    assert.match(sharedOut.html, /<h2>Connect<\/h2>/, 'headings stay intact');
    assert.match(sharedOut.html, /<blockquote><p>Connect<\/p><\/blockquote>/, 'quotes stay intact');
    assert.match(sharedOut.html, /<code>Connect<\/code> stays code\./, 'code stays intact');
    assert.match(sharedOut.html, /<a href="https:\/\/example\.org" rel="nofollow ugc noopener">Connect<\/a> stays a link\./, 'existing links stay intact');
    assert.deepStrictEqual(sharedOut.mentions, [{ id: 'connect', label: 'OpenVibe Connect', url: 'https://connect.openvibe.link/' }]);
    assert.throws(() => ssr.createSharedTermsHook({}, { matcher }), /shared terms linker with linkHtml is required/);
    assert.throws(() => ssr.createSharedTermsHook(shared, {}), /compiled terms matcher is required/);

    assert.strictEqual(ssr.renderMarkdown('plain'), '<p>plain</p>');
    assert.deepStrictEqual(ssr.renderMarkdownWithTerms('plain').mentions, []);
    assert.throws(() => ssr.renderMarkdown('x', { terms: {} }), /terms must be a function/);
    assert.throws(() => ssr.renderMarkdown('x', { terms: () => ({ nope: true }) }), /terms hook must return/);
});

test('markdownToText and wordCount', () => {
    assert.strictEqual(ssr.markdownToText('# Hi\n\nSome **bold** [link](https://x.test).\n\n```\ncode\n```'), 'Hi Some bold link. code');
    assert.strictEqual(ssr.markdownToText('one two three four', 10), 'one two…');
    assert.strictEqual(ssr.wordCount("It's a rye-bread loaf, 2 kg."), 6);
    assert.strictEqual(ssr.wordCount(''), 0);
});

test('pagination is plain links and clamps out-of-range pages', () => {
    const p = ssr.paginate({ page: 3, perPage: 10, total: 95, href: (n) => `/tags/rye?page=${n}` });
    assert.strictEqual(p.pages, 10);
    assert.strictEqual(p.offset, 20);
    assert.strictEqual(p.prev.href, '/tags/rye?page=2');
    const html = ssr.paginationHtml(p);
    assert.match(html, /<a href="\/tags\/rye\?page=2" rel="prev">/);
    assert.match(html, /<span aria-current="page">3<\/span>/);
    assert.match(html, /<a href="\/tags\/rye\?page=10">10<\/a>/);
    const far = ssr.paginate({ page: 99, perPage: 10, total: 95, href: (n) => `?p=${n}` });
    assert.strictEqual(far.page, 10);
    assert.strictEqual(far.outOfRange, true);
    assert.strictEqual(ssr.paginationHtml(ssr.paginate({ total: 3, href: String })), '');
});

test('breadcrumbs, diff markup and honest <time>', () => {
    const bc = ssr.breadcrumbsHtml([{ name: 'Food', url: '/food' }, { name: '<Rye>', url: '/food/rye' }]);
    assert.strictEqual(bc, '<nav class="ov-breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/food">Food</a></li><li aria-current="page">&lt;Rye&gt;</li></ol></nav>');
    const d = ssr.diffHtml(diffText('a <b>', 'a <i>', { mode: 'word' }));
    assert.match(d, /<del>b<\/del><ins>i<\/ins>/);
    assert.doesNotMatch(d, /<b>/);
    assert.strictEqual(ssr.timeTag(null), '');
    assert.strictEqual(ssr.timeTag('not a date'), '');
    assert.strictEqual(ssr.timeTag('2026-09-20T10:00:00Z'), '<time datetime="2026-09-20T10:00:00.000Z">2026-09-20</time>');
});

run();
