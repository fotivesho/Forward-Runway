# iOS app rules

- The app's logic must match the website's. Port web code (src/lib/engine, src/lib/view) to Swift line for line, and add golden fixtures from the web (src/lib/engine/ios-golden.test.ts) for every ported function. Don't invent app-only calculations; presentation can differ, numbers can't.
- If the app needs logic the web doesn't have yet, add it to the web first (or flag it to the user), then port it.
- Keep the product rules: protected funds never suggested, no automatic budget trimming, Needs/Wants only if the user created them, demo data fictional.
- Design: native SwiftUI, Liquid Glass, SF Symbols, brand colours from DesignSystem/Theme.swift; no plain default controls where a branded one exists.
