import { useState } from 'react';
import { usePartyLogos } from '../lib/api';

/**
 * A party's logo, served from this site (downloaded by `npm run ingest:logos`).
 * Renders nothing when the party has no logo, so it can sit next to any party name.
 */
export function PartyLogo({ id, size = 20, className = '' }: { id: number | null | undefined; size?: number; className?: string }) {
  const logos = usePartyLogos();
  const [failed, setFailed] = useState(false);
  const src = id != null ? logos.data?.[id] : undefined;
  if (!src || failed) return null;
  return (
    <img
      className={`party-logo-mark ${className}`} src={src} alt="" width={size} height={size}
      loading="lazy" decoding="async" onError={() => setFailed(true)}
    />
  );
}
