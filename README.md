# LiftTracker

**Plan your lifting, track your progress, and sync with Hevy.**

LiftTracker turns your training maxes, rep ranges, and effort targets into plate-rounded workout prescriptions. Build your own training days, adjust progression across a training cycle, and see how your strength changes over time. A recovery planner helps fit lifting and cycling into a repeating two-week schedule.

Use it in a browser or as an Android app. Workout data is stored locally in SQLite, and logging and charts work offline. The app uses **vanilla HTML/CSS/JavaScript** with no framework; you can open `index.html` directly without building it.

[Quick start](#quick-start) · [Hevy integration](#hevy-integration) · [Screenshots](#screenshots) · [Development](#development)

## Hevy integration

**Keep logging workouts in Hevy and use LiftTracker to plan what comes next.**

- **Import completed workouts:** bring mapped working sets into LiftTracker's history and use their estimated one-rep maxes and recent performance trends as strength references.
- **Send your plan to Hevy:** sync LiftTracker's calculated sets, reps, and plate-rounded weights to your mapped Hevy routines for the selected week.
- **Match your exercises and training days:** unique matches are filled automatically; review ambiguous or missing matches before syncing.

Sync imports performance first, then updates routines. Hevy is the source of truth for completed workouts; LiftTracker calculates the training plan. Sync does not edit completed Hevy workouts. Connecting alone never writes to your routines.

You'll need a Hevy API key. Android connects directly; browser use connects through the optional local companion server. See [connection and setup](#hevy-connection) below.

## Screenshots

Captured from the app with **synthetic sample workouts**. Hevy setup is shown disconnected, with no account or API key. Click any image to view it at full size.

**Today's workout** — prescribed loads, reps, and RPE alongside set logging and Hevy sync controls.

![LiftTracker Today screen showing an upper-body workout with prescribed weights, reps, RPE, and Hevy sync controls](docs/screenshots/today-desktop.png)

| Plan your progression | See your strength trends |
| --- | --- |
| [![Progression screen with editable RPE and rep schedules across a six-week training cycle](docs/screenshots/progression.png)](docs/screenshots/progression.png) | [![Analytics screen showing eight weeks of sample bench press estimated one-rep maxes, lifted weights, and reps](docs/screenshots/analytics.png)](docs/screenshots/analytics.png) |
| Drag chart points to adjust effort and rep targets by body part, week, and session. | Compare estimated one-rep maxes, weights, reps, and trends over your chosen period. |
| **Fit lifting around cycling** | **Connect your Hevy training** |
| [![Recovery Planner showing a two-week lifting and cycling schedule with day locks](docs/screenshots/recovery-planner.png)](docs/screenshots/recovery-planner.png) | [![Hevy integration settings showing API key entry and connection controls without credentials](docs/screenshots/hevy-integration.png)](docs/screenshots/hevy-integration.png) |
| Plan a repeating 14-day schedule with recovery constraints and optional day locks. | Connect with an API key, match exercises and days, then import history and sync routines. |

<details>
<summary>See the mobile workout view</summary>

The same workout controls adapt to a phone-sized screen.

<a href="docs/screenshots/today-mobile.png"><img src="docs/screenshots/today-mobile.png" alt="Mobile Today screen with Hevy controls and stacked exercise cards for logging weights, reps, and RPE" width="280"></a>

</details>

LiftTracker workout data and Recovery Planner settings are stored separately in browser storage. Planner schedules persist in this browser, but they are not included in LiftTracker JSON export/import. The planner files are included in the production build.

## Features

- **Hevy integration** to import completed workouts and sync calculated prescriptions to your Hevy routines
- **6-week block periodization** with automatic deload weeks
- **RPE (Rate of Perceived Exertion) tracking** with body-part specific targets
- **Training Max progression** that automatically adjusts based on weekly performance
- **e1RM estimation** using blended formulas (Epley/Wathan/Lombardi)
- **Interactive charts** for RPE and rep progression with drag-to-edit
- **Multiple progression presets** (linear, wave, block, random)
- **Session logging** with weight, reps, and RPE
- **Exercise templates** for A/B upper/lower splits
- **Data export/import** to backup and restore your training data
- **Recovery planning** for a repeating two-week lifting and cycling schedule
- **Responsive design** with seven themes, including dark and light options

## Quick Start

1. Open `index.html` in your browser
2. Add exercises with their training max (TM)
3. Select a session template (A-Upper, A-Lower, B-Upper, B-Lower)
4. Log your lifts with weight, reps, and RPE
5. View progression trends and analytics

## Hevy connection

In Android, open the Hevy card on **Today**, paste your API key, and choose **Use key**. The app validates and stores it encrypted with an AES/GCM key held by Android Keystore; only encrypted data is kept in app-private preferences, excluded from Android backup. The key is restored to runtime memory after restart and sent directly to Hevy with Capacitor native HTTP. **Forget key** removes the encrypted value and its Keystore key. In a regular browser, direct Hevy access depends on Hevy's CORS policy, so use the companion server below. The browser sends the key to the loopback companion, which keeps it in memory or reads `HEVY_API_KEY`. The API key is never placed in LiftTracker state or exports.

On Android, **Export** opens the system Save As picker and starts in Downloads when the device supports it. Confirm the destination in the picker; the resulting JSON is stored in the visible location you select, not in the restricted `Android/data` app folder. If the picker is cancelled, no file is written.

Exercise and day mappings are stored locally per Hevy account and survive app restarts. The Today page reports saved mapping counts, whether the current account mappings have been verified after connecting, and the last sync outcome/time. Restoring a saved API key reconnects for a read-only mapping refresh; it never syncs automatically.

The normal LiftTracker **Export** includes a versioned, whitelisted copy of each Hevy account's exercise, day-to-routine, and routine-occurrence mappings. Importing a file with mappings restores them under their account IDs but clears saved routine snapshots and sync approval; reconnect and review setup before syncing. Importing an older file without a Hevy mapping section leaves existing mappings unchanged. API keys, routine snapshots, and cached workout data are never included in the mapping backup.

Connecting automatically saves unique exercise and day matches; ambiguous matches need manual selection. Each training day maps to a distinct Hevy routine. Missing exercises must be added in Hevy manually. Connecting never changes routines; pressing **Sync all days with Hevy** starts the import, calculation and routine updates. Previewing the outgoing plan is optional.

Sync first imports completed Hevy sets. Their best e1RM in the selected 1–6 week window replaces each mapped exercise's strength reference, even if the prior local TM was higher. Weekly best e1RMs show recent increases or decreases; missing measurements retain the existing TM. Routine target weights never establish strength. The app then determines sets, reps, RPE and plate-rounded loads from its templates and schedules. Each exercise receives the Today top set plus template sets minus one five-rep mini sets at the 13-rep-derived load. Managed RPE notes are updated while other notes, warmups, special sets, rest times, supersets and unrelated exercises are preserved.

Routine differences and old snapshots do not block sync. Each routine is freshly read and uniquely reordered exercises are matched by template ID before updating. Matched exercises sync even when other exercises in the same day are missing or ambiguous. Unmatched exercises are left untouched and flagged for manual correction; days without a usable routine or any matched exercises are skipped. Skipped items appear as neutral notices; matching exercises still report a successful sync. Red errors are reserved for actual request or save failures. A history read failure prevents all routine writes. Routine saves happen individually, so a save failure can leave other days updated. Repeating an unchanged sync sends no redundant updates. Sync changes routines, not completed workouts.

Hevy history import is manual from the **Import Hevy history & close week** button on Today or the matching Settings button. Choose a 1–6 week lookback (default 6, matching LiftTracker's 42-day rolling e1RM window). The app fetches at most 1,000 recent workouts (100 pages of 10), then imports eligible working sets from any workout in that range, including ad hoc workouts and routines without a mapped training day. Saved exercise mappings take priority; other exercises use strong, unique name matches against your LiftTracker exercises. Ambiguous or unknown movements are skipped, and history name matches do not change outgoing routine mappings. Incomplete setup does not block history import. It uses the set's Hevy RPE when valid, otherwise RPE 10, and computes e1RM with LiftTracker's existing formula. These sets are added to the normal History log and are persisted in SQLite with stable account/workout/exercise-occurrence/set IDs; repeating an import updates changed sets and removes deleted sets within the covered range without duplicating them or touching manual logs. Previously imported records outside the refreshed range remain in the log.

After importing, LiftTracker asks the same Close Week confirmation before progressing TMs. If you decline, the sets are still imported but TMs are unchanged. The current Close Week behavior scores sets from the last 7 days and references the best e1RM from the last 42 days; imported RPE is recorded and the existing scoring fallback is 8.5 when no target RPE is known, but the current progression function computes an RPE-based candidate and does not apply it. Its actual TM update is the maximum of the current TM and best rolling 42-day e1RM. This import does not replay several historical Close Weeks or infer historical target RPEs.

For browser use, start the companion and open `http://127.0.0.1:8787`:

```sh
python3 hevy-server.py
```

The browser companion forgets a session key when it exits or when you choose **Forget key**. Live Hevy API validation requires access to `api.hevyapp.com`.

## Android backups and Hevy setup

**Sync all days with Hevy** imports performance first and sends the app's
prescriptions second. Hevy owns completed workout measurements; LiftTracker owns
the training plan. The obsolete routine-target cache is removed on sync, and
Today always displays the app's calculated prescription. History is reconciled
only within the fetched lookback window, preserving older imported history and
manual logs. Weekly trends compare the last seven days with the preceding seven;
no comparison is shown without measurements in both periods. Repeating sync
does not apply a percentage increase again or advance the program week.

On Android, **Export** opens the system Save dialog. Choose Downloads and save
the JSON file. Backups are staged in app cache so a large training history does
not exceed Android's saved-activity message limit. Cancelling removes the
temporary file. The staged backup also survives an app process restart while
the picker is open.

Saved mappings and connection details survive app updates. Similar variants,
repeated occurrences and missing exercises appear as neutral notices for optional matching.
Changes to routine weights, reps or notes are accepted as the fresh merge base,
without a remote-conflict approval step.

SQLite and chart dependencies are bundled under `assets/vendor` so local,
file-based and Android use work offline. Regenerate them from the pinned npm
packages with `npm run build` (or `node scripts/build.cjs --vendor-only`).

Validation commands:

```sh
npm ci
npm test
npm run test:unit
python -m unittest tests.test_hevy_server
npm run build
npx cap sync android
```

With Java 17 and an Android SDK configured, build a separate testing copy with
`android/gradlew -p android :app:assembleDebug -PsideBySide`. It installs as
**LiftTracker Fixed** (`com.lifttracker.app.fixed`), preserving the existing app.
Omit `-PsideBySide` when building an update signed with the original app's key.

Run `npm run preview` to serve the app at `http://127.0.0.1:8765`.

## Project Structure

```
scripts/
├── index.html              # HTML entry point
├── planner.html            # 14-day concurrent training recovery planner
├── hevy-server.py          # Optional loopback companion; holds the API key in memory
├── css/
│   └── styles.css          # All styles
├── js/
│   ├── state.js            # State management & localStorage
│   ├── calculations.js     # Strength calculations (e1RM, TM progression, etc.)
│   ├── schedule.js         # RPE/rep presets and accessors
│   ├── data-io.js          # Import/export and session management
│   ├── pages.js            # Rendering for all pages
│   ├── progression.js      # Interactive progression charts
│   ├── analytics.js        # Trend analysis and summaries
│   ├── app.js              # App initialization and event listeners
│   └── hevy.js             # Hevy mapping, routine sync, and workout import
├── tests/
│   ├── hamburger.spec.js   # Playwright E2E tests
│   ├── hevy-client.test.cjs # Hevy mapping/sync/import tests
│   └── test_hevy_server.py # Companion server safety tests
└── package.json            # Dev dependency (Playwright)
```

## Pages

| Page | Purpose |
|------|---------|
| **Today** | Log today's session with prescribed loads based on TM and RPE |
| **Templates** | Create and manage workout templates |
| **Exercises** | Add/edit exercises and their training maxes |
| **History** | View past sessions and performance |
| **Settings** | Configure progression rates and units (lb/kg) |
| **Progression** | Interactive charts for RPE and rep percentages (draggable) |
| **Analytics** | Trends, summaries, and e1RM charts |
| **Recovery Planner** | Plan a repeating 14-day lifting and cycling schedule with recovery constraints |

## How It Works

**Training Max (TM)**: A reference weight (typically 90–95% of true 1RM) that all prescriptions are derived from.

**6-Week Block**: Weeks 1–5 are working weeks with varying RPE targets. Week 6 is a deload at 87.5% load.

**4 Sessions/Week**: A-Upper, A-Lower, B-Upper, B-Lower split.

**Automatic Progression**: Your TM adjusts based on how many reps you hit at the target RPE (+1% for strong weeks, -2.5% for struggle weeks, etc.).

## Testing

### Spread heavier sessions

In Progression, click **Spread heavy sessions**. Every active body-part group
receives equal priority. This reorders the current paired schedules; chest/back
and quads/hamstrings must already have complementary targets, and Upper/Lower
pairs must share their targets. The final week remains the deload.

The metric in `js/load-spacing.js` uses each exercise's actual rep range,
training max, and plate-rounded prescription. Effective load is
`prescribed weight / training max`. It follows a lift across all its scheduled
days in workout order, including the boundary into the next cycle.

- The heaviest third of working appearances counts as heavy, including all ties.
  Heavy exposures too close together incur a squared gap penalty.
- Every working load also contributes to a continuous closeness penalty, so a
  load just below the heavy cutoff still matters. Normalize the prescription
  within that lift's possible load range, square this heaviness, and sum
  `heaviness[i] * heaviness[j] / distance[i,j]^2` over every pair of appearances.
  Distance is the shorter gap around the repeating cycle, in appearances of
  that exercise. Deload exposures provide spacing and contribute zero heaviness.
- Repeated weights, worse RIR distributions, and loss of within-day effort
  variation are penalized. The search retains each day's exact rep-position
  distribution, opposing categories, paired-day targets, and the final week.
- Load metrics are normalized by each lift's number of appearances and averaged
  within its body-part group. The score combines the equal-weight group average
  with the worst group's loss, so more exercises or a preferred lift cannot
  dominate the search. Effort closeness and weekly mean RPE variance also count.
- A candidate is accepted only if it preserves every lift's existing peak load
  and heavy-gap penalty, and does not add repeated weekly weights. Adjacent load
  variation is normalized to the lift's possible load range and rewarded.
- 0-RIR targets are evenly shared across the populated workout variants for each
  category. Three such targets mean exactly one on variant 1, one on variant 2,
  and one on variant 3. An Upper/Lower pair counts once, and deload is excluded.
  For other counts, variant totals differ by at most one. This is a required
  condition for the returned schedule, rather than an optional score bonus.
- 0-RIR tests must also be balanced across early, middle and late working weeks.
  With three tests in six working weeks, one falls in weeks 1–2, one in 3–4,
  and one in 5–6, with at least two weeks between tests. They cannot all land
  in the same week. Deload is excluded from test counts and provides separation.

The deterministic search runs asynchronously so the interface remains usable.
It first searches permutations of whole prescriptions, which preserve each
lift's working weight distribution while moving its tests to different weeks.
It searches for improvements and does not guarantee a global optimum. It
changes only the RPE and rep schedules; registry entries, TMs and logs are intact.

Run the metric and optimizer regression tests with `npm run test:load-spacing`.
These use Node's built-in test runner and require no browser installation.

Run Playwright E2E tests:

```bash
npm test
```

Tests verify hamburger menu functionality, page navigation, and tab switching.

## Requirements

- **Browser**: Modern browser with localStorage support (Chrome, Firefox, Safari, Edge)
- **JavaScript**: No external JS framework required

## External Resources

Charts and SQLite dependencies are bundled locally for offline use:
- Chart.js 4.4.1 (charting library)
- chartjs-plugin-dragdata 2.2.4 (interactive editing)
- sql.js 1.10.3 (SQLite storage)

## Development

- Edit files directly—no build step required
- Changes appear immediately in the browser
- Always call `persist()` after mutating state
- JavaScript is split across `js/*.js` files loaded via `<script>` tags in `index.html`

To refresh the README screenshots after a UI change, run `node scripts/capture-screenshots.cjs` after installing dependencies with `npm ci`. The capture script uses an installed Chrome browser, a fresh browser context, and synthetic data, with network requests blocked. Set `SCREENSHOT_BROWSER=msedge` to use Edge instead. Images are saved under `docs/screenshots/` and are not included in the app build.

## License

Open source. Feel free to use, modify, and redistribute.
