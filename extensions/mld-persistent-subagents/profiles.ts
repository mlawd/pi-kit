import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface AgentProfile {
  name: string;
  description: string;
  model?: string;
  thinking?: ThinkingLevel;
  tools?: string[];
  systemPrompt: string;
  filePath: string;
}

export interface SubagentConfig {
  defaultModel?: string;
  models?: Record<string, string>;
}

export type FrontmatterParser = (content: string) => {
  frontmatter: Record<string, unknown>;
  body: string;
};

const THINKING_LEVELS = new Set<ThinkingLevel>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

function optionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

export function loadProfilesFromDirectory(
  dir: string,
  parseFrontmatter: FrontmatterParser,
): AgentProfile[] {
  if (!existsSync(dir)) return [];

  const profiles: AgentProfile[] = [];
  for (const filename of readdirSync(dir).sort()) {
    if (!filename.endsWith(".md")) continue;
    const filePath = join(dir, filename);

    try {
      const content = readFileSync(filePath, "utf8");
      const { frontmatter, body } = parseFrontmatter(content);
      const name = optionalString(frontmatter.name);
      const description = optionalString(frontmatter.description);
      if (!name || !description) continue;

      const tools = optionalString(frontmatter.tools)
        ?.split(",")
        .map((tool) => tool.trim())
        .filter(Boolean);
      const thinkingValue = optionalString(frontmatter.thinking) as ThinkingLevel | undefined;

      profiles.push({
        name,
        description,
        model: optionalString(frontmatter.model),
        thinking: thinkingValue && THINKING_LEVELS.has(thinkingValue) ? thinkingValue : undefined,
        tools: tools?.length ? tools : undefined,
        systemPrompt: body.trim(),
        filePath,
      });
    } catch {
      // Ignore unreadable or malformed profiles, matching Pi resource discovery behavior.
    }
  }
  return profiles;
}

export function mergeProfiles(
  bundledProfiles: AgentProfile[],
  localProfiles: AgentProfile[],
): AgentProfile[] {
  const byName = new Map<string, AgentProfile>();
  for (const profile of bundledProfiles) byName.set(profile.name, profile);
  for (const profile of localProfiles) byName.set(profile.name, profile);
  return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
}

export function findProfile(profiles: AgentProfile[], name: string): AgentProfile {
  const profile = profiles.find((candidate) => candidate.name === name);
  if (profile) return profile;

  const available = profiles
    .map((candidate) => `${candidate.name}: ${candidate.description}`)
    .join("; ") || "none";
  throw new Error(`Unknown subagent profile ${JSON.stringify(name)}. Available profiles: ${available}`);
}

export function loadSubagentConfig(path: string): SubagentConfig {
  if (!existsSync(path)) return {};

  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not parse subagent model config at ${path}: ${message}`);
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Subagent model config at ${path} must be a JSON object`);
  }

  const raw = value as Record<string, unknown>;
  const defaultModel = optionalString(raw.defaultModel);
  if (raw.defaultModel !== undefined && !defaultModel) {
    throw new Error(`defaultModel in ${path} must be a non-empty string`);
  }

  let models: Record<string, string> | undefined;
  if (raw.models !== undefined) {
    if (!raw.models || typeof raw.models !== "object" || Array.isArray(raw.models)) {
      throw new Error(`models in ${path} must be an object of profile names to model IDs`);
    }
    models = {};
    for (const [profileName, modelValue] of Object.entries(raw.models as Record<string, unknown>)) {
      const model = optionalString(modelValue);
      if (!model) {
        throw new Error(`Model for profile ${JSON.stringify(profileName)} in ${path} must be a non-empty string`);
      }
      models[profileName] = model;
    }
  }

  return { defaultModel, models };
}

export function resolveProfileModel(
  profile: AgentProfile,
  config: SubagentConfig,
): string | undefined {
  return config.models?.[profile.name] ?? config.defaultModel ?? profile.model;
}
