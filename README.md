# DengiTree

A living, collaborative and verified family network. Discover your connections. Preserve your legacy.

## Stack

- React 19 + TypeScript
- Vite
- Tailwind CSS v4

## Develop

Core UI is **React + Vite** (`src/main.tsx`). For a **Flutter mobile shell** (phone app feel), use `mobile/lib/main.dart`.

### Web (browser)

```bash
npm install
npm run dev
```

### Flutter mobile shell (recommended local “app” feel)

Terminal 1 — start the web UI:

```bash
npm run dev
```

Terminal 2 — run Flutter:

```bash
cd mobile
flutter run
```

Or use the IDE **main** run configuration (points at `mobile/lib/main.dart`).

- Debug loads `http://10.0.2.2:5173` (Android emulator) / `http://127.0.0.1:5173` (iOS simulator)
- Release loads the hosted app (`https://dengitree.web.app`)
- If Vite is not running, the app offers **Open hosted app instead**

### Capacitor Android (native package without Flutter)

```bash
npm run android:apk          # build web + sync + assemble debug APK
npm run android:open         # open android/ in Android Studio
```

Debug APK: `android/app/build/outputs/apk/debug/app-debug.apk`

## Build

```bash
npm run build
npm run preview
```

## Family invitations (Firebase)

Adding a **living** spouse, parent, child, or sibling with an email creates a Firestore invitation and queues an email with a join link (`/join/{token}`) that includes their **role**. Deceased relatives are saved without sending email.

### One-time setup

1. Enable **Firestore** and **Cloud Functions** (Blaze plan) in the [Firebase console](https://console.firebase.google.com/project/dengitree).
2. Install the [**Trigger Email**](https://extensions.dev/extensions/firebase/firestore-send-email) extension on project `dengitree`, collection **`mail`**, and configure SMTP (e.g. SendGrid, Mailgun, or Gmail).
3. Deploy rules, indexes, and functions:

```bash
cd functions && npm install && npm run build && cd ..
firebase deploy --only firestore,functions --project dengitree
```

4. Deploy the web app: `npm run deploy`

### Callable functions

- `createFamilyMemberInvite` — add relative + email invite  
- `createShareInvite` — generic invite link (Invitations page)  
- `getInvitationByToken` — public preview for `/join/:token`  
- `acceptInvitation` — after sign-up/login, attaches role to the user profile  
