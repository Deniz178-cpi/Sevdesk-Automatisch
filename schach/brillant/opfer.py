"""Erkennt Opfer: Züge, nach denen der Gegner durch Schlagen Material gewinnen kann.

Gerechnet wird in Bauerneinheiten (Bauer 1, Springer/Läufer 3, Turm 5, Dame 9).
Für jeden Zug wird geprüft, wie viel Material der Gegner danach mit einer Folge
von Schlagzügen (und Antworten auf Schach) maximal herausholen kann. Was jeder
Zug ohnehin verliert (z. B. eine schon verlorene Figur), zählt nicht als Opfer.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import chess

WERTE = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 0,
}
MATT = 1000  # „Material“ für Matt innerhalb der Schlagfolge
MAX_TIEFE = 10  # Halbzüge der Schlagfolge
MAX_KNOTEN = 4000  # Rechenbudget pro Zug


def material(board: chess.Board, farbe: chess.Color) -> int:
    """Materialbilanz aus Sicht von `farbe`."""
    summe = 0
    for typ, wert in WERTE.items():
        summe += wert * (len(board.pieces(typ, farbe)) - len(board.pieces(typ, not farbe)))
    return summe


def schlaggewinn(board: chess.Board, zug: chess.Move) -> int:
    """Material, das `zug` sofort gewinnt (geschlagene Figur plus Umwandlung)."""
    gewinn = 0
    if board.is_en_passant(zug):
        gewinn = WERTE[chess.PAWN]
    else:
        opfer = board.piece_at(zug.to_square)
        if opfer is not None and opfer.color != board.turn:
            gewinn = WERTE[opfer.piece_type]
    if zug.promotion:
        gewinn += WERTE[zug.promotion] - WERTE[chess.PAWN]
    return gewinn


def _reihenfolge(board: chess.Board, zug: chess.Move) -> tuple[int, int]:
    """Wertvollstes Opfer mit billigstem Angreifer zuerst (MVV-LVA)."""
    angreifer = board.piece_type_at(zug.from_square) or chess.PAWN
    return (-schlaggewinn(board, zug), WERTE[angreifer])


@dataclass
class _Budget:
    knoten: int = 0


@dataclass
class Schlagfolge:
    wert: int  # Materialgewinn für die Seite am Zug (aus ihrer Sicht)
    zuege: list[chess.Move] = field(default_factory=list)


def _ruhesuche(board: chess.Board, alpha: int, beta: int, tiefe: int, budget: _Budget) -> Schlagfolge:
    """Materialgewinn der Seite am Zug, wenn beide nur schlagen (oder Schach abwehren) bzw. aufhören dürfen."""
    budget.knoten += 1
    im_schach = board.is_check()

    if im_schach:
        zuege = list(board.legal_moves)
        if not zuege:
            return Schlagfolge(-MATT)
        bester = Schlagfolge(-MATT - 1)
        if tiefe <= 0 or budget.knoten > MAX_KNOTEN:
            return Schlagfolge(0)
    else:
        bester = Schlagfolge(0)  # einfach aufhören zu schlagen
        if bester.wert >= beta or tiefe <= 0 or budget.knoten > MAX_KNOTEN:
            return bester
        zuege = list(board.generate_legal_captures())
        zuege += [
            z
            for z in board.generate_legal_moves(board.pawns, chess.BB_BACKRANKS)
            if z.promotion and not board.is_capture(z)
        ]

    alpha = max(alpha, bester.wert)
    zuege.sort(key=lambda z: _reihenfolge(board, z))
    for zug in zuege:
        gewinn = schlaggewinn(board, zug)
        board.push(zug)
        try:
            antwort = _ruhesuche(board, gewinn - beta, gewinn - alpha, tiefe - 1, budget)
        finally:
            board.pop()
        wert = gewinn - antwort.wert
        if wert > bester.wert:
            bester = Schlagfolge(wert, [zug, *antwort.zuege])
        if wert > alpha:
            alpha = wert
        if alpha >= beta:
            break
    return bester


@dataclass
class Materialrisiko:
    """Was ein Zug materiell kostet, wenn der Gegner alles schlägt, was sich lohnt."""

    zug: chess.Move
    verlust: int  # positiv = Material weg
    annahme: list[chess.Move]  # die Schlagfolge des Gegners nach dem Zug


def materialrisiko(board: chess.Board, zug: chess.Move) -> Materialrisiko:
    gewinn = schlaggewinn(board, zug)
    board.push(zug)
    try:
        if board.is_checkmate():
            return Materialrisiko(zug, -gewinn, [])
        antwort = _ruhesuche(board, -MATT - 1, MATT + 1, MAX_TIEFE, _Budget())
    finally:
        board.pop()
    return Materialrisiko(zug, antwort.wert - gewinn, antwort.zuege)


@dataclass
class Opfer:
    zug: chess.Move
    einsatz: int  # geopfertes Material in Bauerneinheiten, über das Unvermeidbare hinaus
    annahme: list[chess.Move]  # wie der Gegner das Opfer annehmen würde


def finde_opfer(board: chess.Board) -> dict[chess.Move, Opfer]:
    """Materialeinsatz aller legalen Züge. Nur Züge mit einsatz >= 2 gelten später als Figurenopfer."""
    risiken = [materialrisiko(board, zug) for zug in board.legal_moves]
    if not risiken:
        return {}
    # Was sich mit keinem Zug retten lässt, ist kein freiwilliges Opfer.
    unvermeidbar = max(0, min(r.verlust for r in risiken))
    return {r.zug: Opfer(r.zug, r.verlust - unvermeidbar, r.annahme) for r in risiken}


FIGURNAMEN = {
    chess.PAWN: "Bauer",
    chess.KNIGHT: "Springer",
    chess.BISHOP: "Läufer",
    chess.ROOK: "Turm",
    chess.QUEEN: "Dame",
    chess.KING: "König",
}


def _geschlagen(board: chess.Board, zug: chess.Move) -> int | None:
    if board.is_en_passant(zug):
        return chess.PAWN
    figur = board.piece_at(zug.to_square)
    return figur.piece_type if figur is not None and figur.color != board.turn else None


def beschreibe_opfer(board: chess.Board, opfer: Opfer) -> str:
    """Kurzer Text, was geopfert wird, z. B. „Läufer gegen Bauer“ oder „Dame“.

    Beschrieben wird der erste Schlagzug des Gegners (das Annehmen des Opfers)
    und was der Opferzug selbst schlägt.
    """
    erbeutet = _geschlagen(board, opfer.zug)
    probe = board.copy(stack=False)
    probe.push(opfer.zug)
    verloren = None
    for zug in opfer.annahme:
        if probe.turn != board.turn:
            verloren = _geschlagen(probe, zug)
            if verloren is not None:
                break
        probe.push(zug)
    if verloren is None:
        return f"{opfer.einsatz} Bauerneinheiten"
    text = FIGURNAMEN[verloren]
    if erbeutet is not None:
        text += " gegen " + FIGURNAMEN[erbeutet]
    return text
