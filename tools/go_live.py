#!/usr/bin/env python3
"""Verify the site with Google Search Console, put it on its own domain and switch on Google AdSense.

    python3 tools/go_live.py --google-verify CODE                          # prove to Search Console the site is yours
    python3 tools/go_live.py --domain example.com                          # move to the domain
    python3 tools/go_live.py --adsense ca-pub-1234567890123456             # switch ads on
    python3 tools/go_live.py --slot NAME=1234567890                         # one ad unit per ad space
    python3 tools/go_live.py --domain example.com --adsense ca-pub-...      # all at once

--google-verify  puts Google's verification tag on the home page. Paste the code or the whole tag Search Console shows
           under "HTML tag".
--domain   writes the CNAME file GitHub Pages reads, and replaces the current address (taken from the
           Sitemap line of robots.txt) in canonical links, Open Graph tags, the sitemap, robots.txt and the
           page builders in tools/, so a rebuild keeps the new address.
--adsense  writes ads.txt, puts the publisher ID in the ads loader, and adds the
           <meta name="google-adsense-account"> tag AdSense checks for on the home page.
--slot     sets the ad unit ID (AdSense > Ads > By ad unit > Display ads) for one named ad space.
           NAME is the space's data-ad-slot / data-slot value, or "default" for every space without its own.
           With no unit IDs at all, the spaces stay hidden and Auto ads (switched on in AdSense) place the ads.

Every step can be run again: it replaces what an earlier run wrote.
"""
import argparse
import os
import re
import subprocess
import sys

# --- per-site settings -------------------------------------------------------------------------------
SITE_DIR = '.'                      # folder GitHub Pages publishes, relative to the repo root
ADS_JS = 'js/analytics.js'          # file (inside SITE_DIR) that holds ADSENSE_CLIENT and AD_SLOTS
ABS_PATH_FILES = ['404.html']       # pages (inside SITE_DIR) with root-relative links like /name/...
AFTER = lambda: subprocess.run([sys.executable, os.path.join(REPO, 'tools', 'site.py')], check=True)  # ads wording, sitemap
# -------------------------------------------------------------------------------------------------------

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(REPO, SITE_DIR)
TEXT = ('.html', '.xml', '.txt', '.js', '.mjs', '.cjs', '.py', '.json', '.webmanifest')
SKIP_DIRS = {'.git', 'node_modules', 'vendor', 'cache', 'data', 'fonts', 'assets', 'img'}


def read(p):
    with open(p, encoding='utf-8') as f:
        return f.read()


def write(p, text):
    with open(p, 'w', encoding='utf-8') as f:
        f.write(text)
    print('updated', os.path.relpath(p, REPO))


def current_url():
    m = re.search(r'^Sitemap:\s*(https://\S+?/)[^/\s]*sitemap\.xml\s*$', read(os.path.join(SITE, 'robots.txt')), re.M)
    if not m:
        sys.exit('robots.txt has no Sitemap line, so the current address is unknown')
    return m.group(1)


def text_files():
    for base in {SITE, os.path.join(REPO, 'tools')}:
        for d, dirs, files in os.walk(base):
            dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
            for name in files:
                if name.endswith(TEXT) and name != 'go_live.py':
                    yield os.path.join(d, name)


def set_domain(domain):
    domain = domain.strip().lower().removeprefix('https://').removeprefix('http://').strip('/')
    if not re.fullmatch(r'(?:[a-z0-9-]+\.)+[a-z]{2,}', domain):
        sys.exit(f'not a domain name: {domain}')
    old, new = current_url(), f'https://{domain}/'
    write(os.path.join(SITE, 'CNAME'), domain + '\n')
    if old == new:
        print('address already', new)
        return
    old_path = re.sub(r'^https://[^/]+', '', old)           # e.g. /movi/
    for p in text_files():
        text = read(p)
        out = text.replace(old, new)
        if p.endswith('.html'):   # the address written out as text, e.g. "at ngcoding10.github.io/name"
            out = re.sub(r'(?<![/\w.-])' + re.escape(old[8:-1]) + r'(?![\w-])', domain, out)
        if os.path.relpath(p, SITE) in ABS_PATH_FILES and old_path != '/':
            out = re.sub(r'(["\'(=])' + re.escape(old_path), r'\1/', out)
        if out != text:
            write(p, out)
    print(f'address moved from {old} to {new}')


def set_verification(code):
    """Put Google's <meta name="google-site-verification"> on the home page, where Search Console looks for it."""
    m = re.search(r'content=["\']([^"\']+)["\']', code)
    code = (m[1] if m else code).strip().removeprefix('google-site-verification=')
    if not re.fullmatch(r'[\w-]{20,100}', code, re.ASCII):
        sys.exit(f'that does not look like a Search Console code (about 43 letters, digits, - and _): {code}')
    home = os.path.join(SITE, 'index.html')
    text = read(home)
    out = re.sub(r'[ \t]*<meta name="google-site-verification" content="[^"]*">\n', '', text)
    out, n = re.subn(r'(\n(\s*)<meta name="viewport"[^>]*>\n)',
                     lambda m: f'{m[1]}{m[2]}<meta name="google-site-verification" content="{code}">\n', out, count=1)
    if not n:
        sys.exit('could not find the viewport tag in index.html to put the Search Console tag after')
    if out != text:
        write(home, out)


def set_adsense(pub):
    if not re.fullmatch(r'ca-pub-\d{10,20}', pub):
        sys.exit(f'publisher ID should look like ca-pub-1234567890123456, not {pub}')
    write(os.path.join(SITE, 'ads.txt'), f'google.com, {pub[3:]}, DIRECT, f08c47fec0942fa0\n')
    js = os.path.join(SITE, ADS_JS)
    text = read(js)
    out = re.sub(r"var ADSENSE_CLIENT = '[^']*';", f"var ADSENSE_CLIENT = '{pub}';", text)
    if out == text and pub not in text:
        sys.exit(f'{ADS_JS} has no ADSENSE_CLIENT line')
    if out != text:
        write(js, out)
    home = os.path.join(SITE, 'index.html')
    text = read(home)
    tag = f'<meta name="google-adsense-account" content="{pub}">'
    if 'name="google-adsense-account"' in text:
        out = re.sub(r'<meta name="google-adsense-account" content="[^"]*">', tag, text)
    else:
        out = re.sub(r'(\n(\s*)<meta name="viewport"[^>]*>)', lambda m: m.group(1) + '\n' + m.group(2) + tag, text, count=1)
    if out == text and tag not in text:
        sys.exit('could not find the viewport tag in index.html to put the AdSense tag after')
    if out != text:
        write(home, out)


def set_slots(pairs):
    js = os.path.join(SITE, ADS_JS)
    text = read(js)
    m = re.search(r'var AD_SLOTS = \{([^}]*)\};', text)
    if not m:
        sys.exit(f'{ADS_JS} has no AD_SLOTS line')
    slots = dict(re.findall(r"'([\w-]+)': '(\d+)'", m.group(1)))
    for pair in pairs:
        name, _, unit = pair.partition('=')
        if not re.fullmatch(r'[\w-]+', name) or not re.fullmatch(r'\d{6,}', unit):
            sys.exit(f'--slot wants NAME=ADUNITID, for example default=1234567890, not {pair}')
        slots[name] = unit
    body = ', '.join(f"'{k}': '{v}'" for k, v in slots.items())
    write(js, text[:m.start()] + f'var AD_SLOTS = {{{body}}};' + text[m.end():])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--google-verify', metavar='CODE')
    ap.add_argument('--domain')
    ap.add_argument('--adsense')
    ap.add_argument('--slot', action='append', default=[])
    a = ap.parse_args()
    if not (a.google_verify or a.domain or a.adsense or a.slot):
        ap.print_help()
        return 2
    if a.google_verify:
        set_verification(a.google_verify)
    if a.domain:
        set_domain(a.domain)
    if a.adsense:
        set_adsense(a.adsense)
    if a.slot:
        set_slots(a.slot)
    if AFTER:
        AFTER()
    return 0


if __name__ == '__main__':
    sys.exit(main())
