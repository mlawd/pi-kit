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

export interface AgentConfig {
  model?: string;
  thinking?: ThinkingLevel;
}

export interface PiKitConfig {
  main?: AgentConfig;
  agents?: Record<string, AgentConfig>;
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

export function loadPiKitConfig(path: string): PiKitConfig {
  if (!existsSync(path)) return {};

  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not parse pi-kit config at ${path}: ${message}`);
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Pi-kit config at ${path} must be a JSON object`);
  }

  const raw = value as Record<string, unknown>;
  const parseAgentConfig = (name: string, configValue: unknown): AgentConfig => {
    if (!configValue || typeof configValue !== "object" || Array.isArray(configValue)) {
      throw new Error(`Configuration for ${name} in ${path} must be an object`);
    }
    const config = configValue as Record<string, unknown>;
    const model = optionalString(config.model);
    if (config.model !== undefined && !model) {
      throw new Error(`Model for ${name} in ${path} must be a non-empty string`);
    }
    const thinking = optionalString(config.thinking) as ThinkingLevel | undefined;
    if (config.thinking !== undefined && (!thinking || !THINKING_LEVELS.has(thinking))) {
      throw new Error(`Thinking level for ${name} in ${path} must be one of: ${[...THINKING_LEVELS].join(", ")}`);
    }
    return { model, thinking };
  };

  const main = raw.main === undefined ? undefined : parseAgentConfig("main", raw.main);
  if (raw.agents === undefined) return main ? { main } : {};
  if (!raw.agents || typeof raw.agents !== "object" || Array.isArray(raw.agents)) {
    throw new Error(`agents in ${path} must be an object of agent names to configuration objects`);
  }

  const agents: Record<string, AgentConfig> = {};
  for (const [agentName, agentValue] of Object.entries(raw.agents as Record<string, unknown>)) {
    agents[agentName] = parseAgentConfig(`agent ${JSON.stringify(agentName)}`, agentValue);
  }

  return { main, agents };
}

export function resolveAgentConfig(profile: AgentProfile, config: PiKitConfig): AgentConfig {
  const agent = config.agents?.[profile.name];
  return {
    model: agent?.model ?? profile.model,
    thinking: agent?.thinking ?? profile.thinking,
  };
}
