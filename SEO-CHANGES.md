# SEO changes (Dec 2026)

## What changed
| File | Change |
| --- | --- |
| `netlify/edge-functions/blog.js` (new) | Server-renders `/blog` and `/blog/<slug>` from Supabase so Google and AI tools get real HTML. Also serves a live `/sitemap.xml` that includes every published article. Falls back to the old client-side pages if Supabase is unreachable. |
| `netlify.toml` | `/services.html` and `/section.html` now 301 to `/services`. Safety-net rewrite `/blog/*` to `blog-post.html`. |
| `js/blog-public.js` | Skips client rendering on server-rendered pages. Reads the slug from `/blog/<slug>` as well as `?slug=`. Cards link to `/blog/<slug>`. |
| `js/blog-common.js` + `css/blog.css` | Article sanitiser now allows tables and site-internal links (`/services`). Table styling added. |
| `blog-post.html` | `<base href="/">` (so CSS/JS load at `/blog/<slug>`) and `noindex` on the bare template. |
| All public pages | New unique title and meta description, one canonical URL, matching og:url, absolute og:image, Twitter tags. The "West Auckland's First" claim is removed from titles. Internal links use clean URLs (`/about`, `/services`, ...). |
| `index.html` | Corrected business schema (see "Check these"), plus a short static intro with the keywords, location, price and who it is for. |
| `services.html` | `Service` schema with prices for both experiences. |
| `faqs.html` | `FAQPage` schema built from the 7 questions on the page. |
| `missy-availability.html`, `service-detail.html` | `noindex` (duplicate / template pages). |
| `sitemap.xml` | Static fallback with clean URLs and no invented dates. |
| `supabase-blog-articles.sql` (new) | 8 article drafts. Run once in Supabase SQL Editor. |

## Deploy
1. Deploy from Git or with `netlify deploy --prod` (edge functions need a Git or CLI deploy).
2. Supabase > SQL Editor > run `supabase-blog-articles.sql`. The 8 articles arrive as drafts.
3. Open each in the admin blog editor, complete every `[FILL IN ...]` marker, then publish.
4. Check: `https://goodgirlsnz.com/blog`, one article, and `/sitemap.xml`. View source: the article text must be in the HTML.
5. Search Console and Bing Webmaster Tools: submit `https://goodgirlsnz.com/sitemap.xml`.

## Check these before going live
- **Phone number:** the old schema had `+6421884475`. The site footer and the new schema use `021 113 4233`. Confirm which is right.
- **Text is edited in the CMS (`data-cms`).** The static tags and the new homepage intro hold the current prices ($140, $420, 30-120 minutes). If you change prices in the CMS, update `index.html`, `services.html` (schema) and the meta descriptions too.
- **Homepage H1** is CMS-controlled (`home.t003`, "Slow down. Switch off. Feel everything."). To put the keywords in the H1, change it in the admin editor.
- **"West Auckland's First"** still appears in the page body or footer if it is in the CMS. Remove it or keep proof.
- **Booking link `?service=training`:** left as is, because `js/loader.js` depends on that value.
- **`og:image`** uses the square logo. A 1200x630 branded image at `/images/og-share.jpg` would look better when shared.
- **Wording tension:** the site says "sensual, not sexual" and also "extras may be available". Pick one clear policy and use it on every page and in articles 1 and 6.
- Have an NZ lawyer check the privacy, boundary and advertising wording.
