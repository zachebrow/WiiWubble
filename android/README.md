# Android phone and Meta Quest builds

WiiWubble's phone and Quest versions are the web client packaged as an app, so all
platforms always run the same game and talk to the same server.

## Play without installing anything

- **Phone:** open https://wiiwubble.zacee.party in Chrome, then menu → *Add to Home screen*.
  It installs as a full-screen app (it is a PWA). Tap to walk/act, drag to turn, pinch to zoom.
  Bluetooth controllers (Xbox, PlayStation, Switch Pro, 8BitDo) work too.
- **Quest:** open the same address in the Quest Browser and press **Tabletop AR (passthrough)**.
  Draw your play area on your floor or table with the trigger, then play.

## Build an APK for phones (Bubblewrap)

Needs Node and a JDK. Bubblewrap downloads the Android SDK the first time.

```powershell
npm i -g @bubblewrap/cli
cd android
bubblewrap build
```

This uses `twa-manifest.json` and produces `app-release-signed.apk`. The first run asks you
to create a signing key (`android.keystore`) — keep it private, and don't commit it.

## Build an APK for Quest

Quest runs web apps with full WebXR (passthrough and hand tracking) when they are packaged with
Meta's PWA tool:

Download `ovr-platform-util` from Meta's developer site ("Packaging a PWA" in the Quest docs), then:

```powershell
ovr-platform-util create-pwa -o wiiwubble-quest.apk --android-sdk <path-to-sdk> --manifest-content-file ../client/manifest.webmanifest --package-name dev.wiiwubble.quest --web-manifest-url https://wiiwubble.zacee.party/manifest.webmanifest
```

Install with SideQuest or `adb install wiiwubble-quest.apk`.

Status: the APKs are **not** built in this repo yet, because this PC has no Android SDK. The
config above is ready for it.
