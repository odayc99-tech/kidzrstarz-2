import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import "../../../scripts/offline-network-guard.cjs";

const require = createRequire(import.meta.url);
const files = {
  SampleAdventuresSection: new URL("./SampleAdventuresSection.tsx", import.meta.url),
  SampleAdventureCard: new URL("./SampleAdventureCard.tsx", import.meta.url),
  sampleAdventures: new URL("../data/sampleAdventures.ts", import.meta.url),
  Card: new URL("./ui/card.tsx", import.meta.url),
  Button: new URL("./ui/button.tsx", import.meta.url),
  utils: new URL("../lib/utils.ts", import.meta.url),
};
const sources = Object.fromEntries(Object.entries(files).map(([name, file]) => [name, readFileSync(file, "utf8")]));
const compiled = Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  },
}).outputText]));
const localImports = new Map([
  ["./SampleAdventureCard", "SampleAdventureCard"],
  ["@/data/sampleAdventures", "sampleAdventures"],
  ["@/components/ui/card", "Card"],
  ["@/components/ui/button", "Button"],
  ["@/lib/utils", "utils"],
]);
const externalImports = new Set([
  "react", "react/jsx-runtime", "lucide-react", "@radix-ui/react-slot",
  "class-variance-authority", "clsx", "tailwind-merge",
]);

// Compile the real components, data and UI wrappers only in memory. The import
// allowlist excludes auth/order clients; the existing guard blocks all network.
// No component under test, illustration, UI wrapper or icon is replaced.
function loadComponents(hookOverrides = {}) {
  const modules = new Map();
  function load(name) {
    if (modules.has(name)) return modules.get(name).exports;
    const module = { exports: {} };
    modules.set(name, module);
    const scopedRequire = (specifier) => {
      if (specifier === "react") return hookOverrides[name] ?? React;
      if (localImports.has(specifier)) return load(localImports.get(specifier));
      assert.ok(externalImports.has(specifier), `Unexpected dependency in public samples: ${specifier}`);
      return require(specifier);
    };
    new Function("require", "module", "exports", compiled[name])(scopedRequire, module, module.exports);
    return module.exports;
  }
  return {
    SampleAdventuresSection: load("SampleAdventuresSection").default,
    SampleAdventureCard: load("SampleAdventureCard").default,
    sampleAdventures: load("sampleAdventures").sampleAdventures,
  };
}

const { SampleAdventuresSection, SampleAdventureCard, sampleAdventures } = loadComponents();

// Invoke the real callbacks with controlled synchronous hooks. This exercises
// updater functions (including stale callbacks), not browser event dispatch or
// image decoding. Initial/static markup still uses the real React renderer.
function harness(componentName) {
  const states = [];
  const updates = [];
  let cursor = 0;
  const components = loadComponents({
    [componentName]: {
      ...React,
      useState(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
        return [states[index], (next) => {
          const before = states[index];
          states[index] = typeof next === "function" ? next(before) : next;
          updates.push({ kind: typeof next, before, after: states[index] });
        }];
      },
    },
  });
  return {
    ...components,
    updates,
    state: () => states[0],
    render(props = {}) {
      cursor = 0;
      return components[componentName](props);
    },
  };
}

function elements(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(child => elements(child, predicate));
  if (!tree || typeof tree !== "object" || !tree.props) return [];
  return [...(predicate(tree) ? [tree] : []), ...elements(tree.props.children, predicate)];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join("");
  if (tree === null || tree === undefined || typeof tree === "boolean") return "";
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  return text(tree.props?.children);
}
const buttonNamed = (tree, label) => elements(tree, node => node.props["aria-label"] === label)[0];
const images = tree => elements(tree, node => node.type === "img");
const links = tree => elements(tree, node => node.type === "a");
const pageCards = (controlled, tree) => elements(tree, node => node.type === controlled.SampleAdventureCard);
const pageLabel = page => `Sample adventures page ${page + 1}`;
const nextLabel = "Next sample adventures";
const previousLabel = "Previous sample adventures";
const expectedHref = adventure => `/upload?theme=${encodeURIComponent(adventure.id)}`;

function assertPage(controlled, tree, page) {
  const expected = controlled.sampleAdventures.slice(page * 3, (page + 1) * 3);
  const cards = pageCards(controlled, tree);
  assert.equal(cards.length, 3);
  assert.deepEqual(cards.map(card => card.props.adventure.id), expected.map(adventure => adventure.id));
  cards.forEach((card, index) => {
    assert.equal(card.props.adventure, expected[index], "Pass the real sample record, without fabricated testimonial props");
    assert.equal(card.key, expected[index].id);
  });
  assert.equal(buttonNamed(tree, previousLabel).props.disabled, page === 0);
  assert.equal(buttonNamed(tree, nextLabel).props.disabled, page === 1);
  for (let index = 0; index < 2; index++) {
    assert.equal(buttonNamed(tree, pageLabel(index)).props["aria-current"], page === index ? "page" : undefined);
  }
}

function assertCardChoice(tree, adventure) {
  assert.match(text(tree), /Fictional sample/);
  assert.match(text(tree), /Choose this adventure/);
  assert.ok(text(tree).includes(adventure.title));
  assert.ok(text(tree).includes(adventure.description));
  assert.equal(links(tree).length, 1);
  assert.equal(links(tree)[0].props.href, expectedHref(adventure));
  assert.equal(links(tree)[0].props["aria-label"], `Choose ${adventure.title}`);
  assert.equal(links(tree)[0].props.onClick, undefined, "Choosing a sample is a guest link, not an auth/order callback");
}

test("sample data and both real components parse as TypeScript/TSX", () => {
  for (const name of ["sampleAdventures", "SampleAdventureCard", "SampleAdventuresSection"]) {
    const kind = name === "sampleAdventures" ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
    const parsed = ts.createSourceFile(files[name].pathname, sources[name], ts.ScriptTarget.Latest, true, kind);
    assert.equal(parsed.parseDiagnostics.length, 0, name);
  }
});

test("all six real sample records point to distinct bundled files with actual RIFF/WEBP bytes", () => {
  assert.equal(sampleAdventures.length, 6);
  assert.equal(new Set(sampleAdventures.map(adventure => adventure.id)).size, 6);
  assert.equal(new Set(sampleAdventures.map(adventure => adventure.image)).size, 6);
  assert.deepEqual(sampleAdventures.map(adventure => adventure.id), [
    "dinosaur", "underwater", "fairytale", "space", "santa-sleigh", "birthday-blastoff",
  ]);
  for (const adventure of sampleAdventures) {
    assert.ok(adventure.title.trim());
    assert.ok(adventure.description.trim());
    assert.match(adventure.image, /^\/images\/themes\/[a-z0-9-]+\.webp$/);
    const bytes = readFileSync(new URL(`../../public${adventure.image}`, import.meta.url));
    assert.ok(bytes.length > 12, adventure.image);
    assert.equal(bytes.toString("ascii", 0, 4), "RIFF", adventure.image);
    assert.equal(bytes.toString("ascii", 8, 12), "WEBP", adventure.image);
    assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, `${adventure.image}: complete RIFF file`);
  }
});

test("static section labels fiction honestly, with no testimonial, review/stat claims or before/after controls", () => {
  const markup = renderToStaticMarkup(React.createElement(SampleAdventuresSection));
  assert.match(markup, /id="sample-adventures" aria-labelledby="sample-adventures-heading"/);
  assert.match(markup, /<h2[^>]*id="sample-adventures-heading"[^>]*>Imagine Their Next Adventure<\/h2>/);
  assert.match(markup, /Fictional sample adventures/);
  assert.match(markup, /fictional characters—not customer photos or before-and-after results/);
  assert.equal((markup.match(/>Fictional sample<\/span>/g) ?? []).length, 3);
  assert.doesNotMatch(markup, /testimonial|customer review|verified buyer|happy (?:customers|families)|average rating|5\.0|100%|★★★★★|<blockquote|aria-pressed=/i);
  const labels = [...markup.matchAll(/<button\b[^>]*aria-label="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(labels, [previousLabel, pageLabel(0), pageLabel(1), nextLabel]);
  assert.ok(labels.every(label => !/before|after|review|testimonial/i.test(label)));
  assert.doesNotMatch(markup, /<audio|<video|cloudfront\.net|gallery-pixar-/i);
});

test("initial page shows the first three real cards with accessible navigation and correct boundaries", () => {
  const controlled = harness("SampleAdventuresSection");
  const tree = controlled.render();
  assert.equal(controlled.state(), 0);
  assertPage(controlled, tree, 0);
  const navigation = elements(tree, node => node.type === "nav")[0];
  assert.equal(navigation.props["aria-label"], "Sample adventure pages");
  const markup = renderToStaticMarkup(tree);
  assert.match(markup, /<button[^>]*aria-label="Previous sample adventures"[^>]*disabled=""/);
  assert.doesNotMatch(markup, /<button[^>]*aria-label="Next sample adventures"[^>]*disabled=""/);
});

test("next/previous execute functional setters and stay bounded even for repeated stale callbacks", () => {
  const controlled = harness("SampleAdventuresSection");
  const initial = controlled.render();
  const previous = buttonNamed(initial, previousLabel).props.onClick;
  const next = buttonNamed(initial, nextLabel).props.onClick;
  previous(); // Deliberately invoke the disabled boundary's callback itself.
  assertPage(controlled, controlled.render(), 0);
  next();
  assertPage(controlled, controlled.render(), 1);
  next();
  next(); // Same captured callback must read current state, not stale page=0.
  assertPage(controlled, controlled.render(), 1);
  assert.equal(controlled.state(), 1);
  previous();
  assertPage(controlled, controlled.render(), 0);
  previous();
  previous();
  assert.equal(controlled.state(), 0);
  assertPage(controlled, controlled.render(), 0);
  assert.equal(controlled.updates.length, 7);
  assert.ok(controlled.updates.every(update => update.kind === "function"));
  assert.deepEqual(controlled.updates.map(update => update.after), [0, 1, 1, 1, 0, 0, 0]);
});

test("both page-dot callbacks select their real page and expose only one aria-current=page", () => {
  const controlled = harness("SampleAdventuresSection");
  const initial = controlled.render();
  const dots = [0, 1].map(page => buttonNamed(initial, pageLabel(page)));
  for (const dot of dots) {
    assert.equal(dot.type, "button");
    assert.equal(dot.props.type, "button");
    assert.equal(typeof dot.props.onClick, "function");
    assert.equal(dot.props.tabIndex, undefined);
    assert.equal(dot.props.onKeyDown, undefined);
  }
  for (const page of [1, 0, 1, 1, 0]) {
    dots[page].props.onClick();
    const tree = controlled.render();
    assertPage(controlled, tree, page);
    assert.equal(elements(tree, node => node.props["aria-current"] === "page").length, 1);
  }
});

test("every page renders its three cards in data order with matching artwork and guest theme CTA hrefs", () => {
  const controlled = harness("SampleAdventuresSection");
  const visitedIds = [];
  for (let page = 0; page < 2; page++) {
    buttonNamed(controlled.render(), pageLabel(page)).props.onClick();
    const tree = controlled.render();
    assertPage(controlled, tree, page);
    const expected = controlled.sampleAdventures.slice(page * 3, (page + 1) * 3);
    const markup = renderToStaticMarkup(tree); // Renders the real child cards and UI wrappers.
    const hrefs = [...markup.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(match => match[1]);
    const imageSources = [...markup.matchAll(/<img\b[^>]*src="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(hrefs, expected.map(expectedHref));
    assert.deepEqual(imageSources, expected.map(adventure => adventure.image));
    const cards = pageCards(controlled, tree);
    for (const [index, card] of cards.entries()) {
      const childMarkup = renderToStaticMarkup(React.createElement(card.type, card.props));
      assert.match(childMarkup, /Choose this adventure/);
      assert.match(childMarkup, /Fictional sample/);
      assert.ok(childMarkup.includes(expectedHref(expected[index])));
      visitedIds.push(card.props.adventure.id);
    }
  }
  assert.deepEqual(visitedIds, controlled.sampleAdventures.map(adventure => adventure.id));
});

test("every real card has meaningful fictional alt text and lazy, contained artwork, with no order/auth handler", () => {
  for (const adventure of sampleAdventures) {
    const controlled = harness("SampleAdventureCard");
    const tree = controlled.render({ adventure });
    assertCardChoice(tree, adventure);
    assert.equal(images(tree).length, 1);
    const image = images(tree)[0];
    assert.equal(image.props.src, adventure.image);
    assert.equal(image.props.alt, `Fictional sample illustration for ${adventure.title}`);
    assert.equal(image.props["aria-hidden"], undefined);
    assert.equal(image.props.loading, "lazy");
    assert.equal(image.props.decoding, "async");
    assert.match(image.props.className, /\bobject-contain\b/);
    assert.doesNotMatch(image.props.className, /\bobject-cover\b/);
    assert.equal(typeof image.props.onError, "function");
    assert.equal(elements(tree, node => node.type === "button").length, 0);
    assert.equal(elements(tree, node => node.type === "audio" || node.type === "video").length, 0);
  }
});

test("each real card image error terminates without src retries while keeping fiction, status and CTA", () => {
  for (const adventure of sampleAdventures) {
    const controlled = harness("SampleAdventureCard");
    const props = { adventure };
    const originalImage = images(controlled.render(props))[0];
    originalImage.props.onError();
    assert.equal(controlled.state(), adventure.image);
    for (let attempt = 0; attempt < 3; attempt++) {
      const tree = controlled.render(props);
      assert.equal(images(tree).length, 0, "Failed image must be removed, not retried with another src");
      assertCardChoice(tree, adventure);
      const status = elements(tree, node => node.props.role === "status")[0];
      assert.equal(text(status), "Artwork unavailable. You can still choose this adventure.");
      const markup = renderToStaticMarkup(tree);
      assert.doesNotMatch(markup, /<img\b/);
      assert.ok(markup.includes(expectedHref(adventure)));
      originalImage.props.onError(); // Repeated/stale errors cannot restart loading.
    }
  }
});

test("a changed image URL renders after failure; equal URLs and stale old errors do not reset the guard", () => {
  const controlled = harness("SampleAdventureCard");
  const adventure = sampleAdventures[0];
  const originalImage = images(controlled.render({ adventure }))[0];
  originalImage.props.onError();
  assert.equal(images(controlled.render({ adventure: { ...adventure } })).length, 0);
  const replacement = { ...adventure, image: sampleAdventures[1].image };
  const changed = controlled.render({ adventure: replacement });
  assertCardChoice(changed, replacement);
  assert.equal(images(changed)[0].props.src, replacement.image);
  assert.equal(images(changed)[0].key, replacement.image);
  originalImage.props.onError();
  assert.equal(images(controlled.render({ adventure: replacement }))[0].props.src, replacement.image);
  images(controlled.render({ adventure: replacement }))[0].props.onError();
  const unavailable = controlled.render({ adventure: replacement });
  assert.equal(images(unavailable).length, 0);
  assertCardChoice(unavailable, replacement);
});

test("public sample sources contain no authentication/order API calls and execute with network disabled", () => {
  for (const name of ["sampleAdventures", "SampleAdventureCard", "SampleAdventuresSection"]) {
    assert.doesNotMatch(sources[name], /useAuth|openSignIn|signIn\s*\(|trpc|createOrder|createCheckout|useMutation|fetch\s*\(|axios|XMLHttpRequest/, name);
  }
  assert.throws(() => globalThis.fetch("https://example.invalid/sample-adventures"), /Network access is disabled/);
  const markup = renderToStaticMarkup(React.createElement(SampleAdventuresSection));
  assert.match(markup, /href="\/upload\?theme=dinosaur"/);
  assert.equal((markup.match(/<a\b/g) ?? []).length, 3);
  for (const adventure of sampleAdventures) {
    const cardMarkup = renderToStaticMarkup(React.createElement(SampleAdventureCard, { adventure }));
    assert.ok(cardMarkup.includes(expectedHref(adventure)));
  }
});
