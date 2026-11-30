/* Markdown conversion adapted from everettjf/x-article-export-pdf (MIT).
 * Copyright (c) 2026 everettjf. See LICENSE.
 */

// Self-contained: Chrome serializes this function into the selected tab's
// isolated world. No page globals, credentials, API calls, or persistent hooks. To read a long
// thread it may scroll the page, and it puts the scroll position back.
export async function extractArticle() {
  const warnings = new Set();
  const images = new Set();
  let embeds = 0;
  const source = `${location.origin}${location.pathname.replace(/(\/status\/\d+).*/, '$1')}`;
  const isX = ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(location.hostname);
  const fail = (error) => ({ ok: false, error, source });
  if (!isX) {
    return fail('Open a post, thread or Article on x.com first.');
  }
  const bodySelector = '[data-testid="twitterArticleRichTextView"], [data-testid="twitterArticleRichText"], [data-article-part="body"]';
  const visible = (el) => !el.closest('[hidden], [aria-hidden="true"]') &&
    ![el, ...ancestors(el)].some(x => x.style?.display === 'none' || x.style?.visibility === 'hidden');
  let titleEl, authorMeta, context;
  const candidates = [...document.querySelectorAll(bodySelector)].filter(visible);
  if (candidates.length > 1) return fail('More than one Article is open. Open the one you want in its own tab.');
  if (!candidates.length) return post();
  const body = candidates[0];
  // X's newer markup has no read-view wrapper: cover, title, byline and body are siblings tagged data-article-part.
  const readView = body.closest('[data-testid="twitterArticleReadView"]') || (body.matches('[data-article-part]') ? body.parentElement : body);
  context = readView.closest('article') || readView;
  if (body.closest('[aria-busy="true"]') || body.querySelector('[role="progressbar"], [aria-busy="true"]')) {
    return fail('The Article is still loading. Give it a moment, then try again.');
  }
  titleEl = readView.querySelector('[data-testid="twitter-article-title"], [data-article-part="title"]') || context.querySelector('h1');
  const title = titleEl?.textContent.trim();
  if (!title) return fail('The Article’s title hasn’t loaded. Give it a moment, then try again.');
  const byline = [...context.querySelectorAll('[data-testid="User-Name"]')].find(el => !body.contains(el));
  const name = who(byline);
  authorMeta = [...context.querySelectorAll('[itemprop="author"]')].find(el => !body.contains(el) || el.parentElement === body);
  if (!name.length && authorMeta) {
    const n = authorMeta.querySelector('[itemprop="name"]')?.getAttribute('content');
    const h = authorMeta.querySelector('[itemprop="additionalName"]')?.getAttribute('content');
    if (n) name.push(n);
    if (h) name.push(`@${h.replace(/^@/, '')}`);
  }
  const handle = location.pathname.match(/^\/([\w]{1,15})\/(?:status|article)\//)?.[1];
  const author = [...new Set(name)].join(' ') || (handle && handle !== 'i' ? `@${handle}` : '');
  const timeEl = [...context.querySelectorAll('time[datetime]')].find(el => !body.contains(el));
  const published = timeEl?.getAttribute('datetime') || '';
  const content = render(body).trim();
  if (!content) return fail('The Article’s text hasn’t loaded. Give it a moment, then try again.');
  const cover = [...readView.querySelectorAll('img')].filter(img => !body.contains(img)).map(renderImage).filter(Boolean).join('\n\n');
  const markdown = [
    `# ${escape(title)}`, author ? `By ${escape(author)}` : '',
    published ? `Published: ${escape(published)}` : '', `Source: ${source}`,
    cover, content,
  ].filter(Boolean).join('\n\n') + '\n';
  // ponytail: word count includes link URLs and Markdown syntax; close enough for a summary line.
  const words = content.split(/\s+/).filter(Boolean).length;
  return { ok: true, kind: 'article', title, author, source, markdown, stats: { words, images: images.size, embeds }, warnings: [...warnings] };

  // A status page: the focal post plus the run of
  // same-author posts around it = the thread. Every post above the run is the conversation it replies to.
  async function post() {
    const id = location.pathname.match(/\/status\/(\d+)/)?.[1];
    if (!id) return fail('Open a post in its own tab (click its date), or open an Article.');
    if (/\/status\/\d+\/(?:quotes|retweets|reposts|likes)/.test(location.pathname)) return fail('This page lists other posts. Open the post itself, then try again.');
    const inQuote = (article, quotes, node) => {
      const wrapper = node.closest('div[role="link"]');
      return quotes.some(quote => quote.contains(node) || (article.contains(wrapper) && wrapper.contains(quote)));
    };
    const permalink = (a) => {
      const media = '[data-testid="tweetPhoto"], [data-testid="videoPlayer"]';
      const quotes = quoteCards(a);
      const links = [...a.querySelectorAll('a[href*="/status/"]')].filter(x => !inQuote(a, quotes, x));
      return links.find(x => x.querySelector('time')) || links.find(x =>
        x.origin === location.origin && /^\/\w+\/status\/\d+\/(?:photo|video)\/\d+\/?$/.test(x.pathname) &&
        !x.closest('[data-testid="simpleTweet"], [data-testid="tweetText"], [data-testid="card.wrapper"]') &&
        (x.matches(media) || x.querySelector(media)));
    };
    const handleOf = (a) => a.querySelector('[data-testid="User-Name"] a[href]')?.getAttribute('href').split('/')[1]?.toLowerCase() || '';
    const live = () => {
      const legacy = [...document.querySelectorAll('article[data-testid="tweet"]')].filter(visible);
      return legacy.length ? legacy : semanticPosts();
    };
    const here = new RegExp(`/status/${id}(?:[/?#]|$)`);
    const requestedHandle = location.pathname.match(/^\/(\w+)\/status\//)?.[1]?.toLowerCase();
    // The inline reply composer follows the focal post on status pages.
    const aboveReplyComposer = (list) => {
      const composers = [...document.querySelectorAll('[data-testid="primaryColumn"] [data-testid="tweetTextarea_0"]')]
        .filter(el => visible(el) && !el.closest('[role="dialog"], article'));
      if (composers.length !== 1) return;
      const [composer] = composers;
      const column = composer.closest('[data-testid="primaryColumn"]');
      const candidate = list.findLast(a => column.contains(a) &&
        (a.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (candidate && requestedHandle && handleOf(candidate) === requestedHandle && !permalink(candidate)) return candidate;
    };
    const locate = (list, fallback) => {
      const focal = list.find(a => here.test(permalink(a)?.pathname || '')) ||
        list.find(a => a.getAttribute('tabindex') === '-1') || fallback;
      const mine = focal ? handleOf(focal) : '';
      let start = list.indexOf(focal), end = start;
      while (mine && start > 0 && handleOf(list[start - 1]) === mine) start--;
      while (mine && end + 1 < list.length && handleOf(list[end + 1]) === mine) end++;
      return { focal, start, end };
    };
    // X unmounts cells far from the viewport (each is positioned with translateY). One snapshot is enough unless the
    // focal post is gone, cells above were unmounted, or the thread runs into the last loaded post.
    let articles = live(), { focal, start, end } = locate(articles, aboveReplyComposer(articles)), partial = false;
    let sweptFocal;
    const firstTop = Number(articles[0]?.closest('[data-testid="cellInnerDiv"]')?.style.transform.match(/translateY\(([\d.]+)px\)/)?.[1]) || 0;
    const fromTop = !focal || (window.scrollY > 0 && (start === 0 || firstTop > 0));
    if (fromTop || end === articles.length - 1) {
      articles = await sweep(fromTop);
      ({ focal, start, end } = locate(articles, sweptFocal));
    }
    if (!focal) return fail('The post is still loading. Give it a moment, then try again.');
    const thread = articles.slice(start, end + 1), ancestors = articles.slice(0, start);
    const renderPost = (a) => {
      const quotes = quoteCards(a);
      const parts = [...a.querySelectorAll('[data-testid="tweetText"], [data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="card.wrapper"], [data-testid="cardPoll"]'), ...quotes]
        .filter((el, _, all) => quotes.includes(el) || !all.some(other => other !== el && other.contains(el)))
        .sort((x, y) => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      return parts.map(el => (quotes.includes(el) ? embedded(el) : render(withoutQuotes(el)))).join('').trim();
    };
    const quoted = embeds;
    const context = ancestors.map(a => cite(who(a.querySelector('[data-testid="User-Name"]')).join(' ') || (handleOf(a) ? `@${handleOf(a)}` : 'Post'),
      url(permalink(a)?.getAttribute('href').replace(/\/(?:photo|video)\/\d+.*$/, '') || ''), renderPost(a))).join('');
    embeds = quoted; // quotes inside the conversation above belong to those posts, not this one
    const posts = thread.map(renderPost).filter(Boolean);
    if (!posts.length) return fail('The post is empty or still loading. Give it a moment, then try again.');
    if ([...ancestors, ...thread].some(a => {
      const quotes = quoteCards(a);
      return [...a.querySelectorAll('[data-testid="tweet-text-show-more-link"]')].some(x => !quotes.some(quote => quote.contains(x)));
    })) {
      warnings.add('A post is cut off. Click "Show more" on it, then try again.');
    }
    if (partial) warnings.add('The thread may continue further down. Scroll down, then try again.');
    const mine = handleOf(focal), first = thread[0];
    const author = who(first.querySelector('[data-testid="User-Name"]')).join(' ') || (mine ? `@${mine}` : '');
    const quotes = quoteCards(first);
    const published = (permalink(first)?.querySelector('time[datetime]') ||
      [...first.querySelectorAll('time[datetime]')].find(el => !inQuote(first, quotes, el)))?.getAttribute('datetime') || '';
    const textEl = [...first.querySelectorAll('[data-testid="tweetText"]')].find(el => !quotes.some(quote => quote.contains(el)));
    const text = textEl && withoutQuotes(textEl).textContent.trim().split('\n')[0].trim();
    const title = [...(text || `Post by ${author}`)].slice(0, 100).join(''); // by code point: never half an emoji
    const content = posts.join('\n\n---\n\n');
    const markdown = [
      author ? `By ${escape(author)}` : '', published ? `Published: ${escape(published)}` : '', `Source: ${source}`,
      context && `In reply to:\n\n${context.trim()}`, content,
    ].filter(Boolean).join('\n\n') + '\n';
    const words = content.split(/\s+/).filter(Boolean).length;
    return { ok: true, kind: thread.length > 1 ? 'thread' : 'post', title, author, source, markdown,
      stats: { words, images: images.size, embeds, posts: thread.length }, warnings: [...warnings] };

    // X also serves semantic articles without legacy test IDs. Normalize a detached copy for the existing exporter.
    function semanticPosts() {
      const posts = new Map();
      const statusPath = /^\/(?:\w+|i\/web)\/status\/(\d+)$/;
      const frame = '[data-slot="embedded-tweet-frame"]';
      const own = (a, selector) => [...a.querySelectorAll(selector)].filter(el =>
        el.closest('article') === a && el.closest(frame) === a.closest(frame));
      for (const article of document.querySelectorAll('main article')) {
        if (article.closest(frame) || !visible(article) || !own(article, '[data-post-avatar]').length) continue;
        const href = article.parentElement.getAttribute('data-href') ||
          own(article, 'a[aria-current="page"][href]').map(a => a.pathname).find(path => statusPath.test(path));
        const statusId = href?.match(statusPath)?.[1];
        if (!statusId || posts.has(statusId)) continue;
        const copy = article.cloneNode(true);
        copy.querySelectorAll(frame).forEach(el => el.setAttribute('data-testid', 'quoteTweet'));
        for (const a of [copy, ...copy.querySelectorAll(`${frame} article`)]) {
          const links = own(a, 'a[href]');
          const handleLink = links.find(link => /^\/\w+$/.test(link.pathname) &&
            link.textContent.trim().toLowerCase() === '@' + link.pathname.slice(1).toLowerCase());
          if (handleLink) {
            const byline = document.createElement('div');
            byline.setAttribute('data-testid', 'User-Name');
            const nameLink = links.find(link => link.pathname === handleLink.pathname && link.querySelector('[dir="auto"]'));
            byline.append(...[nameLink, handleLink].filter(Boolean).map(link => link.cloneNode(true)));
            a.prepend(byline);
          }
          own(a, '[dir="auto"][lang]').forEach(el => el.setAttribute('data-testid', 'tweetText'));
          own(a, 'img[src*="pbs.twimg.com/media/"]').forEach(el => el.setAttribute('data-testid', 'tweetPhoto'));
          own(a, 'video').forEach(el => el.setAttribute('data-testid', 'videoPlayer'));
        }
        const link = document.createElement('a');
        link.href = href;
        const time = document.createElement('time');
        // X status IDs encode their creation time in milliseconds after the Snowflake epoch.
        const date = new Date(Number((BigInt(statusId) >> 22n) + 1288834974657n));
        if (Number.isFinite(date.getTime())) time.dateTime = date.toISOString();
        link.append(time);
        copy.append(link);
        posts.set(statusId, copy);
      }
      return [...posts.values()];
    }

    // Scroll (from the top when needed) in 80%-of-a-screen steps, keeping a clone of every post by status id in page
    // order, until another author's post closes the thread or the page ends. The reader's scroll position is restored.
    async function sweep(top) {
      const home = window.scrollY, order = [], seen = new Map();
      const keyOf = (a) => permalink(a)?.getAttribute('href').match(/\/status\/(\d+)/)?.[1] || a.textContent;
      const snap = () => {
        let at = -1, added = 0;
        const current = live();
        const fallback = aboveReplyComposer(current);
        for (const a of current) {
          const key = a === fallback ? id : keyOf(a);
          if (!seen.has(key)) { order.splice(at + 1, 0, key); added++; }
          const clone = a.cloneNode(true);
          if (a === fallback || (sweptFocal && seen.get(key) === sweptFocal)) sweptFocal = clone;
          seen.set(key, clone);
          at = order.indexOf(key);
        }
        return added;
      };
      const list = () => order.map(key => seen.get(key));
      try {
        // Collect only from where the sweep starts: a snapshot taken lower down would leave a gap above it.
        if (top && window.scrollY > 0) { window.scrollTo(0, 0); await settle(500); }
        // ponytail: 60 screens caps a sweep at ~30 s; the warning tells the reader to scroll and retry past that.
        for (let step = 0; step < 60; step++) {
          const added = snap(), now = locate(list(), sweptFocal);
          if (now.focal && now.end < order.length - 1) return list();
          const bottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
          if (bottom && !added && step) return list();
          if (!bottom) window.scrollTo(0, window.scrollY + window.innerHeight * 0.8);
          // The page's end is where a late spinner would cut the thread short, so it gets the full half second.
          await settle(bottom ? 500 : 150);
        }
        partial = true;
        return list();
      } finally {
        if (window.scrollY !== home) window.scrollTo(0, home);
      }
    }
    // Wait until X has added no nodes for `quiet` ms (half a second at most), longer while its loading spinner
    // (outside any post) is up; 3 s at most. The spinner has no aria-valuenow; the reply box's upload bar is a
    // progressbar too, always there with aria-valuenow="0", and must not count.
    // ponytail: 150 ms of quiet is a guess at X's render cadence; raise it at the call site if sweeps skip posts.
    async function settle(quiet) {
      const began = Date.now();
      let changed = began;
      const observer = new MutationObserver(() => { changed = Date.now(); });
      observer.observe(document.body, { childList: true, subtree: true });
      try {
        while (Date.now() - began < 3000) {
          await new Promise(resolve => setTimeout(resolve, 50));
          const now = Date.now();
          if ((now - changed >= quiet || now - began >= 500) && ![...document.querySelectorAll('[role="progressbar"]:not([aria-valuenow])')].some(x => !x.closest('article'))) return;
        }
      } finally {
        observer.disconnect();
      }
    }
  }
  // "Name @handle" from a User-Name block: its links, or its leaf spans where X renders quoted bylines without links.
  function who(el) {
    if (!el) return [];
    const links = [...el.querySelectorAll('a')].filter(a => !a.querySelector('time')).map(a => a.textContent.trim()).filter(Boolean);
    const spans = [...el.querySelectorAll('span')].filter(s => !s.children.length && !s.closest('time')).map(s => s.textContent.trim()).filter(s => s && s !== '·');
    return [...new Set(links.length ? links : spans)];
  }
  // Leaf texts of a card or poll, and the rows (label + percentage) they group into. Marticle can't see X's
  // card internals, so this is structural: a row is an element whose children hold at most one text each.
  function leaves(el) {
    return [...(el.children.length ? el.querySelectorAll('*') : [el])].filter(x => !x.children.length)
      .map(x => x.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }
  function rows(el) {
    const kids = [...el.children];
    // ponytail: poll rows come out as "Yes 60%"; pair them explicitly once the poll DOM is pinned down.
    return kids.some(c => leaves(c).length > 1) ? kids.flatMap(c => (leaves(c).length > 1 ? rows(c) : [leaves(c).join(' ')])) : [leaves(el).join(' ')];
  }
  function ancestors(el) {
    const out = [];
    for (let parent = el.parentElement; parent; parent = parent.parentElement) out.push(parent);
    return out;
  }
  function escape(text) {
    // Also "~~" (strikethrough) and a line of only - or = (a rule, or a heading out of the line above it).
    return String(text).replace(/[\\`*_[\]<>|#!]|~(?=~)|(?<=~)~/g, '\\$&').replace(/^[-=]{2,}[ \t]*$/gm, '\\$&');
  }
  function url(value) {
    try {
      const parsed = new URL(value, location.href);
      return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : '';
    } catch { return ''; }
  }
  function destination(href) {
    return `<${href.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/\s/g, '%20')}>`;
  }
  function fenced(text, language = '') {
    const length = Math.max(3, ...[...text.matchAll(/`+/g)].map(m => m[0].length + 1));
    const fence = '`'.repeat(length);
    return `${fence}${language.replace(/[^\w+-]/g, '')}\n${text.replace(/\n$/, '')}\n${fence}\n\n`;
  }
  function inlineCode(text) {
    const fence = '`'.repeat(Math.max(1, ...[...text.matchAll(/`+/g)].map(m => m[0].length + 1)));
    const pad = /^`|`$|^ .* $/.test(text) ? ' ' : '';
    return `${fence}${pad}${text}${pad}${fence}`;
  }
  function children(el) { return [...el.childNodes].map(render).join(''); }
  function block(value) {
    const text = value.trim();
    return text ? `${text}\n\n` : '';
  }
  function renderImage(img) {
    const raw = img.getAttribute('src') || img.getAttribute('data-src') || '';
    if (/\/emoji\//.test(raw)) return img.alt || '';
    if (/\/profile_images\/|\/hashflags\//.test(raw)) return '';
    let src = raw ? url(raw) : '';
    if (!src) { warnings.add('An image hasn’t loaded. Scroll to it, then try again.'); return '[Image unavailable]'; }
    const parsed = new URL(src);
    if (parsed.hostname === 'pbs.twimg.com' && parsed.pathname.startsWith('/media/')) {
      parsed.searchParams.set('name', 'orig');
      src = parsed.href;
    }
    images.add(src);
    return `![${escape(img.alt || '')}](${destination(src)})`;
  }
  function list(el) {
    let number = Number(el.getAttribute('start')) || 1;
    const rows = [...el.children].filter(x => x.tagName === 'LI').map(li => {
      const depth = Math.min(12, Number(li.className.match(/depth(\d+)/)?.[1]) || 0);
      const indent = '  '.repeat(depth);
      if (li.hasAttribute('value')) number = Number(li.getAttribute('value')) || number;
      const marker = el.tagName === 'OL' ? `${number++}. ` : '- ';
      const text = [...li.childNodes].map(child => /^(UL|OL)$/.test(child.nodeName) ? `\n${render(child).trimEnd()}` : render(child)).join('').trim();
      const lines = text.split('\n');
      return indent + marker + lines[0] + lines.slice(1).map(line => `\n${indent}${' '.repeat(marker.length)}${line}`).join('');
    });
    return rows.join('\n') + '\n\n';
  }
  function table(el) {
    const rows = [...el.querySelectorAll('tr')].map(tr => [...tr.children].filter(c => /^(TD|TH)$/.test(c.tagName))
      .map(c => children(c).trim().replace(/\n+/g, '<br>'))).filter(r => r.length);
    if (!rows.length) return '';
    if (el.querySelector('[rowspan], [colspan]')) warnings.add('A table has merged cells, so its layout is simplified.');
    const width = Math.max(...rows.map(r => r.length));
    if (!el.querySelector('tr th')) rows.unshift(Array(width).fill(''));
    rows.splice(1, 0, Array(width).fill('---'));
    return rows.map(row => `| ${Array.from({ length: width }, (_, i) => row[i] || '').join(' | ')} |`).join('\n') + '\n\n';
  }
  function quoteCards(root) {
    const explicit = '[data-testid="simpleTweet"], [data-testid="quoteTweet"]';
    const cards = [];
    for (const el of [...root.querySelectorAll(`div[role="link"], ${explicit}`)].reverse()) {
      if (visible(el) && (el.matches(explicit) ||
        [...el.querySelectorAll('[data-testid="tweetText"], [data-testid="User-Name"]')]
          .some(node => !cards.some(card => card.contains(node))))) cards.unshift(el);
    }
    return cards.filter((el, i) => !cards.slice(0, i).some(parent => parent.contains(el)));
  }
  function withoutQuotes(el) {
    if (!quoteCards(el).length) return el;
    const clone = el.cloneNode(true);
    quoteCards(clone).forEach(quote => quote.remove());
    return clone;
  }
  function embedded(el, depth = 1) {
    embeds++;
    const quotes = quoteCards(el);
    const own = (selector) => [...el.querySelectorAll(selector)].filter(node => !quotes.some(quote => quote.contains(node)));
    const attribution = who(own('[data-testid="User-Name"]')[0]).join(' ') || 'Embedded post';
    const links = own('a[href]').map(a => url(a.getAttribute('href')));
    const permalink = links.find(h => /^https:\/\/(?:www\.)?(?:x|twitter)\.com\//.test(h));
    // A quoted post's own link is often only on its photo (/status/<id>/photo/1).
    const statusLink = links.map(h => h.match(/^https:\/\/[^/]+\/\w+\/(?:status|article)\/\d+(?=$|[?#]|\/(?:photo|video)\/)/)?.[0]).find(Boolean);
    const [text] = own('[data-testid="tweetText"]');
    let content = text ? children(withoutQuotes(text)).trim() : '';
    if (!text) {
      const clone = el.cloneNode(true);
      quoteCards(clone).forEach(quote => quote.remove());
      clone.querySelectorAll('[data-testid="User-Name"], img, time, button, svg, script, style').forEach(x => x.remove());
      content = children(clone).trim();
      if (!content) warnings.add('An embedded post’s text hasn’t loaded. Its link and media are kept.');
    }
    // ponytail: X trims long quoted posts with "…"; a post that really ends in "..." also trips this, it's only a warning.
    if (own('[data-testid="tweet-text-show-more-link"]').length || /(?:…|\.\.\.)$/.test(text?.textContent.trim() || '')) {
      warnings.add('A quoted post may be cut off. Open it and copy it on its own for the full text.');
    }
    const media = own('img, [data-testid="videoPlayer"]').map(x => (x.tagName === 'IMG' ? renderImage(x) : render(x).trim())).filter(Boolean).join('\n\n');
    if (depth === 4 && quotes.length) warnings.add('Quotes are limited to four levels. Open a quoted post to copy deeper quotes.');
    const nested = depth < 4 ? quotes.map(quote => embedded(quote, depth + 1).trim()).join('\n\n') : '';
    const handle = attribution.match(/@(\w{1,15})/)?.[1];
    return cite(attribution, statusLink || permalink || (handle ? `https://x.com/${handle}` : ''), [content, media, nested].filter(Boolean).join('\n\n'));
  }
  // A Markdown blockquote: linked byline, then the body.
  function cite(label, href, body) {
    const quote = [href ? `[${escape(label)}](${destination(href)})` : escape(label), body].filter(Boolean).join('\n\n');
    return quote.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n') + '\n\n';
  }
  function render(node) {
    if (node.nodeType === 3) {
      // Post text is white-space: pre-wrap on X; its line breaks are content.
      if (node.parentElement?.closest('[data-testid="tweetText"]')) return escape(node.nodeValue.replace(/[\t ]+/g, ' '));
      if (!node.nodeValue.trim() && /[\r\n]/.test(node.nodeValue)) return '';
      return escape(node.nodeValue.replace(/[\t\r\n ]+/g, ' '));
    }
    if (node.nodeType !== 1) return '';
    const el = node;
    const tag = el.tagName;
    const id = el.getAttribute('data-testid');
    if (el === titleEl || el === authorMeta || id === 'tweet-text-show-more-link' || /^(SCRIPT|STYLE|NOSCRIPT|SVG|BUTTON|INPUT|TEXTAREA|FORM|NAV|IFRAME)$/.test(tag) ||
      el.matches('[hidden], [aria-hidden="true"]') || el.style.display === 'none') return '';
    if (el.matches('[role="button"]') && !el.matches('[data-testid="tweetPhoto"], [data-testid="simpleTweet"], [data-testid="videoPlayer"], [data-testid="card.wrapper"], [data-testid="cardPoll"]') &&
      !el.querySelector('img, video, [data-testid="simpleTweet"], [data-testid="videoPlayer"]')) return '';
    if (id === 'tweetText') return block(children(el).replace(/[\t ]+\n/g, '\n'));
    if (id === 'cardPoll') return block(rows(el).filter(Boolean).map(row => `- ${escape(row)}`).join('\n'));
    if (id === 'card.wrapper') {
      const href = [...el.querySelectorAll('a[href]')].map(a => url(a.getAttribute('href'))).find(Boolean);
      const label = escape(leaves(el).join(' · ')) || (href && escape(href));
      return label ? block(href ? `[${label}](${destination(href)})` : label) : '';
    }
    if (id === 'simpleTweet' || (id === 'tweet' && el !== context)) return embedded(el);
    if (id === 'markdown-code-block' || el.classList.contains('x-article-code')) {
      const code = el.querySelector('pre code') || el.querySelector('pre');
      const language = code?.className.match(/language-([\w+-]+)/)?.[1] || el.querySelector('span')?.textContent.trim() || '';
      return code ? fenced(code.textContent, language) : block(children(el));
    }
    if (tag === 'PRE') return fenced(el.textContent, el.querySelector('code')?.className.match(/language-([\w+-]+)/)?.[1]);
    if (el.classList.contains('katex')) {
      const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
      return tex ? (el.querySelector('math[display="block"]') ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`) : escape(el.textContent);
    }
    if (id === 'videoPlayer' || tag === 'VIDEO') {
      warnings.add('Videos are kept as links. Nothing in them is transcribed.');
      const video = tag === 'VIDEO' ? el : el.querySelector('video');
      const raw = video?.getAttribute('src') || video?.querySelector('source')?.getAttribute('src');
      const href = (raw && url(raw)) || source;
      const poster = video?.getAttribute('poster') && url(video.getAttribute('poster'));
      return (poster ? block(`![Video](${destination(poster)})`) : '') + block(`[Watch video](${destination(href)})`);
    }
    if (tag === 'IMG') return /\/emoji\//.test(el.getAttribute('src') || '') ? renderImage(el) : block(renderImage(el));
    if (tag === 'BR') return '\n';
    if (tag === 'HR' || el.getAttribute('role') === 'separator') return '\n\n---\n\n';
    if (tag === 'UL' || tag === 'OL') return list(el);
    if (tag === 'TABLE') return table(el);
    const text = children(el);
    if (tag === 'FIGCAPTION') return block(text);
    if (id === 'tweetPhoto') return block(text);
    if (tag === 'A') {
      // Images retain their direct media URLs, not X's lightbox links.
      if (el.querySelector('img')) return text;
      const raw = el.getAttribute('href');
      const href = raw && url(raw);
      if (!href) return text;
      let expanded = href;
      if (new URL(href).hostname === 't.co') {
        const label = el.getAttribute('title') || el.textContent.trim();
        if (/^https?:\/\//.test(label) && !label.includes('…') && !label.includes('...')) expanded = url(label) || href;
      }
      return `[${text || escape(expanded)}](${destination(expanded)})`;
    }
    if (tag === 'CODE') return inlineCode(el.textContent);
    const wrap = (marker) => text.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, start, value, end) => value ? `${start}${marker}${value}${marker}${end}` : text);
    const bold = tag === 'STRONG' || tag === 'B' || /^(bold|[7-9]00)$/.test(el.style.fontWeight);
    // X now nests <i><em>: mark only the outermost, or "*" twice reads as bold.
    const italic = (tag === 'EM' || tag === 'I' || el.style.fontStyle === 'italic') && !el.parentElement?.closest('em, i');
    if (bold || italic) return wrap((bold ? '**' : '') + (italic ? '*' : ''));
    if (tag === 'S' || tag === 'DEL' || /line-through/.test(el.style.textDecoration)) return wrap('~~');
    if (/^H[1-6]$/.test(tag)) return block(`${'#'.repeat(Number(tag[1]))} ${text.trim()}`);
    if (tag === 'BLOCKQUOTE') return block(text.trim().split('\n').map(line => `> ${line}`).join('\n'));
    if (tag === 'P' || tag === 'FIGCAPTION' || tag === 'FIGURE' || el.getAttribute('data-block') === 'true' ||
      /(?:^|\s)(?:longform-unstyled(?:-narrow)?|public-DraftStyleDefault-block)(?:\s|$)/.test(el.className || '')) return block(text);
    return text;
  }
}
