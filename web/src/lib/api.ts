import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AuthState, Ballot, CountrySupport, Race, VoteChoice,
  CountryDetail, CountryElections, CountryRegions, CountrySummary, CountrySystem, ElectionDetail, LatestPollItem, Meta,
  PartyDetail, PartyMembers, PartyProfile, PartyRegionalStrength, RegionDetail, SearchResult, SeriesPolls,
} from '@geo/shared';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

declare global { interface Window { __early?: Record<string, Promise<Response> | undefined> } }

/** A response index.html already requested for this path, used once (see the script there). */
function takeEarly(path: string): Promise<Response> | undefined {
  const map = window.__early;
  if (!map) return undefined;
  const early = map[path];
  // Leave the key behind (empty), so index.html's chained request won't start a duplicate later.
  map[path] = undefined;
  return early;
}

async function get<T>(path: string): Promise<T> {
  const early = takeEarly(path);
  const res = (early && (await early.catch(() => null))) || (await fetch(path, { headers: { Accept: 'application/json' } }));
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { msg = ((await res.json()) as { message?: string }).message ?? msg; } catch { /* not JSON */ }
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

/** JSON request that changes something. Same-origin, so the session cookie goes along. */
async function send<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { msg = ((await res.json()) as { message?: string }).message ?? msg; } catch { /* not JSON */ }
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

const STALE = 5 * 60_000;

export const useMeta = () => useQuery({ queryKey: ['meta'], queryFn: () => get<Meta>('/api/meta'), staleTime: STALE });
export const useCountries = () => useQuery({ queryKey: ['countries'], queryFn: () => get<CountrySummary[]>('/api/countries'), staleTime: STALE });
export const useCountry = (iso3: string) =>
  useQuery({ queryKey: ['country', iso3], queryFn: () => get<CountryDetail>(`/api/countries/${iso3}`), staleTime: STALE });
export const useSeriesPolls = (id: number | null | undefined) =>
  useQuery({ queryKey: ['series', id], queryFn: () => get<SeriesPolls>(`/api/series/${id}/polls`), enabled: !!id, staleTime: STALE, placeholderData: (prev) => prev });
export const useCountryElections = (iso3: string) =>
  useQuery({ queryKey: ['elections', iso3], queryFn: () => get<CountryElections>(`/api/countries/${iso3}/elections`), staleTime: STALE });
export const useElection = (id: number) =>
  useQuery({ queryKey: ['election', id], queryFn: () => get<ElectionDetail>(`/api/elections/${id}`), staleTime: STALE, placeholderData: (prev) => prev });
export const useParty = (id: number) =>
  useQuery({ queryKey: ['party', id], queryFn: () => get<PartyDetail>(`/api/parties/${id}`), staleTime: STALE, placeholderData: (prev) => prev });
export const useLatestPolls = (limit = 40) =>
  useQuery({ queryKey: ['latest', limit], queryFn: () => get<LatestPollItem[]>(`/api/polls/latest?limit=${limit}`), staleTime: STALE });
export const useSearch = (q: string) =>
  useQuery({ queryKey: ['search', q], queryFn: () => get<SearchResult>(`/api/search?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2, staleTime: STALE, placeholderData: (prev) => prev });
export const useCountrySystem = (iso3: string) =>
  useQuery({ queryKey: ['system', iso3], queryFn: () => get<CountrySystem>(`/api/countries/${iso3}/system`), staleTime: STALE });
export const useCountryRegions = (iso3: string, election?: number) =>
  useQuery({
    queryKey: ['regions', iso3, election ?? null],
    queryFn: () => get<CountryRegions>(`/api/countries/${iso3}/regions${election ? `?election=${election}` : ''}`),
    staleTime: STALE, placeholderData: (prev) => prev,
  });
export const useRegion = (code: string) =>
  useQuery({ queryKey: ['region', code], queryFn: () => get<RegionDetail>(`/api/regions/${code}`), staleTime: STALE, placeholderData: (prev) => prev });
export const usePartyRegions = (id: number) =>
  useQuery({ queryKey: ['party-regions', id], queryFn: () => get<PartyRegionalStrength>(`/api/parties/${id}/regions`), staleTime: STALE, retry: false });
export const usePartyProfile = (id: number) =>
  useQuery({ queryKey: ['party-profile', id], queryFn: () => get<PartyProfile>(`/api/parties/${id}/profile`), staleTime: STALE, retry: false });

export interface MemberFilters { q: string; status: 'current' | 'former' | 'all'; sort: 'notable' | 'name' | 'youngest' | 'oldest' | 'joined'; office: boolean }
const PAGE = 30;
export const usePartyMembers = (id: number, f: MemberFilters) =>
  useInfiniteQuery({
    queryKey: ['party-members', id, f],
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ status: f.status, sort: f.sort, offset: String(pageParam), limit: String(PAGE) });
      if (f.q) qs.set('q', f.q);
      if (f.office) qs.set('office', '1');
      return get<PartyMembers>(`/api/parties/${id}/members?${qs}`);
    },
    initialPageParam: 0,
    getNextPageParam: (last) => (last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined),
    staleTime: STALE,
    placeholderData: (prev) => prev,
  });

/** Party id → URL of its locally stored logo. Loaded once per visit. */
export const usePartyLogos = () =>
  useQuery({ queryKey: ['party-logos'], queryFn: () => get<Record<string, string>>('/api/party-logos'), staleTime: Infinity, gcTime: Infinity, retry: 1 });

// ── Accounts and votes ──────────────────────────────────────────────────────

export const useAuth = () => useQuery({ queryKey: ['auth'], queryFn: () => get<AuthState>('/api/auth/me'), staleTime: 60_000 });

function useAuthMutation<V>(fn: (v: V) => Promise<AuthState>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (state) => {
      qc.setQueryData(['auth'], state);
      qc.removeQueries({ queryKey: ['ballot'] });
      qc.invalidateQueries({ queryKey: ['support'] });
    },
  });
}

export const useLogin = () => useAuthMutation((v: { username: string; password: string }) => send<AuthState>('POST', '/api/auth/login', v));
export const useRegister = () =>
  useAuthMutation((v: { username: string; password: string; country?: string }) => send<AuthState>('POST', '/api/auth/register', v));
export const useLogout = () => useAuthMutation((_: void) => send<AuthState>('POST', '/api/auth/logout'));

export const useBallot = (enabled: boolean) =>
  useQuery({ queryKey: ['ballot'], queryFn: () => get<Ballot>('/api/me/ballot'), enabled, staleTime: 0, retry: false });

function useBallotMutation<V>(fn: (v: V) => Promise<Ballot>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (ballot) => {
      qc.setQueryData(['ballot'], ballot);
      qc.setQueryData(['auth'], { user: ballot.user } satisfies AuthState);
      qc.invalidateQueries({ queryKey: ['support'] });
    },
  });
}

export const useSetCountry = () => useBallotMutation((country: string) => send<Ballot>('PUT', '/api/me/country', { country }));
export const useSetPreference = () =>
  useBallotMutation((v: { kind: Race; label: string }) => send<Ballot>('PUT', `/api/me/preferences/${v.kind}`, { label: v.label }));
export const useClearPreference = () => useBallotMutation((kind: Race) => send<Ballot>('DELETE', `/api/me/preferences/${kind}`));
export const useRecordVote = () =>
  useBallotMutation((v: { electionId: number; choice: VoteChoice; partyId?: number }) => send<Ballot>('POST', '/api/me/votes', v));

export const useSupport = (iso3: string | null | undefined) =>
  useQuery({ queryKey: ['support', iso3], queryFn: () => get<CountrySupport>(`/api/countries/${iso3}/support`), enabled: !!iso3, staleTime: 30_000 });
