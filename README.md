# Mafiya Onlayn

5–12 nəfərlik real vaxt Mafia platforması (Node.js, Express, Socket.IO).

## Quruluş
| Fayl | Nədir |
|---|---|
| `server.js` | HTTP, Socket.IO, admin API |
| `src/game.js`, `src/roles.js` | Oyun qaydaları (yalnız serverdə) |
| `src/profiles.js` | Profil, reytinq, dostlar, tarixçə |
| `src/store.js` | Saxlama: Postgres və ya `data/db.json` |
| `src/filter.js`, `src/subscription.js` | Təhqir süzgəci, abunə kodları |
| `public/` | İnterfeys (`i18n.js`: az, tr, en), admin paneli |
| `test/simulate.js` | Avtomatik testlər (`npm test`) |

## İşə salmaq
    npm install
    npm start        # http://localhost:3000

## Render ayarları (Environment)
| Ad | Nə üçün |
|---|---|
| `DATABASE_URL` | Postgres ünvanı. **Olmasa profil, reytinq, dostlar və otaqlar hər yayımda/yuxudan sonra silinə bilər.** |
| `ADMIN_KEY` | `/admin.html` parolu (ən azı 12 simvol) |
| `SUB_SECRET`, `SUB_CONTACT` | İstəyə görə ödənişli rejim (abunə kodları) |

## Rollar
| Oyunçu | Tərkib (qalanı Sakin; Komissar 1, Həkim 1) |
|---|---|
| 5 | 1 Mafiya |
| 6 | 1 Mafiya, Mühafizəçi |
| 7 | Don, 1 Mafiya |
| 8 | Don, 1 Mafiya, Mühafizəçi |
| 9 | Don, 1 Mafiya, Mühafizəçi, Maniak |
| 10 | Don, 2 Mafiya, Mühafizəçi, Jurnalist |
| 11–12 | Don, 2 Mafiya, Mühafizəçi, Maniak, Jurnalist |

"Klassik" dəstdə yalnız Mafiya, Komissar, Həkim, Sakin olur.

- **Mafiya:** ən çox seçilən hədəf vurulur; bərabərlikdə Donun seçimi.
- **Don:** hədəf seçir və Komissarı axtarır. Komissar onu "təmiz" görür.
- **Həkim:** eyni adamı ardıcıl iki gecə xilas edə bilməz.
- **Mühafizəçi:** qoruduğu adama hücum olsa, özü ölür. Ardıcıl eyni adam olmaz.
- **Maniak:** tək oynayır; son iki nəfərdən biri olanda (Mafiya qalmayıbsa) qalib gəlir.
- **Jurnalist:** iki oyunçunun eyni tərəfdə olub-olmadığını öyrənir.
- **Qələbə:** şəhər — Mafiya və Maniak qalmayanda; Mafiya — sayı digərlərinə çatanda (Maniak varsa, çoxluq lazımdır).
- 30 gecədən sonra oyun heç-heçə bitir.

## Qaydalar
- Otaq sahibi müddətləri, səs dəyişməyi, bərabərlik qaydasını və turniri (3 və ya 5 oyun) seçir.
- İki dəfə hərəkət etməyən oyunçu AFK sayılır və mərhələ onu gözləmir.
- Botlu oyunlar reytinqə düşmür.
- Xal: qələbə 25, heç-heçə 10, məğlubiyyət 5, sağ qalmaq +5. Həftə Bazar ertəsi (Bakı vaxtı) başlayır.

## Məhdudiyyətlər
- Profil parolsuzdur: brauzerdə saxlanan açarla tanınır. Açar itsə, profil bərpa olunmur.
- Bu səbəbdən blok yalnız həmin profilə aiddir, adam yeni profil aça bilər.
- Söhbət yazılıdır (səsli danışıq yoxdur). Server bir nüsxədə işləməlidir.
