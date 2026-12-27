// Only properties that participate in normal flow. Do not copy raw style
// strings, URLs, custom property definitions, event handlers or animations.
const geometry =
  /^(?:(?:min-|max-)?(?:width|height|inline-size|block-size)|(?:margin|padding)(?:-(?:top|right|bottom|left|(?:inline|block)(?:-(?:start|end))?))?|(?:row-|column-)?gap|border-radius|border-spacing|flex(?:-grow|-shrink|-basis)?|order|grid-(?:template-|auto-)?(?:columns|rows)|grid-(?:column|row)(?:-start|-end)?|aspect-ratio)$/;
const keywords: Record<string, RegExp> = {
  direction: /^(?:ltr|rtl)$/,
  "text-align": /^(?:start|end|left|right|center|justify)$/,
  "white-space": /^(?:normal|nowrap|pre|pre-line|pre-wrap|break-spaces)$/,
  "word-break": /^(?:normal|break-all|keep-all|break-word)$/,
  "overflow-wrap": /^(?:normal|anywhere|break-word)$/,
  // Literal metrics with a generic family only. No font resources or functions.
  font: /^(?:(?:normal|bold|[1-9]00)\s+)?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|%)(?:\s*\/\s*(?:normal|(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|%)?))?\s+(?:sans-serif|serif|monospace|system-ui)$/,
  "font-size": /^(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|%)$/,
  "font-weight": /^(?:normal|bold|[1-9]00)$/,
  "line-height": /^(?:normal|(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|%)?)$/,
  "letter-spacing": /^(?:normal|-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em))$/,
  "line-clamp": /^[1-9]\d?$/,
  "-webkit-line-clamp": /^[1-9]\d?$/,
  display:
    /^(?:(?:inline-)?(?:flex|grid|block)|inline|flow-root|table(?:-cell|-row)?)$/,
  "flex-direction": /^(?:row|column)(?:-reverse)?$/,
  "flex-wrap": /^(?:nowrap|wrap|wrap-reverse)$/,
  "box-sizing": /^(?:content-box|border-box)$/,
  "table-layout": /^(?:auto|fixed)$/,
  "border-collapse": /^(?:collapse|separate)$/,
  "grid-auto-flow": /^(?:row|column)(?: dense)?$/,
};
const token =
  /(?:-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|%|fr|ch|vw|vh|dvh|cqw)?|auto(?:-fit|-fill)?|none|span|subgrid|normal|min-content|max-content|(?:repeat|minmax|fit-content|calc|min|max|clamp)\(|var\(--[\w-]+\)|[\s,/)*+\-])/y;
export function layoutValue(key: string, value: string) {
  if (!value || value.length > 512) return false;
  if (Object.hasOwn(keywords, key)) return keywords[key].test(value);
  if (/^(?:align|justify|place)-(?:items|self|content)$/.test(key))
    return /^(?:(?:safe|unsafe) )?(?:(?:flex-)?(?:start|end)|center|space-(?:between|evenly|around)|baseline|stretch|normal|auto)$/.test(
      value,
    );
  if (!geometry.test(key)) return false;
  let depth = 0;
  for (let i = 0; i < value.length;) {
    token.lastIndex = i;
    const part = token.exec(value)?.[0];
    if (!part) return false;
    if (part.endsWith("(") && ++depth > 8) return false;
    if (part === ")" && --depth < 0) return false;
    i = token.lastIndex;
  }
  return depth === 0;
}
