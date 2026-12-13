"""Sucht in einer Stellung den besten brillanten Zug.

Ein Zug gilt als brillant (!!), wenn
1. er eine Figur opfert (mindestens 2 Bauerneinheiten, z. B. Läufer gegen Bauer
   oder Turm gegen Leichtfigur),
2. er der beste oder fast der beste Zug ist (höchstens 3 Prozentpunkte
   Gewinnchance schlechter als der Engine-Bestzug),
3. man danach nicht schlechter steht (Gewinnchance mindestens 45 %), und
4. man nicht ohnehin schon klar gewonnen hätte (ohne Opfer unter +5,00),
   außer das Opfer erzwingt Matt.

Gibt es keinen brillanten Zug, wird ein spekulatives Opfer genannt (kostet etwas
Bewertung, ist aber spielbar) und im Modus „mutig“ sogar empfohlen. Sonst wird
der beste normale Zug empfohlen.
"""

from __future__ import annotations

import math
import os
import threading
from dataclasses import dataclass, field

import chess
import chess.engine

from .opfer import Opfer, beschreibe_opfer, finde_opfer

MIN_EINSATZ = 2
BRILLANT_MAX_VERLUST = 3.0
BRILLANT_MIN_CHANCE = 45.0
SCHON_GEWONNEN_CP = 500
SPEKULATIV_MAX_VERLUST = 12.0
SPEKULATIV_MIN_CHANCE = 35.0
EINZIGER_ZUG_ABSTAND = 15.0
MATT_CP = 100_000
PV_LAENGE = 20


class Abgebrochen(Exception):
    """Eine neuere Anfrage hat diese Analyse ersetzt."""


def gewinnchance(cp: int) -> float:
    """Gewinnchance in Prozent aus Centipawns (Formel von Lichess)."""
    cp = max(-2000, min(2000, cp))
    return 50 + 50 * (2 / (1 + math.exp(-0.00368208 * cp)) - 1)


def markiere(san: str) -> str:
    """Markiert einen Zug im Text: [[Lxh7+]]. Die Oberfläche zeigt ihn mit Figurensymbol."""
    return f"[[{san}]]"


def bewertung_text(cp: int, matt: int | None) -> str:
    """Bewertung wie im Schachprogramm, z. B. „+1.35“ oder „#3“ / „#-2“."""
    if matt is not None:
        return f"#{matt}"
    return f"{cp / 100:+.2f}"


@dataclass
class Zugbewertung:
    zug: chess.Move
    san: str
    cp: int  # aus Sicht der Seite am Zug
    matt: int | None  # Matt in n Zügen aus Sicht der Seite am Zug (negativ = wird matt)
    tiefe: int
    pv: list[chess.Move]
    einsatz: int = 0
    annahme: list[chess.Move] = field(default_factory=list)
    opfer_text: str = ""
    verlust: float = 0.0  # Prozentpunkte Gewinnchance weniger als der Bestzug
    art: str = "normal"  # brillant | spekulativ | unnoetig | unkorrekt | normal
    grund: str = ""

    @property
    def chance(self) -> float:
        return gewinnchance(self.cp)

    @property
    def ist_opfer(self) -> bool:
        return self.einsatz >= MIN_EINSATZ

    @property
    def setzt_matt(self) -> bool:
        return self.matt is not None and self.matt > 0


@dataclass
class Ergebnis:
    fen: str
    am_zug: chess.Color
    status: str = "ok"  # ok | matt | patt | remis
    empfehlung: Zugbewertung | None = None
    empfehlung_art: str = ""  # brillant | spekulativ | bester | einziger
    brillant: list[Zugbewertung] = field(default_factory=list)
    spekulativ: list[Zugbewertung] = field(default_factory=list)
    weitere_opfer: list[Zugbewertung] = field(default_factory=list)
    beste: list[Zugbewertung] = field(default_factory=list)
    tiefe: int = 0
    hinweis: str = ""


def _san_liste(board: chess.Board, zuege: list[chess.Move]) -> list[str]:
    probe = board.copy(stack=False)
    ergebnis = []
    for zug in zuege:
        if zug not in probe.legal_moves:
            break
        ergebnis.append(probe.san(zug))
        probe.push(zug)
    return ergebnis


def variante(board: chess.Board, zuege: list[chess.Move]) -> str:
    """Nummerierte Zugfolge, z. B. „12. Lxh7+ Kxh7 13. Sg5+“ (englische Kürzel)."""
    gueltig = []
    probe = board.copy(stack=False)
    for zug in zuege:
        if zug not in probe.legal_moves:
            break
        gueltig.append(zug)
        probe.push(zug)
    return board.variation_san(gueltig) if gueltig else ""


def klassifiziere(kandidaten: list[Zugbewertung], mutig: bool = False) -> tuple[str, Zugbewertung | None]:
    """Teilt die bewerteten Züge in brillant/spekulativ/... ein und wählt die Empfehlung.

    Rückgabe: (Art der Empfehlung, empfohlener Zug). Setzt `verlust`, `art` und `grund`.
    """
    if not kandidaten:
        return "", None
    bester = max(kandidaten, key=lambda k: k.cp)
    for k in kandidaten:
        k.verlust = max(0.0, bester.chance - k.chance)

    ohne_opfer = [k for k in kandidaten if not k.ist_opfer]
    alternative = max(ohne_opfer, key=lambda k: k.cp) if ohne_opfer else None

    schon_gewonnen = alternative is not None and alternative.cp >= SCHON_GEWONNEN_CP
    for k in kandidaten:
        if not k.ist_opfer:
            k.art = "normal"
            continue
        fast_bester = k.verlust <= BRILLANT_MAX_VERLUST and k.chance >= BRILLANT_MIN_CHANCE
        spielbar = k.verlust <= SPEKULATIV_MAX_VERLUST and k.chance >= SPEKULATIV_MIN_CHANCE
        # Im klar gewonnenen Spiel zählt ein Opfer nur, wenn es schneller mattsetzt.
        schneller_matt = k.setzt_matt and (
            alternative is None or not alternative.setzt_matt or k.matt < alternative.matt
        )
        if not spielbar:
            k.art = "unkorrekt"
            k.grund = "Das Opfer geht nicht auf: Nach dem Annehmen steht der Gegner besser."
        elif schon_gewonnen and not schneller_matt:
            ohne = f"{markiere(alternative.san)}, {bewertung_text(alternative.cp, alternative.matt)}"
            if fast_bester and (k.setzt_matt or k.cp >= alternative.cp - 100):
                k.art = "unnoetig"
                k.grund = f"Starkes Opfer, aber du gewinnst auch ohne Opfer klar ({ohne})."
            else:
                k.art = "unkorrekt"
                k.grund = f"Gibt ohne Not Material her: Ohne Opfer stehst du besser ({ohne})."
        elif fast_bester:
            k.art = "brillant"
            if k.setzt_matt:
                k.grund = f"Figurenopfer, das Matt in {k.matt} erzwingt."
            else:
                k.grund = "Figurenopfer, das zu den besten Zügen gehört und dich nicht schlechter stellt."
        else:
            k.art = "spekulativ"
            k.grund = f"Spielbares Opfer, kostet aber {k.verlust:.0f} Prozentpunkte Gewinnchance gegenüber dem Bestzug."

    brillant = sorted((k for k in kandidaten if k.art == "brillant"), key=lambda k: -k.cp)
    if brillant:
        return "brillant", brillant[0]
    # Mutig: lieber ein spielbares Opfer als der sichere Zug.
    mutige = sorted((k for k in kandidaten if k.art in ("spekulativ", "unnoetig")), key=lambda k: -k.cp)
    if mutig and mutige:
        return "spekulativ", mutige[0]

    andere = sorted((k for k in kandidaten if k is not bester), key=lambda k: -k.cp)
    if andere and bester.chance - andere[0].chance >= EINZIGER_ZUG_ABSTAND:
        return "einziger", bester
    return "bester", bester


class Analysator:
    """Hält einen Stockfish-Prozess und analysiert Stellungen nacheinander."""

    def __init__(self, pfad: str, threads: int | None = None, hash_mb: int = 256):
        self.pfad = pfad
        self._lock = threading.Lock()
        if threads is None:
            threads = max(1, min(8, (os.cpu_count() or 2) - 1))
        self._optionen = {"Threads": threads, "Hash": hash_mb}
        self._starte()
        self.name = self._engine.id.get("name", "Stockfish")

    def _starte(self) -> None:
        self._engine = chess.engine.SimpleEngine.popen_uci(self.pfad)
        self._engine.configure({k: v for k, v in self._optionen.items() if k in self._engine.options})

    def schliessen(self) -> None:
        with self._lock:
            self._engine.quit()

    def __enter__(self) -> Analysator:
        return self

    def __exit__(self, *_) -> None:
        self.schliessen()

    def _suche(
        self,
        board: chess.Board,
        zeit: float,
        multipv: int,
        zuege: list[chess.Move] | None,
        abbruch: threading.Event | None,
    ) -> list[dict]:
        if abbruch is not None and abbruch.is_set():
            raise Abgebrochen
        limit = chess.engine.Limit(time=zeit)
        with self._engine.analysis(board, limit, multipv=multipv, root_moves=zuege) as laufend:
            for _ in laufend:
                if abbruch is not None and abbruch.is_set():
                    laufend.stop()
            ergebnis = [info for info in laufend.multipv if info.get("pv") and "score" in info]
        if abbruch is not None and abbruch.is_set():
            raise Abgebrochen
        return ergebnis

    def analysiere(
        self,
        board: chess.Board,
        zeit: float = 2.0,
        mutig: bool = False,
        abbruch: threading.Event | None = None,
    ) -> Ergebnis:
        board = board.copy(stack=False)
        ergebnis = Ergebnis(fen=board.fen(), am_zug=board.turn)
        if board.is_checkmate():
            ergebnis.status = "matt"
            ergebnis.hinweis = "Schachmatt. Die Partie ist vorbei."
            return ergebnis
        if board.is_stalemate():
            ergebnis.status = "patt"
            ergebnis.hinweis = "Patt. Die Partie endet remis."
            return ergebnis
        if board.is_insufficient_material():
            ergebnis.status = "remis"
            ergebnis.hinweis = "Remis: Keine Seite hat genug Material zum Mattsetzen."
            return ergebnis

        with self._lock:
            try:
                return self._analysiere(board, ergebnis, zeit, mutig, abbruch)
            except chess.engine.EngineTerminatedError:
                # Engine abgestürzt: einmal neu starten und noch einmal versuchen.
                self._starte()
                return self._analysiere(board, ergebnis, zeit, mutig, abbruch)

    def _analysiere(
        self,
        board: chess.Board,
        ergebnis: Ergebnis,
        zeit: float,
        mutig: bool,
        abbruch: threading.Event | None,
    ) -> Ergebnis:
        farbe = board.turn
        opfer = finde_opfer(board)
        legal = list(board.legal_moves)
        bewertet: dict[chess.Move, Zugbewertung] = {}

        def uebernehmen(infos: list[dict]) -> None:
            for info in infos:
                pv = info["pv"]
                score = info["score"].pov(farbe)
                zug = pv[0]
                o: Opfer | None = opfer.get(zug)
                bewertung = Zugbewertung(
                    zug=zug,
                    san=board.san(zug),
                    cp=score.score(mate_score=MATT_CP),
                    matt=score.mate(),
                    tiefe=info.get("depth", 0),
                    pv=pv[:PV_LAENGE],
                )
                if o is not None:
                    bewertung.einsatz = o.einsatz
                    bewertung.annahme = o.annahme
                    if o.einsatz >= MIN_EINSATZ:
                        bewertung.opfer_text = beschreibe_opfer(board, o)
                bewertet[zug] = bewertung

        # 1. Normale Analyse: die besten Züge der Stellung.
        uebernehmen(self._suche(board, zeit, min(4, len(legal)), None, abbruch))
        ergebnis.tiefe = max((b.tiefe for b in bewertet.values()), default=0)

        # 2. Alle Opfer, die noch nicht bewertet sind, gemeinsam grob prüfen.
        offen = [z for z in legal if opfer[z].einsatz >= MIN_EINSATZ and z not in bewertet]
        if offen:
            uebernehmen(self._suche(board, max(0.3, zeit * 0.6), len(offen), offen, abbruch))

        # 3. Vielversprechende Opfer genauer nachrechnen, damit der Vergleich fair ist.
        bester_cp = max((b.cp for b in bewertet.values()), default=0)
        nachrechnen = sorted(
            (z for z in offen if z in bewertet and gewinnchance(bester_cp) - bewertet[z].chance <= SPEKULATIV_MAX_VERLUST + 8),
            key=lambda z: -bewertet[z].cp,
        )[:3]
        if nachrechnen:
            uebernehmen(self._suche(board, zeit, len(nachrechnen), nachrechnen, abbruch))

        # 4. Ohne Opfer-freie Alternative lässt sich „hätte auch so gewonnen“ nicht prüfen.
        if all(b.ist_opfer for b in bewertet.values()):
            ruhig = [z for z in legal if opfer[z].einsatz < MIN_EINSATZ]
            if ruhig:
                uebernehmen(self._suche(board, max(0.3, zeit * 0.5), 1, ruhig, abbruch))

        kandidaten = list(bewertet.values())
        art, empfehlung = klassifiziere(kandidaten, mutig)
        ergebnis.empfehlung = empfehlung
        ergebnis.empfehlung_art = art
        nach_wert = sorted(kandidaten, key=lambda k: -k.cp)
        ergebnis.brillant = [k for k in nach_wert if k.art == "brillant"]
        ergebnis.spekulativ = [k for k in nach_wert if k.art == "spekulativ"]
        # Nur die interessanten: fast beste, aber unnötige Opfer und die drei knappsten Fehlschläge.
        unnoetig = [k for k in nach_wert if k.art == "unnoetig"]
        unkorrekt = [k for k in nach_wert if k.art == "unkorrekt"][:3]
        ergebnis.weitere_opfer = unnoetig[:3] + unkorrekt
        ergebnis.beste = nach_wert[:4]
        ergebnis.hinweis = _hinweis(board, art, empfehlung, ergebnis)
        return ergebnis


def _hinweis(board: chess.Board, art: str, zug: Zugbewertung | None, ergebnis: Ergebnis) -> str:
    if zug is None:
        return ""
    gegner = "Schwarz" if board.turn == chess.WHITE else "Weiß"
    if art in ("brillant", "spekulativ"):
        annahme = _san_liste(board.copy(stack=False), [zug.zug, *zug.annahme])[1:]
        text = f"Du opferst {zug.opfer_text}."
        if annahme:
            text += f" {gegner} kann mit {markiere(annahme[0])} annehmen"
            angenommen = len(zug.pv) > 1 and zug.annahme and zug.pv[1] == zug.annahme[0]
            text += ", und die Engine erwartet genau das." if angenommen else ", aber die beste Verteidigung lehnt das Opfer ab."
        if zug.setzt_matt:
            text += f" Das Opfer erzwingt Matt in {zug.matt}."
        if zug.art == "unnoetig":
            text += " Nicht brillant, weil du auch ohne Opfer klar gewinnst, aber ein spektakulärer Weg."
        elif art == "spekulativ":
            text += (
                f" Achtung: Gegenüber dem Bestzug {markiere(ergebnis.beste[0].san)} kostet das "
                f"{zug.verlust:.0f} Prozentpunkte Gewinnchance."
            )
        return text
    unnoetig = [k for k in ergebnis.weitere_opfer if k.art == "unnoetig"]
    if unnoetig:
        text = (
            f"Kein brillanter Zug: Das Opfer {markiere(unnoetig[0].san)} wäre stark, "
            "aber du gewinnst auch ohne Opfer klar. Im Modus „Mutig“ wird es empfohlen."
        )
    elif ergebnis.spekulativ:
        text = (
            f"Kein brillanter Zug, aber ein spekulatives Opfer ist möglich ({markiere(ergebnis.spekulativ[0].san)}). "
            "Sicherer ist der Bestzug. Im Modus „Mutig“ wird das Opfer empfohlen."
        )
    elif ergebnis.weitere_opfer:
        text = "Kein brillanter Zug in dieser Stellung: Die möglichen Opfer gehen nicht auf."
    else:
        text = "Kein brillanter Zug in dieser Stellung: Hier gibt es kein sinnvolles Figurenopfer."
    if zug.setzt_matt:
        text += f" Dafür setzt {markiere(zug.san)} in {zug.matt} {'Zug' if zug.matt == 1 else 'Zügen'} matt."
    elif art == "einziger":
        text += " Achtung: Nur der empfohlene Zug ist gut, alle anderen sind deutlich schlechter."
    return text
