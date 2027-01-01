"""
Download reference photos from Wikimedia Commons into refs/<building>/ with a
sources.json per folder (author, license, original page) for attribution.

    python3 scripts/fetch_refs.py
"""
import json, os, re, sys, time, urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = 'bu-campus-refs/0.1 (three.js hobby project)'
API = 'https://commons.wikimedia.org/w/api.php'

CATEGORIES = {
    'marsh_chapel': ['Category:Marsh Chapel (Boston University)'],
    'cas': ['Category:Boston University College of Arts and Sciences building'],
    'mugar': ['Category:Mugar Memorial Library'],
    'law_tower': ['Category:Law Tower'],
    'cds': ['Category:Boston University Center for Computing and Data Sciences'],
    'warren_towers': ['Category:Warren Towers'],
}
MAX_PER = 14


def get(params):
    url = API + '?' + urllib.parse.urlencode({**params, 'format': 'json'})
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def members(cat, depth=1):
    out = []
    data = get({'action': 'query', 'list': 'categorymembers', 'cmtitle': cat, 'cmlimit': 200, 'cmtype': 'file|subcat'})
    for m in data['query']['categorymembers']:
        if m['ns'] == 6:
            out.append(m['title'])
        elif m['ns'] == 14 and depth > 0 and not re.search(r'alumni|people|faculty|construction', m['title'], re.I):
            out += members(m['title'], depth - 1)
    return out


def info(titles):
    res = {}
    for i in range(0, len(titles), 40):
        data = get({'action': 'query', 'titles': '|'.join(titles[i:i + 40]), 'prop': 'imageinfo',
                    'iiprop': 'url|extmetadata|size|mime', 'iiurlwidth': 1600})
        for p in data['query']['pages'].values():
            if 'imageinfo' in p:
                res[p['title']] = p['imageinfo'][0]
    return res


def strip(html):
    return re.sub('<[^>]+>', '', html or '').strip()


def main():
    summary = {}
    for folder, cats in CATEGORIES.items():
        titles = []
        for c in cats:
            titles += members(c)
        titles = [t for t in dict.fromkeys(titles) if re.search(r'\.(jpe?g|png)$', t, re.I)]
        meta = info(titles)
        # prefer large photos
        ranked = sorted(meta.items(), key=lambda kv: -(kv[1].get('width', 0) * kv[1].get('height', 0)))[:MAX_PER]
        d = os.path.join(ROOT, 'refs', folder)
        os.makedirs(d, exist_ok=True)
        sources = []
        for n, (title, ii) in enumerate(ranked):
            url = ii.get('thumburl') or ii['url']
            ext = os.path.splitext(url.split('?')[0])[1].lower() or '.jpg'
            fn = f'{n:02d}{ext}'
            path = os.path.join(d, fn)
            if not os.path.exists(path):
                for attempt in range(6):
                    try:
                        req = urllib.request.Request(url, headers={'User-Agent': UA})
                        with urllib.request.urlopen(req, timeout=60) as r:
                            blob = r.read()
                        break
                    except urllib.error.HTTPError as e:
                        if e.code != 429 or attempt == 5:
                            raise
                        time.sleep(5 * (attempt + 1))
                with open(path, 'wb') as f:
                    f.write(blob)
                time.sleep(2.0)
            em = ii.get('extmetadata', {})
            sources.append({
                'file': fn, 'title': title, 'page': ii.get('descriptionurl'),
                'author': strip(em.get('Artist', {}).get('value')),
                'license': strip(em.get('LicenseShortName', {}).get('value')),
                'date': strip(em.get('DateTimeOriginal', {}).get('value')),
                'description': strip(em.get('ImageDescription', {}).get('value'))[:200],
            })
        json.dump(sources, open(os.path.join(d, 'sources.json'), 'w'), indent=1)
        summary[folder] = len(sources)
        print(folder, len(titles), 'found,', len(sources), 'saved')
    return summary


if __name__ == '__main__':
    main()
