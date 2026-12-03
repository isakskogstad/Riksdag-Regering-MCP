"""Offline tests for the plugin's skill scripts. Network calls are replaced by a stub.

Run from the repository root: python3 -m unittest discover -s plugin-tests
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import pathlib
import sys
import unittest
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent / "plugin" / "skills"


def load(name: str, path: pathlib.Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


riksdagen = load("riksdagen", ROOT / "riksdagen" / "scripts" / "riksdagen.py")
regeringen = load("regeringen", ROOT / "regeringen" / "scripts" / "regeringen.py")
regeringen.CACHE_ENABLED = False


class Stub:
    """Answers URLs by the first matching prefix and records every request."""

    def __init__(self, routes: dict[str, object]):
        self.routes = routes
        self.calls: list[str] = []

    def __call__(self, url: str):
        self.calls.append(url)
        for prefix, value in self.routes.items():
            if url.startswith(prefix):
                if isinstance(value, Exception):
                    raise value
                if value is None:
                    return None
                return value.encode() if isinstance(value, str) else json.dumps(value).encode()
        raise AssertionError(f"Unexpected URL {url}")

    def query(self, index: int = -1) -> dict[str, list[str]]:
        return urllib.parse.parse_qs(urllib.parse.urlsplit(self.calls[index]).query)


def run(module, *argv: str) -> tuple[int, dict]:
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = module.main(list(argv))
    return code, json.loads(out.getvalue())


class RiksdagenTest(unittest.TestCase):
    def setUp(self):
        self.original = riksdagen.fetch

    def tearDown(self):
        riksdagen.fetch = self.original

    def test_dokument_maps_parameters_to_the_names_the_api_knows(self):
        stub = Stub({"https://data.riksdagen.se/dokumentlista/": {"dokumentlista": {
            "@traffar": "62", "@sida": "1", "@sidor": "4",
            # A single hit comes back as an object, not a list.
            "dokument": {"dok_id": "HD024126", "titel": "Kärnkraft", "doktyp": "mot", "subtyp": "mot",
                         "datum": "2025-10-03 00:00:00", "notis": "<p>Mer &amp; ny kärnkraft</p>"},
        }}})
        riksdagen.fetch = stub
        code, data = run(riksdagen, "dokument", "--sok", "kärnkraft", "--doktyp", "mot", "--utskott", "NU",
                         "--nummer", "39", "--rm", "202526")
        self.assertEqual(code, 0)
        query = stub.query()
        self.assertEqual(query["org"], ["NU"])
        self.assertEqual(query["nr"], ["39"])
        self.assertEqual(query["rm"], ["2025/26"])
        self.assertEqual(query["sort"], ["rel"])
        self.assertEqual(query["utformat"], ["json"])
        self.assertEqual(data["traffar"], 62)
        self.assertEqual(data["nasta_sida"], 2)
        self.assertEqual(data["dokument"][0]["sammanfattning"], "Mer & ny kärnkraft")
        self.assertNotIn("subtyp", data["dokument"][0])
        self.assertIn("_HD024126/", data["dokument"][0]["url"])

    def test_html_answer_becomes_an_actionable_error(self):
        riksdagen.fetch = Stub({"https://data.riksdagen.se/": "<!DOCTYPE html><html></html>"})
        code, data = run(riksdagen, "dokument", "--doktyp", "okand")
        self.assertEqual(code, 1)
        self.assertIn("koder", data["fel"])

    def test_hamta_returns_decisions_and_a_text_window(self):
        long_text = "<p>" + ("Ett stycke text. " * 800) + "</p>"
        riksdagen.fetch = Stub({"https://data.riksdagen.se/dokumentstatus/": {"dokumentstatus": {
            "dokument": {"dok_id": "HC01FiU1", "titel": "Statens budget", "doktyp": "bet", "datum": "2025-11-20", "html": long_text},
            "dokutskottsforslag": {"utskottsforslag": {"punkt": "1", "rubrik": "Ramar", "votering_id": "ABC",
                                                       "motforslag_partier": '"S","V"'}},
            "dokintressent": {"intressent": [{"namn": "A B", "partibet": "S", "roll": "undertecknare"}]},
        }}})
        code, data = run(riksdagen, "hamta", "HC01FiU1", "--max-tecken", "1000")
        self.assertEqual(code, 0)
        self.assertEqual(data["utskottsforslag"][0]["votering_id"], "ABC")
        self.assertEqual(data["utskottsforslag"][0]["reservation_partier"], "S,V")
        self.assertIn("next_offset", data["text"])
        self.assertLessEqual(len(data["text"]["text"]), 1000)

    def test_hamta_unknown_id(self):
        riksdagen.fetch = Stub({"https://data.riksdagen.se/dokumentstatus/": None})
        code, data = run(riksdagen, "hamta", "XYZ")
        self.assertEqual(code, 1)
        self.assertIn("XYZ", data["fel"])

    def test_ledamoter_widens_to_former_members(self):
        def person(first, last, iid):
            return {"tilltalsnamn": first, "efternamn": last, "intressent_id": iid, "sorteringsnamn": last}

        calls = []

        def fetch(url):
            calls.append(url)
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            if "rdlstatus" in query:
                return json.dumps({"personlista": {"person": person("Ulf", "Kristersson", "1")}}).encode()
            return json.dumps({"personlista": {"@hits": "0"}}).encode()

        riksdagen.fetch = fetch
        code, data = run(riksdagen, "ledamoter", "--namn", "Ulf Kristersson")
        self.assertEqual(code, 0)
        self.assertEqual(data["ledamoter"][0]["namn"], "Ulf Kristersson")
        self.assertIn("utökades", data["notering"])
        self.assertIn("enamn=kristersson", calls[0])

    def test_ledamoter_tidigare_needs_a_filter(self):
        code, data = run(riksdagen, "ledamoter", "--tidigare")
        self.assertEqual(code, 1)

    def test_voteringar_grouped_by_party(self):
        riksdagen.fetch = Stub({"https://data.riksdagen.se/voteringlista/": {"voteringlista": {"votering": [
            {"parti": "C", "Ja": "10", "Nej": "2", "Avstår": "1", "Frånvarande": "3"},
        ]}}})
        code, data = run(riksdagen, "voteringar", "--rm", "2025/26", "--gruppering", "parti")
        self.assertEqual(data["grupper"][0], {"parti": "C", "ja": 10, "nej": 2, "avstar": 1, "franvarande": 3})

    def test_votering_counts_per_party(self):
        votes = [
            {"votering_id": "id", "rost": "Ja", "parti": "M", "dok_id": "HC01", "datum": "2025-11-26 15:00"},
            {"rost": "Ja", "parti": "M"},
            {"rost": "Nej", "parti": "S"},
            {"rost": "Frånvarande", "parti": "S"},
        ]
        riksdagen.fetch = Stub({"https://data.riksdagen.se/votering/": {"votering": {
            "dokument": {"titel": "Budget"}, "dokvotering": {"votering": votes}}}})
        code, data = run(riksdagen, "votering", "id")
        self.assertEqual(data["utfall"], "Ja")
        self.assertEqual(data["totalt"], {"ja": 2, "nej": 1, "avstar": 0, "franvarande": 1})
        self.assertEqual([p["parti"] for p in data["per_parti"]], ["M", "S"])

    def test_kalender_filters_dates_locally_and_always_sends_an_organ(self):
        stub = Stub({"https://data.riksdagen.se/kalender/": {"kalenderlista": {"kalender": [
            {"DTSTART": "20261208T090000", "SUMMARY": "Votering", "DESCRIPTION": "Rad 1\\nRad 2\\, slut"},
            {"DTSTART": "20261201T090000", "SUMMARY": "Gammal"},
        ]}}})
        riksdagen.fetch = stub
        code, data = run(riksdagen, "kalender", "--fran", "2026-12-07")
        self.assertEqual(data["traffar"], 1)
        self.assertEqual(data["handelser"][0]["start"], "2026-12-08 09:00")
        self.assertIn("kamm", stub.query()["org"])

    def test_blocked_network_explains_what_to_allow(self):
        import urllib.error

        def blocked(url, timeout=None):
            raise urllib.error.HTTPError(url, 403, "Forbidden", {}, None)

        original = riksdagen.urllib.request.urlopen
        riksdagen.urllib.request.urlopen = blocked
        try:
            with self.assertRaises(riksdagen.ToolError) as caught:
                riksdagen._http_get("https://data.riksdagen.se/x")
        finally:
            riksdagen.urllib.request.urlopen = original
        self.assertIn("data.riksdagen.se", str(caught.exception))
        self.assertIn("Inställningar", str(caught.exception))

    def test_riksmote_for(self):
        self.assertEqual(riksdagen.riksmote_for("2026-12-03"), "2026/27")
        self.assertEqual(riksdagen.riksmote_for("2026-08-31"), "2025/26")


CODES = {"F": "Finansdepartementet", "U": "Utbildningsdepartementet", "K1": "Skola"}


def g0v_item(title, path, published, senders=("U",), **extra):
    return {"title": title, "url": path, "published": published, "senders": list(senders), "categories": ["K1"], **extra}


class RegeringenTest(unittest.TestCase):
    def setUp(self):
        self.original = regeringen.fetch

    def tearDown(self):
        regeringen.fetch = self.original

    def routes(self, **extra):
        base = {
            "https://g0v.se/api/codes.json": CODES,
            "https://g0v.se/rattsliga-dokument/proposition.json": [
                g0v_item("En ny skollag", "/rattsliga-dokument/proposition/2026/03/prop.-202526195/", "2026-03-10",
                         id="Prop. 2025/26:195", chains=["c1"]),
                g0v_item("Budget", "/rattsliga-dokument/proposition/2025/09/prop.-2025261/", "2025-09-20", senders=["F"], id="Prop. 2025/26:1"),
            ],
            "https://g0v.se/pressmeddelanden.json": [
                g0v_item("Satsning", "/pressmeddelanden/2026/11/satsning/", "2026-11-20", summary="Mer resurser till skolan"),
            ],
        }
        base.update(extra)
        return base

    def test_search_ranks_title_hits_first_and_matches_designations(self):
        regeringen.fetch = Stub(self.routes())
        code, data = run(regeringen, "sok", "--sok", "skol", "--typ", "propositioner", "--typ", "pressmeddelanden")
        self.assertEqual(code, 0)
        self.assertEqual(data["traffar"], 2)
        self.assertEqual(data["dokument"][0]["titel"], "En ny skollag")
        self.assertTrue(data["dokument"][0]["har_lagstiftningskedja"])
        self.assertEqual(data["dokument"][0]["departement"], ["Utbildningsdepartementet"])
        self.assertTrue(data["dokument"][0]["url"].startswith("https://www.regeringen.se/"))

        code, data = run(regeringen, "sok", "--sok", "prop 2025/26:195", "--typ", "propositioner")
        self.assertEqual([d["beteckning"] for d in data["dokument"]], ["Prop. 2025/26:195"])

    def test_failed_type_is_reported_not_fatal(self):
        regeringen.fetch = Stub(self.routes(**{"https://g0v.se/pressmeddelanden.json": "not json"}))
        code, data = run(regeringen, "sok", "--typ", "propositioner", "--typ", "pressmeddelanden")
        self.assertEqual(code, 0)
        self.assertEqual(data["kunde_inte_hamtas"], ["pressmeddelanden"])

    def test_statistik_per_department(self):
        regeringen.fetch = Stub(self.routes())
        code, data = run(regeringen, "statistik", "--typ", "propositioner")
        self.assertEqual(data["grupper"], [{"grupp": "Finansdepartementet", "antal": 1}, {"grupp": "Utbildningsdepartementet", "antal": 1}])
        code, data = run(regeringen, "statistik", "--typ", "propositioner", "--gruppering", "ar")
        self.assertEqual([g["grupp"] for g in data["grupper"]], ["2025", "2026"])

    def test_to_path_only_accepts_regeringen(self):
        self.assertEqual(regeringen.to_path("https://www.regeringen.se/pressmeddelanden/2026/11/x/"), "/pressmeddelanden/2026/11/x")
        self.assertEqual(regeringen.to_path("https://g0v.se/pressmeddelanden/2026/11/x.md"), "/pressmeddelanden/2026/11/x")
        for bad in ("https://example.com/x", "/a/../b", "/"):
            with self.assertRaises(regeringen.ToolError):
                regeringen.to_path(bad)

    def test_hamta_returns_markdown_window(self):
        regeringen.fetch = Stub({"https://g0v.se/pressmeddelanden/2026/11/satsning.md": "# Satsning\n\nText."})
        code, data = run(regeringen, "hamta", "https://www.regeringen.se/pressmeddelanden/2026/11/satsning/")
        self.assertEqual(data["titel"], "Satsning")
        self.assertEqual(data["url"], "https://www.regeringen.se/pressmeddelanden/2026/11/satsning/")

    def test_kedja(self):
        chains = {"chains": {"c1": {"phases": [{"name": "Proposition", "actors": [{"name": "Regeringen", "stages": [
            {"type": "K1", "documents": [{"url": "/rattsliga-dokument/proposition/2026/03/prop.-202526195/"}]},
            {"type": "riksdagsbeslut", "documents": [{"url": "https://www.riksdagen.se/x", "title": "Beslut", "date": "2026-05-01"}]},
        ]}]}]}}}
        regeringen.fetch = Stub(self.routes(**{"https://g0v.se/api/chains.json": chains}))
        code, data = run(regeringen, "kedja", "https://www.regeringen.se/rattsliga-dokument/proposition/2026/03/prop.-202526195/")
        self.assertEqual(code, 0)
        steg = data["kedjor"][0]["faser"][0]["aktorer"][0]["steg"]
        self.assertEqual(steg[0]["dokument"][0]["beteckning"], "Prop. 2025/26:195")
        self.assertTrue(steg[0]["dokument"][0]["efterfragat"])
        self.assertEqual(steg[1]["steg"], "Riksdagsbeslut")

        code, data = run(regeringen, "kedja", "/pressmeddelanden/2026/11/satsning/")
        self.assertEqual(code, 1)

    def test_arenden(self):
        arenden = [
            {"title": "Uppdrag om skolan", "department": "Utbildningsdepartementet", "minister": "Lotta Edholm",
             "meeting_date": "2026-11-26", "journal_ids": ["U2026/01234"], "source": "/arendeforteckningar/x/"},
            {"title": "Annat", "department": "Finansdepartementet", "meeting_date": "2026-11-19"},
        ]
        regeringen.fetch = Stub({"https://g0v.se/api/regeringsarenden.json": arenden})
        code, data = run(regeringen, "arenden", "--diarienummer", "u2026/01234")
        self.assertEqual(data["traffar"], 1)
        self.assertEqual(data["tacker_sammantraden"], {"from": "2026-11-19", "tom": "2026-11-26"})
        self.assertEqual(data["arenden"][0]["forteckning"], "https://www.regeringen.se/arendeforteckningar/x/")


if __name__ == "__main__":
    unittest.main()
