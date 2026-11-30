import type { ReactNode } from "react";

/**
 * Minimal Markdown preview for the Brand Knowledge base (Deliverable 1):
 * the KB is generated/uploaded markdown, and the page renders it read-
 * only. This renderer is deliberately small — headings, bullet/numbered
 * lists, paragraphs, inline bold/italic/code, and evidence URLs — and it
 * builds React elements instead of HTML strings, so KB content can never
 * inject markup. It is not a general-purpose markdown engine; anything
 * it does not understand renders as plain paragraph text.
 */

/** The capture group as a string — `match[n]` is `string | undefined` under noUncheckedIndexedAccess. */
function group(match: RegExpExecArray, index: number): string {
  return match[index] ?? "";
}

/** Inline formatting: **bold**, *italic*, `code`, and bare URLs as links. */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Single pass: split on the inline tokens, alternating plain/text spans.
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|https?:\/\/[^\s)\]]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-i${index}`;
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("*")) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("`")) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else {
      nodes.push(
        <a key={key} href={token}>
          {token}
        </a>,
      );
    }
    lastIndex = match.index + token.length;
    index += 1;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function MarkdownPreview({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let blockIndex = 0;

  const flushList = () => {
    if (listItems.length === 0) {
      return;
    }
    const key = `b${blockIndex++}`;
    const items = listItems.map((item, i) => <li key={`${key}-${i}`}>{renderInline(item, `${key}-${i}`)}</li>);
    blocks.push(<ul key={key}>{items}</ul>);
    listItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    const bullet = /^[-*]\s+(.*)$/.exec(trimmed);
    const ordered = /^\d+[.)]\s+(.*)$/.exec(trimmed);
    if (heading !== null) {
      flushList();
      const level = group(heading, 1).length;
      const key = `b${blockIndex++}`;
      const content = renderInline(group(heading, 2), key);
      blocks.push(
        level === 1 ? (
          <h2 key={key}>{content}</h2>
        ) : level === 2 ? (
          <h3 key={key}>{content}</h3>
        ) : (
          <h4 key={key}>{content}</h4>
        ),
      );
    } else if (bullet !== null || ordered !== null) {
      listItems.push(group(bullet ?? ordered!, 1));
    } else if (trimmed.length === 0) {
      flushList();
    } else {
      flushList();
      const key = `b${blockIndex++}`;
      blocks.push(<p key={key}>{renderInline(trimmed, key)}</p>);
    }
  }
  flushList();

  return (
    <div className="kb-preview" data-testid="kb-markdown-preview">
      {blocks}
    </div>
  );
}
