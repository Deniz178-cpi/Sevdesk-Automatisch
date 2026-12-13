import chess

from brillant.opfer import beschreibe_opfer, finde_opfer, material, materialrisiko


def zug(board: chess.Board, san: str) -> chess.Move:
    return board.parse_san(san)


def test_material_grundstellung_ausgeglichen():
    assert material(chess.Board(), chess.WHITE) == 0


def test_damenopfer_fuer_ersticktes_matt():
    board = chess.Board("3r3k/6pp/7N/8/2Q5/8/6PP/6K1 w - - 0 1")
    opfer = finde_opfer(board)[zug(board, "Qg8+")]
    assert opfer.einsatz >= 7
    assert beschreibe_opfer(board, opfer) == "Dame"


def test_griechisches_geschenk_ist_laeufer_gegen_bauer():
    board = chess.Board("r1bq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 8")
    opfer = finde_opfer(board)[zug(board, "Bxh7+")]
    assert opfer.einsatz == 2
    assert beschreibe_opfer(board, opfer) == "Läufer gegen Bauer"


def test_normaler_abtausch_ist_kein_opfer():
    # 1. e4 d5 2. exd5 Qxd5: Bauer gegen Bauer
    board = chess.Board("rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2")
    assert finde_opfer(board)[zug(board, "exd5")].einsatz == 0


def test_figurentausch_ist_kein_opfer():
    # Läufer schlägt Springer auf c6, Bauer schlägt zurück (danach hängt sogar e5)
    board = chess.Board("r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3")
    assert finde_opfer(board)[zug(board, "Bxc6")].einsatz <= 0


def test_angegriffene_figur_stehen_lassen_ist_opfer():
    # Die weiße Dame auf g4 ist vom Läufer c8 angegriffen; ein Bauernzug lässt sie hängen.
    board = chess.Board("rnbqkbnr/ppp2ppp/3p4/4p3/4P1Q1/8/PPPP1PPP/RNB1KBNR w KQkq - 0 3")
    opfer = finde_opfer(board)
    assert opfer[zug(board, "a3")].einsatz == 9
    assert opfer[zug(board, "Qf3")].einsatz == 0


def test_unvermeidbarer_verlust_zaehlt_nicht():
    # Der Springer auf a8 ist gefangen: Bestenfalls holt er noch einen Bauern (Sxb6).
    board = chess.Board("N7/1kp5/1p6/8/8/8/8/4K3 w - - 0 1")
    risiken = {m: materialrisiko(board, m).verlust for m in board.legal_moves}
    assert min(risiken.values()) == 2
    opfer = finde_opfer(board)
    assert opfer[zug(board, "Nxb6")].einsatz == 0
    assert opfer[zug(board, "Ke2")].einsatz == 1  # unter der Opfer-Schwelle von 2


def test_matt_ist_kein_opfer():
    board = chess.Board("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4")
    assert finde_opfer(board)[zug(board, "Qxf7#")].einsatz <= 0
