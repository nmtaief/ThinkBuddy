import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function loadPrepareTextForSpeech() {
  const tsModule = await import("typescript");
  const ts = tsModule.default || tsModule;
  const tsPath = path.resolve(__dirname, "../../src/hooks/useVoiceBuddy.ts");
  let rawTs = fs.readFileSync(tsPath, "utf-8");
  // Stub the React import: prepareTextForSpeech is pure, hooks are unused here.
  rawTs = rawTs.replace(
    /import\s*\{[^}]*\}\s*from\s*['"]react['"];?/,
    "const useState=()=>[], useRef=()=>({current:null}), useCallback=(f)=>f, useEffect=()=>{};"
  );
  const jsCode = ts.transpileModule(rawTs, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
  const dataUri = `data:text/javascript;base64,${Buffer.from(jsCode).toString("base64")}`;
  const mod = await import(dataUri);
  return mod.prepareTextForSpeech;
}

test("prepareTextForSpeech strips emoji so voices never read emoji names", async () => {
  const prepareTextForSpeech = await loadPrepareTextForSpeech();
  const cleaned = prepareTextForSpeech("হ্যালো বন্ধু! 😊📚✨ আজ কোন বিষয়ে সাহায্য লাগবে? 🎓");
  assert.ok(!/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(cleaned), `emoji should be stripped: ${cleaned}`);
  assert.ok(cleaned.includes("হ্যালো বন্ধু"), "Bengali text is preserved");
  assert.ok(cleaned.includes("আজ কোন বিষয়ে সাহায্য লাগবে"), "sentence body preserved");
});

test("prepareTextForSpeech keeps link text but drops URLs and markdown", async () => {
  const prepareTextForSpeech = await loadPrepareTextForSpeech();
  const cleaned = prepareTextForSpeech("**গুরুত্বপূর্ণ:** [পাঠ্যবই](https://example.com/book) দেখো https://x.y/z");
  assert.ok(cleaned.includes("গুরুত্বপূর্ণ"), "bold text kept without markers");
  assert.ok(cleaned.includes("পাঠ্যবই"), "link text kept");
  assert.ok(!cleaned.includes("https"), "URL dropped");
  assert.ok(!cleaned.includes("*"), "markdown markers dropped");
});
