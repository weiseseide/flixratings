# Datenschutzerklärung – flixRatings

Stand: 8. Dezember 2026

flixRatings – Letterboxd für Netflix ist eine inoffizielle Firefox-Erweiterung. Sie ist nicht mit Netflix, Letterboxd, Wikidata oder TMDB verbunden.

## Was die Erweiterung tut
Auf netflix.com liest sie den Titel und die Netflix-ID der angezeigten Titelkacheln aus. Damit sucht sie die öffentliche Durchschnittsbewertung des Titels auf Letterboxd und zeigt sie auf der Kachel an.

## Welche Daten an wen gehen
Für jede sichtbare Kachel werden **nur der Titel, das Erscheinungsjahr (falls bekannt) und die Netflix-ID** an folgende Dienste geschickt:

| Dienst | Zweck | Wann |
|---|---|---|
| Wikidata (query.wikidata.org) | Titel einer IMDb-ID zuordnen | immer |
| Wikidata-Suche (www.wikidata.org) | unscharfe Titelsuche | nur wenn die exakte Suche nichts findet |
| The Movie Database (api.themoviedb.org) | Titel zuordnen, wenn Wikidata nichts findet | nur wenn du einen eigenen TMDB-Schlüssel einträgst |
| Letterboxd (letterboxd.com) | öffentliche Bewertung abrufen (anhand der IMDb-ID) | immer |

Es werden **keine** Daten über dein Netflix-Konto, deinen Verlauf außerhalb der Kacheln, deine Wiedergabe oder persönliche Angaben übertragen. Anfragen an Letterboxd gehen ohne Cookies raus (`credentials: "omit"`), du wirst dort also nicht wiedererkannt.

Für die Verarbeitung durch diese Dienste gelten deren eigene Datenschutzerklärungen.

## Was lokal gespeichert wird
- Ein Zwischenspeicher der Bewertungen (1 Tag) und der Zuordnung Netflix-Titel → Film (30 Tage), damit nicht bei jedem Seitenaufruf neu gesucht wird. Abgelaufene Einträge werden automatisch gelöscht.
- Deine eigenen Zuordnungen (Taste **I** auf einer Kachel).
- Deine Einstellungen und, falls eingetragen, dein TMDB-Schlüssel. Einstellungen liegen in `storage.sync` und werden über Firefox Sync synchronisiert, wenn du Sync nutzt.

Der Entwickler erhält keinerlei Daten. Es gibt kein Tracking, keine Werbung und keine Analyse.

## Löschen
In den Einstellungen der Erweiterung „Cache leeren“ klicken oder die Erweiterung entfernen. Dann werden alle lokal gespeicherten Daten gelöscht.
