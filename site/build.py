#!/usr/bin/env python3
"""Plain-HTML build of kimmoihanus.com (prototype, branch plain-html).

No framework, no npm. Reads the same data the Next.js site reads
(data/releases.json, written by music-projects/tools/site-kimmoihanus/export.py)
plus media.json (Spotify covers, YouTube feed) and writes static files to dist/.

    python3 site/build.py            # -> site/dist/
    python3 -m http.server -d site/dist 8080

Two layers:
  * visual pages  (/, /music/, /sheet-music/)  - covers, players, video, score previews
  * text pages    (/music/<artist>/, /sheet-music/<slug>/) - the SEO/GEO pages with
                   full text, facts and JSON-LD; the visual pages link into them.
"""
from __future__ import annotations

import html
import json
import re
import shutil
from urllib.parse import quote
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DIST = HERE / "dist"
SITE = "https://kimmoihanus.com"
# Google Search Console HTML-tag token for https://kimmoihanus.com/ (ihmissuti@gmail.com); empty = no tag
GSC_VERIFICATION = "G5iP6BwrVN_-TxiUCcqFddvv9-GmewU1IYIRLH6TkR4"
TODAY = date.today().isoformat()

REL = json.loads((ROOT / "data/releases.json").read_text())["artists"]
MEDIA = json.loads((HERE / "media.json").read_text())
POSTS_DIR = ROOT / "posts"

# Main projects shown visually. Others are listed in text on /music/.
FOCUS = ["cometfall", "rotwurm", "napalm-cunt"]
OTHER = ["kimmo-ihanus", "amzart", "erizou", "halogeist"]
# These aliases have no artist.yaml in music-projects, so releases.json carries no Spotify link for them.
# Halogeist has no releases: it is not listed until it has one.
OTHER_SPOTIFY = {"amzart": "https://open.spotify.com/artist/2IA9euRzwuly5CuCNEypCJ",
                 "erizou": "https://open.spotify.com/artist/7GY9sAyIvttsZav3Xtn6v1"}

BLURB = {
    "cometfall": "Cosmic alternative rock from Helsinki. Psychedelic, spacious, and heavier than it first sounds.",
    "rotwurm": "Black and death metal from Helsinki. Cold tremolo, heavy low end, and old Finnish curses.",
    "napalm-cunt": "Death, black and gore metal that started to rot in Helsinki in 2005. With Jon Korhonen.",
    "kimmo-ihanus": "Instrumentals under my own name: acoustic guitar pieces, piano, and old demos.",
}

e = html.escape


# ---------------------------------------------------------------- helpers
def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def fmt_date(d: str) -> str:
    try:
        y, m, dd = d.split("-")
        return f"{int(dd)} {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][int(m)-1]} {y}"
    except Exception:
        return d


def host(u: str) -> str:
    return re.sub(r"^https?://(www\.)?", "", u).split("/")[0]


def jsonld(obj) -> str:
    return f'<script type="application/ld+json">{json.dumps(obj, ensure_ascii=False)}</script>'


# ---------------------------------------------------------------- one Person entity (2026-12-12)
# Every page points at the same @id, so Google joins the founder (LinkedIn, Superlines, GitHub)
# and the musician (Spotify, YouTube, the bands) into one person. Person sameAs lists only his own
# profiles; band profiles go on the MusicGroups in memberOf. Built from releases.json, so new
# profile links (Wikidata, MusicBrainz, Apple Music) show up without editing this file.
PERSON_ID = SITE + "/#person"
PERSON_REF = {"@type": "Person", "@id": PERSON_ID, "name": "Kimmo Ihanus", "url": SITE + "/"}
PERSON_PROFILES = [   # his own non-music profiles
    "https://www.linkedin.com/in/kimmo-ihanus-8175aa56/",
    "https://github.com/ihmissuti",
    "https://x.com/ihmissuti",
    "https://www.superlines.io/about/",
    "https://soundcloud.com/ihmissuti",
    "https://www.sheetmusicdirect.com/artist/kimmo-ihanus",   # his composer pages in the score stores
    "https://www.musicnotes.com/artists/kimmo-ihanus",
]


def person_same_as() -> list:
    own = [u for u in REL["kimmo-ihanus"].get("same_as", []) if host(u) != host(SITE)]
    return list(dict.fromkeys(PERSON_PROFILES + own))


def music_groups() -> list:
    groups = []
    for a in FOCUS + [x for x in OTHER if x != "kimmo-ihanus"]:
        r = REL.get(a) or {}
        same = list(r.get("same_as") or [])
        if not same and OTHER_SPOTIFY.get(a):
            same = [OTHER_SPOTIFY[a]]
        if not same:      # no public profile yet (halogeist): not listed
            continue
        g = {"@type": "MusicGroup", "name": r.get("name") or a, "sameAs": same,
             "foundingLocation": {"@type": "Place", "name": "Helsinki, Finland"}}
        if r.get("website"):
            g["url"] = r["website"]
        if r.get("genres"):
            g["genre"] = r["genres"]
        founders = [{"@id": PERSON_ID}]
        for f in r.get("founders") or []:
            if "ihanus" not in str(f).lower():
                founders.insert(0, {"@type": "Person", "name": f if isinstance(f, str) else f.get("name")})
        if r.get("founded"):
            g["foundingDate"] = str(r["founded"])
        g["founder"] = founders if len(founders) > 1 else founders[0]
        groups.append(g)
    return groups


def person_ld(extra: dict | None = None) -> dict:
    d = {"@context": "https://schema.org", "@type": "Person", "@id": PERSON_ID, "name": "Kimmo Ihanus", "url": SITE + "/",
         "sameAs": person_same_as()}
    d.update(extra or {})
    return d


def page(path: str, title: str, desc: str, body: str, ld: list | None = None, dark: bool = True, as_file: bool = False, in_sitemap: bool = True) -> None:
    canonical = SITE + quote(path)
    nav = "".join(
        f'<a href="{href}"{" aria-current=page" if path.startswith(href) and href != "/" else ""}>{label}</a>'
        for href, label in [("/music/", "Music"), ("/sheet-music/", "Sheet music"), ("/tools/", "Tools"), ("/posts/", "Writing"), ("/about/", "About")]
    )
    gsc_meta = f'<meta name="google-site-verification" content="{e(GSC_VERIFICATION)}">\n' if GSC_VERIFICATION else ""
    doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{canonical}">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{canonical}">
<link rel="stylesheet" href="/static/site.css">
<link rel="icon" href="/favicon.ico">
<link rel="alternate" type="application/rss+xml" title="Kimmo Ihanus - writing" href="/rss-feed.xml">
<script src="/static/site.js" defer></script>
<script src="/_vercel/insights/script.js" defer></script>
{gsc_meta}{''.join(jsonld(x) for x in (ld or []))}
</head>
<body class="{'dark' if dark else 'light'}">
<header class="top"><a class="name" href="/">Kimmo Ihanus</a><nav>{nav}</nav></header>
<main>
{body}
</main>
<footer class="foot">
  <nav aria-label="Elsewhere">
    <a href="https://open.spotify.com/artist/7jbBgUvcbRDUEcDH3BQ8Lf">Spotify</a>
    <a href="https://music.apple.com/artist/kimmo-ihanus/6834946292">Apple Music</a>
    <a href="https://www.youtube.com/@kimmoihanus">YouTube</a>
    <a href="https://www.linkedin.com/in/kimmo-ihanus-8175aa56/">LinkedIn</a>
    <a href="https://github.com/ihmissuti">GitHub</a>
    <a href="/tools/">Tools</a>
    <a href="/work/">Work &amp; CV</a>
    <a href="/licensing/">Licensing</a>
  </nav>
  <p>Songwriter in Helsinki, Finland.</p>
</footer>
{TRACKING}
</body>
</html>
"""
    out = DIST / (path.lstrip("/") + ".html") if as_file else DIST / path.lstrip("/") / "index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(doc)
    if in_sitemap:
        SITEMAP.append(canonical)


# Same tracking the Next.js site had (pages/_document.js): Simple Analytics,
# console-chat and the AI Search Index pixel.
TRACKING = """<script async defer src="https://scripts.simpleanalyticscdn.com/latest.js"></script>
<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "857e1bd3ce42421c89f5ada106fe0e41"}'></script>
<noscript><img src="https://queue.simpleanalyticscdn.com/noscript.gif" alt="" referrerpolicy="no-referrer-when-downgrade"></noscript>
<script src="https://cdn.jsdelivr.net/gh/ihmissuti/console-chat/scripts/dist/console-chat-min.js"></script>
<script>(function(){var img=new Image(1,1);var params="tid=sl_bt_oayse5b51usyrtcp1rt06e648s6a9zgi&url="+encodeURIComponent(window.location.href);if(document.referrer)params+="&ref="+encodeURIComponent(document.referrer);img.src="https://api.aisearchindex.com/api/pixel?"+params;img.style.cssText="position:absolute;left:-9999px;visibility:hidden";img.alt="";document.body.appendChild(img);})();</script>
<noscript><img src="https://api.aisearchindex.com/api/pixel?tid=sl_bt_oayse5b51usyrtcp1rt06e648s6a9zgi" width="1" height="1" alt="" style="position:absolute;left:-9999px"></noscript>"""


SITEMAP: list[str] = []


# ---------------------------------------------------------------- components
def yt(video: dict, cls: str = "") -> str:
    """Click-to-play YouTube: a thumbnail until clicked, no third-party JS on load."""
    vid = video["id"]
    return f"""<figure class="yt {cls}">
  <button class="yt-play" data-yt="{vid}" aria-label="Play {e(video['title'])}">
    <img src="https://i.ytimg.com/vi/{vid}/hqdefault.jpg" alt="" loading="lazy" width="480" height="360">
    <span class="yt-btn" aria-hidden="true"></span>
  </button>
  <figcaption>{e(video['title'])}</figcaption>
</figure>"""


def store_links(r: dict, n: int) -> str:
    """First n streaming stores (Spotify, Apple Music, ...) as small outbound links."""
    stores = (r.get("stores") or [{"name": "Spotify", "url": r["spotify"]}])[:n]
    return " ".join(f'<a href="{s["url"]}">{e(s["name"])} ↗</a>' for s in stores)


def spotify_embed(kind: str, sid: str, height: int = 152) -> str:
    return (f'<iframe class="sp" title="Spotify player" src="https://open.spotify.com/embed/{kind}/{sid}?theme=0" '
            f'height="{height}" loading="lazy" allow="encrypted-media; clipboard-write; picture-in-picture"></iframe>')


def cover_tile(c: dict, artist: str) -> str:
    return f"""<a class="cover" href="{c['url']}">
  <img src="{c['img']}" alt="{e(c['title'])} cover art" loading="lazy" width="640" height="640">
  <span class="cap"><b>{e(c['title'])}</b><i>{e(REL[artist]['name'])} · {c['type']} · {c['date'][:4]}</i></span>
</a>"""


def score_slug(s: dict) -> str:
    return s.get("slug") or Path(s["pdf"]).stem


def score_kind(s: dict) -> str:
    return f'{s.get("instrumentation") or "Solo piano"} · {"score and parts" if s.get("store_only") else "free PDF"}'


def score_card(s: dict) -> str:
    slug = score_slug(s)
    return f"""<a class="score" href="/sheet-music/{slug}/">
  <img src="/static/scores/previews/{slug}.png" alt="First page of the {e(s['title'])} score" loading="lazy" width="600" height="776">
  <span class="cap"><b>{e(s['title'])}</b><i>{e(score_kind(s))}</i></span>
</a>"""


def posts(limit=None):
    items = []
    for f in sorted(POSTS_DIR.glob("*.md"), reverse=True):
        txt = f.read_text()
        m = re.search(r"^title:\s*['\"]?(.+?)['\"]?\s*$", txt, re.M)
        d = re.search(r"^date:\s*['\"]?([0-9-]+)", txt, re.M)
        if m and not re.search(r"^hidden:\s*true\s*$", txt, re.M | re.I):  # hidden: reachable by URL, not listed
            items.append({"title": m.group(1), "date": d.group(1) if d else "", "slug": f.stem})
    items.sort(key=lambda x: x["date"], reverse=True)
    return items[:limit] if limit else items


# ---------------------------------------------------------------- pages
def build_home():
    # Front page leads with Kimmo's own name: his latest piece, then the sheet music (Kimmo 2026-12-17,
    # after Cometfall and rotwurm were paused: "it's just the matter of what we put front"). The band
    # projects moved down the page. site/pinned.json, when present, still overrides the hero by hand.
    me = REL["kimmo-ihanus"]
    latest = me["latest"]
    my_covers = MEDIA["covers"].get("kimmo-ihanus", [])
    cf_cover = next((c for c in my_covers if c["title"].lower() == latest["title"].lower()), my_covers[0])
    nxt = me.get("next") or {}
    kicker_artist = "Kimmo Ihanus"
    hero = MEDIA.get("hero") or {}
    pin_file = HERE / "pinned.json"
    if pin_file.exists():
        pin = json.loads(pin_file.read_text())
        latest = {"title": pin["title"], "date": pin["date"]}
        cf_cover = {"img": pin["cover"], "id": pin["spotify_album_id"]}
        hero = {"title": pin["title"], "src": pin.get("loop")}
        kicker_artist = pin.get("artist", "Kimmo Ihanus")
    if hero.get("src") and hero.get("title", "").lower() == latest["title"].lower():
        hero_media = (f'<video src="{e(hero["src"])}" poster="{cf_cover["img"]}" autoplay muted loop playsinline '
                      f'aria-label="Clip from {e(latest["title"])}"></video>')
    else:
        hero_media = f'<img src="{cf_cover["img"]}" alt="{e(latest["title"])} cover" class="hero-cover">'

    scores = sorted(me.get("scores", []), key=lambda x: (bool(x.get("store_only")), x["title"]))   # free piano scores first
    # the hero piece's own score, when there is one
    hero_score = next((sc for sc in scores if sc["title"].lower() == latest["title"].lower()), None)
    score_line = (f'<p class="next"><a href="/sheet-music/{score_slug(hero_score)}/">'
                  f'{"Sheet music" if hero_score.get("store_only") else "Free piano score"} for this piece →</a></p>') if hero_score else ""
    next_line = (f'<p class="next">Next: <b>{e(nxt.get("title",""))}</b> · {nxt.get("type","")} · {fmt_date(nxt.get("date",""))}</p>'
                 if nxt.get("title") else "")

    # newest covers: his own releases first, then the band projects
    covers = [(c, "kimmo-ihanus") for c in my_covers[:4]]
    band = []
    for a in FOCUS:
        for c in MEDIA["covers"].get(a, [])[:2]:
            band.append((c, a))
    band.sort(key=lambda x: x[0]["date"], reverse=True)
    covers += band

    videos = []
    for a in ["kimmo-ihanus", "cometfall", "rotwurm"]:
        videos += [v for v in MEDIA["videos"].get(a, []) if not v["short"]][:1]

    tiles = ""
    for a in FOCUS:
        img = MEDIA["artist_images"].get(a) or (MEDIA["covers"][a][0]["img"] if MEDIA["covers"].get(a) else "")
        tiles += f"""<a class="project p-{a}" href="/music/{a}/">
  <img src="{img}" alt="{e(REL[a]['name'])}" loading="lazy">
  <span class="cap"><b>{e(REL[a]['name'])}</b><i>{e(' · '.join(REL[a]['genres'][:2]))}</i></span>
</a>"""

    body = f"""
<section class="hero">
  <div class="hero-media">
    {hero_media}
  </div>
  <div class="hero-text">
    <p class="kicker">{e(kicker_artist)} · {fmt_date(latest['date'])}</p>
    <h1>{e(latest['title'])}</h1>
    {spotify_embed('album', cf_cover['id'])}
    {score_line}
    {next_line}
  </div>
</section>

<section class="band">
  <h2 class="label">Sheet music</h2>
  <div class="scores">{''.join(score_card(s) for s in scores)}</div>
  <p class="more"><a href="/sheet-music/">All scores →</a></p>
</section>

<section class="band">
  <h2 class="label">Latest releases</h2>
  <div class="covers">{''.join(cover_tile(c, a) for c, a in covers[:8])}</div>
</section>

<section class="band">
  <h2 class="label">Free music tools</h2>
  {tool_cards()}
  <p class="more"><a href="/tools/">All tools →</a></p>
</section>

<section class="band">
  <h2 class="label">Watch</h2>
  <div class="videos">{''.join(yt(v) for v in videos)}</div>
</section>

<section class="band">
  <h2 class="label">Band projects</h2>
  <div class="projects">{tiles}</div>
  <p class="more"><a href="/music/">All projects and releases →</a></p>
</section>

<section class="band text">
  <h2 class="label">Writing</h2>
  <ul class="list">{''.join(f'<li><a href="/posts/{quote(p["slug"])}">{e(p["title"])}</a><time>{p["date"]}</time></li>' for p in posts(3))}</ul>
</section>
"""
    ld = [{
        **person_ld({"jobTitle": ["Songwriter", "Composer", "Co-Founder and CTO"],
                     "homeLocation": {"@type": "Place", "name": "Helsinki, Finland"}}),
    }]
    page("/", "Kimmo Ihanus - songwriter and composer, Helsinki", "Songwriter and composer in Helsinki. Piano pieces and instrumentals, free piano sheet music, piano quintet scores and free music tools.", body, ld)


def build_music():
    blocks = ""
    for a in FOCUS + ["kimmo-ihanus"]:
        r = REL[a]
        covers = MEDIA["covers"].get(a, [])[:6]
        blocks += f"""<section class="artist-row">
  <div class="artist-head"><h2><a href="/music/{a}/">{e(r['name'])}</a></h2><p>{e(BLURB.get(a,''))}</p>
  <p class="more"><a href="/music/{a}/">About {e(r['name'])} →</a> {store_links(r, 2)}</p></div>
  <div class="covers small">{''.join(cover_tile(c, a) for c in covers)}</div>
</section>"""
        build_artist(a)
    others = "".join(f'<li><a href="{sp}">{e(REL[a]["name"])}</a>{(" <i>" + e(" · ".join(REL[a]["genres"][:2])) + "</i>") if REL[a].get("genres") else ""}</li>'
                     for a in OTHER[1:] for sp in [REL[a].get("spotify") or OTHER_SPOTIFY.get(a)] if sp)
    body = f"""<section class="page-head"><p class="kicker">Music</p><h1>Projects &amp; releases</h1>
<p class="lede">I write songs on guitar, bass or MIDI and release them under a few names.</p></section>
{blocks}
<section class="band text"><h2 class="label">Also released as</h2><ul class="list">{others}</ul>
<p><a href="/music/archive/">Demos, song stories and the SoundCloud archive →</a></p></section>"""
    page("/music/", "Music - Kimmo Ihanus", "Cometfall, rotwurm, Napalm Cunt and Kimmo Ihanus instrumentals: releases, videos and where to listen.", body)


def build_artist(a: str):
    """Text-rich page: the one search engines and AI answers should cite."""
    r = REL[a]
    rel_rows = "".join(f"<tr><td>{e(x['title'])}</td><td>{x['type']}</td><td>{x['date']}</td></tr>" for x in r.get("released", []))
    up = "".join(f"<tr><td>{e(x['title'])}</td><td>{x['type']}</td><td>{x['date']} (upcoming)</td></tr>" for x in r.get("upcoming", []))
    vids = [v for v in MEDIA["videos"].get(a, []) if not v["short"]][:2]
    stores = r.get("stores") or [{"name": "Spotify", "url": r["spotify"]}]
    listen = " · ".join(f'<a href="{s["url"]}">{e(s["name"])}</a>' for s in stores)
    store_urls = {s["url"] for s in stores}
    elsewhere = " · ".join(f'<a href="{u}">{e(host(u))}</a>' for u in r["same_as"] if u not in store_urls)
    body = f"""<article class="prose">
<p class="kicker">Music</p><h1>{e(r['name'])}</h1>
<p class="lede">{e(BLURB.get(a, ''))}</p>
<dl class="facts"><dt>Genres</dt><dd>{e(', '.join(r['genres']))}</dd><dt>From</dt><dd>Helsinki, Finland</dd>
<dt>Listen</dt><dd>{listen}</dd>
{f'<dt>Elsewhere</dt><dd>{elsewhere}</dd>' if elsewhere else ''}
<dt>Licensing</dt><dd><a href="/licensing/">Film, TV, adverts, games</a></dd></dl>
{('<div class="videos two">' + ''.join(yt(v) for v in vids) + '</div>') if vids else ''}
<h2>Discography</h2>
<table class="disco"><thead><tr><th>Title</th><th>Type</th><th>Released</th></tr></thead><tbody>{up}{rel_rows}</tbody></table>
</article>"""
    ld = [{"@context": "https://schema.org", "@type": "MusicGroup", "name": r["name"], "genre": r["genres"],
           "url": f"{SITE}/music/{a}/", "sameAs": r["same_as"], "foundingLocation": "Helsinki, Finland"}]
    page(f"/music/{a}/", f"{r['name']} - {', '.join(r['genres'][:2])} from Helsinki", BLURB.get(a, r["name"]), body, ld)


def build_sheet_music():
    scores = sorted(REL["kimmo-ihanus"].get("scores", []), key=lambda x: (bool(x.get("store_only")), x["title"]))   # free piano scores first
    body = f"""<section class="page-head"><p class="kicker">Scores</p><h1>Sheet music</h1>
<p class="lede">Piano scores of my own pieces are free: download, practise, play them your way. The piano quintets are sold as score and parts.</p></section>
<section class="band"><div class="scores big">{''.join(score_card(s) for s in scores)}</div>
<p class="more"><span>Practise with:</span> <a href="/tools/tap-bpm/">Metronome</a> <a href="/tools/key-explorer/">Chords in every key</a> <a href="/tools/key-bpm-finder/">Find the key of a recording</a></p></section>
<section class="band text"><h2 class="label">All scores</h2>
<table class="disco"><thead><tr><th>Title</th><th>Instrumentation</th><th>Level</th><th>Files</th></tr></thead><tbody>
{''.join(f'<tr><td><a href="/sheet-music/{score_slug(s)}/">{e(s["title"])}</a></td><td>{e(s.get("instrumentation") or "Solo piano")}</td><td>{e(s.get("level") or ("Intermediate" if "ntermediate" in (s.get("note") or "") else "-"))}</td><td>{"Score and parts (stores)" if s.get("store_only") else "PDF" + (" · MIDI" if s.get("midi") else "")}</td></tr>' for s in scores)}
</tbody></table></section>"""
    ld = [{"@context": "https://schema.org", "@type": "CollectionPage", "name": "Free piano sheet music by Kimmo Ihanus",
           "hasPart": [{"@type": "MusicComposition", "name": s["title"], "url": f"{SITE}/sheet-music/{score_slug(s)}/"} for s in scores]}]
    page("/sheet-music/", "Free piano sheet music (PDF) - Kimmo Ihanus", "Free piano sheet music PDFs of Kimmo Ihanus's original pieces, and piano quintets as score and parts.", body, ld)
    for s in scores:
        build_score(s)


def score_facts(s: dict) -> str:
    """Key and tempo from the score note, linked to the tools."""
    n = s.get("note") or ""
    out = ""
    m = re.search(r"\b([A-G])(?:\s*(flat|sharp)|([b#♭♯]))?\s+(major|minor)\b", n)
    if m:
        acc = m.group(2) or {"b": "flat", "♭": "flat", "#": "sharp", "♯": "sharp"}.get(m.group(3) or "", "")
        pc = ({"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[m.group(1)] + (1 if acc == "sharp" else -1 if acc == "flat" else 0)) % 12
        mode = m.group(4)
        out += (f'<dt>Key</dt><dd>{nice(kname(pc, mode))} · <a href="/tools/key-explorer/#{kslug(pc, mode)}">scale and chords in '
                f'{nice(kname(pc, mode))}</a></dd>')
    b = re.search(r"(\d{2,3})\s*bpm", n, re.I)
    if b:
        out += f'<dt>Tempo</dt><dd>{b.group(1)} BPM · <a href="/tools/tap-bpm/">practise with the metronome</a></dd>'
    return out


def build_score(s: dict):
    if s.get("store_only"):
        return build_sold_score(s)
    slug = score_slug(s)
    vid = None
    if s.get("youtube_url"):
        m = re.search(r"(?:youtu\.be/|v=|shorts/)([\w-]{11})", s["youtube_url"])
        vid = m and m.group(1)
    sp = s.get("spotify_url", "").rstrip("/").split("/")[-1] if s.get("spotify_url") else None
    links = [f'<a class="btn" href="/static/scores/{slug}.pdf" download>Download PDF</a>']
    if s.get("midi"):
        links.append(f'<a class="btn ghost" href="/static/scores/{slug}.mid" download>MIDI</a>')
    if (s.get("store_links") or {}).get("musescore"):
        links.append(f'<a class="btn ghost" href="{s["store_links"]["musescore"]}">View on MuseScore</a>')
    stores = "".join(f'<li><a href="{u}">{n}</a></li>' for k, u in (s.get("store_links") or {}).items() if k != "musescore"
                     for n in [{"musicnotes": "Musicnotes", "arrangeme": "Sheet Music Direct"}.get(k, k)])
    body = f"""<article class="score-page">
  <div class="score-preview"><a href="/static/scores/{slug}.pdf"><img src="/static/scores/previews/{slug}.png" alt="First page of the {e(s['title'])} piano score" width="600" height="776"></a></div>
  <div class="prose">
    <p class="kicker">Free piano sheet music</p>
    <h1>{e(s['title'])}</h1>
    <p class="lede">{e(s.get('note') or '')}</p>
    <p class="actions">{' '.join(links)}</p>
    <dl class="facts"><dt>Composer</dt><dd>Kimmo Ihanus</dd><dt>Instrumentation</dt><dd>Solo piano</dd>{score_facts(s)}
    <dt>Licence</dt><dd>Free for personal use and practice</dd><dt>Recording and sync</dt><dd><a href="/licensing/">Licensing for film, TV, adverts, games</a></dd>{f'<dt>Recording</dt><dd>{fmt_date(s["release_date"])}</dd>' if s.get('release_date') else ''}</dl>
    {yt({'id': vid, 'title': s['title'] + ' (performance)'}) if vid else ''}
    {spotify_embed('track', sp) if sp else ''}
    {f'<h2>Support the work</h2><ul class="list">{stores}</ul>' if stores else ''}
  </div>
</article>"""
    ld = [{"@context": "https://schema.org", "@type": "MusicComposition", "name": s["title"], "composer": PERSON_REF,
           "url": f"{SITE}/sheet-music/{slug}/", "musicalKey": None, "description": s.get("note"),
           "associatedMedia": {"@type": "MediaObject", "contentUrl": f"{SITE}/static/scores/{slug}.pdf", "encodingFormat": "application/pdf"},
           "isAccessibleForFree": True}]
    ld[0] = {k: v for k, v in ld[0].items() if v is not None}
    page(f"/sheet-music/{slug}/", f"{s['title']} - free piano sheet music (PDF) - Kimmo Ihanus",
         f"Free piano score of {s['title']} by Kimmo Ihanus. PDF download, recording and notes on playing it.", body, ld)




# ---------------------------------------------------------------- text pages ported from the Next.js site (2026-12-05)
CONTENT = HERE / "content"   # about/cv/tools/music-archive/graphics: <main> snapshots of the Next.js pages, edit here


def legacy(name: str):
    meta = json.loads((CONTENT / f"{name}.meta.json").read_text())
    return (CONTENT / f"{name}.html").read_text(), meta


def front(txt: str):
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", txt, re.S)
    if not m:
        return {}, txt
    fm = {}
    for line in m.group(1).splitlines():
        k, _, v = line.partition(":")
        if _:
            fm[k.strip()] = v.strip().strip("'\"")
    return fm, m.group(2)


def md(txt: str) -> str:
    import markdown
    txt = re.sub(r"<!--.*?-->", "", txt, flags=re.S)  # draft/review notes never reach the page
    return markdown.markdown(txt, extensions=["extra", "toc", "sane_lists"], output_format="html5")


def all_posts():
    items = []
    for f in POSTS_DIR.glob("*.md"):
        fm, body = front(f.read_text())
        if fm.get("title"):
            items.append({**fm, "slug": f.stem, "body": body})
    return sorted(items, key=lambda x: x.get("date", ""), reverse=True)


def is_hidden(p: dict) -> bool:
    """`hidden: true` in the frontmatter: the post keeps its URL but is left out of
    the lists, the sitemap and the RSS feed (same rule the Next.js site had)."""
    return str(p.get("hidden", "")).lower() == "true"


def build_posts():
    ps = all_posts()
    shown = [p for p in ps if not is_hidden(p)]
    rows = "".join(f'<li><a href="/posts/{quote(p["slug"])}">{e(p["title"])}</a><time>{p.get("date","")}</time></li>' for p in shown)
    page("/posts/", "Writing - Kimmo Ihanus", "Notes on music, AI, search and building products by Kimmo Ihanus.",
         f'<section class="page-head"><p class="kicker">Writing</p><h1>Posts</h1></section><section class="band text"><ul class="list">{rows}</ul></section>')
    for p in ps:
        body = f"""<article class="prose post">
<p class="kicker"><time datetime="{p.get('date','')}">{fmt_date(p.get('date',''))}</time></p>
<h1>{e(p['title'])}</h1>
{md(p['body'])}
<p class="more"><a href="/posts/">All posts →</a></p>
</article>"""
        ld = [{"@context": "https://schema.org", "@type": "BlogPosting", "headline": p["title"], "datePublished": p.get("date"),
               "author": PERSON_REF, "url": f"{SITE}/posts/{quote(p['slug'])}",
               **({"description": p["description"]} if p.get("description") else {})}]
        page(f"/posts/{p['slug']}", p["title"] + " - Kimmo Ihanus", p.get("description") or p["title"], body, ld, as_file=True, in_sitemap=not is_hidden(p))
    items = "".join(f"""<item><title>{e(p['title'])}</title><link>{SITE}/posts/{quote(p['slug'])}</link><guid>{SITE}/posts/{quote(p['slug'])}</guid><pubDate>{p.get('date','')}</pubDate>{f"<description>{e(p['description'])}</description>" if p.get('description') else ''}</item>""" for p in shown)
    (DIST / "rss-feed.xml").write_text(f'<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Kimmo Ihanus</title><link>{SITE}</link><description>Writing by Kimmo Ihanus</description>{items}</channel></rss>\n')


def build_legacy_pages():
    for name, path in [("about", "/about/"), ("cv", "/work/"), ("music", "/music/archive/")]:
        body, meta = legacy(name)
        title, desc = meta["title"], meta["description"]
        if name == "about":   # profile links and bands come from releases.json (person_ld), the rest from about.meta.json
            meta["ld"] = [person_ld({k: v for k, v in x.items() if k not in ("@context", "@type", "@id", "name", "url", "sameAs", "memberOf")})
                          | {"memberOf": music_groups()} if x.get("@type") == "Person" else x for x in meta.get("ld", [])]
        if name == "music":
            title, desc = "Music archive: demos, song stories and SoundCloud - Kimmo Ihanus", "Older songs, demos and the stories behind them."
        page(path, title, desc, f'<div class="legacy">{body}</div>', meta.get("ld"))


def build_graphics():
    body, meta = legacy("graphics")
    page("/graphics/", meta["title"] + " - Kimmo Ihanus", meta["description"] or "Digital drawings and graphics by Kimmo Ihanus.", f'<div class="legacy">{body}</div>')
    for f in sorted((ROOT / "graphics").glob("*.md")):
        fm, txt = front(f.read_text())
        img = fm.get("image", "")
        vid = fm.get("video", "")
        m = re.search(r"[?&]v=([\w-]{11})", vid)
        media = yt({"id": m.group(1), "title": f.stem}) if m else (f'<img src="{e(img)}" alt="{e(f.stem)}">' if img else "")
        page(f"/graphics/{f.stem}/", f"{f.stem.capitalize()} - graphics - Kimmo Ihanus", (txt.strip().splitlines() or [f.stem])[0][:150],
             f'<article class="prose"><p class="kicker">Graphics · {fmt_date(fm.get("date",""))}</p><h1>{e(f.stem.capitalize())}</h1>{media}{md(txt)}<p class="more"><a href="/graphics/">All graphics →</a></p></article>')


def build_sold_score(s: dict):
    """Sold scores (piano quintets): preview and store links, no download."""
    slug = score_slug(s)
    names = {"musicnotes": "Musicnotes", "arrangeme": "Sheet Music Direct"}
    stores = "".join(f'<li><a href="{u}">{names.get(k, k)}</a></li>' for k, u in s["store_links"].items())
    body = f"""<article class="score-page">
  <div class="score-preview"><img src="/static/scores/previews/{slug}.png" alt="First page of the {e(s['title'])} score" width="600" height="776"></div>
  <div class="prose">
    <p class="kicker">Sheet music</p>
    <h1>{e(s['title'])}</h1>
    <p class="lede">{e(s.get('note') or '')}</p>
    <dl class="facts"><dt>Composer</dt><dd>Kimmo Ihanus</dd><dt>Instrumentation</dt><dd>{e(s['instrumentation'])} (two violins, viola, cello, piano)</dd>{score_facts(s)}
    {f'<dt>Level</dt><dd>{e(s["level"])}</dd>' if s.get('level') else ''}<dt>Edition</dt><dd>Full score and all five parts, one PDF</dd>
    <dt>Performance and recording</dt><dd><a href="/licensing/">Licensing</a></dd></dl>
    <h2>Buy the score and parts</h2><ul class="list">{stores}</ul>
  </div>
</article>"""
    ld = [{"@context": "https://schema.org", "@type": "MusicComposition", "name": s["title"],
           "composer": PERSON_REF,
           "url": f"{SITE}/sheet-music/{slug}/", "description": s.get("note"), "isAccessibleForFree": False}]
    page(f"/sheet-music/{slug}/", f"{s['title']} - piano quintet sheet music (score and parts) - Kimmo Ihanus",
         f"{s['title']} for piano quintet by Kimmo Ihanus: full score and parts.", body, ld)


# ---------------------------------------------------------------- licensing (2026-12-10)
LICENSE_MAIL = "kimmo@superlines.io"
LICENSE_PIECES = [
    # title, what it is, length, listen link until the piece is on Spotify (then build_licensing uses the Spotify link)
    ("The Invisible Child", "Solo grand piano, played by Luca Longoni. Calm, flowing, slowly opening up.", "3:00", "https://youtu.be/d33wcsN6h8g"),
    ("Orbit", "Two steel-string acoustic guitars, played by me. Warm, wistful, unhurried.", "1:54", "https://open.spotify.com/track/0do3zPBiDCDGZqDWtBhKJi"),
    ("Vesper", "Slow synth instrumental: electric piano, glass, strings and soft drums. Night-time, still. Out 18 Dec 2026.", "3:11", "https://youtu.be/49qplK-19BY"),
]


def build_licensing():
    mail = f'<a href="mailto:{LICENSE_MAIL}?subject=Licensing">{LICENSE_MAIL}</a>'
    spotify = {r["title"]: r["spotify_url"] for r in REL["kimmo-ihanus"]["released"] if r.get("spotify_url")}
    rows = "".join(f'<tr><td><a href="{spotify.get(t, u)}">{e(t)}</a></td><td>{e(d)}</td><td>{l}</td></tr>' for t, d, l, u in LICENSE_PIECES)
    bands = "".join(f'<li><a href="/music/{a}/">{e(REL[a]["name"])}</a> <i>{e(BLURB[a])}</i></li>' for a in FOCUS)
    body = f"""<article class="prose">
<p class="kicker">Licensing</p><h1>Music for film, TV, adverts and games</h1>
<p class="lede">My recordings and compositions can be licensed for film, TV, documentaries, adverts, trailers, games and online video. I wrote the music and I clear it directly, so one email covers both the recording and the composition.</p>
<h2>Instrumentals</h2>
<table class="disco"><thead><tr><th>Piece</th><th>What it is</th><th>Length</th></tr></thead><tbody>{rows}</tbody></table>
<p>More piano pieces are being recorded with session musicians. The scores are on <a href="/sheet-music/">Sheet music</a>.</p>
<h2>Songs</h2>
<ul class="list">{bands}</ul>
<p>Every released song of these three can be licensed. Napalm Cunt songs are written with Jon Korhonen, and he is part of any deal for them.</p>
<h2>How it works</h2>
<ul class="list">
<li>Write to {mail} with the project, where it will be shown, the song and the length of the excerpt, the territory and the term, and your budget if you know it.</li>
<li>You get a written licence and full-quality WAV files. Edits and cut-downs on request.</li>
<li>I am a member of Teosto, the Finnish performing rights society. The sync fee is agreed directly with me; performance royalties from broadcast are collected by Teosto as usual.</li>
<li>Making a YouTube video, a stream or a small game? Cometfall and rotwurm songs are free to use with a credit: <a href="https://cometfallmusic.com/free-use/">Cometfall free use</a>, <a href="https://rotwurm.com/free-use/">rotwurm free use</a>.</li>
</ul>
</article>"""
    ld = [{"@context": "https://schema.org", "@type": "WebPage", "name": "Music licensing - Kimmo Ihanus", "url": f"{SITE}/licensing/",
           "about": {"@type": "Person", "name": "Kimmo Ihanus", "url": SITE, "email": LICENSE_MAIL}}]
    page("/licensing/", "Music licensing for film, TV, adverts and games - Kimmo Ihanus",
         "License recordings and songs by Kimmo Ihanus, Cometfall, rotwurm and Napalm Cunt for film, TV, adverts, trailers, games and online video.", body, ld)


# ---------------------------------------------------------------- free tools
def strip_tags(h: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", h))


KB_FAQ = [
    ("What is BPM?",
     "BPM means beats per minute: how many beats, the pulse you tap your foot to, fit in one minute. At 60 BPM there is one beat a second, at 120 BPM two. Most pop and rock songs sit roughly between 80 and 140 BPM."),
    ("What is the key of a song?",
     "The key is the home note of a song and the set of notes it is built on. A song in A minor keeps coming back to A and uses mostly the notes A, B, C, D, E, F and G. The key tells you which scale and chords fit when you play or sing along. <a href=\"/tools/key-explorer/\">See the chords in every key</a>."),
    ("How do I find the key of a song by ear?",
     "Hum the note where the song could stop and feel finished. Find that note on an instrument: it is the home note. Then listen whether the song sounds major (brighter) or minor (darker) over it. The drone button in this tool does the same check for you."),
    ("How do I find the BPM of a song?",
     "Drop the file into the tool above. Without a file, <a href=\"/tools/tap-bpm/\">tap along on the tap BPM page</a>, or count the beats for 15 seconds and multiply by four."),
    ("Can I find the key and BPM of a song on Spotify or YouTube?",
     "Yes. Play the song in another tab, press <b>Listen to another tab</b> and share that tab with its audio (Chrome or Edge on a computer). On a phone, or if the player gives no sound, use the microphone and play the song out loud. The tool listens for 40 seconds and analyses the sound on your device. Spotify stopped giving key and BPM data to new apps in 2024, so sites that look songs up by Spotify link show Spotify's older estimates."),
    ("What is a relative minor?",
     "Every major key has a minor key that uses the same notes, three semitones lower: C major and A minor, G major and E minor. They share a key signature, so key finders often mix them up. That is why this tool shows a runner-up. The <a href=\"/tools/camelot-wheel/\">Camelot wheel</a> puts each pair on the same number."),
    ("What BPM are common genres?",
     "Typical ranges: hip hop 80–100, house 120–130, techno 125–140, dubstep around 140, drum and bass 160–180. Rock and metal vary widely, from about 60 BPM for doom to over 200 for blast beats."),
    ("Is it free? Do I need an account?",
     "It is free, with no account and no limit on files. The analysis runs in your browser, so there is no server cost to pass on."),
    ("Is my file uploaded anywhere?",
     "No. Your browser decodes the file and analyses it on your own device. The audio is never sent to a server, so you can check unreleased songs."),
    ("Why does it show half and double time?",
     "A song at 140 BPM can feel like 70, and a slow song can be counted twice as fast. Both readings are right in a way, so the tool shows all three. Pick the one you would tap your foot to."),
    ("Why is there a runner-up key?",
     "Most key mistakes are not about the notes but about the home note: A minor and C major use the same notes, and a song in E minor with a lot of D sharp can look like B major. In our test the right key was the first answer in 77% of songs and in the first two in 86%. Play the drone on each and keep the one that sounds like home."),
    ("What does the tuning mean?",
     "Most music is tuned to A = 440 Hz, but many recordings are a little higher or lower. Of the 99 finished songs we tested, about half were more than 12 cents flat. If you play along, tune your instrument to the number shown."),
    ("What is the Camelot code?",
     "A DJ shorthand for keys. Songs with the same code, or a code one step away (8A to 9A, or 8A to 8B), mix together without clashing."),
    ("Which files work?",
     "Anything your browser can play: MP3, WAV, FLAC, M4A and OGG. The first 15 minutes are analysed."),
]


def build_key_bpm():
    faq = "".join(f"<dt>{e(q)}</dt><dd>{a}</dd>" for q, a in KB_FAQ)
    body = f"""<link rel="stylesheet" href="/static/tools/key-bpm/tool.css">
{tool_head("/tools/key-bpm-finder/", "Key &amp; BPM Finder", "Find the key, tempo and tuning of any song, from a file or from Spotify or YouTube playing in another tab. Then check the result by ear. Free and private: everything runs in your browser and nothing is uploaded.")}

<section class="kb" id="kb">
  <label class="kb-drop" id="kb-drop" for="kb-input">
    <b>Drop a song here</b>
    <small>MP3, WAV, FLAC, M4A or OGG. It stays on your device.</small>
    <span class="btn">Choose a file</span>
    <input type="file" id="kb-input" accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aif,.aiff">
  </label>
  <div class="kb-listen">
    <p class="label">Song on Spotify, YouTube or SoundCloud?</p>
    <div class="kb-row"><input id="kb-link" type="url" inputmode="url" placeholder="Paste a link (optional)" aria-label="Song link"><button type="button" class="chip" id="kb-link-open">Open it</button></div>
    <p class="kb-mute" id="kb-link-note">Play it in another tab, or out loud, and let the tool listen for 40 seconds. Nothing is recorded or sent anywhere.</p>
    <div class="kb-row"><button type="button" class="btn ghost" id="kb-listen-tab">Listen to another tab</button><button type="button" class="btn ghost" id="kb-listen-mic">Use the microphone</button></div>
  </div>
  <div class="kb-status" id="kb-status" hidden><p id="kb-step">Reading the file</p><div class="kb-track"><i id="kb-bar"></i></div></div>
  <p class="kb-error" id="kb-error" hidden></p>

  <div id="kb-result" hidden>
    <p class="kb-file" id="kb-file"></p>
    <div class="kb-cards">
      <div class="kb-card"><p class="label">Key</p><p class="kb-big" id="kb-key"></p><p class="kb-sub" id="kb-codes"></p>
        <div class="kb-conf" id="kb-conf" aria-hidden="true"></div><p class="kb-mute" id="kb-conf-text"></p><p class="kb-sub" id="kb-runner" style="margin-top:10px"></p></div>
      <div class="kb-card"><p class="label">Tempo (BPM)</p><p class="kb-big" id="kb-bpm"></p><p class="kb-sub" id="kb-bpm-alt"></p><p class="kb-mute" id="kb-bpm-stab"></p></div>
      <div class="kb-card"><p class="label">Tuning</p><p class="kb-big" style="font-size:clamp(28px,4vw,40px)" id="kb-tuning"></p><p class="kb-mute" id="kb-cents"></p></div>
    </div>

    <div class="kb-card kb-check">
      <p class="label">Check it by ear</p>
      <audio id="kb-audio" controls preload="auto"></audio>
      <div class="kb-row">
        <button type="button" class="chip" id="kb-click" aria-pressed="false">Click</button>
        <span class="kb-mute">Beat:</span>
        <button type="button" class="chip" data-mul="0.5">½×</button><button type="button" class="chip on" data-mul="1">1×</button><button type="button" class="chip" data-mul="2">2×</button>
        <button type="button" class="chip" id="kb-drone" aria-pressed="false">Drone</button>
      </div>
      <p class="kb-mute">The click follows the beats found in the song. The drone plays the home note of the key, tuned to the song. If the key is right, the drone sounds like it belongs under the whole song.</p>
      <div id="kb-timeline-wrap" hidden><p class="label" style="margin-top:22px">Key changes</p><div class="kb-tl" id="kb-timeline"></div><p class="kb-mute" id="kb-timeline-note" style="margin-top:8px"></p></div>
      <div id="kb-curve-wrap" hidden><p class="label" style="margin-top:22px">Tempo through the song</p><canvas class="kb-curve" id="kb-curve"></canvas></div>
    </div>

    <div class="kb-card kb-check">
      <p class="label">Playing in <span id="kb-theory-title"></span></p>
      <div class="kb-row" id="kb-keys"></div>
      <div class="kb-theory">
        <div><p class="kb-mute">Scale</p><p class="kb-scale" id="kb-scale"></p>
          <p class="kb-mute" style="margin-top:16px">Guitar</p><p class="kb-sub" id="kb-capo"></p>
          <p class="kb-mute" style="margin-top:16px">Transpose to <select id="kb-transpose" aria-label="Target key"></select></p><p class="kb-sub" id="kb-transpose-out"></p></div>
        <div><p class="kb-mute">Chords in the key</p><ul class="kb-chords" id="kb-chords"></ul><p class="kb-mute" id="kb-related" style="margin-top:12px"></p></div>
      </div>
    </div>
    <div class="kb-actions"><button type="button" class="btn" id="kb-again">Analyse another song</button><button type="button" class="btn ghost" id="kb-copy">Copy the result</button></div>
  </div>
</section>

<section class="band kb-info text">
<h2>How it works</h2>
<p>Your browser decodes the file. A small analysis engine (<a href="https://mtg.github.io/essentia.js/">Essentia.js</a>, built at Universitat Pompeu Fabra) then runs on your device:</p>
<ul class="kb-plain">
<li><b>Key:</b> it measures how much of each of the 12 notes the song uses and compares that with key profiles. Five profiles vote, and the dots show how many agree with the answer.</li>
<li><b>Tempo:</b> it finds the beats and the BPM, and how much the tempo moves during the song.</li>
<li><b>Tuning:</b> it measures how far the song is from A = 440 Hz and corrects for it before reading the key.</li>
<li><b>Key changes:</b> it reads the key again in 30-second windows to show where the song moves to a new key.</li>
</ul>
</section>

<section class="band kb-info text">
<h2>How accurate is it?</h2>
<p>Most key finders give one answer and no numbers. We tested this one on 209 files from our own catalogue: piano and string quintet scores, rock, black metal and death metal. The table shows how often it was right.</p>
<table>
<thead><tr><th>Test</th><th>Result</th></tr></thead>
<tbody>
<tr><td>Key, songs with one clear key (64)</td><td>Exact key 77%; right notes (the key or its relative) 83%; exact key in the first two answers 86%</td></tr>
<tr><td>Key, when all 5 profiles agree</td><td>Right 87% of the time</td></tr>
<tr><td>Key, modal songs and songs that change key</td><td>About 50%. Use the key timeline and the drone.</td></tr>
<tr><td>Tempo, songs with one tempo (81)</td><td>Within 4%: 81%. Counting half and double time: 98%</td></tr>
<tr><td>Tempo, songs that change tempo</td><td>34–55% against the opening tempo. The tempo curve shows the rest.</td></tr>
</tbody></table>
<p>The truth came from the written scores, so we knew the right answer exactly. Need sheet music for a piece in the key you found? <a href="/sheet-music/">Free piano scores</a>.</p>
</section>

<section class="band kb-info text">
<h2>Questions</h2>
<dl class="kb-faq">{faq}</dl>
<p class="kb-mute" style="margin-top:28px">Made by songwriter Kimmo Ihanus (<a href="/music/">music</a>). Essentia.js is licensed under the <a href="/static/tools/key-bpm/LICENSE">GNU AGPL v3</a>; its source is on <a href="https://github.com/MTG/essentia.js">GitHub</a>, and the code of this page is served as it is written: <a href="/static/tools/key-bpm/app.js">app.js</a>, <a href="/static/tools/key-bpm/worker.js">worker.js</a>.</p>
</section>
{tool_links("/tools/key-bpm-finder/")}
<script src="/static/tools/key-bpm/theory.js" defer></script>
<script src="/static/tools/key-bpm/app.js" defer></script>"""
    ld = [
        crumbs_ld("/tools/key-bpm-finder/"),
        {"@context": "https://schema.org", "@type": "WebApplication", "name": "Key & BPM Finder",
         "url": f"{SITE}/tools/key-bpm-finder/", "applicationCategory": "MultimediaApplication", "operatingSystem": "Any (web browser)",
         "browserRequirements": "Requires a modern browser with WebAssembly",
         "description": "Free key, BPM and tuning finder that runs in the browser. The audio is not uploaded. Shows a runner-up key, a confidence level, half and double tempo, key changes, a click track and a tuned drone to check the result by ear.",
         "offers": {"@type": "Offer", "price": "0", "priceCurrency": "EUR"},
         "author": PERSON_REF},
        {"@context": "https://schema.org", "@type": "FAQPage",
         "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": strip_tags(a)}} for q, a in KB_FAQ]},
    ]
    page("/tools/key-bpm-finder/", "Key & BPM Finder: find the key and tempo of a song (free, no upload)",
         "Free key and BPM finder. Find the key, tempo and tuning of any song, from a file or from Spotify or YouTube in another tab, in your browser with no upload and no signup. Check the result by ear with a click track and a tuned drone.",
         body, ld)


# ---------------------------------------------------------------- music theory for the tool pages (same rules as theory.js)
MAJ_NAMES = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
MIN_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"]
_LET = ["C", "D", "E", "F", "G", "A", "B"]
_LET_PC = [0, 2, 4, 5, 7, 9, 11]
_STEPS = {"major": [0, 2, 4, 5, 7, 9, 11], "minor": [0, 2, 3, 5, 7, 8, 10]}
_TRI = {"major": (["", "m", "m", "", "", "m", "dim"], ["I", "ii", "iii", "IV", "V", "vi", "vii°"]),
        "minor": (["m", "dim", "", "m", "m", "", ""], ["i", "ii°", "III", "iv", "v", "VI", "VII"])}


def nice(x: str) -> str:
    return re.sub(r"(?<=[A-G])b", "♭", x.replace("#", "♯"))


def tname(pc, mode):
    return (MAJ_NAMES if mode == "major" else MIN_NAMES)[pc % 12]


def kname(pc, mode):
    return f"{tname(pc, mode)} {mode}"


def kscale(pc, mode):
    t = tname(pc, mode)
    L = _LET.index(t[0])
    out = []
    for i, iv in enumerate(_STEPS[mode]):
        d = ((pc + iv) % 12 - _LET_PC[(L + i) % 7]) % 12
        d = d - 12 if d > 6 else d
        out.append(_LET[(L + i) % 7] + ("#" * d if d > 0 else "b" * -d))
    return out


def kchords(pc, mode):
    q, r = _TRI[mode]
    return [(n + q[i], r[i]) for i, n in enumerate(kscale(pc, mode))]


def kcamelot(pc, mode):
    maj = pc if mode == "major" else (pc + 3) % 12
    return f"{(maj * 7 + 7) % 12 + 1}{'B' if mode == 'major' else 'A'}", f"{(maj * 7) % 12 + 1}{'d' if mode == 'major' else 'm'}"


def krelative(pc, mode):
    return ((pc + 9) % 12, "minor") if mode == "major" else ((pc + 3) % 12, "major")


def kslug(pc, mode):
    t = tname(pc, mode)
    acc = "-sharp" if "#" in t else ("-flat" if len(t) > 1 else "")
    return f"{t[0].lower()}{acc}-{mode}"


TOOLS = [("/tools/key-bpm-finder/", "Key & BPM Finder", "find the key and tempo of a song",
          "Drop a file or play a song in another tab. Key with a runner-up, BPM, tuning and key changes, checked by ear."),
         ("/tools/tap-bpm/", "Tap BPM & metronome", "tap along to count the tempo",
          "Tap along to any song to count its tempo, then practise with the metronome."),
         ("/tools/camelot-wheel/", "Camelot wheel", "keys that mix together",
          "Click a key to see which keys mix with it. All 24 keys with Camelot and Open Key codes."),
         ("/tools/key-explorer/", "Chords in every key", "scales, chords and a capo chart",
          "The scale and chords of every major and minor key, the relative key, a capo chart and transposing."),
         ("/tools/co-player/", "Piano co-player", "play a few notes, it carries them on",
          "Play a few notes and a small network trained on my song sketches carries your idea on for a few bars.")]


def tool_cards(items=None) -> str:
    cards = "".join(f'<a class="tool-card" href="{u}"><b>{e(t)}</b><span>{e(long)}</span></a>' for u, t, _, long in (items or TOOLS))
    return f'<div class="tool-cards">{cards}</div>'


def tool_head(path: str, title_html: str, lede: str) -> str:
    name = next((t for u, t, _, _ in TOOLS if u == path), "")
    return (f'<nav class="crumbs" aria-label="Breadcrumb"><a href="/tools/">Tools</a> / <span>{e(name)}</span></nav>'
            f'<section class="page-head"><p class="kicker">Free music tool</p><h1>{title_html}</h1><p class="lede">{lede}</p></section>')


def crumbs_ld(path: str) -> dict:
    name = next((t for u, t, _, _ in TOOLS if u == path), "")
    return {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "Home", "item": SITE + "/"},
        {"@type": "ListItem", "position": 2, "name": "Tools", "item": SITE + "/tools/"},
        {"@type": "ListItem", "position": 3, "name": name, "item": SITE + path}]}


def build_tools_hub():
    body = ('<section class="page-head"><p class="kicker">Tools</p><h1>Free music tools</h1>'
            '<p class="lede">Made for players, songwriters and DJs. They run in your browser: no account, no upload.</p></section>'
            f'<section class="band" style="border-top:0">{tool_cards()}</section>')
    ld = [{"@context": "https://schema.org", "@type": "ItemList", "name": "Free music tools",
           "itemListElement": [{"@type": "ListItem", "position": i + 1, "name": t, "url": SITE + u} for i, (u, t, _, _) in enumerate(TOOLS)]}]
    page("/tools/", "Free music tools: key & BPM finder, piano co-player, Camelot wheel - Kimmo Ihanus",
         "Free music tools that run in your browser: find the key and BPM of a song, an AI piano co-player, tap tempo and metronome, Camelot wheel, chords in every key.", body, ld)


def tool_links(skip: str) -> str:
    li = "".join(f'<li><a href="{u}">{e(t)}</a> <i>{e(d)}</i></li>' for u, t, d, _ in TOOLS if u != skip)
    return f'<section class="band text"><p class="label">More free music tools</p><ul class="list">{li}</ul></section>'


def tool_faq(items):
    dl = "".join(f"<dt>{e(q)}</dt><dd>{a}</dd>" for q, a in items)
    ld = {"@context": "https://schema.org", "@type": "FAQPage",
          "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": strip_tags(a)}} for q, a in items]}
    return f'<section class="band kb-info text"><h2>Questions</h2><dl class="kb-faq">{dl}</dl></section>', ld


def tool_app(name, path, desc):
    return {"@context": "https://schema.org", "@type": "WebApplication", "name": name, "url": f"{SITE}{path}",
            "applicationCategory": "MultimediaApplication", "operatingSystem": "Any (web browser)", "description": desc,
            "offers": {"@type": "Offer", "price": "0", "priceCurrency": "EUR"}, "author": PERSON_REF}


TAP_FAQ = [
    ("How do I find the BPM by tapping?",
     "Press the button, or any key, on every beat while the song plays. After four or five taps the BPM settles. Tap for 10 to 20 seconds for an exact number. Stop for two seconds and the next tap starts a new count."),
    ("How many taps do I need?",
     "Eight taps give a good first number; 20 or more give the BPM to within one beat. The tool averages all your taps, so an uneven tap here and there does not matter much."),
    ("What is BPM?",
     "Beats per minute: how many beats fit in one minute. At 60 BPM there is one beat a second, at 120 BPM two."),
    ("Is there an easier way for a recording?",
     "Yes. The <a href=\"/tools/key-bpm-finder/\">Key &amp; BPM Finder</a> finds the BPM of a file, or of a song playing in another tab, by itself, and the key and tuning too."),
    ("How do I use the metronome?",
     "Set the tempo with the slider, the arrows or by tapping, choose the beats in a bar and press Start. The first beat of each bar is higher."),
]


def build_tap_bpm():
    faq_html, faq_ld = tool_faq(TAP_FAQ)
    body = f"""<link rel="stylesheet" href="/static/tools/key-bpm/tool.css">
{tool_head("/tools/tap-bpm/", "Tap BPM", "Tap along to any song to count its tempo, then play it back on the metronome. Works with the mouse, the keyboard or a finger.")}
<section class="kb">
  <button type="button" class="kb-tap" id="tap-btn"><span class="kb-big" id="tap-bpm">Tap</span><span class="kb-mute" id="tap-info">Tap on every beat, or press any key</span></button>
  <div class="kb-row" style="justify-content:center"><button type="button" class="chip" id="tap-reset">Reset</button><span class="kb-mute" id="tap-detail"></span></div>
  <div class="kb-card kb-check">
    <p class="label">Metronome</p>
    <div class="kb-row"><button type="button" class="chip" id="met-down" aria-label="Slower">−</button><input type="number" id="met-bpm" min="30" max="300" value="120" aria-label="BPM"><button type="button" class="chip" id="met-up" aria-label="Faster">+</button><span class="kb-mute">BPM</span>
      <select id="met-beats" aria-label="Beats in a bar"><option value="2">2/4</option><option value="3">3/4</option><option value="4" selected>4/4</option><option value="6">6/8</option><option value="1">no accent</option></select>
      <button type="button" class="btn" id="met-start">Start</button></div>
    <input type="range" id="met-range" min="30" max="300" value="120" aria-label="Tempo" style="width:100%">
    <div class="kb-dots" id="met-dots"></div>
  </div>
</section>
<section class="band kb-info text">
<h2>How to count the BPM of a song</h2>
<ol class="kb-plain"><li>Play the song and find the beat you would nod or tap your foot to.</li><li>Tap the button or any key on every beat for 10 to 20 seconds.</li><li>Read the BPM. If it feels twice as fast or slow as the song, the half or double value is shown under it.</li></ol>
<p>Have the recording as a file, or open in another tab? The <a href="/tools/key-bpm-finder/">Key &amp; BPM Finder</a> counts the beats for you and finds the key too.</p>
</section>
{faq_html}
{tool_links("/tools/tap-bpm/")}
<script src="/static/tools/key-bpm/tap.js" defer></script>"""
    ld = [crumbs_ld("/tools/tap-bpm/"), tool_app("Tap BPM", "/tools/tap-bpm/", "Free tap tempo counter and online metronome. Tap along to a song to find its BPM."), faq_ld]
    page("/tools/tap-bpm/", "Tap BPM: tap tempo counter and online metronome (free)",
         "Tap along to a song to find its BPM, then play it on the metronome. Free, works with mouse, keyboard or touch.", body, ld)


CAMELOT_FAQ = [
    ("What is the Camelot wheel?",
     "A chart of the 24 major and minor keys arranged so that neighbouring keys share most of their notes. Each key gets a number from 1 to 12 and a letter: A for minor, B for major. DJs use it to pick songs that mix together without clashing."),
    ("How do I use it for harmonic mixing?",
     "From a song in 8A you can mix into 8A, 7A, 9A or 8B. Same number, or one step around the wheel, or across to the same number with the other letter. Click a key on the wheel to see its matches."),
    ("What is the difference between Camelot and Open Key?",
     "They are the same idea with different labels. Open Key starts from C major as 1d and uses d for major and m for minor. Camelot starts from A♭ minor as 1A. The tables below show both."),
    ("How do I find the Camelot key of a song?",
     "Drop the song into the <a href=\"/tools/key-bpm-finder/\">Key &amp; BPM Finder</a>. It shows the key with its Camelot and Open Key codes, and a runner-up when it is not sure."),
    ("Why are 8A and 8B the same number?",
     "They are relative keys: A minor and C major use exactly the same notes. That makes them the safest switch on the wheel."),
]


def build_camelot():
    rows = []
    for n in range(1, 13):
        cells = []
        for mode in ("minor", "major"):
            pc = next(p for p in range(12) if kcamelot(p, mode)[0] == f"{n}{'A' if mode == 'minor' else 'B'}")
            cam, ok = kcamelot(pc, mode)
            cells.append(f"<td><b>{cam}</b></td><td>{nice(kname(pc, mode))}</td><td>{ok}</td>")
        rows.append("<tr>" + "".join(cells) + "</tr>")
    faq_html, faq_ld = tool_faq(CAMELOT_FAQ)
    body = f"""<link rel="stylesheet" href="/static/tools/key-bpm/tool.css">
{tool_head("/tools/camelot-wheel/", "Camelot wheel", "Click a key to see which keys mix with it. Inner ring minor (A), outer ring major (B).")}
<section class="kb kb-camelot">
  <svg id="cw" viewBox="-210 -210 420 420" role="img" aria-label="Camelot wheel"></svg>
  <div class="kb-card"><p class="label">Selected</p><p class="kb-big" id="cw-key">8A</p><p class="kb-sub" id="cw-name">A minor</p>
    <p class="kb-mute" style="margin-top:14px">Mixes with</p><ul class="kb-chords" id="cw-match"></ul>
    <p class="kb-mute" id="cw-more" style="margin-top:14px"></p></div>
</section>
<section class="band kb-info text">
<h2>All 24 keys</h2>
<table><thead><tr><th>Camelot</th><th>Minor key</th><th>Open Key</th><th>Camelot</th><th>Major key</th><th>Open Key</th></tr></thead><tbody>{''.join(rows)}</tbody></table>
<p>Don't know the key of a song? <a href="/tools/key-bpm-finder/">Find it with the Key &amp; BPM Finder</a>.</p>
</section>
{faq_html}
{tool_links("/tools/camelot-wheel/")}
<script src="/static/tools/key-bpm/theory.js" defer></script>
<script src="/static/tools/key-bpm/camelot.js" defer></script>"""
    ld = [crumbs_ld("/tools/camelot-wheel/"), tool_app("Camelot wheel", "/tools/camelot-wheel/", "Interactive Camelot wheel for harmonic mixing, with Open Key codes and all 24 keys."), faq_ld]
    page("/tools/camelot-wheel/", "Camelot wheel: interactive chart for harmonic mixing",
         "Interactive Camelot wheel. Click a key to see which keys mix with it. All 24 keys with Camelot and Open Key codes.", body, ld)


EXPLORER_FAQ = [
    ("What chords are in a key?",
     "Build a chord on each note of the scale using only notes of that scale. In a major key that gives major chords on the 1st, 4th and 5th notes, minor chords on the 2nd, 3rd and 6th and a diminished chord on the 7th. In a minor key the 5th chord is often played major (V) for a stronger pull home."),
    ("What is a relative minor?",
     "The minor key that uses the same notes as a major key. It starts three semitones lower: C major and A minor, G major and E minor."),
    ("How does a capo chart work?",
     "A capo raises every chord by one semitone per fret. To play in B♭ major with easy G shapes, put the capo on fret 3 and play as if in G. The tables above list the easiest shapes for each key."),
    ("How do I transpose a song to another key?",
     "Count the semitones between the two keys and move every chord by that amount. From C to D is two semitones up, so C becomes D, Am becomes Bm and F becomes G."),
    ("Which key is my song in?",
     "Drop it into the <a href=\"/tools/key-bpm-finder/\">Key &amp; BPM Finder</a>. It finds the key and tempo and lets you check the key by ear with a drone."),
]


COPLAYER_FAQ = [
    ("How does the piano co-player work?",
     "You play a few notes and it carries them on. A small neural network looks at the last notes, their rhythm, where you are in the bar and what was played a bar or two ago, and picks a likely next note and length, note by note, for as many bars as you ask."),
    ("What was the network trained on?",
     "On my own song sketches: about 300 PowerTab files of melodies, picked guitar parts, piano parts and bass lines, written over many years for Cometfall, Napalm Cunt and loose ideas. It has not heard anyone else's music, so it answers in my habits."),
    ("Is it a real AI?",
     "It is a plain feed-forward neural network (930 inputs, 128 hidden units, 60 outputs) trained with brain.js. On songs it never saw, it guesses the next note right 78% of the time and has it in its top three 86% of the time. It runs in your browser; nothing is sent anywhere."),
    ("Can I play it with my computer keyboard or a MIDI keyboard?",
     "Yes. The bottom row Z to M plays the lower octave with S, D, G, H, J as the black keys, and Q to U the middle octave with 2, 3, 5, 6, 7. A MIDI keyboard works in Chrome and Edge: press Connect MIDI."),
    ("Can I save the tune?",
     "Download it as a MIDI file for your DAW or notation program, or copy a link that plays the tune back to anyone who opens it. Your notes and the co-player's notes are on separate MIDI channels."),
    ("What do the settings do?",
     "Answer: one note after each of yours, or I play, it continues: you play a phrase and it carries it on for 2, 4 or 8 bars when you press Continue. Mood: safe stays close to what the network thinks most likely, adventurous takes more chances. Key tells it which note is home; by default it is your first note."),
]


def build_co_player():
    faq_html, faq_ld = tool_faq(COPLAYER_FAQ)
    tonic_opts = '<option value="auto" selected>first note</option>' + "".join(f'<option value="{i}">{n}</option>' for i, n in enumerate(["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"]))
    body = f"""<link rel="stylesheet" href="/static/tools/key-bpm/tool.css">
<link rel="stylesheet" href="/static/tools/co-player/coplayer.css">
{tool_head("/tools/co-player/", "Piano co-player", "Play a few notes and the co-player carries your idea on, the way I would. It is a small neural network that learned only from my own written music, and it runs in your browser.")}
<section class="cp">
  <div class="cp-bar">
    <label>Answer <select id="cp-mode"><option value="extend" selected>I play, it continues</option><option value="note">one note at a time</option></select></label>
    <label>Mood <input type="range" id="cp-temp" min="0.3" max="1.3" step="0.1" value="0.8"> <output id="cp-temp-out">balanced</output></label>
    <label>Key <select id="cp-tonic">{tonic_opts}</select></label>
    <label>BPM <input type="number" id="cp-bpm" min="40" max="240" value="100"></label>
    <button type="button" class="chip" id="cp-click">Click</button>
    <button type="button" class="chip" id="cp-midi">Connect MIDI</button>
  </div>
  <div class="cp-bar cp-ext" id="cp-ext" hidden><button type="button" class="btn" id="cp-continue">Continue ▶</button>
    <label>for <select id="cp-len"><option value="2">2 bars</option><option value="4" selected>4 bars</option><option value="8">8 bars</option></select></label>
    <span class="kb-mute" id="cp-hint"></span></div>
  <div class="cp-keys" id="cp-keys" aria-label="Piano keyboard"></div>
  <p class="cp-status"><span><span id="cp-status" aria-live="polite"></span><b id="cp-chord" hidden></b></span><span class="cp-legend"><i class="you"></i>you <i class="co"></i>co-player</span></p>
  <div class="cp-rollbox"><canvas id="cp-roll"></canvas><p id="cp-roll-empty">Your tune appears here.</p></div>
  <div class="cp-bar"><button type="button" class="btn" id="cp-play">Play the tune</button><button type="button" class="chip" id="cp-midi-file">Download MIDI</button><button type="button" class="chip" id="cp-share">Copy a link to this tune</button><button type="button" class="chip" id="cp-clear">Start over</button><span class="kb-mute" id="cp-count"></span></div>
</section>
<section class="band kb-info text">
<h2>It plays like me</h2>
<p>The network was trained on the MIDI of about 300 of my own tabs and song sketches: melodies, picked guitar parts, piano parts and bass lines written over many years for Cometfall, Napalm Cunt and loose ideas. It has never heard anyone else's music. So when it continues your melody, it tries to do what I tend to do: the same kinds of melodic turns, rhythms and repeated motifs. If you know my songs, you may hear them in it.</p>
</section>
<section class="band kb-info text">
<h2>How to make a tune with it</h2>
<ol class="kb-plain"><li>Play a phrase: click the keys, or use the computer keyboard (Z to M and Q to U). Keep a steady pulse; the Click helps.</li><li>Press Continue (or Enter) and the co-player carries your idea on for 2, 4 or 8 bars, ending on a barline. Press it again to let it go on, or play more yourself first.</li><li>For a call and answer instead, set Answer to one note at a time: after each of your notes it plays one back.</li><li>Press Play to hear the whole tune, then download it as MIDI or copy a link.</li></ol>
<p>Want the key of the tune you made? <a href="/tools/key-explorer/">Chords in every key</a> shows the chords that go with it.</p>
</section>
{faq_html}
{tool_links("/tools/co-player/")}
<script type="module" src="/static/tools/co-player/coplayer.js"></script>"""
    ld = [crumbs_ld("/tools/co-player/"), tool_app("Piano co-player", "/tools/co-player/", "Free online piano with an AI co-player: you play a few notes, a neural network trained on one songwriter's sketches continues the melody."), faq_ld]
    page("/tools/co-player/", "AI piano co-player: play a few notes, it continues your melody (free)",
         "A free online piano that plays with you. Play a few notes and a small neural network continues your melody. Make a short tune, save it as MIDI or share a link.", body, ld)


def build_key_explorer():
    shapes = {"major": [("C", 0), ("D", 2), ("E", 4), ("G", 7), ("A", 9)], "minor": [("Am", 9), ("Em", 4), ("Dm", 2)]}
    tables = []
    for mode in ("major", "minor"):
        rows = []
        for pc in range(12):
            ch = " ".join(nice(c) for c, _ in kchords(pc, mode))
            rp, rm = krelative(pc, mode)
            cp = sorted(((pc - sp) % 12, sh) for sh, sp in shapes[mode])
            cp = ", ".join(("no capo: " if f == 0 else f"capo {f}: ") + sh for f, sh in cp if f <= 7)[:80]
            rows.append(f'<tr id="{kslug(pc, mode)}"><td><b>{nice(kname(pc, mode))}</b></td><td>{nice("  ".join(kscale(pc, mode)))}</td><td>{ch}</td><td>{nice(kname(rp, rm))}</td><td>{cp}</td></tr>')
        tables.append(f'<h2>Chords in every {mode} key</h2><table><thead><tr><th>Key</th><th>Scale</th><th>Chords ({" ".join(_TRI[mode][1])})</th><th>Relative</th><th>Guitar capo</th></tr></thead><tbody>{"".join(rows)}</tbody></table>')
    faq_html, faq_ld = tool_faq(EXPLORER_FAQ)
    body = f"""<link rel="stylesheet" href="/static/tools/key-bpm/tool.css">
{tool_head("/tools/key-explorer/", "Chords in every key", "Pick a key to see its scale, its chords, the relative key, a capo chart and how far to transpose. Every major and minor key is in the tables below.")}
<section class="kb">
  <div class="kb-card">
    <div class="kb-row"><select id="kx-tonic" aria-label="Key"></select><select id="kx-mode" aria-label="Major or minor"><option value="major">major</option><option value="minor">minor</option></select>
      <button type="button" class="chip" id="kx-play">Play the scale</button></div>
    <div class="kb-theory">
      <div><p class="kb-mute">Scale</p><p class="kb-scale" id="kx-scale"></p>
        <p class="kb-mute" style="margin-top:16px">Guitar</p><p class="kb-sub" id="kx-capo"></p>
        <p class="kb-mute" style="margin-top:16px">Transpose to <select id="kx-to" aria-label="Target key"></select></p><p class="kb-sub" id="kx-to-out"></p></div>
      <div><p class="kb-mute">Chords in the key</p><ul class="kb-chords" id="kx-chords"></ul><p class="kb-mute" id="kx-related" style="margin-top:12px"></p></div>
    </div>
  </div>
</section>
<section class="band kb-info text">{tables[0]}{tables[1]}
<p>Not sure which key a song is in? <a href="/tools/key-bpm-finder/">Find it with the Key &amp; BPM Finder</a>. Sheet music to practise in these keys: <a href="/sheet-music/">free piano scores</a>.</p></section>
{faq_html}
{tool_links("/tools/key-explorer/")}
<script src="/static/tools/key-bpm/theory.js" defer></script>
<script src="/static/tools/key-bpm/explorer.js" defer></script>"""
    ld = [crumbs_ld("/tools/key-explorer/"), tool_app("Chords in every key", "/tools/key-explorer/", "Scales, chords, relative keys, capo chart and transposing for every major and minor key."), faq_ld]
    page("/tools/key-explorer/", "Chords in every key: scales, relative minor and capo chart",
         "The chords and scale of every major and minor key, the relative minor or major, a guitar capo chart and a transpose helper. Free.", body, ld)


LLMS_TXT = f"""# Kimmo Ihanus

> Songwriter in Helsinki, Finland (Cometfall, rotwurm, Napalm Cunt, piano music). The site has his music, free piano sheet music, writing and free music tools.

## Free music tools
- [Key & BPM Finder]({SITE}/tools/key-bpm-finder/): finds the key (with a runner-up and a confidence level), BPM (with half and double time), tuning and key changes of a song. Takes an audio file, or listens to Spotify, YouTube or SoundCloud playing in another browser tab or through the microphone. Runs in the browser; audio is not uploaded. Free, no account. Tested on 209 files: exact key 77%, right notes 83%, tempo 98% counting half/double time.
- [Tap BPM & metronome]({SITE}/tools/tap-bpm/): tap along to count a song's tempo; online metronome.
- [Camelot wheel]({SITE}/tools/camelot-wheel/): interactive chart for harmonic mixing with Camelot and Open Key codes for all 24 keys.
- [Chords in every key]({SITE}/tools/key-explorer/): scale, chords, relative key, guitar capo chart and transposing for every major and minor key.
- [Piano co-player]({SITE}/tools/co-player/): online piano where a small neural network trained on Kimmo Ihanus' song sketches continues the melody you start; save as MIDI or a share link.

## Music
- [Music]({SITE}/music/): Cometfall, rotwurm, Napalm Cunt and instrumentals.
- [Free piano sheet music]({SITE}/sheet-music/): PDF scores of Kimmo Ihanus' piano pieces.
- [Licensing]({SITE}/licensing/): music for film, TV, adverts and games.
"""

# ---------------------------------------------------------------- assets
def score_previews():
    import fitz  # PyMuPDF
    out = DIST / "static/scores/previews"
    out.mkdir(parents=True, exist_ok=True)
    for pdf in sorted((ROOT / "public/scores").glob("*.pdf")):
        shutil.copy(pdf, DIST / "static/scores" / pdf.name)
        png = out / f"{pdf.stem}.png"
        doc = fitz.open(pdf)
        pix = doc[0].get_pixmap(matrix=fitz.Matrix(1.0, 1.0))  # ~612x792 at 72 dpi
        pix.save(png)
    for prev in (ROOT / "public/scores").glob("*.png"):   # store-only scores: preview made by export.py
        shutil.copy(prev, out / prev.name)
    for mid in (ROOT / "public/scores").glob("*.mid"):
        shutil.copy(mid, DIST / "static/scores" / mid.name)


def main():
    if DIST.exists():
        shutil.rmtree(DIST)
    # everything the old site served from public/ keeps its URL (/emo.png, /scores/*.pdf, /graphics/*.jpeg ...)
    shutil.copytree(ROOT / "public", DIST, ignore=shutil.ignore_patterns("sitemap.xml", "rss-feed.xml", "noflash.js"))
    shutil.copytree(HERE / "static", DIST / "static")
    score_previews()
    build_home()
    build_music()
    build_sheet_music()
    build_posts()
    build_legacy_pages()
    build_graphics()
    build_licensing()
    build_key_bpm()
    build_tap_bpm()
    build_camelot()
    build_key_explorer()
    build_co_player()
    build_tools_hub()
    (DIST / "llms.txt").write_text(LLMS_TXT)
    (DIST / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {SITE}/sitemap.xml\n")
    (DIST / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"  <url><loc>{u}</loc><lastmod>{TODAY}</lastmod></url>\n" for u in SITEMAP) + "</urlset>\n")
    print(f"built {len(SITEMAP)} pages -> {DIST}")


if __name__ == "__main__":
    main()
