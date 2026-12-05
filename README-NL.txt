ONE LIFE - APARTE BETAALADD-ON
================================

Wat zit hierin?
- backend/: aparte Node.js backend voor Mollie-checkouts en webhook-verificatie.
- frontend-snippets/: voorbeeldcode om je bestaande HTML-shop met de backend te verbinden.
- Floorcheckpoint: prijs = €0,50 x het gekozen floornummer.
  Voorbeelden:
    Floor 1  = €0,50
    Floor 10 = €5,00
    Floor 20 = €10,00
    Floor 50 = €25,00
    Floor 100 = €50,00

BELANGRIJK
----------
Dit is een aparte integratie-add-on. Je bestaande GitHub-project wordt niet overschreven.
De code kan niet zelfstandig weten welke ONE LIFE-account is ingelogd of hoe jouw
game floors opslaat. Je moet daarom de bestaande login en checkpoint-save integreren.

STAP 1 - Mollie
--------------
1. Maak een Mollie-account via https://www.mollie.com/be/
2. Activeer in Mollie de betaalmethodes die je wilt aanbieden.
3. Begin met de TEST API key.
4. Later, na testen en accountgoedkeuring, gebruik je de LIVE API key.
5. PayPal/kaart/Apple Pay/Google Pay/Bancontact zijn afhankelijk van wat Mollie
   voor jouw account en klant aanbiedt. Activeer ze in je Mollie Dashboard.

STAP 2 - Backend lokaal testen
------------------------------
1. Installeer Node.js LTS.
2. Open de map backend in een terminal.
3. Voer uit: npm install
4. Kopieer .env.example naar .env.
5. Vul MOLLIE_API_KEY, BASE_URL, FRONTEND_URL en een lange willekeurige JWT_SECRET in.
6. Start lokaal met: npm start

STAP 3 - KOPPEL JE BESTAANDE LOGIN
---------------------------------
De backend verwacht een JWT in:
  Authorization: Bearer <token>

De JWT moet door jouw bestaande vertrouwde ONE LIFE login/backend worden uitgegeven
en ondertekend met dezelfde JWT_SECRET. De account-ID moet in de "sub"-claim staan.

VOORBEELD VAN DE CLAIM:
  { "sub": "de-unieke-account-id" }

Gebruik geen account-ID die de speler zelf zomaar in een HTML-input kan invullen.
Zet JWT_SECRET en MOLLIE_API_KEY NOOIT in de frontend of in een publieke GitHub-repository.

STAP 4 - HOST DE BACKEND
------------------------
Je kunt de map backend als aparte Node-service hosten, bijvoorbeeld op Render.
- Build command: npm install
- Start command: npm start
- Voeg de environment variables uit .env toe in de hostinginstellingen.
- Stel BASE_URL in op de HTTPS-URL van de backend.
- Zorg voor een persistente schijf voor DATABASE_PATH, anders kan SQLite-data verloren gaan
  bij een herstart of redeploy.
- Gebruik voor productie een beheerde/persistente database en maak backups.

STAP 5 - KOPPEL DE HTML
-----------------------
1. Open frontend-snippets/shop-payment.js.
2. Zet ONE_LIFE_PAYMENT_API op jouw backend-URL.
3. Vervang getOneLifeAuthToken() door de functie die jouw bestaande login-token teruggeeft.
4. Voeg de functies toe aan je bestaande JavaScript.
5. Voeg de shopknoppen toe aan je bestaande shop, niet als vervanging van je hele HTML.

STAP 6 - FLOOR CHECKPOINT
------------------------
De frontend roept buyFloorCheckpoint(floor) aan.
De backend berekent zelf de prijs:
  prijs in euro = 0,50 x floor
  prijs in cent = 50 x floor

De speler kan de prijs in de browser niet goedkoper maken: de backend berekent en controleert
het bedrag zelf. Na een betaalde webhook wordt het checkpoint in de database geregistreerd.

LET OP: Je moet de checkpointlijst uit GET /api/my-checkpoints ophalen en die koppelen aan
jouw bestaande ONE LIFE floor/level-systeem. Deze add-on verandert jouw bestaande game-save
niet automatisch.

STAP 7 - TESTEN
---------------
- Test een mislukte betaling.
- Test een geannuleerde betaling.
- Test een geslaagde betaling.
- Test dat één betaling niet twee keer beloond wordt.
- Test Floor 10: de checkout moet €5,00 tonen.
- Test Floor 20: de checkout moet €10,00 tonen.
- Test dat een speler geen checkpoint krijgt vóór de webhook "paid" bevestigt.
- Test dat een speler niet zomaar het account van iemand anders kan gebruiken.

VEILIGHEID EN WETTELIJK
-----------------------
Dit is een integratieskelet, geen kant-en-klaar gecertificeerd betaalplatform.
Laat accountauthenticatie, opslag, refunds/chargebacks, belastingen, consumentenrechten,
privacy/GDPR en leeftijds-/vertegenwoordigingsvereisten correct afwerken voordat je live gaat.
Mollie rekent transactiekosten; controleer de actuele tarieven.
