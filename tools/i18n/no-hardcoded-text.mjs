// SPDX-License-Identifier: AGPL-3.0-only
// ESLint rule for Angular templates: text people read comes from packages/i18n through `t('key')`,
// never from the template itself (VX-152, docs/ux.md "Languages"). It looks at text, at attributes
// that are read out or shown, and at the strings of their bindings (`{{ open ? 'Close' : 'Open' }}`).

/** Attributes whose value a person reads or hears. */
const TEXT_ATTRIBUTES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'label',
  'placeholder',
  'title',
]);

/** Options objects with a text in them: Taiga's `[tuiDialogOptions]="{ label: … }"`. */
const OPTION_BINDINGS = new Set(['tuiDialogOptions']);

/** Inside these is what one types or presses, the same in every language. */
const VERBATIM = new Set(['code', 'kbd', 'pre', 'samp']);

/** Names, the same in every language. */
const NAMES = new Set(['Vectora', 'Vectora OS']);

/** Text to translate: a word of two letters or more. A key such as `C` or a sign is not. */
function isText(value) {
  const text = value.replace(/\s+/g, ' ').trim();
  return !NAMES.has(text) && /\p{L}{2,}/u.test(text);
}

/** The strings an expression may show: branches, defaults and joined parts, not arguments of `t()`. */
function* strings(ast) {
  if (!ast) return;
  switch (ast.type) {
    case 'ASTWithSource':
      yield* strings(ast.ast);
      break;
    case 'Interpolation':
      yield* ast.strings;
      for (const expression of ast.expressions) yield* strings(expression);
      break;
    case 'Conditional':
      yield* strings(ast.trueExp);
      yield* strings(ast.falseExp);
      break;
    case 'Binary':
      if (['+', '??', '||', '&&'].includes(ast.operation)) {
        yield* strings(ast.left);
        yield* strings(ast.right);
      }
      break;
    case 'ParenthesizedExpression':
      yield* strings(ast.expression);
      break;
    case 'TemplateLiteral':
      for (const element of ast.elements) yield element.text;
      for (const expression of ast.expressions) yield* strings(expression);
      break;
    case 'LiteralPrimitive':
      if (typeof ast.value === 'string') yield ast.value;
      break;
  }
}

/** The strings of the text properties of an options object. */
function* optionStrings(ast) {
  const map = ast?.type === 'ASTWithSource' ? ast.ast : ast;
  if (map?.type !== 'LiteralMap') return;
  for (const [i, key] of map.keys.entries()) {
    if (TEXT_ATTRIBUTES.has(key.key)) yield* strings(map.values[i]);
  }
}

/** @type {import('eslint').Rule.RuleModule} */
export const noHardcodedText = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      text: 'Text "{{text}}" is hard-coded: add it to packages/i18n and use t(\'key\').',
    },
  },
  create(context) {
    const { convertNodeSourceSpanToLoc } = context.sourceCode.parserServices;
    let verbatim = 0;
    const check = (node, values) => {
      if (verbatim > 0) return;
      for (const value of values) {
        if (!isText(value)) continue;
        context.report({
          loc: convertNodeSourceSpanToLoc(node.sourceSpan),
          messageId: 'text',
          data: { text: value.replace(/\s+/g, ' ').trim().slice(0, 60) },
        });
        return;
      }
    };
    return {
      Element(node) {
        if (VERBATIM.has(node.name)) verbatim += 1;
      },
      'Element:exit'(node) {
        if (VERBATIM.has(node.name)) verbatim -= 1;
      },
      Text(node) {
        check(node, [node.value]);
      },
      BoundText(node) {
        check(node, strings(node.value));
      },
      TextAttribute(node) {
        if (TEXT_ATTRIBUTES.has(node.name)) check(node, [node.value]);
      },
      BoundAttribute(node) {
        if (TEXT_ATTRIBUTES.has(node.name)) check(node, strings(node.value));
        if (OPTION_BINDINGS.has(node.name)) {
          check(node, optionStrings(node.value));
        }
      },
    };
  },
};

export default { rules: { 'no-hardcoded-text': noHardcodedText } };
