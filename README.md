# Mafiya Onlayn

5–12 nəfərlik real vaxt Mafia platforması (Node.js, Express, Socket.IO).

## Kompakt rejim

Otaqda səhnə tam ekranı tutur, mərhələnin düyməsi həmişə aşağıdadır. Çat, rol, qeydlər və tarixçə alt düymələrlə açılır. "Geniş" düyməsi əvvəlki görünüşə qaytarır.

## Söz növbəsi, jestlər və danışan oyunçu

- **Söz növbəsi** (otaq ayarı): gündüz hər canlı oyunçuya 30 saniyə verilir, yalnız o yazır və eşidilir. Sonra səsvermə başlayır.
- **Jestlər:** barmaqla göstərmək, masaya vurmaq, gülmək, çiyin çəkmək. Gecə və ölən oyunçu üçün bağlıdır.
- **Danışan oyunçu:** səsli danışıqda mikrofon səsinə görə, yazılı çatda isə mesaj gələndə personajın ağzı və başı tərpənir.

## Quruluş
| Fayl | Nədir |
|---|---|
| `server.js` | HTTP, Socket.IO, admin API |
| `src/game.js`, `src/roles.js` | Oyun qaydaları (yalnız serverdə) |
| `src/profiles.js` | Profil, reytinq, dostlar, tarixçə |
| `src/store.js` | Saxlama: Postgres və ya `data/db.json` |
| `src/filter.js`, `src/subscription.js` | Təhqir süzgəci, abunə kodları |
| `public/` | İnterfeys (`i18n.js`: az, tr, en), admin paneli |
| `src/events.js`, `evidence.js`, `missions.js`, `story.js`, `memories.js` | Yeni nəsil mexanikalar |
| `src/custom.js`, `ai.js`, `families.js`, `voice.js` | Xüsusi rollar, AI personajlar, ailə, səs icazələri |
| `test/simulate.js`, `test/nextgen.js` | Avtomatik testlər (`npm test`) |

## İşə salmaq
    npm install
    npm start        # http://localhost:3000

## Render ayarları (Environment)
| Ad | Nə üçün |
|---|---|
| `DATABASE_URL` | Postgres ünvanı. **Olmasa profil, reytinq, dostlar və otaqlar hər yayımda/yuxudan sonra silinə bilər.** |
| `ADMIN_KEY` | `/admin.html` parolu (ən azı 12 simvol) |
| `SUB_SECRET`, `SUB_CONTACT` | İstəyə görə ödənişli rejim (abunə kodları) |
| `ANTHROPIC_API_KEY` | İstəyə görə: botlar dil modeli ilə danışır. **Ödənişlidir** (istifadəyə görə); olmasa hazır cümlələr işlənir. `AI_MODEL` ilə model dəyişir. |
| `TURN_URL`, `TURN_USER`, `TURN_PASS` | İstəyə görə TURN serveri: bəzi mobil şəbəkələrdə səsli danışıq onsuz qoşulmur |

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
- Səsli danışıq cihazdan cihaza (WebRTC) gedir: oyunçular bir-birinin IP ünvanını görə bilər. Server bir nüsxədə işləməlidir.

## Yeni nəsil mexanikalar
Otaq sahibi "Otaq qaydaları" bölməsində ayrıca açır (ilkin olaraq hamısı bağlıdır, klassik oyun dəyişmir).

| Mexanika | Qayda |
|---|---|
| Sübut | Hər gecədən sonra doğru, amma natamam ipucu (üçlükdə dəqiq bir Mafiya, mafiya sayı, ayaq izi, cütlük). Bəzən bir Sakin şəxsi müşahidə edir. |
| Gizli tapşırıq | Hər oyunçuya bir şəxsi tapşırıq; yerinə yetirilsə +10 xal, +20 XP. |
| Təsadüfi hadisə | Gecə 45% ehtimal, hər biri oyunda bir dəfə: duman, komendant saatı, bayram, gizli səsvermə, sükut, ikiqat səs, mütləq çoxluq. |
| Süjet | 4 mövzu; hekayə ölümlərə və səsvermə qərarlarına görə dəyişir. |
| Məhkəmə | Səsvermə → müdafiə (yalnız müttəhim yazır) → sual-cavab → hökm (bərabərlikdə bəraət). |
| Səsli danışıq | Gecə yalnız Mafiya, ölənlər sağlara eşidilmir, müdafiədə yalnız müttəhim. |

Həmişə aktiv: **revanş** (hamı razılaşanda eyni heyətlə), **əşya atmaq** 🍅🌹🥚❤️🤡, **xatirələr** (MVP, statistika), **AI personajlar** (botların 4 xarakteri), **ailə çempionatı** (ən azı 3 üzv; qələbə 3, sağ qalmaq 1, tapşırıq 1).

**Xüsusi rollar:** otaqda ən çox 2, Sakinlərin yerinə, şəhər tərəfində. Güc limiti 4 xal: yoxlama/müalicə/atəş 3, blok/qoruma/izləmə 2, zireh/ikiqat səs 2. Gecə sırası: blok → müalicə/qoruma → hücum → zireh. Belə oyunlar reytinqə düşmür.

## 3D masa və musiqi
- `public/table3d.js` + `public/vendor/three.min.js` (three.js, MIT). WebGL olmayan cihazda adi görünüş açılır; Ayarlardan da söndürmək olar.
- Fon musiqisi brauzerdə bəstələnir (simli alətlər, böyük təbil, zəng, zal əks-sədası); düymə, mesaj və yağış səsi yoxdur. Xarici mahnı faylı yoxdur. Kino effektləri: kamera hərəkəti, işıq konusu, toz, səhnə başlıqları.

## Personaj şəkilləri
`public/portraits/` qovluğuna `1.jpg` … `12.jpg` qoyun (kvadrat, 512x512). Server yenidən işə düşəndə avtomatik görünür.
