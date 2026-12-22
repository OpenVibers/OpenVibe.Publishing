'use strict';
/**
 * openvibe-publishing/layout — the page document every publication site (Wiki, Blog, News, Reviews,
 * Deals, Coupons, Trade) renders, composed by openvibe-shared/shell page().
 *
 *   const layout = require('openvibe-publishing/layout');
 *   res.type('html').send(layout.renderDocument({
 *       site: 'news', siteName: 'OpenVibe.News', title: `${o.title} · OpenVibe.News`,
 *       decision, canonical, jsonLd, feeds, navbar, footer, navLinks, css, release, body,
 *   }));
 *
 * The gate's decision is the robots source: there is no default that makes a page indexable, so a
 * document needs a decision (or, for a page the gate never sees, an explicit robots string). The
 * canonical is the decision's (the original, for a duplicate) when it has one.
 *
 * The shell writes the SEO head, the theme-loader, the deferred web runtime, navbar and footer
 * scripts, the noscript navigation and the server-rendered footer, and boots the navbar. This adds
 * the publication extras (article times, prev/next, feeds, the app icon, stylesheets, the boost
 * marker) and the body frame, and initialises the footer, which the shell never does.
 *
 * Every value that reaches markup is escaped; css, scripts, head, header, account, body and shipped
 * are trusted markup the caller already built.
 */
const shell = require('openvibe-shared/shell');
const serve = require('openvibe-shared/serve');
const appIcon = require('openvibe-shared/app-icon');
const sharedSeo = require('openvibe-shared/seo');
const { feedLinks } = require('./seo');
const { escapeHtml: esc } = require('./ssr');

/** JSON that is safe inside a <script>: `<` is escaped so nothing can close the element. */
function json(value) {
    return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * o: site (service id, e.g. 'news'), service (defaults to site), siteName ('OpenVibe.News'), lang,
 *    title (composed by the caller), description, canonical (absolute), type, image, imageAlt,
 *    author, keywords, locale, twitterSite, jsonLd [], prev, next, published, modified,
 *    summary (one-line AI summary), facts ([[key, value], string] or [string]), updated (ISO date),
 *    url (absolute; defaults to the canonical),
 *    decision (or robots), feeds [{ type, href, title }], navbar, footer, navLinks, home,
 *    css (stylesheet href), styles [openvibe-shared/serve names], scripts [<script> HTML],
 *    referrer, release, head (extra head HTML), iconSite, skipLabel, account (noscript account-bar
 *    HTML), header (HTML after #navbar-mount), body (main HTML), mainId ('main'), mainClass ('page'),
 *    bodyClass, shipped (frame.shipped HTML),
 *    terms ({ terms, version, self, density } or { matcher, self, density }): optional - the site hands the renderer
 *        the registry terms (or a matcher it compiled) and the renderer links them over the main body and appends a
 *        schema.org WebPage JSON-LD node with the mentioned terms under `mentions`, so every publication site links
 *        terms the same way (plan-link-graph-1218, piece 6). Needs openvibe-shared/ov-terms (v4.469.0+), loaded only
 *        when this option is used. A linker that fails leaves the page as it was.
 */
function renderDocument(o = {}) {
    if (!o.decision && !o.robots) throw new TypeError('renderDocument needs the gate decision (or explicit robots)');
    const robots = o.decision ? o.decision.robots : o.robots;
    const canonical = o.decision ? (o.decision.canonical || o.canonical) : o.canonical;
    const site = o.site;
    const service = o.service || site;
    const navbar = { service, ...(o.navbar || {}) };
    // openvibe-shared 4.184.0 puts the bar's links in the first HTML (frame.serverNav) from navbar.links,
    // while the no-JavaScript bar used to get navLinks. Keep every navLink there when the scripted bar is
    // given a different list: a hidden link is visible in the server nav and not in the scripted bar.
    const navLinks = Array.isArray(o.navLinks) ? o.navLinks.filter((l) => l && l.href) : [];
    if (Array.isArray(navbar.links) && navLinks.length) {
        const present = new Set(navbar.links.map((l) => l && l.href));
        const extra = navLinks.filter((l) => !present.has(l.href)).map((l) => ({ ...l, hidden: true }));
        if (extra.length) navbar.links = [...navbar.links, ...extra];
    }
    const footer = o.footer || { service, variant: 'compact' };
    const mainId = o.mainId || 'main';
    const mainClass = o.mainClass == null ? 'page' : o.mainClass;

    const head = [
        o.published ? `<meta property="article:published_time" content="${esc(o.published)}">` : '',
        o.modified ? `<meta property="article:modified_time" content="${esc(o.modified)}">` : '',
        o.prev ? `<link rel="prev" href="${esc(sharedSeo.absolute(o.prev, canonical))}">` : '',
        o.next ? `<link rel="next" href="${esc(sharedSeo.absolute(o.next, canonical))}">` : '',
        feedLinks(o.feeds || []),
        appIcon.headTags({ site: o.iconSite || site }),
        o.css ? `<link rel="stylesheet" href="${esc(o.css)}">` : '',
        ...(o.styles || []).map((name) => `<link rel="stylesheet" href="${esc(serve.url(name))}">`),
        ...(o.scripts || []),
        o.release ? `<meta name="ov-boost" content="${esc(`${site}@${o.release}`)}">` : '',
        o.release ? `<script src="${esc(serve.url('boost.js'))}" data-main="#${esc(mainId)}" defer></script>` : '',
        o.referrer ? `<meta name="referrer" content="${esc(o.referrer)}">` : '',
        o.head || '',
    ].filter(Boolean).join('\n');

    // The terms hook: the site hands over the registry terms (or a matcher it compiled) and the renderer
    // links them over the main body and records them as `mentions` on the page's WebPage JSON-LD, so every
    // publication site links terms the same way (plan-link-graph-1218, piece 6). The shared terms module
    // is loaded only when asked (it arrived in Shared 4.469.0). A linker that fails never breaks the page.
    let bodyHtml = o.body || '';
    let termsJsonLd = [];
    if (o.terms) {
        try {
            const OVTerms = require('openvibe-shared/ov-terms');
            const matcher = o.terms.matcher || OVTerms.compile(o.terms.terms || [], { version: o.terms.version });
            const linked = OVTerms.linkHtml(bodyHtml, { matcher, self: o.terms.self, density: o.terms.density });
            bodyHtml = linked.html;
            termsJsonLd = OVTerms.jsonLd(linked.mentions || []);
        } catch (e) { /* the page is published without the links rather than not at all */ }
    }
    const jsonLd = [...(o.jsonLd || []).filter(Boolean)];
    if (termsJsonLd.length) {
        const pageUrl = o.url || canonical;
        jsonLd.push({
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            ...(o.title ? { name: o.title } : {}),
            ...(pageUrl ? { url: pageUrl } : {}),
            mentions: termsJsonLd,
        });
    }

    const body = [
        `<a class="skip" href="#${esc(mainId)}">${esc(o.skipLabel || 'Skip to content')}</a>`,
        '<div id="navbar-mount"></div>',
        o.header || '',
        o.account ? `<noscript><div class="account-bar" role="navigation" aria-label="Account">${o.account}</div></noscript>` : '',
        `<main id="${esc(mainId)}"${mainClass ? ` class="${esc(mainClass)}"` : ''}>`,
        bodyHtml,
        o.shipped || '',
        '</main>',
        `<script>
window.__OV_PAGE = ${json({ navbar, footer })};
document.addEventListener('DOMContentLoaded', function () {
  try { if (window.OpenVibeFooter) OpenVibeFooter.init(window.__OV_PAGE.footer); } catch (e) { /* the Frame is optional */ }
});
</script>`,
    ].filter(Boolean).join('\n');

    return shell.page({
        // shell's `name` is the noscript-nav brand (and drops this site from the network links), so it
        // gets the display name; the service id reaches the navbar and the footer through their configs.
        name: o.siteName || site,
        service,
        lang: o.lang || 'en',
        title: o.title || o.siteName || site,
        siteName: o.siteName || site,
        description: o.description,
        canonical,
        robots,
        // The shell builds the AI summary itself (seo.pageSummary): `summary` puts the ai-summary
        // meta and a WebPage JSON-LD tag in <head>, `facts` the <noscript data-ai-summary> block at
        // the top of <body>, and `url`/`updated` feed it. Nothing is invented: without a summary the
        // shell emits none, and an omitted fact or date is left out of the block.
        summary: o.summary || undefined,
        facts: o.facts || undefined,
        updated: o.updated || undefined,
        url: o.url || canonical,
        type: o.type || 'website',
        image: o.image || undefined,
        imageAlt: o.imageAlt || undefined,
        author: o.author || undefined,
        keywords: o.keywords || undefined,
        locale: o.locale || undefined,
        twitterSite: o.twitterSite || undefined,
        jsonLd,
        navLinks: o.navLinks || [],
        home: o.home || '/',
        navbar,
        footer,
        body,
        bodyClass: o.bodyClass || undefined,
        head,
    });
}

module.exports = { renderDocument };
