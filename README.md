# Split

Split is a web app for sharing expenses on trips and at group events between multiple users. We're building it so a group can keep receipts and figure out who owes whom with ease, making everybody even in no time!

## Live app

[Open Split](http://162.243.4.166/)

## Product Vision

We want to make shared expenses easier to manage.

- keep a group's expenses together in one event.
- let friends/users join through an invite link without creating an account.
- Split costs equally or by percentage, depending on the expense.
- Show who owes whom and track payments. money is wired outside the app, and the recipient confirms when it arrives.

## Design

See [UX-DESIGN.md](UX-DESIGN.md) for our wireframes and prototypes.

## Team

- [Ryan Han](https://github.com/jiruiryanhan)
- [Chenxin Yan](https://github.com/cy2558)
- [Eric](https://github.com/paper595)
- [Tony Teng](https://github.com/Ljker233)

### Scrum roles
 
| Sprint | Scrum Master | Product Owner |
| ------ | ------------ | ------------- |
| 0      | Ryan Han     | Chenxin Yan   |
| 1      | Eric Kim     | Ryan Han      |
| 2      | Tony Teng    | Eric Kim      |
| 3      | Ryan Han     | Tony Teng     |
| 4      | Eric Kim     | Chenxin Yan   |

## Project Background

Split began as a team project for NYU's Agile Development and DevOps course in Fall 2026. We are building a mobile web app to help groups track shared expenses and work out who owes whom after trips and group events.

## Tech Stack

- Front-end: [React](https://react.dev/) 19 in plain JavaScript (JSX), built with [Vite](https://vite.dev/)
- Routing: [React Router](https://reactrouter.com/) (`react-router-dom`) in declarative mode
- Styling: [Tailwind CSS](https://tailwindcss.com/) v4
- Back-end: [Express](https://expressjs.com/) 5 on Node.js, tested with [Mocha](https://mochajs.org/), [Chai](https://www.chaijs.com/) with [chai-http](https://www.npmjs.com/package/chai-http), and [c8](https://www.npmjs.com/package/c8) for coverage
- Linting and formatting: [ESLint](https://eslint.org/) and [Prettier](https://prettier.io/)

## Running the Front-End

### Prerequisites

- [Node.js](https://nodejs.org/) 20.19+, 22.13+, or 24+ (includes npm)

### Install and run

```bash
cd front-end
npm install
cp .env.example .env
npm run dev
```

Then open http://localhost:5173 in your browser. Screens that load from the back-end also need it running, so [start the back-end](#running-the-back-end) in a second terminal. `VITE_BACKEND` in `front-end/.env` is the back-end's address.

### Other commands

Run these from the `front-end` folder.

- `npm run build` builds the app for production into `front-end/dist`.
- `npm run preview` serves the production build locally.
- `npm run lint` checks the code with ESLint.
- `npm run format` formats the code with Prettier.
- `npm run format:check` checks the formatting without changing any files.

### Back-end requests

A screen calls the Express server with the `backend` axios instance in `src/api.js`, using the route's full path:

```jsx
import { backend } from '../api.js'

backend.get('/api/events')
```

Screens move to the back-end one at a time. Until a screen has moved, it keeps reading the mock data below.

### Mock data

Screens that have not moved to the back-end yet read mock JSON from `front-end/public/mock/`, which Vite serves at `/mock`. Never hard-code events, people, receipts, amounts, balances, invite codes, or user info in a component. Load them with the shared axios instance in `src/api.js` inside `useEffect`:

```jsx
import api from '../api.js'

// remember which eventId the result belongs to, so an old event or error
// never shows while the next one loads
const [result, setResult] = useState(null)

useEffect(() => {
  // ignore a reply that arrives after eventId has changed
  let ignore = false
  api
    .get(`/events/${encodeURIComponent(eventId)}.json`)
    .then(response => {
      if (!ignore) setResult({ eventId, event: response.data })
    })
    .catch(() => {
      if (!ignore) setResult({ eventId, error: 'Could not load this event.' })
    })
  return () => {
    ignore = true
  }
}, [eventId])

const loaded = result?.eventId === eventId
```

| File                | Back-end call it stands in for                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `user.json`         | the signed-in account (Alex)                                                                                                         |
| `events.json`       | the signed-in user's events, for My Events                                                                                           |
| `events/<id>.json`  | one event with its participants, receipts, balances, and settlement (`all` and `fewest` transfers, each row with a payment `status`) |
| `invites.json`      | invite code lookup for the join screen (no match means an invalid link)                                                              |
| `return-links.json` | personal return link lookup for guests                                                                                               |
| `create-event.json` | response to creating an event; its id opens the empty `events/evt_7hq2xm.json`                                                       |
| `join-event.json`   | response to joining with an invite link (always returns Maya in Lisbon trip and her return link)                                     |
| `scan-receipt.json` | receipt photo reading, with a `read` and a `failed` result                                                                           |

- Amounts are whole cents (`31900` is $319.00). Dates are `YYYY-MM-DD`.
- Responses to actions are fixed files, so keep what the user typed (for example the event name) and take only the generated fields (id, invite code, return link) from the response. Changes made in the app live in React state and reset on reload.
- Joining an event with an invite link remembers who you are in it (`src/JoinedEventsContext.js`), so Settle up shows your own payments and the Mark paid button. To try it, open `/join/lis-9K2D`, join, then Continue to event and Settle up.
- `evt_lisbon` starts with every payment `unpaid`. `evt_lisbon_settling` is the same trip later on, with Maya's payment to Alex `pending` and the rest `confirmed`. It is not in `events.json`, so open it by URL, for example `/events/evt_lisbon_settling/settle-up`.
- Receipt photos are [Picsum](https://picsum.photos/) URLs stored in the JSON, such as this [example receipt photo](https://picsum.photos/seed/r_pingo/800/500).
- A missing mock file makes `api` reject the request, so handle it in `.catch`.
- A picked receipt photo is stored and "read" by the back-end: a file whose name contains `blurry` (for example `blurry-receipt.jpg`) comes back unread, and any other photo comes back as Pingo Doce, $36.00.

### Shared components

Every page renders inside `Layout`, so the header and spacing stay the same on every screen. The shared pieces live in `front-end/src/components/`, and the colors, font, and text sizes are Tailwind theme values in `src/index.css` (for example `text-muted`, `border-line`, `text-heading`).

| Component       | Use it for                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| `Layout`        | page column and header: `title`, optional `subtitle`, `left` and `right` actions (a `Link` or button), and `nav` |
| `BottomNav`     | event tab bar for `nav`: `eventId`; the event's organizer also gets the People tab                               |
| `Button`        | `variant` `primary`, `outline`, or `text`; `small` for row actions; `to` makes it a `Link`                       |
| `TextField`     | labelled input with `helper` or `error` text; other props go to the `<input>`                                    |
| `SectionLabel`  | small grey heading above a group, like "Active" and "Past"                                                       |
| `ListRow`       | one `<li>` with `title`, `subtitle`, and a `right` value; `to` makes the whole row a link                        |
| `EmptyState`    | centered `title` and `description` with an optional action as children                                           |
| `Sheet`         | bottom sheet and every menu (Account, event Menu); `closeLabel="Done"` replaces Cancel                           |
| `ConfirmDialog` | centered confirm with Cancel and `confirmLabel`; children go above the buttons (rename field)                    |
| `InviteSheet`   | "Invite people" sheet with Copy link and Share: `eventName`, `inviteCode`, and `onClose`                         |

Render `Sheet` and `ConfirmDialog` only while they are open, and close them from `onClose`. Both are built on `Modal`, which already handles Escape, backdrop clicks, focus, and page scrolling:

```jsx
<>
  <button type="button" onClick={() => setAccountOpen(true)}>
    Account
  </button>
  {accountOpen && (
    <Sheet title="Account" onClose={() => setAccountOpen(false)}>
      <Button variant="outline" onClick={signOut}>
        Sign out
      </Button>
    </Sheet>
  )}
</>
```

### Code style

We use [ESLint](https://eslint.org/) for linting and [Prettier](https://prettier.io/) for formatting. The Prettier settings are in `.prettierrc` at the repo root. Open the repo root in VS Code and install the recommended extensions (ESLint and Prettier) when prompted. The shared settings in `.vscode/settings.json` then format each file when you save it. To lint or format the whole front-end at once, run `npm run lint` or `npm run format` from the `front-end` folder.

## Running the Back-End

### Prerequisites

- [Node.js](https://nodejs.org/) 20.19+, 22.13+, or 24+ (includes npm)
- [Docker](https://www.docker.com/) to run the test database

### Install and run

```bash
cd back-end
npm install
cp .env.example .env
npm run dev
```

Before `npm run dev`, set `MONGODB_URI` in `back-end/.env` to the team's MongoDB Atlas connection string (ask a teammate; never commit it). The server connects to the database before it starts, and stops with an error if it cannot connect.

Also set `JWT_SECRET` to a long random string, for example the output of `node -e "console.log(crypto.randomBytes(32).toString('hex'))"`. The server signs sign-in tokens with it, and they expire after `JWT_EXP_DAYS` days. A protected route needs the header `Authorization: JWT <token>`.

Then open [the API status page](http://localhost:3000/api) in your browser. To use another port, change `PORT` in `back-end/.env`, then restart `npm run dev`, and set `VITE_BACKEND` in `front-end/.env` to the new address.

Browsers only let a page at an address in `FRONT_END_DOMAIN` read the server's replies. It allows both `http://localhost:5173` and `http://127.0.0.1:5173`, separated by a comma, because browsers treat those as different addresses. If the front-end starts on a port other than 5173, change both addresses in `back-end/.env` and restart.

### Demo data

To fill the database in `MONGODB_URI` with the demo organizer and events, run from `back-end`:

```bash
npm run seed
```

It adds the organizer Alex (`alex@example.com`) with the active Lisbon trip and the closed Hudson Valley cabin from the mock data. When it creates Alex, the password is `SEED_PASSWORD` from `back-end/.env`, or `split-demo` if it is not set. If an account with that email already exists, its name and password stay as they are. Running it again updates the same events instead of adding copies. It also adds each event's people and receipts from the mock data, but only while the event has none yet, so running it again keeps everyone's return link and never makes copies.

### Test database

The tests use their own MongoDB, never the team's Atlas database. Start it from the repository root, then run the tests:

```bash
docker compose up -d --wait
cd back-end
npm test
```

`--wait` waits until the database is ready. It runs as a one-server replica set, because merging participants saves in a transaction and MongoDB only allows transactions on a replica set. If you started it before this change, run `docker compose down -v` once first.

The tests connect to `mongodb://127.0.0.1:27017/split-test`, or to `MONGODB_TEST_URI` if you set it in the shell or in `back-end/.env`. Its database name must end in `-test`, because the tests delete that database when they finish. Stop the database with `docker compose down`.

### Run Split locally with MongoDB

From the repository root, start Docker Desktop, then run:

```bash
docker compose up -d &&
JWT_SECRET="$(openssl rand -hex 32)" \
JWT_EXP_DAYS=1 \
MONGODB_URI='mongodb://127.0.0.1:27017/split-demo' \
npm --prefix back-end start
```

- `MONGODB_URI` points to the local demo database.
- `JWT_SECRET` signs tokens. This command generates a local secret; tokens from a previous run may require signing in again.
- `JWT_EXP_DAYS` is a number of days. Use `1`, not `1d`. If it is missing, sign-up and sign-in may fail when the server tries to issue a token.

Keep the back-end terminal open. From the repository root in a second terminal, run:

```bash
npm --prefix front-end run dev
```

Open the URL printed by Vite, usually `http://localhost:5173/`. Port 3000 is the API, not the web app. Keep local secrets in `back-end/.env` or your shell; do not commit them. Use the separate test database for automated tests, not `split-demo`.

### Other commands

Run these from the `back-end` folder.

- `npm start` runs the server without restarting on changes.
- `npm test` runs the tests in `back-end/test` with Mocha.
- `npm run coverage` runs the tests and prints a c8 coverage table for every back-end file.
- `npm run lint` checks the code with ESLint.
- `npm run format` formats the code with Prettier.
- `npm run format:check` checks the formatting without changing any files.
- `npx c8 --all mocha test/<file>.test.js` shows the coverage of only your own test file.

### Routes

Routes live in `back-end/routes/`, one file per area (for example `events.js`), each exporting an Express router that `app.js` mounts under `/api`. A route replies to bad input with a 4xx status and `{ "error": "<message>" }`.

Receipt photos sent to `POST /api/events/:eventId/receipts/photo` are stored in `back-end/uploads/`, which git ignores, and served at `/uploads/<file>`. Send the file in a form field named `photo`.

### Mock data

Mock JSON for back-end routes lives in `back-end/mock/`, which has the same files as the front-end's [mock data](#mock-data). It also has one past event, `evt_cabin` (closed, every payment confirmed), listed in `events.json`. Import a file with the JSON import attribute:

```js
import events from './mock/events.json' with { type: 'json' }
```

Every import of a file shares one object, so a route must never change it. Copy it with `structuredClone` first.

## Continuous integration

[Split CI](https://github.com/agile-students-fall2026/generic-mern-stack-project-split/actions/workflows/ci.yml) runs lint, builds the frontend, runs backend tests on every push and pull request.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for our team's collaboration process and contribution guidelines.
