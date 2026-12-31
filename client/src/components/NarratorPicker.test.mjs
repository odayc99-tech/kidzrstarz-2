import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("./NarratorPicker.tsx", import.meta.url), "utf8");
const choicesSource = readFileSync(new URL("../../../shared/narratorPresets.ts", import.meta.url), "utf8");
function compile(code) {
  return ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
}
function loadChoices() { const module = { exports: {} }; new Function("require", "module", "exports", compile(choicesSource))(require, module, module.exports); return module.exports; }
function loadPicker(react = React) {
  const module = { exports: {} };
  const scoped = name => name === "react" ? react : name === "@shared/narratorPresets" ? loadChoices() : require(name);
  new Function("require", "module", "exports", compile(source))(scoped, module, module.exports);
  return module.exports.NarratorPicker;
}
function find(node, predicate) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(child => find(child, predicate));
  return [...(predicate(node) ? [node] : []), ...find(node.props?.children, predicate)];
}
function harness() {
  const refs = [], states = [], effects = [];
  let refCursor = 0, stateCursor = 0, mounted = false;
  const Picker = loadPicker({
    useRef: initial => { const i = refCursor++; return refs[i] ??= { current: initial }; },
    useState: initial => { const i = stateCursor++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = value; }]; },
    useEffect: effect => { if (!mounted) effects.push(effect); },
  });
  const selected = [];
  const props = { selectedId: "playful", onChange: id => selected.push(id) };
  const render = () => { refCursor = stateCursor = 0; return Picker(props); };
  render();
  const audio = { pauses: 0, plays: 0, src: "", handlers: new Map(), preload: "", currentTime: 0, reject: false,
    pause() { this.pauses++; }, play() { this.plays++; return this.reject ? Promise.reject(new Error("blocked")) : Promise.resolve(); },
    addEventListener(event, handler) { this.handlers.set(event, handler); }, removeEventListener(event) { this.handlers.delete(event); }, removeAttribute() {}, load() {},
  };
  const original = globalThis.Audio;
  globalThis.Audio = function () { return audio; };
  const cleanups = effects.map(effect => effect());
  globalThis.Audio = original;
  mounted = true;
  return { render, audio, selected, props, cleanup: () => cleanups.forEach(cleanup => cleanup?.()) };
}
test("three public storyteller cards render accessible choice and sample buttons with no autoplay", () => {
  const markup = renderToStaticMarkup(React.createElement(loadPicker(), { selectedId: "playful", onChange() {} }));
  for (const name of ["Bubbles", "Poppy", "Daisy"]) assert.match(markup, new RegExp(name));
  assert.doesNotMatch(markup, /Beep|Luna|Friendly Robot|Cozy Narrator/);
  assert.equal((markup.match(/Hear this voice/g) ?? []).length, 3);
  assert.match(markup, /aria-label="Story narrator"/);
  assert.doesNotMatch(markup, /autoplay/i);
  assert.doesNotMatch(source, /fetch\(|trpc|text-to-speech/);
});
test("choice calls onChange with the actual approved id and does not play sound", () => {
  const h = harness();
  const choices = find(h.render(), element => element.type === "button" && !element.props["aria-label"]);
  choices[1].props.onClick();
  assert.deepEqual(h.selected, ["robot"]);
  assert.equal(h.audio.plays, 0);
  h.cleanup();
});
test("sample switching pauses the same player and the active sample can be paused", async () => {
  const h = harness();
  let samples = find(h.render(), element => element.type === "button" && element.props["aria-label"]);
  samples[0].props.onClick(); await Promise.resolve(); await Promise.resolve();
  assert.equal(h.audio.src, "/audio/narrators/bubbles-animated-v4.mp3");
  samples = find(h.render(), element => element.type === "button" && element.props["aria-label"]);
  samples[1].props.onClick(); await Promise.resolve(); await Promise.resolve();
  assert.equal(h.audio.src, "/audio/narrators/poppy-cheerful-v2.mp3");
  assert.equal(h.audio.plays, 2);
  assert.ok(h.audio.pauses >= 2);
  samples = find(h.render(), element => element.type === "button" && element.props["aria-label"]);
  assert.match(samples[1].props["aria-label"], /^Pause/);
  samples[1].props.onClick(); await Promise.resolve();
  assert.equal(h.audio.plays, 2);
  h.cleanup();
});
test("playback rejection reports an honest error and cleanup releases the single audio player", async () => {
  const h = harness(); h.audio.reject = true;
  find(h.render(), element => element.type === "button" && element.props["aria-label"])[0].props.onClick();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(find(h.render(), element => element.props?.role === "alert").length, 1);
  h.cleanup();
  assert.equal(h.audio.handlers.size, 0);
  assert.ok(h.audio.pauses >= 2);
});
