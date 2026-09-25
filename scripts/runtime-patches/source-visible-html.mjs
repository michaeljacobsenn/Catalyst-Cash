// One HTML interpretation for every reader of a captured issuer page (SOURCE_VISIBLE_HTML5_DOM_V3).
//
// Registration, the daily record reader and the compiler's independent re-derivation all read a
// page through this module, so no two of them can disagree about where a comment, raw-text element
// or tag ends: the page is parsed once, by the WHATWG algorithm (parse5), as a browser with
// scripting enabled parses it. No script runs.
//
// Parsing is not rendering. What this module reads is the server-rendered DOM under the UA
// stylesheet, inline `style` and the HTML hiding attributes. It does not model author stylesheets,
// script-driven changes, CSS-generated content or attribute text, and claims nothing about them.
// Where a page carries markup whose rendering it cannot decide, it refuses the page.
//
// Two kinds of text come out. The proof extract is what is read: evidence may only be found there.
// The competition views are a superset (hidden, disclosure, shadow, unassigned and SVG text too,
// and joins without a space at inline boundaries): a rival product name counts wherever it occurs,
// so excluding text can never make a page look more dedicated to one card than it is.
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SOURCE_VISIBLE_HTML_INTERPRETATION = "SOURCE_VISIBLE_HTML5_DOM_V3";
// The exact parser bytes this interpretation is defined over: every file of parse5 8.0.0 and its
// one dependency entities 6.0.1 as installed from the application's lockfile. The installed files
// are hashed before parse5 is loaded; any other bytes and nothing here can be used. (The lockfile
// `integrity` is the npm tarball's sha512; it cannot be recomputed from installed files, so it is
// recorded, and the file hashes are what is checked.)
export const SOURCE_VISIBLE_HTML_PARSER = Object.freeze({
  packages: Object.freeze([
    Object.freeze({ name: "entities", version: "6.0.1",
      integrity: "sha512-aN97NXWF6AWBTahfVOIrB/NShkzi5H7F9r1s9mD3cDj4Ko5f2qhhVoYMibXF7GlLveb/D2ioWay8lxI97Ven3g==" }),
    Object.freeze({ name: "parse5", version: "8.0.0",
      integrity: "sha512-9m4m5GSgXjL4AjumKzq1Fgfp3Z8rsvjRNbnkVwfu2ImRqE5D0LnY2QfDen18FSY9C573YU5XxSapdHZTZ2WolA==" }),
  ]),
  closureSha256: "55d67fb4fc8a338927d6313a3e6858e84d38a565ace55490f225cd59cae558dc",
  scriptingEnabled: true,
});

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
const MATHML_NS = "http://www.w3.org/1998/Math/MathML";
const STRUCTURE_START = "\u001e";
const STRUCTURE_END = "\u001f";
const MAX_CAPTURE_BYTES = 8 * 1024 * 1024;
// Chromium stops nesting parsed elements at 512 open elements; past that its tree and parse5's
// differ, and parse5's time grows with the square of the depth. Deeper pages are refused.
const MAX_ELEMENT_DEPTH = 512;
const MAX_DISCLOSURE_ROUNDS = 8;
// Containers the record scope resolver may select; the same set as the V2 reader.
const SCOPE_CONTAINER_TAGS = Object.freeze(["article", "catalog-scope", "div", "li", "main", "section", "tr"]);
// Embedded browsing contexts and plugins: their content is another document, never read, and marked.
const UNCHECKED_EMBED_TAGS = Object.freeze(["embed", "iframe", "object"]);
// Never rendered by the UA stylesheet, or (noscript) not rendered with scripting enabled.
const NOT_RENDERED_TAGS = Object.freeze(["base", "datalist", "head", "link", "meta", "noembed", "noframes",
  "noscript", "param", "rp", "script", "style", "template", "title"]);
// Raw text a browser never shows as text (script source, style sheets, noscript and embed markup):
// excluded from every view, the competition views included.
const RAW_TEXT_NEVER_TEXT_TAGS = Object.freeze(["iframe", "noembed", "noframes", "noscript", "script", "style"]);
// Elements the UA stylesheet lays out as blocks, table cells or line breaks: the competition join
// that has no space at inline boundaries still separates text at these.
const BLOCK_BOUNDARY_TAGS = Object.freeze(["address", "article", "aside", "blockquote", "body", "br", "caption",
  "center", "dd", "details", "dialog", "dir", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer",
  "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "html", "legend", "li", "listing", "main",
  "menu", "nav", "ol", "optgroup", "option", "p", "plaintext", "pre", "search", "section", "select", "summary",
  "table", "tbody", "td", "textarea", "tfoot", "th", "thead", "tr", "ul", "xmp"]);
// Elements a declarative shadow root may attach to (HTML "valid shadow host name"), plus custom elements.
const SHADOW_HOST_TAGS = Object.freeze(["article", "aside", "blockquote", "body", "div", "footer", "h1", "h2", "h3",
  "h4", "h5", "h6", "header", "main", "nav", "p", "section", "span"]);
const RESERVED_CUSTOM_ELEMENT_NAMES = new Set(["annotation-xml", "color-profile", "font-face", "font-face-src",
  "font-face-uri", "font-face-format", "font-face-name", "missing-glyph"]);
const CONTAINERS = new Set(SCOPE_CONTAINER_TAGS);
const EMBEDS = new Set(UNCHECKED_EMBED_TAGS);
const NOT_RENDERED = new Set(NOT_RENDERED_TAGS);
const NEVER_TEXT = new Set(RAW_TEXT_NEVER_TEXT_TAGS);
const BLOCKS = new Set(BLOCK_BOUNDARY_TAGS);
const SHADOW_HOSTS = new Set(SHADOW_HOST_TAGS);
const UTF8_LABELS = new Set(["utf-8", "utf8", "unicode-1-1-utf-8", "unicode11utf8", "unicode20utf8", "x-unicode20utf8"]);

// Why an element is not rendered. Only these two may be lifted by a disclosure control.
const HIDING = Object.freeze({
  ELEMENT: "ELEMENT", DIALOG: "DIALOG", INPUT_HIDDEN: "INPUT_HIDDEN", SVG_ROOT: "SVG_ROOT", MATH_ROOT: "MATH_ROOT",
  HIDDEN_ATTRIBUTE: "HIDDEN_ATTRIBUTE", HIDDEN_UNTIL_FOUND: "HIDDEN_UNTIL_FOUND",
  INLINE_DISPLAY_NONE: "INLINE_DISPLAY_NONE", INLINE_VISIBILITY: "INLINE_VISIBILITY",
  INLINE_CONTENT_VISIBILITY: "INLINE_CONTENT_VISIBILITY",
});
const DISCLOSABLE = new Set([HIDING.HIDDEN_ATTRIBUTE, HIDING.INLINE_DISPLAY_NONE]);
const STYLE_PROPERTIES = new Set(["display", "visibility", "content-visibility"]);

function refuse(code, message) {
  throw Object.assign(new TypeError("source-visible HTML: " + code + (message ? ": " + message : "")), { code });
}

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

/** Every regular file of the pinned parser packages, as `<package>/<relative path>` with its hash. */
export function sourceVisibleHtmlParserClosure(nodeModulesDirectory) {
  const files = [];
  for (const { name, version } of SOURCE_VISIBLE_HTML_PARSER.packages) {
    const root = path.join(nodeModulesDirectory, name);
    const walk = (directory) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })
        .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))) {
        const absolute = path.join(directory, entry.name);
        const stat = fs.lstatSync(absolute);
        if (stat.isSymbolicLink()) refuse("SOURCE_HTML_PARSER_CLOSURE_INVALID", "symlink " + absolute);
        if (stat.isDirectory()) walk(absolute);
        else if (stat.isFile()) {
          files.push({ path: name + "/" + path.relative(root, absolute).split(path.sep).join("/"),
            sha256: sha256(fs.readFileSync(absolute)) });
        } else refuse("SOURCE_HTML_PARSER_CLOSURE_INVALID", "non-file " + absolute);
      }
    };
    let manifest;
    try {
      if (fs.lstatSync(root).isSymbolicLink()) refuse("SOURCE_HTML_PARSER_CLOSURE_INVALID", "symlink " + root);
      manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
      walk(root);
    } catch (error) {
      if (error?.code === "SOURCE_HTML_PARSER_CLOSURE_INVALID") throw error;
      refuse("SOURCE_HTML_PARSER_CLOSURE_INVALID", name + " is not installed");
    }
    if (manifest.name !== name || manifest.version !== version) {
      refuse("SOURCE_HTML_PARSER_CLOSURE_INVALID", name + "@" + manifest.version + " is not " + version);
    }
  }
  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return { files, closureSha256: sha256(JSON.stringify(files)) };
}

// The parser is found, hashed and only then loaded, by absolute file URL. It must sit in the
// nearest node_modules above this module (in a runtime, the runtime's own, which its sealed
// manifest covers): a missing or pruned copy is refused rather than resolved from an ancestor.
// parse5 finds entities beside itself; a nested node_modules inside parse5 would change the
// closure hash, so the entities that is hashed is the entities that parse5 loads.
function locatePinnedParser() {
  const self = fileURLToPath(import.meta.url);
  let directory = path.dirname(self);
  let nodeModules = null;
  for (;;) {
    const candidate = path.join(directory, "node_modules");
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) { nodeModules = fs.realpathSync(candidate); break; }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  if (!nodeModules) refuse("SOURCE_HTML_PARSER_CLOSURE_INVALID", "no node_modules above the interpreter");
  const entry = path.join(nodeModules, "parse5", "dist", "index.js");
  let resolved;
  try {
    // parse5 exports one entry under the "default" condition only, so this resolution and an
    // `import "parse5"` from this module name the same file.
    resolved = fs.realpathSync(createRequire(import.meta.url).resolve("parse5"));
  } catch {
    refuse("SOURCE_HTML_PARSER_CLOSURE_INVALID", "parse5 does not resolve");
  }
  if (resolved !== entry) refuse("SOURCE_HTML_PARSER_CLOSURE_INVALID", "parse5 resolves outside the nearest node_modules");
  const { closureSha256 } = sourceVisibleHtmlParserClosure(nodeModules);
  if (closureSha256 !== SOURCE_VISIBLE_HTML_PARSER.closureSha256) {
    refuse("SOURCE_HTML_PARSER_CLOSURE_INVALID", "installed parser bytes differ from the pinned closure");
  }
  return entry;
}

const PARSER_ENTRY = locatePinnedParser();
const { parse, defaultTreeAdapter } = await import(pathToFileURL(PARSER_ENTRY).href);
// This module's own bytes are part of the interpretation's identity (the reader's contract hash).
export const SOURCE_VISIBLE_HTML_INTERPRETER_SHA256 = sha256(fs.readFileSync(fileURLToPath(import.meta.url)));

/** What this interpretation reads and refuses, enumerated, for the reader's contract descriptor. */
export function sourceVisibleHtmlPolicyDescriptor() {
  return {
    interpretation: SOURCE_VISIBLE_HTML_INTERPRETATION,
    interpreterSha256: SOURCE_VISIBLE_HTML_INTERPRETER_SHA256,
    parser: SOURCE_VISIBLE_HTML_PARSER,
    decoding: "UTF8_FATAL; NUL_REFUSED; NON_ASCII_BYTES_REQUIRE_A_BOM_OR_A_UTF8_META_CHARSET_OR_PRAGMA_IN_THE_FIRST_1024_BYTES_BEFORE_ANY_TEXT_OR_NON_METADATA_TAG; EVERY_META_CHARSET_OR_CONTENT_TYPE_DECLARATION_MUST_NAME_UTF8",
    parse: { scriptingEnabled: true, maxElementDepth: MAX_ELEMENT_DEPTH, deeperRefused: "SOURCE_HTML_DEPTH_EXCEEDED" },
    readRoot: "BODY_ELEMENT_AFTER_TREE_CONSTRUCTION; HIDDEN_HTML_OR_BODY_REFUSED",
    textJoin: "TEXT_NODES_SEPARATED_AT_EVERY_ELEMENT_AND_COMMENT_BOUNDARY_WHITESPACE_COLLAPSED",
    structureTokens: { containers: SCOPE_CONTAINER_TAGS, uncheckedEmbeds: UNCHECKED_EMBED_TAGS,
      reservedCharacters: "U+001E_OR_U+001F_IN_ANY_DECODED_TEXT_NODE_REFUSED" },
    notRendered: {
      htmlElements: NOT_RENDERED_TAGS,
      dialogWithoutOpen: true,
      inputTypeHidden: true,
      hiddenAttribute: "HIDDEN; UNTIL_FOUND_HIDDEN_AND_NEVER_DISCLOSED",
      svgRoot: "NOT_READ; RENDERED_SVG_TEXT_REFUSED",
      mathRoot: "NOT_READ; MATHML_TEXT_REFUSED",
      uaHidingWithInlineDisplay: "REFUSED",
      renderedAndRead: ["aria-hidden", "inert"],
      inlineStyle: {
        hiding: ["display:none", "visibility:hidden", "visibility:collapse", "content-visibility:hidden"],
        declarations: "SPLIT_ON_SEMICOLON_OUTSIDE_PARENTHESES; PROPERTY_ASCII_LOWERCASE_AND_TRIMMED; VALUE_TRIMMED; !IMPORTANT_IGNORED",
        refused: ["BACKSLASH", "COMMENT", "NON_ASCII_WHITESPACE", "QUOTE_WITH_A_HIDING_PROPERTY", "UNBALANCED_PARENTHESES_WITH_A_HIDING_PROPERTY", "URL_OR_BRACKETS_OR_BRACES_WITH_A_HIDING_PROPERTY",
          "ASCII_WHITESPACE_INSIDE_A_HIDING_PROPERTY_NAME_OR_VALUE",
          "REPEATED_DISPLAY_VISIBILITY_OR_CONTENT_VISIBILITY", "VISIBILITY_OTHER_THAN_HIDDEN_OR_COLLAPSE",
          "CSS_WIDE_KEYWORD_ON_A_HIDING_PROPERTY", "UNKNOWN_CONTENT_VISIBILITY", "VAR_IN_A_HIDING_PROPERTY",
          "CUSTOM_PROPERTY_CARRYING_A_HIDING_PROPERTY", "INLINE_DISPLAY_OVERRIDING_UA_HIDING",
          "INLINE_CONTENT_VISIBILITY_OVERRIDING_UNTIL_FOUND"],
      },
    },
    disclosure: {
      target: "EXACTLY_ONE_ELEMENT_IN_THE_DOCUMENT_TREE_OUTSIDE_TEMPLATE_CONTENTS_CARRIES_THE_ID",
      liftableReasons: [...DISCLOSABLE].sort(),
      blockedBy: ["ANY_OTHER_HIDING_REASON", "aria-hidden=true", "inert"],
      control: "RENDERED_HTML_BUTTON_NOT_DISABLED_NOR_IN_A_DISABLED_FIELDSET_NOR_INERT_ARIA_EXPANDED_TRUE_OR_FALSE_ARIA_CONTROLS_ASCII_WHITESPACE_SPLIT",
      maxRounds: MAX_DISCLOSURE_ROUNDS,
      unconverged: "SOURCE_HTML_DISCLOSURE_UNBOUNDED",
      details: "CONTENT_READ",
    },
    declarativeShadowDom: "SHADOW_CONTENT_NOT_READ; ROOT_ONLY_FOR_A_VALID_HOST_FIRST_TEMPLATE_WITH_SHADOWROOTMODE_OPEN_OR_CLOSED; LIGHT_CHILDREN_READ_ONLY_WHEN_THE_FIRST_SLOT_OF_THEIR_NAME_IN_TREE_ORDER_IS_RENDERED",
    census: "TITLE_META_AND_ID_CENSUS_OVER_THE_DOCUMENT_TREE_EXCLUDING_TEMPLATE_CONTENTS; TITLE_IS_THE_FIRST_HTML_TITLE",
    metaRefresh: "REFUSED",
    competition: {
      superset: "EVERY_TEXT_NODE_UNDER_BODY_EXCEPT_RAW_TEXT_OF_" + RAW_TEXT_NEVER_TEXT_TAGS.join("_") + "_AND_INERT_TEMPLATE_CONTENTS; DECLARATIVE_SHADOW_TEXT_INCLUDED_UNDER_ANY_HOST",
      joins: ["BOUNDARY_SPACED", "SPACE_ONLY_AT_BLOCK_BOUNDARIES"],
      blockBoundaries: BLOCK_BOUNDARY_TAGS,
      structure: "THE_READ_VIEW_CONTAINER_TOKENS_EXACTLY",
    },
    notModelled: ["AUTHOR_STYLESHEETS", "SCRIPT_EXECUTION", "CSS_GENERATED_CONTENT", "ATTRIBUTE_TEXT", "EMBEDDED_JSON",
      "INLINE_NON_DISPLAY_HIDING", "UNSELECTED_OPTIONS_READ", "CANVAS_VIDEO_AUDIO_FALLBACK_READ", "TEXTAREA_DEFAULT_VALUE_READ"],
  };
}

const attribute = (node, name) => node.attrs?.find((entry) => entry.name === name && !entry.namespace)?.value;
const isHtml = (node, tag) => node.namespaceURI === HTML_NS && (tag === undefined || node.tagName === tag);
const elementChildren = (node) => (node?.childNodes || []).filter((child) => child.tagName);
const asciiLower = (value) => String(value).replace(/[A-Z]/gu, (letter) => letter.toLowerCase());
const ASCII_WHITESPACE = /[\t\n\f\r ]+/gu;
const asciiWhitespaceSplit = (value) => String(value || "").split(ASCII_WHITESPACE).filter(Boolean);
const collapse = (value) => value.replace(/\s+/gu, " ").trim();
const asciiTrim = (value) => value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/gu, "");

function inlineStyleReasons(style) {
  return inlineStyle(style).reasons;
}

// Split declarations on ";" only outside parentheses, as CSS does ("f(a;b)" is one value). The
// caller has already refused url() tokens and [] {} blocks near a hiding property: inside a url()
// those characters are plain text, and no simple split can follow both at once.
function styleDeclarations(lowered) {
  const declarations = [];
  let depth = 0;
  let current = "";
  for (const character of lowered) {
    if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
    if (depth < 0) return null;
    if (character === ";" && depth === 0) { declarations.push(current); current = ""; } else current += character;
  }
  if (depth !== 0) return null;
  declarations.push(current);
  return declarations;
}

const CSS_WIDE_KEYWORDS = new Set(["initial", "inherit", "unset", "revert", "revert-layer"]);
const RENDERED_CONTENT_VISIBILITY = new Set(["visible", "auto"]);

// Inline style, read declaration by declaration: the hiding it states, and any display it declares
// (which overrides a UA rule such as [hidden]{display:none}). What a browser would decide differently
// from a simple reading (escapes, comments, unbalanced blocks, repeated or overriding declarations,
// CSS-wide keywords, custom properties and var() feeding a hiding property, visibility values that
// can reveal, non-ASCII whitespace) is refused, never guessed.
function inlineStyle(style) {
  const uninterpretable = (why) => refuse("SOURCE_HTML_STYLE_UNINTERPRETABLE", why);
  if (style.includes("\\") || style.includes("/*")) uninterpretable("an inline style uses an escape or comment");
  if (/[^\S\t\n\f\r ]/u.test(style)) uninterpretable("an inline style contains non-ASCII whitespace");
  const hidingWord = /display|visibility/u;
  const lowered = asciiLower(style);
  if (!hidingWord.test(lowered)) return { reasons: [], display: null, contentVisibility: null };
  if (/["']/u.test(style)) uninterpretable("an inline style quotes near a hiding property");
  if (/url\(|[[\]{}]/u.test(lowered)) uninterpretable("an inline style uses url() or [] {} blocks near a hiding property");
  const declarations = styleDeclarations(lowered);
  if (!declarations) uninterpretable("an inline style has unbalanced blocks near a hiding property");
  const seen = new Set();
  const reasons = [];
  let display = null;
  let contentVisibility = null;
  for (const declaration of declarations) {
    const colon = declaration.indexOf(":");
    if (colon < 0) {
      if (hidingWord.test(declaration)) uninterpretable("a hiding property without a value");
      continue;
    }
    // Whitespace separates CSS tokens: "no ne" is two idents (an invalid declaration, so the element
    // renders), while "none ! important" is valid. Only the ends and the !important marker are trimmed.
    const property = asciiTrim(declaration.slice(0, colon));
    const value = asciiTrim(asciiTrim(declaration.slice(colon + 1)).replace(/![\t\n\f\r ]*important$/u, ""));
    if (property.startsWith("--")) {
      if (hidingWord.test(value)) uninterpretable("a custom property carries a hiding property");
      continue;
    }
    if (/[\t\n\f\r ]/u.test(property) && hidingWord.test(property)) uninterpretable("whitespace inside a hiding property's name");
    if (!STYLE_PROPERTIES.has(property)) continue;
    if (/[\t\n\f\r ]/u.test(value)) uninterpretable("whitespace inside a hiding property's value");
    if (seen.has(property)) uninterpretable("a hiding property is declared twice");
    seen.add(property);
    if (value.includes("var(")) uninterpretable("a hiding property is computed from var()");
    if (CSS_WIDE_KEYWORDS.has(value)) uninterpretable("a hiding property takes a CSS-wide keyword");
    if (property === "display") {
      if (value === "none") reasons.push(HIDING.INLINE_DISPLAY_NONE);
      else display = value;
    }
    if (property === "visibility") {
      if (value !== "hidden" && value !== "collapse") uninterpretable("a visibility value other than hidden or collapse can reveal a hidden subtree");
      reasons.push(HIDING.INLINE_VISIBILITY);
    }
    if (property === "content-visibility") {
      if (value === "hidden") reasons.push(HIDING.INLINE_CONTENT_VISIBILITY);
      else if (!RENDERED_CONTENT_VISIBILITY.has(value)) uninterpretable("an unknown content-visibility value");
      else contentVisibility = value;
    }
  }
  return { reasons, display, contentVisibility };
}

// SVG is not read. Its rendered text (text, tspan, textPath, and HTML inside foreignObject) is
// shown, so a page carrying any refuses rather than being read without it.
function assertSvgCarriesNoRenderedText(svg) {
  const stack = [[svg, false]];
  while (stack.length > 0) {
    const [current, rendering] = stack.pop();
    for (const child of current.childNodes || []) {
      if (child.nodeName === "#text") {
        if (rendering && child.value.trim()) refuse("SOURCE_HTML_SVG_TEXT_UNSUPPORTED", "an SVG renders text");
        continue;
      }
      if (!child.tagName) continue;
      stack.push([child, rendering || (child.namespaceURI === SVG_NS
        && ["text", "tspan", "textPath", "foreignObject"].includes(child.tagName))]);
    }
  }
}

// MathML is not read either. Browsers render MathML text (with MathML Core's own hiding rules,
// which are not modelled), so a page carrying any refuses rather than being read without it.
function assertMathCarriesNoText(math) {
  const stack = [math];
  while (stack.length > 0) {
    for (const child of stack.pop().childNodes || []) {
      if (child.nodeName === "#text" && child.value.trim()) refuse("SOURCE_HTML_MATHML_UNSUPPORTED", "MathML renders text");
      if (child.tagName) stack.push(child);
    }
  }
}

// A UA rule hides these without !important, so an inline display other than none shows them.
const UA_HIDING_OVERRIDABLE = new Set([HIDING.ELEMENT, HIDING.DIALOG, HIDING.HIDDEN_ATTRIBUTE, HIDING.HIDDEN_UNTIL_FOUND]);

// Every reason an element is not rendered, from its own markup alone ([] when rendered).
function hidingReasons(node) {
  if (node.namespaceURI === SVG_NS && node.tagName === "svg") {
    assertSvgCarriesNoRenderedText(node);
    return [HIDING.SVG_ROOT];
  }
  if (node.namespaceURI === MATHML_NS && node.tagName === "math") {
    assertMathCarriesNoText(node);
    return [HIDING.MATH_ROOT];
  }
  if (node.namespaceURI !== HTML_NS) return [];
  const reasons = [];
  const tag = node.tagName;
  if (NOT_RENDERED.has(tag)) reasons.push(HIDING.ELEMENT);
  if (tag === "dialog" && attribute(node, "open") === undefined) reasons.push(HIDING.DIALOG);
  if (tag === "input" && asciiLower(attribute(node, "type") ?? "").trim() === "hidden") reasons.push(HIDING.INPUT_HIDDEN);
  const hidden = attribute(node, "hidden");
  if (hidden !== undefined) {
    reasons.push(asciiLower(hidden) === "until-found" ? HIDING.HIDDEN_UNTIL_FOUND : HIDING.HIDDEN_ATTRIBUTE);
  }
  const style = attribute(node, "style");
  if (style !== undefined) {
    const declared = inlineStyle(style);
    // (template contents and noscript raw text are never rendered, whatever their display.)
    if (declared.display !== null && !["template", "noscript"].includes(tag)
      && reasons.some((reason) => UA_HIDING_OVERRIDABLE.has(reason))) {
      refuse("SOURCE_HTML_STYLE_UNINTERPRETABLE", "an inline display overrides the UA hiding of <" + tag + ">");
    }
    // hidden=until-found hides by a UA content-visibility:hidden, which an inline value overrides.
    if (declared.contentVisibility !== null && reasons.includes(HIDING.HIDDEN_UNTIL_FOUND)) {
      refuse("SOURCE_HTML_STYLE_UNINTERPRETABLE", "an inline content-visibility overrides hidden=until-found");
    }
    reasons.push(...declared.reasons);
  }
  return reasons;
}

function isValidCustomElementName(name) {
  return /^[a-z][^A-Z]*-[^A-Z]*$/u.test(name) && !RESERVED_CUSTOM_ELEMENT_NAMES.has(name);
}

// A declarative shadow root: attached only to a valid host, from its first template child whose
// shadowrootmode is open or closed. Any later such template stays an inert template.
function declarativeShadowTemplate(node) {
  if (!(node.namespaceURI === HTML_NS && (SHADOW_HOSTS.has(node.tagName) || isValidCustomElementName(node.tagName)))) return null;
  return elementChildren(node).find((child) => isHtml(child, "template")
    && ["open", "closed"].includes(asciiLower(attribute(child, "shadowrootmode") ?? ""))) ?? null;
}

// The slot names whose light children a shadow tree renders. A light child is assigned to the first
// slot of its name in the shadow tree's order, hidden or not; it is rendered only if that slot is
// (a slot inside a hidden part of the shadow tree renders nothing). Nested templates are other trees.
function renderedSlotNames(template) {
  const first = new Map();
  const stack = [...elementChildren(template.content)].reverse().map((node) => [node, true]);
  while (stack.length > 0) {
    const [node, parentRendered] = stack.pop();
    if (isHtml(node, "template")) continue;
    const rendered = parentRendered && hidingReasons(node).length === 0;
    if (isHtml(node, "slot")) {
      const name = attribute(node, "name") ?? "";
      if (!first.has(name)) first.set(name, rendered);
    }
    stack.push(...elementChildren(node).reverse().map((child) => [child, rendered]));
  }
  return new Set([...first].filter(([, rendered]) => rendered).map(([name]) => name));
}

// Titles, charset and refresh declarations, inline styles and ids over the document tree. Template contents are
// not part of the document tree (a browser neither titles the page from them nor resolves ids in
// them), so they are not searched. Reserved structure characters refuse wherever they occur.
function documentCensus(document) {
  const ids = new Map();
  const census = { titles: [], charsets: [], refresh: 0 };
  const stack = [document];
  const visitText = (value) => {
    if (value.includes(STRUCTURE_START) || value.includes(STRUCTURE_END)) refuse("SOURCE_HTML_RESERVED_CHARACTER");
  };
  const allText = [document];
  while (allText.length > 0) {
    const node = allText.pop();
    for (const child of node.childNodes || []) {
      if (child.nodeName === "#text") visitText(child.value);
      else if (child.tagName) allText.push(child);
    }
    if (node.content) allText.push(node.content);
  }
  while (stack.length > 0) {
    const node = stack.pop();
    const children = node.childNodes || [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (!child.tagName) continue;
      stack.push(child);
    }
    if (!node.tagName) continue;
    const id = attribute(node, "id");
    if (id !== undefined) ids.set(id, (ids.get(id) || 0) + 1);
    // Every inline style in the document tree is read here once, so an uninterpretable one (a
    // visibility:visible inside a hidden subtree, say) refuses the page wherever it sits.
    const style = attribute(node, "style");
    if (style !== undefined) inlineStyleReasons(style);
    if (isHtml(node, "title")) {
      census.titles.push((node.childNodes || []).map((text) => text.value || "").join("")
        .replace(ASCII_WHITESPACE, " ").trim());
    }
    if (isHtml(node, "meta")) {
      const charset = attribute(node, "charset");
      if (charset !== undefined) census.charsets.push(charset);
      const equiv = asciiLower(attribute(node, "http-equiv") ?? "").trim();
      if (equiv === "content-type") {
        const declared = /charset\s*=\s*["']?([^"';\s]+)/iu.exec(attribute(node, "content") ?? "");
        if (declared) census.charsets.push(declared[1]);
      }
      if (equiv === "refresh") census.refresh += 1;
    }
  }
  return { ...census, ids };
}

// parse5 with a depth guard: an element inserted deeper than the bound stops the parse, so a
// nesting bomb costs linear time before it is refused. (A node moved by the adoption agency keeps
// the depth it was inserted at; the exact depth is checked again on the finished tree.)
function parseWithDepthBound(html) {
  const depths = new WeakMap();
  const owners = new WeakMap();
  const depthOf = (node) => {
    if (!node) return 0;
    const cached = depths.get(node);
    if (cached !== undefined) return cached;
    const depth = node.nodeName === "#document" ? 0
      : owners.has(node) ? depthOf(owners.get(node))
        : node.parentNode ? depthOf(node.parentNode) + 1 : 0;
    depths.set(node, depth);
    return depth;
  };
  const admit = (parent, node) => {
    if (node.tagName) {
      const depth = depthOf(parent) + 1;
      if (depth > MAX_ELEMENT_DEPTH) refuse("SOURCE_HTML_DEPTH_EXCEEDED");
      depths.set(node, depth);
    }
  };
  const treeAdapter = {
    ...defaultTreeAdapter,
    appendChild(parent, node) { admit(parent, node); defaultTreeAdapter.appendChild(parent, node); },
    insertBefore(parent, node, reference) { admit(parent, node); defaultTreeAdapter.insertBefore(parent, node, reference); },
    setTemplateContent(template, content) { owners.set(content, template); defaultTreeAdapter.setTemplateContent(template, content); },
  };
  return parse(html, { scriptingEnabled: SOURCE_VISIBLE_HTML_PARSER.scriptingEnabled, treeAdapter });
}

// Text and structure written to the four views at once. The read view (the proof extract) and its
// block-join companion receive only rendered text; the superset views receive every text node that
// is ever text. Structure tokens are written only for rendered containers, so all four views carry
// the same container sequence and one scope tree maps onto the other.
function createViews() {
  const read = [];
  const readJoined = [];
  const superset = [];
  const supersetJoined = [];
  return {
    text(value, rendered) {
      if (rendered) { read.push(" ", value, " "); readJoined.push(value); }
      superset.push(" ", value, " ");
      supersetJoined.push(value);
    },
    boundary(rendered, block) {
      if (rendered) { read.push(" "); if (block) readJoined.push(" "); }
      superset.push(" ");
      if (block) supersetJoined.push(" ");
    },
    token(kind, tag) {
      const value = " " + STRUCTURE_START + kind + ":" + tag + STRUCTURE_END + " ";
      read.push(value); readJoined.push(value); superset.push(value); supersetJoined.push(value);
    },
    mark() { return read.length; },
    readSince(mark) { return read.slice(mark).join(""); },
    finish() {
      return { read: collapse(read.join("")), readJoined: collapse(readJoined.join("")),
        superset: collapse(superset.join("")), supersetJoined: collapse(supersetJoined.join("")) };
    },
  };
}

// The encoding declaration a browser honours, read conservatively. Like the HTML prescan it reads
// only the first 1024 bytes, skips comments (a "-->" may reuse the dashes of "<!--"), and parses tag
// attributes with their quotes; like Chromium's head-only meta scan, it stops at the first text or
// non-metadata tag, and skips the content of a script, style or title (so a "<meta" inside one is
// no declaration; content holding "<!--" stops the scan, as its end is not decidable here). It
// accepts only a <meta charset> or a <meta http-equiv=content-type content="...charset=...">
// pragma naming UTF-8; anything else is undeclared.
function prescanDeclaresUtf8(bytes) {
  const window = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  const space = /[\t\n\f\r ]/u;
  let index = 0;
  const skipSpace = () => { while (index < window.length && space.test(window[index])) index += 1; };
  const attributes = () => {
    const found = new Map();
    for (;;) {
      while (index < window.length && (space.test(window[index]) || window[index] === "/")) index += 1;
      if (index >= window.length) return null;
      if (window[index] === ">") { index += 1; return found; }
      let name = "";
      while (index < window.length && !space.test(window[index]) && !"/>=".includes(window[index])) name += window[index++];
      skipSpace();
      let value = "";
      if (window[index] === "=") {
        index += 1;
        skipSpace();
        const quote = window[index];
        if (quote === "\"" || quote === "'") {
          const close = window.indexOf(quote, index + 1);
          if (close < 0) return null;
          value = window.slice(index + 1, close);
          index = close + 1;
        } else {
          while (index < window.length && !space.test(window[index]) && window[index] !== ">") value += window[index++];
        }
      }
      const key = asciiLower(name);
      if (key && !found.has(key)) found.set(key, value);
    }
  };
  while (index < window.length) {
    skipSpace();
    if (index >= window.length) return false;
    if (window.startsWith("<!--", index)) {
      const end = window.indexOf("-->", index + 2);
      if (end < 0) return false;
      index = end + 3;
      continue;
    }
    if (window.startsWith("<!", index) || window.startsWith("<?", index)) {
      const end = window.indexOf(">", index);
      if (end < 0) return false;
      index = end + 1;
      continue;
    }
    const tag = /^<([a-zA-Z][a-zA-Z0-9-]*)/u.exec(window.slice(index));
    if (!tag) return false;
    const name = asciiLower(tag[1]);
    index += tag[0].length;
    if (!["html", "head", "meta", "link", "base", "script", "style", "title"].includes(name)) return false;
    const found = attributes();
    if (!found) return false;
    if (["script", "style", "title"].includes(name)) {
      const close = window.slice(index).search(new RegExp("</" + name + "[\\t\\n\\f\\r />]", "iu"));
      if (close < 0 || window.slice(index, index + close).includes("<!--")) return false;
      index += close;
      const end = window.indexOf(">", index);
      if (end < 0) return false;
      index = end + 1;
      continue;
    }
    if (name !== "meta") continue;
    if (found.has("charset")) return UTF8_LABELS.has(asciiLower(found.get("charset")).trim());
    if (asciiLower(found.get("http-equiv") ?? "").trim() === "content-type" && found.has("content")) {
      const declared = /charset[\t\n\f\r ]*=[\t\n\f\r ]*["']?([^"';\t\n\f\r ]+)/iu.exec(found.get("content"));
      if (declared) return UTF8_LABELS.has(asciiLower(declared[1]));
    }
  }
  return false;
}

const CACHE_LIMIT = 8;
const cache = new Map();

/**
 * Read one captured page. Returns the proof extract (text and structure tokens), the document
 * title, the rendered h1 headings and the competition views, or refuses with a coded TypeError.
 * A pure function of the bytes (memoized by their hash; every call gets its own extract buffer).
 */
export function interpretSourceVisibleHtml(captureBytes) {
  if ((!Buffer.isBuffer(captureBytes) && !(captureBytes instanceof Uint8Array))
    || captureBytes.length < 1 || captureBytes.length > MAX_CAPTURE_BYTES) {
    refuse("SOURCE_HTML_INPUT_INVALID");
  }
  const key = sha256(captureBytes);
  let result = cache.get(key);
  if (!result) {
    result = interpretUncached(captureBytes);
    cache.set(key, result);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  }
  return Object.freeze({ ...result, extract: Buffer.from(result.extract) });
}

function interpretUncached(captureBytes) {
  let html;
  try {
    html = new TextDecoder("utf-8", { fatal: true }).decode(captureBytes);
  } catch {
    refuse("SOURCE_HTML_NOT_UTF8");
  }
  if (html.includes("\u0000")) refuse("SOURCE_HTML_NUL");
  // A browser decodes as UTF-8 only when told to: a byte-order mark, or a meta declaration its
  // prescan finds in the first 1024 bytes outside a comment (a header charset is checked at the
  // registration ingress, on the response). Without one it decodes windows-1252, which reads any
  // non-ASCII byte differently, so a page carrying one is refused; pure ASCII reads the same.
  const bom = captureBytes[0] === 0xef && captureBytes[1] === 0xbb && captureBytes[2] === 0xbf;
  if (!bom && captureBytes.some((byte) => byte > 0x7f) && !prescanDeclaresUtf8(captureBytes)) {
    refuse("SOURCE_HTML_CHARSET_UNDECLARED");
  }
  const document = parseWithDepthBound(html);
  const census = documentCensus(document);
  if (census.charsets.some((label) => !UTF8_LABELS.has(asciiLower(label).trim()))) refuse("SOURCE_HTML_CHARSET_UNSUPPORTED");
  if (census.refresh > 0) refuse("SOURCE_HTML_META_REFRESH");
  const root = elementChildren(document).find((node) => isHtml(node, "html"));
  const body = elementChildren(root).find((node) => isHtml(node, "body"));
  if (!body) refuse("SOURCE_HTML_NO_BODY");
  if (hidingReasons(root).length > 0 || hidingReasons(body).length > 0) refuse("SOURCE_HTML_ROOT_HIDDEN");

  // Disclosure panels (the WAI-ARIA disclosure pattern): an element hidden only by `hidden` or an
  // inline display:none, carrying no aria-hidden="true" or inert, whose id occurs once in the
  // document tree and is named by the aria-controls of a rendered, enabled <button> whose
  // aria-expanded is "true" or "false". A revealed panel may hold the next control, so this is
  // resolved to a fixpoint; one that does not converge within the bound refuses the page.
  let disclosed = new Set();
  const disclosable = (node, reasons) => reasons.length > 0 && reasons.every((reason) => DISCLOSABLE.has(reason))
    && node.namespaceURI === HTML_NS
    && asciiLower(attribute(node, "aria-hidden") ?? "").trim() !== "true" && attribute(node, "inert") === undefined
    && census.ids.get(attribute(node, "id")) === 1 && disclosed.has(attribute(node, "id"));
  const findControls = () => {
    const found = new Set();
    const stack = [[body, false]];
    while (stack.length > 0) {
      const [node, disabledFieldset] = stack.pop();
      const shadow = declarativeShadowTemplate(node);
      const slots = shadow ? renderedSlotNames(shadow) : null;
      for (const child of elementChildren(node)) {
        if (child === shadow) continue;
        if (slots && !slots.has(attribute(child, "slot") ?? "")) continue;
        const reasons = hidingReasons(child);
        if ((reasons.length > 0 && !disclosable(child, reasons)) || (isHtml(child) && EMBEDS.has(child.tagName))) continue;
        // An inert subtree cannot be interacted with, so no control inside it reveals anything.
        if (attribute(child, "inert") !== undefined) continue;
        const disabled = disabledFieldset || (isHtml(child, "fieldset") && attribute(child, "disabled") !== undefined);
        if (isHtml(child, "button") && !disabled && attribute(child, "disabled") === undefined
          && ["true", "false"].includes(asciiLower(attribute(child, "aria-expanded") ?? ""))) {
          for (const id of asciiWhitespaceSplit(attribute(child, "aria-controls"))) found.add(id);
        }
        stack.push([child, disabled]);
      }
    }
    return found;
  };
  let converged = false;
  for (let round = 0; round < MAX_DISCLOSURE_ROUNDS; round += 1) {
    const found = findControls();
    if (found.size === disclosed.size && [...found].every((id) => disclosed.has(id))) { converged = true; break; }
    disclosed = found;
  }
  if (!converged) refuse("SOURCE_HTML_DISCLOSURE_UNBOUNDED");

  const report = { hidden: {}, disclosedIds: [], shadowHosts: 0, unassignedLightNodes: 0, embeds: 0, maxDepth: 0 };
  const h1 = [];
  const views = createViews();
  // One explicit stack (no recursion): each frame is a node to enter or the close of an element.
  // `rendered` is false inside anything the read view excludes; its text still reaches the
  // superset views, but no structure token is written for it.
  const stack = [];
  const pushChildren = (node, rendered, depth) => {
    // Shadow text is competition wherever the host is; slot assignment matters only when it renders.
    const shadow = declarativeShadowTemplate(node);
    const slots = shadow && rendered ? renderedSlotNames(shadow) : null;
    if (shadow) report.shadowHosts += 1;
    const frames = [];
    for (const child of node.childNodes || []) {
      if (child === shadow) {
        // Shadow text is not read; a rival's name there still competes.
        for (const shadowChild of child.content.childNodes || []) {
          frames.push({ node: shadowChild, rendered: false, depth: depth + 1, enter: true });
        }
        continue;
      }
      let childRendered = rendered;
      if (slots && childRendered) {
        const assigned = child.tagName ? slots.has(attribute(child, "slot") ?? "") : (child.nodeName === "#text" ? slots.has("") : true);
        if (!assigned && (child.tagName || child.value?.trim())) { report.unassignedLightNodes += 1; childRendered = false; }
      }
      frames.push({ node: child, rendered: childRendered, depth: depth + 1, enter: true });
    }
    for (let index = frames.length - 1; index >= 0; index -= 1) stack.push(frames[index]);
  };
  pushChildren(body, true, 2);
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame.close) {
      const { node, rendered, container, block, headingMark } = frame;
      if (headingMark !== undefined) h1.push(collapse(views.readSince(headingMark)));
      if (container) views.token("C", node.tagName);
      else views.boundary(rendered, block);
      continue;
    }
    const { node, depth } = frame;
    let { rendered } = frame;
    if (node.nodeName === "#text") { views.text(node.value, rendered); continue; }
    if (node.nodeName === "#comment") { views.boundary(rendered, false); continue; }
    if (!node.tagName) continue;
    if (depth > MAX_ELEMENT_DEPTH) refuse("SOURCE_HTML_DEPTH_EXCEEDED");
    if (depth > report.maxDepth) report.maxDepth = depth;
    const inHtml = node.namespaceURI === HTML_NS;
    if (rendered) {
      const reasons = hidingReasons(node);
      if (reasons.length > 0) {
        if (disclosable(node, reasons)) {
          report.disclosedIds.push(attribute(node, "id"));
        } else {
          for (const reason of reasons) report.hidden[reason] = (report.hidden[reason] || 0) + 1;
          rendered = false;
        }
      }
    }
    // A rendered embed is marked (the scope resolver refuses unchecked embeds) and never read; an
    // object's fallback content is still competition, an iframe's raw markup is not text at all.
    if (rendered && inHtml && EMBEDS.has(node.tagName)) {
      report.embeds += 1;
      views.token("U", node.tagName);
      if (!NEVER_TEXT.has(node.tagName)) pushChildren(node, false, depth);
      continue;
    }
    // Raw text that is never text (script source, style sheets, noscript and embed markup) and
    // inert template contents are in no view.
    if (inHtml && (NEVER_TEXT.has(node.tagName) || node.tagName === "template")) {
      views.boundary(rendered, false);
      continue;
    }
    const container = rendered && inHtml && CONTAINERS.has(node.tagName);
    const block = inHtml && BLOCKS.has(node.tagName);
    if (container) views.token("O", node.tagName);
    else views.boundary(rendered, block);
    stack.push({ close: true, node, rendered, container, block,
      headingMark: rendered && inHtml && node.tagName === "h1" ? views.mark() : undefined });
    pushChildren(node, rendered, depth);
  }
  const { read, readJoined, superset, supersetJoined } = views.finish();
  const extract = Buffer.from(read, "utf8");
  if (extract.length < 1 || extract.length > MAX_CAPTURE_BYTES) refuse("SOURCE_HTML_EXTRACT_SIZE");
  report.disclosedIds.sort();
  const tokenPattern = new RegExp(STRUCTURE_START + "[OCU]:[a-z-]+" + STRUCTURE_END, "gu");
  return Object.freeze({
    interpretation: SOURCE_VISIBLE_HTML_INTERPRETATION,
    extract,
    title: census.titles[0] ?? null,
    titleElementCount: census.titles.length,
    h1: Object.freeze(h1.map((heading) => collapse(heading.replace(tokenPattern, " ")))),
    competition: Object.freeze({ readJoined, superset, supersetJoined }),
    report: Object.freeze({ ...report, disclosed: report.disclosedIds.length,
      disclosedIds: Object.freeze(report.disclosedIds), hidden: Object.freeze(report.hidden) }),
  });
}
