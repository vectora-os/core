// SPDX-License-Identifier: AGPL-3.0-only
import bash from 'highlight.js/lib/languages/bash';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { createLowlight } from 'lowlight';

/**
 * Code highlighting (VX-ADR-45): the languages a team writes most, by the names and aliases of
 * highlight.js (`ts`, `sh`, `html`, `yml`…). The editor and the view colour code alike.
 */
export const lowlight = createLowlight({
  bash,
  cpp,
  csharp,
  css,
  diff,
  go,
  java,
  javascript,
  json,
  kotlin,
  markdown,
  python,
  rust,
  shell,
  sql,
  typescript,
  xml,
  yaml,
});

interface HastText {
  type: 'text';
  value: string;
}
interface HastElement {
  type: 'element';
  properties?: { className?: unknown };
  children: HastNode[];
}
type HastNode = HastText | HastElement | { type: string };

/** Spans made in the DOM, never HTML from a string: the code stays text whatever is in it. */
function append(parent: Node, nodes: readonly HastNode[]): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      parent.appendChild(document.createTextNode((node as HastText).value));
    } else if (node.type === 'element') {
      const element = node as HastElement;
      const span = document.createElement('span');
      const classes = element.properties?.className;
      if (Array.isArray(classes)) {
        span.className = classes
          .filter(
            (c): c is string =>
              typeof c === 'string' && /^hljs-[\w-]+$/.test(c),
          )
          .join(' ');
      }
      append(span, element.children);
      parent.appendChild(span);
    }
  }
}

/** Colours the code blocks under `root` that name a language highlight.js knows. */
export function highlightCode(root: ParentNode): void {
  for (const code of root.querySelectorAll('pre > code[class*="language-"]')) {
    const language = /language-([\w+#-]+)/.exec(code.className)?.[1];
    if (!language || !lowlight.registered(language)) continue;
    const tree = lowlight.highlight(language, code.textContent ?? '');
    code.replaceChildren();
    append(code, tree.children as HastNode[]);
  }
}
