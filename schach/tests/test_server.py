import pytest
from fastapi.testclient import TestClient

from brillant import stockfish
from brillant.server import app

LEGAL = "rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5"


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_startseite(client):
    antwort = client.get("/")
    assert antwort.status_code == 200
    assert "Brillanz-Finder" in antwort.text


def test_figur_svg(client):
    antwort = client.get("/figuren/wN.svg")
    assert antwort.status_code == 200
    assert antwort.headers["content-type"].startswith("image/svg+xml")
    assert client.get("/figuren/xx.svg").status_code == 404


def test_stellung_liefert_legale_zuege(client):
    daten = client.post("/api/stellung", json={"fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"}).json()
    assert daten["am_zug"] == "weiss"
    assert len(daten["zuege"]) == 20
    assert "e2e4" in daten["zuege"]


@pytest.mark.parametrize(
    "fen, text",
    [
        ("das ist keine fen", "keine gültige FEN"),
        ("8/8/8/8/8/8/8/4K3 w - - 0 1", "König"),
        ("4k3/8/8/8/8/8/8/P3K3 w - - 0 1", "Bauern"),
    ],
)
def test_ungueltige_stellungen(client, fen, text):
    antwort = client.post("/api/stellung", json={"fen": fen})
    assert antwort.status_code == 400
    assert text in antwort.json()["detail"]


def test_falsche_rochaderechte_werden_repariert(client):
    # Könige und Türme stehen nicht auf ihren Startfeldern, Rochade „KQkq“ ist unmöglich.
    daten = client.post("/api/stellung", json={"fen": "4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1"}).json()
    assert daten["fen"].split()[2] == "-"


def test_zug(client):
    daten = client.post("/api/zug", json={"fen": LEGAL, "uci": "f3e5"}).json()
    assert daten["san"] == "Nxe5"
    assert daten["am_zug"] == "schwarz"
    assert client.post("/api/zug", json={"fen": LEGAL, "uci": "e1e3"}).status_code == 400


def test_pgn(client):
    daten = client.post("/api/pgn", json={"pgn": '[White "Légal"]\n[Black "Saint Brie"]\n\n1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 *'}).json()
    assert [z["san"] for z in daten["zuege"]] == ["e4", "e5", "Nf3", "d6", "Bc4", "Bg4"]
    assert daten["titel"] == "Légal – Saint Brie"
    assert client.post("/api/pgn", json={"pgn": "1. e4 e5 2. Ke3"}).status_code == 400


@pytest.mark.skipif(stockfish.finde() is None, reason="Stockfish nicht installiert")
def test_analyse(client):
    daten = client.post("/api/analyse", json={"fen": LEGAL, "zeit": 1}).json()
    assert daten["empfehlung_art"] == "brillant"
    assert daten["empfehlung"]["san"] == "Nxe5"
    assert daten["empfehlung"]["opfer"] == "Dame gegen Bauer"
    assert daten["empfehlung"]["pv"][0] == "f3e5"
    assert len(daten["empfehlung"]["pv_fens"]) == len(daten["empfehlung"]["pv"])
