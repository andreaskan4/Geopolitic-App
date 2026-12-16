export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS countries (
  iso3        TEXT PRIMARY KEY,
  iso2        TEXT NOT NULL,
  name        TEXT NOT NULL,
  region      TEXT NOT NULL,
  parlgov_id  INTEGER UNIQUE
);

CREATE TABLE IF NOT EXISTS parties (
  id                INTEGER PRIMARY KEY,
  country_iso3      TEXT NOT NULL REFERENCES countries(iso3),
  name_short        TEXT NOT NULL,
  name              TEXT NOT NULL,
  name_english      TEXT,
  family            TEXT,
  family_name       TEXT,
  left_right        REAL,
  state_market      REAL,
  liberty_authority REAL,
  eu_anti_pro       REAL,
  color             TEXT,
  wikipedia_title   TEXT,
  parlgov_id        INTEGER UNIQUE,
  source            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS parties_country ON parties(country_iso3);

CREATE TABLE IF NOT EXISTS elections (
  id            INTEGER PRIMARY KEY,
  country_iso3  TEXT NOT NULL REFERENCES countries(iso3),
  type          TEXT NOT NULL,          -- parliament | ep | presidential
  date          TEXT NOT NULL,          -- ISO yyyy-mm-dd
  seats_total   INTEGER,
  source        TEXT NOT NULL,          -- parlgov | wikipedia
  source_ref    TEXT,
  parlgov_id    INTEGER UNIQUE,
  UNIQUE (country_iso3, type, date)
);
CREATE INDEX IF NOT EXISTS elections_country ON elections(country_iso3, date);

CREATE TABLE IF NOT EXISTS election_results (
  election_id  INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  party_id     INTEGER NOT NULL REFERENCES parties(id),
  vote_share   REAL,
  seats        INTEGER,
  PRIMARY KEY (election_id, party_id)
);
CREATE INDEX IF NOT EXISTS results_party ON election_results(party_id);

CREATE TABLE IF NOT EXISTS cabinets (
  id            INTEGER PRIMARY KEY,
  country_iso3  TEXT NOT NULL REFERENCES countries(iso3),
  name          TEXT NOT NULL,
  start_date    TEXT NOT NULL,
  election_id   INTEGER REFERENCES elections(id),
  caretaker     INTEGER NOT NULL DEFAULT 0,
  parlgov_id    INTEGER UNIQUE
);
CREATE INDEX IF NOT EXISTS cabinets_country ON cabinets(country_iso3, start_date);

CREATE TABLE IF NOT EXISTS cabinet_parties (
  cabinet_id  INTEGER NOT NULL REFERENCES cabinets(id) ON DELETE CASCADE,
  party_id    INTEGER NOT NULL REFERENCES parties(id),
  is_pm       INTEGER NOT NULL DEFAULT 0,
  seats       INTEGER,
  PRIMARY KEY (cabinet_id, party_id)
);
CREATE INDEX IF NOT EXISTS cabinet_parties_party ON cabinet_parties(party_id);

CREATE TABLE IF NOT EXISTS poll_series (
  id               INTEGER PRIMARY KEY,
  country_iso3     TEXT NOT NULL REFERENCES countries(iso3),
  kind             TEXT NOT NULL,       -- parliament | presidential
  unit             TEXT NOT NULL DEFAULT 'percent', -- percent | seats
  wikipedia_title  TEXT NOT NULL UNIQUE,
  wikipedia_revid  INTEGER,
  fetched_at       TEXT NOT NULL,
  first_poll_date  TEXT,
  latest_poll_date TEXT,
  poll_count       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS poll_series_country ON poll_series(country_iso3);

CREATE TABLE IF NOT EXISTS poll_parties (
  series_id   INTEGER NOT NULL REFERENCES poll_series(id) ON DELETE CASCADE,
  label       TEXT NOT NULL,
  party_id    INTEGER REFERENCES parties(id),
  color       TEXT,
  article     TEXT,
  sort_order  INTEGER NOT NULL,
  PRIMARY KEY (series_id, label)
);

CREATE TABLE IF NOT EXISTS polls (
  id           INTEGER PRIMARY KEY,
  series_id    INTEGER NOT NULL REFERENCES poll_series(id) ON DELETE CASCADE,
  pollster     TEXT NOT NULL,
  client       TEXT,
  area         TEXT,
  start_date   TEXT NOT NULL,
  end_date     TEXT NOT NULL,
  sample_size  INTEGER,
  others       REAL,
  undecided    REAL,
  is_election  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS polls_series_date ON polls(series_id, end_date);
CREATE INDEX IF NOT EXISTS polls_date ON polls(end_date);

CREATE TABLE IF NOT EXISTS poll_values (
  poll_id  INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  label    TEXT NOT NULL,
  value    REAL NOT NULL,
  PRIMARY KEY (poll_id, label)
);

-- Party profiles (Wikidata + Wikipedia), refreshed by \`ingest info\`.
CREATE TABLE IF NOT EXISTS party_profiles (
  party_id          INTEGER PRIMARY KEY REFERENCES parties(id) ON DELETE CASCADE,
  qid               TEXT NOT NULL,
  description       TEXT,
  founded           TEXT,
  dissolved         TEXT,
  headquarters      TEXT,
  leaders           TEXT,     -- JSON PartyLeader[]
  ideologies        TEXT,     -- JSON string[]
  alignment         TEXT,     -- JSON string[]
  memberships       TEXT,     -- JSON string[] (Europarties, internationals)
  logo              TEXT,
  website           TEXT,
  member_count      INTEGER,
  member_count_date TEXT,
  article           TEXT,     -- English Wikipedia title
  intro             TEXT,     -- JSON TextBlock[]
  policies          TEXT,     -- JSON TextSection[]
  fetched_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS persons (
  qid          TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  description  TEXT,
  birth        TEXT,
  death        TEXT,
  gender       TEXT,
  birthplace   TEXT,
  image        TEXT,
  article      TEXT,
  sitelinks    INTEGER NOT NULL DEFAULT 0,
  occupations  TEXT,          -- JSON string[]
  education    TEXT,          -- JSON string[]
  positions    TEXT           -- JSON PositionHeld[]
);

CREATE TABLE IF NOT EXISTS party_members (
  party_id  INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  qid       TEXT NOT NULL REFERENCES persons(qid),
  start     TEXT,
  end       TEXT,
  PRIMARY KEY (party_id, qid)
);
CREATE INDEX IF NOT EXISTS party_members_qid ON party_members(qid);

-- How each country elects its government.
CREATE TABLE IF NOT EXISTS country_info (
  iso3                       TEXT PRIMARY KEY REFERENCES countries(iso3),
  qid                        TEXT,
  government_form            TEXT,
  head_of_state_office       TEXT,
  head_of_state              TEXT,
  head_of_government_office  TEXT,
  head_of_government         TEXT,
  legislatures               TEXT,  -- JSON {name, seats}[]
  overview_title             TEXT,
  overview                   TEXT,  -- JSON TextBlock[]
  systems                    TEXT,  -- JSON ElectoralSystemText[]
  fetched_at                 TEXT NOT NULL
);

-- Sub-national regions (NUTS) and national election results broken down by region (EU-NED).
CREATE TABLE IF NOT EXISTS regions (
  code          TEXT PRIMARY KEY,
  country_iso3  TEXT NOT NULL REFERENCES countries(iso3),
  level         INTEGER NOT NULL,
  name          TEXT NOT NULL,
  geometry      TEXT              -- GeoJSON geometry
);
CREATE INDEX IF NOT EXISTS regions_country ON regions(country_iso3);

CREATE TABLE IF NOT EXISTS region_results (
  election_id  INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  region_code  TEXT NOT NULL REFERENCES regions(code) ON DELETE CASCADE,
  party_id     INTEGER REFERENCES parties(id),   -- NULL = all other parties
  votes        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS region_results_er ON region_results(election_id, region_code);
CREATE INDEX IF NOT EXISTS region_results_party ON region_results(party_id);

CREATE TABLE IF NOT EXISTS region_turnout (
  election_id  INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  region_code  TEXT NOT NULL REFERENCES regions(code) ON DELETE CASCADE,
  electorate   INTEGER,
  total        INTEGER,
  valid        INTEGER NOT NULL,
  PRIMARY KEY (election_id, region_code)
);

-- Accounts, sessions and votes. Never touched by ingest.
CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY,
  username       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash  TEXT NOT NULL,
  country_iso3   TEXT,               -- the country the user votes in
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,      -- SHA-256 of the cookie token
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- Who the user currently intends to vote for; one per race, changeable at any time.
CREATE TABLE IF NOT EXISTS vote_preferences (
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,       -- parliament | presidential
  country_iso3  TEXT NOT NULL,
  label         TEXT NOT NULL,       -- poll label (party or candidate) the user picked
  party_id      INTEGER,
  name          TEXT NOT NULL,
  color         TEXT,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, kind)
);
CREATE INDEX IF NOT EXISTS vote_preferences_country ON vote_preferences(country_iso3, kind);

-- How the user actually voted in a past general election. Write-once: keyed by the election's natural
-- key (election ids can change when results are re-imported) with a snapshot of the party, and the
-- triggers below refuse any change or deletion.
CREATE TABLE IF NOT EXISTS recorded_votes (
  user_id        INTEGER NOT NULL REFERENCES users(id),
  country_iso3   TEXT NOT NULL,
  election_type  TEXT NOT NULL,
  election_date  TEXT NOT NULL,
  choice         TEXT NOT NULL CHECK (choice IN ('party', 'other', 'blank')),
  party_id       INTEGER,
  party_short    TEXT,
  party_name     TEXT,
  party_color    TEXT,
  recorded_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, country_iso3, election_type, election_date)
);
CREATE INDEX IF NOT EXISTS recorded_votes_election ON recorded_votes(country_iso3, election_type, election_date);
CREATE TRIGGER IF NOT EXISTS recorded_votes_no_update BEFORE UPDATE ON recorded_votes
BEGIN SELECT RAISE(ABORT, 'A recorded vote cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS recorded_votes_no_delete BEFORE DELETE ON recorded_votes
BEGIN SELECT RAISE(ABORT, 'A recorded vote cannot be deleted'); END;
`;

/** Columns added after the first release; applied to existing databases on open. */
export const MIGRATIONS: { table: string; column: string; type: string }[] = [
  { table: 'parties', column: 'wikidata_qid', type: 'TEXT' },
  { table: 'parties', column: 'partyfacts_id', type: 'INTEGER' },
  { table: 'parties', column: 'logo_file', type: 'TEXT' },
  { table: 'parties', column: 'logo_source', type: 'TEXT' },
  // Years active, from Party Facts (for parties with no election results in the data).
  { table: 'parties', column: 'year_first', type: 'INTEGER' },
  { table: 'parties', column: 'year_last', type: 'INTEGER' },
  // A presidential candidate's party (Wikidata "member of political party").
  { table: 'poll_parties', column: 'candidate_party_id', type: 'INTEGER REFERENCES parties(id)' },
  // Presidential results: the candidate (the party is in party_id).
  { table: 'election_results', column: 'candidate', type: 'TEXT' },
];
