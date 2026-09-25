// The shared HTML5 interpretation (SOURCE_VISIBLE_HTML5_DOM_V3), specified independently.
//
// Every expectation below is written by hand from the WHATWG HTML parsing algorithm and the UA
// stylesheet: which marker sentence a browser renders and which it does not. The parsing and
// visibility cases are also loaded into an offline Chromium, the oracle: every request aborted,
// scripting ON (so <noscript> parses as it does for a visitor) but no script executes
// (CSP script-src 'none'), and no author style sheet applies (style-src-elem 'none'; inline style
// attributes stay, as this interpretation reads them). Its `innerText` must agree with the
// hand-written expectation, except where a case names a declared deviation before it runs. Nothing
// here compares the interpreter with itself or with the reader built on it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright";
import {
  SOURCE_VISIBLE_HTML_PARSER, interpretSourceVisibleHtml, sourceVisibleHtmlParserClosure,
} from "./runtime-patches/source-visible-html.mjs";

const RENDERED = "RENDERED-MARKER";
const UNRENDERED = "UNRENDERED-MARKER";
const CONTROL = "CONTROL-MARKER";
const page = (head, body, afterBody = "", afterHtml = "") => Buffer.from(
  `<!doctype html><html><head><meta charset="utf-8"><title>T</title>${head}</head><body><p>Base text. ${CONTROL}</p>${body}</body>${afterBody}</html>${afterHtml}`);
// Structure tokens, built from strings (the delimiters are control characters by design).
const STRUCTURE_MARKERS = new RegExp("\u001e" + "[OCU]:[a-z-]+" + "\u001f", "gu");
const strip = (value) => value.replace(STRUCTURE_MARKERS, " ").replace(/\s+/gu, " ").trim();
const text = (bytes) => strip(interpretSourceVisibleHtml(bytes).extract.toString("utf8"));
const refusal = (bytes) => {
  try {
    interpretSourceVisibleHtml(bytes);
  } catch (error) {
    return error.code;
  }
  return null;
};

// Declared deviations of this interpretation from Chromium's innerText, named per case in advance.
const DEVIATION = Object.freeze({
  NONE: null,
  // A disclosure panel or <details> content is read (the page's own control reveals it);
  // innerText omits it while it is collapsed.
  DISCLOSED_CONTENT_READ: "DISCLOSED_CONTENT_READ",
  // A <textarea>'s default value is shown in the control and read; innerText omits control values.
  CONTROL_VALUE_READ: "CONTROL_VALUE_READ",
});

// [label, bytes, marker a browser renders (or null), marker it does not render (or null), deviation]
const ORACLE_CASES = [
  ["text after </body>", page("", "", `<p>${RENDERED}</p>`), RENDERED, null],
  ["text after </html>", page("", "", "", `<p>${RENDERED}</p>`), RENDERED, null],
  ["flow content inside <head>", page(`<p>${RENDERED}</p>`, ""), RENDERED, null],
  ["bare text inside <head>", page(`${RENDERED}`, ""), RENDERED, null],
  ["a self-closing <title/> that swallows a fake body", page(`<title/><body><p>${UNRENDERED}</p></body></title>`, `<p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["an abrupt comment <!-->", page("", `<!--><p>${RENDERED}</p><!-- -->`), RENDERED, null],
  ["an abrupt comment <!--->", page("", `<!---><p>${RENDERED}</p><!-- -->`), RENDERED, null],
  ["a --!> comment close", page("", `<!-- a --!><p>${RENDERED}</p><!-- -->`), RENDERED, null],
  ["a script end tag with an attribute", page("", `<script></script x><p>${RENDERED}</p><script></script>`), RENDERED, null],
  ["a script end tag closed with /", page("", `<script></script/><p>${RENDERED}</p><script></script>`), RENDERED, null],
  ["a style end tag with an attribute", page("", `<style></style x><p>${RENDERED}</p><style></style>`), RENDERED, null],
  ["a comment wrapping a script start tag", page("", `<!-- <script> --><p>${RENDERED}</p><script></script>`), RENDERED, null],
  ["a comment opener inside a script", page("", `<script>var a = "<!--";</script><p>${RENDERED}</p><script>var b = "-->";</script>`), RENDERED, null],
  ["script-data double escape hides a fake close", page("", `<script><!--<script></script><p>${UNRENDERED}</p>--></script><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["a custom element named like a raw-text one", page(`<style-x><p>${RENDERED}</p></style-x>`, ""), RENDERED, null],
  ["noscript is not rendered with scripting enabled", page(`<noscript><p>${UNRENDERED}</p></noscript>`, `<noscript>${UNRENDERED}</noscript><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["an escaped noscript payload in <head>", page(`<noscript>&lt;p&gt;${UNRENDERED}&lt;/p&gt;</noscript>`, `<p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["template content is not rendered", page("", `<template><p>${UNRENDERED}</p></template><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["a CDATA section in HTML is a bogus comment", page("", `<![CDATA[${UNRENDERED}]]><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["a processing instruction is a bogus comment", page("", `<?x ${UNRENDERED}?><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["<plaintext> renders the rest of the document as text", page("", `<plaintext><p>${RENDERED}</p>`), RENDERED, null],
  ["the hidden attribute", page("", `<div hidden><p>${UNRENDERED}</p></div><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["hidden=until-found", page("", `<div hidden="until-found"><p>${UNRENDERED}</p></div><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["an inline display:none, spaced and cased", page("", `<div style="color: red ; DISPLAY : none"><p>${UNRENDERED}</p></div><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["display:none !important", page("", `<div style="display:none !important"><p>${UNRENDERED}</p></div><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["display:none ! important (whitespace inside the !important marker is valid)", page("", `<div style="display:none ! important"><p>${UNRENDERED}</p></div><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["an inline visibility:hidden", page("", `<span style="visibility:hidden">${UNRENDERED}</span><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["an inline content-visibility:hidden", page("", `<div style="content-visibility:hidden"><p>${UNRENDERED}</p></div><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["a closed dialog", page("", `<dialog><p>${UNRENDERED}</p></dialog><dialog open><p>${RENDERED}</p></dialog>`), RENDERED, UNRENDERED],
  ["a title element inside the body", page("", `<title>${UNRENDERED}</title><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["aria-hidden text is rendered, and read", page("", `<p aria-hidden="true">${RENDERED}</p>`), RENDERED, null],
  ["inert text is rendered, and read", page("", `<div inert><p>${RENDERED}</p></div>`), RENDERED, null],
  ["misnested table content is foster-parented and rendered", page("", `<table><tr><td>cell</td></tr>${RENDERED}</table>`), RENDERED, null],
  ["a declarative shadow root renders its slotted light child, not an unassigned one",
    page("", `<div><template shadowrootmode="open"><slot name="a"></slot></template><p slot="a">${RENDERED}</p><p>${UNRENDERED}</p></div>`), RENDERED, UNRENDERED],
  ["a declarative shadow root on an invalid host is an inert template; every light child renders",
    page("", `<a><template shadowrootmode="open"><slot name="a"></slot></template><p>${RENDERED}</p></a>`), RENDERED, null],
  ["a legacy shadowroot attribute is an inert template", page("", `<div><template shadowroot="open"><slot name="a"></slot></template><p>${RENDERED}</p></div>`), RENDERED, null],
  ["a light child assigned to a slot inside a hidden part of the shadow tree is not rendered",
    page("", `<div><template shadowrootmode="open"><slot></slot><div hidden><slot name="a"></slot></div></template><p slot="a">${UNRENDERED}</p><p>${RENDERED}</p></div>`), RENDERED, UNRENDERED],
  ["a disclosure panel is read (declared: innerText omits it while collapsed)",
    page("", `<button aria-expanded="false" aria-controls="p">FAQ</button><div id="p" hidden>${RENDERED}</div>`), null, null, DEVIATION.DISCLOSED_CONTENT_READ],
  ["a closed <details> is read (declared)", page("", `<details><summary>More</summary><p>${RENDERED}</p></details>`), null, null, DEVIATION.DISCLOSED_CONTENT_READ],
  ["a textarea's default value is read (declared)", page("", `<textarea>${RENDERED}</textarea>`), null, null, DEVIATION.CONTROL_VALUE_READ],
  // A light child goes to the FIRST slot of its name in tree order; if that one is hidden it is not rendered.
  ["a light child whose first default slot is hidden", page("", `<div><template shadowrootmode="open"><slot hidden></slot><slot></slot></template>${UNRENDERED}</div>`), null, UNRENDERED],
  ["a light child whose first named slot sits in a hidden part of the shadow tree",
    page("", `<div><template shadowrootmode="open"><div hidden><slot name="a"></slot></div><slot name="a"></slot></template><span slot="a">${UNRENDERED}</span></div>`), null, UNRENDERED],
  // CSS consumes a ";" inside () as part of the value, so this hides nothing. (The [] and url()
  // forms are refused, below: inside a url() a bracket is plain text.)
  ["a ; inside parentheses is part of the value", page("", `<p style="x:(;display:none;)">${RENDERED}</p>`), RENDERED, null],
  ["hidden=until-found with a style naming no hiding property stays hidden", page("", `<div hidden="until-found" style="color:red"><p>${UNRENDERED}</p></div><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["hidden=until-found with an inline content-visibility:hidden stays hidden", page("", `<div hidden="until-found" style="content-visibility:hidden"><p>${UNRENDERED}</p></div><p>${RENDERED}</p>`), RENDERED, UNRENDERED],
  ["a disclosure control inside an inert subtree reveals nothing", page("", `<div inert><button aria-expanded="false" aria-controls="p">FAQ</button></div><div id="p" hidden>${UNRENDERED}</div>`), null, UNRENDERED],
];

// Rendered by a browser, but decided by rules this interpretation does not model: refused, and the
// oracle confirms the marker was on screen (so the refusal is not hiding a non-event).
const REFUSED_RENDERED_CASES = [
  ["hidden, with an inline display that overrides it", `<div hidden style="display:block">${RENDERED}</div>`],
  ["hidden, with display:initial", `<div hidden style="display:initial">${RENDERED}</div>`],
  ["hidden, with display:revert", `<div hidden style="display:revert">${RENDERED}</div>`],
  ["a closed dialog with an inline display", `<dialog style="display:block">${RENDERED}</dialog>`],
  ["a title in the body with an inline display", `<title style="display:block">${RENDERED}</title>`],
  ["visibility:initial under a visibility:hidden parent", `<div style="visibility:hidden"><p style="visibility:initial">${RENDERED}</p></div>`],
  // N-1 (delta r3): an unquoted url( is one token to the first ), so a bracket inside it is plain text.
  ["a ] inside url() does not close a block", `<p style="x:url(a];display:none;x:[)">${RENDERED}</p>`],
  ["a } inside url() does not close a block", `<p style="background:url(a};display:none;y:{)">${RENDERED}</p>`],
  ["a ; inside url() is part of the value", `<p style="background:url(;display:none;)">${RENDERED}</p>`],
  ["a ; inside brackets is part of the value", `<p style="x:[;display:none;]">${RENDERED}</p>`],
  ["an unclosed ( swallows the rest of the style", `<p style="x:f(;display:none">${RENDERED}</p>`],
  ["a stray ) then an unclosed ( swallows the rest of the style", `<p style="x:)(;display:none">${RENDERED}</p>`],
  // R4-1 (delta r4): whitespace separates CSS tokens, so these declarations are invalid and dropped.
  ["an invalid display value is ignored, so the element renders", `<div style="display:none foo">${RENDERED}</div>`],
  ["display:no ne", `<p style="display:no ne">${RENDERED}</p>`],
  ["display with a tab inside its value", `<p style="display:no\tne">${RENDERED}</p>`],
  ["visibility:hid den", `<p style="visibility:hid den">${RENDERED}</p>`],
  ["visibility:col lapse", `<p style="visibility:col lapse">${RENDERED}</p>`],
  ["content-visibility:hid den", `<p style="content-visibility:hid den">${RENDERED}</p>`],
  ["content- visibility:hidden", `<p style="content- visibility:hidden">${RENDERED}</p>`],
  ["content -visibility:hidden", `<p style="content -visibility:hidden">${RENDERED}</p>`],
  ["display:none!imp ortant", `<p style="display:none!imp ortant">${RENDERED}</p>`],
  // N-2 (delta r3): until-found hides by a UA content-visibility:hidden, which an inline value overrides.
  ["hidden=until-found with content-visibility:visible", `<div hidden="until-found" style="content-visibility:visible">${RENDERED}</div>`],
  ["hidden=until-found with content-visibility:auto", `<div hidden="until-found" style="content-visibility:auto">${RENDERED}</div>`],
];

// Not rendered by a browser, but decided by rules not modelled here: refused, never read, and the
// oracle confirms the marker was off screen (so reading it would have admitted hidden text).
const REFUSED_UNRENDERED_CASES = [
  // N-1 (delta r3): the bracket inside url() is plain text, so CSS does see the ; and the hiding.
  ["a [ inside url() does not open a block (display)", `<p style="x:url(a[);display:none;y:]">${UNRENDERED}</p>`],
  ["a { inside url() does not open a block (display)", `<p style="x:url(a{);display:none;y:}">${UNRENDERED}</p>`],
  ["a { inside url() does not open a block (visibility)", `<p style="x:url(a{);visibility:hidden;y:}">${UNRENDERED}</p>`],
  ["an unmatched ) before a hiding declaration", `<p style="x:);display:none">${UNRENDERED}</p>`],
  ["an unmatched ) and a later ( around a hiding declaration", `<p style="x:);display:none;y:(">${UNRENDERED}</p>`],
  // Over-refusal, fails closed: until-found hides by content-visibility, which an inline display does not undo.
  ["hidden=until-found with an inline display", `<div hidden="until-found" style="display:block">${UNRENDERED}</div>`],
];

let browser;
const renderedText = async (bytes, contentType = "text/html; charset=utf-8") => {
  const context = await browser.newContext({ javaScriptEnabled: true });
  try {
    await context.route("**/*", (route) => (route.request().url() === "https://reference.invalid/page"
      ? route.fulfill({ status: 200, body: bytes, headers: { "content-type": contentType,
        "content-security-policy": "default-src 'none'; script-src 'none'; style-src-elem 'none'; style-src-attr 'unsafe-inline'" } })
      : route.abort()));
    const tab = await context.newPage();
    await tab.goto("https://reference.invalid/page");
    // Read after two rendering updates, as a visitor sees the page: content-visibility:auto content
    // is skipped until the first update decides it is relevant (flaky under load without this).
    await tab.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return (await tab.evaluate(() => document.body.innerText)).replace(/\s+/gu, " ");
  } finally {
    await context.close();
  }
};

beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, 60_000);
afterAll(async () => { await browser?.close(); });

describe("the interpretation reads what the reference browser renders, deviations declared in advance", () => {
  it.each(ORACLE_CASES)("%s", async (_label, bytes, shown, hidden, deviation = DEVIATION.NONE) => {
    const read = text(bytes);
    const browserText = await renderedText(bytes);
    // The control marker proves the oracle rendered the page at all.
    expect(browserText).toContain(CONTROL);
    expect(read).toContain(CONTROL);
    if (shown) {
      expect(browserText, "the reference browser renders it").toContain(shown);
      expect(read).toContain(shown);
    }
    if (hidden) {
      expect(browserText, "the reference browser does not render it").not.toContain(hidden);
      expect(read).not.toContain(hidden);
    }
    if (deviation === DEVIATION.DISCLOSED_CONTENT_READ || deviation === DEVIATION.CONTROL_VALUE_READ) {
      expect(browserText, "the declared deviation is real").not.toContain(RENDERED);
      expect(read).toContain(RENDERED);
    }
  }, 30_000);
});

describe("H-1 (delta r2): what a browser renders by rules not modelled here is refused, never dropped", () => {
  it.each(REFUSED_RENDERED_CASES)("%s", async (_label, body) => {
    const bytes = page("", body);
    expect(await renderedText(bytes), "the reference browser renders it").toContain(RENDERED);
    expect(refusal(bytes)).toBe("SOURCE_HTML_STYLE_UNINTERPRETABLE");
  }, 30_000);
  it.each(REFUSED_UNRENDERED_CASES)("%s", async (_label, body) => {
    const bytes = page("", body);
    const browserText = await renderedText(bytes);
    expect(browserText).toContain(CONTROL);
    expect(browserText, "the reference browser does not render it").not.toContain(UNRENDERED);
    expect(refusal(bytes)).toBe("SOURCE_HTML_STYLE_UNINTERPRETABLE");
  }, 30_000);
  it("a style whose ; sits inside a block and names no hiding is read as usual (the PayPal svg transform form)", () => {
    expect(text(page("", `<p style="transform:scaleX(1);display:block">${RENDERED}</p>`))).toContain(RENDERED);
  });
  it("a url() or bracket in a style that names no hiding property is read as usual", () => {
    expect(text(page("", `<p style="background:url(a[);color:red">${RENDERED}</p>`))).toContain(RENDERED);
  });
});

describe("M-2 (delta r2): MathML is refused, never read without its hiding rules", () => {
  it.each([
    ["a hidden mtext", `<math><mtext style="display:none">${UNRENDERED}</mtext></math>`],
    ["an mphantom", `<math><mphantom><mtext>${UNRENDERED}</mtext></mphantom></math>`],
    ["a later child of semantics", `<math><semantics><mi>x</mi><mtext>${UNRENDERED}</mtext></semantics></math>`],
    ["rendered MathML text", `<math><mi>${RENDERED}</mi></math>`],
  ])("%s", (_label, body) => {
    expect(refusal(page("", body))).toBe("SOURCE_HTML_MATHML_UNSUPPORTED");
  });
  it("MathML with no text is not read and not refused", () => {
    expect(refusal(page("", "<math><mspace></mspace></math>"))).toBe(null);
  });
});

describe("L1 (delta r2): the charset declaration is the one Chromium honours", () => {
  const cafe = (head, body = "") => Buffer.from(`<!doctype html><html><head>${head}<title>T</title></head><body><p>${CONTROL} café-${RENDERED}</p>${body}</body></html>`);
  it.each([
    // [label, head markup, Chromium decodes UTF-8, accepted here]
    ["<meta charset>", `<meta charset="utf-8">`, true, true],
    ["an http-equiv content-type pragma", `<meta http-equiv="Content-Type" content="text/html; charset=utf-8">`, true, true],
    ["<meta charset> after an external script (the PayPal shape)", `<script async src="https://reference.invalid/a.js"></script><meta charset="utf-8">`, true, true],
    ["a data-charset attribute", `<meta data-charset="utf-8">`, false, false],
    ["content without http-equiv", `<meta name="x" content="text/html; charset=utf-8">`, false, false],
    ["a meta inside a script", `<script>var s = '<meta charset=utf-8>';</script>`, false, false],
    ["a meta inside a comment holding >", `<!-- a > <meta charset="utf-8"> -->`, false, false],
    // Conservative: Chromium still honours a meta after body text; this interpretation stops at the text and refuses.
    ["a meta after body text (refused, though Chromium honours it)", `</head><body>x<meta charset="utf-8">`, true, false],
  ])("%s", async (_label, head, chromiumUtf8, accepted) => {
    const bytes = cafe(head);
    const shown = await renderedText(bytes, "text/html");
    expect(shown, "the reference browser rendered the page").toContain(CONTROL);
    expect(shown.includes("café-" + RENDERED), "the reference browser decoded UTF-8").toBe(chromiumUtf8);
    // Never accepted where the browser would decode anything but UTF-8.
    if (!chromiumUtf8) expect(accepted).toBe(false);
    expect(refusal(bytes)).toBe(accepted ? null : "SOURCE_HTML_CHARSET_UNDECLARED");
  }, 30_000);
});

describe("structure: container boundaries come from the tree, so implied end tags follow HTML5", () => {
  const base = `Base text. ${CONTROL}`;
  it("an unclosed <li> closes at its next sibling and at its list's end", () => {
    const extract = interpretSourceVisibleHtml(page("", "<ul><li>One<li>Two</ul><div>After</div>")).extract.toString("utf8");
    expect(extract).toBe(base + " \u001eO:li\u001f One \u001eC:li\u001f \u001eO:li\u001f Two \u001eC:li\u001f \u001eO:div\u001f After \u001eC:div\u001f");
  });
  it("an unclosed <div> inside an <li> closes with the list item", () => {
    const extract = interpretSourceVisibleHtml(page("", "<ul><li><div>A<li>B</ul>")).extract.toString("utf8");
    expect(extract).toBe(base + " \u001eO:li\u001f \u001eO:div\u001f A \u001eC:div\u001f \u001eC:li\u001f \u001eO:li\u001f B \u001eC:li\u001f");
  });
  it("embedded documents are marked and never read; a hidden embed is neither", () => {
    const extract = interpretSourceVisibleHtml(page("", `<iframe>${UNRENDERED}</iframe><object><p>${UNRENDERED}</p></object><embed><iframe hidden></iframe>`)).extract.toString("utf8");
    expect(extract).toBe(base + " \u001eU:iframe\u001f \u001eU:object\u001f \u001eU:embed\u001f");
  });
  it("entities decode as the specification defines, and text joins at element boundaries", () => {
    expect(text(page("", "<p>A&amp;B &reg; &#x2019; &#128512; Pay<b>Pal</b></p>"))).toBe(base + " A&B ® ’ \u{1F600} Pay Pal");
  });
});

describe("H1: reserved structure characters refuse after decoding, wherever they occur", () => {
  it.each([
    ["a hex reference forging a container close", "<div>OnePay CashRewards Card &#x1e;C:div&#x1f; OnePay Walmart Spend Card</div>"],
    ["a decimal reference forging a catalog-scope open", "<div>&#30;O:catalog-scope&#31; x</div>"],
    ["a literal character", "<p>\u001e</p>"],
    ["hidden text", "<p hidden>&#x1f;</p>"],
    ["script text", "<script>var a = '\u001e';</script>"],
    ["template contents", "<template><p>&#x1e;</p></template>"],
  ])("%s", (_label, body) => {
    expect(refusal(page("", body))).toBe("SOURCE_HTML_RESERVED_CHARACTER");
  });
  it("in the title", () => {
    expect(refusal(Buffer.from(page("", "").toString().replace("<title>T</title>", "<title>T&#x1e;</title>"))))
      .toBe("SOURCE_HTML_RESERVED_CHARACTER");
  });
});

describe("H2: the disclosure rule, exactly", () => {
  const panel = (button, target, extra = "") => page("", `${button}<div id="p" ${target}>${RENDERED}</div>${extra}`);
  const reads = (bytes) => text(bytes).includes(RENDERED);
  const control = `<button aria-expanded="false" aria-controls="p">FAQ</button>`;
  it("reads a panel hidden by `hidden` or inline display:none, controlled by an enabled button", () => {
    expect(reads(panel(control, "hidden"))).toBe(true);
    expect(reads(panel(control, `style="display:none"`))).toBe(true);
    expect(reads(panel(`<button aria-expanded="TRUE" aria-controls=" x  p ">FAQ</button>`, "hidden"))).toBe(true);
    expect(interpretSourceVisibleHtml(panel(control, "hidden")).report).toMatchObject({ disclosed: 1, disclosedIds: ["p"] });
  });
  it.each([
    ["a duplicate target id (the second panel is never revealed, nor is the first)", panel(control, "hidden", `<div id="p" hidden>${RENDERED}</div>`)],
    ["hidden + aria-hidden", panel(control, `hidden aria-hidden="true"`)],
    ["hidden + inert", panel(control, "hidden inert")],
    ["hidden + inline visibility:hidden", panel(control, `hidden style="visibility:hidden"`)],
    ["inline visibility:hidden alone", panel(control, `style="visibility:hidden"`)],
    ["inline content-visibility:hidden", panel(control, `style="content-visibility:hidden"`)],
    ["hidden=until-found", panel(control, `hidden="until-found"`)],
    ["a disabled button", panel(`<button disabled aria-expanded="false" aria-controls="p">FAQ</button>`, "hidden")],
    ["a button in a disabled fieldset", panel(`<fieldset disabled><button aria-expanded="false" aria-controls="p">FAQ</button></fieldset>`, "hidden")],
    ["aria-expanded=\"banana\"", panel(`<button aria-expanded="banana" aria-controls="p">FAQ</button>`, "hidden")],
    ["no aria-expanded", panel(`<button aria-controls="p">FAQ</button>`, "hidden")],
    ["a button inside a template", panel(`<template><button aria-expanded="false" aria-controls="p">FAQ</button></template>`, "hidden")],
    ["a button inside noscript", panel(`<noscript><button aria-expanded="false" aria-controls="p">FAQ</button></noscript>`, "hidden")],
    ["a button inside svg", panel(`<svg><foreignObject><button aria-expanded="false" aria-controls="p"></button></foreignObject></svg>`, "hidden")],
    ["an input type=button", panel(`<input type="button" aria-expanded="false" aria-controls="p">`, "hidden")],
    ["a hidden button", panel(`<div hidden><button aria-expanded="false" aria-controls="p">FAQ</button></div>`, "hidden")],
    ["a panel whose id is also carried inside template contents is still unique in the tree", null],
  ])("does not read the panel with %s", (label, bytes) => {
    if (bytes === null) {
      // Template contents are not in the document tree: the id stays unique, so the panel is read.
      expect(reads(panel(control, "hidden", `<template><div id="p"></div></template>`))).toBe(true);
      return;
    }
    const code = refusal(bytes);
    expect(code, label).toBe(null);
    expect(reads(bytes), label).toBe(false);
  });
  const chain = (levels) => {
    let markup = `<button aria-expanded="false" aria-controls="p1">L0</button>`;
    let close = "";
    for (let level = 1; level <= levels; level += 1) {
      markup += `<div id="p${level}" hidden>level ${level} ${level < levels ? `<button aria-expanded="false" aria-controls="p${level + 1}">L${level}</button>` : RENDERED}`;
      close += "</div>";
    }
    return page("", markup + close);
  };
  it("a chain of 7 nested disclosures converges and is read; a chain of 8 does not converge and refuses", () => {
    expect(text(chain(7))).toContain(RENDERED);
    expect(interpretSourceVisibleHtml(chain(7)).report.disclosed).toBe(7);
    expect(refusal(chain(8))).toBe("SOURCE_HTML_DISCLOSURE_UNBOUNDED");
    expect(refusal(chain(12))).toBe("SOURCE_HTML_DISCLOSURE_UNBOUNDED");
  });
});

describe("M1: the title and census come from the document tree, never template contents", () => {
  it("a stale title inside a template is ignored", () => {
    const bytes = Buffer.from(`<!doctype html><html><head><meta charset="utf-8"><template><title>Old Card Title</title><meta charset="windows-1252"></template><title>New Card Title</title></head><body><p>x</p></body></html>`);
    const result = interpretSourceVisibleHtml(bytes);
    expect(result.title).toBe("New Card Title");
    expect(result.titleElementCount).toBe(1);
  });
  it("the document title is the first title element; a <title/> spoof is a second title element", () => {
    const result = interpretSourceVisibleHtml(page("<title/>Spoof</title>", "<h1>Head<span>ing</span></h1><h1 hidden>Hidden</h1>"));
    expect(result.title).toBe("T");
    expect(result.titleElementCount).toBe(2);
    expect(result.h1).toEqual(["Head ing"]);
  });
});

describe("M3: inline style is read only where a browser would decide the same way", () => {
  it.each([
    ["an escape", `<div style="disp\\61 lay:none">x</div>`],
    ["a comment", `<div style="display:/**/none">x</div>`],
    ["a later declaration overriding display:none", `<div style="display:none;display:block">${RENDERED}</div>`],
    ["visibility:visible under a hidden parent", `<div style="visibility:hidden"><p style="visibility:visible">${RENDERED}</p></div>`],
    ["non-ASCII whitespace (NBSP)", `<div style="display:\u00a0none">${RENDERED}</div>`],
    ["a custom property carrying a hiding property", `<div style="--x:display:none">${RENDERED}</div>`],
    ["var() feeding display", `<div style="display:var(--x)">${RENDERED}</div>`],
    ["quotes near a hiding property", `<div style="font-family:'a;display:none'">${RENDERED}</div>`],
  ])("refuses %s", (_label, body) => {
    expect(refusal(page("", body))).toBe("SOURCE_HTML_STYLE_UNINTERPRETABLE");
  });
  it.each([
    ["<body hidden>", "<body hidden>"],
    ["<body style=display:none>", `<body style="display:none">`],
  ])("refuses a hidden root: %s", (_label, open) => {
    expect(refusal(Buffer.from(page("", `<p>${RENDERED}</p>`).toString().replace("<body>", open)))).toBe("SOURCE_HTML_ROOT_HIDDEN");
  });
  it("refuses <html hidden>", () => {
    expect(refusal(Buffer.from(page("", "").toString().replace("<html>", "<html hidden>")))).toBe("SOURCE_HTML_ROOT_HIDDEN");
  });
});

describe("M4: depth is bounded, iteratively, and a nesting bomb is refused quickly", () => {
  const nested = (depth) => page("", "<div>".repeat(depth) + "deep" + "</div>".repeat(depth));
  it("reads a page at the bound and refuses one past it", () => {
    // html = 1, body = 2: 510 nested divs reach depth 512.
    expect(text(nested(510))).toContain("deep");
    expect(refusal(nested(511))).toBe("SOURCE_HTML_DEPTH_EXCEEDED");
  });
  it("a 1 MB nesting bomb is refused within a second", () => {
    const bomb = page("", "<div>".repeat(200_000));
    const started = performance.now();
    expect(refusal(bomb)).toBe("SOURCE_HTML_DEPTH_EXCEEDED");
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("H4: the competition views hold every text node that is ever text", () => {
  const RIVAL = "OnePay Walmart Spend Card";
  it.each([
    ["hidden", `<div hidden>${RIVAL}</div>`],
    ["display:none", `<div style="display:none">${RIVAL}</div>`],
    ["a hidden tab panel", `<div role="tabpanel" hidden>${RIVAL}</div>`],
    ["a closed dialog", `<dialog>${RIVAL}</dialog>`],
    ["declarative shadow text", `<div><template shadowrootmode="open"><p>${RIVAL}</p></template></div>`],
    ["an unassigned light child", `<div><template shadowrootmode="open"><slot name="x"></slot></template><p>${RIVAL}</p></div>`],
    ["SVG text inside a hidden element", `<div hidden><svg><text>${RIVAL}</text></svg></div>`],
    ["object fallback", `<object><p>${RIVAL}</p></object>`],
    ["declarative shadow text under a hidden host", `<div hidden><div><template shadowrootmode="open"><p>${RIVAL}</p></template></div></div>`],
  ])("a rival in %s is not read but competes", (_label, body) => {
    const result = interpretSourceVisibleHtml(page("", body));
    expect(strip(result.extract.toString("utf8"))).not.toContain(RIVAL);
    expect(strip(result.competition.superset)).toContain(RIVAL);
    expect(strip(result.competition.supersetJoined)).toContain(RIVAL);
  });
  it.each([
    ["<wbr>", "OnePay Walmart Sp<wbr>end Card", "OnePay Walmart Spend Card"],
    ["an empty comment inside a word", "One<!-- -->Pay Walmart Spend Card", "OnePay Walmart Spend Card"],
    ["an inline element inside a word", "One<b>Pay</b> Walmart Spend Card", "OnePay Walmart Spend Card"],
  ])("a rival split by %s is whole in the block-joined views", (_label, markup, whole) => {
    const result = interpretSourceVisibleHtml(page("", `<p>${markup}</p>`));
    expect(strip(result.extract.toString("utf8"))).not.toContain(whole);
    expect(strip(result.competition.readJoined)).toContain(whole);
    expect(strip(result.competition.supersetJoined)).toContain(whole);
  });
  it("block boundaries still separate words in the joined views", () => {
    const result = interpretSourceVisibleHtml(page("", "<p>Card</p><p>Benefits</p><div>A</div><div>B</div>"));
    expect(strip(result.competition.readJoined)).toContain("Card Benefits");
    expect(strip(result.competition.readJoined)).toContain("A B");
  });
  it("script, style, noscript and inert template text is in no view", () => {
    const result = interpretSourceVisibleHtml(page("", `<script>"${RIVAL}"</script><style>/*${RIVAL}*/</style><noscript>${RIVAL}</noscript><template>${RIVAL}</template><iframe>${RIVAL}</iframe>`));
    for (const view of [result.extract.toString("utf8"), ...Object.values(result.competition)]) expect(view).not.toContain(RIVAL);
  });
  it("all four views carry the same container token sequence", () => {
    const result = interpretSourceVisibleHtml(page("", `<div><section hidden><div>x</div></section><li>y</li></div><div><template shadowrootmode="open"><div>s</div></template></div>`));
    const tokens = (view) => view.match(STRUCTURE_MARKERS).join("");
    const expected = tokens(result.extract.toString("utf8"));
    for (const view of Object.values(result.competition)) expect(tokens(view)).toBe(expected);
  });
});

describe("L1 and other refusals: pages whose rendering cannot be decided from markup", () => {
  it.each([
    ["not UTF-8", Buffer.concat([page("", "<p>x</p>"), Buffer.from([0xff])]), "SOURCE_HTML_NOT_UTF8"],
    ["a NUL", page("", "<p>\u0000</p>"), "SOURCE_HTML_NUL"],
    ["non-ASCII text with no UTF-8 declaration", Buffer.from("<!doctype html><html><head><title>T</title></head><body><p>3% · Card®</p></body></html>"), "SOURCE_HTML_CHARSET_UNDECLARED"],
    ["a declaration only past the 1024-byte prescan", Buffer.from(`<!doctype html><html><head><title>T</title><!-- ${"x".repeat(1100)} --><meta charset="utf-8"></head><body><p>Card®</p></body></html>`), "SOURCE_HTML_CHARSET_UNDECLARED"],
    ["a declaration only inside a comment", Buffer.from(`<!doctype html><html><head><!-- <meta charset="utf-8"> --><title>T</title></head><body><p>Card®</p></body></html>`), "SOURCE_HTML_CHARSET_UNDECLARED"],
    ["a non-UTF-8 charset declaration", page('<meta charset="windows-1252">', ""), "SOURCE_HTML_CHARSET_UNSUPPORTED"],
    ["a content-type charset declaration", page('<meta http-equiv="Content-Type" content="text/html; charset=ISO-8859-1">', ""), "SOURCE_HTML_CHARSET_UNSUPPORTED"],
    ["a meta refresh", page('<meta http-equiv="refresh" content="0; url=https://example.invalid/">', ""), "SOURCE_HTML_META_REFRESH"],
    ["rendered SVG text", page("", "<svg><text>3%</text></svg>"), "SOURCE_HTML_SVG_TEXT_UNSUPPORTED"],
    ["a frameset document (no body)", Buffer.from("<!doctype html><html><head><meta charset=\"utf-8\"><title>T</title></head><frameset><frame src=\"a.html\"></frameset></html>"), "SOURCE_HTML_NO_BODY"],
  ])("refuses %s", (_label, bytes, code) => {
    expect(refusal(bytes)).toBe(code);
  });
  it("accepts a byte-order mark as the declaration, and pure ASCII (read the same under any fallback) without one", () => {
    expect(refusal(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("<!doctype html><html><head><title>T</title></head><body><p>Card®</p></body></html>")]))).toBe(null);
    expect(refusal(Buffer.from("<!doctype html><html><head><title>T</title></head><body><p>Card</p></body></html>"))).toBe(null);
  });
});

describe("M6: the parser is exactly the pinned closure, hashed before it is loaded", () => {
  it("the installed parse5/entities bytes are the pinned closure, and jsdom resolves the same parse5", () => {
    const pinned = JSON.parse(fs.readFileSync("scripts/runtime-patches/source-visible-html.closure.json", "utf8"));
    const installed = sourceVisibleHtmlParserClosure("node_modules");
    expect(installed.closureSha256).toBe(SOURCE_VISIBLE_HTML_PARSER.closureSha256);
    expect(installed.files).toEqual(pinned.files);
    // The frozen v6 evaluator parses through jsdom, which must load these same parse5 bytes.
    const jsdomParse5 = execFileSync(process.execPath, ["-e",
      "process.stdout.write(require.resolve('parse5', { paths: [require.resolve('jsdom')] }))"], { encoding: "utf8" });
    expect(fs.realpathSync(jsdomParse5)).toBe(fs.realpathSync("node_modules/parse5/dist/index.js"));
    const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8")).packages;
    for (const entry of pinned.packages) {
      expect(lock["node_modules/" + entry.name]).toMatchObject({ version: entry.version, integrity: entry.integrity });
    }
  });

  // A disposable runtime layout: <outer>/node_modules holds a good copy (so resolution could walk
  // up to it), <outer>/rt/node_modules is the runtime's own, and the interpreter is <outer>/rt/lib.
  const layout = ({ runtimeCopy, drift }) => {
    const outer = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "svh-closure-")));
    for (const name of ["parse5", "entities"]) fs.cpSync(path.join("node_modules", name), path.join(outer, "node_modules", name), { recursive: true });
    fs.mkdirSync(path.join(outer, "rt", "lib"), { recursive: true });
    fs.mkdirSync(path.join(outer, "rt", "node_modules"));
    if (runtimeCopy) {
      for (const name of ["parse5", "entities"]) fs.cpSync(path.join("node_modules", name), path.join(outer, "rt", "node_modules", name), { recursive: true });
    }
    if (drift) {
      // One appended statement: a sentinel that shows whether parse5 was ever evaluated.
      fs.appendFileSync(path.join(outer, "rt", "node_modules", "parse5", "dist", "index.js"), "\nglobalThis.PARSE5_EVALUATED = true;\n");
    }
    fs.copyFileSync("scripts/runtime-patches/source-visible-html.mjs", path.join(outer, "rt", "lib", "source-visible-html.mjs"));
    return outer;
  };
  const load = (outer) => {
    const script = `import(${JSON.stringify(path.join(outer, "rt", "lib", "source-visible-html.mjs"))})
      .then(() => console.log(JSON.stringify({ loaded: true, evaluated: globalThis.PARSE5_EVALUATED === true })),
        (error) => console.log(JSON.stringify({ code: error.code, evaluated: globalThis.PARSE5_EVALUATED === true })));`;
    return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" }));
  };
  it("loads from the runtime's own copy", () => {
    const outer = layout({ runtimeCopy: true, drift: false });
    try { expect(load(outer)).toEqual({ loaded: true, evaluated: false }); } finally { fs.rmSync(outer, { recursive: true, force: true }); }
  });
  it("refuses when the runtime's copy is missing, rather than resolving an ancestor's", () => {
    const outer = layout({ runtimeCopy: false, drift: false });
    try { expect(load(outer)).toEqual({ code: "SOURCE_HTML_PARSER_CLOSURE_INVALID", evaluated: false }); } finally { fs.rmSync(outer, { recursive: true, force: true }); }
  });
  it("refuses one drifted file before parse5 is evaluated", () => {
    const outer = layout({ runtimeCopy: true, drift: true });
    try { expect(load(outer)).toEqual({ code: "SOURCE_HTML_PARSER_CLOSURE_INVALID", evaluated: false }); } finally { fs.rmSync(outer, { recursive: true, force: true }); }
  });
});
