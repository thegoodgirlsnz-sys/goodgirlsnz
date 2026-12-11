/* ============================================================
   GOOD GIRLS — netlify/edge-functions/blog.js
   Server-renders the blog so Google and AI crawlers receive the
   articles as real HTML (not "Loading articles…").

   Routes handled:
     /blog              listing page (reads published posts from Supabase)
     /blog/<slug>       single article page
     /blog.html         301 -> /blog
     /blog-post.html    301 -> /blog/<slug>   (old ?slug= links)
     /sitemap.xml       sitemap = static pages + every published article

   If Supabase cannot be reached, every route falls back to the
   normal static page (context.next()), which still works client-side.
   ============================================================ */

const SITE = 'https://goodgirlsnz.com';
// Public, read-only values (same as supabase-config.js). RLS only exposes published posts.
const SUPABASE_URL = 'https://zyxanoyfqrnnwhbvkusb.supabase.co';
const SUPABASE_KEY = 'sb_publishable_R5RbuljhZ0mnKhQBthMGUw_ijK0z7CM';

const STATIC_PAGES = ['/', '/about', '/services', '/meet-the-girls', '/faqs', '/contact', '/booking', '/blog'];
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

/* ---------------- helpers ---------------- */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function jsonLd(obj) {
  // "<" escaped so a title can never close the <script> tag
  return '<script type="application/ld+json">' +
    JSON.stringify(obj).replace(/</g, '\\u003c') + '</script>';
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-NZ', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Pacific/Auckland' });
}

function absUrl(u) {
  const s = String(u || '').trim();
  if (/^https:\/\//i.test(s)) return s;
  if (s.charAt(0) === '/') return SITE + s;
  return SITE + '/images/logo.jpg';
}

function plainText(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
}

function clip(text, max) {
  const t = String(text || '').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return cut.slice(0, cut.lastIndexOf(' ') > 60 ? cut.lastIndexOf(' ') : cut.length).replace(/[,;:.\-\s]+$/, '') + '…';
}

/* ---------------- Supabase (REST) ---------------- */

async function sbGet(query) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const res = await fetch(SUPABASE_URL + '/rest/v1/blog_posts?' + query, {
      headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY, Accept: 'application/json' },
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error('Supabase ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- HTML sanitiser (mirrors js/blog-common.js) ---------------- */

const ALLOWED_TAGS = new Set(['p', 'br', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 'span', 'ul', 'ol', 'li',
  'a', 'blockquote', 'div', 'figure', 'figcaption', 'img', 'iframe', 'video', 'source',
  'table', 'thead', 'tbody', 'tr', 'th', 'td']);
const VOID_TAGS = new Set(['br', 'img', 'source']);
const DROP_BLOCKS = /<(script|style|noscript|template|object|embed|form|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const DROP_SINGLE = /<\/?(script|style|noscript|template|object|embed|form|link|meta|base|svg|math)\b[^>]*>/gi;
const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function safeStyle(styleText) {
  const out = [];
  String(styleText || '').split(';').forEach(function (decl) {
    const i = decl.indexOf(':');
    if (i < 0) return;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (prop === 'text-align' && /^(left|center|right|justify)$/.test(val)) out.push(prop + ':' + val);
    else if (prop === 'font-size' && /^\d+(\.\d+)?(px|rem|em)$/.test(val)) out.push(prop + ':' + val);
    else if (prop === 'color' && /^#[0-9a-f]{3,8}$/i.test(val)) out.push(prop + ':' + val);
  });
  return out.join(';');
}

function decodeAttr(v) {
  return String(v == null ? '' : v)
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')   // control characters out
    .replace(/[\t\n\r]+/g, ' ')
    .trim();
}

function escAttr(v) {
  return String(v).replace(/&(?!#?\w+;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function safeUrl(url, httpsOnly, allowInternal) {
  const u = decodeAttr(url);
  if (/^https:\/\//i.test(u)) return u;
  if (allowInternal && /^\/(?!\/)/.test(u)) return u;
  if (!httpsOnly && /^(mailto:|tel:)/i.test(u)) return u;
  return null;
}

function cleanAttrs(tag, rawAttrs) {
  const out = [];
  const seen = {};
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(rawAttrs)) !== null) {
    const name = m[1].toLowerCase();
    if (seen[name]) continue;
    seen[name] = true;
    const val = m[2] != null ? m[2] : (m[3] != null ? m[3] : (m[4] != null ? m[4] : ''));
    if (name === 'class') {
      const cls = decodeAttr(val).split(/\s+/).filter(function (c) { return /^bm-[a-z0-9-]+$/.test(c); });
      if (cls.length) out.push('class="' + cls.join(' ') + '"');
    } else if (name === 'style') {
      const st = safeStyle(decodeAttr(val));
      if (st) out.push('style="' + escAttr(st) + '"');
    } else if (tag === 'a' && name === 'href') {
      const h = safeUrl(val, false, true);
      if (h) {
        out.push('href="' + escAttr(h) + '"');
        if (/^https:\/\//i.test(h)) out.push('target="_blank"');
        out.push('rel="noopener"');
      }
    } else if (tag === 'img' && name === 'src') {
      const s = safeUrl(val, true, false);
      if (s) out.push('src="' + escAttr(s) + '"');
    } else if (tag === 'img' && name === 'alt') {
      out.push('alt="' + escAttr(decodeAttr(val)) + '"');
    } else if ((tag === 'video' || tag === 'source') && name === 'src') {
      const s = safeUrl(val, true, false);
      if (s) out.push('src="' + escAttr(s) + '"');
    } else if (tag === 'source' && name === 'type') {
      out.push('type="' + escAttr(decodeAttr(val)) + '"');
    } else if (tag === 'video' && (name === 'controls' || name === 'playsinline')) {
      out.push(name);
    } else if (tag === 'iframe' && name === 'src') {
      const s = decodeAttr(val);
      if (/^https:\/\/(www\.youtube-nocookie\.com\/embed\/|player\.vimeo\.com\/video\/)[A-Za-z0-9_\-?=&]*$/.test(s)) out.push('src="' + escAttr(s) + '"');
    } else if (tag === 'iframe' && name === 'allowfullscreen') {
      out.push('allowfullscreen');
    }
  }
  if (tag === 'iframe') {
    if (!/\ssrc="/.test(' ' + out.join(' '))) return null;
    out.push('loading="lazy"', 'allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"');
  }
  if ((tag === 'img') && !/^src=/.test(out.filter(function (a) { return /^src=/.test(a); })[0] || '')) return null;
  return out;
}

function sanitize(html) {
  let s = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(DROP_BLOCKS, '').replace(DROP_SINGLE, '');
  let out = '';
  let last = 0;
  let m;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(s)) !== null) {
    out += s.slice(last, m.index).replace(/</g, '&lt;');
    last = m.index + m[0].length;
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) continue;           // unwrap: drop tag, keep inner content
    if (closing) { if (!VOID_TAGS.has(tag)) out += '</' + tag + '>'; continue; }
    const attrs = cleanAttrs(tag, m[3] || '');
    if (attrs === null) { continue; }
    out += '<' + tag + (attrs.length ? ' ' + attrs.join(' ') : '') + '>';
  }
  out += s.slice(last).replace(/</g, '&lt;');
  return out;
}

/* ---------------- page rendering ---------------- */

function setHead(html, o) {
  const title = esc(o.title);
  const desc = esc(o.description);
  let h = html;
  h = h.replace(/<title>[\s\S]*?<\/title>/i, '<title>' + title + '</title>');
  h = h.replace(/<meta name="description"[^>]*>/i, '<meta name="description" content="' + desc + '" />');
  h = h.replace(/<meta property="og:title"[^>]*>/i, '<meta property="og:title" content="' + title + '" />');
  h = h.replace(/<meta property="og:description"[^>]*>/i, '<meta property="og:description" content="' + desc + '" />');
  h = h.replace(/<meta property="og:type"[^>]*>/i, '<meta property="og:type" content="' + o.ogType + '" />');
  h = h.replace(/<meta property="og:url"[^>]*>/i, '<meta property="og:url" content="' + esc(o.canonical) + '" />');
  h = h.replace(/<meta property="og:image"[^>]*>/i, '<meta property="og:image" content="' + esc(o.image) + '" />');
  const extra =
    '<link rel="canonical" href="' + esc(o.canonical) + '" />\n  ' +
    '<meta name="twitter:card" content="summary_large_image" />\n  ' +
    '<meta name="twitter:title" content="' + title + '" />\n  ' +
    '<meta name="twitter:description" content="' + desc + '" />\n  ' +
    '<meta name="twitter:image" content="' + esc(o.image) + '" />\n  ' +
    (o.noindex ? '<meta name="robots" content="noindex, follow" />\n  ' : '') +
    (o.jsonld || '');
  h = h.replace(/<meta name="robots"[^>]*>\s*/gi, '');
  h = h.replace(/<link rel="canonical"[^>]*>\s*/gi, '').replace(/<meta name="twitter:[^"]*"[^>]*>\s*/gi, '');
  h = h.replace(/<head>/i, '<head>\n  ' + extra);
  return h;
}

function renderListing(template, posts) {
  const cards = posts.map(function (p) {
    const img = p.cover_url
      ? '<div class="blog-card-img"><img src="' + esc(p.cover_url) + '" alt="' + esc(p.title) + '" loading="lazy" /></div>'
      : '';
    return '<a class="blog-card" href="/blog/' + encodeURIComponent(p.slug) + '">' + img +
      '<div class="blog-card-body">' +
      '<span class="blog-date">' + esc(formatDate(p.published_at)) + '</span>' +
      '<h2>' + esc(p.title) + '</h2>' +
      (p.excerpt ? '<p>' + esc(p.excerpt) + '</p>' : '') +
      '<span class="blog-more">Read article &rarr;</span></div></a>';
  }).join('');

  let h = template;
  h = h.replace(/<div id="blogLoading"[^>]*>[\s\S]*?<\/div>/, '');
  h = h.replace('<div id="blogGrid" class="blog-grid"></div>', '<div id="blogGrid" class="blog-grid" data-ssr="1">' + cards + '</div>');
  if (!posts.length) h = h.replace('id="blogEmpty" class="blog-empty" hidden>', 'id="blogEmpty" class="blog-empty">');

  const ld = jsonLd({
    '@context': 'https://schema.org', '@type': 'CollectionPage',
    name: 'Good Girls Journal', url: SITE + '/blog',
    description: 'Guides, etiquette and what-to-expect articles from the Good Girls studio in West Auckland.',
    isPartOf: { '@type': 'WebSite', name: 'Good Girls', url: SITE + '/' },
    hasPart: posts.slice(0, 50).map(function (p) {
      return { '@type': 'BlogPosting', headline: p.title, url: SITE + '/blog/' + p.slug, datePublished: p.published_at || undefined };
    })
  });
  return setHead(h, {
    title: 'Massage Journal: Guides & Notes | Good Girls',
    description: 'Guides, etiquette and what-to-expect articles from the Good Girls studio in West Auckland.',
    canonical: SITE + '/blog', ogType: 'website', image: SITE + '/images/logo.jpg', jsonld: ld
  });
}

function renderArticle(template, p) {
  const body = sanitize(p.body_html);
  const desc = clip(p.excerpt || plainText(body), 158);
  const image = absUrl(p.cover_url);
  const canonical = SITE + '/blog/' + p.slug;

  let h = template;
  h = h.replace(/<div id="loading"[^>]*>[\s\S]*?<\/div>/, '');
  h = h.replace('<article id="article" class="article" hidden>', '<article id="article" class="article" data-ssr="1">');
  h = h.replace('<h1 id="title"></h1>', '<h1 id="title">' + esc(p.title) + '</h1>');
  h = h.replace('<p id="meta" class="article-meta"></p>', '<p id="meta" class="article-meta">' + esc(formatDate(p.published_at)) + '</p>');
  if (p.cover_url) {
    h = h.replace('<div id="coverWrap" class="article-cover" hidden><img id="cover" alt="" /></div>',
      '<div id="coverWrap" class="article-cover"><img id="cover" src="' + esc(p.cover_url) + '" alt="' + esc(p.title) + '" /></div>');
  }
  h = h.replace('<div id="body" class="article-body"></div>', function () { return '<div id="body" class="article-body">' + body + '</div>'; });
  h = h.replace(/href="blog\.html"/g, 'href="/blog"');

  const ld = jsonLd({
    '@context': 'https://schema.org', '@type': 'BlogPosting',
    headline: p.title, description: desc, image: [image],
    datePublished: p.published_at || undefined, dateModified: p.updated_at || p.published_at || undefined,
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
    author: { '@type': 'Organization', name: 'Good Girls', url: SITE + '/' },
    publisher: { '@type': 'Organization', name: 'Good Girls', url: SITE + '/', logo: { '@type': 'ImageObject', url: SITE + '/images/logo.jpg' } }
  });
  return setHead(h, {
    title: p.title + ' | Good Girls', description: desc, canonical: canonical,
    ogType: 'article', image: image, jsonld: ld
  });
}

function renderNotFound(template) {
  let h = template.replace(/<div id="loading"[^>]*>[\s\S]*?<\/div>/, '');
  h = h.replace('id="notFound" class="blog-empty" hidden>', 'id="notFound" class="blog-empty">');
  h = h.replace(/href="blog\.html"/g, 'href="/blog"');
  return setHead(h, {
    title: 'Article not found | Good Girls', description: 'This article could not be found.',
    canonical: SITE + '/blog', ogType: 'website', image: SITE + '/images/logo.jpg', noindex: true
  });
}

function renderSitemap(posts) {
  const urls = STATIC_PAGES.map(function (p) {
    return '  <url><loc>' + SITE + (p === '/' ? '/' : p) + '</loc></url>';
  }).concat(posts.map(function (p) {
    const last = (p.updated_at || p.published_at || '').slice(0, 10);
    return '  <url><loc>' + esc(SITE + '/blog/' + p.slug) + '</loc>' + (last ? '<lastmod>' + last + '</lastmod>' : '') + '</url>';
  }));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.join('\n') + '\n</urlset>\n';
}

/* ---------------- handler ---------------- */

async function loadTemplate(url, file) {
  const res = await fetch(new URL(file, url), { headers: { 'x-gg-template': '1' }, redirect: 'follow' });
  if (!res.ok) throw new Error('template ' + file + ' ' + res.status);
  return res.text();
}

const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate' };

export default async function handler(request, context) {
  if (request.headers.get('x-gg-template')) return context.next();   // internal template fetch: serve the static file
  if (request.method !== 'GET' && request.method !== 'HEAD') return context.next();

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  try {
    if (path === '/blog.html') return Response.redirect(SITE + '/blog', 301);

    if (path === '/blog-post.html') {
      const slug = (url.searchParams.get('slug') || '').toLowerCase();
      if (!slug) return context.next();                       // bare template (e.g. rewrite fallback)
      return Response.redirect(SITE + (SLUG_RE.test(slug) ? '/blog/' + slug : '/blog'), 301);
    }

    if (path === '/sitemap.xml') {
      const posts = await sbGet('select=slug,published_at,updated_at&status=eq.published&order=published_at.desc');
      return new Response(renderSitemap(posts), {
        headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate' }
      });
    }

    if (path === '/blog') {
      const results = await Promise.all([
        loadTemplate(url, '/blog.html'),
        sbGet('select=slug,title,excerpt,cover_url,published_at&status=eq.published&order=published_at.desc')
      ]);
      return new Response(renderListing(results[0], results[1]), { headers: HTML_HEADERS });
    }

    if (path.indexOf('/blog/') === 0) {
      const slug = decodeURIComponent(path.slice(6)).toLowerCase();
      if (!SLUG_RE.test(slug)) return new Response(renderNotFound(await loadTemplate(url, '/blog-post.html')), { status: 404, headers: HTML_HEADERS });
      const results = await Promise.all([
        loadTemplate(url, '/blog-post.html'),
        sbGet('select=slug,title,excerpt,cover_url,body_html,published_at,updated_at&status=eq.published&slug=eq.' + encodeURIComponent(slug) + '&limit=1')
      ]);
      if (!results[1].length) return new Response(renderNotFound(results[0]), { status: 404, headers: HTML_HEADERS });
      return new Response(renderArticle(results[0], results[1][0]), { headers: HTML_HEADERS });
    }
  } catch (err) {
    console.log('[blog edge] falling back to static page:', err && err.message);
  }
  return context.next();
}

export const config = { path: ['/blog', '/blog.html', '/blog/*', '/blog-post.html', '/sitemap.xml'] };

// exported for tests
export { sanitize, renderArticle, renderListing, renderSitemap };
