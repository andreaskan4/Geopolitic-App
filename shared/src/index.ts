/** API contract shared by the server and the web client. */

export type ElectionType = 'parliament' | 'ep' | 'presidential';
export type SeriesKind = 'parliament' | 'presidential';
export type Region = 'Europe' | 'Americas' | 'Asia' | 'Oceania' | 'Africa' | 'Middle East';

export interface PartyRef {
  id: number;
  short: string;
  name: string;
  color: string | null;
}

export interface LeaderSummary {
  label: string;
  value: number;
  color: string | null;
  partyId: number | null;
}

export interface CountrySummary {
  iso3: string;
  iso2: string;
  name: string;
  region: Region;
  electionCount: number;
  firstElection: string | null;
  lastElection: string | null;
  latestPoll: string | null;
  pollCount: number;
  /** Leader of the current national polling average, if any. */
  leader: LeaderSummary | null;
  runnerUp: LeaderSummary | null;
}

export interface SeriesInfo {
  id: number;
  kind: SeriesKind;
  unit: 'percent' | 'seats';
  title: string;
  url: string;
  firstPollDate: string | null;
  latestPollDate: string | null;
  pollCount: number;
  fetchedAt: string;
}

export interface AverageEntry {
  label: string;
  value: number;
  change: number | null;
  polls: number;
  color: string | null;
  partyId: number | null;
  name: string;
}

export interface PollAverage {
  asOf: string;
  windowStart: string;
  nPolls: number;
  pollsters: string[];
  values: AverageEntry[];
}

export interface ElectionResultRow {
  party: PartyRef & { family: string | null; familyName: string | null; leftRight: number | null };
  /** Presidential elections: the candidate (the party is theirs). */
  candidate: string | null;
  voteShare: number | null;
  seats: number | null;
  /** Change in vote share vs. the previous election of the same type (percentage points). */
  voteChange: number | null;
  seatChange: number | null;
}

export interface ElectionSummary {
  id: number;
  date: string;
  type: ElectionType;
  seatsTotal: number | null;
  source: 'parlgov' | 'wikipedia' | 'euned';
  /** Presidential elections: `candidate` is the winning candidate, the party theirs. */
  winner: (PartyRef & { voteShare: number | null; seats: number | null; candidate: string | null }) | null;
  results: { partyId: number; voteShare: number | null; seats: number | null; candidate: string | null }[];
}

export interface CabinetParty extends PartyRef { isPm: boolean; seats: number | null }

export interface Cabinet {
  id: number;
  name: string;
  startDate: string;
  endDate: string | null;
  caretaker: boolean;
  parties: CabinetParty[];
  /** Seats held by cabinet parties, if known. */
  seats: number | null;
  seatsTotal: number | null;
}

export interface CountryDetail {
  country: Omit<CountrySummary, 'leader' | 'runnerUp'>;
  series: SeriesInfo[];
  currentSeriesId: number | null;
  average: PollAverage | null;
  lastElection: ElectionDetail | null;
  government: Cabinet | null;
  electionTypes: { type: ElectionType; count: number; first: string; last: string }[];
  /** Regions with regional election results (0 = none). */
  regionCount: number;
  hasSystemInfo: boolean;
}

export interface PollParty {
  label: string;
  name: string;
  partyId: number | null;
  color: string | null;
}

export interface Poll {
  id: number;
  pollster: string;
  client: string | null;
  area: string | null;
  startDate: string;
  endDate: string;
  sampleSize: number | null;
  others: number | null;
  undecided: number | null;
  isElection: boolean;
  values: Record<string, number>;
}

export interface TrendPoint { date: string; [label: string]: number | string }

export interface PollsterStat { pollster: string; polls: number; latest: string; first: string }

export interface SeriesPolls {
  series: SeriesInfo;
  country: { iso3: string; iso2: string; name: string };
  parties: PollParty[];
  polls: Poll[];
  average: PollAverage | null;
  trend: TrendPoint[];
  pollsters: PollsterStat[];
}

export interface ElectionDetail {
  id: number;
  country: { iso3: string; iso2: string; name: string };
  date: string;
  type: ElectionType;
  seatsTotal: number | null;
  source: 'parlgov' | 'wikipedia' | 'euned';
  sourceRef: string | null;
  results: ElectionResultRow[];
  previous: { id: number; date: string } | null;
  next: { id: number; date: string } | null;
  cabinets: Cabinet[];
  /** Regions with results for this election (0 = no regional breakdown). */
  regionCount: number;
}

export interface CountryPartyRow extends PartyRef {
  family: string | null;
  leftRight: number | null;
  /** First and last year active, from Party Facts or Wikidata (last is null while active). */
  founded: number | null;
  dissolved: number | null;
  /** Listed as a party of this country even without results or polls (Party Facts). */
  listed: boolean;
  /** The party's candidate in the current presidential polls, with their polling average. */
  candidate: { name: string; value: number } | null;
}

export interface CountryElections {
  country: { iso3: string; iso2: string; name: string };
  elections: ElectionSummary[];
  parties: CountryPartyRow[];
}

export interface PartyElectionRow {
  electionId: number;
  date: string;
  type: ElectionType;
  voteShare: number | null;
  seats: number | null;
  seatsTotal: number | null;
  rank: number | null;
  inGovernmentAfter: boolean;
}

export interface PartyStats {
  electionsContested: number;
  firstElection: string | null;
  lastElection: string | null;
  bestVote: { value: number; date: string } | null;
  worstVote: { value: number; date: string } | null;
  averageVote: number | null;
  lastVote: number | null;
  wins: number;
  bestSeats: { value: number; date: string } | null;
  cabinets: number;
  pmCabinets: number;
  daysInGovernment: number;
  currentlyInGovernment: boolean;
}

export interface PartyDetail {
  party: PartyRef & {
    nameEnglish: string | null;
    family: string | null;
    familyName: string | null;
    leftRight: number | null;
    stateMarket: number | null;
    libertyAuthority: number | null;
    euAntiPro: number | null;
    wikipediaUrl: string | null;
    source: string;
  };
  country: { iso3: string; iso2: string; name: string };
  stats: PartyStats;
  elections: PartyElectionRow[];
  cabinets: (Cabinet & { isPm: boolean })[];
  polling: {
    seriesId: number;
    label: string;
    average: number | null;
    rank: number | null;
    change: number | null;
    trend: { date: string; value: number }[];
    lastElection: number | null;
  } | null;
  /** Other parties from the same country, for navigation. */
  siblings: (PartyRef & { lastVote: number | null })[];
}

export interface LatestPollItem {
  pollId: number;
  seriesId: number;
  kind: SeriesKind;
  country: { iso3: string; iso2: string; name: string };
  pollster: string;
  endDate: string;
  sampleSize: number | null;
  top: { label: string; value: number; color: string | null }[];
}

export interface SearchResult {
  countries: { iso3: string; iso2: string; name: string }[];
  parties: (PartyRef & { country: string; countryName: string })[];
}

export interface Meta {
  pollsImportedAt: string | null;
  historyImportedAt: string | null;
  counts: { countries: number; parties: number; elections: number; polls: number; series: number };
  sources: { name: string; url: string; license: string; covers: string }[];
}

// ── Country information, regions, party profiles ────────────────────────────

/** Plain-text paragraph, heading or list item extracted from Wikipedia. Never HTML. */
export interface TextBlock { t: 'p' | 'h' | 'li'; text: string; level?: number }
export interface TextSection { title: string; blocks: TextBlock[] }
export interface SourcedText { title: string; url: string; blocks: TextBlock[] }

export interface ElectoralSystemText extends SourcedText { kind: SeriesKind }

export interface CountrySystemFacts {
  parliamentElections: number;
  presidentialElections: number;
  epElections: number;
  firstElection: string | null;
  lastElection: { id: number; date: string } | null;
  /** Average years between parliamentary elections since 1990 (or all, if fewer). */
  averageIntervalYears: number | null;
  /** Year of the next parliamentary election, when the polling article names it. */
  nextElectionYear: number | null;
  seatsTotal: number | null;
  /** Election the seat figures come from (the last one with seat data). */
  seatsDate: string | null;
  majority: number | null;
  partiesWithSeats: number | null;
  /** Laakso–Taagepera effective number of parties at the last election. */
  effectivePartiesVotes: number | null;
  effectivePartiesSeats: number | null;
  turnout: { date: string; value: number } | null;
  cabinets: number;
  coalitionShare: number | null;
  averageCabinetYears: number | null;
}

export interface CountrySystem {
  country: { iso3: string; iso2: string; name: string };
  governmentForm: string | null;
  headOfState: { office: string | null; holder: string | null } | null;
  headOfGovernment: { office: string | null; holder: string | null } | null;
  legislatures: { name: string; seats: number | null }[];
  overview: SourcedText | null;
  systems: ElectoralSystemText[];
  facts: CountrySystemFacts;
  fetchedAt: string | null;
}

export interface ElectionRef { id: number; date: string; type: ElectionType }

export interface RegionShare { party: PartyRef | null; votes: number; share: number }

export interface RegionSummary {
  code: string;
  name: string;
  winner: RegionShare | null;
  runnerUp: RegionShare | null;
  /** Winner's lead over the runner-up, percentage points. */
  margin: number | null;
  turnout: number | null;
  valid: number;
  /** Vote share by party id (top parties of the election only). */
  shares: Record<string, number>;
}

export interface GeoFeature {
  type: 'Feature';
  id: string;
  properties: { code: string; name: string };
  geometry: unknown;
}
export interface GeoCollection { type: 'FeatureCollection'; features: GeoFeature[] }

export interface CountryRegions {
  country: { iso3: string; iso2: string; name: string };
  levelName: string;
  elections: ElectionRef[];
  election: ElectionRef | null;
  /** Parties of the selected election, largest first. */
  parties: (PartyRef & { share: number })[];
  regions: RegionSummary[];
  geo: GeoCollection;
  turnout: number | null;
}

export interface RegionResultRow extends RegionShare {
  nationalShare: number | null;
  /** Regional minus national share, percentage points. */
  diff: number | null;
  change: number | null;
}

export interface RegionElection {
  election: ElectionRef;
  turnout: number | null;
  nationalTurnout: number | null;
  valid: number;
  results: RegionResultRow[];
}

export interface RegionDetail {
  region: { code: string; name: string };
  country: { iso3: string; iso2: string; name: string };
  levelName: string;
  elections: RegionElection[];
  /** Parties shown in the history chart (ever ≥ 5% here), largest first in the latest election. */
  parties: PartyRef[];
  history: TrendPoint[];
  siblings: { code: string; name: string }[];
  geo: GeoCollection;
}

export interface PartyRegionalStrength {
  election: ElectionRef;
  levelName: string;
  nationalShare: number | null;
  regions: { code: string; name: string; share: number; rank: number; won: boolean }[];
  geo: GeoCollection;
}

export interface PartyLeader { name: string; qid: string | null; since: string | null }
export interface PositionHeld { title: string; start: string | null; end: string | null; /** Separate terms merged into this entry. */ terms?: number }

export interface PartyProfile {
  party: PartyRef & { nameEnglish: string | null };
  country: { iso3: string; iso2: string; name: string };
  qid: string;
  wikidataUrl: string;
  description: string | null;
  founded: string | null;
  dissolved: string | null;
  headquarters: string | null;
  leaders: PartyLeader[];
  ideologies: string[];
  alignment: string[];
  memberships: string[];
  logo: string | null;
  website: string | null;
  memberCount: { value: number; date: string | null } | null;
  article: { title: string; url: string } | null;
  intro: TextBlock[];
  policies: TextSection[];
  notableMembers: number;
  currentMembers: number;
  fetchedAt: string;
}

export interface PartyMember {
  qid: string;
  name: string;
  description: string | null;
  birth: string | null;
  death: string | null;
  gender: string | null;
  birthplace: string | null;
  image: string | null;
  articleUrl: string | null;
  occupations: string[];
  education: string[];
  positions: PositionHeld[];
  memberSince: string | null;
  memberUntil: string | null;
  current: boolean;
  /** Other parties of the same person, if in our database. */
  otherParties: PartyRef[];
}

export interface PartyMembers {
  total: number;
  counts: { current: number; former: number; all: number };
  offset: number;
  items: PartyMember[];
  /** Most common occupations among current members. */
  topOccupations: { label: string; count: number }[];
  gender: { female: number; male: number; other: number; unknown: number };
  medianBirthYear: number | null;
}

// ── Accounts and votes ──────────────────────────────────────────────────────

export interface CountryRef { iso3: string; iso2: string; name: string }

export interface User {
  id: number;
  username: string;
  /** The country the user votes in. */
  country: CountryRef | null;
  createdAt: string;
}

export interface AuthState { user: User | null }

export type Race = 'parliament' | 'presidential';

/** A party or candidate the user can pick. `label` identifies it within its race. */
export interface BallotOption {
  label: string;
  name: string;
  partyId: number | null;
  color: string | null;
  /** Current polling average, if any. */
  share: number | null;
}

export interface Preference {
  kind: Race;
  label: string;
  name: string;
  partyId: number | null;
  color: string | null;
  updatedAt: string;
}

export type VoteChoice = 'party' | 'other' | 'blank';

export interface RecordedVote {
  country: CountryRef;
  type: ElectionType;
  date: string;
  /** The election as currently stored, if it still exists. */
  electionId: number | null;
  choice: VoteChoice;
  party: { id: number | null; short: string; name: string; color: string | null } | null;
  recordedAt: string;
}

export interface BallotElection {
  id: number;
  date: string;
  type: ElectionType;
  options: BallotOption[];
  recorded: RecordedVote | null;
}

export interface Ballot {
  user: User;
  /** One entry per race the user's country has current polls (or results) for. */
  races: { kind: Race; title: string; seriesId: number | null; options: BallotOption[]; preference: Preference | null }[];
  /** Past general elections in the user's country, newest first. */
  elections: BallotElection[];
  /** Every vote the user has recorded, in any country. */
  record: RecordedVote[];
}

export interface SupportEntry { label: string; name: string; partyId: number | null; color: string | null; count: number; share: number }

export interface CountrySupport {
  country: CountryRef;
  /** Registered users who vote in this country. */
  users: number;
  /** Breakdowns are only shown once at least `minResponses` people have answered, so no individual's choice can be singled out. */
  minResponses: number;
  races: { kind: Race; total: number; entries: SupportEntry[] }[];
  elections: { id: number | null; date: string; total: number; entries: SupportEntry[] }[];
}
