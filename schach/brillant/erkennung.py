"""Erkennt eine Schachstellung auf einem Screenshot (Lichess, Chess.com, ...).

Ablauf:
1. Brett finden: An den Feldgrenzen wechseln sich helle und dunkle Felder ab.
   Das ergibt sieben gleich weit entfernte Linien mit Kanten in beide Richtungen,
   waagerecht wie senkrecht. Gesucht wird der Abstand, der am besten passt.
2. Jedes der 64 Felder ausschneiden, den Feldhintergrund abziehen und die
   Umrissform der Figur bestimmen.
3. Die Form mit Vorlagen vergleichen. Vorlagen stammen aus Screenshots der
   Grundstellung („Figurensätze“), so dass sich jeder Figurenstil anlernen lässt.
4. Ausrichtung (Weiß unten oder oben) und, wenn möglich, die Seite am Zug
   (aus der Markierung des letzten Zuges oder einem Schach) bestimmen.
"""

from __future__ import annotations

import base64
import io
import re
from dataclasses import dataclass, field
from pathlib import Path

import chess
import numpy as np
from PIL import Image

N = 48  # Kantenlänge eines Feldes nach dem Skalieren
FORM = 24  # Auflösung des Form-Merkmals
MAX_SEITE = 1800  # größere Bilder werden für die Brettsuche verkleinert
START_REIHEN = ["rnbqkbnr", "pppppppp", "", "", "", "", "PPPPPPPP", "RNBQKBNR"]
STIL_UNSICHER = 0.05  # mittlerer Abstand, ab dem der Figurenstil vermutlich unbekannt ist
STIL_LERNEN = 0.035  # Grundstellung mit schlechterer Übereinstimmung wird als neuer Stil gelernt

EINGEBAUT = Path(__file__).parent / "figurensaetze"
EIGENE = Path(__file__).resolve().parent.parent / "daten" / "figurensaetze"


class ErkennungsFehler(Exception):
    pass


# ---------------------------------------------------------------- Bild laden


def lade_bild(daten: bytes | str) -> Image.Image:
    """Bild aus Bytes oder einer Data-URL („data:image/png;base64,...“)."""
    if isinstance(daten, str):
        daten = base64.b64decode(daten.split(",", 1)[-1])
    try:
        bild = Image.open(io.BytesIO(daten))
        bild.load()
    except Exception:  # noqa: BLE001 – jede Art kaputtes Bild
        raise ErkennungsFehler("Das Bild konnte nicht gelesen werden. Bitte einen Screenshot als PNG oder JPG verwenden.")
    if bild.mode in ("RGBA", "LA", "P"):
        hintergrund = Image.new("RGB", bild.size, (255, 255, 255))
        bild = bild.convert("RGBA")
        hintergrund.paste(bild, mask=bild.split()[-1])
        return hintergrund
    return bild.convert("RGB")


# ---------------------------------------------------------------- Brett finden


@dataclass
class Brett:
    x: float  # linke Kante in Pixeln
    y: float  # obere Kante
    feld: float  # Kantenlänge eines Feldes

    @property
    def groesse(self) -> float:
        return 8 * self.feld

    def als_dict(self) -> dict:
        return {"x": round(self.x), "y": round(self.y), "groesse": round(self.groesse)}


def _linienprofil(grau: np.ndarray, achse: int) -> np.ndarray:
    """Pro Spalte (achse=1) bzw. Zeile (achse=0): wie stark dort Kanten in beide Richtungen verlaufen.

    Index i steht für die Grenze zwischen Pixel i und i+1.
    """
    d = np.diff(grau, axis=achse)
    summe = 1 - achse  # über die andere Richtung aufsummieren
    plus = np.clip(d, 0, None).sum(axis=summe)
    minus = np.clip(-d, 0, None).sum(axis=summe)
    profil = np.sqrt(plus * minus)
    return profil / (profil.mean() + 1e-6)


def _verbreitert(profil: np.ndarray) -> np.ndarray:
    """±1 Pixel Toleranz für Feldgrößen mit Nachkommastellen."""
    breit = profil.copy()
    breit[1:] = np.maximum(breit[1:], profil[:-1])
    breit[:-1] = np.maximum(breit[:-1], profil[1:])
    return breit


def _kandidaten(
    profil: np.ndarray, anzahl: int = 3, bereich: tuple[float, float] | None = None
) -> list[tuple[float, float, float]]:
    """(Wertung, Feldgröße, linke Kante) der besten Raster mit 7 inneren Linien."""
    breit = _verbreitert(profil)
    laenge = len(profil) + 1
    klein, gross = bereich or (12.0, laenge / 8 + 1)
    ergebnis = []
    for s in np.arange(max(12.0, klein), min(gross, laenge / 8 + 1), 0.25):
        n = laenge - int(np.ceil(8 * s)) + 3  # mögliche linke Kanten
        if n <= 0:
            break
        werte = []
        for k in range(1, 8):
            start = int(round(k * s)) - 2
            stueck = breit[max(start, 0) : start + n]
            if start < 0:
                stueck = np.concatenate([np.zeros(-start), stueck])
            werte.append(np.pad(stueck, (0, n - len(stueck))))
        # Alle sieben Linien müssen da sein, nicht nur ein paar sehr starke.
        wertung = np.mean(werte, axis=0) + np.min(werte, axis=0)
        i = int(np.argmax(wertung))
        ergebnis.append((float(wertung[i]), float(s), float(i - 1)))
    ergebnis.sort(reverse=True)
    besten: list[tuple[float, float, float]] = []
    for kandidat in ergebnis:
        if all(abs(kandidat[1] - b[1]) > 1.0 or abs(kandidat[2] - b[2]) > 3 for b in besten):
            besten.append(kandidat)
        if len(besten) == anzahl:
            break
    return besten


def _verfeinern(profil: np.ndarray, x: float, s: float) -> tuple[float, float, float]:
    """Linke Kante und Feldgröße auf Bruchteile eines Pixels genau einpassen."""
    groessen = np.arange(s - 0.6, s + 0.61, 0.02)
    kanten = np.arange(x - 2.5, x + 2.51, 0.1)
    k = np.arange(1, 8)
    pos = kanten[None, :, None] + groessen[:, None, None] * k[None, None, :] - 1
    werte = np.interp(pos, np.arange(len(profil)), profil, left=0, right=0)
    wertung = werte.mean(axis=2) + werte.min(axis=2)
    i, j = np.unravel_index(np.argmax(wertung), wertung.shape)
    return float(wertung[i, j]), float(kanten[j]), float(groessen[i])


def _feldfarben(bild: np.ndarray, brett: Brett) -> np.ndarray:
    """Hintergrundfarbe jedes Feldes (8×8×3), gemessen an den Feldecken."""
    farben = np.zeros((8, 8, 3), dtype=np.float32)
    s = brett.feld
    rand = max(1, int(s * 0.06))
    groesse = max(1, int(s * 0.12))
    for r in range(8):
        for c in range(8):
            x0 = int(brett.x + c * s)
            y0 = int(brett.y + r * s)
            x1 = int(brett.x + (c + 1) * s)
            y1 = int(brett.y + (r + 1) * s)
            ecken = [
                bild[y0 + rand : y0 + rand + groesse, x0 + rand : x0 + rand + groesse],
                bild[y0 + rand : y0 + rand + groesse, x1 - rand - groesse : x1 - rand],
                bild[y1 - rand - groesse : y1 - rand, x0 + rand : x0 + rand + groesse],
                bild[y1 - rand - groesse : y1 - rand, x1 - rand - groesse : x1 - rand],
            ]
            pixel = np.concatenate([e.reshape(-1, 3) for e in ecken if e.size])
            farben[r, c] = np.median(pixel, axis=0) if len(pixel) else 0
    if bild.dtype == np.uint8:
        farben /= 255
    return farben


def _schachbrett_wertung(farben: np.ndarray) -> float:
    """Wie deutlich sich die Felder schachbrettartig in zwei Farben teilen."""
    hell_maske = (np.add.outer(np.arange(8), np.arange(8)) % 2) == 0
    a, b = farben[hell_maske], farben[~hell_maske]
    abstand = np.linalg.norm(np.median(a, axis=0) - np.median(b, axis=0))
    streuung = np.median(np.linalg.norm(a - np.median(a, axis=0), axis=1)) + np.median(
        np.linalg.norm(b - np.median(b, axis=0), axis=1)
    )
    return float(abstand / (streuung + 0.02))


def finde_brett(bild: Image.Image) -> Brett:
    faktor = 1.0
    if max(bild.size) > MAX_SEITE:
        faktor = MAX_SEITE / max(bild.size)
        klein = bild.resize((round(bild.width * faktor), round(bild.height * faktor)), Image.BILINEAR)
    else:
        klein = bild
    rgb = np.asarray(klein, dtype=np.float32) / 255
    grau = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    hoehe, breite = grau.shape

    def ausschnitt(von: float, s: float, laenge: int) -> slice:
        return slice(max(0, int(von)), min(laenge, int(von + 8 * s) + 1))

    # Raster in einer Richtung suchen, dann in der anderen nur im Bereich des Bretts.
    paare = []
    for wx, sx, x in _kandidaten(_linienprofil(grau, 1)):
        bereich = (sx * 0.97, sx * 1.03)
        teil = grau[:, ausschnitt(x, sx, breite)]
        for wy, sy, y in _kandidaten(_linienprofil(teil, 0), bereich=bereich):
            paare.append((x, y, (sx + sy) / 2))
    for wy, sy, y in _kandidaten(_linienprofil(grau, 0)):
        bereich = (sy * 0.97, sy * 1.03)
        teil = grau[ausschnitt(y, sy, hoehe), :]
        for wx, sx, x in _kandidaten(_linienprofil(teil, 1), bereich=bereich):
            paare.append((x, y, (sx + sy) / 2))

    bestes: tuple[float, Brett] | None = None
    for x, y, s in paare:
        # Beide Richtungen fein einpassen, jeweils nur innerhalb des Bretts gemessen.
        wy, y, sy = _verfeinern(_linienprofil(grau[:, ausschnitt(x, s, breite)], 0), y, s)
        wx, x, sx = _verfeinern(_linienprofil(grau[ausschnitt(y, sy, hoehe), :], 1), x, s)
        s = (sx + sy) / 2
        if x < -2 or y < -2 or x + 8 * s > breite + 2 or y + 8 * s > hoehe + 2:
            continue
        brett = Brett(max(x, 0.0), max(y, 0.0), s)
        wertung = (wx + wy) * min(_schachbrett_wertung(_feldfarben(rgb, brett)), 6)
        if bestes is None or wertung > bestes[0]:
            bestes = (wertung, brett)
    if bestes is None or bestes[0] < 8:
        raise ErkennungsFehler(
            "Auf dem Bild wurde kein Schachbrett gefunden. Am besten einen Screenshot verwenden, "
            "auf dem das ganze Brett gerade und vollständig zu sehen ist."
        )
    b = bestes[1]
    return Brett(b.x / faktor, b.y / faktor, b.feld / faktor)


# ---------------------------------------------------------------- Figuren beschreiben


@dataclass
class Merkmal:
    form: np.ndarray  # FORM×FORM×3: Umriss, dunkle Anteile, helle Anteile
    hoehe: float
    breite: float


def _flut(start: np.ndarray, erlaubt: np.ndarray) -> np.ndarray:
    """Flutfüllung: alle von `start` aus über `erlaubt` erreichbaren Pixel (4er-Nachbarschaft)."""
    erreicht = start & erlaubt
    while True:
        neu = erreicht.copy()
        neu[1:] |= erreicht[:-1]
        neu[:-1] |= erreicht[1:]
        neu[:, 1:] |= erreicht[:, :-1]
        neu[:, :-1] |= erreicht[:, 1:]
        neu &= erlaubt
        if np.array_equal(neu, erreicht):
            return erreicht
        erreicht = neu


def _komponenten(maske: np.ndarray, hoechstens: int = 30) -> list[np.ndarray]:
    """Zusammenhängende Flächen der Maske (die größten zuerst gefunden ist nicht garantiert)."""
    rest = maske.copy()
    teile = []
    while rest.any() and len(teile) < hoechstens:
        y, x = np.argwhere(rest)[0]
        start = np.zeros_like(rest)
        start[y, x] = True
        teil = _flut(start, rest)
        teile.append(teil)
        rest &= ~teil
    return teile


def _loecher_fuellen(maske: np.ndarray) -> np.ndarray:
    """Innenflächen schließen: Alles, was vom Rand aus nicht erreichbar ist, gehört zur Figur."""
    erlaubt = np.pad(~maske, 1, constant_values=True)
    start = np.zeros_like(erlaubt)
    start[0], start[-1], start[:, 0], start[:, -1] = True, True, True, True
    aussen = _flut(start, erlaubt)
    return ~aussen[1:-1, 1:-1]


def _quadratisch(feld: np.ndarray, y0: int, y1: int, x0: int, x1: int) -> np.ndarray:
    """Ausschnitt mittig auf ein Quadrat legen und auf FORM×FORM skalieren."""
    stueck = feld[y0:y1, x0:x1]
    h, w = stueck.shape
    seite = max(h, w)
    quadrat = np.zeros((seite, seite), dtype=np.float32)
    oy, ox = (seite - h) // 2, (seite - w) // 2
    quadrat[oy : oy + h, ox : ox + w] = stueck
    return np.asarray(Image.fromarray(quadrat).resize((FORM, FORM), Image.BILINEAR))


def merkmal(feld_rgb: np.ndarray) -> Merkmal | None:
    """Beschreibt die Figur auf einem Feld (N×N×3, Werte 0..1). None = leeres Feld."""
    rand = np.concatenate([
        feld_rgb[1:3].reshape(-1, 3), feld_rgb[-3:-1].reshape(-1, 3),
        feld_rgb[:, 1:3].reshape(-1, 3), feld_rgb[:, -3:-1].reshape(-1, 3),
    ])
    hintergrund = np.median(rand, axis=0)
    abstand = np.linalg.norm(feld_rgb - hintergrund, axis=2)
    vorne = abstand > 0.13
    # Deutlich farbiger als das Feld: Pfeile oder Markierungen, keine Figuren (die sind weiß,
    # schwarz oder grau). Kanten zwischen Figur und Feld sind nie farbiger als das Feld selbst.
    hellste = feld_rgb.max(axis=2)
    saettigung = (hellste - feld_rgb.min(axis=2)) / (hellste + 1e-6)
    feld_saettigung = (hintergrund.max() - hintergrund.min()) / (hintergrund.max() + 1e-6)
    vorne &= ~((saettigung > feld_saettigung + 0.25) & (hellste > 0.3))
    vorne[:2], vorne[-2:], vorne[:, :2], vorne[:, -2:] = False, False, False, False
    if vorne.sum() < 0.04 * N * N:
        return None
    teile = _komponenten(vorne)
    if not teile:
        return None
    groesste = max(int(t.sum()) for t in teile)
    # Kleinkram wie Koordinaten-Buchstaben am Rand weglassen.
    maske = np.zeros_like(vorne)
    for t in teile:
        if t.sum() >= 0.25 * groesste:
            maske |= t
    umriss = _loecher_fuellen(maske)
    if umriss.sum() < 0.06 * N * N:
        return None
    zeilen = np.where(umriss.any(axis=1))[0]
    spalten = np.where(umriss.any(axis=0))[0]
    y0, y1, x0, x1 = zeilen[0], zeilen[-1] + 1, spalten[0], spalten[-1] + 1
    hoehe, breite = (y1 - y0) / N, (x1 - x0) / N
    if hoehe < 0.3:
        return None  # z. B. Punkte für mögliche Züge
    hell = feld_rgb @ np.array([0.299, 0.587, 0.114])
    kanaele = [
        umriss.astype(np.float32),
        (umriss & (hell < 0.35)).astype(np.float32),
        (umriss & (hell > 0.7)).astype(np.float32),
    ]
    form = np.stack([_quadratisch(k, y0, y1, x0, x1) for k in kanaele], axis=2)
    return Merkmal(form, float(hoehe), float(breite))


def abstand(a: Merkmal, b: Merkmal) -> float:
    form = float(np.mean((a.form - b.form) ** 2 * np.array([1.0, 1.4, 1.4])))
    return form + 1.5 * ((a.hoehe - b.hoehe) ** 2 + (a.breite - b.breite) ** 2)


def felder(bild: Image.Image, brett: Brett) -> list[list[Merkmal | None]]:
    """Merkmale aller 64 Felder, Zeile 0 = oben im Bild."""
    ergebnis = []
    for r in range(8):
        zeile = []
        for c in range(8):
            # Etwas Abstand zum Feldrand, damit keine Farbe vom Nachbarfeld hineinläuft.
            rand = brett.feld * 0.03
            box = (
                max(0.0, brett.x + c * brett.feld + rand), max(0.0, brett.y + r * brett.feld + rand),
                min(bild.width, brett.x + (c + 1) * brett.feld - rand), min(bild.height, brett.y + (r + 1) * brett.feld - rand),
            )
            stueck = bild.resize((N, N), Image.BILINEAR, box=box)
            zeile.append(merkmal(np.asarray(stueck, dtype=np.float32) / 255))
        ergebnis.append(zeile)
    return ergebnis


# ---------------------------------------------------------------- Figurensätze


@dataclass
class Figurensatz:
    name: str
    eingebaut: bool
    vorlagen: list[tuple[str, Merkmal]] = field(default_factory=list)


def _ist_weiss_unten(merkmale: list[list[Merkmal | None]]) -> bool:
    """In der Grundstellung: Sind die oberen beiden Reihen dunkler als die unteren?"""
    def dunkel(reihen):
        werte = [m.form[:, :, 1].mean() - m.form[:, :, 2].mean() for r in reihen for m in merkmale[r] if m]
        return float(np.mean(werte)) if werte else 0.0
    return dunkel([0, 1]) >= dunkel([6, 7])


def _falsch_belegt(merkmale: list[list[Merkmal | None]]) -> int:
    """Wie viele Felder anders belegt sind als in der Grundstellung (0 = Grundstellung)."""
    return sum((merkmale[r][c] is not None) != bool(START_REIHEN[r]) for r in range(8) for c in range(8))


def lerne_aus_grundstellung(bild: Image.Image, name: str, eingebaut: bool = False) -> Figurensatz:
    brett = finde_brett(bild)
    return _lerne(felder(bild, brett), name, eingebaut)


def _lerne(merkmale: list[list[Merkmal | None]], name: str, eingebaut: bool = False) -> Figurensatz:
    falsch = _falsch_belegt(merkmale)
    if falsch:
        raise ErkennungsFehler(
            f"Das sieht nicht nach der Grundstellung aus ({falsch} Felder passen nicht). "
            "Bitte einen Screenshot der Startstellung verwenden, bevor ein Zug gemacht wurde."
        )
    weiss_unten = _ist_weiss_unten(merkmale)
    satz = Figurensatz(name, eingebaut)
    for r in range(8):
        for c in range(8):
            m = merkmale[r][c]
            if m is None:
                continue
            reihe = START_REIHEN[r] if weiss_unten else START_REIHEN[7 - r][::-1]
            satz.vorlagen.append((reihe[c], m))
    return satz


def _sicherer_name(name: str) -> str:
    name = re.sub(r"[^\w\- äöüÄÖÜß.]", "", name).strip(" .")[:40]
    return name or "Eigener Satz"


def lade_figurensaetze() -> list[Figurensatz]:
    """Eingebauter Standardsatz plus alle angelernten Sätze."""
    saetze = []
    standard = Figurensatz("Standard", True)
    for pfad in sorted(EINGEBAUT.glob("*.png")):
        standard.vorlagen += lerne_aus_grundstellung(lade_bild(pfad.read_bytes()), "Standard", True).vorlagen
    if standard.vorlagen:
        saetze.append(standard)
    if EIGENE.is_dir():
        for pfad in sorted(EIGENE.glob("*.png")):
            try:
                saetze.append(lerne_aus_grundstellung(lade_bild(pfad.read_bytes()), pfad.stem))
            except ErkennungsFehler:
                continue
    return saetze


def freier_name(vorschlag: str = "Stil") -> str:
    """Name für einen neuen Figurensatz, der noch nicht vergeben ist („Stil 1“, „Stil 2“, ...)."""
    nummer = 1
    while (EIGENE / f"{vorschlag} {nummer}.png").exists():
        nummer += 1
    return f"{vorschlag} {nummer}"


def speichere_figurensatz(bild: Image.Image, name: str | None = None) -> Figurensatz:
    """Lernt aus einem Grundstellungs-Screenshot und speichert nur den Brettausschnitt."""
    name = _sicherer_name(name) if name and name.strip() else freier_name()
    brett = finde_brett(bild)
    satz = _lerne(felder(bild, brett), name)
    ausschnitt = bild.crop((round(brett.x), round(brett.y), round(brett.x + brett.groesse), round(brett.y + brett.groesse)))
    EIGENE.mkdir(parents=True, exist_ok=True)
    ausschnitt.save(EIGENE / f"{name}.png")
    return satz


def loesche_figurensatz(name: str) -> bool:
    pfad = EIGENE / f"{_sicherer_name(name)}.png"
    if pfad.is_file():
        pfad.unlink()
        return True
    return False


# ---------------------------------------------------------------- Stellung erkennen


@dataclass
class Erkennung:
    brett: Brett
    figuren: dict[str, str]  # Feldname -> Symbol (z. B. "e4": "P")
    gedreht: bool  # Schwarz unten
    am_zug: str | None  # "w", "b" oder None (unbekannt)
    am_zug_grund: str
    unsicher: list[str]
    figurensatz: str
    guete: float  # mittlerer Abstand zu den Vorlagen, klein = gut
    grundstellung: bool  # Felder sind wie in der Grundstellung belegt

    @property
    def stil_bekannt(self) -> bool:
        return self.guete <= STIL_UNSICHER

    def fen(self, am_zug: str | None = None) -> str:
        """FEN der Stellung. Rochaderechte „KQkq“ werden beim Laden auf das Mögliche gekürzt."""
        board = chess.Board(None)
        for name, symbol in self.figuren.items():
            board.set_piece_at(chess.parse_square(name), chess.Piece.from_symbol(symbol))
        return f"{board.board_fen()} {am_zug or self.am_zug or 'w'} KQkq - 0 1"


def _klassifiziere(m: Merkmal, satz: Figurensatz) -> tuple[str, float, float]:
    """(Symbol, Abstand, Abstand der zweitbesten anderen Figur)."""
    beste: dict[str, float] = {}
    for symbol, vorlage in satz.vorlagen:
        d = abstand(m, vorlage)
        if d < beste.get(symbol, 1e9):
            beste[symbol] = d
    reihenfolge = sorted(beste.items(), key=lambda t: t[1])
    zweit = reihenfolge[1][1] if len(reihenfolge) > 1 else 1e9
    return reihenfolge[0][0], reihenfolge[0][1], zweit


def _feldname(r: int, c: int, gedreht: bool) -> str:
    return chess.square_name(chess.square(7 - c, r) if gedreht else chess.square(c, 7 - r))


def _ausrichtung(symbole: dict[tuple[int, int], str]) -> bool:
    """True, wenn Schwarz unten steht. Bauern sagen am meisten, sonst alle Figuren."""
    for auswahl in ("Pp", "KQRBNPkqrbnp"):
        weiss = [r for (r, _), s in symbole.items() if s in auswahl and s.isupper()]
        schwarz = [r for (r, _), s in symbole.items() if s in auswahl and s.islower()]
        if weiss and schwarz:
            return float(np.mean(weiss)) < float(np.mean(schwarz))
    return False


def _am_zug(bild: np.ndarray, brett: Brett, symbole: dict[tuple[int, int], str]) -> tuple[str | None, str]:
    """Seite am Zug aus der Markierung des letzten Zuges (oder einem rot markierten König)."""
    farben = _feldfarben(bild, brett)
    hell_maske = (np.add.outer(np.arange(8), np.arange(8)) % 2) == 0
    normal = {True: np.median(farben[hell_maske], axis=0), False: np.median(farben[~hell_maske], axis=0)}
    markiert = []
    for r in range(8):
        for c in range(8):
            farbe = farben[r, c]
            if np.linalg.norm(farbe - normal[bool(hell_maske[r, c])]) > 0.08:
                markiert.append((r, c, farbe))
    for r, c, farbe in markiert:
        symbol = symbole.get((r, c), "")
        if symbol in ("K", "k") and farbe[0] > farbe[1] + 0.25 and farbe[0] > farbe[2] + 0.25:
            seite = "w" if symbol == "K" else "b"
            return seite, "König steht im Schach (rot markiert)"
    # Letzter Zug: Start- und Zielfeld sind markiert. Auf dem Zielfeld steht die gezogene Figur
    # (bei der Rochade auch König und Turm, beide von derselben Farbe).
    besetzt = [symbole[(r, c)] for r, c, _ in markiert if (r, c) in symbole]
    if 1 <= len(markiert) <= 4 and besetzt and len({b.isupper() for b in besetzt}) == 1:
        gezogen_weiss = besetzt[0].isupper()
        return ("b" if gezogen_weiss else "w"), "aus der Markierung des letzten Zuges"
    return None, ""


def erkenne(bild: Image.Image, saetze: list[Figurensatz]) -> Erkennung:
    if not saetze:
        raise ErkennungsFehler("Es ist kein Figurensatz vorhanden.")
    brett = finde_brett(bild)
    merkmale = felder(bild, brett)
    besetzt = [(r, c, m) for r, zeile in enumerate(merkmale) for c, m in enumerate(zeile) if m is not None]
    if not besetzt:
        raise ErkennungsFehler("Auf dem Brett wurden keine Figuren erkannt.")

    # Den Figurensatz wählen, der insgesamt am besten passt.
    bester_satz, beste_wertung, ergebnisse = saetze[0], 1e9, []
    for satz in saetze:
        einzel = [_klassifiziere(m, satz) for _, _, m in besetzt]
        wertung = float(np.mean([d for _, d, _ in einzel]))
        if wertung < beste_wertung:
            bester_satz, beste_wertung, ergebnisse = satz, wertung, einzel

    symbole = {(r, c): e[0] for (r, c, _), e in zip(besetzt, ergebnisse)}
    gedreht = _ausrichtung(symbole)
    unsicher = []
    figuren = {}
    for (r, c, _), (symbol, d, zweit) in zip(besetzt, ergebnisse):
        name = _feldname(r, c, gedreht)
        figuren[name] = symbol
        if zweit < 1.35 * d or d > 0.06:
            unsicher.append(name)

    am_zug, grund = _am_zug(np.asarray(bild), brett, symbole)  # uint8 spart bei großen Bildern Speicher
    return Erkennung(
        brett, figuren, gedreht, am_zug, grund, sorted(unsicher), bester_satz.name, beste_wertung,
        grundstellung=_falsch_belegt(merkmale) == 0,
    )
