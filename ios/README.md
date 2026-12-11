# Runway Tomorrow — iPhone

## One-time setup on the Mac

1. Install **Xcode 26** from the Mac App Store. It includes Swift, SwiftUI and the iOS 26 SDK. Open it once and accept the license, and let it install the iOS platform.
2. Install **Homebrew** (skip this if `brew --version` works):
   ```sh
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```
3. Install **XcodeGen**:
   ```sh
   brew install xcodegen
   ```
4. In Xcode, go to **Settings → Accounts**, click **+**, and sign in with your Apple ID. A free personal team is enough to run the app on your own iPhone.

## Get the code and generate the project

```sh
git clone https://github.com/fotivesho/forward-runway.git   # or: cd forward-runway && git pull
cd forward-runway
git checkout claude/forward-runway-cashflow-pwa-3bpt6m
cd ios
xcodegen
open RunwayTomorrow.xcodeproj
```

Run `xcodegen` again whenever files are added or `project.yml` changes. The `.xcodeproj` is generated and isn't committed.

## Run on the simulator

In Xcode, pick an iPhone simulator from the device menu at the top, then press **⌘R**.

## Run on your iPhone

1. Connect the iPhone with a cable and tap **Trust** on the phone.
2. On the iPhone, open **Settings → Privacy & Security → Developer Mode**, turn it on, and restart the phone when asked.
3. In Xcode, select the **RunwayTomorrow** target, open **Signing & Capabilities**, and choose your **Team**. If `com.runwaytomorrow.app` is already taken under a personal team, change the bundle ID to something unique (for example `com.runwaytomorrow.app.dev`).
4. Pick your iPhone in the device menu and press **⌘R**.
5. The first time, the phone may say the developer isn't trusted. Open **Settings → General → VPN & Device Management**, tap your Apple ID, and choose **Trust**. Then run again.

With a free team, the app runs for 7 days before it needs reinstalling from Xcode. The paid program (your LLC enrollment) removes that limit and enables TestFlight.

## Tests

- Everything: **⌘U** in Xcode. This runs the app tests and the RunwayKit engine tests.
- Engine only, from Terminal:
  ```sh
  cd ios/RunwayKit && swift test
  ```

The engine tests compare the Swift forecast with fixtures produced by the web engine. To refresh the fixtures after changing the web engine, run this from the repo root:
```sh
UPDATE_IOS_FIXTURES=1 npx vitest run src/lib/engine/ios-golden.test.ts
```

See [PLAN.md](PLAN.md) for the architecture and build order.

## Sign-in and sync

Accounts → **Sign in** uses the same email and password as the website. Nothing secret is built into the app:
it asks the website for its public Supabase address and key (`/api/mobile/config`, the same two values every
web page already carries), then signs in with Supabase Auth and keeps the session in the iPhone's Keychain.

- **What syncs:** accounts, repeating items and their one-date changes, transactions (with notes, "not counted"
  and one-off labels), transfers, card statements, goals, forecast settings, category budgets, plans with their
  remembered costs and matches, the wish list, and "Not today". The website's other preferences are kept as
  they are and never changed by the phone.
- **How:** each sync sends only what changed on the phone since the last one (compared with the rows as last
  loaded, kept in Application Support), then loads the account and makes the phone match it. Rows the phone
  never loaded (history older than ~2 years) are never touched, a push that would delete most of a table is
  stopped, and the fictional sample never goes to a real account.
- **When:** on launch, when the app comes back to the front, and a couple of seconds after any change.
- **Signing out** forgets your numbers on the phone and brings the sample household back.
- **Testing a preview deployment:** in the sign-in sheet, "Using a test website?" takes its address.

Row mapping lives in RunwayKit (`Sync.swift`, `SyncTables.swift`, tested on Linux); the app side is in
`RunwayTomorrow/Sync`.
