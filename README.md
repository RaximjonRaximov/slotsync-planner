# 🗓 SlotSync Planner

**Find the time that works for everyone.** A self-hosted group scheduling app in the style of When2meet, with a live heatmap and time-zone support. Pick candidate days and share one link. Each participant paints their availability, and everyone watches the overlap update in real time. SlotSync ranks the best meeting windows, and the organizer locks the final time and exports it to any calendar.

![stack](https://img.shields.io/badge/frontend-vanilla%20JS-5b4cf0) ![stack](https://img.shields.io/badge/backend-Node.js%20%2B%20Express-22a06b) ![tests](https://img.shields.io/badge/tests-node%3Atest-blue) ![docker](https://img.shields.io/badge/docker-ready-2496ed)

## ✨ Features

| | |
|---|---|
| 🖌 **Paint availability** | Drag across the grid with mouse or touch. You can mark slots **Available** or **If needed**, and changes autosave. |
| 🔥 **Live group heatmap** | Server-Sent Events push every change to all viewers. Hover a slot to see who is free, who is "if needed" and who is out. |
| 🏆 **Ranked best times** | Choose a meeting length (15 min to 4 h). A person counts only if they are free for *every* slot in the window, and windows never cross days. ⭐ marks windows where everyone can attend. |
| 🌍 **Time-zone aware** | Slots are generated in the organizer's IANA zone, with DST handled, and stored as UTC instants. Each viewer sees times in their own zone. |
| 🔒 **PIN-protected rows** | An optional 4–8 digit PIN, hashed with scrypt, stops others from editing your answers. |
| 👑 **Organizer controls** | A private admin link lets the organizer pick the final time by dragging across the heatmap or clicking a ranked window, remove participants, reopen the event or delete it. |
| 📅 **Calendar export** | Download the finalized meeting as an RFC 5545 `.ics` file, or download the raw availability matrix as CSV. |
| 💾 **Zero-config storage** | Data is saved to a JSON file with debounced, atomic writes. No database is needed. |

## 🧱 Tech stack

- **Frontend:** vanilla JavaScript, CSS grid and the `Intl` API for time-zone rendering, with no build step
- **Shared core:** `public/slots.js` is a UMD module used by both the browser and the server. It handles slot generation, wall-clock → UTC conversion, heatmap scoring, window ranking and ICS export.
- **Backend:** Node.js 20+, Express 4, Server-Sent Events, `crypto.scrypt` for PINs and timing-safe admin tokens
- **Tests:** built-in `node:test` (unit and HTTP/SSE integration)
- **Ops:** Dockerfile with healthcheck, GitHub Actions CI (Node 20/22 and Docker build)

## 🚀 Run locally

```bash
git clone https://github.com/RaximjonRaximov/slotsync-planner.git
cd slotsync-planner
npm install
npm start            # → http://localhost:3000
npm test             # run the test suite
```

### Docker

```bash
docker build -t slotsync-planner .
docker run -p 3000:3000 -v slotsync-data:/app/data slotsync-planner
```

Environment variables: `PORT` (default `3000`), `DATA_FILE` (default `./data/db.json`), `BASE_URL` (used for the link inside `.ics` files).

## 🔌 REST API

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/events` | Create an event `{ title, description?, dates[], startHour, endHour, slotMinutes: 15\|30\|60, timezone }`, which returns `id` and `adminToken` |
| `GET` | `/api/events/:id` | Event with UTC slots and participants (secrets are never returned) |
| `PUT` | `/api/events/:id/participants/:name` | Save availability `{ availability: { slotIndex: 1\|2 }, pin? }` |
| `DELETE` | `/api/events/:id/participants/:name` | 👑 Remove a participant |
| `GET` | `/api/events/:id/best?duration=60&limit=5` | Ranked meeting windows |
| `POST` | `/api/events/:id/finalize` | 👑 `{ start, end }` in epoch ms (`start: null` reopens the event) |
| `GET` | `/api/events/:id/ics` | Calendar file for the final time |
| `GET` | `/api/events/:id/csv` | Availability matrix as CSV |
| `GET` | `/api/events/:id/stream` | SSE stream (`hello`, `update` and `deleted` events) |
| `DELETE` | `/api/events/:id` | 👑 Delete the event |

👑 = requires the `x-admin-token` header (or `?token=`).

```bash
curl -X POST localhost:3000/api/events -H 'Content-Type: application/json' \
  -d '{"title":"Team retro","dates":["2026-12-14","2026-12-15"],"startHour":9,"endHour":17,"slotMinutes":30,"timezone":"Asia/Tashkent"}'
```

## 📁 Structure

```
server.js            Express app, API routes, SSE broadcasting
src/store.js         Atomic JSON persistence
public/slots.js      Shared scheduling core (UMD)
public/index.html    Event creation with a drag-select calendar
public/event.html    Event page (paint grid, heatmap, best times)
public/event.js      Event page logic
test/                node:test unit and integration tests
```

## License

MIT © Raximjon Raximov
