# Tasktria — product identity

## Confirmed name
The application is **Tasktria**, selected by the owner. Use this name consistently in the UI, documentation, CLI help, packaging metadata, and release descriptions. The wordmark is stylized as lowercase `tasktria`; prose uses `Tasktria`.

## Naming conventions
- Code repository: `tasktria`; separate private data repository: `tasktria-data`. Actual owner/repository URLs and branch remain configurable.
- Canonical CLI: `tasktria`; optional alias `tt` only if it does not conflict with existing commands. Never overwrite a user's unrelated command or shell configuration. Use the canonical executable in documentation.
- Backup file: `tasktria-backup.json`; Android release artifact: `tasktria.apk` (versioned release filenames are acceptable).
- Proposed tagline: **Your tasks. Your data. Everywhere.**
- Android application ID, npm registry package availability, license, domain and trademark clearance remain unresolved. Do not publish or reserve names without owner approval.

## Logo assets
The SVG files in `assets/branding/` are the editable master references, recreated from the selected concept in the design conversation:
- `logo-light.svg`: horizontal wordmark for light backgrounds.
- `logo-dark.svg`: horizontal wordmark for dark backgrounds.
- `icon.svg`: standalone triangular checkmark for compact uses.

The triangle's three connected points represent Linux Terminal, Android and Web; the checkmark represents task completion. Accent teal `#0D9488`, slate `#64748B`, light-background text `#0F172A`, dark-background text `#F8FAFC`. Use transparent SVG backgrounds, preserve proportions, keep sufficient contrast and avoid unnecessary decoration. The text uses system sans-serif; appearance may vary slightly by renderer. Do not depend on remote fonts. The teal accent may need accessible variants for UI text or controls; branding must not override accessibility.

## Platform integration
Use the horizontal logo in the Web/Android header or About screen when space permits, and the icon in compact navigation and browser favicon/PWA manifest. Generate Android launcher/adaptive icons with appropriate safe zones, foreground/background layers, and density assets; generate PWA PNG sizes as required by supported browsers (including maskable variants with padding). Keep the SVG masters tracked, generate derived raster assets at build time where practical. Generated binaries/build output remain outside Git. Test visual legibility at small sizes and in both themes. Linux CLI uses the textual name in help/version output; TUI may show a plain-text Tasktria header, never require images, Unicode glyphs or colors to operate.

Branding work must not delay core implementation or alter domain model, data/sync semantics or portability constraints. No external telemetry or brand service dependencies.
