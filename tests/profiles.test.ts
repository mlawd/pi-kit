import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  findProfile,
  loadProfilesFromDirectory,
  loadPiKitConfig,
  mergeProfiles,
  resolveAgentConfig,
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
  writeFileSync(join(dir, "valid.md"), "---\nname: wayfinder\ndescription: Explore code\ntools: read, grep\nthinking: medium\n---\nSystem prompt\n");
  writeFileSync(join(dir, "invalid.md"), "not frontmatter");
  writeFileSync(join(dir, "ignored.txt"), "ignored");

  assert.deepEqual(loadProfilesFromDirectory(dir, parseFrontmatter), [{
    name: "wayfinder",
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

  assert.deepEqual(bundled.map((item) => item.name), ["warden", "wayfinder"]);
  assert.ok(bundled.every((item) => item.model === undefined));
});

test("machine-local profiles replace bundled profiles by frontmatter name", () => {
  const bundled = [profile("wayfinder"), profile("worker")];
  const localWayfinder = { ...profile("wayfinder"), systemPrompt: "local prompt" };
  const merged = mergeProfiles(bundled, [localWayfinder, profile("custom")]);

  assert.equal(findProfile(merged, "wayfinder").systemPrompt, "local prompt");
  assert.deepEqual(merged.map((item) => item.name), ["custom", "wayfinder", "worker"]);
  assert.throws(() => findProfile(merged, "missing"), /Available profiles: custom:/);
});

test("loads missing and valid machine-local pi-kit configuration", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-kit-config-"));
  const path = join(dir, "pi-kit.json");
  assert.deepEqual(loadPiKitConfig(path), {});

  writeFileSync(path, JSON.stringify({
    main: { model: "provider/main", thinking: "high" },
    agents: { wayfinder: { model: "provider/fast", thinking: "medium" } },
  }));
  assert.deepEqual(loadPiKitConfig(path), {
    main: { model: "provider/main", thinking: "high" },
    agents: { wayfinder: { model: "provider/fast", thinking: "medium" } },
  });
});

test("rejects malformed machine-local pi-kit configuration", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-kit-config-invalid-"));
  const path = join(dir, "pi-kit.json");

  writeFileSync(path, "{");
  assert.throws(() => loadPiKitConfig(path), /Could not parse pi-kit config/);

  writeFileSync(path, JSON.stringify({ agents: { wayfinder: { model: "" } } }));
  assert.throws(() => loadPiKitConfig(path), /must be a non-empty string/);

  writeFileSync(path, JSON.stringify({ agents: { wayfinder: { thinking: "invalid" } } }));
  assert.throws(() => loadPiKitConfig(path), /Thinking level.*must be one of/);

  writeFileSync(path, JSON.stringify({ main: { thinking: "invalid" } }));
  assert.throws(() => loadPiKitConfig(path), /Thinking level for main.*must be one of/);
});

test("resolves configured agent settings before profile frontmatter", () => {
  const legacy = { ...profile("wayfinder", "provider/legacy"), thinking: "medium" as const };
  assert.deepEqual(resolveAgentConfig(legacy, {
    agents: { wayfinder: { model: "provider/configured", thinking: "high" } },
  }), { model: "provider/configured", thinking: "high" });
  assert.deepEqual(resolveAgentConfig(legacy, {
    agents: { wayfinder: { thinking: "low" } },
  }), { model: "provider/legacy", thinking: "low" });
  assert.deepEqual(resolveAgentConfig(legacy, {}), { model: "provider/legacy", thinking: "medium" });
  assert.deepEqual(resolveAgentConfig(profile("wayfinder"), {}), { model: undefined, thinking: undefined });
});
