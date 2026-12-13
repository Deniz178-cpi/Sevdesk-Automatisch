"""Screenshot-Erkennung. Die Testbilder sind Screenshots von Bretten mit Seitenleisten,
Zugliste, Koordinaten und Markierung des letzten Zuges, wie auf Schachseiten üblich."""

import base64
from pathlib import Path

import chess
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from brillant import erkennung, server

BILDER = Path(__file__).parent / "bilder"
LASKER = "rn3rk1/pbppq1pp/1p2pb2/4N2Q/3PN3/3B4/PPP2PPP/R3K2R"
FRANZ = "r1bqk2r/pp1nbppp/2n1p3/2ppP3/3P4/2NB1N2/PPP2PPP/R1BQ1RK1"
MITTEL = "r2q1rk1/1b1nbppp/p2p1n2/1pp1p3/3PP3/2P2N1P/PPBN1PP1/R1BQR1K1"


def bild(name: str) -> Image.Image:
    return erkennung.lade_bild((BILDER / name).read_bytes())


def als_data_url(name: str) -> str:
    return "data:image/png;base64," + base64.b64encode((BILDER / name).read_bytes()).decode()


@pytest.fixture
def eigene_saetze(tmp_path, monkeypatch):
    """Angelernte Figurensätze in einem leeren Testordner statt in schach/daten."""
    monkeypatch.setattr(erkennung, "EIGENE", tmp_path / "figurensaetze")
    monkeypatch.setattr(server.zustand, "figurensaetze", None)
    return tmp_path / "figurensaetze"


@pytest.fixture(scope="module")
def standard():
    return erkennung.lade_figurensaetze()[:1]


def test_brett_wird_pixelgenau_gefunden():
    brett = erkennung.finde_brett(bild("franzoesisch_gedreht.png"))
    assert brett.x == pytest.approx(230, abs=0.5)
    assert brett.y == pytest.approx(30, abs=0.5)
    assert brett.groesse == pytest.approx(640, abs=1)


def test_stellung_und_am_zug_aus_zugmarkierung(standard):
    e = erkennung.erkenne(bild("lasker.png"), standard)
    assert e.fen().split()[0] == LASKER
    assert e.am_zug == "w"  # Schwarz hat zuletzt gezogen (De7 ist markiert)
    assert not e.gedreht
    assert not e.unsicher
    assert e.stil_bekannt


def test_gedrehtes_brett(standard):
    e = erkennung.erkenne(bild("franzoesisch_gedreht.png"), standard)
    assert e.gedreht
    assert e.fen().split()[0] == FRANZ
    assert e.am_zug == "b"  # Weiß hat rochiert: König und Turm markiert


def test_verkleinertes_jpeg_ohne_markierung(standard):
    e = erkennung.erkenne(bild("mittelspiel.jpg"), standard)
    assert e.fen().split()[0] == MITTEL
    assert e.am_zug is None


def test_kein_brett_im_bild(standard):
    leer = Image.new("RGB", (800, 500), (40, 40, 40))
    with pytest.raises(erkennung.ErkennungsFehler, match="kein Schachbrett"):
        erkennung.erkenne(leer, standard)


def test_unbekannter_stil_wird_aus_grundstellung_gelernt(eigene_saetze, standard):
    vorher = erkennung.erkenne(bild("fremder_stil_lasker.png"), standard)
    assert not vorher.stil_bekannt

    satz = erkennung.speichere_figurensatz(bild("fremder_stil_grundstellung.png"))
    assert satz.name == "Stil 1"
    assert len(satz.vorlagen) == 32
    assert (eigene_saetze / "Stil 1.png").is_file()

    nachher = erkennung.erkenne(bild("fremder_stil_lasker.png"), erkennung.lade_figurensaetze())
    assert nachher.figurensatz == "Stil 1"
    assert nachher.stil_bekannt and not nachher.unsicher
    assert nachher.fen().split()[0] == LASKER


def test_lernen_verlangt_grundstellung(eigene_saetze):
    with pytest.raises(erkennung.ErkennungsFehler, match="Grundstellung"):
        erkennung.speichere_figurensatz(bild("lasker.png"))


@pytest.fixture
def client():
    with TestClient(server.app) as c:
        yield c


def test_api_erkennen(client, eigene_saetze):
    daten = client.post("/api/erkennen", json={"bild": als_data_url("lasker.png")}).json()
    assert daten["sicher"]
    assert daten["fen"] == chess.Board(LASKER + " w KQ - 0 1").fen()
    assert daten["am_zug_grund"] == "aus der Markierung des letzten Zuges"


def test_api_lernt_unbekannten_stil_automatisch(client, eigene_saetze):
    vorher = client.post("/api/erkennen", json={"bild": als_data_url("fremder_stil_lasker.png")}).json()
    assert not vorher["sicher"] and not vorher["stil_bekannt"]

    start = client.post("/api/erkennen", json={"bild": als_data_url("fremder_stil_grundstellung.png")}).json()
    assert start["gelernt"] == "Stil 1"
    assert start["fen"] == chess.STARTING_FEN
    assert start["sicher"]

    nachher = client.post("/api/erkennen", json={"bild": als_data_url("fremder_stil_lasker.png")}).json()
    assert nachher["sicher"]
    assert nachher["fen"].split()[0] == LASKER

    namen = [s["name"] for s in client.get("/api/figurensaetze").json()]
    assert namen == ["Standard", "Stil 1"]
    assert client.delete("/api/figurensatz/Stil 1").status_code == 200
    assert client.delete("/api/figurensatz/Standard").status_code == 404


def test_api_ohne_am_zug_ist_nicht_sicher(client, eigene_saetze):
    daten = client.post("/api/erkennen", json={"bild": als_data_url("mittelspiel.jpg")}).json()
    assert daten["am_zug"] is None
    assert not daten["sicher"]
    assert daten["fen"].split()[0] == MITTEL


def test_api_kaputtes_bild(client):
    antwort = client.post("/api/erkennen", json={"bild": "data:image/png;base64,AAAA"})
    assert antwort.status_code == 400
