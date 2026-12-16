import { useState, type ReactNode } from 'react';
import type { TextBlock } from '@geo/shared';

/** Renders plain-text blocks from Wikipedia: paragraphs, sub-headings and lists. */
export function TextBlocks({ blocks, collapseAfter, source }: { blocks: TextBlock[]; collapseAfter?: number; source?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const shown = collapseAfter && !open ? blocks.slice(0, collapseAfter) : blocks;
  const out: ReactNode[] = [];
  let list: string[] = [];
  const flush = (key: string) => {
    if (list.length) out.push(<ul key={key}>{list.map((t, i) => <li key={i}>{t}</li>)}</ul>);
    list = [];
  };
  shown.forEach((b, i) => {
    if (b.t === 'li') { list.push(b.text); return; }
    flush(`l${i}`);
    if (b.t === 'h') out.push((b.level ?? 3) <= 3 ? <h3 key={i}>{b.text}</h3> : <h4 key={i}>{b.text}</h4>);
    else out.push(<p key={i}>{b.text}</p>);
  });
  flush('end');
  return (
    <div className="prose">
      {out}
      {collapseAfter && blocks.length > collapseAfter && (
        <button type="button" className="btn-link" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? 'Show less' : 'Read the rest'}
        </button>
      )}
      {source && <p className="prose__source">{source}</p>}
    </div>
  );
}

export function WikiSource({ title, url }: { title: string; url: string }) {
  return <>From the Wikipedia article <a href={url} target="_blank" rel="noreferrer">{title}</a>, CC BY-SA 4.0.</>;
}
