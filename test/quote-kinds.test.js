'use strict';
// 1.12.2 (the owner, 12-18: "All these quote areas need to look a little less generic and more customized style"; a
// cards title had become a full section banner): quote kinds, and block titles as captions rather than h2.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const blocks = require('../lib/blocks');

const md = [
    ':::quote{kind="report" label="AI write-up" by="his report, part 2"}',
    '*“Security concern: …”*',
    ':::',
    ':::quote{kind="pull" by="2GPSupreme"}',
    'I had an agent analyzed it',
    ':::',
    ':::quote{kind="nonsense"}',
    'plain',
    ':::',
    ':::cards{title="The twelve parts"}',
    'good | Six parts | Features | All opt-in.',
    ':::',
    ':::chat{title="December 17"}',
    '2GPSupreme (Twitch) · 9:45 pm: hello',
    ':::',
].join('\n');
const tree = blocks.parse(md);
assert.ok(blocks.validate(tree).ok);
const html = blocks.render(tree, {});
assert.match(html, /<blockquote class="ov-quote ov-quote-report"><span class="ov-quote-chip">AI write-up<\/span>/, 'a report quote names itself');
assert.match(html, /<blockquote class="ov-quote ov-quote-pull">/, 'a pull quote');
assert.match(html, /<blockquote class="ov-quote">[\s\S]*plain/, 'an unknown kind is the plain quote');
assert.ok(!/<h2 class="ov-(cards|chat)-title"/.test(html), 'block titles are not h2 (Blog sections a post at every h2)');
assert.match(html, /<p class="ov-block-title ov-cards-title" role="heading" aria-level="3">The twelve parts<\/p>/);
assert.match(html, /<p class="ov-block-title ov-chat-title" role="heading" aria-level="3">December 17<\/p>/);
const css = fs.readFileSync(path.join(__dirname, '..', 'blocks.css'), 'utf8');
['.ov-block-title', '.ov-quote-report', '.ov-quote-pull', '.ov-quote-chat', '.ov-quote-chip'].forEach((sel) => assert.ok(css.includes(sel), sel));
console.log('quote kinds: ok');
