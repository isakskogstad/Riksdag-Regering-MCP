#!/usr/bin/env python3
"""Read documents from the Swedish Government Offices (regeringen.se) through g0v.se.

Regeringskansliet has no public API. g0v.se mirrors regeringen.se as JSON lists per document
type, a Markdown copy of every page and a set of legislative chains, refreshed once a day.

Standard library only. Every command prints one compact JSON object on stdout.
On failure it prints {"fel": "..."} and exits with a non-zero status.

The per-type lists are large (up to tens of MB), so a slimmed copy is cached for 30 minutes in
the system's temporary folder. `--ingen-cache` turns that off.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Iterable

VERSION = "0.1.0"
G0V = "https://g0v.se"
WWW = "https://www.regeringen.se"
USER_AGENT = f"riksdag-regering-plugin/{VERSION} (+https://github.com/isakskogstad/Riksdag-Regering-MCP)"
TIMEOUT = 60
RETRIES = 2
LIST_TTL = 30 * 60
CODES_TTL = 6 * 60 * 60
MAX_CHAINS = 5

NETWORK_HELP = (
    "Kunde inte nå {host}. Om du använder Claude i webbläsaren, appen eller Cowork: "
    "tillåt webbplatserna g0v.se och data.riksdagen.se under Inställningar > Funktioner "
    "(på Team och Enterprise gör administratören det). Försök sedan igen."
)

# Document type key -> path on g0v.se and regeringen.se.
TYPER: dict[str, tuple[str, str]] = {
    "pressmeddelanden": ("pressmeddelanden", "Pressmeddelanden"),
    "propositioner": ("rattsliga-dokument/proposition", "Propositioner"),
    "skrivelser": ("rattsliga-dokument/skrivelse", "Skrivelser"),
    "lagradsremisser": ("rattsliga-dokument/lagradsremiss", "Lagrådsremisser"),
    "sou": ("rattsliga-dokument/statens-offentliga-utredningar", "Statens offentliga utredningar (SOU)"),
    "ds": ("rattsliga-dokument/departementsserien-och-promemorior", "Departementsserien och promemorior (Ds)"),
    "kommittedirektiv": ("rattsliga-dokument/kommittedirektiv", "Kommittédirektiv"),
    "forordningsmotiv": ("rattsliga-dokument/forordningsmotiv", "Förordningsmotiv"),
    "internationella_overenskommelser": (
        "rattsliga-dokument/sveriges-internationella-overenskommelser",
        "Sveriges internationella överenskommelser",
    ),
    "remisser": ("remisser", "Remisser"),
    "regeringsuppdrag": ("regeringsuppdrag", "Regeringsuppdrag"),
    "regeringsarenden": ("regeringsarenden", "Regeringsärenden"),
    "rapporter": ("rapporter", "Rapporter"),
    "tal": ("tal", "Tal"),
    "uttalanden": ("uttalanden", "Uttalanden"),
    "debattartiklar": ("debattartiklar", "Debattartiklar"),
    "artiklar": ("artiklar", "Artiklar"),
    "overenskommelser": ("overenskommelser-och-avtal", "Överenskommelser och avtal"),
    "faktapromemorior": ("faktapromemoria", "Faktapromemorior (EU-förslag)"),
    "informationsmaterial": ("informationsmaterial", "Informationsmaterial"),
    "kommenterade_dagordningar": ("kommenterade-dagordningar", "Kommenterade dagordningar (EU)"),
    "ud_avrader": ("ud-avrader", "UD:s reseavrådan"),
    "arendeforteckningar": ("arendeforteckningar", "Ärendeförteckningar (regeringssammanträden t.o.m. 2024)"),
    "bistandsstrategier": ("strategier-for-internationellt-bistand", "Strategier för internationellt bistånd"),
    "mr_granskningar": ("internationella-mr-granskningar-av-sverige", "Internationella MR-granskningar av Sverige"),
    "sakrad": ("sakrad", "Sakråd"),
}

# Types searched when none is given: what people usually mean by "regeringens dokument".
STANDARDTYPER = [
    "pressmeddelanden",
    "propositioner",
    "skrivelser",
    "lagradsremisser",
    "sou",
    "ds",
    "kommittedirektiv",
    "remisser",
    "regeringsuppdrag",
    "tal",
    "debattartiklar",
    "artiklar",
]

# Stage types in the chains that are not category codes in api/codes.json.
STEG_NAMN = {
    "riksdagsbeslut": "Riksdagsbeslut",
    "sfs": "Svensk författningssamling (SFS)",
    "eu-direktiv": "EU-direktiv",
    "eu-forordning": "EU-förordning",
    "eu-rambeslut": "EU-rambeslut",
}


class ToolError(Exception):
    """An error with a message that tells the reader what to do next."""


def emit(data: Any) -> None:
    sys.stdout.write(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    sys.stdout.write("\n")


# ---------------------------------------------------------------------------
# HTTP and cache
# ---------------------------------------------------------------------------

Fetcher = Callable[[str], "bytes | None"]


def _http_get(url: str) -> bytes | None:
    """GET a URL. Returns None on 404. Retries 429 and 5xx with backoff."""
    host = urllib.parse.urlsplit(url).hostname or url
    last: Exception | None = None
    for attempt in range(RETRIES + 1):
        if attempt:
            time.sleep(0.4 * 2 ** (attempt - 1))
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            if error.code == 429 or error.code >= 500:
                last = ToolError(f"Källan svarade {error.code} ({url}). Försök igen om en stund.")
                continue
            if error.code in (401, 403, 407):
                raise ToolError(NETWORK_HELP.format(host=host)) from error
            raise ToolError(f"Källan svarade {error.code} ({url}).") from error
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            last = ToolError(NETWORK_HELP.format(host=host) + f" (Tekniskt fel: {error})")
    assert last is not None
    raise last


fetch: Fetcher = _http_get  # Replaced in tests.
CACHE_ENABLED = True


def _cache_path(key: str) -> str:
    folder = os.path.join(tempfile.gettempdir(), "riksdag-regering-plugin")
    os.makedirs(folder, exist_ok=True)
    return os.path.join(folder, hashlib.sha256(key.encode()).hexdigest()[:24] + ".json")


def cached(key: str, ttl: int, load: Callable[[], Any]) -> Any:
    """Return a JSON-serialisable value from the disk cache, or load and store it."""
    if CACHE_ENABLED:
        try:
            path = _cache_path(key)
            if time.time() - os.path.getmtime(path) < ttl:
                with open(path, encoding="utf-8") as handle:
                    return json.load(handle)
        except (OSError, ValueError):
            pass
    value = load()
    if CACHE_ENABLED:
        try:
            path = _cache_path(key)
            tmp = f"{path}.{os.getpid()}.tmp"
            with open(tmp, "w", encoding="utf-8") as handle:
                json.dump(value, handle, ensure_ascii=False, separators=(",", ":"))
            os.replace(tmp, path)
        except OSError:
            pass  # A read-only temp folder only costs speed.
    return value


def fetch_json(url: str) -> Any:
    body = fetch(url)
    if body is None:
        return None
    try:
        return json.loads(body.decode("utf-8-sig"))
    except (ValueError, UnicodeDecodeError):
        return None


# ---------------------------------------------------------------------------
# Text helpers
# ---------------------------------------------------------------------------


def excerpt(value: str | None, max_chars: int = 280) -> str | None:
    if not value:
        return None
    flat = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", value))).strip()
    if not flat:
        return None
    if len(flat) <= max_chars:
        return flat
    cut = flat[:max_chars]
    space = cut.rfind(" ")
    return (cut[:space] if space > max_chars * 0.6 else cut) + "…"


def slice_text(text: str, offset: int, max_chars: int) -> dict[str, Any]:
    start = min(max(0, offset), len(text))
    end = min(len(text), start + max_chars)
    if end < len(text):
        window = text[start:end]
        boundary = max(window.rfind("\n"), window.rfind(". "))
        if boundary > max_chars * 0.7:
            end = start + boundary + 1
    out: dict[str, Any] = {"text": text[start:end], "total_chars": len(text), "offset": start}
    if end < len(text):
        out["next_offset"] = end
    return out


def compact(value: Any, top: bool = True) -> Any:
    if isinstance(value, list):
        return [item for item in (compact(item, False) for item in value) if not _empty(item)]
    if isinstance(value, dict):
        out = {}
        for key, raw in value.items():
            cleaned = compact(raw, False)
            if not _empty(cleaned) or (top and isinstance(cleaned, list)):
                out[key] = cleaned
        return out
    return value


def _empty(value: Any) -> bool:
    return value is None or value == "" or (isinstance(value, (list, dict)) and len(value) == 0)


# ---------------------------------------------------------------------------
# Data loading
# ---------------------------------------------------------------------------


def codes() -> dict[str, str]:
    def load() -> dict[str, str]:
        data = fetch_json(f"{G0V}/api/codes.json")
        return data if isinstance(data, dict) else {}

    return cached("codes", CODES_TTL, load)


def load_type(key: str) -> list[dict[str, Any]]:
    if key not in TYPER:
        raise ToolError(f'Okänd dokumenttyp "{key}". Giltiga: {", ".join(TYPER)}.')
    path, namn = TYPER[key]
    url = f"{G0V}/{path}.json"

    def load() -> list[dict[str, Any]]:
        data = fetch_json(url)
        if not isinstance(data, list):
            raise ToolError(f"g0v.se gav inget tolkbart svar för {namn} ({url}).")
        # Attachments and shortcuts are dropped to keep the cache small.
        return [
            {
                "title": item["title"],
                "url": item["url"],
                "published": item["published"],
                "updated": item.get("updated"),
                "senders": item.get("senders") or [],
                "categories": item.get("categories") or [],
                "summary": item.get("summary"),
                "id": item.get("id"),
                "chains": item.get("chains") or None,
            }
            for item in data
            if isinstance(item, dict) and item.get("title") and item.get("url") and item.get("published")
        ]

    return cached(f"type:{key}", LIST_TTL, load)


def designation_key(value: str) -> str:
    """'Prop.  2025/26:7' and 'prop 2025/26:7' compare equal."""
    return re.sub(r"[\s.]+", "", value.lower())


def is_department(name: str) -> bool:
    return bool(re.search(r"departementet$|^Statsrådsberedningen$", name))


def present(item: dict[str, Any], typ: str, names: dict[str, str]) -> dict[str, Any]:
    senders = [names[code] for code in item.get("senders") or [] if code in names]
    return {
        "titel": item["title"],
        "beteckning": item.get("id"),
        "typ": typ,
        "publicerad": item["published"],
        "uppdaterad": item.get("updated"),
        "departement": [name for name in senders if is_department(name)],
        "avsandare": [name for name in senders if not is_department(name)],
        "amnen": [names[code] for code in item.get("categories") or [] if code in names],
        "sammanfattning": excerpt(item.get("summary")),
        "url": f"{WWW}{item['url']}",
        "har_lagstiftningskedja": True if item.get("chains") else None,
    }


def collect(args: argparse.Namespace) -> tuple[list[tuple[dict[str, Any], str, bool]], dict[str, str], list[str]]:
    typer = args.typ or STANDARDTYPER
    for key in typer:
        if key not in TYPER:
            raise ToolError(f'Okänd dokumenttyp "{key}". Giltiga: {", ".join(TYPER)}.')
    tokens = (args.sok or "").lower().split()
    departement = (args.departement or "").lower()
    designation_query = designation_key(args.sok or "")
    names = codes()

    matches: list[tuple[dict[str, Any], str, bool]] = []
    failed: list[str] = []
    for typ in typer:
        try:
            items = load_type(typ)
        except ToolError:
            failed.append(typ)
            continue
        for item in items:
            published = item["published"]
            if args.fran and published < args.fran:
                continue
            if args.till and published[:10] > args.till:
                continue
            if departement:
                sender_names = [names.get(code, "").lower() for code in item.get("senders") or []]
                if not any(departement in name for name in sender_names):
                    continue
            title_hit = bool(tokens)
            if tokens:
                if len(designation_query) >= 5 and designation_key(item.get("id") or "") == designation_query:
                    title_hit = True  # An exact designation is as precise as a title hit.
                else:
                    title = item["title"].lower()
                    haystack = f"{title} {(item.get('id') or '').lower()} {(item.get('summary') or '').lower()}"
                    if not all(token in haystack for token in tokens):
                        continue
                    title_hit = all(token in title for token in tokens)
            matches.append((item, typ, title_hit))
    if failed and len(failed) == len(typer):
        raise ToolError(NETWORK_HELP.format(host="g0v.se"))
    return matches, names, failed


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------


def cmd_sok(args: argparse.Namespace) -> dict[str, Any]:
    matches, names, failed = collect(args)
    # Title matches first, then newest first.
    matches.sort(key=lambda m: m[0]["published"], reverse=True)
    matches.sort(key=lambda m: m[2], reverse=True)
    page = matches[args.offset : args.offset + args.antal]
    return compact(
        {
            "traffar": len(matches),
            "visar": len(page),
            "offset": args.offset,
            "nasta_offset": args.offset + args.antal if args.offset + args.antal < len(matches) else None,
            "kunde_inte_hamtas": failed,
            "dokument": [present(item, typ, names) for item, typ, _ in page],
        }
    )


def cmd_statistik(args: argparse.Namespace) -> dict[str, Any]:
    matches, names, failed = collect(args)
    counts: dict[str, int] = {}

    def bump(key: str) -> None:
        counts[key] = counts.get(key, 0) + 1

    for item, typ, _ in matches:
        if args.gruppering == "typ":
            bump(typ)
        elif args.gruppering == "manad":
            bump(item["published"][:7])
        elif args.gruppering == "ar":
            bump(item["published"][:4])
        else:
            departments = [names[c] for c in item.get("senders") or [] if c in names and is_department(names[c])]
            if not departments:
                bump("(inget departement angivet)")
            for name in departments:  # A document from two departments counts once for each.
                bump(name)
    if args.gruppering in ("manad", "ar"):
        groups = sorted(counts.items())
    else:
        groups = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    return compact(
        {
            "antal_dokument": len(matches),
            "gruppering": args.gruppering,
            "kunde_inte_hamtas": failed,
            "grupper": [{"grupp": key, "antal": value} for key, value in groups],
        }
    )


def to_path(value: str) -> str:
    """Accept a regeringen.se URL, a g0v.se URL or a bare path; return the path without trailing slash."""
    path = value.strip()
    match = re.match(r"^https?://(?:www\.)?(?:regeringen\.se|g0v\.se)(/.*)$", path, re.I)
    if match:
        path = match.group(1)
    elif re.match(r"^https?://", path, re.I):
        raise ToolError("Endast adresser på regeringen.se stöds. Använd url-fältet från kommandot `sok`.")
    path = re.split(r"[?#]", path)[0]
    path = re.sub(r"\.(md|json)$", "", path, flags=re.I).rstrip("/")
    if not path.startswith("/"):
        path = "/" + path
    if path == "/" or ".." in path:
        raise ToolError("Ange hela adressen till dokumentet, t.ex. url-fältet från kommandot `sok`.")
    return path


def cmd_hamta(args: argparse.Namespace) -> dict[str, Any]:
    path = to_path(args.url)
    body = fetch(f"{G0V}{path}.md")
    markdown = body.decode("utf-8", errors="replace") if body else ""
    if not markdown or re.match(r"^\s*<!doctype html", markdown, re.I):
        raise ToolError(
            f"Hittade inget dokument på {WWW}{path}/. Kontrollera adressen och använd url-fältet från kommandot `sok`. "
            "Mycket nya sidor kan saknas eftersom g0v.se uppdateras en gång per dygn."
        )
    title = re.search(r"^#\s+(.+)$", markdown, re.M)
    return compact(
        {
            "titel": title.group(1).strip() if title else None,
            "url": f"{WWW}{path}/",
            "format": "markdown",
            **slice_text(markdown.strip(), args.offset, args.max_tecken),
        }
    )


def _chains() -> dict[str, Any]:
    url = f"{G0V}/api/chains.json"

    def load() -> dict[str, Any]:
        data = fetch_json(url)
        chains = data.get("chains") if isinstance(data, dict) else None
        if not isinstance(chains, dict):
            raise ToolError(f"g0v.se gav inga tolkbara lagstiftningskedjor ({url}).")
        return chains

    return cached("chains", CODES_TTL, load)


def _documents(chain: dict[str, Any]) -> Iterable[dict[str, Any]]:
    for phase in chain.get("phases") or []:
        for actor in phase.get("actors") or []:
            for stage in actor.get("stages") or []:
                for document in stage.get("documents") or []:
                    if isinstance(document, dict) and document.get("url"):
                        yield document


def _external(url: str) -> bool:
    return bool(re.match(r"^https?://", url, re.I))


def _chain_key(url: str) -> str:
    return url.rstrip("/").lower()


def _type_of_path(path: str) -> str | None:
    best = None
    for key, (type_path, _) in TYPER.items():
        if path.startswith(f"/{type_path}/") and (best is None or len(type_path) > len(TYPER[best][0])):
            best = key
    return best


def cmd_kedja(args: argparse.Namespace) -> dict[str, Any]:
    path = to_path(args.url)
    chains = _chains()
    wanted = _chain_key(path)
    ids = [cid for cid, chain in chains.items() if any(_chain_key(d["url"]) == wanted for d in _documents(chain) if not _external(d["url"]))]
    if not ids:
        raise ToolError(
            f"{WWW}{path}/ ingår inte i någon lagstiftningskedja. Kedjor finns främst för kommittédirektiv, SOU, Ds, "
            "remisser, lagrådsremisser och propositioner. I kommandot `sok` markeras de med har_lagstiftningskedja."
        )
    selected = [chains[cid] for cid in ids[:MAX_CHAINS]]

    # The chains carry only URLs for regeringen.se documents, so titles come from the type lists.
    needed = {t for chain in selected for d in _documents(chain) if not _external(d["url"]) for t in [_type_of_path(d["url"])] if t}
    lookup: dict[str, dict[str, Any]] = {}
    for typ in needed:
        try:
            for item in load_type(typ):
                lookup[_chain_key(item["url"])] = item
        except ToolError:
            pass
    names = codes()

    def describe(document: dict[str, Any]) -> dict[str, Any]:
        if _external(document["url"]):
            return {"titel": document.get("title"), "datum": document.get("date"), "url": document["url"], "harledd": document.get("inferred") or None}
        item = lookup.get(_chain_key(document["url"])) or {}
        return {
            "titel": item.get("title") or document.get("title"),
            "beteckning": item.get("id"),
            "datum": item.get("published") or document.get("date"),
            "url": f"{WWW}{document['url'].rstrip('/')}/",
            "harledd": document.get("inferred") or None,
            "efterfragat": True if _chain_key(document["url"]) == wanted else None,
        }

    return compact(
        {
            "url": f"{WWW}{path}/",
            "antal_kedjor": len(ids),
            "visar": len(selected),
            "kedjor": [
                {
                    "faser": [
                        {
                            "fas": phase.get("name"),
                            "pagaende": phase.get("ongoing") or None,
                            "aktorer": [
                                {
                                    "aktor": actor.get("name"),
                                    "steg": [
                                        {
                                            "steg": (stage.get("type") and (names.get(stage["type"]) or STEG_NAMN.get(stage["type"])))
                                            or stage.get("name")
                                            or stage.get("type"),
                                            "dokument": [describe(d) for d in stage.get("documents") or [] if isinstance(d, dict) and d.get("url")],
                                        }
                                        for stage in actor.get("stages") or []
                                    ],
                                }
                                for actor in phase.get("actors") or []
                            ],
                        }
                        for phase in chain.get("phases") or []
                    ]
                }
                for chain in selected
            ],
        }
    )


def _arenden() -> list[dict[str, Any]]:
    url = f"{G0V}/api/regeringsarenden.json"

    def load() -> list[dict[str, Any]]:
        data = fetch_json(url)
        if not isinstance(data, list):
            raise ToolError(f"g0v.se gav inga tolkbara regeringsärenden ({url}).")
        keys = ("source", "department", "minister", "title", "agenda_number", "journal_ids", "responsible_official", "meeting_date")
        return [{k: item.get(k) for k in keys} for item in data if isinstance(item, dict) and item.get("title")]

    return cached("arenden", LIST_TTL, load)


def cmd_arenden(args: argparse.Namespace) -> dict[str, Any]:
    everything = _arenden()
    tokens = (args.sok or "").lower().split()
    departement = (args.departement or "").lower()
    statsrad = (args.statsrad or "").lower()
    diarienummer = re.sub(r"\s+", "", (args.diarienummer or "").lower())

    def keep(item: dict[str, Any]) -> bool:
        date = item.get("meeting_date") or ""
        if args.fran and date < args.fran:
            return False
        if args.till and (not date or date > args.till):
            return False
        if departement and departement not in (item.get("department") or "").lower():
            return False
        if statsrad and statsrad not in (item.get("minister") or "").lower():
            return False
        if diarienummer and not any(diarienummer in str(j).lower() for j in item.get("journal_ids") or []):
            return False
        title = (item.get("title") or "").lower()
        return all(token in title for token in tokens)

    matches = sorted((item for item in everything if keep(item)), key=lambda i: i.get("meeting_date") or "", reverse=True)
    dates = [item["meeting_date"] for item in everything if item.get("meeting_date")]
    page = matches[args.offset : args.offset + args.antal]
    return compact(
        {
            "traffar": len(matches),
            "visar": len(page),
            "offset": args.offset,
            "nasta_offset": args.offset + args.antal if args.offset + args.antal < len(matches) else None,
            "tacker_sammantraden": {"from": min(dates), "tom": max(dates)} if dates else None,
            "arenden": [
                {
                    "arende": item.get("title"),
                    "sammantrade": item.get("meeting_date"),
                    "departement": item.get("department"),
                    "statsrad": item.get("minister"),
                    "arendenummer": item.get("agenda_number"),
                    "diarienummer": item.get("journal_ids"),
                    "handlaggare": item.get("responsible_official"),
                    "forteckning": f"{WWW}{item['source']}" if item.get("source") else None,
                }
                for item in page
            ],
        }
    )


def cmd_koder(_: argparse.Namespace) -> dict[str, Any]:
    names = codes()
    status = fetch_json(f"{G0V}/api/latest_updated.json") or {}
    return compact(
        {
            "typer": {key: namn for key, (_, namn) in TYPER.items()},
            "standardtyper_vid_sokning": STANDARDTYPER,
            "departement": sorted({name for name in names.values() if is_department(name)}),
            "senast_uppdaterad": status.get("latest_updated") if isinstance(status, dict) else None,
            "antal_dokument": status.get("items") if isinstance(status, dict) else None,
        }
    )


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def _date(value: str) -> str:
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", value):
        raise argparse.ArgumentTypeError("Datum anges som ÅÅÅÅ-MM-DD")
    return value


def _bounded(low: int, high: int) -> Callable[[str], int]:
    def parse(value: str) -> int:
        number = int(value)
        if not low <= number <= high:
            raise argparse.ArgumentTypeError(f"Värdet ska vara mellan {low} och {high}")
        return number

    return parse


def _filters(p: argparse.ArgumentParser) -> None:
    p.add_argument("--sok", help='Ord som ska finnas i titel, beteckning eller sammanfattning, eller en beteckning som "Prop. 2025/26:195".')
    p.add_argument("--typ", action="append", choices=list(TYPER), metavar="TYP", help="Dokumenttyp, kan upprepas. Se `koder`. Standard: de vanligaste.")
    p.add_argument("--departement", help='Del av departementets namn, t.ex. "Finans" eller "Utbildnings".')
    p.add_argument("--fran", type=_date, help="Publicerat från och med, ÅÅÅÅ-MM-DD.")
    p.add_argument("--till", type=_date, help="Publicerat till och med, ÅÅÅÅ-MM-DD.")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="regeringen.py",
        description="Hämtar regeringens dokument från regeringen.se via g0v.se. Svaret är JSON på stdout.",
    )
    parser.add_argument("--version", action="version", version=VERSION)
    parser.add_argument("--ingen-cache", action="store_true", help="Hämta allt på nytt i stället för från den tillfälliga cachen.")
    sub = parser.add_subparsers(dest="command", required=True, metavar="KOMMANDO")

    p = sub.add_parser("sok", help="Sök pressmeddelanden, propositioner, SOU, Ds, direktiv, remisser, uppdrag, tal m.m.")
    _filters(p)
    p.add_argument("--antal", type=_bounded(1, 100), default=20)
    p.add_argument("--offset", type=int, default=0)
    p.set_defaults(run=cmd_sok)

    p = sub.add_parser("statistik", help="Räkna dokument per departement, typ, månad eller år.")
    _filters(p)
    p.add_argument("--gruppering", choices=["departement", "typ", "manad", "ar"], default="departement")
    p.set_defaults(run=cmd_statistik)

    p = sub.add_parser("hamta", help="Hämta en sida från regeringen.se som Markdown.")
    p.add_argument("url", help="Adressen på regeringen.se, t.ex. url-fältet från `sok`.")
    p.add_argument("--offset", type=int, default=0)
    p.add_argument("--max-tecken", type=_bounded(500, 50000), default=8000)
    p.set_defaults(run=cmd_hamta)

    p = sub.add_parser("kedja", help="Följ ett lagstiftningsärende från direktiv och utredning till proposition, riksdagsbeslut och SFS.")
    p.add_argument("url", help="Adressen till ett dokument i kedjan, t.ex. en SOU eller proposition på regeringen.se.")
    p.set_defaults(run=cmd_kedja)

    p = sub.add_parser("arenden", help="Sök ärenden från regeringssammanträdena (från hösten 2024).")
    p.add_argument("--sok", help="Ord som ska finnas i ärendets rubrik.")
    p.add_argument("--departement")
    p.add_argument("--statsrad", help="Del av statsrådets namn.")
    p.add_argument("--diarienummer")
    p.add_argument("--fran", type=_date)
    p.add_argument("--till", type=_date)
    p.add_argument("--antal", type=_bounded(1, 200), default=20)
    p.add_argument("--offset", type=int, default=0)
    p.set_defaults(run=cmd_arenden)

    p = sub.add_parser("koder", help="Dokumenttyper, departement och när g0v.se senast uppdaterades.")
    p.set_defaults(run=cmd_koder)
    return parser


def main(argv: Iterable[str] | None = None) -> int:
    global CACHE_ENABLED
    args = build_parser().parse_args(list(argv) if argv is not None else None)
    if args.ingen_cache:
        CACHE_ENABLED = False
    try:
        emit(args.run(args))
        return 0
    except ToolError as error:
        emit({"fel": str(error)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
