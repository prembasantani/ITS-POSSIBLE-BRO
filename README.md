# ITS-POSSIBLE-BRO

<img src="docs/assets/logo.png" width="96" alt="It's Possible logo" />

A personal Android app for SDE-2 / Senior Backend interview prep. Lessons work offline,
every lesson has its own AI discussion chat, and questions asked without network are
queued and sent when the connection comes back.

Tracks: **Roadmap to 25+ LPA**, **DSA** (21 patterns, 158 problems), **System Design**
(fundamentals, DDIA 2nd edition Ch 1-14, case studies) and **Backend and Infra Depth**
(Linux, networking, Docker, deployment, AWS, observability, Kafka, Node internals, Postgres,
MongoDB, Redis, Kubernetes).

- **AI sync** (Plan tab): the server compares your goal profile and progress with the curriculum,
  writes a study plan, and adds new or refreshed lessons. Lessons you mark done or *settled* are
  never changed by a sync, and a refreshed lesson can be reverted to the reviewed version.
- **Learn with any AI, no server needed:** every section, lesson and DSA problem has
  *Study with any AI*. Copy its prompt into the Gemini app, ChatGPT or your IDE, get quizzed on
  failure modes, then paste the summary back as a learning note. On the Plan tab, *Update my
  course with any AI* turns your notes into new or improved lessons that you paste back in.
- **AI chat** per lesson, per section ("Ask about this section"), and per DSA problem
  ("Explain approach"), with quick prompts such as *Explain simpler* and *Go deeper*.
  Questions asked offline are queued and sent when the network returns.

Docs:
- [docs/SPEC.md](docs/SPEC.md): screens, data model, AI prompt design, lesson list.
- [docs/DEPLOY.md](docs/DEPLOY.md): how the AI part works and how to install and host the server.
- [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md): the system design of this app, as an interview case study.

```
app/      React Native CLI app (TypeScript, Android only, no Expo)
server/   Node + TypeScript + Express + MongoDB + Redis. Proxies all AI calls.
content/  Lesson markdown, DSA problem lists, and the build script for content/dist/catalog.json
docs/     Spec
```

## Install the APK (no Android Studio needed)

Every push to `main` builds an APK in GitHub Actions and publishes it to a pre-release, so there
is a direct link you can open on the phone (no GitHub login needed, the repo is public). Pushes to
other branches only run the fast checks (about 1 minute). To get an APK from a branch, open
**Actions -> CI -> Run workflow** and pick the branch.

- Latest from `main`: https://github.com/prembasantani/ITS-POSSIBLE-BRO/releases/download/apk-latest/its-possible.apk
- From a branch (after Run workflow): `.../releases/download/apk-<branch-with-dashes>/its-possible.apk`,
  e.g. `apk-feature-phase-1` for `feature/phase-1`

Open the link on the phone, then open the downloaded file and allow installing from unknown
sources when Android asks. Installing a newer APK over an old one keeps your progress.

It is a release build (JavaScript bundled, no Metro server needed) for both 32-bit and 64-bit
ARM phones (`armeabi-v7a`, `arm64-v8a`). It is signed with the React Native template's debug key,
which is fine for installing on your own phone but not for the Play Store.

If Android still says "package appears to be invalid": delete the partly downloaded file and
download again, and uninstall any older build of the app first (older builds were debug builds). Each CI run also keeps the APK
as a workflow artifact for 30 days (Actions -> CI run -> Artifacts, needs a GitHub login).

## Run the server

For hosting on a VPS (docker compose + automatic HTTPS) or on Render + MongoDB Atlas + Upstash,
follow [docs/DEPLOY.md](docs/DEPLOY.md). For local development:

Requirements: Node 20+, MongoDB 6+, Redis 6+, and a free Gemini API key from
<https://aistudio.google.com/api-keys> (or an Anthropic key with `AI_PROVIDER=anthropic`).

```bash
cd server
cp .env.example .env     # then fill in APP_TOKEN and GEMINI_API_KEY
npm install
npm run dev              # http://localhost:4000, check with: curl localhost:4000/health
```

Quick local MongoDB and Redis with Docker:

```bash
docker run -d --name mongo -p 27017:27017 mongo:7
docker run -d --name redis -p 6379:6379 redis:7   # any Redis 6+ works
```

Production: `npm run build && npm start`. The server reads lessons from
`content/dist/catalog.json`, so deploy the whole repo (or set `CATALOG_PATH`).

The phone needs to reach the server. Host it somewhere with HTTPS (a small VPS, Render,
Railway or Fly.io), because the app token is sent with every request. Plain `http://` to a
laptop on the same Wi-Fi also works for testing.

### Connect the app

In the app, open **Settings**, enter the server URL and the `APP_TOKEN` value, then tap
**Test connection**. The AI key stays in `server/.env` and is never in the APK.

## Develop the app

Requirements: Node 20+, JDK 17, Android SDK (only for local native builds; CI builds the APK for you).

```bash
cd app
npm install
npm start                 # Metro
npm run android           # build and install on a connected device or emulator
npx tsc --noEmit          # typecheck
npx jest                  # tests
```

Build a debug APK locally:

```bash
cd app/android
./gradlew assembleDebug   # output: app/build/outputs/apk/debug/app-debug.apk
```

## Content workflow

Lessons are AI-drafted once, reviewed by hand, and stored as static content. They are not
generated live in the app.

```bash
cd server
npm run draft-lesson -- --track dsa --id dsa-segment-trees --order 22 \
  --module "Advanced" --title "Segment Trees" --notes "range sum, point update"
# review and edit content/drafts/dsa-segment-trees.md, then move it into content/lessons/dsa/
node ../content/build.mjs   # rebuild content/dist/catalog.json and commit it
```

DSA problems for a pattern go in `content/problems/<lesson-id>.json`. CI fails if
`catalog.json` is out of date.

## Phases

- **Phase 1 (done):** app and server scaffolds, DSA and system design tracks, per-lesson AI chat
  with an offline queue, progress tracking, APK CI.
- **Phase 1b (done):** DDIA 2nd edition notes, career roadmap and backend/infra tracks, goal
  profile and AI sync with a study plan and new or refreshed lessons, settled lessons,
  per-section chat with quick prompts, hosting guide, system design doc.
- **Phase 2:** spaced-repetition quizzes, commute audio mode (react-native-tts), DDIA
  companion quizzes linked to case studies, mock interviews.
- **Phase 3:** LLD, AI engineering and interview readiness tracks, voice mock interviews,
  weak-area analytics.
