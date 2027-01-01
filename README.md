# Sözlər Meydanı — Pole Çudes tipli multiplayer viktorina

## Başlatmaq

```bash
npm install
npm start
```

Server standart olaraq `http://localhost:3000` ünvanında açılır. Render üçün `render.yaml` konfiqurasiyası saxlanılıb.

## Testlər

```bash
npm test
```

## Oyun qaydaları

- Bir otaqda maksimum 7 iştirakçı olur.
- Otaq sahibi ilk raundu başladır.
- 1-ci, 2-ci və 3-cü raundların qalibləri finalda yarışır.
- Final qalibi superfinala keçir.
- Tamaşaçılar oyuna baxa və çatda iştirak edə bilirlər.
- Oyun vəziyyəti Socket.IO vasitəsilə sinxronlaşdırılır; oyun qaydaları serverdə yoxlanılır.

## Qeyd

Söz bazasında hazırda Azərbaycan, Rus və İngilis dillərinin hər biri üçün 30 sual var. Yeni suallar `words.js` faylında eyni formatla əlavə edilə bilər.
