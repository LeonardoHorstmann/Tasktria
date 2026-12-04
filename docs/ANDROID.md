# Tasktria Android preview

The preview reuses the Web workspace and wraps it in a Capacitor Android app. Its provisional application ID is `org.tasktria.preview`. The app includes its UI assets, so it can open offline without a local Web server. It needs an updated Android System WebView.

## Build a debug APK

The build machine needs Node.js 24, pnpm, JDK 21, Android SDK platform 36 and build tools 35.0.0. The pinned Capacitor generator creates the native host and Gradle wrapper in the ignored `apps/android/android/` directory. Keep native source changes in `apps/android/native/`.

```sh
./scripts/build-android.sh
```

The script builds the shared Web assets, refreshes the native project, and prints the absolute APK path on its final line. Once the Gradle dependencies are cached, use `./scripts/build-android.sh --offline` for an offline build. For the Gradle commands below, change to `apps/android/android/` first. Copy it to a test phone and open it there to install the preview. To build the app's instrumentation APK, run `./gradlew :app:assembleDebugAndroidTest`. To execute those tests, attach an Android device or start an emulator and run `./gradlew :app:connectedDebugAndroidTest`. The test uses synthetic tokens and verifies profile separation, replacement and deletion.

Use **New category** next to the category filter. Assign it when creating or editing a work item. Open an existing task and select **Promote to project** to make it available as a parent. Open **Custom fields** to create reusable definitions and **Comments** from a saved item. Select a category to rename or remove it, and review the confirmation before removing work.

Set **Start date**, **Deadline**, and **Dependencies** in the item editor. Open **Gantt** to see the current filtered schedule or **Calendar** to browse scheduled work by day, week, month or a custom range. Use **Filters, sort & group** to refine it and save a view on this device. Install the updated builds on every client before syncing scheduling fields. [Synchronization compatibility](SYNC_PROTOCOL.md#scheduling-fields)

Open **Repeat and reminders** to configure an item and **Notifications** to see its alerts. **Show device notifications** requests Android notification permission and schedules the active workspace's reminders. Android can deliver these approximate alarms while the app is closed. Device limits can delay alarms, and a force-stop prevents background delivery until the app is opened again. The app restores the saved schedule after normal device boot. Native delivery still needs a device test. [Android alarm scheduling](https://developer.android.com/develop/background-work/services/alarms)

## Configure GitHub

Open **GitHub settings** in the app. Enter your repository, branch and scoped GitHub token. Select **Remember token on this device** to restore synchronization after the app restarts. A saved token is encrypted with an Android Keystore AES-GCM key and stored in the app's no-backup directory. The shared GitHub adapter gets the token on demand. Use **Disconnect and forget token** to remove the saved credential. Workspace data remains available offline.

The Android host disables mixed content, WebView remote debugging and Capacitor logging, including logging of native bridge arguments. Both APKs built successfully. The app APK signature was verified. Keystore instrumentation and live sync still need an Android device or emulator. Release signing and package identity remain open. [Progress tracker](PROGRESS.md)

[Capacitor Android setup](https://capacitorjs.com/docs/v8/getting-started/environment-setup) · [Android Keystore](https://developer.android.com/privacy-and-security/keystore)
