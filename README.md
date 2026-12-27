# 3D Flappy Bird

Vite + React + TypeScript ile yazılmış 3D Flappy Bird oyunu. Capacitor ile iOS uygulamasına paketlenir.

## IPA dosyasını indirme

1. GitHub deposunda **Actions** sekmesine gir.
2. **Build iOS IPA** iş akışını aç. `main` dalına push, pull request veya **Run workflow** ile başlar.
3. Tamamlanan çalıştırmanın **Artifacts** bölümünden `3D-Flappy-Bird-unsigned.ipa` dosyasını indir.
4. İndirilen arşivi aç; içinden `3D-Flappy-Bird-unsigned.ipa` çıkar.

Bu IPA imzasızdır. iPhone'a yüklemek için bir sideload aracı gerekir.

## iPhone'a yükleme

- **AltStore:** AltStore'u bilgisayara ve iPhone'a kur, Apple ID ile eşle, IPA'yı AltStore üzerinden yükle.
- **SideStore:** SideStore kuruluysa IPA'yı SideStore ile açıp yükle.
- **Sideloadly:** iPhone'u USB ile bağla, Sideloadly'de IPA'yı seç, Apple ID ile imzala ve yükle.

İlk açılışta kamera, fotoğraf arşivi ve mikrofon izinlerini onayla. Selfie, kuşun kanatlı çizgi film 3D kafasına yerleşir. Tıklama ve ölüm seslerini Ayarlar menüsünden kaydedebilir veya ses dosyası seçebilirsin.

## Yerel geliştirme

```bash
npm install
npm run dev
```

Üretim derlemesi:

```bash
npm run build
```

iOS projesini eşitlemek için (macOS + Xcode gerekir):

```bash
npm run build
npx cap add ios
npx cap sync ios
```
