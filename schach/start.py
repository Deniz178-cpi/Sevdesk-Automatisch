"""Startet den Brillanz-Finder: holt bei Bedarf Stockfish, startet den Server und öffnet den Browser."""

import os
import socket
import sys
import threading
import webbrowser

import uvicorn

from brillant import figurenstile, stockfish

PORT = int(os.environ.get("PORT", "8765"))


def port_belegt(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def main() -> int:
    pfad = stockfish.finde()
    if not pfad:
        print("Stockfish (die Schach-Engine) fehlt und wird einmalig heruntergeladen, ca. 80 MB ...")
        pfad = stockfish.herunterladen()
    if not pfad:
        print("Ohne Stockfish geht es nicht. Lade es von https://stockfishchess.org/download/ herunter")
        print("und lege die Datei in den Ordner „engine“ (oder setze STOCKFISH_PATH).")
        return 1
    os.environ["STOCKFISH_PATH"] = pfad
    # Figurenbilder von Chess.com für die Screenshot-Erkennung (nur beim ersten Start nötig).
    figurenstile.lade_chesscom()

    url = f"http://127.0.0.1:{PORT}/"
    if port_belegt(PORT):
        print(f"Auf Port {PORT} läuft schon etwas, vermutlich der Brillanz-Finder. Öffne {url}")
        webbrowser.open(url)
        return 0

    print()
    print(f"  Brillanz-Finder läuft: {url}")
    print("  Dieses Fenster offen lassen. Beenden mit Strg+C oder Fenster schließen.")
    print()
    if "--kein-browser" not in sys.argv:
        threading.Timer(1.5, webbrowser.open, [url]).start()
    uvicorn.run("brillant.server:app", host="127.0.0.1", port=PORT, log_level="warning")
    return 0


if __name__ == "__main__":
    sys.exit(main())
