import chess
import pytest

from brillant import stockfish
from brillant.analyse import Analysator, Zugbewertung, gewinnchance, klassifiziere

def k(san: str, cp: int, einsatz: int = 0, matt: int | None = None) -> Zugbewertung:
    return Zugbewertung(zug=chess.Move.from_uci("a2a3"), san=san, cp=cp, matt=matt, tiefe=20, pv=[], einsatz=einsatz)


def test_gewinnchance():
    assert gewinnchance(0) == pytest.approx(50)
    assert gewinnchance(300) > 70
    assert gewinnchance(-300) < 30
    assert gewinnchance(100_000) == pytest.approx(100, abs=0.1)


def test_bestes_opfer_ist_brillant():
    opfer = k("Bxh7+", 150, einsatz=2)
    ruhig = k("O-O", 40)
    art, empfehlung = klassifiziere([ruhig, opfer])
    assert art == "brillant"
    assert empfehlung is opfer


def test_fast_bestes_opfer_ist_brillant_und_wird_empfohlen():
    ruhig = k("Re1", 120)
    opfer = k("Nxf7", 105, einsatz=3)
    art, empfehlung = klassifiziere([ruhig, opfer])
    assert opfer.art == "brillant"
    assert empfehlung is opfer


def test_opfer_mit_spuerbarem_verlust_ist_spekulativ():
    ruhig = k("Re1", 100)
    opfer = k("Bxh7+", 20, einsatz=2)
    art, empfehlung = klassifiziere([ruhig, opfer])
    assert opfer.art == "spekulativ"
    assert art == "bester" and empfehlung is ruhig
    art, empfehlung = klassifiziere([ruhig, opfer], mutig=True)
    assert art == "spekulativ" and empfehlung is opfer


def test_schlechtes_opfer_ist_unkorrekt():
    ruhig = k("Re1", 30)
    opfer = k("Bxh7+", -250, einsatz=2)
    klassifiziere([ruhig, opfer])
    assert opfer.art == "unkorrekt"


def test_opfer_in_schlechter_stellung_ist_nicht_brillant():
    ruhig = k("Kh1", -320)
    opfer = k("Rxc3", -300, einsatz=2)
    klassifiziere([ruhig, opfer])
    assert opfer.art != "brillant"


def test_schon_gewonnen_ist_unnoetig():
    ruhig = k("Qd4", 900)
    opfer = k("Rxg7+", 950, einsatz=5)
    klassifiziere([ruhig, opfer])
    assert opfer.art == "unnoetig"


def test_figur_verschenken_im_gewonnenen_spiel_ist_kein_brillantes_opfer():
    ruhig = k("Qd4", 2000)
    opfer = k("Qc6", 1700, einsatz=3)  # lässt einen Springer hängen, steht aber immer noch klar besser
    art, _ = klassifiziere([ruhig, opfer])
    assert opfer.art == "unkorrekt"
    assert art == "bester"


def test_mutig_empfiehlt_auch_unnoetiges_opfer():
    ruhig = k("Qd4", 900)
    opfer = k("Rxg7+", 950, einsatz=5)
    art, empfehlung = klassifiziere([ruhig, opfer], mutig=True)
    assert art == "spekulativ" and empfehlung is opfer


def test_schnelleres_matt_ist_trotzdem_brillant():
    ruhig = k("Nf7+", 99_996, matt=4)
    opfer = k("Qg8+", 99_998, einsatz=9, matt=2)
    art, empfehlung = klassifiziere([ruhig, opfer])
    assert art == "brillant" and empfehlung is opfer


def test_grosser_abstand_ist_einziger_zug():
    bester = k("Qd2", 50)
    rest = k("Qe2", -400)
    art, empfehlung = klassifiziere([bester, rest])
    assert art == "einziger" and empfehlung is bester


ENGINE = stockfish.finde()
mit_engine = pytest.mark.skipif(ENGINE is None, reason="Stockfish nicht installiert")


@pytest.fixture(scope="module")
def analysator():
    with Analysator(ENGINE, threads=2) as a:
        yield a


@mit_engine
@pytest.mark.parametrize(
    "fen, erwartet",
    [
        # Légals Matt: 5. Sxe5!! opfert die Dame
        ("rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5", "Nxe5"),
        # Ed. Lasker – Thomas, London 1912: 11. Dxh7+!!
        ("rn3rk1/pbppq1pp/1p2pb2/4N2Q/3PN3/3B4/PPP2PPP/R3K2R w KQ - 6 11", "Qxh7+"),
        # Ersticktes Matt: Dg8+!! Txg8 Sf7#
        ("3r3k/6pp/7N/8/2Q5/8/6PP/6K1 w - - 0 1", "Qg8+"),
    ],
)
def test_findet_bekannte_brillante_zuege(analysator, fen, erwartet):
    board = chess.Board(fen)
    ergebnis = analysator.analysiere(board, zeit=1.0)
    assert ergebnis.empfehlung_art == "brillant"
    assert ergebnis.empfehlung.san == erwartet


@mit_engine
def test_grundstellung_hat_keinen_brillanten_zug(analysator):
    ergebnis = analysator.analysiere(chess.Board(), zeit=0.5)
    assert ergebnis.empfehlung_art in ("bester", "einziger")
    assert not ergebnis.brillant


@mit_engine
def test_matt_stellung(analysator):
    board = chess.Board("r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4")
    ergebnis = analysator.analysiere(board)
    assert ergebnis.status == "matt"
    assert ergebnis.empfehlung is None
