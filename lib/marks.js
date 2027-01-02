'use strict';
/**
 * openvibe-publishing/marks — icons and logos anywhere in a post's words (2027-01-02, the owner: "how to add icons and
 * branding … custom icons interconnected with openvibe.design … more powerful and versatile and intuitive to use").
 *
 *   [[icon:twitch]] Twitch            finds the name in every set: our own icons first, then brands, AI apps, our sites
 *   [[brand:x]]  [[ai:Claude]]  [[site:Live]]      one set only, for a name that is in two
 *   [[icon:med_…]]                    a picture of your own (SVG, PNG) as an icon, kept in OpenVibe.Media
 *   [[icon:live size=l color=accent look=round]]   settings after the name, in any order
 *   [[icon:twitch|Twitch]]            the words with it, kept on one line with the icon
 *
 * It works in prose, headings, lists, table cells, block titles and rows: it is drawn in the finished page's text, never
 * inside a tag's attribute (there it is its words) and never in code. An icon without words is decoration for the eye: a
 * screen reader, a feed and an AI reader get the words beside it only. An unknown name leaves its words, and validate()
 * says which names are near. The icons are openvibe-shared's (glyphs: openvibe.design/icons; brands; ai-marks),
 * an optional peer: without it only the words remain.
 *
 *   draw(html, { urlFor, media })   plain(text)   problems(text) → [message]   find(set, name)   SETTINGS   names()
 */
const shared = (name) => { try { return require('openvibe-shared/' + name); } catch { return null; } };
const glyphs = shared('glyphs'), brands = shared('brands'), ai = shared('ai-marks'), own = shared('mark');

const SETTINGS = Object.freeze({
    size: Object.freeze(['s', 'm', 'l', 'xl']),
    look: Object.freeze(['plain', 'tile', 'round']),
    color: Object.freeze(['brand', 'accent', 'good', 'warn', 'bad', 'muted']),
});
const HEX = /^#[0-9a-f]{6}$/i;
const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;
// The name has no space (the settings start at one); [[ai:Two Words]] keeps its older form in blocks.js.
const TOKEN = /\[\[(icon|brand|site):([A-Za-z0-9][A-Za-z0-9._+-]{0,63})((?:\s+[a-z]+=[#A-Za-z0-9]{1,16}){0,4})\s*(?:\|([^\]|[\n]{1,120}))?\]\]/g;
const OPEN = /\[\[(?:icon|brand|site):[^\]\n]{0,160}(?:\]\]|$)/gm;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (s) => String(s).toLowerCase().replace(/[\s_.]+/g, '-');
const GLYPHS = new Set(glyphs ? (Array.isArray(glyphs.NAMES) ? glyphs.NAMES : Object.keys(glyphs.NAMES || {})) : []);
// What people type for a brand that our list files under another name.
const ALSO = { chrome: 'googlechrome', firefox: 'firefoxbrowser', node: 'nodedotjs', 'node-js': 'nodedotjs', picarto: 'picartodottv', hackernews: 'ycombinator', ok: 'odnoklassniki', twitter: 'x' };

// The word people type first for one of our own icons.
const SAME = { restream: 'share', stream: 'live', broadcast: 'live', viewers: 'eye', views: 'eye', people: 'members', followers: 'members', users: 'members', person: 'user', delete: 'trash', settings: 'gear', time: 'clock',
    date: 'calendar', warning: 'alert', error: 'x-circle', yes: 'check', no: 'close', ok: 'check', new: 'spark', fast: 'zap', computer: 'computer', pc: 'computer', laptop: 'computer', mobile: 'phone', message: 'chat',
    picture: 'image', photo: 'image', clip: 'scissors', recording: 'film', sound: 'volume', secure: 'shield', private: 'lock', public: 'globe', world: 'globe', file: 'file', report: 'clipboard-check', table: 'grid' };
const inner = (html) => { const m = /<svg[\s\S]*<\/svg>/.exec(String(html || '')); return m ? m[0] : ''; };
function brandOf(name) {
    if (!brands) return null;
    const s = slug(name), key = brands.get(s) ? s : ALSO[s] || (brands.fromFa && brands.fromFa(s));
    const b = key && brands.get(key);
    return b ? { set: 'brand', name: key, title: b.title, color: b.hex, svg: brands.svg(key, { color: 'currentColor' }) } : null;
}
function aiOf(name) {
    try {
        if (!ai || !ai.family(name)) return null;
        const svg = inner(ai.mark(name, { label: false }));
        return svg ? { set: 'ai', name, title: name, color: null, svg } : null;
    } catch { return null; }
}
function siteOf(name) {
    const s = slug(name).replace(/^openvibe-/, '');
    if (s === 'openvibe' && own && typeof own.svg === 'function') return { set: 'site', name: s, title: 'OpenVibe', color: null, svg: inner(own.svg({ size: 20 })) };
    let glyph = null;
    try { glyph = glyphs && glyphs.forApp ? glyphs.forApp(s) : null; } catch { glyph = null; }
    const key = typeof glyph === 'string' ? glyph : glyph && glyph.name;
    return key && GLYPHS.has(key) ? { set: 'site', name: s, title: 'OpenVibe.' + s.replace(/(^|-)([a-z])/g, (all, d, c) => c.toUpperCase()), color: null, svg: glyphs.svg(key, { size: 20 }) } : null;
}
function glyphOf(name) {
    if (!glyphs) return null;
    const s = slug(name), same = Object.prototype.hasOwnProperty.call(SAME, s) && GLYPHS.has(SAME[s]) ? SAME[s] : null;
    const key = GLYPHS.has(s) ? s : same || (glyphs.fromFa && glyphs.fromFa(s));
    return key && GLYPHS.has(key) ? { set: 'icon', name: key, title: key.replace(/-/g, ' '), color: null, svg: glyphs.svg(key, { size: 20 }) } : null;
}
/** The icon of a name in a set ('icon' looks in all of them), or null. */
function find(set, name) {
    if (set === 'brand') return brandOf(name);
    if (set === 'ai') return aiOf(name);
    if (set === 'site') return siteOf(name);
    return glyphOf(name) || brandOf(name) || aiOf(name) || siteOf(name);
}

/** How light a colour is, 0 to 1 (WCAG's relative luminance). */
function light(hex) {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function settingsOf(text) {
    const out = {}, wrong = [];
    for (const [, key, value] of String(text || '').matchAll(/([a-z]+)=(\S+)/g)) {
        const k = key === 'colour' ? 'color' : key;
        if (!Object.prototype.hasOwnProperty.call(SETTINGS, k)) wrong.push('an icon has no setting "' + key + '"; it has size, look and color');
        else if (SETTINGS[k].includes(value) || (k === 'color' && HEX.test(value))) out[k] = value;
        else wrong.push(key + ' is ' + SETTINGS[k].join(', ') + (k === 'color' ? ' or a colour like #9146ff' : '') + ', not "' + value + '"');
    }
    return { set: out, wrong };
}

function html(all, set, name, rest, words, opts) {
    const s = settingsOf(rest).set, label = words ? words.trim() : '';
    let pic = '', color = null, look = s.look || 'plain';
    if (MEDIA_ID.test(name)) {
        const m = typeof opts.media === 'function' ? opts.media(name) : {};
        const url = m && !m.broken && typeof opts.urlFor === 'function' ? opts.urlFor(name, m) : null;
        if (!url || !/^(?:https:\/\/|\/)/i.test(url)) return label;
        pic = '<img src="' + esc(url) + '" alt="" loading="lazy" decoding="async">';
    } else {
        const found = find(set, name);
        if (!found || !found.svg) return label; // never the brackets on a page people read: validate() tells the writer
        pic = found.svg.replace(/\s(?:width|height)="[^"]*"/g, '');
        color = found.color;
        if (!s.look && (found.set === 'brand' || found.set === 'ai')) look = 'tile';
    }
    let tone = HEX.test(s.color || '') ? s.color : s.color === 'brand' || (!s.color && color) ? color : null;
    // A black logo (X, GitHub) on a dark page: without a tile it wears the text's colour. On a tile it stands on its own
    // colour, and the drawing on it is white or near-black, whichever can be seen.
    if (tone && look === 'plain' && !HEX.test(s.color || '') && light(tone) < 0.12) tone = null;
    const cls = ['ov-mk', 'ov-mk-' + look, 'ov-mk-' + (s.size || 'm'), !tone && s.color && s.color !== 'brand' ? 'ov-mk-c-' + s.color : ''].filter(Boolean).join(' ');
    const mark = '<span class="' + cls + '"' + (tone ? ' style="--ov-mk:' + esc(tone) + (look === 'plain' ? '' : ';--ov-mk-on:' + (light(tone) > 0.42 ? '#10131a' : '#fff')) + '"' : '') + ' aria-hidden="true">' + pic + '</span>';
    return label ? '<span class="ov-mk-name">' + mark + label + '</span>' : mark;
}

const KEEPS = /^<(\/?)(?:code|pre|script|style|svg|textarea)\b/i;
/** The finished page with its icons drawn in: text only; an attribute gets the words, code stays as it was written. */
function draw(page, opts = {}) {
    if (typeof page !== 'string' || !/\[\[(?:icon|brand|site):/.test(page)) return page;
    let kept = 0;
    return page.split(/(<[^>]*>)/).map((part, i) => {
        if (i % 2) {
            const m = KEEPS.exec(part);
            if (m) kept = Math.max(0, kept + (m[1] ? -1 : 1));
            return part.replace(TOKEN, (all, set, name, rest, words) => (words || '').trim());
        }
        return kept ? part : part.replace(TOKEN, (all, set, name, rest, words) => html(all, set, name, rest, words, opts));
    }).join('');
}

/** A text without its icons: the words they carry stay (a feed, a search document, a heading's name, an AI reader). */
const plain = (text) => String(text == null ? '' : text).replace(TOKEN, (all, set, name, rest, words) => (words || '').trim()).replace(/[ \t]{2,}/g, ' ');

const names = () => ({ icon: [...GLYPHS].sort(), brand: brands ? [...brands.SLUGS].sort() : [], ai: ai && ai.NAMES ? Object.keys(ai.NAMES) : [] });
/** The names most like `name`: those that hold it or start like it, then one or two letters off. */
function near(name) {
    const n = slug(name), all = [...new Set([...names().icon, ...names().brand, ...names().ai.map(slug)])];
    const off = (a, b) => {
        let row = Array.from({ length: b.length + 1 }, (x, i) => i);
        for (let i = 1; i <= a.length; i++) { let last = row[0]++; for (let j = 1; j <= b.length; j++) { const keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1)); last = keep; } }
        return row[b.length];
    };
    return all.map((x) => [x, x.includes(n) || (x.length > 3 && n.includes(x)) ? 0.5 : off(n, x)]).filter(([x, d]) => d <= Math.max(1, Math.floor(n.length / 3)) || d === 0.5)
        .sort((a, b) => a[1] - b[1] || a[0].length - b[0].length).slice(0, 5).map(([x]) => x);
}
/** What is wrong with the icons of a text, in plain words (code is not looked at: the caller blanks it). */
function problems(text) {
    const out = [], good = new Set();
    const s = String(text == null ? '' : text);
    for (const m of s.matchAll(TOKEN)) {
        good.add(m.index);
        out.push(...settingsOf(m[3]).wrong);
        if (MEDIA_ID.test(m[2]) || (!glyphs && !brands) || find(m[1], m[2])) continue;
        const like = near(m[2]);
        out.push('there is no ' + (m[1] === 'icon' ? 'icon' : m[1] === 'brand' ? 'brand' : 'site') + ' called "' + m[2] + '"' + (like.length ? '; near it: ' + like.join(', ') : '') + ' (all of them: openvibe.design/icons)');
    }
    for (const m of s.matchAll(OPEN)) if (!good.has(m.index)) out.push('an icon is [[icon:name]], [[icon:name size=l]] or [[icon:name|words]]: "' + m[0].slice(0, 60) + '" is not one');
    return out;
}

module.exports = { draw, plain, problems, find, near, names, settingsOf, SETTINGS, TOKEN };
