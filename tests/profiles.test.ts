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

test("loads missing and valid machine-local pi-kit configuration", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-kit-config-"));
  const path = join(dir, "pi-kit.json");
  assert.deepEqual(loadPiKitConfig(path), {});

  writeFileSync(path, JSON.stringify({
    main: { model: "provider/main", thinking: "high" },
    agents: { explorer: { model: "provider/fast", thinking: "medium" } },
  }));
  assert.deepEqual(loadPiKitConfig(path), {
    main: { model: "provider/main", thinking: "high" },
    agents: { explorer: { model: "provider/fast", thinking: "medium" } },
  });
});

test("rejects malformed machine-local pi-kit configuration", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-kit-config-invalid-"));
  const path = join(dir, "pi-kit.json");

  writeFileSync(path, "{");
  assert.throws(() => loadPiKitConfig(path), /Could not parse pi-kit config/);

  writeFileSync(path, JSON.stringify({ agents: { explorer: { model: "" } } }));
  assert.throws(() => loadPiKitConfig(path), /must be a non-empty string/);

  writeFileSync(path, JSON.stringify({ agents: { explorer: { thinking: "invalid" } } }));
  assert.throws(() => loadPiKitConfig(path), /Thinking level.*must be one of/);

  writeFileSync(path, JSON.stringify({ main: { thinking: "invalid" } }));
  assert.throws(() => loadPiKitConfig(path), /Thinking level for main.*must be one of/);
});

test("resolves configured agent settings before profile frontmatter", () => {
  const legacy = { ...profile("explorer", "provider/legacy"), thinking: "medium" as const };
  assert.deepEqual(resolveAgentConfig(legacy, {
    agents: { explorer: { model: "provider/configured", thinking: "high" } },
  }), { model: "provider/configured", thinking: "high" });
  assert.deepEqual(resolveAgentConfig(legacy, {
    agents: { explorer: { thinking: "low" } },
  }), { model: "provider/legacy", thinking: "low" });
  assert.deepEqual(resolveAgentConfig(legacy, {}), { model: "provider/legacy", thinking: "medium" });
  assert.deepEqual(resolveAgentConfig(profile("explorer"), {}), { model: undefined, thinking: undefined });
});
