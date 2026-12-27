import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';

interface MarkdownContentProps {
  content: string;
  compact?: boolean;
  streaming?: boolean;
  className?: string;
}

type ListBlock = {
  type: 'list';
  ordered: boolean;
  start: number;
  items: Array<{
    indent: number;
    checked?: boolean;
    lines: string[];
  }>;
};

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; lang: string; code: string; streaming?: boolean }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'table'; headers: string[]; aligns: Array<'left' | 'center' | 'right'>; rows: string[][] }
  | { type: 'hr' }
  | ListBlock
  | { type: 'paragraph'; lines: string[] };

const SAFE_URL_RE = /^(?:https?:\/\/|mailto:)/i;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/;
const SINGLE_COL_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*\|?\s*$/;
const UNORDERED_RE = /^(\s*)[-*+]\s+(.*)$/;
const ORDERED_RE = /^(\s*)(\d+)\.\s+(.*)$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const FENCE_OPEN_RE = /^(`{3,}|~{3,})\s*([^\s`~]*)\s*$/;

function isTableSeparator(line: string, headerCols: number): boolean {
  if (!line.includes('-')) return false;
  if (headerCols <= 1) return line.includes('|') && SINGLE_COL_SEP_RE.test(line);
  return TABLE_SEP_RE.test(line);
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseAligns(sepLine: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(sepLine).map((cell) => {
    const s = cell.trim();
    const left = s.startsWith(':');
    const right = s.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function isBlockStart(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (FENCE_OPEN_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (/^\s*>/.test(line)) return true;
  if (UNORDERED_RE.test(line) || ORDERED_RE.test(line)) return true;
  if (
    line.includes('|') &&
    idx + 1 < lines.length &&
    isTableSeparator(lines[idx + 1], splitTableRow(line).length)
  ) {
    return true;
  }
  return false;
}

function parseBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block (including unclosed streaming fence)
    const fenceMatch = line.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const fenceChar = marker[0];
      const minLen = marker.length;
      const lang = fenceMatch[2] || '';
      const closeRe = new RegExp(`^\\s*${fenceChar}{${minLen},}\\s*$`);
      const codeLines: string[] = [];
      let closed = false;
      i++;
      while (i < lines.length) {
        if (closeRe.test(lines[i])) {
          closed = true;
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({
        type: 'code',
        lang,
        code: codeLines.join('\n'),
        streaming: !closed,
      });
      continue;
    }

    // Heading
    const hMatch = line.match(HEADING_RE);
    if (hMatch) {
      blocks.push({
        type: 'heading',
        level: hMatch[1].length,
        text: hMatch[2].replace(/\s+#+\s*$/, '').trim(),
      });
      i++;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Table
    if (line.includes('|') && i + 1 < lines.length) {
      const headers = splitTableRow(line);
      if (headers.length >= 1 && isTableSeparator(lines[i + 1], headers.length)) {
        const aligns = parseAligns(lines[i + 1]);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push({ type: 'table', headers, aligns, rows });
        continue;
      }
    }

    // Blockquote
    if (/^\s*>/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'blockquote', lines: qLines });
      continue;
    }

    // List (unordered or ordered, supporting nested indentation)
    const uStart = line.match(UNORDERED_RE);
    const oStart = line.match(ORDERED_RE);
    if (uStart || oStart) {
      const ordered = Boolean(oStart);
      const start = oStart ? Number(oStart[2]) : 1;
      const items: ListBlock['items'] = [];

      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) {
          // Peek next non-empty line; continue list only if it's another matching item
          let next = i + 1;
          while (next < lines.length && !lines[next].trim()) next++;
          if (next < lines.length && (ordered ? ORDERED_RE.test(lines[next]) : UNORDERED_RE.test(lines[next]))) {
            i = next;
            continue;
          }
          break;
        }
        const m = ordered ? cur.match(ORDERED_RE) : cur.match(UNORDERED_RE);
        if (m) {
          const indent = m[1].replace(/\t/g, '  ').length;
          const body = ordered ? m[3] : m[2];
          if (!ordered) {
            const tm = body.match(TASK_RE);
            if (tm) {
              items.push({ indent, checked: tm[1].toLowerCase() === 'x', lines: [tm[2]] });
              i++;
              continue;
            }
          }
          items.push({ indent, lines: [body] });
          i++;
          continue;
        }
        // Check if switched list type at same block
        if (ordered ? UNORDERED_RE.test(cur) : ORDERED_RE.test(cur)) {
          break;
        }
        if (isBlockStart(lines, i)) break;
        // Soft continuation line inside last list item
        if (items.length > 0 && /^\s+/.test(cur)) {
          items[items.length - 1].lines.push(cur.trim());
          i++;
          continue;
        }
        break;
      }
      blocks.push({ type: 'list', ordered, start, items });
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
      pLines.push(lines[i]);
      i++;
    }
    if (pLines.length > 0) {
      blocks.push({ type: 'paragraph', lines: pLines });
    } else {
      // Safety fallback
      blocks.push({ type: 'paragraph', lines: [line] });
      i++;
    }
  }

  return blocks;
}

function findClosingDelimiter(text: string, from: number, delim: string): number {
  let pos = from;
  while (pos < text.length) {
    const idx = text.indexOf(delim, pos);
    if (idx === -1) return -1;
    if (idx > 0 && text[idx - 1] === '\\') {
      pos = idx + 1;
      continue;
    }
    return idx;
  }
  return -1;
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9]/.test(ch));
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let buf = '';
  let k = 0;

  const flush = () => {
    if (buf) {
      nodes.push(buf);
      buf = '';
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Escaped markdown punctuation
    if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!~|>]/.test(text[i + 1])) {
      buf += text[i + 1];
      i += 2;
      continue;
    }

    // Inline code (`...` or ``...``)
    if (ch === '`') {
      let tickLen = 0;
      while (text[i + tickLen] === '`') tickLen++;
      const delim = '`'.repeat(tickLen);
      const end = text.indexOf(delim, i + tickLen);
      if (end !== -1 && (tickLen > 1 || end > i + 1)) {
        const inner = text.slice(i + tickLen, end);
        flush();
        nodes.push(
          <code key={`${keyPrefix}-c-${k++}`} className="cca-md-code-inline">
            {tickLen > 1 ? inner.trim() : inner}
          </code>
        );
        i = end + tickLen;
        continue;
      }
      buf += delim;
      i += tickLen;
      continue;
    }

    // Markdown link [label](url)
    if (ch === '[') {
      const labelEnd = text.indexOf(']', i + 1);
      if (labelEnd !== -1 && text[labelEnd + 1] === '(') {
        const urlEnd = text.indexOf(')', labelEnd + 2);
        if (urlEnd !== -1) {
          const label = text.slice(i + 1, labelEnd);
          const url = text.slice(labelEnd + 2, urlEnd).trim();
          if (SAFE_URL_RE.test(url)) {
            flush();
            nodes.push(
              <a
                key={`${keyPrefix}-a-${k++}`}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="cca-md-link"
              >
                {renderInline(label, `${keyPrefix}-al-${k}`)}
              </a>
            );
            i = urlEnd + 1;
            continue;
          }
        }
      }
    }

    // Bare URL autolink
    if ((ch === 'h' || ch === 'H') && /^https?:\/\//i.test(text.slice(i))) {
      const rest = text.slice(i);
      const m = rest.match(/^https?:\/\/[^\s<>\u4e00-\u9fff\u3000-\u303f\uff00-\uffef"'`()[\]{}]+/);
      if (m) {
        let url = m[0].replace(/[.,;:!?]+$/, '');
        if (SAFE_URL_RE.test(url)) {
          flush();
          nodes.push(
            <a
              key={`${keyPrefix}-u-${k++}`}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="cca-md-link"
            >
              {url}
            </a>
          );
          i += url.length;
          continue;
        }
      }
    }

    // Bold + Italic ***...***
    if (text.startsWith('***', i)) {
      const end = findClosingDelimiter(text, i + 3, '***');
      if (end !== -1) {
        const inner = text.slice(i + 3, end).trim();
        if (inner) {
          flush();
          nodes.push(
            <strong key={`${keyPrefix}-bi-${k++}`}>
              <em>{renderInline(inner, `${keyPrefix}-bin-${k}`)}</em>
            </strong>
          );
          i = end + 3;
          continue;
        }
      }
    }

    // Bold **...** (tolerates trailing/leading spaces like `**我 (CCA) **` from LLMs)
    if (text.startsWith('**', i)) {
      const end = findClosingDelimiter(text, i + 2, '**');
      if (end !== -1) {
        const rawInner = text.slice(i + 2, end);
        const trimmed = rawInner.trim();
        if (trimmed) {
          flush();
          nodes.push(
            <strong key={`${keyPrefix}-b-${k++}`}>
              {renderInline(trimmed, `${keyPrefix}-bn-${k}`)}
            </strong>
          );
          i = end + 2;
          continue;
        }
      }
    }

    // Bold __...__ (only at word boundaries so snake_case isn't affected)
    if (text.startsWith('__', i) && !isWordChar(text[i - 1])) {
      const end = findClosingDelimiter(text, i + 2, '__');
      if (end !== -1 && !isWordChar(text[end + 2])) {
        const trimmed = text.slice(i + 2, end).trim();
        if (trimmed) {
          flush();
          nodes.push(
            <strong key={`${keyPrefix}-bu-${k++}`}>
              {renderInline(trimmed, `${keyPrefix}-bun-${k}`)}
            </strong>
          );
          i = end + 2;
          continue;
        }
      }
    }

    // Strikethrough ~~...~~
    if (text.startsWith('~~', i)) {
      const end = findClosingDelimiter(text, i + 2, '~~');
      if (end !== -1) {
        const trimmed = text.slice(i + 2, end).trim();
        if (trimmed) {
          flush();
          nodes.push(
            <del key={`${keyPrefix}-d-${k++}`} className="opacity-70">
              {renderInline(trimmed, `${keyPrefix}-dn-${k}`)}
            </del>
          );
          i = end + 2;
          continue;
        }
      }
    }

    // Italic *...*
    if (ch === '*' && text[i + 1] !== '*' && text[i + 1] !== ' ') {
      const end = findClosingDelimiter(text, i + 1, '*');
      if (end !== -1 && text[end - 1] !== ' ' && text[end + 1] !== '*') {
        const inner = text.slice(i + 1, end);
        if (inner && !inner.includes('\n')) {
          flush();
          nodes.push(
            <em key={`${keyPrefix}-i-${k++}`}>
              {renderInline(inner, `${keyPrefix}-in-${k}`)}
            </em>
          );
          i = end + 1;
          continue;
        }
      }
    }

    // Italic _..._ (word boundary guarded)
    if (ch === '_' && text[i + 1] !== '_' && !isWordChar(text[i - 1]) && text[i + 1] !== ' ') {
      const end = findClosingDelimiter(text, i + 1, '_');
      if (end !== -1 && text[end - 1] !== ' ' && !isWordChar(text[end + 1])) {
        const inner = text.slice(i + 1, end);
        if (inner && !inner.includes('\n')) {
          flush();
          nodes.push(
            <em key={`${keyPrefix}-iu-${k++}`}>
              {renderInline(inner, `${keyPrefix}-iun-${k}`)}
            </em>
          );
          i = end + 1;
          continue;
        }
      }
    }

    buf += ch;
    i++;
  }

  flush();
  return nodes;
}

function renderLinesWithBreaks(lines: string[], keyPrefix: string): React.ReactNode {
  return lines.map((line, idx) => (
    <React.Fragment key={`${keyPrefix}-l-${idx}`}>
      {idx > 0 && <br />}
      {renderInline(line, `${keyPrefix}-li-${idx}`)}
    </React.Fragment>
  ));
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (isNativeAndroid && ccaBridge.copyToClipboard) {
    try {
      const res = await ccaBridge.copyToClipboard({ text });
      if (res?.ok) return true;
    } catch {
      // Fallback below
    }
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for WebView or non-secure context
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const StreamCaret: React.FC = () => (
  <span className="cca-stream-caret" aria-hidden="true" />
);

const CodeBlock: React.FC<{
  lang: string;
  code: string;
  streaming?: boolean;
  showCaret?: boolean;
  blockClass?: string;
}> = ({ lang, code, streaming, showCaret, blockClass = '' }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyToClipboard(code);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className={`cca-md-codeblock ${blockClass}`.trim()}>
      <div className="cca-md-codebar">
        <span className="cca-md-codelang">{lang || (streaming ? '输出中…' : 'code')}</span>
        {!streaming && (
          <button
            type="button"
            className="cca-md-copy"
            aria-label={copied ? '已复制代码' : '复制代码'}
            onClick={handleCopy}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        )}
      </div>
      <pre className="cca-md-pre">
        <code>
          {code}
          {showCaret ? <StreamCaret /> : null}
        </code>
      </pre>
    </div>
  );
};

export const MarkdownContent: React.FC<MarkdownContentProps> = ({
  content,
  compact = false,
  streaming = false,
  className = '',
}) => {
  const blocks = useMemo(() => parseBlocks(content), [content]);
  const lastIdx = blocks.length - 1;
  const blockAnimClass = streaming ? 'cca-md-stream-block' : '';

  return (
    <div
      className={`cca-md ${compact ? 'cca-md-compact' : ''} ${streaming ? 'cca-md-streaming' : ''} ${className}`.trim()}
    >
      {blocks.length === 0 && streaming ? (
        <p className="cca-md-p">
          <StreamCaret />
        </p>
      ) : null}
      {blocks.map((block, idx) => {
        const key = `b-${idx}`;
        const isLast = streaming && idx === lastIdx;
        switch (block.type) {
          case 'heading': {
            const Tag = (`h${Math.min(6, Math.max(1, block.level))}` as unknown) as React.ElementType;
            return (
              <Tag
                key={key}
                className={`cca-md-h cca-md-h${Math.min(4, block.level)} ${blockAnimClass}`.trim()}
              >
                {renderInline(block.text, key)}
                {isLast ? <StreamCaret /> : null}
              </Tag>
            );
          }
          case 'code':
            return (
              <CodeBlock
                key={key}
                lang={block.lang}
                code={block.code}
                streaming={block.streaming}
                showCaret={isLast && Boolean(block.streaming)}
                blockClass={blockAnimClass}
              />
            );
          case 'blockquote':
            return (
              <blockquote key={key} className={`cca-md-quote ${blockAnimClass}`.trim()}>
                {renderLinesWithBreaks(block.lines, key)}
                {isLast ? <StreamCaret /> : null}
              </blockquote>
            );
          case 'hr':
            return <hr key={key} className={`cca-md-hr ${blockAnimClass}`.trim()} />;
          case 'table':
            return (
              <div key={key} className={`cca-md-table-wrap ${blockAnimClass}`.trim()}>
                <table className="cca-md-table">
                  <thead>
                    <tr>
                      {block.headers.map((h, ci) => (
                        <th key={ci} style={{ textAlign: block.aligns[ci] || 'left' }}>
                          {renderInline(h, `${key}-th-${ci}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, ri) => (
                      <tr key={ri}>
                        {block.headers.map((_, ci) => (
                          <td key={ci} style={{ textAlign: block.aligns[ci] || 'left' }}>
                            {renderInline(row[ci] ?? '', `${key}-td-${ri}-${ci}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul';
            return (
              <ListTag
                key={key}
                start={block.ordered && block.start !== 1 ? block.start : undefined}
                className={`${block.ordered ? 'cca-md-ol' : 'cca-md-ul'} ${blockAnimClass}`.trim()}
              >
                {block.items.map((item, ii) => {
                  const nestLevel = Math.min(3, Math.floor(item.indent / 2));
                  const isTask = item.checked !== undefined;
                  const isLastItem = isLast && ii === block.items.length - 1;
                  return (
                    <li
                      key={ii}
                      className={isTask ? 'cca-md-task' : undefined}
                      style={nestLevel > 0 ? { marginLeft: `${nestLevel * 14}px` } : undefined}
                    >
                      {isTask && (
                        <span
                          className={`cca-md-check ${item.checked ? 'is-checked' : ''}`}
                          aria-hidden="true"
                        >
                          {item.checked ? <Check size={10} strokeWidth={3} /> : null}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        {renderLinesWithBreaks(item.lines, `${key}-li-${ii}`)}
                        {isLastItem ? <StreamCaret /> : null}
                      </span>
                    </li>
                  );
                })}
              </ListTag>
            );
          }
          case 'paragraph':
            return (
              <p key={key} className={`cca-md-p ${blockAnimClass}`.trim()}>
                {renderLinesWithBreaks(block.lines, key)}
                {isLast ? <StreamCaret /> : null}
              </p>
            );
        }
      })}
    </div>
  );
};
