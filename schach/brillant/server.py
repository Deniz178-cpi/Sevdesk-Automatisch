"""Web-Oberfläche: Brett im Browser, Analyse über Stockfish auf diesem Rechner."""

from __future__ import annotations

import io
import threading
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path

import chess
import chess.pgn
import chess.svg
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from . import stockfish
from .analyse import Abgebrochen, Analysator
from .ausgabe import ergebnis_dict

STATIC = Path(__file__).parent / "static"

# Namen der Status-Flags unterscheiden sich zwischen python-chess 1.x und 2.x.
_FEHLER = [
    ("STATUS_EMPTY", "Das Brett ist leer."),
    ("STATUS_EMPTY_BOARD", "Das Brett ist leer."),
    ("STATUS_NO_WHITE_KING", "Der weiße König fehlt."),
    ("STATUS_NO_BLACK_KING", "Der schwarze König fehlt."),
    ("STATUS_MISSING_KING", "Jede Seite braucht einen König."),
    ("STATUS_TOO_MANY_KINGS", "Jede Seite darf nur einen König haben."),
    ("STATUS_PAWNS_ON_BACKRANK", "Bauern dürfen nicht auf der ersten oder achten Reihe stehen."),
    ("STATUS_OPPOSITE_CHECK", "Die Seite, die nicht am Zug ist, steht im Schach. Stimmt „am Zug“?"),
    ("STATUS_TOO_MANY_WHITE_PAWNS", "Weiß hat mehr als 8 Bauern."),
    ("STATUS_TOO_MANY_BLACK_PAWNS", "Schwarz hat mehr als 8 Bauern."),
    ("STATUS_TOO_MANY_WHITE_PIECES", "Weiß hat mehr als 16 Figuren."),
    ("STATUS_TOO_MANY_BLACK_PIECES", "Schwarz hat mehr als 16 Figuren."),
    ("STATUS_TOO_MUCH_MATERIAL", "Eine Seite hat mehr Figuren oder Bauern, als im Schach möglich sind."),
    ("STATUS_TOO_MANY_CHECKERS", "Der König steht von zu vielen Figuren gleichzeitig im Schach."),
    ("STATUS_IMPOSSIBLE_CHECK", "Dieses Schach kann in einer echten Partie nicht entstehen."),
]
FEHLERTEXTE = [(getattr(chess, name), text) for name, text in _FEHLER if hasattr(chess, name)]


class Zustand:
    analysator: Analysator | None = None
    fehler: str = ""
    abbruch: threading.Event | None = None
    lock = threading.Lock()


zustand = Zustand()


@asynccontextmanager
async def lebenszyklus(_app: FastAPI):
    pfad = stockfish.finde()
    if pfad:
        try:
            zustand.analysator = Analysator(pfad)
        except Exception as fehler:  # noqa: BLE001 – Meldung für die Oberfläche
            zustand.fehler = f"Stockfish ließ sich nicht starten: {fehler}"
    else:
        zustand.fehler = "Stockfish wurde nicht gefunden. Bitte start.bat erneut ausführen oder STOCKFISH_PATH setzen."
    yield
    if zustand.analysator:
        zustand.analysator.schliessen()


app = FastAPI(title="Brillanz-Finder", lifespan=lebenszyklus)


def lade_stellung(fen: str) -> chess.Board:
    """Liest eine FEN und repariert Kleinigkeiten (Rochaderechte, En-passant-Feld)."""
    try:
        board = chess.Board(fen.strip())
    except ValueError:
        raise HTTPException(400, "Das ist keine gültige FEN.")
    board.castling_rights = board.clean_castling_rights()
    if board.ep_square is not None and not board.has_legal_en_passant():
        board.ep_square = None
    status = board.status()
    for flag, text in FEHLERTEXTE:
        if status & flag:
            raise HTTPException(400, text)
    if not board.is_valid():
        raise HTTPException(400, "Diese Stellung ist nicht regelgerecht.")
    return board


class FenAnfrage(BaseModel):
    fen: str = Field(max_length=200)


class ZugAnfrage(FenAnfrage):
    uci: str = Field(max_length=6)


class AnalyseAnfrage(FenAnfrage):
    zeit: float = Field(2.0, ge=0.3, le=30)
    mutig: bool = False


class PgnAnfrage(BaseModel):
    pgn: str = Field(max_length=200_000)


def stellung_dict(board: chess.Board) -> dict:
    status = "ok"
    if board.is_checkmate():
        status = "matt"
    elif board.is_stalemate():
        status = "patt"
    elif board.is_insufficient_material():
        status = "remis"
    return {
        "fen": board.fen(),
        "am_zug": "weiss" if board.turn == chess.WHITE else "schwarz",
        "schach": board.is_check(),
        "status": status,
        "zuege": [z.uci() for z in board.legal_moves],
    }


@app.get("/")
def startseite() -> FileResponse:
    return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-cache"})


@lru_cache(maxsize=12)
def _figur_svg(symbol: str) -> str:
    return chess.svg.piece(chess.Piece.from_symbol(symbol))


@app.get("/figuren/{name}.svg")
def figur(name: str) -> Response:
    if len(name) != 2 or name[0] not in "wb" or name[1] not in "KQRBNP":
        raise HTTPException(404)
    symbol = name[1] if name[0] == "w" else name[1].lower()
    return Response(_figur_svg(symbol), media_type="image/svg+xml", headers={"Cache-Control": "max-age=86400"})


@app.get("/api/status")
def status() -> dict:
    a = zustand.analysator
    return {"bereit": a is not None, "engine": a.name if a else "", "fehler": zustand.fehler}


@app.post("/api/stellung")
def stellung(anfrage: FenAnfrage) -> dict:
    return stellung_dict(lade_stellung(anfrage.fen))


@app.post("/api/zug")
def zug(anfrage: ZugAnfrage) -> dict:
    board = lade_stellung(anfrage.fen)
    try:
        bewegung = chess.Move.from_uci(anfrage.uci)
    except ValueError:
        raise HTTPException(400, "Unbekannter Zug.")
    if bewegung not in board.legal_moves:
        raise HTTPException(400, "Dieser Zug ist nicht erlaubt.")
    san = board.san(bewegung)
    board.push(bewegung)
    return {"san": san, **stellung_dict(board)}


@app.post("/api/analyse")
def analyse(anfrage: AnalyseAnfrage) -> dict:
    if zustand.analysator is None:
        raise HTTPException(503, zustand.fehler or "Engine nicht bereit.")
    board = lade_stellung(anfrage.fen)
    # Eine neue Anfrage bricht die laufende ab (z. B. wenn schnell weitergezogen wird).
    abbruch = threading.Event()
    with zustand.lock:
        if zustand.abbruch is not None:
            zustand.abbruch.set()
        zustand.abbruch = abbruch
    try:
        ergebnis = zustand.analysator.analysiere(board, zeit=anfrage.zeit, mutig=anfrage.mutig, abbruch=abbruch)
    except Abgebrochen:
        return {"abgebrochen": True}
    return ergebnis_dict(ergebnis)


@app.post("/api/pgn")
def pgn(anfrage: PgnAnfrage) -> dict:
    partie = chess.pgn.read_game(io.StringIO(anfrage.pgn))
    if partie is None:
        raise HTTPException(400, "In dem Text wurde keine Partie gefunden.")
    if partie.errors:
        raise HTTPException(400, f"Die Partie enthält einen Fehler: {partie.errors[0]}")
    board = partie.board()
    start = board.fen()
    zuege = []
    for bewegung in partie.mainline_moves():
        san = board.san(bewegung)
        board.push(bewegung)
        zuege.append({"san": san, "uci": bewegung.uci(), "fen": board.fen()})
    kopf = partie.headers
    titel = " – ".join(x for x in (kopf.get("White", ""), kopf.get("Black", "")) if x and x != "?")
    return {"start": start, "zuege": zuege, "titel": titel}
