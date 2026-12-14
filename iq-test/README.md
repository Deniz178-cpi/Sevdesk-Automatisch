# IQ-Test mit Live-Testleitung

Ein Intelligenztest im Browser, aufgebaut wie ein psychologischer Test, mit einem Admin-Bereich, in dem du **live** siehst, wer gerade welche Aufgabe bearbeitet und ob sie richtig oder falsch beantwortet wurde.

- **Für Teilnehmende:** Link öffnen, Name und Alter eingeben, sechs Abschnitte bearbeiten (ca. 35–45 Minuten), danach erscheint das Ergebnis.
- **Für dich (Admin):** Unter `/admin` siehst du alles live: wer online ist, in welchem Abschnitt und bei welcher Aufgabe, jede Antwort mit richtig/falsch und Antwortzeit, Tab-Wechsel, Ergebnisse, Statistik zu jeder Aufgabe.

## Online stellen (kostenlos, ca. 5 Minuten)

Gehostet wird bei **Cloudflare Workers**:

- kostenlos und ohne Kreditkarte,
- schläft nicht ein (keine Wartezeit beim ersten Aufruf),
- speichert die Daten dauerhaft,
- unterstützt Live-Verbindungen für den Admin-Bereich.

Du brauchst nur ein kostenloses Cloudflare-Konto und dein GitHub-Konto.

### Weg 1: Mit einem Klick (empfohlen)

1. Auf diesen Knopf klicken:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/deniz178-cpi/sevdesk-automatisch/tree/master/iq-test)

2. Bei Cloudflare **kostenlos registrieren** (E-Mail und Passwort) oder anmelden.
3. **GitHub verbinden**, wenn Cloudflare danach fragt. Cloudflare legt dann in deinem GitHub-Konto ein eigenes Repository für den Test an.
4. Bei **ADMIN_PASSWORD** dein Admin-Passwort eintragen (mindestens 6 Zeichen). Das ist dein Schlüssel zum Admin-Bereich.
5. Auf **Create and deploy** (Erstellen und bereitstellen) klicken und ca. 1 Minute warten.
6. Fertig. Cloudflare zeigt dir die Adresse, z. B. `https://iq-test.deinname.workers.dev`.
   - Diesen Link schickst du den Teilnehmenden.
   - Du selbst öffnest `https://iq-test.deinname.workers.dev/admin` und meldest dich mit deinem Passwort an.

> Der Knopf funktioniert, sobald der Ordner `iq-test` im Branch `master` liegt. Liegt er noch nur im Arbeits-Branch, nimm Weg 2.

### Weg 2: Von Hand im Cloudflare-Dashboard

1. Auf [dash.cloudflare.com](https://dash.cloudflare.com) kostenlos registrieren und anmelden.
2. Links **Workers & Pages** (Compute) öffnen → **Create** (Erstellen) → **Import a repository** (Repository importieren).
3. GitHub verbinden und das Repository **sevdesk-automatisch** auswählen.
4. Einstellungen:
   - **Project name:** `iq-test` (genau so, sonst schlägt der Build fehl)
   - **Build command:** leer lassen
   - **Deploy command:** `npx wrangler deploy`
   - **Root directory** (unter „Advanced“ / „Erweitert“): `iq-test`
   - Falls der Code noch nicht in `master` ist: unter **Branch** den Arbeits-Branch auswählen.
5. **Deploy** klicken und ca. 1 Minute warten.
6. Die angezeigte Adresse öffnen und `/admin` anhängen. Beim allerersten Aufruf fragt die Seite: **„Admin einrichten“**. Dort legst du dein Passwort fest. Ab dann bist nur du Admin, die Einrichtung ist danach gesperrt.

   Mach das direkt nach dem Bereitstellen, bevor du den Link weitergibst.

### Passwort vergessen?

Im Cloudflare-Dashboard beim Worker **iq-test** → **Settings** → **Variables and Secrets** → **Add** → Typ **Secret**, Name `ADMIN_PASSWORD`, Wert: neues Passwort → **Deploy**. Dieses Passwort funktioniert dann immer zusätzlich.

## Der Admin-Bereich

| Bereich | Was du siehst |
|---|---|
| **Live** | Wer gerade online ist, Abschnitt und Aufgabe mit Zeit („seit 0:23“), farbige Kästchen für jede Aufgabe (grün richtig, rot falsch), Fortschritt über alle sechs Abschnitte, Warnung bei Tab-Wechsel und Kopieren. Rechts ein Ereignis-Ticker: jede Antwort mit gewählter Antwort, Lösung und Antwortzeit. |
| **Ergebnisse** | Alle Personen mit IQ, 95-%-Bereich, Dauer, Status (läuft, fertig, abgebrochen). Verteilung aller IQ-Werte. Klick auf eine Person: Profil, jede einzelne Antwort mit Lösung und Zeit, die Aufgabe selbst mit Markierung (grün Lösung, rot gewählt), Tab-Wechsel mit Uhrzeit. Export als CSV (Excel). |
| **Aufgaben** | Statistik pro Aufgabe: Lösungsquote, Median-Antwortzeit, Trennschärfe, Reliabilität je Abschnitt. Jede Aufgabe lässt sich mit Lösung ansehen. |
| **Einstellungen** | Test öffnen/schließen, Ergebnis für Teilnehmende anzeigen oder nur für dich, optionaler Zugangscode, Titel, Passwort ändern, Daten löschen. |

## Was der Test misst

Der Aufbau folgt dem in der Intelligenzforschung verbreiteten CHC-Modell (Cattell-Horn-Carroll) und ähnelt in der Struktur klinischen Tests wie dem WAIS: mehrere Abschnitte für unterschiedliche Fähigkeiten, Übungsaufgabe mit Rückmeldung, steigende Schwierigkeit, feste Zeitlimits, Abbruchregel beim Merkspannen-Test.

| Abschnitt | Fähigkeit | Aufgaben | Zeit |
|---|---|---|---|
| Matrizen | Logisches Schlussfolgern (Gf) | 15 | 12 Min. |
| Sprache | Sprachliches Denken (Gc) | 19 | 8 Min. |
| Zahlen rückwärts | Arbeitsgedächtnis (Gwm) | bis 14 | ohne Limit |
| Zahlenreihen | Quantitatives Denken (Gq) | 15 | 10 Min. |
| Figuren drehen | Räumliches Denken (Gv) | 12 | 6 Min. |
| Symbolsuche | Verarbeitungsgeschwindigkeit (Gs) | bis 90 | 2 Min. |

**Auswertung:** Item-Response-Theorie (3PL-Modell). Jede Aufgabe hat eine Schwierigkeit, eine Trennschärfe und eine Ratewahrscheinlichkeit. Der Server schätzt daraus die Fähigkeit (EAP-Schätzer) und rechnet sie in die IQ-Skala um (Mittelwert 100, Standardabweichung 15), mit 95-%-Konfidenzintervall und Prozentrang. Die Lösungen bleiben auf dem Server, im Browser der Teilnehmenden sind sie nicht sichtbar.

**Ehrliche Grenze:** Ein echter klinischer IQ-Test ist an tausenden Menschen geeicht (normiert). Das geht mit einer neuen Webseite nicht von heute auf morgen. Die Aufgabenschwierigkeiten hier sind fachlich begründet gesetzt; das Konfidenzintervall ist deshalb bewusst breiter. Je mehr Leute den Test machen, desto besser kannst du im Bereich **Aufgaben** prüfen, ob die Schwierigkeiten stimmen.

Die Matrizen- und Figuren-Aufgaben werden vom Programm erzeugt (bei allen Personen identisch). Die Antwortmöglichkeiten der Matrizen sind so gebaut, dass man die Lösung nicht durch Abzählen häufiger Merkmale erraten kann.

## Kosten und Grenzen

Im kostenlosen Cloudflare-Tarif sind pro Tag 100.000 Anfragen enthalten. Ein kompletter Test braucht etwa 400, die Datenbank-Schreibvorgänge reichen für etwa 100 Personen pro Tag. Für einen Freundeskreis, eine Klasse oder ein Team reicht das locker. Wird die Grenze erreicht, geht es am nächsten Tag weiter; Kosten entstehen nicht.

## Später etwas ändern

Wenn du Code im GitHub-Repository änderst, stellt Cloudflare die neue Version automatisch bereit. Die gespeicherten Ergebnisse bleiben erhalten.

## Lokal ausprobieren (optional, für Entwickler)

```bash
cd iq-test
npm install
npx wrangler dev      # http://localhost:8787 und http://localhost:8787/admin
npm test              # prüft Aufgaben und Auswertung
```
