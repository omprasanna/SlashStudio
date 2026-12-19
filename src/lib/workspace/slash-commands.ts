import type {
  AspectRatio,
  ImageSteps,
  StylePreset,
  UserSettings,
} from "@/lib/settings/types";
import type { GenerationFlags } from "@/lib/providers/types";

export type SlashCommandName = "imagine" | "video" | "animate";

export interface SlashCommandMeta {
  name: SlashCommandName;
  command: `/${SlashCommandName}`;
  description: string;
  flagsHint: string;
  supportedFlags: readonly ("ar" | "style" | "steps")[];
  requiresImage: boolean;
}

export const SLASH_COMMANDS: readonly SlashCommandMeta[] = [
  {
    name: "imagine",
    command: "/imagine",
    description: "Generate image from text",
    flagsHint: "--ar  --style  --steps",
    supportedFlags: ["ar", "style", "steps"],
    requiresImage: false,
  },
  {
    name: "video",
    command: "/video",
    description: "Generate video from text",
    flagsHint: "--ar  --style",
    supportedFlags: ["ar", "style"],
    requiresImage: false,
  },
  {
    name: "animate",
    command: "/animate",
    description: "Animate an attached image",
    flagsHint: "--ar  --style",
    supportedFlags: ["ar", "style"],
    requiresImage: true,
  },
] as const;

export const VALID_ASPECT_RATIOS: readonly AspectRatio[] = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
];

export const VALID_STYLE_PRESETS: readonly StylePreset[] = [
  "none",
  "cinematic",
  "photorealistic",
  "anime",
  "illustration",
];

export const VALID_IMAGE_STEPS: readonly ImageSteps[] = [4, 8];

export interface ParsedSlashInput {
  isSlashCommand: boolean;
  command: SlashCommandName | null;
  rawInput: string;
  /** Prompt text with the leading /command and valid recognized --flags stripped. */
  prompt: string;
  /** Only flags explicitly specified by the user with valid values. */
  explicitFlags: GenerationFlags;
  /** Effective flags after merging explicit flags over Tab 2 Settings defaults. */
  effectiveFlags: GenerationFlags;
  /** Raw recognized flag tokens preserved verbatim for rebuilding enhanced prompts. */
  rawFlagTokens: string[];
  /** Non-blocking inline validation hints for malformed or unrecognized flags. */
  warnings: string[];
}

export interface AutocompleteSuggestion {
  id: string;
  kind: "command" | "flag";
  label: string;
  description: string;
  meta: string;
  insertText: string;
  /** Character index range [start, end) in the current input to replace. */
  replaceStart: number;
  replaceEnd: number;
}

const FLAG_AUTOCOMPLETE_OPTIONS: ReadonlyArray<{
  flag: "ar" | "style" | "steps";
  token: string;
  description: string;
  meta: string;
}> = [
  { flag: "ar", token: "--ar 16:9", description: "Widescreen landscape", meta: "16:9" },
  { flag: "ar", token: "--ar 1:1", description: "Square frame", meta: "1:1" },
  { flag: "ar", token: "--ar 9:16", description: "Vertical portrait", meta: "9:16" },
  { flag: "ar", token: "--ar 4:3", description: "Classic 4:3 frame", meta: "4:3" },
  {
    flag: "style",
    token: "--style cinematic",
    description: "Cinematic lighting & color",
    meta: "style",
  },
  {
    flag: "style",
    token: "--style photorealistic",
    description: "Lifelike photography",
    meta: "style",
  },
  {
    flag: "style",
    token: "--style anime",
    description: "Japanese anime aesthetic",
    meta: "style",
  },
  {
    flag: "style",
    token: "--style illustration",
    description: "Editorial illustration",
    meta: "style",
  },
  {
    flag: "style",
    token: "--style none",
    description: "No style preset",
    meta: "style",
  },
  {
    flag: "steps",
    token: "--steps 4",
    description: "Fast generation (4 steps)",
    meta: "image only",
  },
  {
    flag: "steps",
    token: "--steps 8",
    description: "Higher detail (8 steps)",
    meta: "image only",
  },
];

function isAspectRatio(value: string): value is AspectRatio {
  return (VALID_ASPECT_RATIOS as readonly string[]).includes(value);
}

function isStylePreset(value: string): value is StylePreset {
  return (VALID_STYLE_PRESETS as readonly string[]).includes(value);
}

export function parseSlashInput(
  rawInput: string,
  defaults?: Pick<UserSettings, "defaultAr" | "defaultStyle" | "defaultSteps">
): ParsedSlashInput {
  const defaultAr: AspectRatio = defaults?.defaultAr ?? "1:1";
  const defaultStyle: StylePreset = defaults?.defaultStyle ?? "none";
  const defaultSteps: ImageSteps = defaults?.defaultSteps ?? 4;

  const trimmedStart = rawInput.trimStart();
  const cmdMatch = /^\/(imagine|video|animate)(?:\s+([\s\S]*)|$)/i.exec(
    trimmedStart
  );

  if (!cmdMatch) {
    return {
      isSlashCommand: false,
      command: null,
      rawInput,
      prompt: rawInput.trim(),
      explicitFlags: {},
      effectiveFlags: {},
      rawFlagTokens: [],
      warnings: [],
    };
  }

  const command = cmdMatch[1].toLowerCase() as SlashCommandName;
  const remainder = (cmdMatch[2] ?? "").trim();

  const tokens = remainder ? remainder.split(/\s+/) : [];
  const promptTokens: string[] = [];
  const rawFlagTokens: string[] = [];
  const explicitFlags: GenerationFlags = {};
  const warnings: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    if (!token.startsWith("--") || token === "--") {
      promptTokens.push(token);
      continue;
    }

    const eqIdx = token.indexOf("=");
    const rawFlagName = (eqIdx >= 0 ? token.slice(2, eqIdx) : token.slice(2)).toLowerCase();
    let value: string | undefined;
    let consumedNext = false;

    if (eqIdx >= 0) {
      value = token.slice(eqIdx + 1);
    } else if (i + 1 < tokens.length && !tokens[i + 1].startsWith("--")) {
      value = tokens[i + 1];
      consumedNext = true;
    }

    if (rawFlagName === "ar") {
      if (!value) {
        warnings.push(
          `--ar requires a value (${VALID_ASPECT_RATIOS.join(", ")}). Using default ${defaultAr}.`
        );
      } else if (isAspectRatio(value)) {
        explicitFlags.ar = value;
        rawFlagTokens.push(`--ar ${value}`);
        if (consumedNext) i++;
      } else {
        warnings.push(
          `Invalid --ar "${value}". Supported: ${VALID_ASPECT_RATIOS.join(", ")} (falling back to ${defaultAr}).`
        );
        if (consumedNext) i++;
      }
      continue;
    }

    if (rawFlagName === "style") {
      const normalized = value?.toLowerCase();
      if (!normalized) {
        warnings.push(
          `--style requires a value (${VALID_STYLE_PRESETS.join(", ")}). Using default ${defaultStyle}.`
        );
      } else if (isStylePreset(normalized)) {
        explicitFlags.style = normalized;
        rawFlagTokens.push(`--style ${normalized}`);
        if (consumedNext) i++;
      } else {
        warnings.push(
          `Invalid --style "${value}". Supported: ${VALID_STYLE_PRESETS.join(", ")} (falling back to ${defaultStyle}).`
        );
        if (consumedNext) i++;
      }
      continue;
    }

    if (rawFlagName === "steps") {
      if (command !== "imagine") {
        warnings.push(
          `--steps applies to /imagine only and will be ignored for /${command}.`
        );
        if (consumedNext) i++;
        continue;
      }
      if (!value) {
        warnings.push(
          `--steps requires 4 or 8. Using default ${defaultSteps}.`
        );
      } else if (value === "4" || value === "8") {
        const numeric: ImageSteps = value === "8" ? 8 : 4;
        explicitFlags.steps = numeric;
        rawFlagTokens.push(`--steps ${numeric}`);
        if (consumedNext) i++;
      } else {
        warnings.push(
          `Invalid --steps "${value}". Supported: 4 or 8 (falling back to ${defaultSteps}).`
        );
        if (consumedNext) i++;
      }
      continue;
    }

    // Unknown --flag: keep as a gentle warning without erasing user text
    warnings.push(
      `Unknown flag "--${rawFlagName}". Supported flags: ${
        command === "imagine" ? "--ar, --style, --steps" : "--ar, --style"
      }.`
    );
    promptTokens.push(token);
  }

  const effectiveFlags: GenerationFlags = {
    ar: explicitFlags.ar ?? defaultAr,
    style: explicitFlags.style ?? defaultStyle,
    ...(command === "imagine"
      ? { steps: explicitFlags.steps ?? defaultSteps }
      : {}),
  };

  return {
    isSlashCommand: true,
    command,
    rawInput,
    prompt: promptTokens.join(" ").trim(),
    explicitFlags,
    effectiveFlags,
    rawFlagTokens,
    warnings,
  };
}

/**
 * Reconstructs a composer draft when accepting an Enhanced prompt so the leading
 * `/command` and any explicit CLI flags remain intact.
 */
export function rebuildDraftWithPrompt(
  originalDraft: string,
  replacementPrompt: string,
  defaults?: Pick<UserSettings, "defaultAr" | "defaultStyle" | "defaultSteps">
): string {
  const cleanPrompt = replacementPrompt.trim();
  const parsed = parseSlashInput(originalDraft, defaults);
  if (!parsed.isSlashCommand || !parsed.command) {
    return cleanPrompt;
  }

  const parts = [`/${parsed.command}`];
  if (cleanPrompt) {
    parts.push(cleanPrompt);
  }
  if (parsed.rawFlagTokens.length > 0) {
    parts.push(parsed.rawFlagTokens.join(" "));
  }
  return parts.join(" ");
}

/**
 * Computes slash-command or inline flag autocomplete suggestions for the current
 * composer input and caret position.
 */
export function getSlashAutocompleteSuggestions(
  input: string,
  caretIndex: number
): AutocompleteSuggestion[] {
  const safeCaret = Math.max(0, Math.min(caretIndex, input.length));
  const beforeCaret = input.slice(0, safeCaret);

  // Case 1: Leading slash command token (e.g. "/", "/im", "/vi")
  const leadingSlashMatch = /^(\s*)(\/[a-zA-Z]*)$/.exec(beforeCaret);
  if (leadingSlashMatch) {
    const leadingSpaces = leadingSlashMatch[1];
    const partial = leadingSlashMatch[2].toLowerCase();
    const replaceStart = leadingSpaces.length;
    // Extend replaceEnd to the end of the current word if cursor is mid-token
    let replaceEnd = safeCaret;
    while (replaceEnd < input.length && !/\s/.test(input[replaceEnd])) {
      replaceEnd++;
    }
    // Consume one trailing space if present so we don't double-space
    if (replaceEnd < input.length && input[replaceEnd] === " ") {
      replaceEnd++;
    }

    return SLASH_COMMANDS.filter((cmd) => cmd.command.startsWith(partial)).map(
      (cmd) => ({
        id: `cmd-${cmd.name}`,
        kind: "command",
        label: cmd.command,
        description: `— ${cmd.description}`,
        meta: cmd.flagsHint,
        insertText: `${cmd.command} `,
        replaceStart,
        replaceEnd,
      })
    );
  }

  // Case 2: Inline CLI flag completion after an active slash command (e.g. "/imagine fox --" or "--st")
  const parsed = parseSlashInput(input);
  if (!parsed.isSlashCommand || !parsed.command) {
    return [];
  }

  const flagMatch = /(?:^|\s)(--[a-zA-Z0-9:_-]*(?:\s+[a-zA-Z0-9:_-]*)?)$/.exec(
    beforeCaret
  );
  if (!flagMatch) {
    return [];
  }

  const matchedText = flagMatch[1];
  const replaceStart = safeCaret - matchedText.length;
  let replaceEnd = safeCaret;
  while (replaceEnd < input.length && !/\s/.test(input[replaceEnd])) {
    replaceEnd++;
  }

  const normalizedQuery = matchedText.toLowerCase().trim();
  const cmdMeta = SLASH_COMMANDS.find((c) => c.name === parsed.command);
  const allowedFlags = new Set(cmdMeta?.supportedFlags ?? ["ar", "style"]);

  return FLAG_AUTOCOMPLETE_OPTIONS.filter(
    (opt) =>
      allowedFlags.has(opt.flag) &&
      opt.token.toLowerCase().startsWith(normalizedQuery) &&
      opt.token.toLowerCase() !== normalizedQuery
  ).map((opt) => ({
    id: `flag-${opt.token}`,
    kind: "flag",
    label: opt.token,
    description: `— ${opt.description}`,
    meta: opt.meta,
    insertText: `${opt.token} `,
    replaceStart,
    replaceEnd,
  }));
}
