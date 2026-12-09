<p align="center">
  <img src="icons/icon.svg" width="96" alt="flixRatings-Icon">
</p>

<h1 align="center">flixRatings</h1>
<p align="center"><b>Letterboxd-Bewertungen direkt auf Netflix – als Firefox-Add-on</b></p>

<p align="center">
  <img src="docs/preview.svg" alt="Beispiel: Bewertungs-Abzeichen auf Netflix-Kacheln und in der Vorschaukarte">
</p>

> Inoffizielles Add-on. Nicht verbunden mit Netflix oder Letterboxd.

## Was es macht

- Zeigt auf **jeder Netflix-Kachel** unten links die öffentliche Durchschnittsbewertung von Letterboxd, inklusive Anzahl der Bewertungen.
- In der **größeren Vorschaukarte** (beim Darüberfahren) steht die Bewertung noch einmal. Ein Klick darauf öffnet den Film **auf Letterboxd**.
- **Serien**, die Letterboxd nicht führt, werden als „Serie“ markiert statt mit „–“ (erkannt über Wikidata und die Angabe „Serie / Staffeln“ in der Netflix-Vorschaukarte).
- **Falsche Zuordnung?** Mit der Maus über die Kachel fahren, Taste **I** drücken und den IMDb-Link des richtigen Titels einfügen.

## Installation

1. Unter [**Releases**](../../releases) die neueste `.xpi`-Datei herunterladen.
2. In Firefox `about:addons` öffnen → Zahnrad → **„Add-on aus Datei installieren…“** → Datei wählen.

Die Datei ist von Mozilla signiert und funktioniert in jedem normalen Firefox (ab Version 140). Updates kommen nicht automatisch – bei einer neuen Version einfach die neue `.xpi` installieren.

## So funktioniert es

```
Netflix-Kachel (Titel + Netflix-ID)
  └─► Zuordnung zu einer IMDb-ID
        1. eigene Zuordnung (Taste I)
        2. Wikidata über die Netflix-ID
        3. Wikidata über den exakten Titel
        4. unscharfe Wikidata-Suche (nur falls 1–3 nichts finden)
        5. TMDB (optional, mit eigenem API-Schlüssel)
  └─► Letterboxd-Seite zur IMDb-ID → Bewertung
```

- **Cache:** Bewertungen 1 Tag, Zuordnungen 30 Tage, „nicht gefunden“ 3 Tage – alles nur lokal im Browser. Abgelaufenes wird automatisch gelöscht.
- **Rücksichtsvoll:** begrenzte parallele Anfragen; bei „zu viele Anfragen“ wartet das Add-on und versucht es später erneut.

## Einstellungen

`about:addons` → flixRatings → Einstellungen:

- Bewertungen auf den Kacheln an/aus
- optionaler **TMDB-API-Schlüssel** (verbessert die Suche nach deutschen Titeln)
- eigene Zuordnungen bearbeiten, Cache leeren

## Datenschutz

Es werden nur **Titel, Jahr und Netflix-ID** der angezeigten Kacheln an Wikidata, Letterboxd und optional TMDB geschickt – ohne Cookies, ohne Kontodaten, ohne Tracking. Details: [DATENSCHUTZ.md](DATENSCHUTZ.md).

## Selbst entwickeln

Reines JavaScript ohne Build-Schritt – der Code im Repo ist genau der Code im Add-on.

```
manifest.json
src/
├── background/              Hintergrund: Titel → IMDb-ID → Bewertung
│   ├── util.js              Hilfsfunktionen (Titel normalisieren, Jahr)
│   ├── net.js               Netzwerk: Limits pro Dienst, keine Cookies, Wiederholen bei 429/5xx
│   ├── cache.js             lokaler Cache: Schlüssel, Laufzeiten, Aufräumen
│   ├── resolve/             Zuordnung Netflix-Titel → IMDb-ID, in dieser Reihenfolge:
│   │   ├── overrides.js       1. eigene Zuordnung (Taste I)
│   │   ├── wikidata-sparql.js 2./3. Wikidata exakt (Netflix-ID, Titel)
│   │   ├── wikidata-search.js 4. unscharfe Wikidata-Suche
│   │   ├── tmdb.js            5. TMDB (mit eigenem Schlüssel)
│   │   └── resolve.js         führt die Stufen nacheinander aus
│   ├── ratings/letterboxd.js Bewertung von der Letterboxd-Seite
│   ├── lookup.js            Titel → Bewertung mit Cache, Korrekturen, Serien
│   └── main.js              Einstieg: Nachrichten vom Inhaltsskript
├── content/                 auf netflix.com
│   ├── ui.js                kleine DOM-Helfer
│   ├── netflix.js           alles, was Netflix' Seitenaufbau kennt (Selektoren, Titel/ID auslesen)
│   ├── state.js             gemeinsamer Zustand der Seite
│   ├── queue.js             Anfrage-Warteschlange (sichtbare Kacheln zuerst)
│   ├── badge.js             Abzeichen auf den Kacheln
│   ├── preview-card.js      Bewertung + Link in der Vorschaukarte, Serienerkennung
│   ├── correction.js        Taste I: Zuordnung korrigieren
│   ├── scan.js              Kacheln finden, auf Änderungen reagieren (Einstieg)
│   └── content.css
└── options/                 Einstellungsseite
tests/                       Tests ohne Internet
```

Die Dateien werden in der Reihenfolge aus `manifest.json` geladen und teilen sich einen gemeinsamen Bereich – deshalb kommen Hilfsdateien zuerst und `main.js` bzw. `scan.js` zuletzt.

```bash
node tests/offline.test.mjs      # Suchlogik mit erfundenen Antworten (kein Netz)
node tests/load-order.test.mjs   # alle Dateien laden in Manifest-Reihenfolge fehlerfrei
npx web-ext lint                 # Mozillas Prüfung
npx web-ext build                # Paket nach dist/ (README, Tests usw. bleiben draußen)
```

Vorübergehend laden: `about:debugging#/runtime/this-firefox` → „Temporäres Add-on laden…“ → `manifest.json`.
