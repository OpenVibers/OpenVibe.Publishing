'use strict';
// A post that says which AI wrote what shows whose app it was: `[[ai:ChatGPT]]` in the words, `(ChatGPT)` on a chat line.
const assert = require('assert');
const blocks = require('../lib/blocks');

let hasShared = true;
try { require.resolve('openvibe-shared/ai-marks'); } catch { hasShared = false; }
const html = (src, opts) => blocks.render(blocks.parse(src), opts);
const drawn = (h) => (h.match(/class="ov-ai-name"/g) || []).length;

// In prose, a card, a callout title, a quote and a timeline row
const post = html([
    'He had [[ai:ChatGPT]] read it.', '',
    ':::cards{title="Who did what"}', 'info | Wrote the lines | [[ai:Grok]] | Model 4.7', ':::', '',
    ':::timeline', '2:34 pm: He asks [[ai:Grok]] for more', ':::', '',
    ':::callout{title="By [[ai:Claude]]"}', 'ok', ':::',
].join('\n'));
assert.ok(!post.includes('[[ai:'), 'no token is left in the page');
if (hasShared) {
    assert.strictEqual(drawn(post), 4, post);
    assert.match(post, /<span class="ov-ai-name"><span class="ov-ai-ic"><svg[^>]*aria-hidden="true"[\s\S]*?<\/svg><\/span>ChatGPT<\/span>/, 'the logo is decoration, the name is text');
}
assert.match(post.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ''), /He had ChatGPT read it\./, 'the sentence reads the same');

// A host that renders its own prose gets the logos too
const own = html('Asked [[ai:Grok]].', { renderText: (v) => '<p>' + v + '</p>' });
assert.ok(!own.includes('[[ai:') && (!hasShared || drawn(own) === 1));

// An unknown name is its plain name, code keeps what was written, an attribute never gets markup
assert.match(html('Ask [[ai:Bobs Bot]] now'), /Ask Bobs Bot now/);
assert.match(html('Write `[[ai:Grok]]` for it'), /<code>\[\[ai:Grok\]\]<\/code>/);
const fig = html(':::figure{src="med_01MA40KQ9TPHJM35PBZXVGPR4C" alt="Made by [[ai:Grok]]"}\n:::', { media: () => ({ width: 1, height: 1 }), urlFor: () => 'https://openvibe.media/o/x' });
assert.match(fig, /alt="Made by Grok"/);
assert.ok(!/<img src=x/.test(html('[[ai:<img src=x>]]')), 'markup is not a name');

// Feeds, search and AI readers get the name
assert.strictEqual(blocks.toText(blocks.parse('He had [[ai:ChatGPT]] read it.')), 'He had ChatGPT read it.');

// A chat line to or from an AI app has its chip
const chat = html(':::chat\n2GP to ChatGPT (ChatGPT) · 1:24 pm: Scan it\nGrok 4.7 (Grok) · 2:50 pm: I will look\n:::');
assert.match(chat, /ov-chat-from-chatgpt[\s\S]*?<b class="ov-chat-who">2GP to ChatGPT<\/b>/);
assert.match(chat, /ov-chat-from-grok[\s\S]*?<b class="ov-chat-who">Grok 4\.7<\/b>/);
if (hasShared) assert.strictEqual((chat.match(/ov-chat-from-icon[^>]*><svg/g) || []).length, 2, 'drawn as the logo');
console.log('ai names: the logo in prose, cards, timelines and chat; plain in text, attributes and code');
