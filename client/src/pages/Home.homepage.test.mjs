import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const homeSource = readFileSync(new URL("./Home.tsx", import.meta.url), "utf8");
const demoSource = readFileSync(new URL("../components/StoryDemo.tsx", import.meta.url), "utf8");

// Compile only this component, in memory. No browser, build, API or media request.
const compiledDemo = ts.transpileModule(demoSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  },
}).outputText;

function loadDemo(react = React) {
  const module = { exports: {} };
  const scopedRequire = (name) => name === "react" ? react : require(name);
  new Function("require", "module", "exports", compiledDemo)(scopedRequire, module, module.exports);
  return module.exports.default;
}

// Small controlled hook harness for the real click/event callbacks. It does not
// emulate browser decoding; native playback and media delivery need integration QA.
function demoHarness(video) {
  const states = [];
  const ref = { current: video };
  let cursor = 0;
  const Demo = loadDemo({
    useRef: () => ref,
    useState: (initial) => {
      const index = cursor++;
      if (!(index in states)) states[index] = initial;
      return [states[index], (next) => { states[index] = next; }];
    },
  });
  return () => {
    cursor = 0;
    return Demo();
  };
}

function elements(node, predicate) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((child) => elements(child, predicate));
  return [
    ...(predicate(node) ? [node] : []),
    ...elements(node.props?.children, predicate),
  ];
}

const findPlay = (tree) => elements(tree, (node) => node.props?.["aria-label"] === "Watch a sample adventure")[0];
const findVideo = (tree) => elements(tree, (node) => node.type === "video")[0];
const findAlert = (tree) => elements(tree, (node) => node.props?.role === "alert")[0];

test("both homepage sources parse as TSX", () => {
  for (const [name, source] of [["Home.tsx", homeSource], ["StoryDemo.tsx", demoSource]]) {
    const parsed = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    assert.equal(parsed.parseDiagnostics.length, 0, name);
  }
});

test("public sample renders the full video, poster, native controls and default English captions", () => {
  const markup = renderToStaticMarkup(React.createElement(loadDemo()));
  assert.match(markup, /id="sample-story"/);
  assert.match(markup, /Nova and the Lost Star/);
  assert.match(markup, /Sample story · fictional character/);
  assert.match(markup, /No sign-in needed/);
  assert.match(markup, /<video[^>]*controls=""[^>]*playsInline=""[^>]*preload="none"/);
  assert.match(markup, /poster="\/media\/demo\/star-rescue-poster\.webp"/);
  assert.match(markup, /<source src="\/media\/demo\/star-rescue-v2\.mp4" type="video\/mp4"/);
  assert.match(markup, /<track kind="captions" src="\/media\/demo\/star-rescue-v2\.vtt" srcLang="en" label="English" default=""/);
  assert.match(markup, /aria-label="Watch a sample adventure"/);
  assert.doesNotMatch(markup, /autoplay/i);
  assert.doesNotMatch(demoSource, /useAuth|useEffect|trpc|fetch\(/);
});

test("play is invoked only by a click, and only actual playing hides the play badge", async () => {
  let calls = 0;
  const render = demoHarness({ error: null, play: () => { calls++; return Promise.resolve(); } });
  const tree = render();
  assert.equal(calls, 0);
  findPlay(tree).props.onClick();
  assert.equal(calls, 1, "play must run synchronously within the user gesture");
  await Promise.resolve();
  assert.ok(findPlay(render()), "a resolved play promise alone is not a fake playing state");
  findVideo(render()).props.onPlaying();
  assert.equal(findPlay(render()), undefined);
  assert.equal(findAlert(render()), undefined);
});

test("a rejected play shows fixed helpful copy and a real retry; media errors reload before retry", async () => {
  let calls = 0;
  let loads = 0;
  const video = {
    error: null,
    load: () => { loads++; video.error = null; },
    play: () => { calls++; return calls === 1 ? Promise.reject(new Error("internal failure")) : Promise.resolve(); },
  };
  const render = demoHarness(video);
  findPlay(render()).props.onClick();
  await Promise.resolve();
  assert.equal(findAlert(render()).props.children, "The sample couldn't play. Please try again, or use the video controls.");
  const retry = elements(render(), (node) => node.props?.["aria-label"] === "Retry sample adventure")[0];
  assert.ok(retry);
  video.error = { code: 4 };
  retry.props.onClick();
  assert.equal(loads, 1);
  assert.equal(calls, 2);
  findVideo(render()).props.onPlaying();
  assert.equal(findAlert(render()), undefined);
});

test("synchronous playback failure and native media error remain honest and recoverable", () => {
  const render = demoHarness({ error: null, play: () => { throw new Error("not supported"); } });
  findPlay(render()).props.onClick();
  assert.ok(findAlert(render()));
  assert.equal(findPlay(render()), undefined);
  const nativeError = demoHarness({ error: null, play: () => Promise.resolve() });
  findVideo(nativeError()).props.onError();
  assert.ok(findAlert(nativeError()));
  assert.ok(findVideo(nativeError()), "missing media must never remove the player");
});

test("hero and pricing creation remain guest /upload links; My Account retains sign-in", () => {
  const hero = homeSource.split("{/* Hero Section - Magical & Fun */}")[1].split("{/* Inline keyframe animations */}")[0];
  const pricing = homeSource.split("{/* Pricing */}")[1].split("{/* Fictional sample adventures */}")[0];
  for (const section of [hero, pricing]) {
    assert.match(section, /<Link href="\/upload">/);
    assert.match(section, /Create their adventure/);
    assert.doesNotMatch(section, /openSignIn|isAuthenticated/);
  }
  assert.match(hero, /href="#sample-story"/);
  assert.match(hero, /<StoryDemo\s*\/>/);
  assert.match(hero, /Their face\. Their name\./);
  assert.match(hero, /Their very own adventure\./);
  assert.match(hero, /\$19\.99 · Preview before you pay/);
  assert.match(hero, /Three storyteller voices/);
  assert.doesNotMatch(hero, /Your Voice|Your voice|own voice/);
  assert.doesNotMatch(hero, /100% satisfaction|src=\{LOGO_URL\}/);
  assert.match(homeSource, /onClick=\{\(\) => openSignIn\(\)\}/);
  assert.match(homeSource, /My Account/);
  assert.match(pricing, /All sales final after confirmation/);
  assert.match(homeSource, /Fredoka/);
  assert.match(homeSource, /kidzrstarz-logo_5f53c312\.png/);
});

test("homepage replaces unavailable comparisons with the labeled sample section before FAQ", () => {
  assert.match(homeSource, /import SampleAdventuresSection from "@\/components\/SampleAdventuresSection"/);
  assert.match(homeSource, /<SampleAdventuresSection\s*\/>/);
  assert.ok(homeSource.indexOf("<SampleAdventuresSection") < homeSource.indexOf("<FAQSection"));
  assert.doesNotMatch(homeSource, /TestimonialsSection|TestimonialCard/);
});

test("homepage offers the live published seasonal collection before photo upload", () => {
  const seasonalSource = readFileSync(new URL("../components/SeasonalShowcase.tsx", import.meta.url), "utf8");
  const parsed = ts.createSourceFile("SeasonalShowcase.tsx", seasonalSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.equal(parsed.parseDiagnostics.length, 0);
  assert.match(homeSource, /<SeasonalShowcase\s*\/>/);
  assert.match(seasonalSource, /trpc\.themes\.listPublic\.useQuery\(\)/);
  assert.match(seasonalSource, /encodeURIComponent\(theme\.id\)/);
  assert.doesNotMatch(seasonalSource, /THEME_TEMPLATES|listAdmin|storySetting|storyTone|createOrder/);
});
