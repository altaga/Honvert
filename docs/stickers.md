# Sticker formats: what each app accepts, and what Honvert makes

Researched 2026-11-26. Sources at the end. Numbers marked *official* come from the app makers' own docs or
sample code; *reverse-engineered* comes from people decompiling or sniffing WhatsApp, not from WhatsApp.

## 1. WhatsApp stickers (official, third-party packs on Android)

| Item | Rule |
|---|---|
| Format | WebP |
| Size | exactly 512 × 512 px, transparent background |
| Static file | ≤ 100 KB |
| Animated file | ≤ 500 KB — counted as 500,000 bytes; files near 494 KB have been rejected, so aim at ≤ 450 KB. Total ≤ 10 s, each frame ≥ 8 ms, loops and stops on the first frame — so the first frame must show the whole sticker |
| Look | 8 px white outline recommended, so the art reads on any chat background; design guides add a 16 px safe margin |
| Tray icon | 96 × 96 px, ≤ 50 KB (PNG in the sample app) |
| Pack | 3 to 30 stickers, never mixing static and animated; `animated_sticker_pack` true for animated packs; up to 10 packs per app |
| Emoji | required, 1 to 3 per sticker |
| Accessibility text | optional, ≤ 125 characters static, ≤ 255 animated |
| Identifier | a–z A–Z 0–9 `_` `-` `.` space, < 128 characters; name and publisher ≤ 128 |
| Updates | bump `image_data_version` whenever a sticker or the tray icon changes (`avoid_cache` is ignored since 2.25.9.78) |

**How an app hands a pack to WhatsApp.** A `ContentProvider`, `exported="true"`,
`readPermission="com.whatsapp.sticker.READ"`, answers four paths:

- `metadata` and `metadata/<pack>` — columns, in this order: `sticker_pack_identifier`, `sticker_pack_name`,
  `sticker_pack_publisher`, `sticker_pack_icon`, `android_play_store_link`, `ios_app_download_link`,
  `sticker_pack_publisher_email`, `sticker_pack_publisher_website`, `sticker_pack_privacy_policy_website`,
  `sticker_pack_license_agreement_website`, `image_data_version`, `whatsapp_will_not_cache_stickers`,
  `animated_sticker_pack`.
- `stickers/<pack>` — `sticker_file_name`, `sticker_emoji` (comma-separated), `sticker_accessibility_text`.
- `stickers_asset/<pack>/<file>` — the file itself (`image/webp`; the tray icon `image/png`).

Then the app starts `com.whatsapp.intent.action.ENABLE_STICKER_PACK` with extras `sticker_pack_id`,
`sticker_pack_authority`, `sticker_pack_name`. WhatsApp shows its own confirmation; on failure it returns
`RESULT_CANCELED` with a `validation_error` string. Whether a pack is already added:
`content://com.whatsapp.provider.sticker_whitelist_check/is_whitelisted?authority=…&identifier=…`, column
`result` (`1` added). WhatsApp Business uses `com.whatsapp.w4b.provider.sticker_whitelist_check`. The app must
declare `<queries>` for `com.whatsapp` and `com.whatsapp.w4b`. Store rules: no "WhatsApp" in the app name; the
keyword "WAStickerApps" belongs in the store description.

## 2. WhatsApp sound stickers (new, November 2026)

**What is known for sure (WABetaInfo, Beebom).** In WhatsApp beta (Android 2.26.41.3 onward, now some iOS users)
you make one inside WhatsApp: *Create sticker* → pick a **video** from the gallery → WhatsApp turns it into an
animated sticker → *Add sound*: the video's own sound, a preset effect (Evil Laugh, Cat Purr…), an audio file,
or a voice note recorded there. Recipients see a speaker badge; it arrives muted, plays only when tapped, and
repeats three times, like the animation; it respects the phone's silent mode. It can be saved to favourites and
forwarded. End-to-end encrypted. No official limits or format are published. Observed in the betas (subject to
change): up to **5 s of sound** on a sticker made from a video, up to **10 s** on one made from a photo; an existing
sticker can get sound through *Edit*.

**What the format is (reverse-engineered, unverified by WhatsApp).** Two separately uploaded and encrypted
media, linked inside the message:

- the picture: an ordinary animated sticker — animated WebP, 512 × 512, ≤ 500 KB;
- the sound: **Ogg/Opus** (`audio/ogg; codecs=opus`), sent as an `AudioMessage` inside the sticker message
  (`StickerMessage.audioMessage`, protobuf field 26). A newer wrapper, `audioStickerMessage` (field 134), also
  exists; its contents are not decoded yet. Max audio length, sample rate and bitrate are unknown.

**Can an app make one for WhatsApp?** Not through any supported route:

- The third-party pack contract above has **no audio column**; pack files are limited to PNG/WebP. A sticker in
  a pack can never carry sound.
- The only way the community sends them is by speaking WhatsApp's network protocol through unofficial clients
  (Baileys, whatsmeow) with an account logged in — a bot. That needs Internet, a WhatsApp session, breaks with
  protocol changes and goes against WhatsApp's terms. Honvert has no Internet permission and will not do this.

**What Honvert does instead.** It prepares the source WhatsApp's own creator wants: a short square video with
clean, level sound (or a sound you choose), saved to the gallery. In WhatsApp: *Create sticker* → pick it → the
sound is already there. If WhatsApp ever opens sound stickers to other apps, the audio part is ready: Honvert can
already encode Ogg/Opus.

## 3. Telegram (official)

| Kind | Rule |
|---|---|
| Static | PNG or WebP, transparent, one side exactly 512 px and the other ≤ 512, ≤ 512 KB |
| Video | WEBM **VP9**, same 512 side rule, ≤ 3 s, ≤ 30 fps, ≤ 256 KB, **no audio stream**, should loop; alpha allowed |
| Animated TGS | Lottie only, 512 × 512, ≤ 3 s, 60 fps, ≤ 64 KB — vector art, not made from photos or video |
| Animated WebP | **not supported** by the import API |
| Emoji | at least one per sticker |

**Hand-off:** `org.telegram.messenger.CREATE_STICKER_PACK`, type `image/*`, `Intent.EXTRA_STREAM` (list of
URIs), `STICKER_EMOJIS` (one emoji string per sticker), optional `IMPORTER` (package name). Each import makes a
new pack in the user's account; Telegram asks for the name. The official sample only documents static images
(and TGS) for this route, so video stickers are saved as files and added with Telegram's @Stickers bot.

## 4. Signal and the "sticker maker" apps

Signal's support page refused automated reading (HTTP 403), so its numbers are unverified here; it is commonly
documented as PNG, APNG or WebP, 512 × 512, ≤ 300 KB, animated ≤ 3 s. A 512 × 512 WebP under 100 KB (static) or a
512 × 512 PNG meets that. Sticker maker apps (Sticker.ly, Personal Stickers and the like) import 512 × 512 WebP
or PNG with transparency — the WhatsApp output fits them.

## 5. What Honvert outputs, so every app accepts it

| Choice in Honvert | File | Fits |
|---|---|---|
| WhatsApp, still | WebP 512 × 512, transparent, ≤ 100 KB | WhatsApp, Signal, Telegram (static), sticker makers |
| WhatsApp, animated | animated WebP 512 × 512, ≤ 500 KB, ≤ 10 s, loops, first frame complete | WhatsApp, sticker makers |
| Telegram, still | PNG, longest side 512, transparent, ≤ 512 KB | Telegram, Signal, sticker makers |
| Telegram, video | WEBM VP9 with alpha, longest side 512, ≤ 3 s, ≤ 30 fps, ≤ 256 KB, no audio | Telegram video stickers |
| Sound sticker video | square MP4 with sound, ≤ 5 s, for WhatsApp's *Create sticker* | WhatsApp sound stickers |

Honvert aims under the limits (WhatsApp animated ≤ 450 KB, still < 100,000 bytes; Telegram video ≤ 250 KB) and adds
the recommended 8 px white outline by default. The file size is a hard limit, so Honvert encodes, measures, and lowers quality, then frame rate, until it fits —
never by cutting the duration the user picked.

## Sources

- WhatsApp sticker requirements and sample app: https://github.com/WhatsApp/stickers (Android README,
  `StickerContentProvider.java`, `AddStickerPackActivity.java`, `AndroidManifest.xml`)
- Sound stickers: https://wabetainfo.com/whatsapp-is-rolling-out-new-sound-sticker-messages-on-android/ ,
  https://wabetainfo.com/whatsapp-is-rolling-out-sticker-messages-with-audio-on-ios/ ,
  https://gadgets.beebom.com/news/whatsapp-sound-stickers-android-beta-testing
- Sound sticker internals (reverse-engineered): https://github.com/DavidRamirez206/whatsapp-sound-sticker-bot ,
  https://github.com/7ucg/whatsapp-docs/blob/main/WA_STICKERS.md , https://github.com/moothz/ravena-ai/issues/86
- Telegram: https://core.telegram.org/stickers , https://core.telegram.org/import-stickers ,
  https://github.com/DrKLO/TelegramStickersImport
