# Brillanz-Finder !!

Ein Schachprogramm, das in einer Stellung gezielt nach **brillanten Zügen (!!)** sucht. Normale Schach-KIs zeigen immer den stärksten Zug. Dieses Programm sucht zuerst nach einem **Opfer, das funktioniert**, empfiehlt es, wenn es eines gibt, und zeigt dir die Zugfolge, mit der du es durchsetzt.

![Beispiel: Lasker–Thomas 1912, 11. Dxh7+!! wird als bester brillanter Zug erkannt](beispiel.png)

## Was es kann

- **Brett im Browser:** Figuren ziehen (Maus oder Touch), Stellung frei aufbauen, FEN oder PGN einfügen.
- **Automatische Analyse:** Bei jeder neuen Stellung rechnet Stockfish alle Opfer durch und zeigt:
  - den **besten brillanten Zug** (türkis, „!!“) mit Pfeil auf dem Brett,
  - was geopfert wird (z. B. „Dame gegen Bauer“) und wie der Gegner annehmen kann,
  - **„So setzt du ihn durch“**: die Engine-Variante, Zug für Zug am Brett abspielbar,
  - spekulative Opfer (spielbar, aber etwas schwächer) und Opfer, die nicht aufgehen,
  - den besten normalen Zug, falls es keinen brillanten gibt.
- **Modus „Mutig“:** Gibt es keinen brillanten Zug, wird ein spielbares Opfer statt des sicheren Zugs empfohlen.
- **Partie durchsuchen:** Prüft jede Stellung einer Partie. `!!` = brillant gespielt, 💡 = hier gab es einen brillanten Zug, der verpasst wurde.

## Wann ist ein Zug brillant?

Ein Zug bekommt „!!“, wenn alles zutrifft:

1. **Opfer:** Der Gegner kann danach mindestens 2 Bauerneinheiten Material gewinnen (Bauer 1, Springer/Läufer 3, Turm 5, Dame 9), also z. B. Läufer gegen Bauer oder Turm gegen Springer. Material, das ohnehin verloren ist, zählt nicht.
2. **Fast der beste Zug:** höchstens 3 Prozentpunkte Gewinnchance schlechter als der Engine-Bestzug.
3. **Danach nicht schlechter:** Gewinnchance nach dem Zug mindestens 45 %.
4. **Nicht ohnehin gewonnen:** Ohne Opfer stünde man nicht schon klar auf Gewinn (unter +5,00), außer das Opfer setzt schneller matt.

Die Werte stehen oben in `brillant/analyse.py` und lassen sich anpassen.

**Wie das Programm Opfer findet:** Für jeden legalen Zug wird berechnet, wie viel Material der Gegner danach mit einer Folge von Schlagzügen herausholen kann (Schlagabtausch-Suche). Alle Opfer werden dann zusätzlich zu den normalen Bestzügen von Stockfish bewertet, vielversprechende noch einmal genauer. So findet das Programm auch brillante Züge, die nicht die Nummer 1 der Engine sind.

## Starten unter Windows

1. [Python](https://www.python.org/downloads/) installieren und dabei **„Add python.exe to PATH“** ankreuzen.
2. Im Ordner `schach` doppelt auf **`start.bat`** klicken.
   - Beim ersten Start wird alles eingerichtet und **Stockfish 17.1** (die Schach-Engine, ca. 80 MB) von der offiziellen Stockfish-Seite auf GitHub heruntergeladen.
3. Der Browser öffnet sich mit `http://127.0.0.1:8765`. Das schwarze Fenster offen lassen, solange du das Programm nutzt.

Das Programm läuft nur auf deinem Rechner, es ist nicht aus dem Netz erreichbar.

## Starten unter Linux/Mac

```bash
cd schach
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python start.py
```

Unter Linux (x86-64) wird Stockfish automatisch geladen. Auf dem Mac vorher `brew install stockfish` ausführen.

Eigene Stockfish-Datei verwenden: in den Ordner `schach/engine/` legen oder die Umgebungsvariable `STOCKFISH_PATH` setzen.

## Konsole

```bash
python -m brillant "rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5" --zeit 3
```

```
Bester brillanter Zug: Nxe5!!  (+2.12)
Opfer: Dame gegen Bauer
So setzt du ihn durch: 5. Nxe5 dxe5 6. Qxg4 ...
```

`--mutig` empfiehlt bei fehlendem brillanten Zug ein spekulatives Opfer. In der Konsole stehen die Züge in englischer Notation (N = Springer, B = Läufer, R = Turm, Q = Dame).

## Stellung von Lichess oder Chess.com übernehmen

- **FEN:** In der Analyse „Teilen“ bzw. „FEN“ kopieren und unter „Stellung oder Partie laden“ einfügen.
- **PGN:** Partie als PGN exportieren und einfügen, dann mit ▶ durchgehen oder „Partie durchsuchen“.
- Direkt per Adresse: `http://127.0.0.1:8765/?fen=…`

Hinweis: Gedacht für eigene Analysen, Training und Puzzles. In laufenden Online-Partien ist Engine-Hilfe auf allen Plattformen verboten.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest
```

Die Engine-Tests (bekannte brillante Züge: Légals Matt, Lasker–Thomas 1912, ersticktes Matt) laufen nur, wenn Stockfish gefunden wird.

## Lizenzen

- [Stockfish](https://stockfishchess.org) und [python-chess](https://github.com/niklasf/python-chess) stehen unter der GPL-3.0. Stockfish wird beim Start getrennt heruntergeladen.
- Die Figurengrafiken liefert python-chess.
