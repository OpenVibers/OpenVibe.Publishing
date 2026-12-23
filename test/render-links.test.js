'use strict';
// The renderer checks every link it writes itself, not only the ones the author typed: an image credit (an imported
// Commons or Openverse author), a byline, a patch-notes commit, the reactions form and a media address all come from
// the caller, and a caller that skipped its own check must still not get a clickable script.
const assert = require('assert');
const blocks = require('../lib/blocks');
const { renderMarkdown, safeHref } = require('../lib/ssr');

const MED = 'med_01HZY4K8Q2M3N4P5R6S7T8V9W0';
const SUBJ = 'usr_01HZY4K8Q2M3N4P5R6S7T8V9W0';
// A browser drops a tab, a newline or a carriage return anywhere in an address, so "/\t/evil.example" is
// "//evil.example": another site, where the reactions form would send its CSRF token.
const BAD = ['javascript:alert(1)', ' javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', '//evil.example/x',
    '/\t/evil.example/x', '/\n/evil.example/x', '/\r\\evil.example/x', '/\u0000/x', 42, null];
const source = [
    ':::figure{src="' + MED + '" alt="A cat"}\n:::',
    ':::section{id="one" by="' + SUBJ + '" react}\n## One\nWords.\n:::',
    ':::patchnotes{from="2026-12-01" to="2026-12-08"}\n:::',
    ':::audio{src="' + MED + '" by="Ana"}\n0:01 hello\n:::',
].join('\n');
const page = (url) => blocks.render(blocks.parse(source), {
    media: () => ({ width: 10, height: 10, credit: { kind: 'source', author: 'Jane', authorUrl: url, licence: 'CC BY 4.0', licenceUrl: url } }),
    urlFor: () => url,
    person: () => ({ name: 'Ana', url }),
    patchNotes: () => [{ site: 'openvibe.blog', commits: [{ sha: 'abc1234', url, title: 'A fix' }] }],
    reactionAction: url,
    signedIn: true,
    csrf: 'tok',
});

for (const bad of BAD) {
    const html = page(bad);
    const label = JSON.stringify(bad);
    assert.doesNotMatch(html, /(href|src|action)="\s*(javascript|data|vbscript):/i, label);
    assert.doesNotMatch(html, /(href|src|action)="\/[\t\n\r]*[/\\]/, label);
    assert.doesNotMatch(html, /evil\.example/, label);
    // The words stay, only the link goes.
    assert.match(html, /<span class="ov-media-credit">Jane · CC BY 4\.0<\/span>|This media is no longer available\./, label);
    assert.match(html, /<p class="ov-section-by">by Ana<\/p>/, label);
    assert.match(html, /<li><code>abc1234<\/code> A fix<\/li>/, label);
    // Signed in but no safe place to post: the counts show, with no form and no "Sign in" nudge (no
    // reactionAction at all still posts to the page itself, below).
    if (bad) {
        assert.doesNotMatch(html, /<form class="ov-reactions"/, label);
        assert.doesNotMatch(html, /Sign in to react/, label);
        assert.match(html, /<div class="ov-reactions" data-section="one">/, label);
    }
    assert.match(html, /This media is no longer available\./, label);
    assert.match(html, /This recording is no longer available\./, label);
}

// Good links are unchanged: https, a path on this site, a fragment.
{
    const html = page('https://commons.wikimedia.org/wiki/User:Jane');
    assert.match(html, /<img src="https:\/\/commons\.wikimedia\.org\/wiki\/User:Jane"/);
    assert.match(html, /<a href="https:\/\/commons\.wikimedia\.org\/wiki\/User:Jane" rel="nofollow ugc noopener">Jane<\/a>/);
    assert.match(html, /by <a href="https:\/\/commons\.wikimedia\.org\/wiki\/User:Jane" rel="author">Ana<\/a>/);
    assert.match(html, /<a href="https:\/\/commons\.wikimedia\.org\/wiki\/User:Jane" rel="noopener"><code>abc1234<\/code><\/a>/);
    assert.match(html, /<audio controls preload="none" src="https:\/\/commons/);
}
{
    const html = page('/p/post-1/react');
    assert.match(html, /<form class="ov-reactions" method="post" action="\/p\/post-1\/react"/);
}
// No reactionAction is the page itself, as before.
{
    const html = blocks.render(blocks.parse(':::section{id="s" react}\nx\n:::'), { signedIn: true });
    assert.match(html, /<form class="ov-reactions" method="post" action=""/);
}

// creditLine is exported and called on its own by sites: the same rule holds there.
assert.strictEqual(blocks.creditLine({ kind: 'source', author: 'Jane', authorUrl: 'javascript:alert(1)' }), 'Jane');
assert.match(blocks.creditLine({ kind: 'source', author: 'Jane', authorUrl: 'https://x.example/j' }), /^<a href="https:\/\/x\.example\/j"/);

// The media module's own <figure> (Wiki calls it directly) keeps the same rule.
{
    const { figureHtml } = require('../lib/media');
    const att = { mediaId: MED, state: 'ok', alt: 'A cat', caption: 'Our cat' };
    for (const bad of BAD) {
        const html = figureHtml(att, { urlFor: () => bad });
        assert.doesNotMatch(html, /<img/, JSON.stringify(bad));
        assert.match(html, /data-state="unresolved"[\s\S]*This media is no longer available\.[\s\S]*Our cat/, JSON.stringify(bad));
    }
    assert.match(figureHtml(att, { urlFor: () => 'https://openvibe.media/o/x' }), /<img src="https:\/\/openvibe\.media\/o\/x"/);
}

// One rule for Markdown links and block links.
for (const bad of BAD) assert.strictEqual(safeHref(bad), null, JSON.stringify(bad));
for (const good of ['https://a.example', 'http://a.example', 'mailto:a@b.example', '/x', '#top']) assert.strictEqual(safeHref(good), good);
assert.doesNotMatch(renderMarkdown('[x](javascript:alert(1))'), /href=/);
assert.match(renderMarkdown('[x](/docs)'), /href="\/docs"/);

console.log('render-links: ok');
