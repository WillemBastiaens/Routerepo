HIDDEN TRAILS - Website 1.0

INSTALLATIE (GitHub Pages):
1. Pak de ZIP uit.
2. Open de bestaande repository en kies Add file > Upload files.
3. Sleep index.html, reservatie.html, privacy.html en de volledige map assets naar de root (niet de bovenliggende map).
4. Commit changes. Behoud het bestaande CNAME-bestand. .nojekyll is optioneel voor deze website.
5. Wacht tot de Pages-deployment is afgerond en controleer de eigen domeinnaam.

De website heeft geen externe libraries nodig. Sfeerfoto's worden geladen via Unsplash; lokale SVG-landschappen dienen als terugvaloptie. De foto-URL's konden niet worden getest in de ontwikkelomgeving.
De website is een statische site met noindex, nofollow en noarchive op alle pagina's. Deze meta-tags zijn geen beveiliging: broncode en bestanden blijven publiek. Geen persoonlijke gegevens, echte boekingscodes of routebestanden in de repository plaatsen.
MIJN TRAIL EN TRAILBEHEER

De deelnemer gebruikt reservatie.html. De begeleider gebruikt trailbeheer.html
met een eigen code. De site leest de voortgang van een afzonderlijke Cloudflare
Worker met een D1-database. Er is geen wijziging aan het domein of GitHub Pages
nodig om deze dienst aan te sluiten.

1. Maak in Cloudflare een D1-database hidden-trails. Kopieer in de map server
   wrangler.example.jsonc naar wrangler.jsonc en vul het D1-database-ID in.
2. Voer in server de migratie uit met:
   npx wrangler d1 migrations apply hidden-trails --remote
3. Maak twee verschillende willekeurige codes. Gebruik per code 16 willekeurige
   bytes, bijvoorbeeld via crypto.randomBytes(16).toString('hex').toUpperCase().
4. Voeg in een lokaal bestand secrets.private.json drie sleutels toe:
   GUEST_CODE, GUIDE_CODE en TRAIL_CONFIG. Gebruik voor TRAIL_CONFIG de inhoud
   van de gekozen trailconfiguratie als JSON-tekenreeks. Zie trail.example.json.
   Een optionele revealAt gebruikt een ISO-datum met tijdzone. Eén unieke id
   hoort bij één wandeling. Hergebruik het ID alleen om de voortgang te behouden.
5. Publiceer vanuit server:
   npx wrangler deploy --secrets-file secrets.private.json
6. Vul in assets/trail-config.js de HTTPS-basisurl van de Worker in, zonder
   extra pad, en publiceer de websitepagina's en assets op GitHub Pages.
   Upload nooit bestanden met echte codes of een echte route naar GitHub Pages.
7. Test op twee telefoons met een afzonderlijk proef-ID. Ga daarna over op
   het echte trail-ID en deel de twee codes alleen met hun ontvangers.

Ontwikkelcontrole vanaf de hoofdmap: node --test server/worker.test.mjs
