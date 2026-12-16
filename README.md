# Geopolitics

A self-hosted web app for following elections around the world:

- **Latest opinion polls** for ~80 countries, with a polling average, a smoothed trend chart and every individual poll
- **Election history** for every available year: vote shares, seats, parliament (hemicycle) diagrams, changes versus the previous election, and the cabinets formed afterwards. Every sovereign state is included: ParlGov's detailed records for 37 EU/OECD democracies, and results from Wikipedia's election articles (parliamentary and presidential, since 1960) everywhere else. Presidential elections are included for every country
- **No live data, no pretending**: a country whose latest poll is more than six months old says so and shows the last polls it had; a country with no polls says so and shows its past elections instead
- **Party pages** with stats: results over time, best and worst results, elections won, years in government, cabinets led, left–right and other expert positions, current polling
- **How elections work** in each country: the electoral system (from Wikipedia), the offices and legislature (from Wikidata) and figures computed from the records: election frequency, turnout, fragmentation, coalition governments
- **Regional results** for 31 European countries: maps coloured by winner or by a party's share, a page for every region comparing it with the national result over time, and each party's strongholds
- **Party profiles**: what the party says it stands for (ideology and policy sections from Wikipedia), ideologies, founding, leaders, membership and affiliations (from Wikidata), expert position scales, and a searchable list of the party's notable members with their background (birth, occupation, education, offices held)
- A **world map** coloured by the party leading each country's polls, a global "latest polls" feed and search across countries and parties
- **Party logos** next to party names throughout, downloaded once and served from your own server
- **Accounts and voting**: everything above is free to browse as a guest. Registered users pick the country they vote in, say which party (and presidential candidate) they support and change it whenever they like, and record who they actually voted for in past general elections. A recorded vote is permanent. Each country's **Community** tab shows what its registered users support, in aggregate

All TypeScript: a Fastify + SQLite API (`server/`), a React + Vite frontend (`web/`) and shared API types (`shared/`).

## Getting started

You need Node.js 22.13 or newer (it uses the built-in `node:sqlite`, so there are no native modules to compile). On Arch: `sudo pacman -S nodejs npm`.

```bash
npm install
npm run ingest      # downloads everything into server/data/geopolitics.db (see below for timings)
npm run dev         # API on :3001 and the web app on http://localhost:5173
```

To run a production build on a single port:

```bash
npm run build       # builds web/dist
npm start           # serves the API and the built site on http://127.0.0.1:3001
```

Use `PORT`, `HOST`, `GEO_DB_PATH` or `GEO_DATA_DIR` to change where it listens or stores data.

### Refreshing data

| Command | What it does |
|---|---|
| `npm run ingest:polls` | Re-reads every Wikipedia polling page (cached for 6 hours) |
| `npm run ingest:polls -- DEU,GBR` | Only those countries (ISO alpha-3) |
| `npm run ingest:polls:fresh` | Ignore the cache (add `-- DEU,GBR` to limit it) |
| `npm run ingest:history` | Re-imports ParlGov (cached for 7 days), and Party Facts' party lists for countries ParlGov doesn't cover |
| `npm run ingest:world` | Every sovereign state (from Wikidata), with election results from Wikipedia's election infoboxes (about 30 min the first time) |
| `npm run ingest:parties` | Party Facts' party lists, then their profiles, members and logos (for an existing database) |
| `npm run ingest:regions` | Regional results from EU-NED and boundaries from GISCO (cached for 30 days, ~1 min) |
| `npm run ingest:info` | Country and party information from Wikipedia and Wikidata, including party members |
| `npm run ingest:profiles -- DEU` | Country info and party profiles without members, for one country |
| `npm run ingest:logos` | Party logos from Wikidata/Wikipedia into `server/data/logos` (first run ~30 min, then only new ones) |
| `npm run ingest` | All of the above, in that order |

Re-running is safe: series, polls and elections are upserted.

The first `ingest:info` run is the slow one: it fetches about 1,500 party profiles and every person Wikidata records as a member of one of those parties, which is well over 100,000 people. Wikidata queries go to [QLever](https://qlever.dev), which gives each client about 10 minutes of query time an hour. When that runs out the importer prints `waiting 600s for qlever.dev…` and resumes on its own, so a full run can take an hour or more. Responses are cached under `server/data/cache` (7 days for Wikipedia, 30 days for most Wikidata lookups), so later runs finish in minutes. To use another SPARQL endpoint, set `GEO_SPARQL_ENDPOINT`. A cron entry such as `0 */6 * * * cd /path/to/Geopolitics && npm run ingest:polls` keeps polls current.

## Data sources

| Source | Provides | Licence |
|---|---|---|
| [ParlGov](https://www.parlgov.org) | Parliamentary and EP elections, parties (family, left–right, economic, social and EU positions) and cabinets for 37 EU/OECD democracies, 1900s–mid-2023 | CC BY-SA |
| [Wikipedia](https://en.wikipedia.org) | Opinion polls from "Opinion polling for the next … election" articles; election results after ParlGov's cut-off, and from the results box of every national election article (found through the "Presidential/Parliamentary elections in …" categories) for countries ParlGov doesn't cover and for presidential elections; "Elections in …" and electoral-system text; party introductions and policy sections | CC BY-SA |
| [Wikidata](https://www.wikidata.org) | Government form, heads of state and government, legislatures; party facts, ideologies, leaders, membership; party members and their background | CC0 |
| [EU-NED](https://doi.org/10.7910/DVN/IQRYP5) (Schraff, Vergioglou & Demirci) | National and European Parliament election results by NUTS region, 31 countries, 1990s–2024 | CC0 |
| [GISCO / Eurostat](https://ec.europa.eu/eurostat/web/gisco) | NUTS region boundaries | © EuroGeographics for the administrative boundaries |
| [Party Facts](https://partyfacts.herokuapp.com) | Links between ParlGov, EU-NED and Wikipedia party records; the list of parties that have won seats, for countries ParlGov doesn't cover | CC BY-SA |

If you publish the site, credit these sources (the footer, the Data page and each page's notes do this). Wikipedia text is stored as plain text and shown with a link to the article it came from.

### Accounts and votes

- Passwords are hashed with scrypt and a random salt. A session is a random token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` over HTTPS); only its SHA-256 is stored, and it lasts 30 days. Failed logins are throttled per IP and username (8 per 15 minutes).
- Writes to `/api/auth/*` and `/api/me/*` must come from the site itself (`Sec-Fetch-Site`, or `Origin` against `Host`/`X-Forwarded-Host`). Behind a reverse proxy, pass the original `Host` or set `X-Forwarded-Host`.
- **Who you support** (`vote_preferences`): one choice per race (parliament, president) from the parties or candidates in the country's latest polls, or from the last election's parties if there are no polls. It can be changed or cleared at any time. Changing your country clears it.
- **How you voted** (`recorded_votes`): one entry per past general (parliamentary) election in your country since 1970: a party that stood, "another party", or a blank/spoilt ballot. It is stored with the election's date and a copy of the party's name, so it survives re-imports. The API refuses a second answer for the same election (409), and SQLite triggers refuse any `UPDATE` or `DELETE` on the table, so it can't be changed afterwards. Changing your country keeps your recorded votes.
- **Community figures** (`GET /api/countries/:iso3/support`) are public counts. A breakdown is only shown once at least 3 people have answered, so no single person's choice can be read off it. Registered users are a self-selected group, not a poll, and the page says so.
- Account data lives in the same SQLite file (`users`, `sessions`, `vote_preferences`, `recorded_votes`). Ingest never touches these tables, but **back up `server/data/geopolitics.db` before deleting it to re-ingest**, or the accounts go with it.

### Party logos

`npm run ingest:logos` takes each party's logo from Wikidata (*logo image*, P154: preferred rank, then current, then newest). Otherwise it uses the English Wikipedia article's lead image when the file name looks like a logo, emblem or flag. It downloads a 250 px PNG/JPEG thumbnail into `server/data/logos` (content-addressed, so it is only fetched once) and serves it at `/api/logos/…` with a long cache lifetime. Browsers never contact Wikimedia. Some logos on English Wikipedia are non-free (used there under fair use), so check before you republish them elsewhere.

### How regional results are matched

EU-NED reports votes per party at the finest NUTS level available. Each country is shown at one level (state, province, county…; see `server/src/regionsConfig.ts`), with votes summed up from finer regions. EU-NED parties are linked to this app's parties through Party Facts, then by name. Parties under 1% nationally with no match count as "others". Each EU-NED election is matched to a stored election by date. When a year had two elections, it picks the one whose national result fits best. Elections missing from ParlGov and Wikipedia are created from the regional sums, dated from Wikidata. Regional national totals exclude votes cast abroad, so they can differ slightly from official results.

### Party members

"Members" means the people Wikidata records with *member of political party* (P102) for that party: mostly politicians and other public figures, not the full membership roll. "Current" means no membership end date and no date of death. "Most prominent first" sorts by the number of Wikipedia language editions with an article on the person. The member counts and backgrounds therefore reflect who has a Wikidata entry, which skews towards elected officials and towards men in older periods.

### How polls are parsed

`server/src/ingest/wikipedia/` turns Wikipedia tables into polls:

1. **Discovery** (`countries.ts`, `ingestPolls.ts`): for each country it tries "Opinion polling for the next {X} election" and year-specific titles (one API call per 50 titles, following redirects). It keeps the two most recent polling cycles. If there is no dedicated page, it falls back to the election article's own polling section.
2. **Grid** (`grid.ts`): expands `rowspan`/`colspan` into a rectangular grid and keeps cell colours and links.
3. **Columns** (`pollTables.ts`): classifies header labels as date, pollster, sample, others, lead and so on. It takes party colours from the colour bar row, and drops aggregate columns (Gov./Opp., blocs, 2PP, seats).
4. **Rows**: parses fieldwork dates. Years missing from the date come from the section heading, the election row's label, or rollover detection on newest-first tables. Values that span several party columns become joint lists ("GAM/DEL"). Rows like "2025 federal election" are kept as election baselines.
5. **Table selection**: the first national voting-intention table plus its sibling year tables. Leadership, regional, seat-projection and scenario tables are skipped.
6. **Party matching** (`common.ts`): links poll labels to ParlGov parties by Wikipedia article title, name or a small alias table (`PARTY_ALIASES`). Otherwise it creates a new party.

`server/scripts/` has helpers for working on the parser:

```bash
cd server
npx tsx scripts/survey.ts DEU,ESP                                  # what the parser finds per country
npx tsx scripts/tables.ts "Opinion polling for the next German federal election"   # every table, * = selected
npx tsx scripts/debug-page.ts "<page title>" 3                     # raw grid of the first N tables
```

When a country breaks, it is usually a new table layout. Add a heading word to `EXCLUDE_SECTION`/`NEUTRAL_HEADING` or a column label to `classifyColumn`, then add a case to `server/test/parser.test.ts`.

### Statistics

- **Polling average**: the latest poll from each pollster in the 30 days up to the newest poll. The window widens to the last few polls if there are fewer than three, and parties fewer than a third of pollsters ask about are left out. "Change" compares it with the same average a month earlier.
- **Trend**: a Gaussian-kernel moving average (12-day bandwidth, weighted by √sample size), drawn only over the span each party was polled.
- **Effective number of parties** (Laakso–Taagepera): 1 / Σ(share²), by votes and by seats. Two equal parties give 2.
- **Region vs nation**: a party's share in the region minus its national share, in percentage points. "Change" compares with the previous election of the same type in the same region.
- **Time in government**: sums cabinet durations. A cabinet runs until the next one starts or, if the data stops, until the next election.

## Project layout

```
shared/src/index.ts         API types used by both sides
server/src/
  index.ts, app.ts          Fastify server (serves web/dist when NODE_ENV=production)
  api/routes.ts             /api/* routes with zod validation
  api/queries.ts            SQL + response shaping
  api/info.ts               electoral system, regions, party profiles and members
  api/votes.ts              accounts, who users support, recorded votes, community figures
  auth.ts                   password hashing, sessions, login throttling
  stats.ts                  averages and trends
  db/                       node:sqlite connection and schema
  regionsConfig.ts          which NUTS level to show per country, and what to call it
  ingest/                   ParlGov importer, Wikipedia poll pipeline, CLI (run.ts)
  ingest/regions.ts         EU-NED + GISCO regional importer
  ingest/info/              Wikidata (SPARQL) and Wikipedia text importers for countries and parties; logos.ts for party logos
server/test/                vitest: parser, stats, party matching, regional matching, text extraction, API, accounts and votes
web/src/
  pages/                    Home, Country (polls / elections / regions / parties / how elections work / community), Region,
                            Election, Party (overview / positions and policies / members), Latest polls, Data, Vote, Sign in / Register
  components/               WorldMap (projected in mapWorker.ts), RegionMap, LineChart, Hemicycle, SegBar, AverageBars,
                            TextBlocks, Search, PartyLogo, Tabs
web/e2e/                    Playwright: every page in every browser, phone layout, touch, delivery and web-vitals budgets
scripts/webkit-linux-compat.sh  makes Playwright's WebKit run on non-Ubuntu Linux (see below)
```

### API

| Endpoint | Returns |
|---|---|
| `GET /api/countries` | Every country with its polling leader, latest poll and election counts |
| `GET /api/countries/:iso3` | Country detail: poll series, average, last election, government |
| `GET /api/countries/:iso3/elections?type=` | All elections with results (`parliament`, `ep`, `presidential`) |
| `GET /api/series/:id/polls?since=` | Polls, parties, average, trend and pollster stats for one polling cycle |
| `GET /api/polls/latest?limit=` | Newest polls across all countries |
| `GET /api/elections/:id` | Full results with changes, previous/next election, cabinets |
| `GET /api/parties/:id` | Party stats, election history, cabinets, polling |
| `GET /api/countries/:iso3/system` | How elections work: text, offices, legislature and computed facts |
| `GET /api/countries/:iso3/regions?election=` | One election by region (latest by default) with boundaries |
| `GET /api/regions/:code` | A region's results, national comparison, history and neighbours |
| `GET /api/parties/:id/regions` | A party's share in each region at its latest election with regional data |
| `GET /api/parties/:id/profile` | Positions, policy text, ideologies, leaders and key facts |
| `GET /api/parties/:id/members?q=&status=&sort=&office=&offset=&limit=` | Notable members with background; `status` is `current`, `former` or `all`, `sort` is `notable`, `name`, `youngest`, `oldest` or `joined`; `office=1` keeps people who held public office |
| `GET /api/search?q=` | Countries and parties |
| `GET /api/party-logos` | Party id → logo URL for every party with a logo |
| `GET /api/logos/:file` | A stored logo image |
| `GET /api/countries/:iso3/support` | What registered users in a country support, aggregated |
| `POST /api/auth/register`, `/login`, `/logout`; `GET /api/auth/me` | Accounts and sessions |
| `GET /api/me/ballot` | The signed-in user's country, choices, past elections and recorded votes |
| `PUT /api/me/country` | Change the country the user votes in |
| `PUT`/`DELETE /api/me/preferences/:kind` | Set, change or clear who they support (`parliament` or `presidential`) |
| `POST /api/me/votes` | Record how they voted in a past general election (write-once) |
| `GET /api/meta` | Counts, sources and last refresh times |

## Development

```bash
npm test                 # server tests (vitest)
npm run typecheck        # server + web
npm run test:e2e         # browser tests (builds first; a few minutes)
npm run test:e2e:report  # open the last browser-test report
node web/e2e/summary.mjs --notes   # failures and measured web vitals from the last run, as text
```

The browser tests run a production build against a snapshot of `server/data/geopolitics.db`, so they never touch real accounts. They cover Chromium, Firefox and WebKit at desktop size, an iPad, and four phones (Pixel 7, Galaxy S8, iPhone 15, a Firefox phone):

- **Pages** (`pages.spec.ts`): every route renders with no console errors, failed requests or sideways scrolling. On phones the footer must clear the bottom navigation.
- **Phones and touch** (`mobile.spec.ts`): tap targets, 16px form fields (so iOS doesn't zoom), sticky tabs, the map's tap preview and chart tooltips staying on screen.
- **Delivery and responsiveness** (`perf.spec.ts`): compression, cache headers, how much the home page downloads, and that clicks repaint within 200 ms.
- **Web vitals** (`vitals.spec.ts`): LCP ≤ 2.5 s, CLS ≤ 0.1 and total blocking time ≤ 300 ms. These are measured under Lighthouse's mobile (4x CPU, slow 4G) and desktop throttling, as the median of three cold loads. They need Chromium's DevTools protocol, and run on their own after everything else so parallel tests don't skew the timings.

Playwright's browsers come from `npx playwright install chromium firefox webkit`. WebKit is built for Ubuntu. On other distributions run `scripts/webkit-linux-compat.sh` once (and again after a Playwright update): it fetches Ubuntu's ICU 74 and libxml2 and places them next to WebKit, without changing system libraries.

## Known limitations

- Coverage depends on Wikipedia's table layouts. Kosovo, North Macedonia, Turkey, Argentina, Mexico and Taiwan's presidential race currently have no parseable polling page. Turkey still has its full ParlGov election history.
- Many smaller countries are left out because English Wikipedia has no national polling table for them, or only a handful of rows: Venezuela, Honduras, Trinidad and Tobago, Malaysia, Nepal, Nigeria, Ghana, Zimbabwe, Namibia, Botswana, Malawi, Zambia, Iraq, Lebanon, Bosnia and Herzegovina, Belarus, Azerbaijan, Greenland, Andorra, San Marino, Liechtenstein, Fiji, Singapore and Hong Kong among them. Where there is no page for the next election yet, the latest series is the previous campaign's polls (for example Uruguay, Paraguay, Panama, Sri Lanka, Pakistan), taken from the election article's own polling section.
- Outside ParlGov's 37 countries, results come from Wikipedia's election infoboxes: the main parties or candidates only, as the article's results box lists them. For two-round presidential elections that is usually the deciding round. Some infoboxes give seats but no vote shares (or the reverse), and the further back, the patchier they are.
- A presidential candidate's party (used for the Parties tab's polling figure) is their current party on Wikidata.
- ParlGov stops in mid-2023. Later elections come from polling-table baseline rows, so they have vote shares but no seats or cabinets, and the "government" shown for a country is hidden once an election has happened since the last recorded cabinet.
- Presidential series contain candidates rather than parties, and Israeli polls report seats rather than percentages (the UI labels both).
- Regional results cover only the 31 European countries in EU-NED, and stop at each country's latest election in that dataset (mostly 2023–2024). Cyprus, Luxembourg and Slovenia have a single region, so they have no regions tab.
- Party members and leaders come only from Wikidata, so they are as complete and current as Wikidata is. Small or non-European parties often have few members recorded or none.
- Electoral-system text is missing for a few countries whose Wikipedia articles have no such section (North Macedonia, the Philippines, Kosovo).
- The parser is heuristic. Odd cells occasionally slip through (for example a pollster's scenario rows), so every chart links to its source page.
