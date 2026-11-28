# Play Console, English only: everything to fill in

Every value to paste is in a code block, in English. Notes in Spanish explain where it goes. Sections follow the
Play Console menu. Version: **0.2.0, versionCode 10** (`android/app/build/outputs/bundle/release/app-release.aab`).

> Solo inglés: en *Grow users → Store presence → Main store listing → Manage translations*, el idioma
> predeterminado debe ser **English (United States) – en-US**. Si antes agregaste español, quítalo ahí para que la
> ficha quede solo en inglés.

---

## 1. Main store listing (Grow users → Store presence → Main store listing)

**App name** (30 max):

```
Honvert: Offline Converter
```

**Short description** (80 max, 77 used). Sin palabras de precio o promoción (*free, no ads, best, new*), que fue lo
que causó el aviso:

```
Convert images, video, audio and PDFs, make stickers and repair files offline
```

**Full description** (4000 max, 2595 used):

```
Honvert converts, repairs and turns your files into stickers right on your phone: images, GIFs, audio, video and PDFs. Everything is processed on your device.

YOUR FILES NEVER LEAVE YOUR PHONE
- The app does not request the Internet permission, so it cannot upload or send your files.
- No accounts, no sign-in, no ads, no tracking, no subscriptions.
- Works offline, anywhere.

STICKERS FOR WHATSAPP, TELEGRAM AND MORE
- Turn photos, GIFs and short videos into stickers: still or animated, always within WhatsApp's size limit.
- Remove a plain background, or let the built-in model cut out the person or object in a busy photo. It runs on your phone.
- Add a white or coloured outline, a shadow, a shape (circle, rounded square, heart) and your own text.
- Touch up any picture in the editor: erase, paint back what was cut, or draw, with undo.
- Build packs of 3 to 30 stickers and add them to WhatsApp. Reorder, replace, edit, set emoji and move stickers between packs.
- Import stickers you already have, including the ones you received in WhatsApp, and save your packs to your phone.
- Telegram picture and video stickers, and the video for WhatsApp's stickers with sound.

CONVERT
- Images: JPG, PNG, WebP, TIFF, BMP and ICO, also from HEIC and AVIF. Quality, size in percent or exact pixels, crop with a box you drag, rotate and mirror. Location and camera data are removed. Convert many at once.
- GIF: from videos or other GIFs. Frame rate, width, speed, crop, colours, repeat count, reverse or boomerang, and a time range.
- Audio: MP3, M4A, AAC, OPUS, OGG, WAV, FLAC and ALAC, or the sound from a video. Bitrate, speed, time range, mono, even volume, and title, artist, album and year.
- Video: MP4, MKV, MOV, AVI or WebM, up to 4K. Resolution, quality, frame rate, speed, crop, rotate, mirror, time range, and keep or remove the audio.
- PDF: images to PDF; merge, split, extract, reorder, delete or rotate pages; pages to JPG or PNG; compress; watermark; add or remove a password.

REPAIR
Recover what still opens or plays from a damaged photo, video, song, PDF, ZIP or Office file.

KEEPS WORKING IN THE BACKGROUND
Long conversions keep running while you use other apps. The progress notification shows how far along it is, and you can cancel it from there.

GOOD TO KNOW
- Compressing a PDF turns its pages into images to make the file smaller, so the text can no longer be selected.
- Lower quality settings give smaller files with less detail.
- Conversions use FFmpeg, and the subject cut-out uses the U²-Netp model, both open source. The full license notices are in Settings.
```

**Graphics** (en `docs/store/graphics/`):

| Campo | Archivo | Tamaño |
| --- | --- | --- |
| App icon | `icon-512.png` | 512 × 512 PNG |
| Feature graphic | `feature-graphic-1024x500.png` | 1024 × 500 PNG |
| Phone screenshots (en este orden) | `screenshots/01-home.png` … `06-repair.png` | 6 × 1080 × 2160 |

Borra las 4 capturas viejas (las de la v0.1, con *Settings* y *Licenses*) antes de subir las nuevas. Tablet,
Chromebook y video de YouTube son opcionales; déjalos vacíos.

## 2. Store settings (Grow users → Store presence → Store settings)

- **App or game:** App
- **Category:** Tools
- **Tags:** elige hasta 5 de la lista de Play que encajen, por ejemplo *File converter*, *Video editor*,
  *Photo editor*, *PDF*, *Stickers* (los nombres exactos dependen de la lista que te muestre Play).
- **Email address:**

```
altaga@protonmail.com
```

- **Website:** vacío (es opcional).
- **Phone number:** vacío (es opcional).
- **External marketing:** marcado, para que Google pueda promocionar la app.

## 3. Release (Test and release → Production, o la prueba cerrada)

Sube `app-release.aab` (versionCode 10). **Release name:**

```
0.2.0 (10)
```

**Release notes** (500 max). Play pide la etiqueta de idioma:

```
<en-US>
Stickers got a big update: cut out the subject of any photo with a built-in offline model, an editor to erase, restore and draw, text, shapes and shadow. Manage packs: reorder, replace, edit, emoji, move between packs, import stickers (also the ones from WhatsApp) and save packs to your phone. Animated stickers now always fit WhatsApp's size limit, whatever the video.
</en-US>
```

Si tu cuenta personal es nueva, Play exige una **prueba cerrada con 12 testers durante 14 días** antes de abrir
producción. Revisa en *Dashboard* qué te pide a ti.

## 4. App content (Policy and programs → App content)

### Privacy policy

```
https://altaga.github.io/Honvert/store/privacy-policy.html
```

La página se publica desde `docs/` en `main`. Ya menciona los stickers, el modelo de recorte y WhatsApp.

### App access

Elige **All functionality is available without special access**. Si pide explicación:

```
All functionality is available without special access. The app has no accounts, no sign-in and no restricted areas.
```

### Ads

**No, my app does not contain ads.**

### Advertising ID

**No**: la app no usa el ID de publicidad (el manifest de publicación no tiene el permiso `AD_ID`).

### Content rating (IARC questionnaire)

- Email: `altaga@protonmail.com`
- Category: **All other app types** (utility / productivity)
- Violence, sexuality, language, controlled substances, gambling: **No**
- Users can interact or exchange content: **No**
- Shares user's current location: **No**
- Allows users to purchase digital goods: **No**
- Web browser or search engine: **No**

Resultado esperado: *Everyone* / PEGI 3. Play calcula la clasificación final.

### Target audience and content

- Age groups: **13–15, 16–17, 18 and over**. No marques menores de 13: activaría las reglas de *Families*.
- Appeal to children: **No**.

### News apps

**No**

### Data safety

- Does your app collect or share any of the required user data types? **No**
- Is all of the user data collected by your app encrypted in transit? No se pregunta si respondiste No arriba.
- Account creation: **My app does not allow users to create an account**.
- Data deletion: no aplica (no recopila datos).

Por qué es verdad: el APK de publicación no pide `INTERNET`, no tiene analítica, anuncios ni reporte de fallos.
Que WhatsApp lea un paquete desde el teléfono, cuando el usuario lo pide, es una transferencia iniciada por el
usuario dentro del dispositivo, y Play no la cuenta como "compartir" datos.

### Government apps

**No**

### Financial features

**My app doesn't provide any financial features**

### Health

**My app does not have any health features**

### Foreground service permissions

Tipo: **Data sync**. Tareas: *Network transfer / sync* no aplica; elige la opción de procesar archivos o la más
cercana que ofrezca Play (*Other*) y pega:

```
Honvert runs a foreground service of type dataSync only while the user has started a file conversion. The service processes the files the user selected, entirely on the device, and keeps the conversion running when the user switches to another app. A notification shows the progress and a Cancel action. The service stops when the conversion finishes, when the user cancels it, or when Android's dataSync time limit is reached: the app handles the onTimeout callback and stops the conversion immediately.
```

**Video** (obligatorio, enlace de YouTube no listado o Drive público): 30–60 s grabando el teléfono. Empieza una
conversión larga (un video), cambia a otra app, baja la barra de notificaciones para mostrar el progreso y toca
*Cancel*.

## 5. Pricing and distribution (Monetize → Products → App pricing / Test and release → Countries)

- **Price:** Free. Una vez gratis, no se puede volver de pago.
- **Countries / regions:** todos los que quieras.
- **Export laws / US export:** la app solo trae cifrado estándar (TLS dentro de FFmpeg, que nunca se usa porque no
  hay permiso de red) y no implementa cifrado propio. Es tu declaración legal; si tienes dudas, consúltalo.

## 6. Last check before sending for review

- [ ] AAB versionCode 10 firmado con tu clave de subida (`CN=Victor Altamirano, O=Honvert`).
- [ ] Ficha solo en en-US; capturas viejas borradas, 6 nuevas subidas en orden.
- [ ] Descripción corta nueva pegada (el aviso de "price or promotion" desaparece al guardar).
- [ ] Política de privacidad abierta en el navegador y con fecha *November 28, 2026*.
- [ ] Declaración del servicio en primer plano con su video.
- [ ] *Publishing overview*: envía todos los cambios juntos para revisión.
