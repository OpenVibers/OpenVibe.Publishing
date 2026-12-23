'use strict';
// A recording in a post: the words are always in the page, the player is the browser's own until blocks-audio.js runs, and a
// recording that is gone leaves its words behind. Real Chrome plays one, where there is a Chrome.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const blocks = require('../lib/blocks');

const ID = 'med_01MAG4TPSY8Y045C2JKG13YYEN';
const md = (attrs, body) => `:::audio{src="${ID}" ${attrs}}\n${body}\n:::`;
const urls = { media: () => ({}), urlFor: (id) => `/o/${id}` };
const timed = md('by="Somebody" when="Dec 22, 9:13 am" seconds="3" peaks="0az9k3b2c1"', '0:00 first <b>words</b>\n0:01.5 and the second line');

{
    const tree = blocks.parse(timed), html = blocks.render(tree, urls);
    assert.deepStrictEqual(blocks.validate(tree), { ok: true, errors: [] });
    assert.ok(html.includes(`<audio controls preload="none" src="/o/${ID}">`), 'the browser\'s own player, with nothing fetched until it is pressed');
    assert.ok(html.includes('first &lt;b&gt;words&lt;/b&gt;') && html.includes('data-at="1.5"'), 'the words, escaped, each with its second');
    assert.ok(html.includes('aria-label="Play: Somebody · Dec 22, 9:13 am"') && html.includes('0:03'));
    assert.strictEqual((html.match(/M[\d.]+ [\d.]+v[\d.]+/g) || []).length, 20, 'ten bars, drawn twice');
    assert.strictEqual(blocks.toText(tree), 'Somebody · Dec 22, 9:13 am:\nfirst <b>words</b> and the second line', 'a feed and a search get the words without the clock');
    assert.strictEqual(blocks.serialize(blocks.parse(blocks.serialize(tree))), blocks.serialize(tree));
}
{
    const prose = blocks.parse(md('by="Somebody"', 'plain **bold** words'));
    assert.match(blocks.render(prose, urls), /<blockquote class="ov-audio-words"><p>plain <strong>bold<\/strong> words/, 'words without times are prose');
    for (const media of [() => null, () => ({ broken: true })]) {
        const gone = blocks.render(prose, { ...urls, media });
        assert.ok(gone.includes('no longer available') && gone.includes('bold') && !/<audio|data-ov-audio/.test(gone), 'gone: the words stay');
    }
}
{
    const bad = (attrs) => blocks.validate(blocks.parse(`:::audio{${attrs}}\nwords\n:::`)).errors.map((e) => e.message).join(' ');
    assert.match(bad('by="x"'), /needs src/);
    assert.match(bad('src="https://x.example/a.mp3"'), /Media object id/);
    assert.match(bad(`src="${ID}" peaks="<svg onload=1>"`), /peaks/);
    assert.match(bad(`src="${ID}" seconds="soon"`), /seconds/);
    assert.ok(!blocks.render(blocks.parse(md('peaks="<svg onload=1>"', 'w')), urls).includes('onload'), 'a bad outline is a flat one');
}

/** Three seconds of a quiet tone as a WAV file. */
function wav(seconds = 3, rate = 8000) {
    const n = seconds * rate, b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(600 * Math.sin(i / 6)), 44 + i * 2);
    return b;
}

async function inChrome() {
    let playwright;
    try { playwright = require(process.env.OV_PLAYWRIGHT || 'playwright'); } catch { console.log('audio block: ok (no browser here, so nothing was played)'); return; }
    const exe = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
    const page2 = blocks.render(blocks.parse(`${timed}\n\n${timed.replace('Somebody', 'Another')}`), urls);
    const file = (n) => fs.readFileSync(path.join(__dirname, '..', n));
    const server = http.createServer((q, r) => {
        if (q.url.startsWith('/o/')) {
            const all = wav(), m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
            if (!m) { r.writeHead(200, { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': all.length }); return r.end(all); }
            const from = Number(m[1]), to = m[2] ? Number(m[2]) : all.length - 1;
            r.writeHead(206, { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${all.length}`, 'content-length': to - from + 1 });
            return r.end(all.subarray(from, to + 1));
        }
        if (q.url === '/a.js') { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end(file('blocks-audio.js')); }
        r.writeHead(200, { 'content-type': 'text/html' });
        return r.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${file('blocks.css')}</style><body style="margin:16px">${page2}${q.url === '/plain' ? '' : '<script src="/a.js" defer></script>'}`);
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await playwright.chromium.launch({ ...(exe ? { executablePath: exe } : {}), args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
        await page.goto(`${base}/plain`);
        assert.ok(await page.locator('audio').first().isVisible() && !(await page.locator('.ov-audio-play').first().isVisible()), 'without the script the browser\'s own player shows');
        await page.goto(base);
        const one = page.locator('.ov-audio').nth(0), two = page.locator('.ov-audio').nth(1);
        assert.ok(!(await one.locator('audio').isVisible()));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390), 'fits a phone');
        const box = await one.locator('.ov-audio-play').boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44, 'a thumb hits it');
        await one.locator('.ov-audio-play').click();
        await page.waitForFunction(() => document.querySelector('.ov-audio audio').currentTime > 0.2);
        assert.match(await one.locator('.ov-audio-play').getAttribute('aria-label'), /^Pause: Somebody/);
        assert.strictEqual(await one.locator('[data-now]').count(), 1, 'the line being said is lit');
        await two.locator('.ov-audio-line').nth(1).click();
        await page.waitForFunction(() => { const a = document.querySelectorAll('.ov-audio audio'); return a[0].paused && !a[1].paused && a[1].currentTime >= 1.5; });
        assert.match(await one.locator('.ov-audio-play').getAttribute('aria-label'), /^Play: Somebody/, 'one at a time');
        await page.waitForFunction(() => document.querySelectorAll('.ov-audio audio')[1].paused, null, { timeout: 10000 });
        assert.strictEqual(await two.locator('[data-now]').count(), 0, 'at the end it is as it was');
        assert.strictEqual(await two.locator('.ov-audio-time').textContent(), '0:03');
        if (process.env.SHOT) { await one.locator('.ov-audio-line').nth(1).click(); await page.waitForTimeout(500); await page.screenshot({ path: process.env.SHOT }); }
    } finally { await browser.close(); server.close(); }
    console.log('audio block: ok, played in Chrome');
}
inChrome().catch((e) => { console.error(e); process.exit(1); });
