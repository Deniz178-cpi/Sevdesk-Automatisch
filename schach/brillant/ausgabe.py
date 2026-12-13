"""Wandelt Analyse-Ergebnisse in JSON (für die Web-Oberfläche) und Text (für die Konsole) um."""

from __future__ import annotations

import re

import chess

from .analyse import Ergebnis, Zugbewertung, _san_liste, bewertung_text, variante

ARTEN = {
    "brillant": "!! Brillant",
    "spekulativ": "!? Spekulatives Opfer",
    "unnoetig": "Opfer (nicht nötig)",
    "unkorrekt": "?? Opfer geht nicht auf",
    "normal": "",
}
EMPFEHLUNG = {
    "brillant": "Bester brillanter Zug",
    "spekulativ": "Kein brillanter Zug – mutiges Opfer",
    "einziger": "Kein brillanter Zug – einziger guter Zug",
    "bester": "Kein brillanter Zug – bester Zug",
}


def _weiss_sicht(board: chess.Board, k: Zugbewertung) -> tuple[int, int | None]:
    if board.turn == chess.WHITE:
        return k.cp, k.matt
    return -k.cp, (-k.matt if k.matt is not None else None)


def _fens(board: chess.Board, zuege: list[chess.Move]) -> list[str]:
    probe = board.copy(stack=False)
    fens = []
    for zug in zuege:
        if zug not in probe.legal_moves:
            break
        probe.push(zug)
        fens.append(probe.fen())
    return fens


def zug_dict(board: chess.Board, k: Zugbewertung) -> dict:
    cp, matt = _weiss_sicht(board, k)
    pv_fens = _fens(board, k.pv)
    return {
        "uci": k.zug.uci(),
        "san": k.san,
        "bewertung": bewertung_text(cp, matt),
        "cp_weiss": cp,
        "matt_weiss": matt,
        "chance": round(k.chance, 1),
        "verlust": round(k.verlust, 1),
        "tiefe": k.tiefe,
        "art": k.art,
        "art_text": ARTEN.get(k.art, ""),
        "grund": k.grund,
        "einsatz": k.einsatz if k.ist_opfer else 0,
        "opfer": k.opfer_text,
        "annahme": _san_liste(board, [k.zug, *k.annahme])[1:],
        "pv": [z.uci() for z in k.pv[: len(pv_fens)]],
        "pv_san": _san_liste(board, k.pv),
        "pv_fens": pv_fens,
        "variante": variante(board, k.pv),
    }


def ergebnis_dict(e: Ergebnis) -> dict:
    board = chess.Board(e.fen)
    return {
        "fen": e.fen,
        "am_zug": "weiss" if e.am_zug == chess.WHITE else "schwarz",
        "status": e.status,
        "hinweis": e.hinweis,
        "tiefe": e.tiefe,
        "empfehlung_art": e.empfehlung_art,
        "empfehlung_titel": EMPFEHLUNG.get(e.empfehlung_art, ""),
        "empfehlung": zug_dict(board, e.empfehlung) if e.empfehlung else None,
        "brillant": [zug_dict(board, k) for k in e.brillant],
        "spekulativ": [zug_dict(board, k) for k in e.spekulativ],
        "weitere_opfer": [zug_dict(board, k) for k in e.weitere_opfer],
        "beste": [zug_dict(board, k) for k in e.beste],
    }


def ohne_marken(text: str) -> str:
    """Entfernt die Zug-Markierungen [[...]] für die Konsole."""
    return re.sub(r"\[\[(.+?)\]\]", r"\1", text)


def als_text(e: Ergebnis) -> str:
    board = chess.Board(e.fen)
    seite = "Weiß" if e.am_zug == chess.WHITE else "Schwarz"
    zeilen = [f"Stellung: {e.fen}", f"Am Zug: {seite}", ""]
    if e.empfehlung is None:
        zeilen.append(ohne_marken(e.hinweis))
        return "\n".join(zeilen)
    k = e.empfehlung
    cp, matt = _weiss_sicht(board, k)
    zeilen.append(f"{EMPFEHLUNG.get(e.empfehlung_art, 'Empfehlung')}: {k.san}{'!!' if k.art == 'brillant' else ''}  ({bewertung_text(cp, matt)})")
    if k.opfer_text:
        zeilen.append(f"Opfer: {k.opfer_text}")
    zeilen.append(f"So setzt du ihn durch: {variante(board, k.pv)}")
    zeilen.append("")
    zeilen.append(ohne_marken(e.hinweis))
    for titel, liste in (("Brillante Züge", e.brillant), ("Spekulative Opfer", e.spekulativ), ("Weitere Opfer", e.weitere_opfer)):
        if liste:
            zeilen.append("")
            zeilen.append(f"{titel}:")
            for z in liste:
                cp, matt = _weiss_sicht(board, z)
                zeilen.append(f"  {z.san:8} {bewertung_text(cp, matt):>7}  {z.opfer_text:28} {ARTEN.get(z.art, '')}")
    zeilen.append("")
    zeilen.append(f"Engine-Bestzüge (Tiefe {e.tiefe}):")
    for z in e.beste:
        cp, matt = _weiss_sicht(board, z)
        zeilen.append(f"  {z.san:8} {bewertung_text(cp, matt):>7}  {variante(board, z.pv[:6])}")
    return "\n".join(zeilen)
