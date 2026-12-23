import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../../src/components/student/AIChatView.tsx", import.meta.url), "utf8");
const mascot = readFileSync(new URL("../../src/components/student/ThinkBuddyMascot.tsx", import.meta.url), "utf8");

test("Buddy defaults: profile class, Subject Auto, Short answer, no Vocab tab", () => {
  assert.match(src, /useState<AnswerLength>\("brief"\)/);
  assert.match(src, /Subject: Auto/);
  assert.doesNotMatch(src, /Writing & Vocab|english_writing/);
  assert.match(src, /classTouchedRef/);
  assert.match(src, /setSelectedClass\(initialClass\)/);
  assert.doesNotMatch(src, /<option value="auto">/);
});

test("explicit brief/detail words override selector", () => {
  assert.match(src, /effectiveAnswerLength\(queryToSend, answerLength\)/);
  assert.match(src, /DETAIL_WORDS\.test\(query\)/);
  assert.match(src, /BRIEF_WORDS\.test\(query\)/);
});

test("mascot bubble text readable on white bubble in dark mode", () => {
  assert.match(mascot, /color: "#17301f"/);
});
