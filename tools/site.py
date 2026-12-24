#!/usr/bin/env python3
"""Site-wide settings in one place: base URL, contact email, sitemap and robots.txt.

    python3 tools/site.py            # apply tools/site.json to every page and rebuild sitemap.xml + robots.txt
    python3 tools/site.py --check    # only report what would change (exit 1 if anything is out of date)

tools/site.json
  base_url       The site's public URL, ending in "/". Change it here when the site moves to its own domain;
                 every canonical / og:url / og:image / twitter:image URL, robots.txt, sitemap.xml and the
                 absolute paths in 404.html are rewritten to match.
  contact_email  The contact address, filled into every <a data-contact-email> link. Leave it "" until
                 there is one: the pages then hide everything marked data-email-only and show the
                 data-email-missing text instead (GitHub issues, the in-app export and delete). Once it
                 is set, running this script shows the email sentences and hides the fallbacks.
  Ads wording    is not a setting here: text marked data-ads-on shows only when js/analytics.js has an AdSense publisher ID,
                 and text marked data-ads-off only while it has none. tools/go_live.py --adsense runs this for you.
  extra_urls     Optional extra URLs (relative to base_url) to list in the sitemap.

Adding pages (e.g. one page per country): write the .html file anywhere in the repo with a
<link rel="canonical" href="..."> tag, then run this script. Every HTML page with a canonical link is
listed in sitemap.xml automatically; pages with <meta name="robots" content="noindex"> (like 404.html),
and anything under tests/, tools/, vendor/, node_modules/ or raw/, are left out. Generators can also
import this file and call build() after writing their pages.
"""
import html, json, os, re, subprocess, sys
from datetime import datetime, timezone
from urllib.parse import urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG = os.path.join(ROOT, 'tools', 'site.json')
SKIP_DIRS = {'.git', 'tests', 'tools', 'vendor', 'node_modules', 'raw', 'data', 'fonts'}
CANON_RE = re.compile(r'<link\s+rel="canonical"\s+href="([^"]+)"', re.I)
NOINDEX_RE = re.compile(r'<meta\s+name="robots"\s+content="[^"]*noindex', re.I)
EMAIL_RE = re.compile(r'<a data-contact-email href="mailto:[^"]*">[^<]*</a>')
SHOW_RE = re.compile(r'\b(data-(?:email-(?:only|missing)|ads-(?:on|off)))(?: hidden)?')


def load_config():
    with open(CONFIG) as f:
        cfg = json.load(f)
    if not cfg['base_url'].endswith('/'):
        cfg['base_url'] += '/'
    return cfg


def html_files():
    for d, dirs, files in os.walk(ROOT):
        dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS and not x.startswith('.'))
        for f in sorted(files):
            if f.endswith('.html'):
                yield os.path.join(d, f)


def current_base():
    """The base URL the pages use now (from index.html's canonical link)."""
    with open(os.path.join(ROOT, 'index.html')) as f:
        m = CANON_RE.search(f.read())
    return m.group(1) if m else None


def lastmod(path):
    try:
        out = subprocess.run(['git', 'log', '-1', '--format=%cI', '--', path], cwd=ROOT, capture_output=True, text=True).stdout.strip()
        if out:
            return out[:10]
    except OSError:
        pass
    return datetime.fromtimestamp(os.path.getmtime(path), timezone.utc).strftime('%Y-%m-%d')


def build(check=False):
    cfg = load_config()
    base, old = cfg['base_url'], current_base() or cfg['base_url']
    old_path, new_path = urlparse(old).path, urlparse(base).path
    email = html.escape(cfg.get('contact_email', '').strip())
    has_email = '@' in email
    link = f'<a data-contact-email href="mailto:{email}">{email}</a>' if has_email else '<a data-contact-email href="mailto:"></a>'
    with open(os.path.join(ROOT, 'js', 'analytics.js')) as f:
        ads = bool(re.search(r"var ADSENSE_CLIENT = 'ca-pub-\d+'", f.read()))
    shown = {'data-email-only': has_email, 'data-email-missing': not has_email, 'data-ads-on': ads, 'data-ads-off': not ads}
    changed = []

    def write(path, text):
        with open(path) as f:
            if f.read() == text:
                return
        changed.append(os.path.relpath(path, ROOT))
        if not check:
            with open(path, 'w') as f:
                f.write(text)

    pages = []
    for path in html_files():
        with open(path) as f:
            text = f.read()
        new = text.replace(old, base)
        if os.path.basename(path) == '404.html' and old_path != new_path:
            # 404.html is served at any URL, so it uses absolute paths
            new = re.sub(r'((?:href|src)=")' + re.escape(old_path), r'\1' + new_path, new)
        new = EMAIL_RE.sub(lambda m: link, new)
        # data-email-only shows only when there is an email, data-email-missing only when there isn't; the same for ads
        new = SHOW_RE.sub(lambda m: m.group(1) + ('' if shown[m.group(1)] else ' hidden'), new)
        write(path, new)
        m = CANON_RE.search(new)
        if m and not NOINDEX_RE.search(new) and m.group(1).startswith(base):
            pages.append((m.group(1), lastmod(path)))

    urls = sorted(set(pages) | {(base + u.lstrip('/'), None) for u in cfg.get('extra_urls', [])},
                  key=lambda p: (p[0] != base, p[0]))
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for loc, mod in urls:
        lines.append(f'  <url><loc>{loc}</loc>' + (f'<lastmod>{mod}</lastmod>' if mod else '') + '</url>')
    lines.append('</urlset>')
    write(os.path.join(ROOT, 'sitemap.xml'), '\n'.join(lines) + '\n')
    write(os.path.join(ROOT, 'robots.txt'), f'User-agent: *\nAllow: /\n\nSitemap: {base}sitemap.xml\n')

    print(('Out of date: ' if check else 'Updated: ') + (', '.join(changed) or 'nothing'))
    print(f'{len(urls)} URLs in sitemap.xml')
    return changed


if __name__ == '__main__':
    sys.exit(1 if build(check='--check' in sys.argv) and '--check' in sys.argv else 0)
