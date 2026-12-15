"""Lädt die Figurenbilder von Chess.com, damit Screenshots von dort ohne Anlernen erkannt werden.

Die Bilder werden nur auf diesem Rechner im Ordner daten/figuren/chesscom gespeichert und
nur für die Erkennung verwendet (so wie der Browser sie beim Spielen auch lädt).
"""

from __future__ import annotations

import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .erkennung import DATEINAMEN, FIGUREN

ADRESSE = "https://images.chesscomfiles.com/chess-themes/pieces/{satz}/150/{datei}.png"
# „neo“ ist der Standard bei Chess.com, die übrigen sind dort unter Einstellungen → Figuren wählbar.
CHESSCOM_SAETZE = [
    "neo", "classic", "wood", "glass", "alpha", "game_room", "neo_wood", "icy_sea", "8_bit",
    "metal", "nature", "marble", "bubblegum", "neon", "light", "tournament", "club", "ocean",
    "sky", "space", "cases", "condal", "dash", "graffiti", "lolz", "newspaper",
    "3d_wood", "3d_staunton", "3d_plastic",
]


def _lade(satz: str, datei: str, ziel: Path) -> bool:
    try:
        with urllib.request.urlopen(ADRESSE.format(satz=satz, datei=datei), timeout=20) as antwort:
            daten = antwort.read()
    except OSError:
        return False
    if not daten.startswith(b"\x89PNG"):
        return False
    ziel.write_bytes(daten)
    return True


def fehlende_saetze() -> list[str]:
    ordner = FIGUREN / "chesscom"
    return [s for s in CHESSCOM_SAETZE if not all((ordner / s / f"{d}.png").is_file() for d in DATEINAMEN)]


def lade_chesscom(melden=print) -> int:
    """Lädt fehlende Figurensätze. Rückgabe: Anzahl der Sätze, die danach vollständig da sind."""
    fehlend = fehlende_saetze()
    if not fehlend:
        return len(CHESSCOM_SAETZE)
    melden(f"Lade Chess.com-Figurenstile für die Screenshot-Erkennung ({len(fehlend)} Stile, einmalig) ...")
    auftraege = []
    for satz in fehlend:
        ordner = FIGUREN / "chesscom" / satz
        ordner.mkdir(parents=True, exist_ok=True)
        for datei in DATEINAMEN:
            ziel = ordner / f"{datei}.png"
            if not ziel.is_file():
                auftraege.append((satz, datei, ziel))
    with ThreadPoolExecutor(max_workers=8) as pool:
        ergebnisse = list(pool.map(lambda a: _lade(*a), auftraege))
    if not any(ergebnisse):
        melden("Chess.com war nicht erreichbar. Screenshots von dort klappen erst nach dem Anlernen (siehe Anleitung).")
    vorhanden = len(CHESSCOM_SAETZE) - len(fehlende_saetze())
    return vorhanden
