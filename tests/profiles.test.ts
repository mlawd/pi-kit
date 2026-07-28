import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  findProfile,
  loadProfilesFromDirectory,
  loadSubagentConfig,
  mergeProfiles,
  resolveProfileModel,
  type AgentProfile,
} from "../extensions/mld-persistent-subagents/profiles.ts";

function parseFrontmatter(content: string) {
  const match = content.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) throw new Error("missing frontmatter");
  const frontmatter: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const separator = line.indexOf(":");
    if (separator > 0) frontmatter[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return { frontmatter, body: match[2] };
}

function profile(name: string, model?: string): AgentProfile {
  return {
    name,
    description: `${name} description`,
    model,
    systemPrompt: `${name} prompt`,
    filePath: `/${name}.md`,
  };
}

test("loads valid profiles and ignores malformed files", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-kit-profiles-"));
  writeFileSync(join(dir, "valid.md"), "---\nname: explorer\ndescription: Explore code\ntools: read, grep\nthinking: medium\n---\nSystem prompt\n");
  writeFileSync(join(dir, "invalid.md"), "not frontmatter");
  writeFileSync(join(dir, "ignored.txt"), "ignored");

  assert.deepEqual(loadProfilesFromDirectory(dir, parseFrontmatter), [{
    name: "explorer",
    description: "Explore code",
    model: undefined,
    thinking: "medium",
    tools: ["read", "grep"],
    systemPrompt: "System prompt",
    filePath: join(dir, "valid.md"),
  }]);
});

test("bundles the standard model-agnostic profiles", () => {
  const bundledDir = fileURLToPath(new URL("../extensions/mld-persistent-subagents/agents", import.meta.url));
  const bundled = loadProfilesFromDirectory(bundledDir, parseFrontmatter);

  assert.deepEqual(bundled.map((item) => item.name), ["explorer", "reviewer", "verifier", "worker"]);
  assert.ok(bundled.every((item) => item.model === undefined));
});

test("machine-local profiles replace bundled profiles by frontmatter name", () => {
  const bundled = [profile("explorer"), profile("worker")];
  const localExplorer = { ...profile("explorer"), systemPrompt: "local prompt" };
  const merged = mergeProfiles(bundled, [localExplorer, profile("custom")]);

  assert.equal(findProfile(merged, "explorer").systemPrompt, "local prompt");
  assert.deepEqual(merged.map((item) => item.name), ["custom", "explorer", "worker"]);
  assert.throws(() => findProfile(merged, "missing"), /Available profiles: custom:/);
});

test("loads missing and valid machine-local model configuration", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-kit-config-"));
  const path = join(dir, "subagents.json");
  assert.deepEqual(loadSubagentConfig(path), {});

  writeFileSync(path, JSON.stringify({ defaultModel: "provider/default", models: { explorer: "provider/fast" } }));
  assert.deepEqual(loadSubagentConfig(path), {
    defaultModel: "provider/default",
    models: { explorer: "provider/fast" },
  });
});

test("rejects malformed machine-local model configuration", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-kit-config-invalid-"));
  const path = join(dir, "subagents.json");

  writeFileSync(path, "{");
  assert.throws(() => loadSubagentConfig(path), /Could not parse subagent model config/);

  writeFileSync(path, JSON.stringify({ models: { explorer: "" } }));
  assert.throws(() => loadSubagentConfig(path), /must be a non-empty string/);
});

test("resolves per-profile, default, legacy, then child default models", () => {
  const legacy = profile("explorer", "provider/legacy");
  assert.equal(resolveProfileModel(legacy, {
    defaultModel: "provider/default",
    models: { explorer: "provider/profile" },
  }), "provider/profile");
  assert.equal(resolveProfileModel(legacy, { defaultModel: "provider/default" }), "provider/default");
  assert.equal(resolveProfileModel(legacy, {}), "provider/legacy");
  assert.equal(resolveProfileModel(profile("explorer"), {}), undefined);
});
