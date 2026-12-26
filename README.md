# Endless Horizon

Endless Horizon is a synthwave indoor cycling training app that runs in the
browser. Ride structured workouts in a procedural 3D neon world while the app
controls your smart trainer and records the ride.

> Naming note: the repository and app are **Endless Horizon** (PWA name
> "Endless Horizon Cycling", short name "HorizonBike"). `metadata.json`
> still carries the earlier working name "NeonVelo" from the AI Studio
> export — that is left as-is until the owner decides which name to keep.

## Features

- **Smart trainer control** over Web Bluetooth using the FTMS profile:
  ERG target power, resistance and indoor-bike simulation (gradient),
  plus heart-rate, power and cadence sensor support. Device pairings are
  remembered between sessions.
- **Workouts**: a bundled library of `.zwo` workouts (in `workouts/`,
  auto-discovered at build time), built-in workouts, a workout builder,
  an FTP ramp test, free ride and auto-pause. The workout engine runs in
  a Web Worker.
- **Recording and Strava**: rides are recorded locally, exported as FIT
  files (with virtual GPS routes), and can be uploaded to Strava through
  the bundled Express server, which keeps all Strava credentials
  server-side.
- **Procedural 3D world** (three.js via react-three-fiber): scenery themes
  (Neon City, Neon Skyline, Morning City, Palm Grove, Cloud Horizon, Island
  Causeway and Branch A Countryside — a painted green-valley backdrop with
  dry-stone walls, field gates, rounded trees and sheep), a code-built
  cyclist with cadence-matched pedalling, weather
  (clear, fog, rain, storm), workout step gates and speed effects. An
  adaptive graphics governor scales resolution and post-processing to
  hold frame rate on modest hardware.
- **Procedural audio** with Tone.js — zone-reactive synthwave, no audio
  assets.
- **PWA** with offline support; settings, custom workouts and rides are
  stored in `localStorage`.
- **Simulated devices** are built in, so the app can be demoed and
  developed without a real trainer or sensors.

## Requirements

- **Node.js 22** (the version used in CI) and npm. npm is the project's
  package manager — `package-lock.json` is the lockfile.
- A **Chromium-based browser (Chrome or Edge)** for Web Bluetooth trainer
  and sensor connections. Firefox and Safari do not support Web
  Bluetooth; the app still loads there, but real devices cannot connect
  (simulated devices still work).

## Getting started

```bash
npm ci --legacy-peer-deps   # install dependencies
npm run dev                 # dev server (Express + Vite via tsx server.ts)
```

Then open <http://localhost:3000> (or the port set by `PORT`).

Other scripts:

```bash
npm run lint        # typecheck (tsc --noEmit)
npm test            # unit tests for the pure core logic
npm run build       # production build into dist/
npm run build:local # 1-click local app bundle into release-local/
npm run preview     # preview the production build
```

## Configuration

Copy `.env.example` to `.env` and fill in what you need. All variables are
optional unless you want Strava upload:

| Variable | Purpose |
| --- | --- |
| `APP_URL` | Public URL of the hosted app, used for the Strava OAuth callback. |
| `STRAVA_CLIENT_ID` / `STRAVA_CLIENT_SECRET` | Strava API application credentials (server-side only). |
| `STRAVA_ACCESS_TOKEN` / `STRAVA_REFRESH_TOKEN` | Optional pre-seeded Strava tokens. |
| `STRAVA_UPLOAD_SECRET` | If set, `/api/strava/upload` requires a matching `X-Upload-Secret` header. Uploads are localhost-only by default; set this before exposing the server beyond localhost. |
| `PORT` | Port for the Express server (default 3000). |

The server also reads `~/.endless-horizon-cycling.env`, so local builds can
keep Strava keys outside the repository.

## Project structure

```
src/
  core/        Pure workout logic (engine, ZWO parser, zones, ERG) + tests
  devices/     Web Bluetooth FTMS/sensors and simulated devices
  world/       three.js scenery themes, cyclist, weather, road
  recording/   Ride recorder, FIT encoder, virtual GPS, Strava client
  audio/       Procedural Tone.js music
  components/  React UI
  store/       zustand app store
  workers/     Workout engine Web Worker
workouts/      Bundled .zwo workout library
public/        PWA icons and skybox/skyline images
server.ts      Express server (static hosting + Strava proxy)
scripts/       Local bundle build script
```

## Deployment

Two GitHub Actions workflows are included:

- **Build** (`build.yml`) — typecheck, test and build on every push/PR,
  uploading the static `dist/` and the 1-click local bundle as artifacts.
- **Deploy to GitHub Pages** (`deploy-pages.yml`) — builds with the
  repository base path and publishes the static app to GitHub Pages.
  Note the Pages build is static-only: Strava upload needs the Express
  server running somewhere (for example the local bundle).

## Licence

No licence file is present in this repository, so no licence is granted by
default. Add one (for example MIT) if you want others to reuse the code.
