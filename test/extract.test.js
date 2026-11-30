import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';

async function extract(html, { url = 'https://x.com/alice/status/123?s=tracking', setup } = {}) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  const source = await readFile(new URL('../extension/extract.js', import.meta.url), 'utf8').catch(() => '');
  dom.window.eval(source.replace(/export (async )?function/, '$1function'));
  assert.equal(typeof dom.window.extractArticle, 'function', 'article extractor must exist');
  const after = setup?.(dom.window);
  try { return Object.assign(await dom.window.extractArticle(), after?.()); } finally { dom.window.close(); }
}

const page = (body) => `<main><article>
  <div data-testid="User-Name"><a href="/alice">Alice</a><a href="/alice">@alice</a></div>
  <time datetime="2026-09-19T10:00:00Z"></time>
  <div data-testid="twitterArticleReadView">
    <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/cover?format=jpg&name=small" alt="Cover"></div>
    <div data-testid="twitter-article-title">An article</div>
    <div data-testid="twitterArticleRichTextView"><div data-contents="true">${body}</div></div>
  </div></article></main><aside>Do not copy the sidebar</aside>`;

test('preserves article boundaries, nested lists, code, links and media in order', async () => {
  const result = await extract(page(`
    <h2 data-block="true">A heading</h2>
    <div class="longform-unstyled"><div class="public-DraftStyleDefault-block">Hello <span style="font-weight:700">bold</span>, <em>italic</em> and literal [x] * y.
    <a href="https://example.org/a_(b)">a link</a></div></div>
    <ol start="3"><li>Parent<ul><li>Child</li></ul></li><li>Second</li></ol>
    <blockquote>Quoted<br>second line</blockquote>
    <section data-testid="markdown-code-block"><span>javascript</span><pre><code class="language-js">const x = "\u0060\u0060\u0060\u0060";\n\n\nend();</code></pre></section>
    <figure><a href="/i/article/9/media/10"><img src="https://pbs.twimg.com/media/body?format=png&name=small" alt="A chart"></a><figcaption>Chart caption</figcaption></figure>
    <p>Last paragraph.</p>`));
  assert.equal(result.ok, true);
  assert.match(result.markdown, /^# An article\n/);
  assert.match(result.markdown, /Alice.*@alice/);
  assert.match(result.markdown, /https:\/\/x.com\/alice\/status\/123/);
  assert.doesNotMatch(result.markdown, /tracking|sidebar/);
  assert.match(result.markdown, /name=orig/);
  assert.match(result.markdown, /## A heading/);
  assert.match(result.markdown, /\*\*bold\*\*/);
  assert.match(result.markdown, /literal \\\[x\\\] \\\* y/);
  assert.match(result.markdown, /\[a link\]\(<https:\/\/example.org\/a_\(b\)>\)/);
  assert.match(result.markdown, /3\. Parent\n   - Child\n4\. Second/);
  assert.match(result.markdown, /> Quoted/);
  assert.match(result.markdown, /`````js\nconst x = "````";\n\n\nend\(\);\n`````/);
  assert.match(result.markdown, /!\[A chart\]\([^\n]+\)\n\nChart caption/);
  assert.ok(result.markdown.indexOf('Cover') < result.markdown.indexOf('A heading'));
  assert.ok(result.markdown.indexOf('A chart') < result.markdown.indexOf('Last paragraph.'));
  assert.equal(result.stats.images, 2);
});

test('reads X’s semantic Article markup without legacy test IDs', async () => {
  const result = await extract(`<main><ul><li><div tabindex="-1"><article>
    <div data-post-avatar="true"><img src="https://pbs.twimg.com/profile_images/1/a_normal.jpg" alt="@alice"></div>
    <a href="/alice">Alice</a><a href="/alice">@alice</a>
    <div dir="auto" lang="en"><span>Intro post text</span></div>
    <div class="contents"><div><div class="flex flex-col">
      <a data-article-part="cover" href="/alice/article/123/media/1"><img src="https://pbs.twimg.com/media/cover?format=jpg&name=medium" alt="Article cover image"></a>
      <h1 data-article-part="title" dir="auto">An article</h1>
      <div data-article-part="byline">20 min read</div>
      <div data-article-part="body"><div class="x-article-body"><div data-article-body-html="" class="contents">
        <p><span>First paragraph.</span></p>
        <h3><span>A heading</span></h3>
        <figure><a href="/alice/article/123/media/2"><img src="https://pbs.twimg.com/media/body.jpg" alt=""></a></figure>
      </div><div class="x-article-code"><div><span class="x-article-code-font">typescript</span><button aria-label="Copy code">Copy</button></div>
        <div class="x-article-code-body"><pre class="highlights"><code><span>const x = 1;</span></code></pre></div></div>
      <div data-article-body-html="" class="contents"><p><i><em class="italic">Footnote.</em></i></p><p><span>Last paragraph.</span></p></div></div></div>
    </div></div></div>
  </article></div></li></ul></main>`);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.kind, 'article');
  assert.match(result.markdown, /^# An article\n\nBy @alice\n/);
  assert.match(result.markdown, /Article cover image\]\(<https:\/\/pbs.twimg.com\/media\/cover\?format=jpg&name=orig>\)/);
  assert.match(result.markdown, /First paragraph\.\n\n### A heading\n\n!\[\]\(<https:\/\/pbs.twimg.com\/media\/body.jpg\?name=orig>\)\n\n```typescript\nconst x = 1;\n```\n\n\*Footnote\.\*\n\nLast paragraph\.\n$/);
  assert.doesNotMatch(result.markdown, /min read|Intro post text/);
});

test('keeps embedded post attribution, permalink and images without UI or avatars', async () => {
  const result = await extract(page(`<p>Before</p><div data-testid="simpleTweet">
    <img src="https://pbs.twimg.com/profile_images/avatar.jpg" alt="Avatar">
    <div data-testid="User-Name"><a href="/bob">Bob</a><a href="/bob">@bob</a></div>
    <div data-testid="tweetText">Embedded <b>context</b></div>
    <a href="/bob/status/456"><time>Sep 18</time></a>
    <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/embed?format=jpg" alt="Evidence"></div>
    <button>Like</button></div><p>After</p>`));
  assert.match(result.markdown, /> .*Bob.*@bob/);
  assert.match(result.markdown, /> Embedded \*\*context\*\*/);
  assert.match(result.markdown, /https:\/\/x.com\/bob\/status\/456/);
  assert.match(result.markdown, /Evidence/);
  assert.doesNotMatch(result.markdown, /Avatar|Like/);
  assert.equal(result.stats.embeds, 1);
});

test('handles Draft list depths, tables, strikethrough, math, emoji and video fallback', async () => {
  const result = await extract(page(`<ul>
    <li class="public-DraftStyleDefault-depth0">Top</li>
    <li class="public-DraftStyleDefault-depth1">Nested</li></ul>
    <table><tr><th>Key</th><th>Value</th></tr><tr><td>a|b</td><td><s>old</s></td></tr></table>
    <p>Math <span class="katex"><math><semantics><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span> and <img src="https://abs.twimg.com/emoji/v2/svg/1f600.svg" alt="😀"></p>
    <div data-testid="videoPlayer"><video src="blob:unusable" poster="https://pbs.twimg.com/media/poster.jpg"></video></div>`));
  assert.match(result.markdown, /- Top\n  - Nested/);
  assert.match(result.markdown, /\| Key \| Value \|/);
  assert.match(result.markdown, /a\\\|b/);
  assert.match(result.markdown, /~~old~~/);
  assert.match(result.markdown, /\$x\^2\$/);
  assert.match(result.markdown, /😀/);
  assert.match(result.markdown, /Watch video/);
  assert.doesNotMatch(result.markdown, /blob:/);
  assert.ok(result.warnings.some(x => /video/i.test(x)));
});

test('rejects missing, empty and ambiguous articles instead of copying timelines', async () => {
  for (const html of ['<article data-testid="tweet"><p>A regular post</p></article>', page(''), page('<div role="progressbar"></div>')]) {
    assert.equal((await extract(html)).ok, false);
  }
  assert.equal((await extract(page('<p>one</p>') + page('<p>two</p>'))).ok, false);
});

test('preserves combined span styles and isolates image captions and later paragraphs', async () => {
  const result = await extract(page('<p><span style="font-weight:700;font-style:italic">Both</span></p><div data-block="true"><a href="/i/article/1/media/2"><img src="https://pbs.twimg.com/media/chart.jpg" alt="Chart"></a><div>Caption</div></div><p>Ending</p>'));
  assert.match(result.markdown, /\*\*\*Both\*\*\*/);
  assert.match(result.markdown, /!\[Chart\]\([^\n]+\)\n\nCaption\n\nEnding/);
});

test('keeps media and embedded content inside interactive wrappers', async () => {
  const result = await extract(page('<div role="button" data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/picture.jpg" alt="Interactive image"></div><div role="button" data-testid="simpleTweet"><div data-testid="tweetText">Embedded text</div></div><div role="button">Like</div>'));
  assert.match(result.markdown, /Interactive image/);
  assert.match(result.markdown, /> Embedded text/);
  assert.doesNotMatch(result.markdown, /Like/);
  assert.equal(result.stats.images, 2);
});

test('does not use an embedded post author or date as article metadata', async () => {
  const html = page('<p>Main article</p><div data-testid="simpleTweet"><div data-testid="User-Name"><a href="/bob">Bob</a><a href="/bob">@bob</a></div><time datetime="2000-01-01">Old date</time><div data-testid="tweetText">An embedded quote</div></div>')
    .replace('<div data-testid="User-Name"><a href="/alice">Alice</a><a href="/alice">@alice</a></div>', '')
    .replace('<time datetime="2026-09-19T10:00:00Z"></time>', '');
  const result = await extract(html);
  assert.equal(result.author, '@alice');
  assert.doesNotMatch(result.markdown, /Published: 2000/);
});

test('rejects a still-busy article root even when partial text is present', async () => {
  const html = page('<p>Partial content</p>').replace('data-testid="twitterArticleRichTextView"', 'data-testid="twitterArticleRichTextView" aria-busy="true"');
  const result = await extract(html);
  assert.equal(result.ok, false);
  assert.match(result.error, /loading/i);
});

test('drops scripts and javascript: links from the Markdown', async () => {
  const result = await extract(page('<p>Safe <a href="javascript:alert(1)">label</a></p><script>secret()</script>'));
  assert.match(result.markdown, /Safe label/);
  assert.doesNotMatch(result.markdown, /javascript:|secret/);
});

// Status pages: cells of article[data-testid="tweet"]; the focal post has tabindex="-1" and a date link to its own URL.
const post = ({ handle = 'alice', name = 'Alice', id = '123', focal = false, time = '2026-09-19T10:00:00Z', body = '' } = {}) =>
  `<div data-testid="cellInnerDiv"><article data-testid="tweet" tabindex="${focal ? -1 : 0}">
    <div data-testid="Tweet-User-Avatar"><a href="/${handle}"><img src="https://pbs.twimg.com/profile_images/${handle}.jpg" alt="Avatar"></a></div>
    <div data-testid="User-Name"><a href="/${handle}"><span>${name}</span></a><a href="/${handle}"><span>@${handle}</span></a>
      ${focal ? '' : `<a href="/${handle}/status/${id}"><time datetime="${time}">7h</time></a>`}</div>
    <button aria-label="Grok actions"></button>
    ${body}
    ${focal ? `<a href="/${handle}/status/${id}"><time datetime="${time}">10:00 AM · Sep 19, 2026</time></a><span>1M</span><span>Views</span>` : ''}
    <div role="group"><button>Reply</button><button>Like</button></div>
  </article></div><div data-testid="cellInnerDiv"></div>`;
const text = (html) => `<div data-testid="tweetText" lang="en">${html}</div>`;
const photo = (name, alt = 'Image') => `<div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/${name}?format=jpg&name=small" alt="${alt}"></div>`;

test('copies a single post with line breaks, links, media and metadata and no title heading', async () => {
  const result = await extract(`<main>${post({ focal: true, body: `
    ${text('<span>First line \n\nSecond paragraph with </span><a href="/hashtag/tag">#tag</a><span> and </span><a href="https://t.co/abc">example.com/page…</a><img src="https://abs-0.twimg.com/emoji/v2/svg/1f600.svg" alt="😀"><span>\nthird line</span>')}
    <a href="/alice/status/123/photo/1">${photo('pic', 'A photo')}</a>
    <div data-testid="videoPlayer"><video src="blob:x" poster="https://pbs.twimg.com/amplify_video_thumb/1/img/thumb.jpg"></video></div>` })}</main>`);
  assert.equal(result.ok, true);
  assert.equal(result.kind, 'post');
  assert.equal(result.title, 'First line');
  assert.equal(result.author, 'Alice @alice');
  assert.match(result.markdown, /^By Alice @alice\n\nPublished: 2026-09-19T10:00:00Z\n\nSource: https:\/\/x\.com\/alice\/status\/123\n\nFirst line/);
  assert.match(result.markdown, /First line\n\nSecond paragraph with \[\\#tag\]\(<https:\/\/x\.com\/hashtag\/tag>\) and \[example\.com\/page…\]\(<https:\/\/t\.co\/abc>\)😀\nthird line\n\n!\[A photo\]/);
  assert.match(result.markdown, /name=orig/);
  assert.match(result.markdown, /!\[Video\]\(<https:\/\/pbs\.twimg\.com\/amplify_video_thumb\/1\/img\/thumb\.jpg>\)\n\n\[Watch video\]\(<https:\/\/x\.com\/alice\/status\/123>\)/);
  assert.doesNotMatch(result.markdown, /Avatar|Views|Reply|Like|Grok|1M/);
  assert.deepEqual({ ...result.stats }, { words: result.stats.words, images: 1, embeds: 0, posts: 1 });
});

test('waits for a thread loader that appears after the initial bottom snapshot', async () => {
  let elapsed = 0;
  const result = await extract(`<main>${post({ focal: true, body: text('First post') })}</main>`, {
    setup(window) {
      window.Date.now = () => elapsed;
      window.setTimeout = (callback, delay) => {
        elapsed += delay;
        if (elapsed === 250) window.document.querySelector('main').insertAdjacentHTML('beforeend', '<div role="progressbar"></div>');
        if (elapsed === 450) {
          const loader = window.document.querySelector('[role="progressbar"]');
          loader.insertAdjacentHTML('beforebegin', post({ id: '124', body: text('Late continuation') }));
          loader.remove();
        }
        queueMicrotask(callback);
      };
    },
  });
  assert.equal(result.kind, 'thread');
  assert.match(result.markdown, /Late continuation/);
});

test('keeps literal ~~ and --- lines in a post from turning into strikethrough, rules or headings', async () => {
  const result = await extract(`<main>${post({ focal: true, body: text('<span>Big news\n---\n~~not struck~~ and ~5 min, a-b\n===</span>') })}</main>`);
  assert.match(result.markdown, /Big news\n\\---\n\\~\\~not struck\\~\\~ and ~5 min, a-b\n\\===\n/);
});

test('cuts a long post title between characters, never inside one', async () => {
  const result = await extract(`<main>${post({ focal: true, body: text(`<span>${'𝗯'.repeat(150)}</span>`) })}</main>`);
  assert.equal(result.title, '𝗯'.repeat(100));
});

test('unrolls a thread: same-author posts around the focal one, with the other-author parent as reply context', async () => {
  const html = `<main>
    ${post({ handle: 'bob', name: 'Bob', id: '100', time: '2026-09-19T09:00:00Z', body: text('<span>The original question</span>') })}
    ${post({ id: '121', time: '2026-09-19T09:30:00Z', body: text('<span>1/ Thread start</span>') })}
    ${post({ id: '122', time: '2026-09-19T09:31:00Z', body: text('<span>2/ Middle</span>') })}
    ${post({ id: '123', focal: true, body: text('<span>3/ Focal</span>') })}
    ${post({ id: '124', time: '2026-09-19T10:01:00Z', body: text('<span>4/ After</span><button data-testid="tweet-text-show-more-link">Show more</button>') })}
    ${post({ handle: 'carol', name: 'Carol', id: '200', body: text('<span>Nice thread</span>') })}
    ${post({ id: '125', time: '2026-09-19T10:02:00Z', body: text('<span>Thanks Carol</span>') })}
  </main>`;
  const result = await extract(html);
  assert.equal(result.kind, 'thread');
  assert.equal(result.title, '1/ Thread start');
  assert.match(result.markdown, /^By Alice @alice\n\nPublished: 2026-09-19T09:30:00Z\n\nSource: https:\/\/x\.com\/alice\/status\/123\n\n/);
  assert.match(result.markdown, /In reply to:\n\n> \[Bob @bob\]\(<https:\/\/x\.com\/bob\/status\/100>\)\n>\n> The original question\n\n1\/ Thread start\n\n---\n\n2\/ Middle\n\n---\n\n3\/ Focal\n\n---\n\n4\/ After\n$/);
  assert.doesNotMatch(result.markdown, /Nice thread|Thanks Carol|Show more/);
  assert.equal(result.stats.posts, 4);
  assert.equal(result.stats.embeds, 0, "the post being replied to is context, not a quoted post");
  assert.ok(result.warnings.some(x => /Show more/.test(x)));
});

test('quotes the embedded post by its span-only byline and renders polls and link cards as text', async () => {
  const result = await extract(`<main>${post({ focal: true, body: `
    ${text('<span>Look at this</span>')}
    <span>Quote</span>
    <div role="link" tabindex="0">
      <div data-testid="Tweet-User-Avatar"><img src="https://pbs.twimg.com/profile_images/d.jpg" alt=""></div>
      <div data-testid="User-Name"><span><span>Dana</span></span><div tabindex="-1"><span>@dana</span></div><span>·</span><time datetime="2026-01-01T00:00:00Z">Jan 1</time></div>
      ${text('<span>Quoted words</span>')}
      ${photo('q', 'Quoted photo')}
    </div>
    <div data-testid="cardPoll"><div><span>Yes</span><span>60%</span></div><div><span>No</span><span>40%</span></div><span>10 votes</span></div>
    <div data-testid="card.wrapper"><a href="https://t.co/card"><img src="https://pbs.twimg.com/card_img/1/x?format=jpg"><span>example.com</span><span>Card title</span></a></div>` })}</main>`);
  assert.match(result.markdown, /Look at this\n\n> \[Dana @dana\]\(<https:\/\/x\.com\/dana>\)\n>\n> Quoted words\n>\n> !\[Quoted photo\]/);
  assert.match(result.markdown, /- Yes 60%\n- No 40%\n- 10 votes/);
  assert.match(result.markdown, /\[example\.com · Card title\]\(<https:\/\/t\.co\/card>\)/);
  assert.doesNotMatch(result.markdown, /card_img|Quote\n/);
  assert.equal(result.stats.embeds, 1);
});

test('exports up to four nested quotes within a thread with each quote’s own byline and media', async () => {
  let quotes = '';
  for (let depth = 5; depth >= 1; depth--) {
    const attrs = depth === 2 ? 'data-testid="simpleTweet"' : 'role="link"';
    quotes = `<div ${attrs}><div data-testid="User-Name"><span>Author ${depth}</span><span>@author${depth}</span></div>
      ${text(`Quote depth ${depth}${depth === 1 ? quotes : ''}`)}
      ${depth === 2 ? `<a href="/author2/status/222/photo/1">${photo('nested', 'Nested photo')}</a>` : ''}
      ${depth === 1 ? '' : quotes}</div>`;
    if (depth === 2) quotes = `<div role="link">${quotes}</div>`;
  }
  const result = await extract(`<main>
    ${post({ focal: true, body: text('Main post' + quotes) })}
    ${post({ id: '124', body: text('Thread continuation') })}
    ${post({ id: '125', handle: 'bob', body: text('Unrelated reply') })}
  </main>`);
  assert.equal(result.kind, 'thread');
  assert.equal(result.stats.embeds, 4);
  assert.equal(result.title, 'Main post');
  assert.equal(result.stats.images, 1);
  assert.match(result.markdown, /^> \[Author 1 @author1\]\(<https:\/\/x\.com\/author1>\)$/m);
  assert.match(result.markdown, /^> > \[Author 2 @author2\]\(<https:\/\/x\.com\/author2\/status\/222>\)$/m);
  assert.match(result.markdown, /^> > !\[Nested photo\]/m);
  assert.match(result.markdown, /^> > > > Quote depth 4$/m);
  assert.match(result.markdown, /Thread continuation/);
  assert.doesNotMatch(result.markdown, /Quote depth 5|Unrelated reply/);
  assert.ok(result.warnings.some(warning => /four levels/i.test(warning)));
});

test('finds the focal post by its date link when nothing is focused, and reports loading and wrong pages', async () => {
  const byLink = await extract(`<main>${post({ focal: true, body: text('<span>Hi</span>') }).replace('tabindex="-1"', 'tabindex="0"')}</main>`);
  assert.equal(byLink.ok, true);
  assert.equal(byLink.title, 'Hi');
  const loading = await extract(`<main>${post({ id: '999', body: text('<span>Other</span>') })}</main>`);
  assert.equal(loading.ok, false);
  assert.match(loading.error, /loading/i);
  const dom = new JSDOM(`<main>${post({ focal: true, body: text('<span>Hi</span>') })}</main>`, { url: 'https://x.com/alice', runScripts: 'outside-only' });
  const source = await readFile(new URL('../extension/extract.js', import.meta.url), 'utf8');
  dom.window.eval(source.replace(/export (async )?function/, '$1function'));
  const profile = await dom.window.extractArticle();
  dom.window.close();
  assert.equal(profile.ok, false);
  assert.match(profile.error, /own tab/i);
});

test('finds a post by its media link when its timestamp is unlinked', async () => {
  const focal = post({ focal: true, body: `${text('Main post')}
    <a href="/alice/status/123/photo/1">${photo('pic', 'Main photo')}</a>` })
    .replace(' tabindex="-1"', '')
    .replace(/<a href="\/alice\/status\/123">(<time.*?<\/time>)<\/a>/, '$1');
  const result = await extract(`<main>${focal}
    ${post({ handle: 'bob', name: 'Bob', id: '456', body: text('A reply') })}
  </main>`);
  assert.equal(result.kind, 'post');
  assert.match(result.markdown, /Published: 2026-09-19T10:00:00Z/);
  assert.match(result.markdown, /Main post[\s\S]*!\[Main photo\]/);
  assert.doesNotMatch(result.markdown, /A reply/);
});

test('finds the post above the inline reply composer without a timestamp or media permalink', async () => {
  const focal = post({ focal: true, body: text('Main post') })
    .replace(' tabindex="-1"', '')
    .replace(/<a href="\/alice\/status\/123">(<time.*?<\/time>)<\/a>/, '$1');
  const cells = [
    post({ handle: 'bob', name: 'Bob', id: '456', body: text('Parent post') }),
    focal,
    '<div data-testid="cellInnerDiv"><div data-testid="tweetTextarea_0"></div></div>',
    post({ id: '789', body: text('A follow-up') }),
    post({ handle: 'bob', name: 'Bob', id: '790', body: text('Unrelated reply') }),
  ];
  const result = await extract('<main data-testid="primaryColumn"></main>',
    { setup: timeline(cells, { at: 1500 }) });
  assert.equal(result.kind, 'thread');
  assert.match(result.markdown, /Parent post[\s\S]*Main post[\s\S]*A follow-up/);
  assert.doesNotMatch(result.markdown, /Unrelated reply/);
  assert.equal(result.scrolledBackTo, 1500);
});

test('ignores a quote wrapper permalink when locating the post above the reply box', async () => {
  const focal = post({ focal: true, body: `${text('Main post')}
    <div role="link">
      <a href="/bob/status/456"><time datetime="2026-09-19T09:00:00Z">Earlier</time></a>
      <div data-testid="quoteTweet">
        <div data-testid="User-Name"><span>Bob</span><span>@bob</span></div>
        ${text('Quoted post')}
      </div>
    </div>` })
    .replace(' tabindex="-1"', '')
    .replace(/<a href="\/alice\/status\/123">(<time.*?<\/time>)<\/a>/, '$1');
  const result = await extract(`<main data-testid="primaryColumn">
    <div role="link">${focal}</div>
    <div data-testid="tweetTextarea_0"></div>
    ${post({ handle: 'carol', id: '789', body: text('A reply') })}
  </main>`);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.stats.embeds, 1);
  assert.match(result.markdown, /Published: 2026-09-19T10:00:00Z/);
  assert.match(result.markdown, /Main post[\s\S]*> Quoted post/);
  assert.doesNotMatch(result.markdown, /A reply/);
});

test('reads X’s semantic post markup without legacy test IDs', async () => {
  const result = await extract(`<main>
    <article>
      <div data-post-avatar="true"></div>
      <a href="/alice"><div dir="auto">Alice</div></a><a href="/alice"><span>@alice</span></a>
      <div dir="auto" lang="en">Main post\n\nSecond line</div>
      <div role="link" data-slot="embedded-tweet-frame" data-href="/bob/status/456">
        <a href="/bob/status/456" aria-hidden="true"></a>
        <article>
          <div data-post-avatar="true"></div>
          <a href="/bob"><div dir="auto">Bob</div></a><a href="/bob">@bob</a>
          <div dir="auto" lang="en">Quoted post</div>
        </article>
      </div>
      <a href="/alice/status/123" aria-current="page">4:41 PM</a>
    </article>
    <div data-href="/alice/status/124"><article>
      <div data-post-avatar="true"></div>
      <a href="/alice"><div dir="auto">Alice</div></a><a href="/alice">@alice</a>
      <div dir="auto" lang="en">Thread continuation</div>
    </article></div>
    <div data-href="/carol/status/125"><article>
      <div data-post-avatar="true"></div>
      <a href="/carol">@carol</a><div dir="auto" lang="en">Unrelated reply</div>
    </article></div>
  </main>`);
  assert.equal(result.kind, 'thread', result.error);
  assert.equal(result.author, 'Alice @alice');
  assert.equal(result.stats.embeds, 1);
  assert.match(result.markdown, /Main post\n\nSecond line\n\n> \[Bob @bob\]\(<https:\/\/x\.com\/bob\/status\/456>\)/);
  assert.match(result.markdown, /Quoted post[\s\S]*Thread continuation/);
  assert.doesNotMatch(result.markdown, /Unrelated reply/);
});

test('carries the whole reply chain as context, each post with its own quote', async () => {
  const result = await extract(`<main>
    ${post({ id: '90', body: text('<span>Root question</span>') })}
    ${post({ handle: 'bob', name: 'Bob', id: '100', body: `${text('<span>Bob answers</span>')}
      <div role="link" tabindex="0"><div data-testid="User-Name"><span>Dana</span><span>@dana</span></div>${text('<span>Dana said</span>')}</div>` })}
    ${post({ id: '123', focal: true, body: text('<span>Alice again</span>') })}
  </main>`);
  assert.match(result.markdown, /In reply to:\n\n> \[Alice @alice\]\(<https:\/\/x\.com\/alice\/status\/90>\)\n>\n> Root question\n\n> \[Bob @bob\]\(<https:\/\/x\.com\/bob\/status\/100>\)\n>\n> Bob answers\n>\n> > \[Dana @dana\]\(<https:\/\/x\.com\/dana>\)\n> >\n> > Dana said\n\nAlice again\n$/);
  assert.equal(result.kind, 'post');
  assert.equal(result.stats.embeds, 0, 'quotes inside the context are not quoted posts of this one');
});

test('links a quoted post through its photo and warns when X cut its text off', async () => {
  const result = await extract(`<main>${post({ focal: true, body: `${text('<span>Interesting</span>')}
    <div role="link" tabindex="0"><div data-testid="User-Name"><span>Rikiya</span><span>@rikiya</span></div>
      ${text('<span>We asked a model to edit weights.\n...</span>')}
      <a href="/rikiya/status/777/photo/1">${photo('paper', 'Paper')}</a></div>` })}</main>`);
  assert.match(result.markdown, /> \[Rikiya @rikiya\]\(<https:\/\/x\.com\/rikiya\/status\/777>\)/);
  assert.ok(result.warnings.some(x => /quoted post/i.test(x) && /cut off/i.test(x)));
  assert.ok(!result.warnings.some(x => /Click "Show more"/.test(x)));
  const whole = await extract(`<main>${post({ focal: true, body: `${text('<span>Hi</span>')}
    <div role="link"><div data-testid="User-Name"><span>Dana</span><span>@dana</span></div>${text('<span>Complete.</span>')}</div>` })}</main>`);
  assert.deepEqual([...whole.warnings], []);
});

// X virtualizes the conversation: only cells near the viewport are in the DOM, positioned with translateY.
function timeline(cells, { height = 500, at = 0 } = {}) {
  return (window) => {
    const { document } = window;
    let y = at;
    const view = 1000, total = cells.length * height;
    Object.defineProperty(window, 'scrollY', { get: () => y, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: view, configurable: true });
    Object.defineProperty(document.documentElement, 'scrollHeight', { get: () => total, configurable: true });
    const draw = () => {
      const from = Math.max(0, Math.floor(y / height) - 1), to = Math.min(cells.length - 1, Math.floor((y + view) / height) + 1);
      document.querySelector('main').innerHTML = cells.slice(from, to + 1)
        .map((html, i) => html.replace('data-testid="cellInnerDiv"', `data-testid="cellInnerDiv" style="transform: translateY(${(from + i) * height}px)"`)).join('');
    };
    window.scrollTo = (_, top) => { y = Math.max(0, Math.min(total - view, top)); draw(); };
    draw();
    return () => ({ scrolledBackTo: y });
  };
}

test('scrolls through a virtualized thread to collect every post, then puts the page back', async () => {
  const cells = [
    post({ handle: 'bob', name: 'Bob', id: '100', body: text('<span>Question</span>') }),
    ...Array.from({ length: 10 }, (_, i) => post({ id: String(120 + i), focal: i === 3, body: text(`<span>${i + 1}/ part</span>`) })),
    post({ handle: 'carol', name: 'Carol', id: '200', body: text('<span>Great thread</span>') }),
  ];
  // The reply box's upload bar is a progressbar that never goes away; it is not X's loading spinner.
  const began = Date.now();
  const result = await extract('<div data-testid="inline_reply_offscreen"><div role="progressbar" aria-valuenow="0" aria-valuemax="100"></div></div><main></main>',
    { setup: timeline(cells, { at: 1500 }) });
  assert.ok(Date.now() - began < 4000, 'the sweep waited on the reply box as if the page were loading');
  assert.equal(result.ok, true, result.error);
  assert.equal(result.kind, 'thread');
  assert.equal(result.stats.posts, 10);
  assert.match(result.markdown, /> Question\n\n1\/ part\n\n---\n\n2\/ part[\s\S]*9\/ part\n\n---\n\n10\/ part\n$/);
  assert.doesNotMatch(result.markdown, /Great thread/);
  assert.deepEqual([...result.warnings], []);
  assert.equal(result.scrolledBackTo, 1500);
});

test('finds a focal post that X unmounted after the reader scrolled past it', async () => {
  const cells = Array.from({ length: 8 }, (_, i) => post({ handle: i ? 'carol' : 'alice', name: 'X', id: String(123 + i), focal: !i, body: text(`<span>Reply ${i}</span>`) }));
  const result = await extract('<main></main>', { setup: timeline(cells, { at: 2500 }) });
  assert.equal(result.ok, true, result.error);
  assert.match(result.markdown, /Reply 0\n$/);
  assert.equal(result.scrolledBackTo, 2500);
});

test('reads the whole reply chain from the top without skipping posts between the top and where the reader was', async () => {
  const cells = [
    ...Array.from({ length: 6 }, (_, i) => post({ handle: `u${i}`, name: `U${i}`, id: String(10 + i), body: text(`<span>Ancestor ${i}</span>`) })),
    post({ focal: true, body: text('<span>My reply</span>') }),
    ...Array.from({ length: 3 }, (_, i) => post({ handle: 'dave', name: 'Dave', id: String(300 + i), body: text('<span>Later reply</span>') })),
  ];
  const result = await extract('<main></main>', { setup: timeline(cells, { at: 3000 }) });
  assert.match(result.markdown, /Ancestor 0[\s\S]*Ancestor 1[\s\S]*Ancestor 2[\s\S]*Ancestor 3[\s\S]*Ancestor 4[\s\S]*Ancestor 5[\s\S]*My reply\n$/);
  assert.equal(result.scrolledBackTo, 3000);
});

test('sends the quotes, reposts and likes lists back to the post instead of scrolling them', async () => {
  for (const tab of ['quotes', 'retweets', 'likes']) {
    const result = await extract(`<main>${post({ handle: 'bob', id: '9', body: text('<span>A quote</span>') })}</main>`, { url: `https://x.com/alice/status/123/${tab}` });
    assert.equal(result.ok, false);
    assert.match(result.error, /post itself/i);
  }
});
