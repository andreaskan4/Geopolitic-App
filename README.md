<div align="center">

# 🌍 Geopolitics

**A self-hosted dashboard for elections around the world: live opinion polls, election history, party profiles and regional results, all in one place.**

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)
![Node 22.13+](https://img.shields.io/badge/Node-22.13%2B-339933?logo=node.js&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

</div>

Geopolitics gathers political data from **Wikipedia, Wikidata, ParlGov, EU-NED and other open datasets** into a single SQLite database. It then serves that data through a fast React interface.
Explore the latest polls for about 80 countries, every election result since 1960 for every sovereign state, and detailed profiles of more than 1,500 parties, or simply browse the world map.

It never pretends data is fresher than it is. A country whose latest poll is more than six months old says so, and a country with no polls shows its past elections instead.

---

## ✨ Features

### 📊 Opinion polls
- Latest polls for **about 80 countries**, with a **polling average**, a **smoothed trend chart** and every individual poll.
- A **world map** coloured by the party leading each country's polls.
- A global *latest polls* feed, and search across countries and parties.

### 🗳️ Election history
- **Every sovereign state**: detailed ParlGov records for 37 EU/OECD democracies, and Wikipedia election results (parliamentary and presidential, since 1960) everywhere else.
- Vote shares, seats, **parliament (hemicycle) diagrams**, changes versus the previous election, and the cabinets formed afterwards.
- **How elections work** in each country: electoral system, offices, legislature, turnout, fragmentation and coalition patterns.

### 🏛️ Parties
- **Party pages**: results over time, best and worst results, elections won, years in government, cabinets led, expert left–right positions and current polling.
- **Party profiles**: ideology and policy text, leaders, founding, affiliations, and a searchable list of **notable members** with their background.
- **Party logos** throughout, downloaded once and served from your own server, so browsers never contact third parties.

### 🗺️ Regional results
- Maps for **31 European countries**, coloured by winner or by a party's share.
- A page for every region comparing it with the national result over time, plus each party's strongholds.

### 👥 Community
- Everything is free to browse as a guest.
- Registered users can say which party or candidate they **support** (changeable at any time) and **record how they voted** in past elections. A recorded vote is permanent.
- Each country's *Community* tab shows the aggregate, and a breakdown appears only once at least 3 people have answered.

---

## 🛠️ Tech stack

| Layer | Technology |
|---|---|
| **Frontend** | React 19, Vite, TanStack Query, React Router, D3 (geo, scales, shapes), TopoJSON, a Web Worker for map projection |
| **Backend** | Fastify 5, Zod validation, Cheerio (HTML parsing), SPARQL (Wikidata) |
| **Database** | SQLite through Node's built-in `node:sqlite`, so there are no native modules to compile |
| **Language** | TypeScript end to end, with API types shared between server and client (`shared/`) |
| **Testing** | Vitest (76 unit and integration tests) and Playwright (Chromium, Firefox and WebKit on desktop, tablet and 4 phones, plus web-vitals budgets) |

## 🧠 Engineering highlights

- **Robust data pipeline.** A heuristic parser turns hundreds of differently laid-out Wikipedia poll tables into clean data:
  - It expands `rowspan`/`colspan` into a grid and classifies the columns.
  - It infers missing years and detects joint party lists.
  - It matches parties across datasets through Party Facts, article titles and aliases.
  [How it works →](docs/TECHNICAL.md#how-polls-are-parsed)
- **Statistics done properly.**
  - The polling average uses each pollster's latest poll.
  - Trend lines use a Gaussian-kernel moving average weighted by √sample size.
  - Fragmentation uses the Laakso–Taagepera effective number of parties.
  [Details →](docs/TECHNICAL.md#statistics)
- **Polite and resilient ingestion.**
  - Requests are rate-limited, use a descriptive User-Agent and are cached on disk.
  - When the Wikidata query budget runs out, ingestion waits and resumes automatically.
  - Re-runs update existing rows instead of duplicating them.
- **Security-conscious accounts.**
  - Passwords are hashed with scrypt, and only a SHA-256 of each session token is stored.
  - Session cookies are `HttpOnly` and `SameSite`, and logins are throttled per IP and username.
  - Write requests must come from the site itself.
  - A database trigger makes recorded votes impossible to change once written.
  [Details →](docs/TECHNICAL.md#accounts-and-votes)
- **Performance budgets enforced by tests.** LCP ≤ 2.5 s, CLS ≤ 0.1 and total blocking time ≤ 300 ms, measured under Lighthouse's mobile throttling.
- **Privacy- and attribution-aware.** Logos and data are served from your own server, every chart links to its source page, and open-data licences are credited throughout the UI.

---

## 🚀 Getting started

**Requirements:** Node.js **22.13 or newer**.

```bash
git clone https://github.com/andreaskan4/Geopolitic-App.git
cd Geopolitic-App
npm install
npm run ingest      # downloads all data into server/data/geopolitics.db
npm run dev         # API on :3001, web app on http://localhost:5173
```

> ⏱️ The **first** `npm run ingest` takes a while (an hour or more), because it fetches about 1,500 party profiles and more than 100,000 party members from Wikidata within its query limits. Responses are cached, so later runs take minutes. You can also ingest selectively, for example `npm run ingest:polls -- DEU,GBR`. [All ingest commands →](docs/TECHNICAL.md#refreshing-data)

**Production build on a single port:**

```bash
npm run build       # builds web/dist
npm start           # serves the API and the site on http://127.0.0.1:3001
```

Set `PORT`, `HOST`, `GEO_DB_PATH` or `GEO_DATA_DIR` to change where it listens or stores data.

**Tests:**

```bash
npm test            # server tests (vitest)
npm run typecheck   # server + web
npm run test:e2e    # browser tests across desktop, tablet and phones
```

---

## 📁 Project structure

```
shared/   API types shared by server and web
server/   Fastify API, SQLite schema, statistics, accounts, and the ingest pipelines
          (ParlGov, Wikipedia polls & infoboxes, Wikidata, EU-NED regions, logos)
web/      React + Vite frontend, with Playwright end-to-end tests in web/e2e/
docs/     In-depth technical documentation
```

A full file-by-file layout and the complete API reference are in [**docs/TECHNICAL.md**](docs/TECHNICAL.md#project-layout).

## 📚 Data sources

| Source | Provides | Licence |
|---|---|---|
| [ParlGov](https://www.parlgov.org) | Elections, parties and cabinets for 37 EU/OECD democracies | CC BY-SA |
| [Wikipedia](https://en.wikipedia.org) | Opinion polls, election results, electoral systems, party texts | CC BY-SA |
| [Wikidata](https://www.wikidata.org) | Government structure, party facts, leaders and members | CC0 |
| [EU-NED](https://doi.org/10.7910/DVN/IQRYP5) | Regional election results for 31 European countries | CC0 |
| [GISCO / Eurostat](https://ec.europa.eu/eurostat/web/gisco) | NUTS region boundaries | © EuroGeographics |
| [Party Facts](https://partyfacts.herokuapp.com) | Links between party datasets | CC BY-SA |

The data itself isn't stored in this repository. Each install downloads it from these sources. If you publish the site, keep the source credits; the app already shows them in its footer, Data page and page notes.

## ⚠️ Known limitations

Coverage depends on how Wikipedia formats each country's tables, so some countries have no parseable polls. Results outside ParlGov's 37 countries list only the main parties, and ParlGov's data stops in mid-2023. [Full list →](docs/TECHNICAL.md#known-limitations)

---

## 📄 License

The code is released under the [MIT License](LICENSE). Downloaded data remains under its sources' own licences (see above). Some party logos on English Wikipedia are non-free, so check before republishing them.

## 👤 Author

**Andreas Kandilas** · [@andreaskan4](https://github.com/andreaskan4)
