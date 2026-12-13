"""Konsole: python -m brillant "FEN" [--zeit 3] [--mutig]"""

import argparse
import sys

import chess

from . import stockfish
from .analyse import Analysator
from .ausgabe import als_text


def main() -> int:
    parser = argparse.ArgumentParser(description="Findet den besten brillanten Zug in einer Schachstellung.")
    parser.add_argument("fen", nargs="?", default=chess.STARTING_FEN, help="Stellung als FEN (Standard: Grundstellung)")
    parser.add_argument("--zeit", type=float, default=3.0, help="Bedenkzeit pro Suchlauf in Sekunden (Standard 3)")
    parser.add_argument("--mutig", action="store_true", help="Auch spekulative Opfer empfehlen, wenn es kein brillantes gibt")
    args = parser.parse_args()

    try:
        board = chess.Board(args.fen)
    except ValueError as fehler:
        print(f"Ungültige FEN: {fehler}")
        return 2
    if not board.is_valid():
        print("Diese Stellung ist nicht regelgerecht (z. B. fehlender König oder Bauer auf der Grundreihe).")
        return 2

    pfad = stockfish.finde() or stockfish.herunterladen()
    if not pfad:
        print("Stockfish nicht gefunden. Bitte installieren oder STOCKFISH_PATH setzen.")
        return 1
    with Analysator(pfad) as analysator:
        print(als_text(analysator.analysiere(board, zeit=args.zeit, mutig=args.mutig)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
