import { and, eq, sql } from "drizzle-orm";
import { dailyUsage, db, sqlite } from "@/db";
import type { Modality, ProviderId } from "./types";

export type DailyUnitType = "requests" | "neurons" | "seconds" | "tokens";

export interface DailyCapConfig {
  cap: number;
  unitType: DailyUnitType;
  label: string;
}

export const ADMIN_DAILY_CAPS: Partial<
  Record<`${ProviderId}:${Modality}`, DailyCapConfig>
> = {
  "gemini:text": {
    cap: 1500,
    unitType: "requests",
    label: "Google AI Studio (Gemini)",
  },
  "groq:text": {
    cap: 1000,
    unitType: "requests",
    label: "Groq",
  },
  "openrouter:text": {
    cap: 200,
    unitType: "requests",
    label: "OpenRouter (:free)",
  },
  "cloudflare:image": {
    cap: 10000,
    unitType: "neurons",
    label: "Cloudflare Workers AI",
  },
  "hf-zerogpu:image": {
    cap: 300,
    unitType: "seconds",
    label: "HF ZeroGPU Image",
  },
  "pollinations:image": {
    cap: 500,
    unitType: "requests",
    label: "Pollinations",
  },
  "hf-zerogpu:video": {
    cap: 300,
    unitType: "seconds",
    label: "HF ZeroGPU Video",
  },
};

export function getUtcDateString(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(date = new Date()): string {
  const next = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
  );
  return next.toISOString();
}

export function makeDailyUsageId(
  usageDate: string,
  provider: ProviderId,
  modality: Modality
): string {
  return `${usageDate}:${provider}:${modality}`;
}

export function isAdminProviderConfigured(provider: ProviderId): boolean {
  switch (provider) {
    case "gemini":
      return Boolean(process.env.GEMINI_API_KEY?.trim());
    case "groq":
      return Boolean(process.env.GROQ_API_KEY?.trim());
    case "openrouter":
      return Boolean(process.env.OPENROUTER_API_KEY?.trim());
    case "cloudflare":
      return Boolean(
        process.env.CLOUDFLARE_API_TOKEN?.trim() &&
          process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
      );
    case "hf-zerogpu":
      // HF public Spaces can also operate anonymously or with HF_TOKEN,
      // and video/image spaces are always eligible unless explicitly disabled.
      return true;
    case "pollinations":
      return true;
    case "fal":
    case "replicate":
    case "openai":
      // BYOK-only extensions
      return false;
  }
}

export function getTodayProviderUsage(
  provider: ProviderId,
  modality: Modality,
  usageDate = getUtcDateString()
) {
  const id = makeDailyUsageId(usageDate, provider, modality);
  return (
    db.select().from(dailyUsage).where(eq(dailyUsage.id, id)).get() ?? null
  );
}

export function isProviderDailyCapExhausted(
  provider: ProviderId,
  modality: Modality,
  usageDate = getUtcDateString()
): boolean {
  const capConfig = ADMIN_DAILY_CAPS[`${provider}:${modality}`];
  if (!capConfig) return false;

  if (provider === "hf-zerogpu") {
    const rows = db
      .select({ unitsUsed: dailyUsage.unitsUsed })
      .from(dailyUsage)
      .where(
        and(
          eq(dailyUsage.usageDate, usageDate),
          eq(dailyUsage.provider, "hf-zerogpu")
        )
      )
      .all();
    const totalSeconds = rows.reduce((sum, r) => sum + r.unitsUsed, 0);
    return totalSeconds >= capConfig.cap;
  }

  const row = getTodayProviderUsage(provider, modality, usageDate);
  if (!row) return false;

  const consumed =
    capConfig.unitType === "requests" ? row.requestCount : row.unitsUsed;
  return consumed >= capConfig.cap;
}

/**
 * Records Admin Pool consumption in SQLite daily_usage.
 * Must NEVER be called for BYOK requests.
 */
export function recordProviderUsage(params: {
  provider: ProviderId;
  modality: Modality;
  unitsUsed: number;
  unitType: DailyUnitType;
  usageDate?: string;
}): void {
  const usageDate = params.usageDate ?? getUtcDateString();
  const id = makeDailyUsageId(usageDate, params.provider, params.modality);
  const now = Date.now();
  const safeUnits =
    Number.isFinite(params.unitsUsed) && params.unitsUsed > 0
      ? params.unitsUsed
      : 0;

  const upsert = sqlite.transaction(() => {
    db.insert(dailyUsage)
      .values({
        id,
        usageDate,
        provider: params.provider,
        modality: params.modality,
        requestCount: 1,
        unitsUsed: safeUnits,
        unitType: params.unitType,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: dailyUsage.id,
        set: {
          requestCount: sql`${dailyUsage.requestCount} + 1`,
          unitsUsed: sql`${dailyUsage.unitsUsed} + ${safeUnits}`,
          lastErrorAt: null,
          lastErrorCode: null,
          updatedAt: now,
        },
      })
      .run();
  });
  upsert();
}

/**
 * Records an Admin Pool provider failure/failover event in daily_usage.
 * Must NEVER be called for BYOK requests.
 */
export function recordProviderError(params: {
  provider: ProviderId;
  modality: Modality;
  errorCode: string;
  usageDate?: string;
}): void {
  const usageDate = params.usageDate ?? getUtcDateString();
  const id = makeDailyUsageId(usageDate, params.provider, params.modality);
  const capConfig = ADMIN_DAILY_CAPS[`${params.provider}:${params.modality}`];
  const unitType: DailyUnitType = capConfig?.unitType ?? "requests";
  const now = Date.now();

  const upsert = sqlite.transaction(() => {
    db.insert(dailyUsage)
      .values({
        id,
        usageDate,
        provider: params.provider,
        modality: params.modality,
        requestCount: 0,
        unitsUsed: 0,
        unitType,
        lastErrorAt: now,
        lastErrorCode: params.errorCode,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: dailyUsage.id,
        set: {
          lastErrorAt: now,
          lastErrorCode: params.errorCode,
          updatedAt: now,
        },
      })
      .run();
  });
  upsert();
}

export type ModalityHealth = "ready" | "fallback" | "exhausted";

export interface ProviderQuotaEntry {
  provider: ProviderId;
  label: string;
  configured: boolean;
  requestCount: number;
  used: number;
  cap: number;
  remaining: number;
  unitType: DailyUnitType;
  exhausted: boolean;
  lastErrorAt: number | null;
  lastErrorCode: string | null;
}

export interface ModalityHudSummary {
  status: ModalityHealth;
  activeProvider: ProviderId | null;
  primaryProvider: ProviderId;
  providers: ProviderQuotaEntry[];
}

export interface QuotaHudSnapshot {
  usageDate: string;
  resetAt: string;
  modalities: {
    text: ModalityHudSummary;
    image: ModalityHudSummary;
    video: ModalityHudSummary;
  };
  recentFailovers: Array<{
    provider: ProviderId;
    modality: Modality;
    errorCode: string;
    at: number;
  }>;
}

const MODALITY_CHAINS: Record<Modality, ProviderId[]> = {
  text: ["gemini", "groq", "openrouter"],
  image: ["cloudflare", "hf-zerogpu", "pollinations"],
  video: ["hf-zerogpu"],
};

const RECENT_ERROR_WINDOW_MS = 15 * 60 * 1000;
const RECENT_DEGRADED_ERROR_CODES = new Set([
  "401",
  "403",
  "AUTH",
  "429",
  "502",
  "503",
  "504",
  "TIMEOUT",
  "DAILY_CAP",
]);

export function getQuotaHudSnapshot(nowDate = new Date()): QuotaHudSnapshot {
  const usageDate = getUtcDateString(nowDate);
  const resetAt = getNextUtcMidnightIso(nowDate);
  const nowMs = nowDate.getTime();

  const rows = db
    .select()
    .from(dailyUsage)
    .where(eq(dailyUsage.usageDate, usageDate))
    .all();

  const rowMap = new Map(rows.map((r) => [`${r.provider}:${r.modality}`, r]));
  const hfTotalSeconds = rows
    .filter((r) => r.provider === "hf-zerogpu")
    .reduce((sum, r) => sum + r.unitsUsed, 0);

  function buildModalitySummary(modality: Modality): ModalityHudSummary {
    const chain = MODALITY_CHAINS[modality];
    const primaryProvider = chain[0];

    const providers: ProviderQuotaEntry[] = chain.map((provider) => {
      const capConfig = ADMIN_DAILY_CAPS[`${provider}:${modality}`] ?? {
        cap: 1000,
        unitType: "requests" as DailyUnitType,
        label: provider,
      };
      const row = rowMap.get(`${provider}:${modality}`);
      const configured = isAdminProviderConfigured(provider);

      const used =
        provider === "hf-zerogpu"
          ? Math.round(hfTotalSeconds * 10) / 10
          : capConfig.unitType === "requests"
            ? (row?.requestCount ?? 0)
            : Math.round((row?.unitsUsed ?? 0) * 10) / 10;

      const remaining = Math.max(0, Math.round((capConfig.cap - used) * 10) / 10);
      const exhausted = !configured || remaining <= 0;

      return {
        provider,
        label: capConfig.label,
        configured,
        requestCount: row?.requestCount ?? 0,
        used,
        cap: capConfig.cap,
        remaining,
        unitType: capConfig.unitType,
        exhausted,
        lastErrorAt: row?.lastErrorAt ?? null,
        lastErrorCode: row?.lastErrorCode ?? null,
      };
    });

    const firstHealthy = providers.find(
      (p) =>
        p.configured &&
        !p.exhausted &&
        !(
          p.lastErrorAt &&
          nowMs - p.lastErrorAt < RECENT_ERROR_WINDOW_MS &&
          p.lastErrorCode &&
          RECENT_DEGRADED_ERROR_CODES.has(p.lastErrorCode)
        )
    );

    const degradedAvailable = firstHealthy
      ? null
      : providers.find((p) => p.configured && !p.exhausted) ?? null;

    let status: ModalityHealth = "exhausted";
    let activeProvider: ProviderId | null = null;
    if (firstHealthy) {
      activeProvider = firstHealthy.provider;
      status =
        firstHealthy.provider === primaryProvider ? "ready" : "fallback";
    } else if (degradedAvailable) {
      activeProvider = degradedAvailable.provider;
      status = "fallback";
    }

    return {
      status,
      activeProvider,
      primaryProvider,
      providers,
    };
  }

  const recentFailovers = rows
    .filter((r) => r.lastErrorAt && r.lastErrorCode)
    .sort((a, b) => (b.lastErrorAt ?? 0) - (a.lastErrorAt ?? 0))
    .slice(0, 10)
    .map((r) => ({
      provider: r.provider as ProviderId,
      modality: r.modality,
      errorCode: r.lastErrorCode!,
      at: r.lastErrorAt!,
    }));

  return {
    usageDate,
    resetAt,
    modalities: {
      text: buildModalitySummary("text"),
      image: buildModalitySummary("image"),
      video: buildModalitySummary("video"),
    },
    recentFailovers,
  };
}

/**
 * Returns a sanitized public snapshot containing only static supported-stack
 * metadata (no live usage, env key presence, exhaustion flags, or failovers).
 */
export function getPublicQuotaHudSnapshot(
  nowDate = new Date()
): QuotaHudSnapshot {
  const usageDate = getUtcDateString(nowDate);
  const resetAt = getNextUtcMidnightIso(nowDate);

  function buildPublicModalitySummary(modality: Modality): ModalityHudSummary {
    const chain = MODALITY_CHAINS[modality];
    const primaryProvider = chain[0];

    const providers: ProviderQuotaEntry[] = chain.map((provider) => {
      const capConfig = ADMIN_DAILY_CAPS[`${provider}:${modality}`] ?? {
        cap: 1000,
        unitType: "requests" as DailyUnitType,
        label: provider,
      };
      return {
        provider,
        label: capConfig.label,
        configured: true,
        requestCount: 0,
        used: 0,
        cap: capConfig.cap,
        remaining: capConfig.cap,
        unitType: capConfig.unitType,
        exhausted: false,
        lastErrorAt: null,
        lastErrorCode: null,
      };
    });

    return {
      status: "ready",
      activeProvider: primaryProvider,
      primaryProvider,
      providers,
    };
  }

  return {
    usageDate,
    resetAt,
    modalities: {
      text: buildPublicModalitySummary("text"),
      image: buildPublicModalitySummary("image"),
      video: buildPublicModalitySummary("video"),
    },
    recentFailovers: [],
  };
}
