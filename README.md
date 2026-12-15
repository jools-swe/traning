# KÖTTA

En snorenkel träningsapp för telefonen. Du trycker på Börja kötta! och kör.

- **Pass:** tryck på pilen bredvid Börja kötta! för att byta pass eller skapa ett nytt. Pennan konfigurerar passet. Rekord och historik finns under Statistik.
- **Övningar:** väljs ur ett bibliotek med ett sextiotal vanliga övningar. Sökningen fungerar på svenska och engelska. Saknas en övning skapar du en egen, och den hamnar i ditt bibliotek. Samma namn varje gång gör att rekorden går att jämföra. Alla övningar i biblioteket har en animation, och egna övningar med en orange prick har också fått en. Övriga visar en pulserande glöd. Knapparna överst filtrerar på utrustning, och appen kommer ihåg ditt senaste val.
  - **AMRAP**: övningar med X reps var, 15/20/30 min med en timer som löper hela passet. Rundor sparas med upplägget (övningar, reps, vikt). Rekord jämförs bara mot samma upplägg, och äldre upplägg syns grupperade i historiken.
  - **Set & reps**: uppvärmning och övningar med set, reps eller tid, vikt och vila. Gjorda pass loggas.
  - Kugghjulet vid passnamnet i inställningarna: duplicera eller ta bort passet.
- Repsövningar: du trycker var som helst på skärmen när du är klar. Med ‹ ångrar du ett feltryck.
- Tidsövningar och vila: stor nedräkning med pip vid 3-2-1. Tryck på skärmen för att pausa.
- Skärmen hålls vaken under passet och appen fungerar offline.
- All data ligger i telefonen. Inga konton, ingen spårning och inga externa beroenden.

## Filer

```
index.html             vyerna (start, pass, klart, inställningar)
style.css              utseende – färgerna ligger överst i :root
app.js                 all logik
figures.js             streckgubbarna (två ställningar per övning)
library.js             övningsbiblioteket (namn, utrustning, sökord)
sw.js                  offline-stöd (service worker)
manifest.webmanifest   gör att den beter sig som en app på hemskärmen
icons/                 appikoner
fonts/                 Space Grotesk (appens typsnitt, SIL Open Font License)
```

---

## Dela appen med någon

Skicka adressen, https://jools-swe.github.io/traning/. Mottagaren öppnar den i Safari och väljer Dela → Lägg till på hemskärmen. Hen börjar med en tom app och skapar sina egna pass, antingen från grunden eller från mallen KB-komplex. All data ligger i respektive telefon, så ingen ser någon annans pass eller resultat.

---

## 1. Engångsfix: git och GitHub

**Installera git** (Mac): `xcode-select --install` i Terminal. På Windows installerar du från git-scm.com.

**Säkra kontot**
1. Slå på tvåstegsverifiering under GitHub → Settings → Password and authentication.
2. Dölj din e-post. Gå till Settings → Emails och kryssa i *Keep my email addresses private* och *Block command line pushes that expose my email*. Där visas också en adress av typen `12345+användarnamn@users.noreply.github.com`. Använd den i git, annars hamnar din riktiga e-post i varje commit, och den är publik.

**Berätta för git vem du är** (görs en gång per dator):
```bash
git config --global user.name "Ditt Namn"
git config --global user.email "12345+användarnamn@users.noreply.github.com"
git config --global init.defaultBranch main
```

**Logga in från terminalen**. Enklast är GitHub CLI (`brew install gh` på Mac):
```bash
gh auth login        # välj GitHub.com → HTTPS → logga in med webbläsaren
```
Det ersätter lösenord och tokens som du annars måste hantera själv.

## 2. Lägg upp projektet

```bash
cd sökväg/till/traning
git init
git add .
git commit -m "Första versionen"
gh repo create traning --public --source=. --push
```

Utan `gh`: skapa ett tomt repo på github.com och kör sedan:
```bash
git remote add origin https://github.com/ANVÄNDARNAMN/traning.git
git push -u origin main
```

## 3. Slå på GitHub Pages

1. I repot: **Settings → Pages**.
2. Under *Source* väljer du **Deploy from a branch**, sedan branch **main** och mapp **/ (root)**. Spara.
3. Kryssa i **Enforce HTTPS**.
4. Efter någon minut ligger appen på `https://ANVÄNDARNAMN.github.io/traning/`.

## 4. In i iPhonen

1. Öppna adressen i **Safari**.
2. Tryck på dela-knappen och välj **Lägg till på hemskärmen**.
3. Starta alltid från ikonen och ställ in ditt pass där. Hemskärmsappen och Safari har separata data.

---

## Uppdatera med en ny version från Claude (enklast)

1. Ladda ner `traning.zip` (låt den ligga i Hämtade filer).
2. Kör i Terminal:
   ```bash
   bash ~/Documents/traning/uppdatera.sh "Vad som ändrats"
   ```
   Skriptet hittar själv den senaste nedladdningen, oavsett om den är uppackad eller heter `traning (1).zip`. Sedan kopierar det in filerna, committar, pushar och städar upp i Hämtade filer.
3. Stäng appen helt på telefonen och öppna den igen. Kolla versionen längst ner under kugghjulet.

## Vardagsflödet: ändra, committa, pusha

```bash
git status                 # vad har ändrats?
git diff                   # exakt vad har ändrats?
git add .                  # lägg allt i nästa commit (eller: git add app.js)
git commit -m "Längre pip när vilan är slut"
git push
```

Tips:
- **Små commits** med ett syfte var. Skriv meddelandet som en instruktion, till exempel "Lägg till paus", "Fixa dubbeltryck" eller "Mörkare bakgrund".
- **Testa lokalt först:** kör `python3 -m http.server 8000` i mappen och öppna `http://localhost:8000`. Från telefonen på samma wifi använder du `http://DATORNS-IP:8000`. Utan HTTPS fungerar inte offline-läget eller funktionen som håller skärmen vaken, men utseende och flöde kan du testa.
- **Ångra:** `git restore fil` slänger ändringar som inte är committade. `git log --oneline` visar historiken.
- **Större experiment** gör du i en gren: `git switch -c ny-grej`. Om det blir bra kör du `git switch main` och sedan `git merge ny-grej`.

**Uppdateringar på telefonen:** appen hämtar alltid senaste versionen när du har nät och använder den sparade bara offline. Efter en push räcker det att stänga appen helt och öppna den igen. GitHub Pages kan ligga upp till 10 minuter efter. Vilken version du kör står längst ner under inställningarna. Höj `APP_VERSION` överst i `app.js` vid varje ny version, så ser du direkt om telefonen har fått den.

---

## Säkerhet: vad som är gjort

- **Inga externa beroenden.** Inga CDN:er, typsnitt, analysverktyg eller npm-paket, så det finns ingen leveranskedja att attackera.
- **Content Security Policy** i `index.html`. Bara filer från sajten själv får laddas och köras. Inget inline-script och inga anrop till andra servrar.
- **Ingen HTML från data.** Allt användarinnehåll skrivs in som ren text (`textContent`), aldrig som HTML (`innerHTML`). Det stänger dörren för XSS.
- **Import valideras.** Max 100 kB, okända fält kastas, siffror begränsas till rimliga intervall och namn kortas till 40 tecken.
- **`no-referrer`.** Inga adresser läcker vidare.
- **Service workern** cachar bara egna filer inom appens egen sökväg.
- **Inget hemligt i repot.** Repot är publikt (gratis Pages kräver det), men det finns inget att läcka. Ditt pass ligger i telefonen och exporterade backupfiler ignoreras av `.gitignore`.

Bra att veta: alla dina Pages-sajter delar adressen `ANVÄNDARNAMN.github.io`. Lägger du upp andra projekt där kan de tekniskt sett läsa den här appens lagrade data. Det spelar ingen roll så länge allt är ditt eget, men lägg aldrig upp kod du inte litar på under samma konto. GitHub Pages låter dig inte sätta egna HTTP-headers, så CSP ligger som meta-tagg. Det räcker gott för en app utan backend.
