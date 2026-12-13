"""Findet Stockfish auf dem Rechner oder lädt die offizielle Version herunter."""

from __future__ import annotations

import io
import os
import platform
import shutil
import stat
import subprocess
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ORDNER = Path(__file__).resolve().parent.parent / "engine"
VERSION = "sf_17.1"
DOWNLOAD = "https://github.com/official-stockfish/Stockfish/releases/download/" + VERSION + "/"

# Schnellste Variante zuerst; läuft sie auf dem Prozessor nicht, wird die nächste probiert.
VARIANTEN = {
    "Windows": [
        "stockfish-windows-x86-64-avx2.zip",
        "stockfish-windows-x86-64-sse41-popcnt.zip",
        "stockfish-windows-x86-64.zip",
    ],
    "Linux": [
        "stockfish-ubuntu-x86-64-avx2.tar",
        "stockfish-ubuntu-x86-64-sse41-popcnt.tar",
        "stockfish-ubuntu-x86-64.tar",
    ],
}


def _ist_programm(pfad: Path) -> bool:
    return pfad.is_file() and (os.name == "nt" or os.access(pfad, os.X_OK))


def funktioniert(pfad: str | Path) -> bool:
    """Startet die Engine kurz und prüft, ob sie als UCI-Engine antwortet."""
    try:
        ausgabe = subprocess.run(
            [str(pfad)],
            input="uci\nquit\n",
            capture_output=True,
            text=True,
            timeout=20,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    return "uciok" in ausgabe


def finde() -> str | None:
    """Pfad zu Stockfish: STOCKFISH_PATH, dann der Ordner engine/, dann der Systempfad."""
    eigener = os.environ.get("STOCKFISH_PATH", "").strip().strip('"')
    if eigener:
        return eigener if Path(eigener).is_file() else None
    if ORDNER.is_dir():
        for datei in sorted(ORDNER.rglob("stockfish*")):
            if _ist_programm(datei) and datei.suffix.lower() in ("", ".exe"):
                return str(datei)
    for kandidat in ("stockfish", "/usr/games/stockfish", "/opt/homebrew/bin/stockfish", "/usr/local/bin/stockfish"):
        gefunden = shutil.which(kandidat)
        if gefunden:
            return gefunden
    return None


def _entpacken(daten: bytes, name: str, ziel: Path) -> Path | None:
    """Holt nur die Engine-Datei aus dem Archiv."""
    ziel.mkdir(parents=True, exist_ok=True)
    if name.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(daten)) as archiv:
            for eintrag in archiv.infolist():
                datei = Path(eintrag.filename).name
                if datei.startswith("stockfish") and datei.endswith(".exe"):
                    pfad = ziel / datei
                    pfad.write_bytes(archiv.read(eintrag))
                    return pfad
    else:
        with tarfile.open(fileobj=io.BytesIO(daten)) as archiv:
            for eintrag in archiv.getmembers():
                datei = Path(eintrag.name).name
                if eintrag.isfile() and datei.startswith("stockfish-") and "." not in datei:
                    quelle = archiv.extractfile(eintrag)
                    if quelle is None:
                        continue
                    pfad = ziel / datei
                    pfad.write_bytes(quelle.read())
                    pfad.chmod(pfad.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
                    return pfad
    return None


def herunterladen(melden=print) -> str | None:
    """Lädt Stockfish von der offiziellen GitHub-Seite in den Ordner engine/."""
    system = platform.system()
    if platform.machine().lower() not in ("amd64", "x86_64"):
        melden(f"Für diesen Prozessor ({platform.machine()}) gibt es keinen automatischen Download.")
        return None
    for name in VARIANTEN.get(system, []):
        melden(f"Lade Stockfish herunter ({name}) ...")
        try:
            with urllib.request.urlopen(DOWNLOAD + name, timeout=120) as antwort:
                daten = antwort.read()
        except OSError as fehler:
            melden(f"Download fehlgeschlagen: {fehler}")
            return None
        pfad = _entpacken(daten, name, ORDNER)
        if pfad and funktioniert(pfad):
            melden(f"Stockfish ist bereit: {pfad}")
            return str(pfad)
        if pfad:
            pfad.unlink(missing_ok=True)
        melden("Diese Variante läuft auf deinem Prozessor nicht, probiere die nächste ...")
    if system not in VARIANTEN:
        melden("Bitte Stockfish selbst installieren (Mac: „brew install stockfish“).")
    return None
