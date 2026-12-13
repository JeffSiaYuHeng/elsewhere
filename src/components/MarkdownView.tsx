import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyToClipboard } from '../api';

function CodeBlock({
  lang,
  code,
  unclosed,
}: {
  lang: string;
  code: string;
  unclosed?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    if (await copyToClipboard(code)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1300);
    }
  };

  return (
    <div className="my-2.5 max-w-full overflow-hidden rounded-xl border border-white/10 bg-[#0b0c10]">
      <div className="flex items-center justify-between border-b border-white/10 bg-[#12141a] px-3 py-1.5 font-mono text-[11.5px] text-zinc-400">
        <span className="truncate">
          {lang || 'text'}
          {unclosed ? ' · streaming…' : ''}
        </span>
        <button
          type="button"
          onClick={onCopy}
          aria-label="Copy code block"
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-zinc-400 transition hover:bg-white/10 hover:text-white active:bg-white/15"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="m-0 max-w-full overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed text-[#dbe2f0]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${keyPrefix}-${idx++}`;
    if (tok.startsWith('`') && tok.endsWith('`')) {
      nodes.push(
        <code
          key={k}
          className="rounded-md bg-[#131926] px-1.5 py-0.5 font-mono text-[0.87em] text-[#93c5fd] [overflow-wrap:anywhere]"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith('**') && tok.endsWith('**')) {
      nodes.push(
        <strong key={k} className="font-semibold text-white">
          {tok.slice(2, -2)}
        </strong>,
      );
    } else if (tok.startsWith('[')) {
      const lm = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (lm) {
        nodes.push(
          <a
            key={k}
            href={lm[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#7cb3ff] [overflow-wrap:anywhere] hover:underline"
          >
            {lm[1]}
          </a>,
        );
      } else {
        nodes.push(tok);
      }
    } else {
      nodes.push(
        <a
          key={k}
          href={tok}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#7cb3ff] [overflow-wrap:anywhere] hover:underline"
        >
          {tok}
        </a>,
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export const MarkdownView = React.memo(function MarkdownView({ text }: { text: string }) {
  if (!text) return null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block (stable even while unclosed during streaming)
    const fence = line.match(/^```(\S*)/);
    if (fence) {
      const lang = fence[1] || 'text';
      const buf: string[] = [];
      i++;
      let closed = false;
      while (i < lines.length) {
        if (lines[i].startsWith('```')) {
          closed = true;
          i++;
          break;
        }
        buf.push(lines[i]);
        i++;
      }
      elements.push(<CodeBlock key={key++} lang={lang} code={buf.join('\n')} unclosed={!closed} />);
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    // Headings
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const lvl = h[1].length;
      const cls =
        lvl === 1
          ? 'mt-4 mb-1.5 text-[1.22em] font-semibold text-white'
          : lvl === 2
            ? 'mt-3.5 mb-1.5 text-[1.1em] font-semibold text-white'
            : 'mt-3 mb-1 text-[1.02em] font-semibold text-white';
      elements.push(
        <div key={key++} className={cls}>
          {renderInline(h[2], `h-${key}`)}
        </div>,
      );
      i++;
      continue;
    }

    // Blockquote
    if (line.startsWith('> ')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        qLines.push(lines[i].slice(2));
        i++;
      }
      elements.push(
        <blockquote key={key++} className="my-2 border-l-2 border-white/20 pl-3 text-zinc-400">
          {renderInline(qLines.join(' '), `q-${key}`)}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      elements.push(
        <ul key={key++} className="my-2 list-disc space-y-1.5 pl-5 marker:text-zinc-400">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, `ul-${key}-${idx}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      elements.push(
        <ol key={key++} className="my-2 list-decimal space-y-1.5 pl-5 marker:text-zinc-400">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, `ol-${key}-${idx}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // GFM table (only switches to table once header + separator row exist)
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      const splitRow = (r: string) =>
        r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const headers = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      elements.push(
        <div key={key++} className="my-2.5 max-w-full overflow-x-auto rounded-lg border border-white/10">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-white/10 bg-[#0e0f12]">
                {headers.map((hCell, hi) => (
                  <th key={hi} className="whitespace-nowrap px-2.5 py-1.5 font-semibold text-white">
                    {renderInline(hCell, `th-${key}-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className="border-b border-white/5 last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-2.5 py-1.5 text-zinc-200">
                      {renderInline(cell, `td-${key}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    elements.push(
      <p key={key++} className="my-1.5 leading-relaxed [overflow-wrap:anywhere]">
        {renderInline(line, `p-${key}`)}
      </p>,
    );
    i++;
  }

  return <div className="min-w-0 max-w-full text-[15.5px] text-[#eceef2]">{elements}</div>;
});
