#!/usr/bin/env python3
"""Read open data from the Swedish Riksdag (data.riksdagen.se).

Standard library only. Every command prints one compact JSON object on stdout.
On failure it prints {"fel": "..."} and exits with a non-zero status.

Run `python3 riksdagen.py --help` or `python3 riksdagen.py <command> --help`.
"""

from __future__ import annotations

import argparse
import datetime as _dt
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Iterable

VERSION = "0.1.0"
BASE = "https://data.riksdagen.se"
USER_AGENT = f"riksdag-regering-plugin/{VERSION} (+https://github.com/isakskogstad/Riksdag-Regering-MCP)"
TIMEOUT = 25
RETRIES = 2

NETWORK_HELP = (
    "Kunde inte nå {host}. Om du använder Claude i webbläsaren, appen eller Cowork: "
    "tillåt webbplatserna data.riksdagen.se och g0v.se under Inställningar > Funktioner "
    "(på Team och Enterprise gör administratören det). Försök sedan igen."
)


# ---------------------------------------------------------------------------
# Errors and output
# ---------------------------------------------------------------------------


class ToolError(Exception):
    """An error with a message that tells the reader what to do next."""


def emit(data: Any) -> None:
    sys.stdout.write(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    sys.stdout.write("\n")


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

Fetcher = Callable[[str], "bytes | None"]


def _http_get(url: str) -> bytes | None:
    """GET a URL. Returns None on 404. Retries 429 and 5xx with backoff."""
    host = urllib.parse.urlsplit(url).hostname or url
    last: Exception | None = None
    for attempt in range(RETRIES + 1):
        if attempt:
            time.sleep(0.4 * 2 ** (attempt - 1))
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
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
                # A sandbox proxy that blocks the host answers like this.
                raise ToolError(NETWORK_HELP.format(host=host)) from error
            raise ToolError(f"Källan svarade {error.code} ({url}).") from error
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            last = ToolError(NETWORK_HELP.format(host=host) + f" (Tekniskt fel: {error})")
    assert last is not None
    raise last


fetch: Fetcher = _http_get  # Replaced in tests.


def fetch_json(url: str) -> Any:
    """Fetch JSON. Returns None on 404 or when the body is not JSON (the API answers bad queries with HTML)."""
    body = fetch(url)
    if body is None:
        return None
    try:
        return json.loads(body.decode("utf-8-sig"))
    except (ValueError, UnicodeDecodeError):
        return None


def build_url(path: str, params: dict[str, Any]) -> str:
    pairs: list[tuple[str, str]] = []
    for key, value in params.items():
        if value is None or value == "" or value is False:
            continue
        for item in value if isinstance(value, (list, tuple)) else [value]:
            pairs.append((key, str(item)))
    pairs.append(("utformat", "json"))
    return f"{BASE}/{path}?{urllib.parse.urlencode(pairs)}"


def get_list(path: str, params: dict[str, Any], root: str) -> dict[str, Any]:
    url = build_url(path, params)
    data = fetch_json(url)
    result = data.get(root) if isinstance(data, dict) else None
    if not result:
        raise ToolError(
            "Riksdagens API gav inget tolkbart svar. Det beror oftast på ett ogiltigt värde, t.ex. en okänd kod. "
            f"Kontrollera parametrarna med kommandot `koder`. ({url})"
        )
    return result


# ---------------------------------------------------------------------------
# Text helpers
# ---------------------------------------------------------------------------


def as_list(value: Any) -> list[Any]:
    """Riksdagen returns a bare object instead of a list when there is exactly one item."""
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def to_int(value: Any, fallback: int = 0) -> int:
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return fallback


def html_to_text(value: str | None) -> str:
    if not value:
        return ""
    text = re.sub(r"<!--.*?-->", "", value, flags=re.S)
    text = re.sub(r"<(style|script|head)\b.*?</\1>", "", text, flags=re.S | re.I)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    text = re.sub(r"</(p|div|h[1-6]|li|tr|table|blockquote|section|article)>", "\n", text, flags=re.I)
    text = re.sub(r"</(td|th)>", " ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text).replace("\r", "")
    text = re.sub("[​‌‍﻿­]", "", text)
    text = re.sub(r"[ \t ]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def excerpt(value: str | None, max_chars: int = 280) -> str | None:
    flat = re.sub(r"\s+", " ", html_to_text(value)).strip()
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
    """Drop None, empty strings, empty lists and empty dicts. Top-level empty lists are kept."""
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


def date_only(value: str | None) -> str | None:
    return value[:10] if value else None


def today() -> str:
    try:
        from zoneinfo import ZoneInfo

        return _dt.datetime.now(ZoneInfo("Europe/Stockholm")).date().isoformat()
    except Exception:  # zoneinfo data can be missing on some systems
        return _dt.date.today().isoformat()


def riksmote_for(day: str | None = None) -> str:
    year, month = (int(part) for part in (day or today()).split("-")[:2])
    start = year if month >= 9 else year - 1
    return f"{start}/{(start + 1) % 100:02d}"


def normalize_riksmote(value: str | None) -> str | None:
    if not value:
        return None
    match = re.match(r"^(\d{4})\s*[/\-–]?\s*(\d{2}|\d{4})$", value.strip())
    return f"{match.group(1)}/{match.group(2)[-2:]}" if match else value.strip()


def page_url(dok_id: str | None) -> str | None:
    return f"https://www.riksdagen.se/sv/dokument-och-lagar/dokument/_{dok_id}/" if dok_id else None


# ---------------------------------------------------------------------------
# Reference data (verified against data.riksdagen.se)
# ---------------------------------------------------------------------------

DOKUMENTTYPER = {
    "mot": "Motion",
    "prop": 'Proposition (skrivelser har subtyp "skr")',
    "bet": "Betänkande",
    "ip": "Interpellation",
    "fr": "Skriftlig fråga",
    "frs": "Svar på skriftlig fråga",
    "prot": "Protokoll från kammaren",
    "rskr": "Riksdagsskrivelse",
    "yttr": "Yttrande",
    "sou": "Statens offentliga utredningar",
    "ds": "Departementsserien",
    "dir": "Kommittédirektiv",
    "fpm": "Fakta-pm om EU-förslag",
    "sfs": "Svensk författningssamling",
    "rir": "Riksrevisionens granskningsrapport",
    "rfr": "Rapport från riksdagen",
    "urf": "Utredning från Riksdagsförvaltningen",
    "kf-lista": "EU-nämndens kallelse och föredragningslista",
    "eunprot": "EU-nämndens uppteckningar",
}

UTSKOTT = {
    "AU": "Arbetsmarknadsutskottet",
    "CU": "Civilutskottet",
    "FiU": "Finansutskottet",
    "FöU": "Försvarsutskottet",
    "JuU": "Justitieutskottet",
    "KU": "Konstitutionsutskottet",
    "KrU": "Kulturutskottet",
    "MJU": "Miljö- och jordbruksutskottet",
    "NU": "Näringsutskottet",
    "SkU": "Skatteutskottet",
    "SfU": "Socialförsäkringsutskottet",
    "SoU": "Socialutskottet",
    "TU": "Trafikutskottet",
    "UbU": "Utbildningsutskottet",
    "UU": "Utrikesutskottet",
    "UFöU": "Sammansatta utrikes- och försvarsutskottet",
    "EUN": "EU-nämnden",
}

PARTIER = {
    "S": "Socialdemokraterna",
    "M": "Moderaterna",
    "SD": "Sverigedemokraterna",
    "C": "Centerpartiet",
    "V": "Vänsterpartiet",
    "KD": "Kristdemokraterna",
    "L": "Liberalerna",
    "MP": "Miljöpartiet",
    "-": "Partilös (utan partibeteckning)",
}

KALENDER_ORGAN = {
    "kamm": "Kammaren (alla händelser)",
    "AU": "Arbetsmarknadsutskottet",
    "CU": "Civilutskottet",
    "eun": "EU-nämnden",
    "FiU": "Finansutskottet",
    "FöU": "Försvarsutskottet",
    "JuU": "Justitieutskottet",
    "KU": "Konstitutionsutskottet",
    "KrU": "Kulturutskottet",
    "MjU": "Miljö- och jordbruksutskottet",
    "NU": "Näringsutskottet",
    "SkU": "Skatteutskottet",
    "SfU": "Socialförsäkringsutskottet",
    "SoU": "Socialutskottet",
    "TU": "Trafikutskottet",
    "UbU": "Utbildningsutskottet",
    "UU": "Utrikesutskottet",
    "UFöU": "Sammansatta utrikes- och försvarsutskottet",
}

KALENDER_AKTIVITETER = {
    "ad": "Aktuell debatt",
    "al": "Allmänpolitisk debatt",
    "vo": "Beslut (votering)",
    "bl": "Bordläggning av ärenden",
    "bu": "Budgetdebatt",
    "ap": "Debatt om förslag",
    "dv": "Debatt om vårpropositionen",
    "fs": "Frågestund",
    "ar": "Information från regeringen / återrapportering",
    "ip": "Interpellationsdebatt",
    "pd": "Partiledardebatt",
    "rf": "Regeringsförklaring",
    "ro": "Riksmötets öppnande",
    "sf": "Statsministerns frågestund",
    "sd": "Särskild debatt",
    "ud": "Utrikespolitisk debatt",
    "va": "Val",
    "ou": "Öppen utfrågning",
    "st": "Öppet sammanträde",
    "os": "Öppet samråd",
    "se": "Seminarium",
    "pk": "Presskonferens",
}


def cmd_koder(_: argparse.Namespace) -> dict[str, Any]:
    return {
        "idag": today(),
        "aktuellt_riksmote": riksmote_for(),
        "dokumenttyper": DOKUMENTTYPER,
        "utskott": UTSKOTT,
        "partier": PARTIER,
        "kalender_organ": KALENDER_ORGAN,
        "kalender_aktiviteter": KALENDER_AKTIVITETER,
    }


# ---------------------------------------------------------------------------
# Dokument
# ---------------------------------------------------------------------------


def cmd_dokument(args: argparse.Namespace) -> dict[str, Any]:
    sortering = args.sortering or ("relevans" if args.sok else "datum")
    result = get_list(
        "dokumentlista/",
        {
            "sok": args.sok,
            "doktyp": ",".join(args.doktyp) if args.doktyp else None,
            "subtyp": args.subtyp,
            "rm": normalize_riksmote(args.rm),
            "org": args.utskott,  # The API ignores "organ"; the parameter is "org".
            "bet": args.beteckning,
            "nr": args.nummer,  # Likewise "nr", not "nummer".
            "parti": args.parti,
            "iid": args.iid,
            "from": args.fran,
            "tom": args.till,
            "sort": "rel" if sortering == "relevans" else "datum",
            "sortorder": "asc" if args.ordning == "stigande" else "desc",
            "p": args.sida,
            "sz": args.antal,
        },
        "dokumentlista",
    )
    sida = to_int(result.get("@sida"), 1)
    sidor = to_int(result.get("@sidor"))
    return compact(
        {
            "traffar": to_int(result.get("@traffar")),
            "sida": sida,
            "sidor": sidor,
            "nasta_sida": sida + 1 if sida < sidor else None,
            "dokument": [
                {
                    "dok_id": doc.get("dok_id"),
                    "titel": doc.get("titel"),
                    "undertitel": doc.get("undertitel"),
                    "doktyp": doc.get("doktyp"),
                    "subtyp": doc.get("subtyp") if doc.get("subtyp") != doc.get("doktyp") else None,
                    "rm": doc.get("rm"),
                    "beteckning": doc.get("beteckning"),
                    "datum": date_only(doc.get("datum")),
                    "organ": doc.get("organ"),
                    "status": doc.get("status"),
                    "sammanfattning": excerpt(doc.get("notis") or doc.get("summary")),
                    "url": page_url(doc.get("dok_id")),
                }
                for doc in as_list(result.get("dokument"))
            ],
        }
    )


def cmd_hamta(args: argparse.Namespace) -> dict[str, Any]:
    dok_id = args.dok_id.strip()
    data = fetch_json(f"{BASE}/dokumentstatus/{urllib.parse.quote(dok_id)}.json")
    status = data.get("dokumentstatus") if isinstance(data, dict) else None
    if not status or not status.get("dokument"):
        raise ToolError(
            f'Hittade inget riksdagsdokument med dok_id "{dok_id}". Sök fram rätt dok_id med kommandot `dokument` '
            '(t.ex. "HD024126").'
        )
    doc = status["dokument"]
    uppgifter = {}
    for item in as_list((status.get("dokuppgift") or {}).get("uppgift")):
        if item.get("text"):
            uppgifter[item.get("namn") or item.get("kod")] = excerpt(item["text"], 600) or ""

    text = None
    text_saknas = None
    if not args.utan_text:
        full = html_to_text(doc.get("html"))
        if full:
            text = slice_text(full, args.offset, args.max_tecken)
        else:
            text_saknas = "Dokumentet saknar text i API:et. Se bilagor (ofta PDF)."

    return compact(
        {
            "dok_id": doc.get("dok_id"),
            "titel": doc.get("titel"),
            "undertitel": doc.get("subtitel"),
            "typrubrik": doc.get("typrubrik"),
            "doktyp": doc.get("doktyp"),
            "subtyp": doc.get("subtyp") if doc.get("subtyp") != doc.get("doktyp") else None,
            "rm": doc.get("rm"),
            "beteckning": doc.get("beteckning"),
            "datum": date_only(doc.get("datum")),
            "organ": doc.get("organ"),
            "status": doc.get("status"),
            "url": page_url(doc.get("dok_id")),
            "undertecknare": [
                {
                    "namn": person.get("namn"),
                    "parti": person.get("partibet"),
                    "roll": person.get("roll"),
                    "intressent_id": person.get("intressent_id"),
                }
                for person in as_list((status.get("dokintressent") or {}).get("intressent"))
            ],
            "uppgifter": uppgifter,
            # Motions: each proposal (yrkande) and how the committee and the chamber decided.
            "forslag": [
                {
                    "nummer": item.get("nummer"),
                    "lydelse": excerpt(item.get("lydelse"), 500),
                    "utskottet": item.get("utskottet"),
                    "kammaren": item.get("kammaren"),
                    "behandlas_i": item.get("behandlas_i"),
                }
                for item in as_list((status.get("dokforslag") or {}).get("forslag"))
            ],
            # Committee reports: one entry per decision point, with votering_id when the chamber voted.
            "utskottsforslag": [
                {
                    "punkt": item.get("punkt"),
                    "rubrik": item.get("rubrik"),
                    "forslag": excerpt(item.get("forslag"), 500),
                    "beslutstyp": item.get("beslutstyp"),
                    "votering_id": item.get("votering_id") or None,
                    "reservation_partier": str(item.get("motforslag_partier") or "").replace('"', "") or None,
                }
                for item in as_list((status.get("dokutskottsforslag") or {}).get("utskottsforslag"))
            ],
            "aktiviteter": [
                {"namn": item.get("namn"), "datum": date_only(item.get("datum")), "status": item.get("status")}
                for item in as_list((status.get("dokaktivitet") or {}).get("aktivitet"))
            ],
            "bilagor": [
                {"titel": item.get("titel") or item.get("filnamn"), "filtyp": item.get("filtyp"), "url": item.get("fil_url")}
                for item in as_list((status.get("dokbilaga") or {}).get("bilaga"))
            ],
            "relaterade_dokument": [
                {
                    "typ": item.get("referenstyp"),
                    "dok_id": item.get("ref_dok_id"),
                    "doktyp": item.get("ref_dok_typ"),
                    "titel": item.get("ref_dok_titel"),
                    "undertitel": item.get("ref_dok_subtitel"),
                }
                for item in as_list((status.get("dokreferens") or {}).get("referens"))[:25]
            ],
            "text": text,
            "text_saknas": text_saknas,
        }
    )


# ---------------------------------------------------------------------------
# Ledamöter
# ---------------------------------------------------------------------------


def _full_name(person: dict[str, Any]) -> str:
    return f"{person.get('tilltalsnamn') or ''} {person.get('efternamn') or ''}".strip()


def _summary(person: dict[str, Any]) -> dict[str, Any]:
    return {
        "intressent_id": person.get("intressent_id"),
        "namn": _full_name(person),
        "parti": person.get("parti"),
        "valkrets": person.get("valkrets"),
        "status": person.get("status"),
        "fodd_ar": person.get("fodd_ar"),
        "kon": person.get("kon"),
        "bild_url": person.get("bild_url_192"),
    }


def _personlista(params: dict[str, Any]) -> list[dict[str, Any]]:
    return as_list(get_list("personlista/", params, "personlista").get("person"))


def cmd_ledamoter(args: argparse.Namespace) -> dict[str, Any]:
    if args.tidigare and not (args.namn or args.parti or args.valkrets or args.utskott):
        raise ToolError("--tidigare utan andra filter skulle hämta flera tusen personer. Ange även namn, parti, valkrets eller utskott.")
    tokens = (args.namn or "").lower().split()

    def matches(person: dict[str, Any]) -> bool:
        name = _full_name(person).lower()
        return all(token in name for token in tokens)

    def find(everyone: bool) -> list[dict[str, Any]]:
        # Without rdlstatus the API returns the 349 members serving in the chamber now.
        # "samtliga" adds ministers on leave from their seat and everyone who has left.
        base = {"parti": args.parti, "valkrets": args.valkrets, "org": args.utskott, "rdlstatus": "samtliga" if everyone else None}
        if not tokens:
            return _personlista(base)
        # The API matches first and last name separately, so query on one and filter on the rest.
        by_surname = [p for p in _personlista({**base, "enamn": tokens[-1]}) if matches(p)]
        if by_surname:
            return by_surname
        return [p for p in _personlista({**base, "fnamn": tokens[0]}) if matches(p)]

    everyone = args.tidigare
    people = find(everyone)
    widened = False
    if not people and tokens and not everyone:
        # A named person who is not serving right now is most often a minister or a former member.
        everyone = widened = True
        people = find(True)

    people.sort(key=lambda p: str(p.get("sorteringsnamn") or ""))
    return compact(
        {
            "traffar": len(people),
            "visar": min(args.antal, len(people)),
            "urval": "tjänstgörande ledamöter, statsråd och tidigare ledamöter"
            if everyone
            else "ledamöter som tjänstgör i kammaren nu (statsråd och tidigare ledamöter ingår inte)",
            "notering": "Ingen tjänstgörande ledamot matchade namnet, så sökningen utökades." if widened and people else None,
            "ledamoter": [_summary(p) for p in people[: args.antal]],
        }
    )


def cmd_ledamot(args: argparse.Namespace) -> dict[str, Any]:
    iid = args.intressent_id.strip()
    people = _personlista({"iid": iid, "rdlstatus": "samtliga"})
    if not people:
        raise ToolError(f'Hittade ingen ledamot med intressent_id "{iid}". Slå upp rätt id med kommandot `ledamoter`.')
    person = people[0]
    now = today()
    uppdrag = sorted(
        (
            {
                "organ": item.get("organ_kod"),
                "roll": item.get("roll_kod"),
                "typ": item.get("typ"),
                "status": item.get("status"),
                "from": date_only(item.get("from")),
                "tom": date_only(item.get("tom")),
                "beskrivning": " ".join(str(v) for v in as_list(item.get("uppgift")) if v),
            }
            for item in as_list((person.get("personuppdrag") or {}).get("uppdrag"))
        ),
        key=lambda item: str(item["from"] or ""),
        reverse=True,
    )
    current = [item for item in uppdrag if not item["tom"] or item["tom"] >= now]
    biografi = {}
    for item in as_list((person.get("personuppgift") or {}).get("uppgift")):
        if item.get("typ") == "bilder":
            continue
        value = " ".join(str(v) for v in as_list(item.get("uppgift")) if v)
        if value:
            biografi[item.get("kod")] = value
    return compact(
        {
            **_summary(person),
            "bild_url": person.get("bild_url_max"),
            "biografi": biografi,
            "uppdrag": uppdrag if args.alla_uppdrag else current,
            "antal_uppdrag_totalt": len(uppdrag),
            "tips": "Lägg till --alla-uppdrag för historiska uppdrag." if not args.alla_uppdrag and len(uppdrag) > len(current) else None,
        }
    )


# ---------------------------------------------------------------------------
# Anföranden
# ---------------------------------------------------------------------------


def cmd_anforanden(args: argparse.Namespace) -> dict[str, Any]:
    result = get_list(
        "anforandelista/",
        {
            "rm": normalize_riksmote(args.rm),
            "parti": args.parti,
            "iid": args.iid,
            "anftyp": "Nej" if args.utan_repliker else None,
            "p": args.sida,
            "sz": args.antal,
        },
        "anforandelista",
    )
    items = as_list(result.get("anforande"))
    return compact(
        {
            "visar": len(items),
            "sida": args.sida,
            # The API reports no total, so a full page means there may be more.
            "nasta_sida": args.sida + 1 if len(items) == args.antal else None,
            "anforanden": [
                {
                    "dok_id": item.get("dok_id"),
                    "anforande_nummer": item.get("anforande_nummer"),
                    "datum": date_only(item.get("dok_datum")),
                    "talare": item.get("talare"),
                    "parti": item.get("parti"),
                    "intressent_id": item.get("intressent_id"),
                    "debatt": item.get("avsnittsrubrik"),
                    "aktivitet": item.get("kammaraktivitet"),
                    "replik": item.get("replik") == "Y",
                    "behandlat_dok_id": item.get("rel_dok_id"),
                    "url": item.get("protokoll_url_www"),
                }
                for item in items
            ],
        }
    )


def cmd_anforande(args: argparse.Namespace) -> dict[str, Any]:
    key = f"{args.dok_id.strip()}-{str(args.nummer).strip()}"
    data = fetch_json(f"{BASE}/anforande/{urllib.parse.quote(key)}/json")
    item = data.get("anforande") if isinstance(data, dict) else None
    if not item or not item.get("anforande_id"):
        raise ToolError(
            f'Hittade inget anförande "{key}". dok_id ska vara protokollets id (t.ex. "HD09157") och nummer talarens '
            "nummer i protokollet. Båda finns i svaret från kommandot `anforanden`."
        )
    return compact(
        {
            "dok_id": item.get("dok_id"),
            "anforande_nummer": item.get("anforande_nummer"),
            "datum": date_only(item.get("dok_datum")),
            "protokoll": item.get("dok_titel"),
            "talare": item.get("talare"),
            "parti": item.get("parti"),
            "intressent_id": item.get("intressent_id"),
            "debatt": item.get("avsnittsrubrik"),
            "aktivitet": item.get("kammaraktivitet"),
            "replik": item.get("replik") == "Y",
            "behandlat_dok_id": item.get("rel_dok_id"),
            "url": item.get("protokoll_url_www"),
            "text": html_to_text(item.get("anforandetext")),
        }
    )


# ---------------------------------------------------------------------------
# Voteringar
# ---------------------------------------------------------------------------

ROSTER = {"Ja": "ja", "Nej": "nej", "Avstår": "avstar", "Frånvarande": "franvarande"}


def cmd_voteringar(args: argparse.Namespace) -> dict[str, Any]:
    antal = args.antal or (500 if args.gruppering else 50)
    result = get_list(
        "voteringlista/",
        {
            "rm": normalize_riksmote(args.rm),
            "bet": args.beteckning,
            "punkt": args.punkt,
            "parti": args.parti,
            "valkrets": args.valkrets,
            "iid": args.iid,
            "rost": args.rost,
            "gruppering": args.gruppering,
            "sz": antal,
        },
        "voteringlista",
    )
    rows = as_list(result.get("votering"))
    if args.gruppering:
        field = args.gruppering
        return compact(
            {
                "gruppering": field,
                "antal_grupper": len(rows),
                # Counts are individual votes, summed over every vote that matches the filter.
                "grupper": [{field: row.get(field), **{key: to_int(row.get(name)) for name, key in ROSTER.items()}} for row in rows],
            }
        )
    return compact(
        {
            "visar": len(rows),
            "roster": [
                {
                    "votering_id": row.get("votering_id"),
                    "rm": row.get("rm"),
                    "beteckning": row.get("beteckning"),
                    "punkt": row.get("punkt"),
                    "datum": date_only(row.get("datum") or row.get("systemdatum")),
                    "namn": row.get("namn"),
                    "parti": row.get("parti"),
                    "valkrets": row.get("valkrets"),
                    "intressent_id": row.get("intressent_id"),
                    "rost": row.get("rost"),
                    "avser": row.get("avser"),
                }
                for row in rows
            ],
        }
    )


def cmd_votering(args: argparse.Namespace) -> dict[str, Any]:
    vid = args.votering_id.strip().upper()
    data = fetch_json(f"{BASE}/votering/{urllib.parse.quote(vid)}/json")
    votering = data.get("votering") if isinstance(data, dict) else None
    votes = as_list(((votering or {}).get("dokvotering") or {}).get("votering"))
    if not votes:
        raise ToolError(
            f'Hittade ingen votering med id "{args.votering_id}". votering_id fås från kommandot `voteringar` '
            "eller från utskottsforslag i kommandot `hamta`."
        )
    doc = votering.get("dokument") or {}
    first = votes[0]
    empty = lambda: {"ja": 0, "nej": 0, "avstar": 0, "franvarande": 0}  # noqa: E731
    totalt = empty()
    per_parti: dict[str, dict[str, int]] = {}
    for vote in votes:
        key = ROSTER.get(vote.get("rost"))
        if not key:
            continue
        totalt[key] += 1
        per_parti.setdefault(vote.get("parti"), empty())[key] += 1
    utfall = "Ja" if totalt["ja"] > totalt["nej"] else "Nej" if totalt["nej"] > totalt["ja"] else "Lika"
    out = {
        "votering_id": first.get("votering_id"),
        "titel": doc.get("titel"),
        "behandlat_dok_id": first.get("dok_id"),
        "rm": first.get("rm"),
        "beteckning": first.get("beteckning"),
        "punkt": first.get("punkt"),
        "avser": first.get("avser"),
        "datum": date_only(first.get("datum")),
        "utfall": utfall,
        "totalt": totalt,
        "per_parti": [{"parti": parti, **tally} for parti, tally in sorted(per_parti.items(), key=lambda kv: str(kv[0]))],
    }
    if args.ledamoter:
        out["ledamoter"] = [
            {
                "namn": vote.get("namn"),
                "parti": vote.get("parti"),
                "valkrets": vote.get("valkrets"),
                "rost": vote.get("rost"),
                "intressent_id": vote.get("intressent_id"),
            }
            for vote in votes
        ]
    return out


# ---------------------------------------------------------------------------
# Kalender
# ---------------------------------------------------------------------------


def _calendar_time(value: str | None) -> str | None:
    match = re.match(r"^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})", value or "")
    return f"{match.group(1)}-{match.group(2)}-{match.group(3)} {match.group(4)}:{match.group(5)}" if match else None


def cmd_kalender(args: argparse.Namespace) -> dict[str, Any]:
    fran = args.fran or today()
    till = args.till
    # The endpoint answers with an HTML form unless an organ or activity is given,
    # and it ignores date parameters, so dates are filtered here.
    organ = args.organ if (args.organ or args.aktivitet) else list(KALENDER_ORGAN)
    result = get_list("kalender/", {"org": organ, "akt": args.aktivitet}, "kalenderlista")
    events = []
    for event in as_list(result.get("kalender")):
        start = _calendar_time(event.get("DTSTART"))
        day = start[:10] if start else None
        if not day or day < fran or (till and day > till):
            continue
        description = "\n".join(str(v) for v in as_list(event.get("DESCRIPTION")) if v)
        description = description.replace("\\n", "\n")
        description = re.sub(r"\\([,;])", r"\1", description)
        events.append(
            {
                "start": start,
                "slut": _calendar_time(event.get("DTEND")),
                "titel": event.get("SUMMARY"),
                "plats": event.get("LOCATION"),
                "kategorier": event.get("CATEGORIES"),
                "tidsangivelse": event.get("XRDDTSTARTSTATUS"),
                "beskrivning": excerpt(description, 400),
                "rm": event.get("XRDRM"),
            }
        )
    events.sort(key=lambda e: e["start"] or "")
    return compact(
        {
            "period": {"from": fran, "tom": till},
            "traffar": len(events),
            "visar": min(args.antal, len(events)),
            "handelser": events[: args.antal],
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


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="riksdagen.py",
        description="Hämtar öppna data från Sveriges riksdag (data.riksdagen.se). Svaret är JSON på stdout.",
    )
    parser.add_argument("--version", action="version", version=VERSION)
    sub = parser.add_subparsers(dest="command", required=True, metavar="KOMMANDO")

    p = sub.add_parser("koder", help="Koder för dokumenttyper, utskott, partier och kalendern, dagens datum och aktuellt riksmöte.")
    p.set_defaults(run=cmd_koder)

    p = sub.add_parser("dokument", help="Sök riksdagsdokument: motioner, propositioner, betänkanden, frågor, protokoll m.m.")
    p.add_argument("--sok", help='Fritext i titel och innehåll, t.ex. "kärnkraft".')
    p.add_argument("--doktyp", action="append", help="Dokumenttyp, t.ex. mot, prop, bet, ip, fr, prot. Kan upprepas.")
    p.add_argument("--subtyp", help='Undertyp, t.ex. "skr" (skrivelse, med --doktyp prop).')
    p.add_argument("--rm", help='Riksmöte, t.ex. "2025/26".')
    p.add_argument("--utskott", help="Utskott som behandlar dokumentet, t.ex. FiU, SoU, UbU.")
    p.add_argument("--beteckning", help='Betänkandebeteckning, t.ex. "FiU1" (kombinera med --rm).')
    p.add_argument("--nummer", help='Dokumentnummer inom riksmötet, t.ex. "39".')
    p.add_argument("--parti", help="Parti: S, M, SD, C, V, KD, L, MP.")
    p.add_argument("--iid", help="Ledamotens intressent_id, för dokument som ledamoten står bakom.")
    p.add_argument("--fran", type=_date, help="Från och med datum, ÅÅÅÅ-MM-DD.")
    p.add_argument("--till", type=_date, help="Till och med datum, ÅÅÅÅ-MM-DD.")
    p.add_argument("--sortering", choices=["relevans", "datum"], help="Standard: relevans med --sok, annars datum.")
    p.add_argument("--ordning", choices=["fallande", "stigande"], default="fallande")
    p.add_argument("--sida", type=_bounded(1, 500), default=1)
    p.add_argument("--antal", type=_bounded(1, 100), default=20)
    p.set_defaults(run=cmd_dokument)

    p = sub.add_parser("hamta", help="Hämta ett dokument: text, undertecknare, yrkanden, beslutspunkter, voteringar och bilagor.")
    p.add_argument("dok_id", help='Dokumentets id, t.ex. "HD024126".')
    p.add_argument("--utan-text", action="store_true", help="Bara metadata och beslut.")
    p.add_argument("--offset", type=int, default=0, help="Teckenposition att börja läsa texten från.")
    p.add_argument("--max-tecken", type=_bounded(500, 50000), default=8000)
    p.set_defaults(run=cmd_hamta)

    p = sub.add_parser("ledamoter", help="Sök ledamöter på namn, parti, valkrets eller utskott.")
    p.add_argument("--namn", help='Hela eller delar av namnet, t.ex. "Magdalena Andersson".')
    p.add_argument("--parti")
    p.add_argument("--valkrets", help='T.ex. "Stockholms kommun".')
    p.add_argument("--utskott", help="T.ex. FiU eller UbU.")
    p.add_argument("--tidigare", action="store_true", help="Ta med statsråd och tidigare ledamöter. Kräver ett annat filter.")
    p.add_argument("--antal", type=_bounded(1, 400), default=50)
    p.set_defaults(run=cmd_ledamoter)

    p = sub.add_parser("ledamot", help="Hämta en ledamots profil, biografi och uppdrag.")
    p.add_argument("intressent_id")
    p.add_argument("--alla-uppdrag", action="store_true", help="Ta med avslutade uppdrag.")
    p.set_defaults(run=cmd_ledamot)

    p = sub.add_parser("anforanden", help="Lista anföranden i kammaren per riksmöte, parti eller talare (ingen fritextsökning).")
    p.add_argument("--rm")
    p.add_argument("--parti", help="Parti. API:et skriver partier med gemener i anföranden, men båda fungerar.")
    p.add_argument("--iid", help="Talarens intressent_id.")
    p.add_argument("--utan-repliker", action="store_true")
    p.add_argument("--sida", type=_bounded(1, 500), default=1)
    p.add_argument("--antal", type=_bounded(1, 200), default=20)
    p.set_defaults(run=cmd_anforanden)

    p = sub.add_parser("anforande", help="Hämta hela texten till ett anförande.")
    p.add_argument("dok_id", help='Protokollets id, t.ex. "HD09157".')
    p.add_argument("nummer", help="Anförandets nummer i protokollet.")
    p.set_defaults(run=cmd_anforande)

    p = sub.add_parser("voteringar", help="Sök röster i voteringar, enskilda eller summerade.")
    p.add_argument("--rm")
    p.add_argument("--beteckning", help='Betänkandets beteckning, t.ex. "FiU1".')
    p.add_argument("--punkt", help="Förslagspunkt, t.ex. 1.")
    p.add_argument("--parti")
    p.add_argument("--valkrets")
    p.add_argument("--iid")
    p.add_argument("--rost", choices=list(ROSTER))
    p.add_argument("--gruppering", choices=["votering_id", "parti", "valkrets", "namn", "bet", "rm"])
    p.add_argument("--antal", type=_bounded(1, 1000), help="Standard 50, eller 500 med --gruppering.")
    p.set_defaults(run=cmd_voteringar)

    p = sub.add_parser("votering", help="Resultatet av en votering: utfall, totalsiffror och röster per parti.")
    p.add_argument("votering_id", help="Voteringens UUID.")
    p.add_argument("--ledamoter", action="store_true", help="Ta med varje ledamots röst.")
    p.set_defaults(run=cmd_votering)

    p = sub.add_parser("kalender", help="Kommande debatter, beslut, frågestunder och utskottsmöten.")
    p.add_argument("--fran", type=_date, help="Från och med datum. Standard: i dag.")
    p.add_argument("--till", type=_date)
    p.add_argument("--organ", action="append", help='Organ, t.ex. "kamm", "eun" eller "FiU". Kan upprepas. Standard: alla.')
    p.add_argument("--aktivitet", action="append", help="Aktivitetskod, t.ex. vo, ap, fs, ip, pd. Kan upprepas.")
    p.add_argument("--antal", type=_bounded(1, 300), default=50)
    p.set_defaults(run=cmd_kalender)

    return parser


def main(argv: Iterable[str] | None = None) -> int:
    args = build_parser().parse_args(list(argv) if argv is not None else None)
    try:
        emit(args.run(args))
        return 0
    except ToolError as error:
        emit({"fel": str(error)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
