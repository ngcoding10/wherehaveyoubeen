#!/usr/bin/env python3
"""Checks every page without a browser: run it after building the pages and before pushing.

    python3 tools/check_site.py

Looks for broken links and missing files, missing or repeated titles and descriptions, thin pages, pages without the
menu, pages missing from the sitemap, raw data names, and ad wording that doesn't match whether ads are on.
"""
import collections, html, importlib.util, os, re, sys
from urllib.parse import unquote, urljoin, urlparse

# Python has a module called site too, so ours is loaded by its path
spec = importlib.util.spec_from_file_location('whyb_site', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'site.py'))
S = importlib.util.module_from_spec(spec); spec.loader.exec_module(S)

BASE = S.load_config()['base_url']
MIN_WORDS = {'country/': 500, 'wonders/': 450, 'guides/': 400}
MENU = ['country/', 'wonders/', 'guides/', 'about.html', 'contact.html', 'privacy.html', 'terms.html']
problems, titles, descs = [], collections.defaultdict(list), collections.defaultdict(list)
sitemap = set(re.findall(r'<loc>([^<]+)</loc>', open(os.path.join(S.ROOT, 'sitemap.xml'), encoding='utf-8').read()))
ads_on = bool(re.search(r"var ADSENSE_CLIENT = 'ca-pub-\d+'", open(os.path.join(S.ROOT, 'js/analytics.js'), encoding='utf-8').read()))


def bad(page, what):
    problems.append(f'{page}: {what}')


def target(url):
    """The file a link on this site leads to."""
    path = unquote(urlparse(url).path)[len(urlparse(BASE).path):]
    return os.path.join(S.ROOT, path, 'index.html') if path == '' or path.endswith('/') else os.path.join(S.ROOT, path)


pages = 0
for path in S.html_files():
    page = os.path.relpath(path, S.ROOT).replace(os.sep, '/')
    pages += 1
    raw = open(path, encoding='utf-8').read()
    url = BASE + re.sub(r'index\.html$', '', page)
    head = lambda pat: (re.search(pat, raw) or [None, None])[1]
    title, desc, canon = head(r'<title>([^<]*)</title>'), head(r'<meta name="description" content="([^"]*)"'), head(r'<link rel="canonical" href="([^"]+)"')
    noindex = 'name="robots" content="noindex' in raw
    if not title: bad(page, 'no title')
    elif len(html.unescape(title)) > 75: bad(page, f'title is {len(html.unescape(title))} characters')
    if not noindex:
        titles[title].append(page)
        if not desc: bad(page, 'no description')
        else:
            descs[desc].append(page)
            if not 70 <= len(html.unescape(desc)) <= 160: bad(page, f'description is {len(html.unescape(desc))} characters')
        if canon != url: bad(page, f'canonical is {canon}')
        if url not in sitemap: bad(page, 'not in sitemap.xml')
    if len(re.findall(r'<h1[ >]', raw)) != 1: bad(page, 'needs exactly one h1')
    main = re.search(r'<main.*?</main>', raw, re.S)
    text = html.unescape(re.sub(r'<[^>]+>', ' ', re.sub(r'<(script|style|svg).*?</\1>', ' ', main[0] if main else '', flags=re.S)))
    for prefix, least in MIN_WORDS.items():
        if page.startswith(prefix) and page != 'guides/index.html' and len(text.split()) < least: bad(page, f'only {len(text.split())} words')
    for word in ('Dem. Rep.', ' PDR', 'undefined', 'NaN', 'null ', 'Lorem', 'TODO', 'coming soon', 'none yet'):
        if word in text: bad(page, f'text contains "{word.strip()}"')
    for m in re.finditer(r'<[^>]*\bdata-ads-(on|off)( hidden)?', raw):
        if bool(m[2]) == ((m[1] == 'on') == ads_on): bad(page, 'ad wording does not match the ads setting: run tools/site.py')
    links = set()
    for tag, attr, ref in re.findall(r'<(\w+)[^>]*?\s(href|src)="([^"]+)"', raw):
        ref = html.unescape(ref)
        if ref.startswith(('mailto:', 'data:', '#')): continue
        full = urljoin(url, ref)
        if not full.startswith(BASE): continue
        links.add(full.split('#')[0].split('?')[0])
        f = target(full)
        if not os.path.isfile(f): bad(page, f'broken link: {ref}'); continue
        frag = urlparse(full).fragment
        if tag == 'a' and frag and f.endswith('.html') and f'id="{frag}"' not in open(f, encoding='utf-8').read(): bad(page, f'nothing called #{frag} on the page {ref} links to')
    for m in MENU:
        if BASE + m not in links: bad(page, f'no link to {m}')

for kind, seen in (('title', titles), ('description', descs)):
    for text, where in seen.items():
        if len(where) > 1: problems.append(f'same {kind} on {", ".join(where)}')
for u in sitemap:
    if not os.path.isfile(target(u)): problems.append(f'sitemap.xml lists a page that does not exist: {u}')

print('\n'.join(problems) or 'No problems found.')
print(f'{pages} pages checked, {len(sitemap)} in the sitemap, {len(problems)} problems')
sys.exit(1 if problems else 0)
