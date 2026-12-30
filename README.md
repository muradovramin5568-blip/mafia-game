# Mafiya Onlayn — 5 nəfərlik oyun

## Fayllar
| Fayl | Nədir |
|---|---|
| `server.js` | Backend: Express + Socket.IO |
| `src/game.js` | Bütün oyun qaydaları (yalnız serverdə) |
| `public/index.html`, `style.css` | İnterfeys və dizayn |
| `public/app.js` | Frontend məntiqi |
| `public/assets.js` | Avatarlar və səs effektləri |
| `test/simulate.js` | 5 virtual oyunçu ilə test |
| `render.yaml`, `Dockerfile` | Yayım konfiqurasiyası |

## Kompüterdə işə salmaq
Node.js 18+ lazımdır.

    npm install
    npm start        # http://localhost:3000
    npm test

## İnternetdə yayımlamaq (Render, pulsuz plan)
1. github.com-da hesab açın və yeni repozitoriya yaradın (məs. `mafia-onlayn`).
2. ZIP-i açın. GitHub-da **Add file → Upload files** ilə `mafia-onlayn` qovluğunun
   **içindəkiləri** (`public`, `src`, `test` qovluqları ilə birlikdə) sürükləyib **Commit** edin.
   Kompüterdən etmək daha rahatdır.
3. render.com-a GitHub hesabınızla daxil olun → **New → Web Service** → repozitoriyanı seçin.
4. Ayarlar:
   - Language: `Node`
   - Build Command: `npm ci --omit=dev`
   - Start Command: `npm start`
   - Instance Type: `Free`
5. **Deploy** basın. Bir neçə dəqiqəyə `https://....onrender.com` linki hazır olacaq.
   Bu linki 4 dostunuza göndərin.

### Pulsuz planın məhdudiyyətləri
- 15 dəqiqə heç bir trafik olmayanda server yatır; növbəti açılış təxminən 1 dəqiqə çəkir.
- Server yenidən başlayanda otaqlar silinir (məlumat yalnız yaddaşda saxlanılır).

## Qaydalar
- Rollar: 1 Mafiya, 1 Komissar, 1 Həkim, 2 Sakin.
- Gecə (ən çox 60 san.): Mafiya seçir, Komissar yoxlayır, Həkim xilas edir.
  Həkim özünü seçə bilər, amma eyni adamı ardıcıl iki gecə yox.
- Gün (ən çox 3 dəq.): yazılı söhbət. Sağ olanların hamısı "hazıram" deyəndə səsvermə tez başlayır.
- Səsvermə (ən çox 60 san.): ən çox səs alan çıxır; bərabərlikdə heç kim çıxmır. Səslər sonda açıqlanır.
- Şəhər Mafiyanı çıxaranda qalib gəlir. Mafiya ilə cəmi 1 nəfər qalanda Mafiya qalib gəlir.
- Bağlantısı kəsilən oyunçu səhifəni yeniləməklə qayıdır; tab bağlanıbsa "Əvvəlki oyuna qayıt" düyməsi var.

## Təhlükəsizlik
- Rollar `crypto.randomInt` ilə serverdə paylanır; hər oyunçuya yalnız özünə aid məlumat göndərilir.
- Hər hərəkət serverdə yoxlanılır (mərhələ, rol, sağ olma, hədəf).
- Yenidən qoşulma gizli token ilə olur.
- Sorğu limiti, kod təxmininə qarşı məhdudiyyət, CSP başlığı; istifadəçi mətni HTML kimi icra olunmur.
