'use strict';
/**
 * openvibe-publishing/blocks — the rich block model shared by OpenVibe.Blog and OpenVibe.Wiki.
 *
 *   const blocks = require('openvibe-publishing/blocks');
 *   const tree = blocks.parse(markdown);       // → { type: 'root', children: [...] }
 *   const check = blocks.validate(tree);       // → { ok, errors: [{ path, message }] }
 *   const html = blocks.render(tree, { ... }); // → server-rendered HTML, complete without script
 *   const text = blocks.toText(tree);          // → plain text for feeds, search and AI readers
 *   const guide = blocks.describe();           // → every block and inline element, its settings and an example (JSON)
 *   blocks.register({ name: 'poll', ... });    // → a host's own block, through the same registry (below)
 *
 * A BODY IS MARKDOWN PLUS BLOCKS. The Markdown stays the source of truth: revisions diff it, and an
 * editor that does not know a block still shows its text (toText). A block is a fenced directive:
 *
 *   :::hero{art="med_..." kicker="Devblog" date="2026-11-09"}
 *   The teaser goes here.
 *   :::
 *
 *   :::section{id="blueprint-rework" by="usr_..." react}
 *   ## Blueprint rework
 *   The prose, and the blocks inside it.
 *   :::figure{src="med_..." alt="The channel header"}
 *   :::
 *   :::
 *
 * Rules:
 *   - A block opens with :::name{attr="value"} and closes with ::: . A block with no body may be
 *     written on one line: :::figure{src="med_..."}: the second ::: closes it.
 *   - ":::" is reserved. Write a backslash before it in prose for a literal one.
 *   - Attributes: key="value", key='value', key=bare (true), key=bare-word (the word).
 *   - A block name is [a-z][a-z0-9_]*.
 *   - Blocks nest: a section holds prose and other blocks.
 *
 * The renderer is server-side and complete without JavaScript. Every block has a plain-HTML form: a
 * section's reactions are a <form> that posts, the patch notes are a <details> a crawler reads, and
 * images are <img> with width, height, alt and loading="lazy" after the first one.
 *
 * Images are Media object ids (med_...). The renderer never guesses a URL: the caller resolves the
 * id and the credit line comes from what Media knows — an AI image says "Made with <model>", an
 * Openverse or Commons image keeps its licence and its author.
 */

const { escapeHtml: esc, renderMarkdown, markdownToText, safeHref } = require('./ssr');

const marks = require('./marks');

// The blocks this model knows are the entries of the registry (below): TYPES and TYPE_NAMES are made from it.
const CALLOUT_TONES = Object.freeze(['info', 'warn', 'tip']);
/** A quote's kind (1.12.2): its look. */
const QUOTE_KINDS = Object.freeze(['report', 'pull', 'chat']);
/** A card's tone: its accent, from the page's own colours. */
const CARD_TONES = Object.freeze(['good', 'info', 'warn', 'bad', 'muted']);
const MEDIA_ID_RE = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;
/** A sound's outline: one character a bar, 0 (silent) to z (loudest). */
const PEAKS_RE = /^[0-9a-z]{8,240}$/;
const CLIP_ID_RE = /^(clp|vod)_[0-9A-HJKMNP-TV-Z]{26}$/;
const SUBJECT_RE = /^(usr|gst)_[0-9A-HJKMNP-TV-Z]{26}$/;
const SAFE_URL_RE = /^https?:\/\//i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** { key: "value" }, { key: 'value' }, { key: bare } (true), { key=bare } (the bare word). */
function parseAttrs(source) {
    const attrs = {};
    const text = String(source == null ? '' : source);
    const re = /([a-z][a-z0-9_-]*)(?:=(?:"([^"]*)"|'([^']*)'|([^\s}]*)))?/g;
    let m;
    while ((m = re.exec(text))) {
        const value = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : true));
        attrs[m[1]] = value;
    }
    return attrs;
}

/** The attribute text of a directive: the inside of its braces. */
function attrsOf(directive) {
    const i = directive.indexOf('{');
    const j = directive.lastIndexOf('}');
    return (i === -1 || j <= i) ? '' : directive.slice(i + 1, j);
}

/**
 * The lines of a body, with the ::: inside a fenced code block hidden from the directive scanner.
 * The hidden marker is put back when the text is read, so a code sample still reads as written.
 */
const HIDDEN = '\u0000';
function maskedLines(source) {
    const lines = String(source == null ? '' : source).split('\n');
    const fence = /^( {0,3})(\x60{3,}|~{3,})/;
    let open = null;
    return lines.map((line) => {
        const m = line.match(fence);
        if (open) {
            if (m && m[2][0] === open[0] && m[2].length >= open.length) { open = null; return line.replace(/:::/g, HIDDEN); }
            return line.replace(/:::/g, HIDDEN);    // inside a code block: never a directive
        }
        if (m) { open = m[2]; return line.replace(/:::/g, HIDDEN); }
        return line;
    });
}

/** The hidden markers back in the text. */
function unhide(value) {
    return String(value == null ? '' : value).split(HIDDEN).join(':::');
}

/**
 * A timeline's or an infobox's rows: one per line (the body is one text node), list markers off. "when: text" splits at
 * the first ": " or " — ", so a time such as 10:45 stays whole (1.6.1; 1.6.0 made a whole timeline one row, split at
 * the first colon).
 */
function rowsOf(node) {
    return (node.children || []).filter((c) => c.type === 'text')
        .flatMap((c) => unhide(c.value).split('\n'))
        .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim())
        .filter(Boolean);
}
function splitRow(row) {
    const m = /^(.+?)(?::\s+|\s+—\s+)(.+)$/.exec(row);
    return m ? [m[1].trim(), m[2].trim()] : null;
}
const WHEN_RE = /^(\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?|\d{1,2}:\d{2})$/;

/** Like splitRow, but require both fields and find the separator in one pass. */
function richPair(row) {
    const separator = row.search(/:\s|\s—\s/);
    if (separator < 0) return null;
    const key = row.slice(0, separator).trim();
    const value = row.slice(separator + (row[separator] === ':' ? 1 : 2)).trim();
    return key && value ? [key, value] : null;
}

function statRow(row) {
    const kv = richPair(row);
    if (!kv) return null;
    const arrow = /→|->/.exec(kv[1]);
    const from = arrow ? kv[1].slice(0, arrow.index).trim() : '';
    if (arrow && !from) return null;

    const tail = arrow ? kv[1].slice(arrow.index + arrow[0].length) : kv[1];
    const badgeStart = tail.lastIndexOf('(');
    let badge = '';
    let value = tail.trim();
    if (badgeStart > 0 && /\s/.test(tail[badgeStart - 1]) && tail.endsWith(')')) {
        const inside = tail.slice(badgeStart + 1, -1);
        if (/^[^()]{1,14}$/.test(inside)) {
            badge = inside.trim();
            value = tail.slice(0, badgeStart).trim();
        }
    }
    return value ? { label: kv[0], from, value, badge } : null;
}

// A | between a row's parts, not the one inside an icon or a file link ([[icon:twitch|Twitch]]).
const PIPE = /\|(?![^[\n]*\]\])/;
/**
 * A row of `marks`: a logo or icon with its name and words. "twitch: Your stream goes there as before", or
 * "twitch | Twitch | words | https://…" (name, words and link may be left out), or just "twitch".
 */
function markRow(row) {
    const raw = row.replace(/^\[\[(?:icon|brand|site|ai):([^\]\s|]+)[^\]]*\]\]\s*/, '$1 ').trim();
    const parts = raw.split(PIPE).map((p) => p.trim());
    let [id, title = '', words = '', href = ''] = parts;
    if (parts.length === 1) { const kv = richPair(raw); if (kv) { id = kv[0]; words = kv[1]; } }
    id = String(id || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(id)) return null;
    if (href && !SAFE_URL_RE.test(href)) return null;
    const found = marks.find('icon', id);
    return { id, title: title || (found && (found.set === 'brand' || found.set === 'ai' || found.set === 'site') ? found.title : ''), words, href, known: Boolean(found) };
}
/** The rows of a marks block: its items="twitch kick", then the rows inside it. */
const marksRows = (node) => listOf((node.attrs || {}).items).concat(rowsOf(node));

// How a picture stands (figure, pic, hero; ratio and focus also in compare and gallery).
const PICTURE = {
    size: ['small', 'text', 'wide', 'full'],            // how much of the page it takes; text is the column of the words
    align: ['left', 'center', 'right'],                 // small ones may have the words beside them
    frame: ['none', 'line', 'shadow', 'browser', 'phone'],
};
const RATIO_RE = /^([1-9]\d{0,3}):([1-9]\d{0,3})$/;
const FOCUS_RE = /^(?:(?:left|center|right)(?: (?:top|center|bottom))?|(?:top|bottom)|(?:100|\d{1,2})% (?:100|\d{1,2})%)$/;
const PICTURE_OF = { figure: ['size', 'align', 'frame', 'ratio', 'focus', 'link'], pic: ['size', 'align', 'frame', 'ratio', 'focus', 'link'], hero: ['ratio', 'focus'], compare: ['ratio', 'focus'], gallery: ['ratio', 'focus'] };
function pictureError(key, v) {
    if (PICTURE[key]) return PICTURE[key].includes(v) ? null : 'must be ' + PICTURE[key].slice(0, -1).join(', ') + ' or ' + PICTURE[key].slice(-1);
    if (key === 'ratio') { const m = RATIO_RE.exec(String(v)); return m && m[1] / m[2] <= 5 && m[2] / m[1] <= 3 ? null : 'is a shape like 16:9, 4:3, 1:1 or 9:16'; }
    if (key === 'focus') return FOCUS_RE.test(String(v)) ? null : 'is the part that must stay visible when it is cropped: left, right, top, bottom, left top … or 30% 20%';
    return SAFE_URL_RE.test(String(v)) ? null : 'must be an http(s) address';
}
/** The classes and the style of a picture's settings; a wrong one is left out (validate() names it). */
function pictureLook(type, a) {
    const ok = (k) => (PICTURE_OF[type] || []).includes(k) && a[k] !== undefined && !pictureError(k, a[k]);
    const cls = ['size', 'align', 'frame'].filter((k) => ok(k) && !(k === 'frame' && a[k] === 'none')).map((k) => 'ov-is-' + (k === 'frame' ? 'frame-' : k === 'align' ? 'at-' : '') + a[k]);
    const style = [];
    if (ok('ratio')) { cls.push('ov-has-ratio'); style.push('--ov-ratio:' + String(a.ratio).replace(':', ' / ')); }
    if (ok('focus')) style.push('--ov-focus:' + a.focus);
    return { cls: cls.join(' '), style: style.join(';'), link: ok('link') ? a.link : null };
}

function cardRow(row) {
    const parts = row.split(PIPE).map((part) => part.trim());
    if (parts.length < 3 || !parts[1] || !parts[2]) return null;
    const tone = parts[0].toLowerCase();
    return { tone, kicker: parts[1], title: parts[2], note: parts.slice(3).join(' | ') };
}

// Where a chat line was said: a line names it as `Who (Kick) · when` or `[Kick] Who · when`. Unknown tags
// stay part of the name, unnamed and never an error, so a tag from an older service still reads as written.
const CHAT_PLATFORMS = {
    ov: { label: 'OV', title: 'On OpenVibe' },
    kick: { label: 'Kick', title: 'On Kick' },
    twitch: { label: 'Twitch', title: 'On Twitch' },
    youtube: { label: 'YouTube', title: 'On YouTube' },
    discord: { label: 'Discord', title: 'On Discord' },
    // An AI app a line was typed to or came from: `Grok 4.7 (Grok) · when`.
    chatgpt: { label: 'ChatGPT', title: 'ChatGPT', ai: true },
    claude: { label: 'Claude', title: 'Claude', ai: true },
    gemini: { label: 'Gemini', title: 'Gemini', ai: true },
    grok: { label: 'Grok', title: 'Grok', ai: true },
};
// A chip is the platform's mark as Live's chat draws it: OpenVibe its own mark, the others their brand
// logos (openvibe-shared, an optional peer). Without Shared the chip keeps its label.
const shared = (name) => { try { return require('openvibe-shared/' + name); } catch { return null; } };
const sharedBrands = shared('brands'), sharedMark = shared('mark'), sharedAi = shared('ai-marks');
/** A run of █ in a quoted line is one solid bar: drawn as letters it shows thin seams between the blocks on a phone. The
 *  blocks stay in the page (they give the bar its width, and a copied line stays honest); a screen reader says "covered". */
const chatBars = (html) => html.replace(/█+/g, (run) => '<span class="ov-bar"><span aria-hidden="true">' + run + '</span><span class="ov-sr">covered</span></span>');
function platformIcon(platform) {
    try {
        if (platform === 'ov' && sharedMark && typeof sharedMark.svg === 'function') return sharedMark.svg({ size: 13 }) || '';
        if (CHAT_PLATFORMS[platform].ai) return aiMark(platform);
        if (sharedBrands && sharedBrands.get(platform)) return sharedBrands.svg(platform, { size: 12 }) || '';
    } catch { /* the label stands in */ }
    return '';
}
/** The maker's drawing alone, sized by blocks.css; '' without openvibe-shared or for a name it does not know. */
function aiMark(name) {
    try {
        if (!sharedAi || !sharedAi.family(name)) return '';
        const svg = /<svg[\s\S]*<\/svg>/.exec(sharedAi.mark(name, { label: false }));
        return svg ? svg[0] : '';
    } catch { return ''; }
}
// `[[ai:ChatGPT]]` anywhere in a post's words is that app's name with its logo in front of it. It is drawn after the
// rest, in text only: inside a tag's attribute it is the plain name, and code keeps it as it was written.
const AI_NAME = /\[\[ai:([A-Za-z0-9][A-Za-z0-9 .+-]{0,39})\]\]/g;
const AI_KEEPS = /^<(\/?)(?:code|pre|script|style|svg|textarea)\b/i;
function drawAiNames(html) {
    if (!html.includes('[[ai:')) return html;
    let kept = 0;
    return html.split(/(<[^>]*>)/).map((part, i) => {
        if (i % 2) {
            const m = AI_KEEPS.exec(part);
            if (m) kept = Math.max(0, kept + (m[1] ? -1 : 1));
            return part.replace(AI_NAME, '$1');
        }
        return kept ? part : part.replace(AI_NAME, (all, name) => {
            const icon = aiMark(name);
            return icon ? '<span class="ov-ai-name"><span class="ov-ai-ic">' + icon + '</span>' + name + '</span>' : name;
        });
    }).join('');
}
function chatWho(raw) {
    let who = raw, platform = null;
    const lead = /^\[([A-Za-z]{2,8})\]\s+(.+)$/.exec(who);
    if (lead && CHAT_PLATFORMS[lead[1].toLowerCase()]) { platform = lead[1].toLowerCase(); who = lead[2]; }
    const tail = /^(.+?)\s+\(([A-Za-z]{2,8})\)$/.exec(who);
    if (!platform && tail && CHAT_PLATFORMS[tail[2].toLowerCase()]) { platform = tail[2].toLowerCase(); who = tail[1]; }
    return { who: who.trim(), platform };
}

// A chat speaker links only on a trusted structured subject from the source row (review FIX #421;
// plan-relay-log-1219 item 5): the caller's chatSubject(row, index, node) supplies the immutable
// usr_... id from its own source data, never parsed from the authored speaker text (a post/log author
// could otherwise write another person's valid subject token into a label and link a chosen display
// name to that person's logs). The host must also confirm public archive eligibility with
// chatPublicArchive(subject): it returns true only after checking Chat's archive person result has
// visible public messages for that subject (a known account with no visible archive evidence stays
// plain; a Blog author page is not a Chat log). The destination is the immutable subject URL
// https://openvibe.chat/logs/u/<subject>, never a resolver's mutable display-name URL — after a
// rename or reuse a name URL would open another person's history. Missing or throwing hooks, guests,
// relay speakers (Kick/...: no OpenVibe log page), dot-only labels (they would land on the archive
// index) and malformed-Unicode labels stay plain and never throw: the page renders.
function chatWhoLink(r, publicArchive, trustedSubject) {
    const name = esc(r.who);
    let raw = trustedSubject;
    try {
        if (raw && typeof raw === 'object') raw = raw.subject;
    } catch { return name; }
    if (typeof raw !== 'string' || !SUBJECT_RE.test(raw) || raw.startsWith('gst_')) return name;
    if (r.platform && r.platform !== 'ov') return name;
    if (/^\s*\.+\s*$/.test(r.who)) return name;
    if (typeof r.who.isWellFormed === 'function' && !r.who.isWellFormed()) return name;
    if (typeof publicArchive !== 'function') return name;
    let eligible = false;
    try { eligible = publicArchive(raw) === true; } catch { return name; }
    if (!eligible) return name;
    const url = 'https://openvibe.chat/logs/u/' + encodeURIComponent(raw);
    return '<a class="ov-chat-who-link" href="' + esc(url) + '">' + name + '</a>';
}

/** A recording's words with the second each line starts at: "0:04 words". Null when any line has no time (then it is prose). */
function audioLines(node) {
    if ((node.children || []).some((child) => child.type !== 'text')) return null;
    const rows = rowsOf(node).map((row) => /^(\d{1,3}):([0-5]\d)(\.\d)?\s+(\S.*)$/.exec(row));
    return rows.length && rows.every(Boolean) ? rows.map((m) => ({ at: Number(m[1]) * 60 + Number(m[2] + (m[3] || '')), text: m[4] })) : null;
}
/** Who is heard and when, as one line. */
const audioHead = (a) => [a.by, a.title, a.when].filter((v) => typeof v === 'string' && v).join(' · ');
const clock = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

/** `[2:52 pm](https://…)`: a line's time that opens the line itself, in the log it was quoted from. */
function linkedWhen(when) {
    const m = /^\[([^\]]{1,80})\]\((https:\/\/[^\s()<>"']{1,500})\)$/.exec(when);
    if (!m) return { when };
    try { return { when: m[1].trim(), href: new URL(m[2]).href }; } catch { return { when }; }
}
// 12-22 (the owner: "make it more clear there are days apart in the visual"): where the next line is from another day, the
// thread breaks and says how much later it was. Read off times that start with a date, `Dec 17, 9:55 pm`; others never break.
const CHAT_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function chatDay(when) {
    const m = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2})(?:, (\d{4}))?(?=$|[\s,])/.exec(String(when || ''));
    const month = m ? CHAT_MONTHS.indexOf(m[1].toLowerCase()) : -1;
    return month < 0 || Number(m[2]) > 31 ? null : { month, day: Number(m[2]), year: m[3] ? Number(m[3]) : null };
}
function chatGap(from, to) {
    if (!from || !to) return '';
    const year = from.year || to.year || 2001;
    const at = (d, y) => Date.UTC(d.year || y, d.month, d.day);
    let days = Math.round((at(to, year) - at(from, year)) / 864e5);
    if (days < -180 && !to.year) days = Math.round((at(to, year + 1) - at(from, year)) / 864e5); // Dec 30, then Jan 2
    if (!days) return '';
    if (days < 0) return 'Earlier';
    if (days === 1) return 'The next day';
    if (days < 14) return days + ' days later';
    if (days < 56) return Math.round(days / 7) + ' weeks later';
    return Math.round(days / 30.4) + ' months later';
}
const chatWhen = (r) => !r.when ? '' : r.href
    ? '<a class="ov-chat-when ov-chat-open" href="' + esc(r.href) + '" title="Open this line in the log"><time>' + esc(r.when) + '</time></a>'
    : '<time class="ov-chat-when">' + esc(r.when) + '</time>';
function chatRow(row) {
    const event = row.startsWith('!!');
    const kv = richPair(event ? row.slice(2).trimStart() : row);
    if (!kv) return null;
    if (event) return { event, who: '', ...linkedWhen(kv[0]), text: kv[1], platform: null };
    const separator = kv[0].search(/\s·\s/);
    if (separator < 0) return null;
    const { who, platform } = chatWho(kv[0].slice(0, separator).trim());
    const when = kv[0].slice(separator + 2).trim();
    return who && when ? { event, who, ...linkedWhen(when), text: kv[1], platform } : null;
}

// ---- files (ask 166: one block for any file, a shelf, a chart from a table; the model is openvibe-shared's file-view@1) ----
// The library draws no file: options.file(id, attrs) and options.chart(attrs) come from the host. Without them, or when
// they answer null, a file is a plain link with its name. A number read from a file is the host's options.number, or
// "not known": never a number made up here.

const FILE_SIZES = Object.freeze(['card', 'open', 'chip']);
const CHART_KINDS = Object.freeze(['bar', 'line', 'share']);
const NUMBER_OPS = Object.freeze(['rows', 'sum', 'avg', 'min', 'max']);
const NOT_KNOWN = 'not known';
const MAX_SHELF = 50;
/** Where in a file: a row R12, lines L40-52, a page P3, a JSON path /a/b, a time 1:23 or 1:02:03. */
const AT_RE = /^(?:([RLP])([1-9]\d{0,8})(?:-([1-9]\d{0,8}))?|\/[^\s<>"'`]{0,199}|(?:\d{1,3}:)?[0-5]?\d:[0-5]\d)$/;
const FILE_LINK_RE = /\[\[file:(med_[0-9A-HJKMNP-TV-Z]{26})(?:#([^\]|\s]{1,200}))?(?:\|([^\]]{1,300}))?\]\]/g;
const NUMBER_RE = /\{([^{}\n]{1,200})\}/g;

const atError = (v) => {
    const m = typeof v === 'string' ? AT_RE.exec(v) : null;
    if (!m) return 'must be a row R12, lines L40-52, a page P3, a path /like/this or a time 1:23';
    return m[3] && Number(m[3]) < Number(m[2]) ? 'ends before it starts' : null;
};
const columnError = (v) => (typeof v !== 'string' || !v.trim() ? 'needs a column name'
    : v.length > 80 ? 'is longer than 80 characters' : /[,=&{}<>\n]/.test(v) ? 'is a column name: no , = & { } < or >' : null);
/** "status=affected&region!=eu" → [{ column, op, value }], or null. */
function whereOf(v) {
    if (typeof v !== 'string' || !v.trim() || v.length > 400) return null;
    const out = [];
    for (const part of v.split('&')) {
        const m = /^([^=!&]+?)\s*(!=|=)\s*([^&]{0,200})$/.exec(part.trim());
        if (!m || columnError(m[1])) return null;
        out.push({ column: m[1].trim(), op: m[2], value: m[3].trim() });
    }
    return out;
}
const words = (max) => (v) => (typeof v !== 'string' || !v.trim() ? 'needs words' : v.length > max ? 'is longer than ' + max + ' characters' : null);
const oneOf = (list) => (v) => (list.includes(v) ? null : 'must be ' + list.slice(0, -1).join(', ') + (list.length > 1 ? ' or ' : '') + list[list.length - 1]);
const mediaError = (v) => (typeof v === 'string' && MEDIA_ID_RE.test(v) ? null : 'must be a Media object id (med_...)');
const FILE_ATTRS = {
    src: mediaError, size: oneOf(FILE_SIZES), title: words(200), caption: words(500), at: atError,
    columns: (v) => { const l = listOfColumns(v); return !l.length ? 'needs column names, split by commas' : l.length > 50 ? 'names more than 50 columns' : l.map(columnError).find(Boolean) || null; },
    where: (v) => (whereOf(v) ? null : 'is "column=value" (or column!=value), several joined by &'),
    sort: (v) => (typeof v === 'string' ? columnError(v.replace(/^-/, '')) : 'needs a column name, with - in front to sort from the largest'),
    rows: (v) => (/^[1-9]\d{0,2}$/.test(String(v)) && Number(v) <= 200 ? null : 'must be a number from 1 to 200'),
    show: oneOf(['mine']), who: columnError,
};
const FILES_ATTRS = {
    items: (v) => { const l = listOf(v); return !l.length ? 'needs at least one Media object id' : l.length > MAX_SHELF ? 'holds more than ' + MAX_SHELF + ' files'
        : (l.find((id) => !MEDIA_ID_RE.test(id)) ? '"' + l.find((id) => !MEDIA_ID_RE.test(id)).slice(0, 60) + '" is not a Media object id (med_...)' : null); },
    title: words(200),
};
const CHART_ATTRS = { from: mediaError, x: columnError, y: columnError, kind: oneOf(CHART_KINDS), title: words(200), caption: words(500) };
function listOfColumns(v) { return typeof v === 'string' ? v.split(',').map((c) => c.trim()).filter(Boolean) : []; }

/** The attributes of a file block a host may read: known ones with a good value, nothing else. */
function fileAttrs(node) {
    const spec = REGISTRY.get(node.type).settings, a = node.attrs || {}, out = {};
    for (const key of Object.keys(spec)) if (Object.prototype.hasOwnProperty.call(a, key) && !spec[key].check(a[key])) out[key] = a[key];
    if (out.show && typeof out.who !== 'string') delete out.show;
    return Object.freeze(out);
}

/**
 * A number read from a file: "rows", "rows where status=affected", "sum amount", "avg|min|max <column> [where …]".
 * → { op, column, where: [{ column, op, value }] }, or null for what it cannot be.
 */
function numberExpression(text) {
    const s = typeof text === 'string' ? text.trim() : '';
    if (!s || s.length > 200) return null;
    const cut = /\s+where\s+/.exec(s);
    const head = cut ? s.slice(0, cut.index) : s;
    const where = cut ? whereOf(s.slice(cut.index + cut[0].length)) : [];
    if (!where) return null;
    if (head === 'rows') return { op: 'rows', column: null, where };
    const m = /^(sum|avg|min|max)\s+(\S.*)$/.exec(head);
    return m && !columnError(m[2]) ? { op: m[1], column: m[2].trim(), where } : null;
}
/** What the host answered, as shown: a finite number, or a short string with a digit in it. Anything else is not known. */
function numberShown(got) {
    if (typeof got === 'number' && Number.isFinite(got)) return got.toLocaleString('en-US', { maximumFractionDigits: 6 });
    if (typeof got === 'string' && got.trim().length <= 40 && /\d/.test(got)) return got.trim();
    return null;
}
/** A value's {…} numbers read from the file `from` through options.number; each one it cannot read is "not known". */
function withNumbers(value, from, options, whole) {
    const ask = (expr) => {
        const parsed = numberExpression(expr);
        if (!parsed || !MEDIA_ID_RE.test(String(from)) || typeof options.number !== 'function') return NOT_KNOWN;
        try { return numberShown(options.number(from, expr.trim(), parsed)) || NOT_KNOWN; } catch { return NOT_KNOWN; }
    };
    const text = String(value == null ? '' : value);
    return whole && !text.includes('{') ? ask(text) : text.replace(NUMBER_RE, (all, expr) => ask(expr));
}

/** The Markdown with code (fenced blocks, `spans`) blanked to spaces: a file link shown as code is not a link. */
function proseOnly(md) {
    let open = null;
    return String(md == null ? '' : md).split('\n').map((line) => {
        const m = /^( {0,3})(`{3,}|~{3,})/.exec(line);
        if (open || m) {
            if (open && m && m[2][0] === open[0] && m[2].length >= open.length) open = null;
            else if (!open && m) open = m[2];
            return ' '.repeat(line.length);
        }
        return line.replace(/`[^`\n]*`/g, (c) => ' '.repeat(c.length));
    }).join('\n');
}
/** The file links of a text: [{ index, length, id, at, text }], and the [[file: that are not one. */
function fileLinksIn(md) {
    const prose = proseOnly(md), links = [], broken = [];
    let m;
    FILE_LINK_RE.lastIndex = 0;
    while ((m = FILE_LINK_RE.exec(prose))) links.push({ index: m.index, length: m[0].length, id: m[1], at: m[2] || null, text: m[3] ? m[3].trim() : null });
    const starts = new Set(links.map((l) => l.index));
    const open = /\[\[file:/g;
    while ((m = open.exec(prose))) if (!starts.has(m.index)) broken.push(prose.slice(m.index, m.index + 40).split(/\]\]|\n/)[0]);
    return { links, broken };
}

const DIRECTIVE_RE = /:::+\s*([a-z][a-z0-9_]*)?\s*(\{[^{}]*\})?/g;

/**
 * Markdown plus blocks → a tree. The tree is plain JSON, so the API hands it out as it is:
 *   { type: 'root', children: [ { type: 'section', attrs: {}, children: [ ... ] } ] }
 * A run of prose between blocks is { type: 'text', value: 'markdown' }.
 */
function parse(source) {
    const lines = maskedLines(source);
    const root = { type: 'root', children: [] };
    const stack = [root];
    let text = [];

    const flush = () => {
        if (!text.length) return;
        const value = text.join('\n');
        text = [];
        if (value.trim()) stack[stack.length - 1].children.push({ type: 'text', value: unhide(value) });
    };

    for (const line of lines) {
        if (line === null) { text.push(''); continue; }
        let cursor = 0;
        let matched = false;
        DIRECTIVE_RE.lastIndex = 0;
        let m;
        while ((m = DIRECTIVE_RE.exec(line))) {
            matched = true;
            const before = line.slice(cursor, m.index);
            if (before.trim()) { flush(); text.push(before); flush(); }
            cursor = m.index + m[0].length;
            const name = m[1];
            if (!name) {
                flush();
                if (stack.length > 1) stack.pop();      // a closing ::: ends the open block
                continue;
            }
            flush();
            const node = { type: name, attrs: parseAttrs(attrsOf(m[2] || '')), children: [] };
            stack[stack.length - 1].children.push(node);
            stack.push(node);
        }
        const tail = line.slice(cursor);
        if (!matched || tail.trim() || tail.length) text.push(tail);
    }
    flush();
    return root;
}

/** Every node of the tree, depth first. */
function walk(node, visit) {
    visit(node);
    for (const child of node.children || []) walk(child, visit);
}

/** A comma or space separated list of ids. */
function listOf(value) {
    if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
    if (value == null || value === true) return [];
    return String(value).split(/[\s,]+/).map((v) => v.trim()).filter(Boolean);
}

/** The problems in a tree: { ok, errors: [{ path, message }] }. */
function validate(tree) {
    const errors = [];
    const state = { seenIds: new Set() };
    const parents = new Map();
    const at = (path, message) => errors.push({ path, message });

    walk(tree, (node) => {
        for (const child of node.children || []) parents.set(child, node);
        if (node.type === 'text') {
            for (const said of marks.problems(proseOnly(node.value))) at('text', said);
            const { links, broken } = fileLinksIn(node.value);
            for (const b of broken) at('text', 'a file link is [[file:med_…#R12|words]]: "' + b + '" is not one');
            for (const l of links) if (l.at && atError(l.at)) at('text', 'the place in the file link to ' + l.id + ' ' + atError(l.at));
        }
        if (node.type === 'root' || node.type === 'text') return;
        const entry = REGISTRY.get(node.type);
        const path = node.type;
        if (!entry) { at(path, 'unknown block type "' + node.type + '"'); return; }
        const a = node.attrs || {};
        const say = (message) => at(path, message);
        for (const key of entry.requires) {
            const v = a[key];
            if (v === undefined || v === null || v === '' || v === true) at(path, '"' + node.type + '" needs ' + key);
        }
        for (const v of Object.values(a)) if (typeof v === 'string' && v.includes('[[')) for (const said of marks.problems(v)) at(path, said);
        for (const key of PICTURE_OF[node.type] || []) {
            if (a[key] === undefined) continue;
            const wrong = pictureError(key, a[key]);
            if (wrong) at(path, node.type + ' ' + key + ' ' + wrong);
        }
        if (entry.inside && !entry.inside.includes((parents.get(node) || {}).type)) say('a ' + node.type + ' stands inside ' + listWords(entry.inside) + ', not on its own');
        if (entry.strict) checkSettings(entry, node, say);
        if (!entry.validate) return;
        if (entry.builtIn) { entry.validate(node, say, state); return; }
        try { entry.validate(node, say, state); } catch { say(node.type + ' could not be checked'); }
    });
    return { ok: errors.length === 0, errors };
}

/** The rows of stats, cards, steps, chat and marks: plain rows, each in its shape. */
function richRowsCheck(node, say) {
    if ((node.children || []).some((child) => child.type !== 'text')) {
        say(node.type + ' accepts plain rows only, not nested blocks');
    }
    const rows = node.type === 'marks' ? marksRows(node) : rowsOf(node);
    if (!rows.length) say(node.type + ' needs at least one row');
    rows.forEach((row, i) => {
        const label = 'row ' + (i + 1) + ': ';
        if (node.type === 'stats' && !statRow(row)) {
            say(label + 'a stats row is "label: value" or "label: before → after (badge)"');
        } else if (node.type === 'cards') {
            const card = cardRow(row);
            if (!card) say(label + 'a cards row is "tone | kicker | title | note" (note is optional)');
            else if (!CARD_TONES.includes(card.tone)) say(label + 'a card tone must be one of ' + CARD_TONES.join(', '));
        } else if (node.type === 'marks') {
            const m = markRow(row);
            if (!m) say(label + 'a marks row is "twitch: words" or "twitch | Name | words | https://…"');
            else if (!m.known) say(label + 'there is no icon called "' + m.id + '"' + (marks.near(m.id).length ? '; near it: ' + marks.near(m.id).join(', ') : ''));
        } else if (node.type === 'steps' && !richPair(row)) {
            say(label + 'a steps row is "title: detail"');
        } else if (node.type === 'chat' && !chatRow(row)) {
            say(label + 'a chat row is "who · when: words" or "!! when: event"');
        }
    });
}

/** The attributes of file, files and chart: each one it knows, with a good value, and no words inside. */
function fileBlockCheck(node, say) {
    const entry = REGISTRY.get(node.type), spec = entry.settings, a = node.attrs || {};
    for (const key of Object.keys(a)) {
        if (!Object.prototype.hasOwnProperty.call(spec, key)) { say(node.type + ' does not know the attribute "' + key.slice(0, 40) + '"'); continue; }
        const v = a[key];
        if (v === undefined || v === null || v === '' || v === true) { if (!entry.requires.includes(key)) say(node.type + ' ' + key + ' needs a value'); continue; }
        const wrong = spec[key].check(v);
        if (wrong) say(node.type + ' ' + key + ' ' + wrong);
    }
    if ((node.children || []).length) say(node.type + ' takes no words inside: write them in caption="…"');
}

/** What the host knows of a file (its file-view@1 model), asked once a call; null when it says nothing usable. */
function fileViews(options) {
    const seen = new Map();
    return (id) => {
        if (!seen.has(id)) {
            let view = null;
            try { view = typeof options.fileView === 'function' ? options.fileView(id) : null; } catch { view = null; }
            seen.set(id, view && typeof view === 'object' && !Array.isArray(view) && typeof view.then !== 'function' ? view : null);
        }
        return seen.get(id);
    };
}
const clip = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** A file's name: the block's title, else the name in its model, else "File". */
const fileName = (title, view) => clip(title, 200) || clip(view && view.title, 200) || clip(view && view.name, 200) || 'File';
/** "Rows: 1,204 · Columns: 6": at most six facts, as the model gives them. */
const factsLine = (view) => (view && Array.isArray(view.facts) ? view.facts.slice(0, 6)
    .filter((f) => f && (typeof f.value === 'string' || typeof f.value === 'number'))
    .map((f) => clip(String(f.label || ''), 60) + ': ' + clip(String(f.value), 80)).join(' · ') : '');

/**
 * The plain text of a tree: what a feed, a search document and an AI reader get.
 *   toText(tree, { fileView(id) → file-view@1 | null, number(id, expression, parsed) → number | null })
 * A file says its name, its facts and its plain words (never for show="mine": that file stays private); a number read
 * from a file is the host's, or "not known".
 */
function toText(tree, opts = {}) {
    const options = opts || {};
    const viewOf = fileViews(options);
    const parts = [];
    function visit(node) {
        if (node.type === 'text') {
            const value = unhide(node.value);
            const { links } = fileLinksIn(value);
            let said = value;
            for (const l of links.reverse()) said = said.slice(0, l.index) + (l.text || fileName(null, viewOf(l.id))) + said.slice(l.index + l.length);
            parts.push(markdownToText(said));
            return;
        }
        const entry = REGISTRY.get(node.type);
        const children = () => { for (const child of node.children || []) visit(child); };
        if (!entry || !entry.toText) { children(); return; }
        const push = (...said) => { for (const p of said) parts.push(p == null ? '' : String(p)); };
        const c = { options, viewOf, push, children, settings: entry.strict ? settingsFor(entry, node) : null };
        if (entry.builtIn) { entry.toText(node, c); return; }
        try { entry.toText(node, c); } catch { /* its words stay out; the rest is read */ }
    }
    visit(tree);
    return marks.plain(parts.filter((p) => p && p.trim()).join('\n').replace(AI_NAME, '$1'));
}

/** The words of stats, cards, steps, chat and marks rows. The row reader owns them: they are not also read as Markdown. */
function richRowsText(node, c) {
    const a = node.attrs || {};
    if (typeof a.title === 'string') c.push(a.title);
    for (const row of node.type === 'marks' ? marksRows(node) : rowsOf(node)) {
        if (node.type === 'marks') {
            const m = markRow(row);
            if (m) c.push([m.title || m.id, m.words].filter(Boolean).join(': ') + (m.href ? ' (' + m.href + ')' : ''));
        } else if (node.type === 'cards') {
            const card = cardRow(row);
            if (card && CARD_TONES.includes(card.tone)) {
                c.push([card.kicker, card.title, card.note].filter(Boolean).join(': '));
            }
        } else if (node.type === 'chat') {
            const line = chatRow(row);
            if (line) c.push((line.event ? line.when : line.who + (line.platform ? ' (' + CHAT_PLATFORMS[line.platform].label + ')' : '') + ' · ' + line.when) + ': ' + line.text);
        } else if (node.type === 'stats' ? statRow(row) : richPair(row)) {
            c.push(row);
        }
    }
    if (node.type === 'chat' && typeof a.source === 'string') c.push(a.source);
}

/** The words of a file, a shelf and a chart: names, captions, facts and (never for show="mine") the file's own words. */
function fileText(node, c) {
    const a = node.attrs || {};
    const f = fileAttrs(node);
    if (node.type === 'file' && f.src) {
        const view = c.viewOf(f.src);
        c.push(fileName(f.title, view), f.caption || '', factsLine(view));
        if (view && typeof view.problem === 'string') c.push(clip(view.problem, 300));
        if (view && a.show === undefined && typeof view.text === 'string') c.push(view.text.slice(0, 8192));
    } else if (node.type === 'files' && f.items) {
        const ids = listOf(f.items);
        c.push(f.title || (ids.length + ' file' + (ids.length === 1 ? '' : 's')));
        for (const id of ids) c.push([fileName(null, c.viewOf(id)), factsLine(c.viewOf(id))].filter(Boolean).join(': '));
    } else if (node.type === 'chart' && f.from) {
        c.push(f.title || '', f.caption || '', 'Chart of ' + (f.y || '?') + ' by ' + (f.x || '?') + ', from ' + fileName(null, c.viewOf(f.from)));
    }
}


// ---- render -----------------------------------------------------------------------------------

/**
 * The credit line of an image.
 *   { kind: 'ai', model: 'FLUX.1' }                       → "Made with FLUX.1"
 *   { kind: 'source', author: 'Jane', licence: 'CC BY 4.0' } → "Jane · CC BY 4.0" (the author links)
 *   { kind: 'text', text: 'Screenshot, openvibe.live' }    → the text as it is
 * Nothing known → no credit line: an empty credit is not a fake one.
 */
function creditLine(credit, { rel = 'noopener' } = {}) {
    if (!credit || typeof credit !== 'object') return '';
    // Every link the renderer writes passes safeHref itself, whoever supplied it (an imported Commons or Openverse
    // credit, a person lookup, the patch-notes feed): a "javascript:" link is plain text, never a link.
    const link = (url, text) => (safeHref(url) ? '<a href="' + esc(url) + '" rel="' + esc(rel) + '">' + esc(text) + '</a>' : esc(text));
    if (credit.kind === 'ai') return credit.model ? 'Made with ' + String(credit.model) : 'Made with AI';
    if (credit.kind === 'source') {
        const parts = [];
        if (credit.author) {
            parts.push(link(credit.authorUrl, credit.author));
        }
        if (credit.licence) {
            parts.push(link(credit.licenceUrl, credit.licence));
        }
        return parts.join(' · ');
    }
    if (credit.kind === 'text' && credit.text) return esc(credit.text);
    return '';
}

/** The credit of one image: the block's own credit attribute wins, else what Media knows. */
function creditOf(node, media, opts) {
    const a = node.attrs || {};
    if (typeof a.credit === 'string' && a.credit) return { kind: 'text', text: a.credit };
    if (media && media.credit) return media.credit;
    return null;
}

/** The dimensions of an image: the block's own width/height, else what Media knows. */
function dimsOf(node, media) {
    const a = node.attrs || {};
    const w = Number.isInteger(a.width) ? a.width : (media && Number.isInteger(media.width) ? media.width : null);
    const h = Number.isInteger(a.height) ? a.height : (media && Number.isInteger(media.height) ? media.height : null);
    return { width: w, height: h };
}

function num(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * The HTML of a tree.
 *
 *   render(tree, {
 *     media(mediaId)        → { width, height, alt, credit } | null   (what Media knows)
 *     urlFor(mediaId)       → the delivery URL (required for any image)
 *     person(subject)       → { name, url } | null                    (a section's byline)
 *     chatSubject(row, index, node) → usr_... | { subject } | null    (trusted chat speaker subject from the source row; host must match it to a row it owns)
 *     chatPublicArchive(subject) → true | false                       (host confirms Chat's public archive has visible evidence for that subject before a chat speaker link is emitted)
 *     patchNotes(from, to)  → [{ site, commits: [{ sha, url, title }] }]  (the folded list)
 *     reactions             → { sectionId: { up, down } }             (the counts)
 *     reactionAction        → where the form posts (a section's reactions)
 *     csrf                  → the form's CSRF token
 *     signedIn              → a person may react
 *     loginUrl              → where a signed-out reader signs in
 *     rel                   → the link rel of editorial text
 *     headingShift          → how far the Markdown headings move (default 1)
 *     renderText           → (value, opts) → HTML, for a caller whose prose is not plain Markdown
 *   })
 */
function render(tree, opts = {}) {
    const options = opts || {};
    const rel = options.rel || 'nofollow ugc noopener';
    const shift = Number.isInteger(options.headingShift) ? options.headingShift : 1;
    let images = 0;

    const img = (node, mediaId, extraClass, look = pictureLook(node.type, node.attrs || {})) => {
        const media = typeof options.media === 'function' ? options.media(mediaId) : null;
        if (!media || media.broken) {
            return '<figure class="ov-media ov-media-broken" data-media-id="' + esc(mediaId) + '" data-state="broken">'
                + '<div class="ov-media-missing" role="img" aria-label="This media is no longer available.">This media is no longer available.</div></figure>';
        }
        const url = safeHref(typeof options.urlFor === 'function' ? options.urlFor(mediaId, media) : null);
        if (!url) {
            return '<figure class="ov-media ov-media-broken" data-media-id="' + esc(mediaId) + '" data-state="unresolved">'
                + '<div class="ov-media-missing" role="img" aria-label="This media is no longer available.">This media is no longer available.</div></figure>';
        }
        const a = node.attrs || {};
        const dims = dimsOf(node, media);
        const alt = typeof a.alt === 'string' && a.alt ? a.alt : (media.alt || '');
        const lazy = images > 0 ? ' loading="lazy"' : '';
        images++;
        const width = num(a.width) || dims.width;
        const height = num(a.height) || dims.height;
        return '<figure class="ov-media ' + esc([extraClass, look.cls].filter(Boolean).join(' ')) + '" data-media-id="' + esc(mediaId) + '" data-state="available"' + (look.style ? ' style="' + esc(look.style) + '"' : '') + '>'
            + (look.link ? '<a href="' + esc(look.link) + '" rel="' + esc(rel) + '">' : '') + '<img src="' + esc(url) + '" alt="' + esc(alt) + '"'
            + (width ? ' width="' + width + '"' : '') + (height ? ' height="' + height + '"' : '')
            + lazy + ' decoding="async">' + (look.link ? '</a>' : '')
            + '</figure>';
    };

    const captionOf = (node, mediaId) => {
        const a = node.attrs || {};
        const media = typeof options.media === 'function' ? options.media(mediaId) : null;
        const caption = typeof a.caption === 'string' ? a.caption : (media && media.caption ? media.caption : null);
        const credit = creditOf(node, media, options);
        const creditHtml = creditLine(credit, { rel });
        if (!caption && !creditHtml) return '';
        return '<figcaption>' + (caption ? esc(caption) : '')
            + (caption && creditHtml ? ' ' : '')
            + (creditHtml ? '<span class="ov-media-credit">' + creditHtml + '</span>' : '')
            + '</figcaption>';
    };

    const figureOf = (node, mediaId, extraClass) => {
        const body = img(node, mediaId, extraClass);
        const caption = captionOf(node, mediaId);
        if (!caption) return body;
        return body.replace('</figure>', caption + '</figure>');
    };

    const reactionsForm = (sectionId) => {
        if (!sectionId) return '';
        const counts = (options.reactions && options.reactions[sectionId]) || { up: 0, down: 0 };
        const up = Number.isInteger(counts.up) ? counts.up : 0;
        const down = Number.isInteger(counts.down) ? counts.down : 0;
        // No reactionAction posts to the page itself; one that is not a safe link gets no form at all.
        const action = options.reactionAction ? safeHref(options.reactionAction) : '';
        const signedIn = Boolean(options.signedIn);
        const csrf = options.csrf ? '<input type="hidden" name="_csrf" value="' + esc(options.csrf) + '">' : '';
        const buttons = '<button type="submit" name="reaction" value="up" class="ov-react ov-react-up"'
            + ' aria-label="This section is good">👍 <span class="ov-react-count">' + up + '</span></button>'
            + '<button type="submit" name="reaction" value="down" class="ov-react ov-react-down"'
            + ' aria-label="This section is not good">👎 <span class="ov-react-count">' + down + '</span></button>';
        if (!signedIn || action === null) {
            const login = options.loginUrl ? '/auth/login?next=' + encodeURIComponent(options.path || '') : '#';
            return '<div class="ov-reactions" data-section="' + esc(sectionId) + '">'
                + '<span class="ov-react-count">👍 ' + up + '</span>'
                + '<span class="ov-react-count">👎 ' + down + '</span>'
                + (signedIn ? '' : '<a class="ov-react-signin" href="' + esc(login) + '">Sign in to react</a>') + '</div>';
        }
        return '<form class="ov-reactions" method="post" action="' + esc(action) + '" data-section="' + esc(sectionId) + '">'
            + csrf
            + '<input type="hidden" name="section" value="' + esc(sectionId) + '">'
            + buttons
            + '</form>';
    };

    const bylineOf = (node) => {
        const a = node.attrs || {};
        if (!a.by) return '';
        const person = typeof options.person === 'function' ? options.person(a.by) : null;
        const name = person && person.name ? person.name : 'The OpenVibe team';
        if (person && safeHref(person.url)) return '<p class="ov-section-by">by <a href="' + esc(person.url) + '" rel="author">' + esc(name) + '</a></p>';
        return '<p class="ov-section-by">by ' + esc(name) + '</p>';
    };

    const patchNotesHtml = (node) => {
        const a = node.attrs || {};
        let groups = [];
        if (typeof options.patchNotes === 'function') {
            const got = options.patchNotes(a.from || null, a.to || null);
            if (Array.isArray(got)) groups = got;
        }
        const total = groups.reduce((n, g) => n + ((g.commits && g.commits.length) || 0), 0);
        const sites = groups.length;
        const label = total
            ? total + ' change' + (total === 1 ? '' : 's') + ' across ' + sites + ' site' + (sites === 1 ? '' : 's')
            : 'No changes in this window';
        const body = groups.map((g) => {
            const commits = (g.commits || []).map((c) => '<li>' + (safeHref(c.url)
                ? '<a href="' + esc(c.url) + '" rel="noopener"><code>' + esc(c.sha || '') + '</code></a> '
                : '<code>' + esc(c.sha || '') + '</code> ')
                + esc(c.title || '') + '</li>').join('');
            return '<section class="ov-patchnotes-site"><h3>' + esc(g.site || '') + '</h3><ul>' + commits + '</ul></section>';
        }).join('');
        return '<details class="ov-patchnotes"><summary>' + esc(label) + '</summary>' + body + '</details>';
    };

    // A file is drawn by the host (options.file → openvibe-shared's draw); without one, or when it says null, the file is
    // a plain link with its name. A show="mine" file is private: its plain form names it and links nowhere.
    const viewOf = fileViews(options);
    const hostFile = (id, attrs) => {
        if (typeof options.file !== 'function') return null;
        try { const html = options.file(id, attrs); return typeof html === 'string' && html ? html : null; } catch { return null; }
    };
    const fileHref = (id) => {
        try { return safeHref(typeof options.urlFor === 'function' ? options.urlFor(id, viewOf(id)) : null); } catch { return null; }
    };
    const plainFile = (id, f, cls, caption) => {
        const name = esc(fileName(f.title, viewOf(id))), href = f.show ? null : fileHref(id);
        return '<figure class="ov-file-plain ' + cls + '" data-media-id="' + esc(id) + '">'
            + (href ? '<a class="ov-file-link" href="' + esc(href) + '" rel="noopener">' + name + '</a>' : '<span class="ov-file-link">' + name + '</span>')
            + (caption ? '<figcaption>' + esc(caption) + '</figcaption>' : '') + '</figure>';
    };
    const unescapeHtml = (s) => s.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" })[e]);
    const FILE_LINK_KEEPS = /^<(\/?)(?:a|code|pre|script|style|svg|textarea)\b/i;
    const drawFileLinks = (html) => {
        if (typeof html !== 'string' || !html.includes('[[file:')) return html;
        let kept = 0;
        return html.split(/(<[^>]*>)/).map((part, i) => {
            if (i % 2) { const m = FILE_LINK_KEEPS.exec(part); if (m) kept = Math.max(0, kept + (m[1] ? -1 : 1)); return part; }
            return kept ? part : part.replace(FILE_LINK_RE, (all, id, where, said) => {
                const place = where && !atError(unescapeHtml(where)) ? unescapeHtml(where) : null;
                const text = said ? unescapeHtml(said).trim() : null;
                const drawn = hostFile(id, Object.freeze({ size: 'chip', ...(place ? { at: place } : {}), ...(text ? { text } : {}) }));
                if (drawn) return drawn;
                const href = fileHref(id), label = esc(text || fileName(null, viewOf(id)));
                const data = ' data-media-id="' + esc(id) + '"' + (place ? ' data-at="' + esc(place) + '"' : '');
                return href ? '<a class="ov-file-chip" href="' + esc(href) + '"' + data + ' rel="noopener">' + label + '</a>' : '<span class="ov-file-chip"' + data + '>' + label + '</span>';
            });
        }).join('');
    };

    // Inside a hero or a section the Markdown headings are the page's own: the post page owns the
    // h1 (the post's name), so a section's "## Heading" is its h2 and its body headings move with it.
    const inner = (node, headingShift) => (node.children || []).map((c) => one(c, headingShift)).join('');

    const one = (node, headingShift = shift) => {
        if (node.type === 'text') {
            return drawFileLinks(typeof options.renderText === 'function'
                ? options.renderText(unhide(node.value), { rel, headingShift })
                : renderMarkdown(unhide(node.value), { rel, headingShift }));
        }
        const entry = REGISTRY.get(node.type);
        if (!entry) return '';
        const c = { ...kit, headingShift, inner: (n, hs = headingShift) => inner(n, hs), settings: entry.strict ? settingsFor(entry, node) : null };
        if (entry.builtIn) return entry.render(node, c);
        try { const html = entry.render(node, c); return typeof html === 'string' ? html : ''; } catch { return ''; }
    };
    const kit = { options, rel, esc, img, figureOf, reactionsForm, bylineOf, patchNotesHtml, viewOf, hostFile, plainFile, count: { tabs: 0 } };

    const root = tree && tree.type === 'root' ? tree : { type: 'root', children: [tree].filter(Boolean) };
    return marks.draw(drawAiNames((root.children || []).map((c) => one(c, shift)).join('')), options);
}

const sizeOf = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB');

/**
 * Every Media object a body names, with the block it stands in: [{ id, block, attr }] in order, once each
 * (a figure's src, a gallery's items, a file, a shelf, a chart's or a number's from; block "text", attr null, for an
 * inline [[file:med_…]]). A body may be the Markdown or its tree. Code is not read: a link shown as code names nothing.
 */
function mediaIds(body) {
    let tree;
    try { tree = typeof body === 'string' ? parse(body) : body; } catch { return []; }
    const out = [], seen = new Set();
    const add = (id, block, attr) => { const k = id + ' ' + block + ' ' + attr; if (!seen.has(k)) { seen.add(k); out.push({ id, block, attr }); } };
    const stack = [tree];
    while (stack.length) {
        const n = stack.pop();
        if (!n || typeof n !== 'object') continue;
        if (Array.isArray(n)) { for (let i = n.length - 1; i >= 0; i--) stack.push(n[i]); continue; }
        if (n.type === 'text' && typeof n.value === 'string') for (const l of fileLinksIn(unhide(n.value)).links) add(l.id, 'text', null);
        if (n.attrs && typeof n.attrs === 'object' && typeof n.type === 'string') {
            for (const key of Object.keys(n.attrs)) for (const id of listOf(n.attrs[key])) if (MEDIA_ID_RE.test(id)) add(id, n.type, key);
        }
        if (Array.isArray(n.children)) stack.push(n.children);
    }
    return out;
}

// ---- the registry: every block is one entry ----------------------------------------------------

/**
 * A block is one entry: { name, title, icon, about, settings, rows, example, validate, render, toText }. TYPES, validate(),
 * render(), toText() and describe() all read it; a host adds its own with register() (Community's poll, Services' form)
 * and no site changes its editor for it.
 *
 *   settings: { <name>: { type, label, help, choices, default, required, min, max, many, check(v) → words | null } }
 *   type: text | number | choice | colour | switch | file (a med_… id; many: several) | columns | link | date | person
 *   rows: { shape, example }   for a block made of rows: the shape of one row in words
 *   validate(node, say, state)   say(words) for each mistake; the settings of a host's block are checked before it
 *   render(node, c) → HTML       c: { options, rel, headingShift, inner(node), esc, settings (good values, else defaults) }
 *   toText(node, c)              c.push(words…) and c.children() (its inside); without it the inside is read
 */
const SETTING_TYPES = Object.freeze(['text', 'number', 'choice', 'colour', 'switch', 'file', 'columns', 'link', 'date', 'person']);
const REGISTRY = new Map();
let TYPES = Object.freeze({});
let TYPE_NAMES = Object.freeze([]);
const EX = { a: 'med_01J8ZQ4X3M000000000000000A', b: 'med_01J8ZQ4X3M000000000000000B' };

const listWords = (list) => (list.length > 1 ? list.slice(0, -1).join(', ') + ' or ' + list[list.length - 1] : String(list[0]));
const isOn = (v) => v === true || v === 'true';
/** What is wrong with one value of a setting, in words after "<block> <setting> ", or null. */
function settingProblem(s, v) {
    if (v === true && s.type !== 'switch') return 'needs a value';
    if (s.check) return s.check(v);
    const text = String(v);
    switch (s.type) {
        case 'choice': return s.choices.includes(text) ? null : 'must be ' + listWords(s.choices);
        case 'number': {
            const n = Number(text);
            if (!text.trim() || !Number.isFinite(n)) return 'must be a number';
            return (s.min !== undefined && n < s.min) || (s.max !== undefined && n > s.max) ? 'must be a number from ' + s.min + ' to ' + s.max : null;
        }
        case 'switch': return v === true || text === 'true' || text === 'false' ? null : 'is on when written alone, or "false"';
        case 'file': {
            const ids = s.many ? listOf(v) : [text];
            return ids.length && ids.every((id) => MEDIA_ID_RE.test(id)) ? null : 'must be ' + (s.many ? 'Media object ids (med_...)' : 'a Media object id (med_...)');
        }
        case 'link': return safeHref(text) && !/^mailto:/i.test(text) ? null : 'must be a link: https://… or a path like /about';
        case 'date': return DATE_RE.test(text) ? null : 'must be a date (YYYY-MM-DD)';
        case 'colour': return /^#[0-9a-f]{6}$/i.test(text) || (s.choices || []).includes(text) ? null : 'must be a colour like #9146ff' + (s.choices ? ' or ' + listWords(s.choices) : '');
        case 'person': return SUBJECT_RE.test(text) && !text.startsWith('gst_') ? null : 'must be an account id (usr_...)';
        case 'columns': return FILE_ATTRS.columns(text);
        default: return text.length > (s.max || 200) ? 'is longer than ' + (s.max || 200) + ' characters' : null;
    }
}
/** The settings of a block as render and toText use them: each good value, else its default, else null. */
function settingsFor(entry, node) {
    const a = node.attrs || {}, out = {};
    for (const [key, s] of Object.entries(entry.settings)) {
        const v = a[key];
        if (v === undefined || settingProblem(s, v)) out[key] = s.default !== undefined ? s.default : null;
        else out[key] = s.type === 'switch' ? isOn(v) : s.type === 'number' ? Number(v) : s.type === 'file' && s.many ? listOf(v) : v;
    }
    return Object.freeze(out);
}
/** A strict entry's settings checked from their description: unknown ones, empty ones, wrong ones. */
function checkSettings(entry, node, say) {
    const a = node.attrs || {}, known = Object.keys(entry.settings);
    for (const key of Object.keys(a)) {
        const s = entry.settings[key];
        if (!s) { say(node.type + ' does not know the setting "' + key.slice(0, 40) + '"' + (known.length ? '; it knows ' + known.join(', ') : '')); continue; }
        if (entry.requires.includes(key) && (a[key] === '' || a[key] === true)) continue;   // "needs …" said it already
        const wrong = a[key] === '' ? 'needs a value' : settingProblem(s, a[key]);
        if (wrong) say(node.type + ' ' + key + ' ' + wrong);
    }
}

function entryOf(spec, builtIn) {
    const bad = (why) => { throw new TypeError('blocks.register: ' + why); };
    if (!spec || typeof spec !== 'object') bad('give it one block: { name, title, settings, render, toText }');
    const name = spec.name;
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,31}$/.test(name)) bad('a block name is a-z, 0-9 and _, starting with a letter');
    if (REGISTRY.has(name)) bad('there is a block called "' + name + '" already');
    if (typeof spec.title !== 'string' || !spec.title.trim()) bad(name + ' needs a title');
    if (typeof spec.render !== 'function') bad(name + ' needs render(node, c)');
    for (const f of ['validate', 'toText']) if (spec[f] !== undefined && typeof spec[f] !== 'function') bad(name + ' ' + f + ' must be a function');
    const settings = {};
    for (const [key, s] of Object.entries(spec.settings || {})) {
        if (!/^[a-z][a-z0-9_-]{0,39}$/.test(key)) bad(name + ': "' + key + '" is not a setting name');
        if (!s || !SETTING_TYPES.includes(s.type)) bad(name + ' ' + key + ': the type is ' + listWords(SETTING_TYPES));
        if (s.type === 'choice' && !(Array.isArray(s.choices) && s.choices.length && s.choices.every((c) => typeof c === 'string'))) bad(name + ' ' + key + ': a choice needs its choices');
        if (s.check !== undefined && typeof s.check !== 'function') bad(name + ' ' + key + ': check is a function');
        settings[key] = Object.freeze({ ...s, label: typeof s.label === 'string' && s.label ? s.label : key, ...(s.choices ? { choices: Object.freeze([...s.choices]) } : {}) });
    }
    if (spec.rows !== undefined && !(spec.rows && typeof spec.rows.shape === 'string')) bad(name + ' rows is { shape, example }');
    const text = (v) => (typeof v === 'string' ? v : '');
    return Object.freeze({
        name, title: spec.title.trim(), icon: text(spec.icon) || 'square', about: text(spec.about), leaf: spec.leaf === true,
        settings: Object.freeze(settings), rows: spec.rows ? Object.freeze({ shape: spec.rows.shape, example: text(spec.rows.example) }) : null,
        inside: Array.isArray(spec.inside) ? Object.freeze(spec.inside.map(String)) : null, example: text(spec.example),
        validate: spec.validate || null, render: spec.render, toText: spec.toText || null,
        builtIn, strict: !builtIn || spec.strict === true, requires: Object.freeze(Object.keys(settings).filter((k) => settings[k].required)),
    });
}
function add(spec, builtIn) {
    const entry = entryOf(spec, builtIn);
    REGISTRY.set(entry.name, entry);
    TYPES = Object.freeze(Object.fromEntries([...REGISTRY.values()].map((e) => [e.name, Object.freeze({ leaf: e.leaf, requires: e.requires })])));
    TYPE_NAMES = Object.freeze([...REGISTRY.keys()]);
    return entry;
}
const builtIn = (spec) => add(spec, true);

/** A host's own block, through the same registry: validate, render, toText and describe know it from then on. */
function register(spec) { return describeEntry(add(spec, false)); }

/** One entry as plain JSON: what an editor's form, the API guide and an agent's list need. */
function describeEntry(e) {
    const settings = {};
    for (const [key, s] of Object.entries(e.settings)) {
        const out = { type: s.type, label: s.label };
        for (const k of ['help', 'choices', 'default', 'min', 'max', 'many']) if (s[k] !== undefined) out[k] = s[k];
        if (s.required) out.required = true;
        settings[key] = out;
    }
    return JSON.parse(JSON.stringify({
        name: e.name, title: e.title, icon: e.icon, about: e.about, from: e.builtIn ? 'openvibe-publishing' : 'host',
        body: e.leaf ? 'none' : e.rows ? 'rows' : 'words', inside: e.inside, settings, rows: e.rows, example: e.example,
    }));
}

/** The elements inside a line of words (not blocks): an icon or logo, a link to a place in a file, an AI app's name. */
const INLINE = [
    { name: 'icon', title: 'Icon or logo', icon: 'star', write: '[[icon:name setting=value|words]]',
        about: 'Our own icons, brands, AI apps and our sites by name (all of them: openvibe.design/icons), or a picture of your own by its Media id. brand:, ai: and site: pick one set.',
        settings: {
            size: { type: 'choice', label: 'Size', choices: marks.SETTINGS.size, default: 'm' },
            look: { type: 'choice', label: 'Look', choices: marks.SETTINGS.look, default: 'plain', help: 'brands and AI apps stand on a tile unless told' },
            color: { type: 'colour', label: 'Colour', choices: marks.SETTINGS.color, help: 'one of the page\'s colours, or #9146ff' },
        },
        example: 'Live on [[icon:twitch|Twitch]] and [[icon:live size=l color=accent]] here.' },
    { name: 'file', title: 'Link to a place in a file', icon: 'link', write: '[[file:med_…#place|words]]',
        about: 'Words that open a file at one row, line, page, JSON path or time; the file is lit there.',
        settings: {
            at: { type: 'text', label: 'Place', help: 'R12 a row, L40-52 lines, P3 a page, /a/b a JSON path, 1:23 a time' },
            words: { type: 'text', label: 'Words', help: 'what the reader sees; without them the file\'s name' },
        },
        example: 'See [[file:' + EX.a + '#R12|the twelfth row]].' },
    { name: 'ai', title: 'AI app name', icon: 'robot', write: '[[ai:Name]]', about: 'An AI app\'s name with its logo in front of it.', settings: {},
        example: 'We asked [[ai:Claude]] first.' },
];

/** Every block and inline element with its settings, defaults, choices, help and an example, as plain JSON. */
function describe() {
    return { blocks: [...REGISTRY.values()].map(describeEntry), inline: JSON.parse(JSON.stringify(INLINE)) };
}

// ---- the blocks --------------------------------------------------------------------------------

const S = (type, label, help, more) => ({ type, label, ...(help ? { help } : {}), ...more });
const TITLE = S('text', 'Title', 'shown above it');
const CAPTION = S('text', 'Caption', 'words under it', { max: 500 });
const PICTURE_SETTINGS = {
    size: S('choice', 'Size', 'how much of the page it takes; text is the column of the words', { choices: PICTURE.size }),
    align: S('choice', 'Place', 'a small one may have the words beside it', { choices: PICTURE.align, default: 'center' }),
    frame: S('choice', 'Frame', null, { choices: PICTURE.frame, default: 'none' }),
    ratio: S('text', 'Shape', 'like 16:9, 4:3, 1:1 or 9:16; it is cropped to it'),
    focus: S('text', 'What stays', 'the part that stays visible when it is cropped: left, right, top, bottom, left top … or 30% 20%'),
    link: S('link', 'Link', 'pressing the picture opens it'),
};
const CROP = { ratio: PICTURE_SETTINGS.ratio, focus: PICTURE_SETTINGS.focus };
const IMAGE_WORDS = {
    alt: S('text', 'Words for who cannot see it', 'else Media\'s'), caption: CAPTION,
    credit: S('text', 'Credit', 'else what Media knows'), width: S('number', 'Width', 'in pixels, else Media\'s', { min: 1, max: 20000 }),
    height: S('number', 'Height', 'in pixels, else Media\'s', { min: 1, max: 20000 }),
};
const blockTitle = (a, cls) => (typeof a.title === 'string' ? '<p class="ov-block-title' + (cls ? ' ' + cls : '') + '" role="heading" aria-level="3">' + esc(a.title) + '</p>' : '');
/** The parts of tabs or columns: its part blocks, in order. */
const partsOf = (node) => (node.children || []).filter((c) => c.type === 'part');
/** A short stable name for one block's radio group, from what is in it. */
function groupName(node, n) {
    let h = 2166136261;
    for (const ch of JSON.stringify(node)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    return 'ov-tabs-' + h.toString(36) + '-' + n;
}

builtIn({
    name: 'hero', title: 'Opening', icon: 'image', about: 'The opening of a post: its art, a kicker, the title and the teaser.',
    settings: { art: S('file', 'Art'), kicker: S('text', 'Kicker', 'a word above the title, like Devblog'), date: S('date', 'Date'), ...CROP },
    example: ':::hero{art="' + EX.a + '" kicker="Devblog" date="2026-11-09"}\n# Blueprint rework\nThe teaser goes here.\n:::',
    validate(node, say) { const a = node.attrs || {}; if (typeof a.art === 'string' && !MEDIA_ID_RE.test(a.art)) say('hero art must be a Media object id (med_...)'); },
    render(node, c) {
        const a = node.attrs || {};
        const { headingShift, inner, figureOf } = c;
        const art = typeof a.art === 'string' ? a.art : null;
        const body = inner(node, Math.max(0, headingShift - 1));
        return '<header class="ov-hero"'
            + (a.kicker ? ' data-kicker="' + esc(a.kicker) + '"' : '') + '>'
            + (art ? figureOf(node, art, 'ov-hero-art') : '')
            + (a.kicker ? '<p class="ov-kicker">' + esc(a.kicker) + '</p>' : '')
            + (a.date ? '<p class="ov-hero-date"><time datetime="' + esc(a.date) + '">' + esc(a.date) + '</time></p>' : '')
            + '<div class="ov-hero-body">' + body + '</div>'
            + '</header>';
    },
    toText(node, c) { const a = node.attrs || {}; if (a.kicker) c.push(String(a.kicker)); c.children(); },
});
builtIn({
    name: 'section', title: 'Section', icon: 'heading', about: 'A part of a post with its own heading, who wrote it and the readers\' thumbs.',
    settings: { id: S('text', 'Address', 'a lowercase slug: the #part of the link'), by: S('person', 'Written by'), react: S('switch', 'Thumbs', 'readers may say it is good', { default: false }) },
    example: ':::section{id="blueprint-rework" react}\n## Blueprint rework\nThe words of this part.\n:::',
    validate(node, say, state) {
        const a = node.attrs || {};
        if (a.id !== undefined) {
            if (typeof a.id !== 'string' || !SLUG_RE.test(a.id)) say('section id must be a lowercase slug');
            else if (state.seenIds.has(a.id)) say('two sections share the id "' + a.id + '"');
            else state.seenIds.add(a.id);
        }
        if (a.by !== undefined && typeof a.by === 'string' && !SUBJECT_RE.test(a.by)) say('section by must be a subject id (usr_...)');
    },
    render(node, c) {
        const a = node.attrs || {};
        const { headingShift, inner, reactionsForm, bylineOf } = c;
        const id = typeof a.id === 'string' ? a.id : null;
        const body = inner(node, Math.max(0, headingShift - 1));
        const react = a.react !== undefined && a.react !== false;
        return '<section class="ov-section' + (id ? '' : ' ov-section-noid') + '"'
            + (id ? ' id="' + esc(id) + '" data-section-id="' + esc(id) + '"' : '') + '>'
            + bylineOf(node)
            + body
            + (react && id ? reactionsForm(id) : '')
            + '</section>';
    },
});
builtIn({
    name: 'figure', title: 'Picture', icon: 'image', about: 'A picture from Media with its words and credit; how it stands is set here.', leaf: true,
    settings: { src: S('file', 'Picture', null, { required: true }), ...IMAGE_WORDS, ...PICTURE_SETTINGS },
    example: ':::figure{src="' + EX.a + '" alt="The channel header" size="wide"}:::',
    validate(node, say) {
        const a = node.attrs || {};
        if (a.align && a.align !== 'center' && a.size !== 'small') say('figure align="' + String(a.align).slice(0, 10) + '" needs size="small": only a small picture has words beside it');
        if (typeof a.src === 'string' && !MEDIA_ID_RE.test(a.src)) say('figure src must be a Media object id (med_...)');
    },
    render(node, c) {
        const a = node.attrs || {};
        const { figureOf } = c;
        return figureOf(node, a.src, 'ov-figure');
    },
    toText(node, c) { const a = node.attrs || {}; if (a.alt) c.push(String(a.alt)); c.children(); },
});
const captionText = (node, c) => { const a = node.attrs || {}; if (a.caption) c.push(String(a.caption)); c.children(); };
builtIn({
    name: 'compare', title: 'Before and after', icon: 'swap', about: 'Two pictures side by side: how it was and how it is.', leaf: true,
    settings: { before: S('file', 'Before', null, { required: true }), after: S('file', 'After', null, { required: true }), caption: CAPTION, ...CROP },
    example: ':::compare{before="' + EX.a + '" after="' + EX.b + '" caption="Before and after the rework"}:::',
    validate(node, say) {
        const a = node.attrs || {};
        for (const key of ['before', 'after']) {
            if (typeof a[key] === 'string' && !MEDIA_ID_RE.test(a[key])) say('compare ' + key + ' must be a Media object id (med_...)');
        }
    },
    render(node, c) {
        const a = node.attrs || {};
        const { img } = c;
        const before = img(node, a.before, 'ov-compare-before');
        const after = img(node, a.after, 'ov-compare-after');
        const caption = typeof a.caption === 'string' && a.caption
            ? '<figcaption>' + esc(a.caption) + '</figcaption>' : '';
        return '<figure class="ov-compare">'
            + '<div class="ov-compare-pair">' + before + after + '</div>'
            + caption + '</figure>';
    },
    toText: captionText,
});
builtIn({
    name: 'gallery', title: 'Gallery', icon: 'grid', about: 'Several pictures in a grid.', leaf: true,
    settings: { items: S('file', 'Pictures', 'their ids, split by spaces', { required: true, many: true }), caption: CAPTION, ...CROP },
    example: ':::gallery{items="' + EX.a + ' ' + EX.b + '" caption="The new pages"}:::',
    validate(node, say) {
        const items = listOf((node.attrs || {}).items);
        if (!items.length) say('gallery needs at least one Media object id');
        for (const id of items) if (!MEDIA_ID_RE.test(id)) say('gallery item "' + id + '" is not a Media object id (med_...)');
    },
    render(node, c) {
        const a = node.attrs || {};
        const { figureOf } = c;
        const items = listOf(a.items);
        const figures = items.map((id) => figureOf({ type: 'figure', attrs: Object.fromEntries(['ratio', 'focus'].filter((k) => a[k] !== undefined).map((k) => [k, a[k]])), children: [] }, id, 'ov-gallery-item')).join('');
        const caption = typeof a.caption === 'string' && a.caption
            ? '<figcaption>' + esc(a.caption) + '</figcaption>' : '';
        return '<figure class="ov-gallery"><div class="ov-gallery-grid">' + figures + '</div>' + caption + '</figure>';
    },
    toText: captionText,
});
const clipCheck = (node, say) => { const a = node.attrs || {}; if (typeof a.id === 'string' && !CLIP_ID_RE.test(a.id)) say(node.type + ' id must be a clip or video id'); };
builtIn({
    name: 'clip', title: 'Clip', icon: 'scissors', about: 'A clip from a stream, as a link to it.', leaf: true,
    settings: { id: S('text', 'Clip', 'its id: clp_…', { required: true }) },
    example: ':::clip{id="clp_01J8ZQ4X3M000000000000000C"}:::',
    validate: clipCheck,
    render(node, c) {
        const a = node.attrs || {};
        const { rel } = c;
        return '<figure class="ov-clip" data-clip-id="' + esc(a.id || '') + '"><a href="/clips/' + esc(a.id || '') + '" rel="noopener">Clip</a></figure>';
    },
});
builtIn({
    name: 'pic', title: 'Picture by its id', icon: 'image', about: 'A picture from Media, like figure, by its id.', leaf: true,
    settings: { id: S('file', 'Picture', null, { required: true }), ...IMAGE_WORDS, ...PICTURE_SETTINGS },
    example: ':::pic{id="' + EX.a + '" alt="The new player"}:::',
    validate(node, say) { const a = node.attrs || {}; if (typeof a.id === 'string' && !MEDIA_ID_RE.test(a.id)) say('pic id must be a Media object id (med_...)'); },
    render(node, c) {
        const a = node.attrs || {};
        const { figureOf } = c;
        return figureOf(node, a.id, 'ov-pic');
    },
});
builtIn({
    name: 'video', title: 'Video', icon: 'film', about: 'A video, as a link to it.', leaf: true,
    settings: { id: S('text', 'Video', 'its id: vod_…', { required: true }) },
    example: ':::video{id="vod_01J8ZQ4X3M000000000000000C"}:::',
    validate: clipCheck,
    render(node, c) {
        const a = node.attrs || {};
        const { rel } = c;
        return '<figure class="ov-video" data-video-id="' + esc(a.id || '') + '"><a href="/videos/' + esc(a.id || '') + '" rel="noopener">Video</a></figure>';
    },
});
// A recording: who and when, a player (blocks-audio.js turns the browser's own into ours) and the words. The words
// are always in the page, so it reads the same with the sound off, in a feed or with no script.
builtIn({
    name: 'audio', title: 'Recording', icon: 'mic', about: 'A recording with who is heard and the words; a line that starts with its time plays from there.',
    settings: {
        src: S('file', 'Sound', null, { required: true }), by: S('text', 'Who is heard'), title: S('text', 'Title'), when: S('text', 'When'),
        seconds: S('number', 'Length', 'in seconds', { min: 1, max: 36000 }), peaks: S('text', 'Outline', '8 to 240 characters 0-9 and a-z, one a bar'),
    },
    rows: { shape: '"0:04 words": the time a line starts, then the words (or plain words)', example: '0:04 Here is what changed.' },
    example: ':::audio{src="' + EX.a + '" by="Alex" when="2 January" seconds="18"}\n0:00 Welcome back.\n0:04 Here is what changed.\n:::',
    validate(node, say) {
        const a = node.attrs || {};
        if (typeof a.src === 'string' && !MEDIA_ID_RE.test(a.src)) say('audio src must be a Media object id (med_...)');
        if (a.peaks !== undefined && !PEAKS_RE.test(String(a.peaks))) say('audio peaks must be 8 to 240 characters, 0-9 and a-z, one a bar');
        if (a.seconds !== undefined && !(Number(a.seconds) > 0 && Number(a.seconds) <= 36000)) say('audio seconds must be a length in seconds');
    },
    render(node, c) {
        const a = node.attrs || {};
        const { options, headingShift, inner } = c;
        const media = typeof options.media === 'function' ? options.media(a.src) : null;
        const url = safeHref(media && !media.broken && typeof options.urlFor === 'function' ? options.urlFor(a.src, media) : null);
        const said = audioLines(node), head = audioHead(a), seconds = Number(a.seconds) > 0 ? Number(a.seconds) : 0;
        const words = said
            ? said.map((r) => '<p class="ov-audio-line" data-at="' + r.at + '"><button type="button" class="ov-audio-at" aria-label="Play from ' + clock(r.at) + '">' + clock(r.at) + '</button> <span>' + esc(r.text) + '</span></p>').join('')
            : inner(node, headingShift);
        const wave = PEAKS_RE.test(String(a.peaks || '')) ? String(a.peaks) : '4'.repeat(48);
        const path = Array.from(wave, (c, i) => { const v = 1 + parseInt(c, 36) * 29 / 35; return 'M' + (i * 3 + 1.5) + ' ' + (16 - v / 2).toFixed(1) + 'v' + v.toFixed(1); }).join('');
        const bars = (cls) => '<svg class="' + cls + '" viewBox="0 0 ' + wave.length * 3 + ' 32" preserveAspectRatio="none" aria-hidden="true"><path d="' + path + '"/></svg>';
        return '<figure class="ov-audio" data-media-id="' + esc(a.src || '') + '" data-state="' + (url ? 'available' : 'broken') + '"' + (url ? ' data-ov-audio' : '') + '>'
            + (head ? '<figcaption class="ov-audio-by">' + [a.by && '<b>' + esc(a.by) + '</b>', a.title && esc(a.title), a.when && '<span>' + esc(a.when) + '</span>'].filter(Boolean).join(' · ') + '</figcaption>' : '')
            + (url
                ? '<div class="ov-audio-bar"><button type="button" class="ov-audio-play" aria-label="' + esc('Play' + (head ? ': ' + head : '')) + '"></button>'
                    + '<div class="ov-audio-wave">' + bars('ov-audio-all') + bars('ov-audio-done')
                    + '<input class="ov-audio-seek" type="range" min="0" max="' + (seconds || 1) + '" step="0.1" value="0" aria-label="Position in the recording"></div>'
                    + '<span class="ov-audio-time">' + (seconds ? clock(seconds) : '') + '</span></div>'
                    + '<audio controls preload="none" src="' + esc(url) + '"></audio>'
                : '<div class="ov-media-missing" role="note">This recording is no longer available.</div>')
            + (words ? '<blockquote class="ov-audio-words">' + words + '</blockquote>' : '')
            + '</figure>';
    },
    toText(node, c) {
        const said = audioLines(node), head = audioHead(node.attrs || {});
        if (head) c.push(head + (said || (node.children || []).length ? ':' : ''));
        if (said) { c.push(said.map((r) => r.text).join(' ')); return; }
        c.children();
    },
});
builtIn({
    name: 'embed', title: 'Link out', icon: 'link', about: 'A link to another page, as a row to press.', leaf: true,
    settings: { url: S('link', 'Address', 'https://…', { required: true }) },
    example: ':::embed{url="https://openvibe.live/"}:::',
    validate(node, say) { const a = node.attrs || {}; if (typeof a.url === 'string' && !SAFE_URL_RE.test(a.url)) say('embed url must be http(s)'); },
    render(node, c) {
        const a = node.attrs || {};
        const { rel } = c;
        const url = typeof a.url === 'string' ? a.url.trim() : '';
        // A link only for http(s): render() is safe on its own, even for a caller that skipped validate()
        // (":::embed{url=\"javascript:…\"}" would otherwise be a clickable script).
        if (!SAFE_URL_RE.test(url)) return '<figure class="ov-embed"><span>' + esc(url) + '</span></figure>';
        return '<figure class="ov-embed"><a href="' + esc(url) + '" rel="noopener nofollow">' + esc(url) + '</a></figure>';
    },
});
builtIn({
    name: 'callout', title: 'Callout', icon: 'info', about: 'Words that stand out: a note, a warning or a tip.',
    settings: { tone: S('choice', 'Tone', null, { choices: CALLOUT_TONES, required: true }), title: TITLE },
    example: ':::callout{tone="tip" title="Good to know"}\nYou can undo this later.\n:::',
    validate(node, say) { const a = node.attrs || {}; if (typeof a.tone === 'string' && !CALLOUT_TONES.includes(a.tone)) say('callout tone must be one of ' + CALLOUT_TONES.join(', ')); },
    render(node, c) {
        const a = node.attrs || {};
        const { headingShift, inner } = c;
        const tone = CALLOUT_TONES.includes(a.tone) ? a.tone : 'info';
        const title = typeof a.title === 'string' ? '<p class="ov-callout-title">' + esc(a.title) + '</p>' : '';
        return '<aside class="ov-callout ov-callout-' + esc(tone) + '">' + title + inner(node, headingShift) + '</aside>';
    },
    toText(node, c) { const a = node.attrs || {}; if (a.title) c.push(String(a.title)); c.children(); },
});
/** A number read from a file: from is a Media id and every {…} is something it can read. */
function fromCheck(node, say) {
    const a = node.attrs || {};
    if (a.from === undefined) return;
    if (mediaError(a.from)) say(node.type + ' from must be a Media object id (med_...)');
    const values = node.type === 'stat' ? [String(a.value || '').includes('{') ? a.value : '{' + a.value + '}']
        : rowsOf(node).map((row) => (statRow(row) || {}).value || '');
    for (const value of values) {
        for (const m of String(value).matchAll(NUMBER_RE)) {
            if (!numberExpression(m[1])) say(node.type + ': "{' + m[1].slice(0, 60) + '}" is not a number it can read; write {rows}, {rows where column=value} or {sum column}');
        }
    }
}
builtIn({
    name: 'stat', title: 'Number', icon: 'hash', about: 'One big number with its words; it may be read from a file.', leaf: true,
    settings: { value: S('text', 'Number', 'with from: rows, sum amount, rows where status=affected', { required: true }), label: S('text', 'Words', null, { required: true }), from: S('file', 'Read from the file') },
    example: ':::stat{value="43" label="sites updated"}:::',
    validate(node, say) {
        const a = node.attrs || {};
        fromCheck(node, say);
        if (typeof a.value === 'string' && a.value.length > (a.from === undefined ? 40 : 200)) say('stat value is too long');
    },
    render(node, c) {
        const a = node.attrs || {};
        const { options } = c;
        return '<div class="ov-stat"><span class="ov-stat-value">' + esc(a.from === undefined ? a.value : withNumbers(a.value, a.from, options, true)) + '</span>'
            + '<span class="ov-stat-label">' + esc(a.label) + '</span></div>';
    },
    toText(node, c) {
        const a = node.attrs || {};
        if (a.from !== undefined) { c.push(withNumbers(a.value, a.from, c.options, true) + ' ' + String(a.label)); return; }
        c.push(String(a.value) + ' ' + String(a.label));
        c.children();
    },
});
builtIn({
    name: 'patchnotes', title: 'Patch notes', icon: 'list', about: 'Every change on our sites between two days, folded.', leaf: true,
    settings: { from: S('date', 'From'), to: S('date', 'To') },
    example: ':::patchnotes{from="2026-12-01" to="2026-12-31"}:::',
    validate(node, say) {
        const a = node.attrs || {};
        for (const key of ['from', 'to']) {
            if (a[key] !== undefined && !DATE_RE.test(String(a[key]))) say('patchnotes ' + key + ' must be a date (YYYY-MM-DD)');
        }
    },
    render(node, c) {
        const { patchNotesHtml } = c;
        return patchNotesHtml(node);
    },
    toText(node, c) { c.push('Patch notes'); c.children(); },
});
builtIn({
    name: 'infobox', title: 'Facts box', icon: 'sidebar', about: 'A box of facts beside the words.',
    settings: { title: TITLE }, rows: { shape: 'name: value, one a line', example: 'Founded: 2022' },
    example: ':::infobox{title="Kick"}\nFounded: 2022\nHome: Melbourne\n:::',
    render(node, c) {
        const a = node.attrs || {};
        const items = rowsOf(node).map((row) => {
            const kv = splitRow(row);
            if (!kv) return '<div class="ov-infobox-row"><dd class="ov-infobox-value">' + esc(row) + '</dd></div>';
            return '<div class="ov-infobox-row"><dt class="ov-infobox-key">' + esc(kv[0]) + '</dt>'
                + '<dd class="ov-infobox-value">' + esc(kv[1]) + '</dd></div>';
        }).join('');
        const title = typeof a.title === 'string' ? '<p class="ov-block-title ov-infobox-title" role="heading" aria-level="3">' + esc(a.title) + '</p>' : '';
        return '<aside class="ov-infobox">' + title + '<dl>' + items + '</dl></aside>';
    },
});
builtIn({
    name: 'timeline', title: 'Timeline', icon: 'timeline', about: 'What happened when, in order.',
    settings: { title: TITLE }, rows: { shape: 'when: what happened (a date, a time like 21:40, or [time](https://…) that opens it)', example: '21:40: The first report' },
    example: ':::timeline{title="The night"}\n21:40: The first report\n22:05: Fixed for everyone\n:::',
    render(node, c) {
        const a = node.attrs || {};
        const items = rowsOf(node).map((row) => {
            const kv = splitRow(row);
            if (!kv) return '<li class="ov-timeline-item"><span class="ov-timeline-text">' + esc(row) + '</span></li>';
            const at = linkedWhen(kv[0]);
            const stamp = '<time class="ov-timeline-when"' + (WHEN_RE.test(at.when) ? ' datetime="' + esc(at.when) + '"' : '') + '>' + esc(at.when) + '</time>';
            return '<li class="ov-timeline-item">' + (at.href ? '<a class="ov-timeline-open" href="' + esc(at.href) + '" title="Open it in the log">' + stamp + '</a>' : stamp)
                + '<span class="ov-timeline-text">' + esc(kv[1]) + '</span></li>';
        }).join('');
        const title = typeof a.title === 'string' ? '<p class="ov-block-title ov-timeline-title" role="heading" aria-level="3">' + esc(a.title) + '</p>' : '';
        return '<div class="ov-timeline">' + title + '<ol>' + items + '</ol></div>';
    },
});
builtIn({
    name: 'quote', title: 'Quote', icon: 'quote', about: 'Words someone said or wrote, with who.',
    settings: { by: S('text', 'Who'), kind: S('choice', 'Look', 'report: a pasted write-up; pull: large; chat: a line from chat', { choices: QUOTE_KINDS }), label: S('text', 'Chip', 'with kind="report": what the chip says', { default: 'Quoted report' }) },
    example: ':::quote{by="A viewer" kind="pull"}\nIt finally feels fast.\n:::',
    render(node, c) {
        const a = node.attrs || {};
        const { headingShift, inner } = c;
        const body = inner(node, headingShift);
        const by = typeof a.by === 'string' && a.by ? '<footer class="ov-quote-by">— ' + esc(a.by) + '</footer>' : '';
        // 1.12.2 (the owner, 12-18: "All these quote areas need to look a little less generic and more customized"):
        // a quote has a kind. report: a pasted write-up (a chip names it, label= overrides "Quoted report"); pull: a
        // large pull quote; chat: a line from chat. Anything else is the plain quote.
        const kind = QUOTE_KINDS.includes(a.kind) ? a.kind : '';
        const chip = kind === 'report' ? '<span class="ov-quote-chip">' + esc(typeof a.label === 'string' && a.label ? a.label : 'Quoted report') + '</span>' : '';
        return '<blockquote class="ov-quote' + (kind ? ' ov-quote-' + kind : '') + '">' + chip + body + by + '</blockquote>';
    },
});
builtIn({
    name: 'stats', title: 'Numbers', icon: 'chart', about: 'A few numbers side by side, with before and after; they may be read from a file.',
    settings: { title: TITLE, from: S('file', 'Read from the file', 'then a value may hold {rows where status=affected} or {sum amount}') },
    rows: { shape: 'label: value, or label: before → after (badge)', example: 'Load time: 2.1 s → 0.9 s (−57%)' },
    example: ':::stats{title="This month"}\nSites: 43\nLoad time: 2.1 s → 0.9 s (−57%)\n:::',
    validate(node, say) { fromCheck(node, say); richRowsCheck(node, say); },
    render(node, c) {
        const a = node.attrs || {};
        const { options } = c;
        const title = typeof a.title === 'string' ? '<p class="ov-block-title ov-stats-title" role="heading" aria-level="3">' + esc(a.title) + '</p>' : '';
        const read = (v) => (a.from === undefined ? v : withNumbers(v, a.from, options, false));
        const cells = rowsOf(node).map(statRow).filter(Boolean).map((r) => ({ ...r, from: r.from && read(r.from), value: read(r.value) })).map((r) => '<div class="ov-stats-cell">'
            + '<span class="ov-stats-label">' + esc(r.label) + '</span>'
            + (r.badge ? '<span class="ov-stats-badge">' + esc(r.badge) + '</span>' : '')
            + '<span class="ov-stats-nums">' + (r.from ? '<span class="ov-stats-from">' + esc(r.from) + '</span><span class="ov-stats-arrow" aria-label="to">→</span>' : '')
            + '<span class="ov-stats-value">' + esc(r.value) + '</span></span></div>').join('');
        return '<div class="ov-stats">' + title + '<div class="ov-stats-grid">' + cells + '</div></div>';
    },
    toText(node, c) {
        const a = node.attrs || {};
        if (a.from === undefined) { richRowsText(node, c); return; }
        if (typeof a.title === 'string') c.push(a.title);
        for (const r of rowsOf(node).map(statRow).filter(Boolean)) {
            const n = (v) => withNumbers(v, a.from, c.options, false);
            c.push(r.label + ': ' + (r.from ? n(r.from) + ' → ' : '') + n(r.value) + (r.badge ? ' (' + r.badge + ')' : ''));
        }
    },
});
builtIn({
    name: 'cards', title: 'Cards', icon: 'card', about: 'Short cards in a grid, each with its tone.',
    settings: { title: TITLE }, rows: { shape: 'tone | kicker | title | note (tone: ' + CARD_TONES.join(', ') + '; the note may be left out)', example: 'good | Chat | Stays as it is | nothing to do' },
    example: ':::cards\ngood | Chat | Stays as it is | nothing to do\nwarn | Clips | Moves to Media\n:::',
    validate: (node, say) => richRowsCheck(node, say),
    render(node, c) {
        const a = node.attrs || {};
        const title = typeof a.title === 'string' ? '<p class="ov-block-title ov-cards-title" role="heading" aria-level="3">' + esc(a.title) + '</p>' : '';
        const cells = rowsOf(node).map(cardRow).filter((c) => c && CARD_TONES.includes(c.tone)).map((c) => '<div class="ov-card ov-card-' + esc(c.tone) + '">'
            + '<span class="ov-card-kicker">' + esc(c.kicker) + '</span><span class="ov-card-title">' + esc(c.title) + '</span>'
            + (c.note ? '<span class="ov-card-note">' + esc(c.note) + '</span>' : '') + '</div>').join('');
        return '<div class="ov-cards">' + title + '<div class="ov-cards-grid">' + cells + '</div></div>';
    },
    toText: (node, c) => richRowsText(node, c),
});
builtIn({
    name: 'steps', title: 'Steps', icon: 'steps', about: 'What to do, one step after the other.',
    settings: { title: TITLE }, rows: { shape: 'title: detail', example: 'Sign in: with your OpenVibe name' },
    example: ':::steps\nSign in: with your OpenVibe name\nPick a file: any file works\n:::',
    validate: (node, say) => richRowsCheck(node, say),
    render(node, c) {
        const a = node.attrs || {};
        const title = typeof a.title === 'string' ? '<p class="ov-block-title ov-steps-title" role="heading" aria-level="3">' + esc(a.title) + '</p>' : '';
        const items = rowsOf(node).map(richPair).filter(Boolean).map(([name, detail]) =>
            '<li class="ov-step"><span class="ov-step-title">' + esc(name) + '</span>'
                + '<span class="ov-step-detail">' + esc(detail) + '</span></li>').join('');
        return '<div class="ov-steps">' + title + '<ol>' + items + '</ol></div>';
    },
    toText: (node, c) => richRowsText(node, c),
});
builtIn({
    name: 'chat', title: 'Chat lines', icon: 'chat', about: 'Lines from a chat, with who said them, where and when.',
    settings: { title: TITLE, source: S('text', 'Where it is from', 'words under the lines') },
    rows: { shape: 'who (Kick) · when: words, or !! when: something that happened', example: 'alex (Kick) · 9:55 pm: it works now' },
    example: ':::chat{title="From chat"}\nalex (Kick) · 9:55 pm: it works now\n!! 9:56 pm: The stream went live\n:::',
    validate: (node, say) => richRowsCheck(node, say),
    render(node, c) {
        const a = node.attrs || {};
        const { options } = c;
        const title = typeof a.title === 'string' ? '<p class="ov-block-title ov-chat-title" role="heading" aria-level="3">' + esc(a.title) + '</p>' : '';
        const source = typeof a.source === 'string' ? '<p class="ov-chat-source">' + esc(a.source) + '</p>' : '';
        let last = null; // the day of the line before; an event between two lines already says what happened
        const items = rowsOf(node).map((row, index) => ({ line: chatRow(row), row, index })).filter((x) => x.line).map(({ line, row, index }) => {
            const day = chatDay(line.when), gap = line.event ? '' : chatGap(last, day);
            last = line.event ? null : day || last;
            let subject = null;
            if (!line.event && typeof options.chatSubject === 'function') {
                try { subject = options.chatSubject(row, index, node); } catch { subject = null; }
            }
            return { r: line, gap, subject };
        }).map(({ r, gap, subject }) => (gap ? '<li class="ov-chat-gap"><span>' + esc(gap) + '</span></li>' : '') + (r.event
            ? '<li class="ov-chat-event">' + chatWhen(r) + '<span class="ov-chat-pill">' + esc(r.text) + '</span></li>'
            : '<li class="ov-chat-line">' + (r.who || r.when ? '<span class="ov-chat-head">'
                + (r.platform ? (() => { const icon = platformIcon(r.platform); const p = CHAT_PLATFORMS[r.platform];
                    return '<span class="ov-chat-from ov-chat-from-' + r.platform + (icon ? ' ov-chat-from-icon' : '') + '" title="' + esc(p.title) + '">'
                        + (icon ? icon + '<span class="ov-sr">' + esc(p.label) + '</span>' : esc(p.label)) + '</span>'; })() : '')
                + (r.who ? '<b class="ov-chat-who">' + chatWhoLink(r, options.chatPublicArchive, subject) + '</b>' : '')
                + chatWhen(r) + '</span>' : '')
                + '<span class="ov-chat-text">' + chatBars(esc(r.text)) + '</span></li>')).join('');
        return '<figure class="ov-chat">' + title + '<ol>' + items + '</ol>' + source + '</figure>';
    },
    toText: (node, c) => richRowsText(node, c),
});
builtIn({
    name: 'marks', title: 'Logos', icon: 'shapes', about: 'A row of logos or icons, each with its name, words and a link.',
    settings: { title: TITLE, items: S('text', 'Logos', 'names split by spaces, like twitch kick') },
    rows: { shape: 'name: words, or name | Name | words | https://… (a name from openvibe.design/icons)', example: 'twitch: Your stream goes there as before' },
    example: ':::marks{title="Where it goes"}\ntwitch: Your stream goes there as before\nkick | Kick | And here too\n:::',
    validate: (node, say) => richRowsCheck(node, say),
    render(node, c) {
        const a = node.attrs || {};
        const { rel } = c;
        const title = typeof a.title === 'string' ? '<p class="ov-block-title" role="heading" aria-level="3">' + esc(a.title) + '</p>' : '';
        const rows = marksRows(node).map(markRow).filter((m) => m && m.known);
        const big = rows.some((m) => m.words);
        const items = rows.map((m) => {
            const body = '[[icon:' + m.id + ' size=' + (big ? 'xl' : 'l') + ' look=tile]]'
                + (m.title || m.words ? '<span class="ov-marks-txt">' + (m.title ? '<b>' + esc(m.title) + '</b>' : '') + (m.words ? '<span>' + esc(m.words) + '</span>' : '') + '</span>' : '');
            return '<li>' + (m.href ? '<a class="ov-marks-item" href="' + esc(m.href) + '" rel="' + esc(rel) + '">' + body + '</a>' : '<span class="ov-marks-item">' + body + '</span>') + '</li>';
        }).join('');
        return '<div class="ov-marks' + (big ? ' ov-marks-big' : '') + '">' + title + '<ul class="ov-marks-list">' + items + '</ul></div>';
    },
    toText: (node, c) => richRowsText(node, c),
});
const FILE_SETTINGS = {
    src: S('file', 'File', null, { required: true, check: FILE_ATTRS.src }),
    size: S('choice', 'Size', 'card: the useful part; open: all of it; chip: in a line', { choices: FILE_SIZES, default: 'card', check: FILE_ATTRS.size }),
    title: S('text', 'Title', 'else the file\'s name', { check: FILE_ATTRS.title }),
    caption: S('text', 'Caption', null, { max: 500, check: FILE_ATTRS.caption }),
    at: S('text', 'Open at', 'R12 a row, L40-52 lines, P3 a page, /a/b a JSON path, 1:23 a time', { check: FILE_ATTRS.at }),
    columns: S('columns', 'Columns', 'the ones to show, split by commas', { check: FILE_ATTRS.columns }),
    where: S('text', 'Only rows where', 'column=value or column!=value, several joined by &', { check: FILE_ATTRS.where }),
    sort: S('text', 'Sort by', 'a column; -amount sorts from the largest', { check: FILE_ATTRS.sort }),
    rows: S('number', 'Rows', 'how many to show', { min: 1, max: 200, check: FILE_ATTRS.rows }),
    show: S('choice', 'Show', 'mine: the signed-in reader sees their own row, nobody else\'s', { choices: ['mine'], check: FILE_ATTRS.show }),
    who: S('text', 'Whose row', 'with show="mine": the column that holds the OpenVibe name or id', { check: FILE_ATTRS.who }),
};
builtIn({
    name: 'file', title: 'File', icon: 'file', about: 'Any file, drawn by the host: what is in it, the useful part, opened large.', leaf: true,
    settings: FILE_SETTINGS,
    example: ':::file{src="' + EX.a + '" size="card" title="Affected accounts" rows="10"}:::',
    validate(node, say) {
        const a = node.attrs || {};
        fileBlockCheck(node, say);
        if (a.show === 'mine' && a.who === undefined) say('file show="mine" needs who: the column that holds the OpenVibe name or id');
        if (a.who !== undefined && a.show !== 'mine') say('file who only counts with show="mine"');
    },
    render(node, c) {
        const a = node.attrs || {};
        const { hostFile, plainFile } = c;
        const f = fileAttrs(node);
        if (!f.src) return '';
        // show="mine" that is not whole (no who, another value) draws no file at all, only its name: never the whole sheet.
        if (a.show !== undefined && !f.show) return plainFile(f.src, { ...f, show: 'mine' }, 'ov-file', f.caption);
        return hostFile(f.src, f) || plainFile(f.src, f, 'ov-file', f.caption);
    },
    toText: fileText,
});
builtIn({
    name: 'files', title: 'Shelf of files', icon: 'folder', about: 'Several files together, with how many and how large.', leaf: true,
    settings: { items: S('file', 'Files', 'their ids, split by spaces; at most ' + MAX_SHELF, { required: true, many: true, check: FILES_ATTRS.items }), title: S('text', 'Title', null, { check: FILES_ATTRS.title }) },
    example: ':::files{items="' + EX.a + ' ' + EX.b + '" title="Evidence"}:::',
    validate: fileBlockCheck,
    render(node, c) {
        const { viewOf, hostFile, plainFile } = c;
        const ids = listOf(fileAttrs(node).items).slice(0, MAX_SHELF);
        if (!ids.length) return '';
        const views = ids.map(viewOf);
        const bytes = views.every((v) => v && Number.isFinite(v.bytes) && v.bytes >= 0) ? views.reduce((n, v) => n + v.bytes, 0) : null;
        const head = ids.length + ' file' + (ids.length === 1 ? '' : 's') + (bytes === null ? '' : ', ' + sizeOf(bytes));
        const title = fileAttrs(node).title;
        return '<section class="ov-files"' + (title ? ' aria-label="' + esc(title) + '"' : '') + '>'
            + (title ? '<p class="ov-block-title ov-files-title" role="heading" aria-level="3">' + esc(title) + '</p>' : '')
            + '<p class="ov-files-head">' + esc(head) + '</p><ul class="ov-files-list">'
            + ids.map((id) => '<li>' + (hostFile(id, Object.freeze({ size: 'line' })) || plainFile(id, {}, 'ov-file-line')) + '</li>').join('')
            + '</ul></section>';
    },
    toText: fileText,
});
builtIn({
    name: 'chart', title: 'Chart', icon: 'chart', about: 'A chart drawn from a table in a file.', leaf: true,
    settings: {
        from: S('file', 'Table', null, { required: true, check: CHART_ATTRS.from }), x: S('text', 'Across', 'a column', { required: true, check: CHART_ATTRS.x }),
        y: S('text', 'Up', 'a column', { required: true, check: CHART_ATTRS.y }), kind: S('choice', 'Kind', null, { choices: CHART_KINDS, default: 'bar', check: CHART_ATTRS.kind }),
        title: S('text', 'Title', null, { check: CHART_ATTRS.title }), caption: S('text', 'Caption', null, { max: 500, check: CHART_ATTRS.caption }),
    },
    example: ':::chart{from="' + EX.a + '" x="day" y="errors" kind="line"}:::',
    validate: fileBlockCheck,
    render(node, c) {
        const { options, plainFile } = c;
        const f = fileAttrs(node);
        if (!f.from) return '';
        let drawn = null;
        if (typeof options.chart === 'function') { try { drawn = options.chart(f); } catch { drawn = null; } }
        if (typeof drawn === 'string' && drawn) return drawn;
        return plainFile(f.from, {}, 'ov-chart', f.caption || f.title || 'Chart of ' + f.y + ' by ' + f.x);
    },
    toText: fileText,
});

// New in the registry (1.21): small pieces that need nothing but their entry. Their settings are checked from it.
const MAX_TABS = 8;
builtIn({
    name: 'tabs', title: 'Tabs', icon: 'layers', about: 'Named parts of which one shows at a time, like Windows and Mac. Without a style sheet all of them show.', strict: true,
    settings: { title: TITLE },
    example: ':::tabs\n:::part{title="Windows"}\nPress Start, then Settings.\n:::\n:::part{title="Mac"}\nOpen the Apple menu.\n:::\n:::',
    validate(node, say) {
        const parts = partsOf(node);
        if ((node.children || []).some((c) => c.type !== 'part' && !(c.type === 'text' && !c.value.trim()))) say('tabs holds only parts: :::part{title="…"} … :::');
        if (parts.length < 2 || parts.length > MAX_TABS) say('tabs needs 2 to ' + MAX_TABS + ' parts, not ' + parts.length);
        parts.forEach((p, i) => { if (typeof (p.attrs || {}).title !== 'string' || !p.attrs.title.trim()) say('tabs: part ' + (i + 1) + ' needs a title, the name on its tab'); });
    },
    render(node, c) {
        const parts = partsOf(node).slice(0, MAX_TABS), group = groupName(node, ++c.count.tabs);
        if (!parts.length) return '';
        const name = (p, i) => (typeof (p.attrs || {}).title === 'string' && p.attrs.title.trim() ? p.attrs.title : 'Part ' + (i + 1));
        return '<div class="ov-tabs">' + blockTitle(node.attrs || {})
            + parts.map((p, i) => '<input class="ov-tabs-pick" type="radio" name="' + group + '" id="' + group + '-' + i + '"' + (i ? '' : ' checked') + '>').join('')
            + '<div class="ov-tabs-names">' + parts.map((p, i) => '<label class="ov-tabs-name" for="' + group + '-' + i + '">' + esc(name(p, i)) + '</label>').join('') + '</div>'
            + parts.map((p, i) => '<section class="ov-tabs-part" aria-label="' + esc(name(p, i)) + '">' + c.inner(p) + '</section>').join('') + '</div>';
    },
    toText(node, c) { if (typeof (node.attrs || {}).title === 'string') c.push(node.attrs.title); c.children(); },
});
builtIn({
    name: 'part', title: 'Part', icon: 'square', about: 'One part of tabs or columns, with its name.', strict: true, inside: ['tabs', 'columns'],
    settings: { title: S('text', 'Name', 'in tabs: the name on its tab; in columns: a title above it') },
    example: ':::tabs\n:::part{title="Windows"}\nPress Start, then Settings.\n:::\n:::part{title="Mac"}\nOpen the Apple menu.\n:::\n:::',
    render: (node, c) => blockTitle(node.attrs || {}) + c.inner(node),
    toText(node, c) { if (typeof (node.attrs || {}).title === 'string') c.push(node.attrs.title + ':'); c.children(); },
});
builtIn({
    name: 'columns', title: 'Columns', icon: 'columns', about: 'Two or three parts side by side; on a phone under each other.', strict: true,
    settings: { split: S('choice', 'Widths', 'with two parts: which one is wider', { choices: ['even', 'wide-left', 'wide-right'], default: 'even' }) },
    example: ':::columns{split="wide-left"}\n:::part\nThe longer words on the left.\n:::\n:::part\nA short note.\n:::\n:::',
    validate(node, say) {
        const parts = partsOf(node);
        if ((node.children || []).some((c) => c.type !== 'part' && !(c.type === 'text' && !c.value.trim()))) say('columns holds only parts: :::part … :::');
        if (parts.length < 2 || parts.length > 3) say('columns needs 2 or 3 parts, not ' + parts.length);
        else if (parts.length === 3 && (node.attrs || {}).split !== undefined && node.attrs.split !== 'even') say('columns split is for two parts');
    },
    render(node, c) {
        const parts = partsOf(node).slice(0, 3);
        const split = parts.length === 2 && c.settings.split !== 'even' ? ' ov-columns-' + c.settings.split : '';
        return '<div class="ov-columns ov-columns-' + parts.length + split + '">' + parts.map((p) => '<div class="ov-column">' + blockTitle(p.attrs || {}) + c.inner(p) + '</div>').join('') + '</div>';
    },
});
builtIn({
    name: 'fold', title: 'Fold', icon: 'chevron', about: 'Words that stay folded under a title until pressed.', strict: true,
    settings: { title: S('text', 'Title', 'what shows while it is folded', { required: true }), open: S('switch', 'Open', 'starts unfolded', { default: false }) },
    example: ':::fold{title="How we measured it"}\nThe words that stay folded until pressed.\n:::',
    render: (node, c) => '<details class="ov-fold"' + (c.settings.open ? ' open' : '') + '><summary>' + esc(c.settings.title || 'More') + '</summary>'
        + '<div class="ov-fold-body">' + c.inner(node) + '</div></details>',
    toText(node, c) { if (c.settings.title) c.push(c.settings.title); c.children(); },
});
builtIn({
    name: 'divider', title: 'Divider', icon: 'minus', about: 'A break between two parts.', leaf: true, strict: true,
    settings: { look: S('choice', 'Look', 'space: room only', { choices: ['line', 'dots', 'space'], default: 'line' }) },
    example: ':::divider{look="dots"}:::',
    render: (node, c) => '<hr class="ov-divider ov-divider-' + c.settings.look + '">',
    toText() {},
});
builtIn({
    name: 'button', title: 'Button', icon: 'arrow-right', about: 'A link that looks like a button.', leaf: true, strict: true,
    settings: {
        href: S('link', 'Opens', 'https://… or a path like /signup', { required: true }), label: S('text', 'Words', 'short, like Go live', { required: true, max: 60 }),
        look: S('choice', 'Look', 'main: filled; quiet: an outline', { choices: ['main', 'quiet'], default: 'main' }),
    },
    example: ':::button{href="https://openvibe.live/" label="Go live"}:::',
    render(node, c) {
        const s = c.settings;
        if (!s.href || !s.label) return s.label ? '<p class="ov-button-row"><span class="ov-button ov-button-' + s.look + '">' + esc(s.label) + '</span></p>' : '';
        return '<p class="ov-button-row"><a class="ov-button ov-button-' + s.look + '" href="' + esc(s.href) + '"' + (/^https?:/i.test(s.href) ? ' rel="' + esc(c.rel) + '"' : '') + '>' + esc(s.label) + '</a></p>';
    },
    toText(node, c) { if (c.settings.label) c.push(c.settings.label + (c.settings.href ? ' (' + c.settings.href + ')' : '')); },
});

module.exports = {
    CHAT_PLATFORMS,
    CALLOUT_TONES, CARD_TONES, MEDIA_ID_RE, SETTING_TYPES,
    parse, parseAttrs, validate, toText, walk, listOf, register, describe,
};
// TYPES and TYPE_NAMES grow with register(): read them from the module, not from a copy made before.
Object.defineProperty(module.exports, 'TYPES', { enumerable: true, get: () => TYPES });
Object.defineProperty(module.exports, 'TYPE_NAMES', { enumerable: true, get: () => TYPE_NAMES });
module.exports.render = render;
module.exports.mediaIds = mediaIds;
module.exports.numberExpression = numberExpression;
module.exports.FILE_SIZES = FILE_SIZES;
module.exports.CHART_KINDS = CHART_KINDS;
module.exports.NUMBER_OPS = NUMBER_OPS;
module.exports.creditLine = creditLine;


// ---- serialize ---------------------------------------------------------------------------------

/** An attribute value as a directive writes it: a bare word, a quoted string, or a bare flag. */
function attrValue(value) {
    if (value === true) return null;                       // a bare flag: { react }
    const s = String(value);
    // A value with " in it is written in single quotes, so it reads back the same (a backslash is not an escape to parseAttrs).
    if (s.includes('"') && !s.includes("'")) return "'" + s + "'";
    return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

/** The directive of a block: :::name{attr="value"}. */
function directive(node) {
    const parts = [];
    for (const [key, value] of Object.entries(node.attrs || {})) {
        const v = attrValue(value);
        parts.push(v === null ? key : key + '=' + v);
    }
    return ':::' + node.type + (parts.length ? '{' + parts.join(' ') + '}' : '');
}

/**
 * A tree → the Markdown that parses back into it. The Markdown stays the source of truth, so a
 * caller who has blocks (an editor, an agent) can hand Blog the Markdown it will keep.
 *   serialize(parse(markdown)) === markdown, for the Markdown the parser writes.
 */
function serialize(tree) {
    const root = tree && tree.type === 'root' ? tree : { type: 'root', children: [tree].filter(Boolean) };
    const out = [];
    for (const node of root.children || []) {
        if (node.type === 'text') { out.push(node.value); continue; }
        const body = serialize({ type: 'root', children: node.children || [] });
        out.push(body.trim() ? directive(node) + '\n' + body.replace(/\n+$/, '') + '\n:::' : directive(node) + ':::');
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

module.exports.serialize = serialize;
module.exports.directive = directive;

