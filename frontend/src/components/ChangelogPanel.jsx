import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import changelogMarkdown from '../../../CHANGELOG.md?raw';
import { inlineTokens, parseChangelog } from '../utils/changelog.js';
import { day } from '../utils/dates.js';
import Modal from './Modal.jsx';
import { Button } from './sections.jsx';

// Renders the inline markdown of one changelog line as elements.
function renderTokens(tokens) {
  return tokens.map((token, index) => {
    if (token.type === 'bold') return <strong key={index} className="font-semibold text-gray-100">{renderTokens(token.children)}</strong>;
    if (token.type === 'em') return <em key={index}>{renderTokens(token.children)}</em>;
    if (token.type === 'code') return <code key={index} className="break-words font-mono text-[0.9em] text-gray-100">{token.text}</code>;
    return token.text;
  });
}
const Inline = ({ text }) => renderTokens(inlineTokens(text));

// Screenshots referenced from CHANGELOG.md as docs/screenshots/changelog/<file>; Vite bundles them.
const screenshotUrls = import.meta.glob('../../../docs/screenshots/changelog/*.{png,jpg,jpeg,webp,gif}', {
  eager: true,
  query: '?url',
  import: 'default',
});
function resolveScreenshot(src) {
  const file = src.split('/').pop();
  return Object.entries(screenshotUrls).find(([p]) => p.endsWith(`/${file}`))?.[1] || null;
}

// A changelog entry has a day without a time, which must not move with the time zone.
const written = (date) => day(`${date}T00:00:00Z`, { timeZone: 'UTC' });

export default function ChangelogPanel({ className }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const entries = useMemo(() => parseChangelog(changelogMarkdown), []);
  const latest = entries[0];
  if (!latest) return null;

  const modal = open && (
    <Modal title="What is new" onClose={() => setOpen(false)} size="lg">
      <div className="divide-y divide-gray-800 px-5">
        {entries.map((entry) => (
          <article key={`${entry.date}-${entry.title}`} className="space-y-3 py-5">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-gray-100">{entry.title}</h3>
                <p className="mt-0.5 text-xs text-gray-400">{written(entry.date)}</p>
              </div>
              {entry.images.some((img) => resolveScreenshot(img.src)) && <Button size="small" onClick={() => setPreview(entry)} aria-label={`Example: ${entry.title}`}>Example</Button>}
            </div>
            {/* Most summaries are the first point of the list. */}
            {!entry.sections.some((section) => section.items.includes(entry.summary)) && <p className="text-sm text-gray-400"><Inline text={entry.summary} /></p>}
            {entry.sections.map((section, _, all) => (
              <div key={section.heading}>
                {all.length > 1 && <h4 className="text-sm font-medium text-gray-100">{section.heading}</h4>}
                <ul className="mt-1.5 list-disc space-y-1.5 pl-5 text-sm text-gray-400">
                  {section.items.map((item) => <li key={item}><Inline text={item} /></li>)}
                </ul>
              </div>
            ))}
          </article>
        ))}
      </div>
      {preview && (
        <Modal title={preview.title} onClose={() => setPreview(null)} size="xl">
          <div className="space-y-4 p-5">
            {preview.images.map((img) => {
              const url = resolveScreenshot(img.src);
              return url && (
                <figure key={img.src}>
                  <img src={url} alt={img.alt} className="w-full border border-gray-800" />
                  {img.alt && <figcaption className="mt-2 text-xs text-gray-400">{img.alt}</figcaption>}
                </figure>
              );
            })}
          </div>
        </Modal>
      )}
    </Modal>
  );

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <svg aria-hidden="true" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-8.625a2.625 2.625 0 00-2.625-2.625H7.125A2.625 2.625 0 004.5 5.625v12.75A2.625 2.625 0 007.125 21h9.75a2.625 2.625 0 002.625-2.625V18M8.25 7.5h7.5M8.25 11.25h7.5M8.25 15h4.5" />
        </svg>
        <span className="flex-1">Changelog</span>
        <span className="text-xs text-gray-500">{written(latest.date).replace(/ \d{4}$/, '')}</span>
      </button>
      {typeof document !== 'undefined' ? createPortal(modal, document.body) : null}
    </>
  );
}
