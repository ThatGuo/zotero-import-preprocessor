"use strict";

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr"
]);

function decodeEntities(value) {
  return String(value || "")
    .replace(/&nbsp;/gi, "\u00a0")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(parseInt(decimal, 10)));
}

class TextNode {
  constructor(value, ownerDocument) {
    this.nodeType = 3;
    this.value = decodeEntities(value);
    this.ownerDocument = ownerDocument;
    this.parentElement = null;
  }

  get textContent() {
    return this.value;
  }
}

class Element {
  constructor(tagName, attributes, ownerDocument) {
    this.nodeType = 1;
    this.tagName = String(tagName || "").toUpperCase();
    this.localName = this.tagName.toLowerCase();
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.children = [];
    this.parentElement = null;
    this.clicked = false;
    this.scrollTop = 0;
    this.scrollHeight = 0;

    for (const [name, value] of Object.entries(attributes || {})) {
      this.attributes.set(name.toLowerCase(), value);
    }
  }

  appendChild(node) {
    node.parentElement = this;
    this.children.push(node);
  }

  get textContent() {
    return this.children.map(child => child.textContent).join("");
  }

  get innerText() {
    return this.textContent;
  }

  get className() {
    return this.getAttribute("class") || "";
  }

  get href() {
    const href = this.getAttribute("href") || "";
    if (!href) return "";
    try {
      return new URL(href, this.ownerDocument.location.href).href;
    } catch (_) {
      return href;
    }
  }

  get disabled() {
    return this.attributes.has("disabled");
  }

  get isConnected() {
    return Boolean(this.ownerDocument);
  }

  getAttribute(name) {
    const key = String(name || "").toLowerCase();
    return this.attributes.has(key) ? this.attributes.get(key) : null;
  }

  setAttribute(name, value) {
    this.attributes.set(String(name).toLowerCase(), String(value));
  }

  querySelectorAll(selector) {
    return selectAll(this, selector);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  getClientRects() {
    const style = (this.getAttribute("style") || "").toLowerCase();
    if (
      this.attributes.has("hidden")
      || /display\s*:\s*none/.test(style)
      || /visibility\s*:\s*hidden/.test(style)
    ) {
      return [];
    }
    return [{}];
  }

  getBoundingClientRect() {
    return this.getClientRects().length
      ? { width: 100, height: 20 }
      : { width: 0, height: 0 };
  }

  scrollIntoView() {}

  click() {
    this.clicked = true;
  }
}

class Document {
  constructor(url) {
    this.nodeType = 9;
    this.children = [];
    this.location = new URL(url || "https://example.test/");
    this.documentElement = null;
    this.body = null;
    this.scrollingElement = null;
    this.defaultView = {
      innerHeight: 800,
      getComputedStyle(element) {
        const style = (element.getAttribute("style") || "").toLowerCase();
        return {
          display: /display\s*:\s*none/.test(style) ? "none" : "block",
          visibility: /visibility\s*:\s*hidden/.test(style) ? "hidden" : "visible"
        };
      },
      scrollTo: ({ top }) => {
        if (this.scrollingElement) this.scrollingElement.scrollTop = Number(top) || 0;
      }
    };
  }

  appendChild(node) {
    node.parentElement = null;
    this.children.push(node);
  }

  querySelectorAll(selector) {
    return selectAll(this, selector);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  get title() {
    return this.querySelector("title")?.textContent || "";
  }
}

function descendants(node) {
  const output = [];
  const children = node.children || [];
  for (const child of children) {
    if (child.nodeType !== 1) continue;
    output.push(child);
    output.push(...descendants(child));
  }
  return output;
}

function selectorGroups(selector) {
  const groups = [];
  let buffer = "";
  let bracketDepth = 0;
  let quote = "";

  for (const character of String(selector || "")) {
    if (quote) {
      buffer += character;
      if (character === quote) quote = "";
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      buffer += character;
      continue;
    }
    if (character === "[") bracketDepth++;
    if (character === "]") bracketDepth--;
    if (character === "," && bracketDepth === 0) {
      if (buffer.trim()) groups.push(buffer.trim());
      buffer = "";
      continue;
    }
    buffer += character;
  }
  if (buffer.trim()) groups.push(buffer.trim());
  return groups;
}

function selectorParts(selector) {
  const parts = [];
  let buffer = "";
  let bracketDepth = 0;
  let quote = "";
  let pendingCombinator = null;

  const flush = () => {
    const simple = buffer.trim();
    if (simple) {
      parts.push({
        simple,
        combinator: parts.length ? (pendingCombinator || " ") : null
      });
      buffer = "";
      pendingCombinator = null;
    }
  };

  for (const character of selector.trim()) {
    if (quote) {
      buffer += character;
      if (character === quote) quote = "";
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      buffer += character;
      continue;
    }
    if (character === "[") bracketDepth++;
    if (character === "]") bracketDepth--;
    if (bracketDepth === 0 && character === ">") {
      flush();
      pendingCombinator = ">";
      continue;
    }
    if (bracketDepth === 0 && /\s/.test(character)) {
      flush();
      if (pendingCombinator !== ">") pendingCombinator = " ";
      continue;
    }
    buffer += character;
  }
  flush();
  return parts;
}

function matchAttribute(element, expression) {
  const match = expression.match(
    /^\[\s*([^\s~*=\]]+)\s*(?:(~|\*)?=\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))\s*(i)?\s*)?\]$/i
  );
  if (!match) return false;
  const [, name, operator = "", doubleQuoted, singleQuoted, bare, insensitive] = match;
  const actual = element.getAttribute(name);
  if (actual === null) return false;
  if (doubleQuoted === undefined && singleQuoted === undefined && bare === undefined) return true;
  let left = String(actual);
  let right = String(doubleQuoted ?? singleQuoted ?? bare ?? "");
  if (insensitive) {
    left = left.toLowerCase();
    right = right.toLowerCase();
  }
  if (operator === "*") return left.includes(right);
  if (operator === "~") return left.split(/\s+/).includes(right);
  return left === right;
}

function matchesSimple(element, simple, scope) {
  let remainder = simple;
  if (remainder.includes(":scope")) {
    if (element !== scope) return false;
    remainder = remainder.replace(/:scope/g, "");
  }

  const attributes = remainder.match(/\[[^\]]+\]/g) || [];
  for (const expression of attributes) {
    if (!matchAttribute(element, expression)) return false;
  }
  remainder = remainder.replace(/\[[^\]]+\]/g, "");

  const idMatches = [...remainder.matchAll(/#([\w-]+)/g)].map(match => match[1]);
  if (idMatches.some(id => element.getAttribute("id") !== id)) return false;

  const classMatches = [...remainder.matchAll(/\.([\w-]+)/g)].map(match => match[1]);
  const classes = new Set((element.className || "").split(/\s+/).filter(Boolean));
  if (classMatches.some(className => !classes.has(className))) return false;

  remainder = remainder.replace(/#[\w-]+/g, "").replace(/\.[\w-]+/g, "").trim();
  if (remainder && remainder !== "*" && element.localName !== remainder.toLowerCase()) return false;
  return true;
}

function selectGroup(scope, selector) {
  const parts = selectorParts(selector);
  if (!parts.length) return [];
  const first = parts[0];
  let current;

  if (first.simple.includes(":scope")) {
    current = scope.nodeType === 1 && matchesSimple(scope, first.simple, scope) ? [scope] : [];
  } else {
    current = descendants(scope).filter(element => matchesSimple(element, first.simple, scope));
  }

  for (const part of parts.slice(1)) {
    const next = [];
    for (const element of current) {
      const candidates = part.combinator === ">"
        ? element.children.filter(child => child.nodeType === 1)
        : descendants(element);
      for (const candidate of candidates) {
        if (matchesSimple(candidate, part.simple, scope)) next.push(candidate);
      }
    }
    current = [...new Set(next)];
  }

  return current;
}

function selectAll(scope, selector) {
  const output = [];
  for (const group of selectorGroups(selector)) {
    for (const element of selectGroup(scope, group)) {
      if (!output.includes(element)) output.push(element);
    }
  }
  return output;
}

function parseAttributes(source) {
  const attributes = {};
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of source.matchAll(pattern)) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attributes;
}

function parseHTML(html, url = "https://example.test/") {
  const document = new Document(url);
  const root = new Element("fixture-root", {}, document);
  document.appendChild(root);
  const stack = [root];
  const tokens = String(html || "").match(/<!--[\s\S]*?-->|<![^>]*>|<\/?[A-Za-z][^>]*>|[^<]+/g) || [];

  for (const token of tokens) {
    if (token.startsWith("<!--") || /^<!/i.test(token)) continue;
    const closing = token.match(/^<\/\s*([^\s>]+)[^>]*>/);
    if (closing) {
      const wanted = closing[1].toLowerCase();
      while (stack.length > 1) {
        const popped = stack.pop();
        if (popped.localName === wanted) break;
      }
      continue;
    }
    const opening = token.match(/^<\s*([^\s/>]+)([\s\S]*?)\/?\s*>$/);
    if (opening) {
      const tagName = opening[1].toLowerCase();
      const element = new Element(tagName, parseAttributes(opening[2]), document);
      stack[stack.length - 1].appendChild(element);
      if (!VOID_ELEMENTS.has(tagName) && !/\/\s*>$/.test(token)) stack.push(element);
      continue;
    }
    stack[stack.length - 1].appendChild(new TextNode(token, document));
  }

  document.documentElement = root.querySelector("html") || root.children.find(child => child.nodeType === 1) || root;
  document.body = document.querySelector("body") || document.documentElement;
  document.scrollingElement = document.documentElement;
  const scrollSource = document.documentElement || document.body;
  scrollSource.scrollHeight = Number(
    scrollSource.getAttribute("data-scroll-height")
    || document.body?.getAttribute("data-scroll-height")
    || 800
  );
  scrollSource.scrollTop = Number(scrollSource.getAttribute("data-scroll-top") || 0);
  document.defaultView.innerHeight = Number(
    scrollSource.getAttribute("data-viewport-height")
    || document.body?.getAttribute("data-viewport-height")
    || 800
  );
  return document;
}

class SimpleDOMParser {
  parseFromString(html) {
    return parseHTML(html);
  }
}

module.exports = {
  parseHTML,
  SimpleDOMParser
};
