import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useCountries, useSearch } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import { flag } from '../lib/format';
import { PartyLogo } from './PartyLogo';

interface Item { key: string; to: string; icon: React.ReactNode; label: string; hint?: string; group: 'Countries' | 'Parties' }

export function Search({ autoFocus = false, onClose }: { autoFocus?: boolean; onClose?: () => void } = {}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const debounced = useDebounced(q, 180);
  const countries = useCountries();
  const search = useSearch(debounced);
  const navigate = useNavigate();
  const listId = useId();
  const boxRef = useRef<HTMLDivElement>(null);

  const items: Item[] = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (term.length < 1) return [];
    // Countries filter instantly on the client; parties come from the API.
    const cs = (countries.data ?? [])
      .filter((c) => c.name.toLowerCase().includes(term) || c.iso3.toLowerCase() === term)
      .slice(0, 6)
      .map<Item>((c) => ({ key: `c${c.iso3}`, to: `/c/${c.iso3}`, icon: flag(c.iso2), label: c.name, group: 'Countries' }));
    const ps = term.length >= 2 ? (search.data?.parties ?? []).slice(0, 10).map<Item>((p) => ({
      key: `p${p.id}`, to: `/party/${p.id}`, icon: <><span className="dot" style={{ background: p.color ?? 'var(--ink-3)' }} /><PartyLogo id={p.id} size={18} /></>,
      label: p.name === p.short ? p.name : `${p.name} (${p.short})`, hint: p.countryName, group: 'Parties',
    })) : [];
    return [...cs, ...ps];
  }, [q, countries.data, search.data]);

  useEffect(() => setActive(0), [q]);
  // The phone header opens search on demand: focus the field as soon as it is shown.
  useEffect(() => { if (autoFocus) boxRef.current?.querySelector('input')?.focus(); }, [autoFocus]);
  useEffect(() => {
    const onDoc = (e: PointerEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); boxRef.current?.querySelector('input')?.focus(); }
    };
    document.addEventListener('pointerdown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDoc); document.removeEventListener('keydown', onKey); };
  }, []);

  const go = (it: Item) => { navigate(it.to); setOpen(false); setQ(''); onClose?.(); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); setOpen(true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && items[active]) { e.preventDefault(); go(items[active]); }
    else if (e.key === 'Escape') { setOpen(false); onClose?.(); }
  };

  const showList = open && q.trim().length > 0;
  let lastGroup = '';
  return (
    <div className="search" ref={boxRef}>
      <svg className="search__icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M11 11l4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      <input
        type="search" value={q} enterKeyHint="go" autoComplete="off" spellCheck={false} placeholder="Find a country or party" aria-label="Find a country or party"
        role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={showList && items[active] ? `${listId}-${items[active].key}` : undefined}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
      />
      {showList && (
        <div className="search__results" role="listbox" id={listId}>
          {items.length === 0 && <div className="search__empty">{search.isFetching ? 'Searching…' : `Nothing matches “${q.trim()}”.`}</div>}
          {items.map((it, i) => {
            const header = it.group !== lastGroup ? <div className="search__group" key={`g${it.group}`}>{it.group}</div> : null;
            lastGroup = it.group;
            return [
              header,
              <Link key={it.key} id={`${listId}-${it.key}`} to={it.to} className="search__item" role="option" aria-selected={i === active}
                onMouseEnter={() => setActive(i)} onClick={(e) => { e.preventDefault(); go(it); }}>
                <span aria-hidden>{it.icon}</span>
                <span>{it.label}</span>
                {it.hint && <span className="faint" style={{ marginLeft: 'auto', fontSize: 'var(--t-xs)' }}>{it.hint}</span>}
              </Link>,
            ];
          })}
        </div>
      )}
    </div>
  );
}
