import { NextResponse } from "next/server";
import { apiErrorResponse, getRequestAuthContext } from "@/lib/auth";
import { handleProviderRouteError } from "@/lib/providers/http";
import { sanitizeSecrets } from "@/lib/providers/redact";
import {
  MediaInputError,
  resolveImageInput,
} from "@/lib/providers/media-input";
import { routeTextGenerate } from "@/lib/providers/router";
import {
  parseGenerationFlags,
  type GenerationFlags,
} from "@/lib/providers/types";

type EnhanceCommand = "imagine" | "video" | "animate" | null;

interface EnhanceRequestBody {
  prompt?: string;
  command?: EnhanceCommand;
  flags?: GenerationFlags;
  sourceAssetId?: string | null;
  sourceUploadToken?: string | null;
  sourceImageBase64?: string | null;
  sourceImageMimeType?: string | null;
  preferredProvider?: string | null;
}

function buildEnhancerSystemInstruction(
  command: EnhanceCommand,
  hasImage: boolean
): string {
  const commonRules =
    "Return ONLY the enhanced prompt text as a single clean paragraph. Do NOT include quotes, markdown headings, labels, explanations, or CLI flags like --ar, --style, or --steps.";

  if (command === "animate") {
    return hasImage
      ? `You are an expert AI video motion prompt engineer for image-to-video generation. Inspect the attached source image carefully and expand the user's motion idea into vivid camera movement, subject motion, atmospheric physics (wind, lighting shifts, particles), and temporal pacing that faithfully preserve the source frame's subjects and composition. ${commonRules}`
      : `You are an expert AI video motion prompt engineer for image-to-video generation. Expand the user's motion idea into concrete camera choreography, subject animation, and ambient environmental motion. ${commonRules}`;
  }

  if (command === "video") {
    return `You are an expert AI text-to-video prompt engineer. Expand the user's idea into a cohesive cinematic scene with clear subject action, camera movement, lighting, atmosphere, and temporal flow. ${commonRules}`;
  }

  if (command === "imagine") {
    return `You are an expert AI image prompt engineer. Expand the user's idea with rich visual details: composition, subject textures, lighting, color palette, lens/camera perspective, and mood while staying faithful to the core subject. ${commonRules}`;
  }

  return `You are a prompt clarity specialist. Rewrite the user's prompt so it is clear, specific, and well-structured while preserving exact user intent. ${commonRules}`;
}

function buildEnhancerUserPrompt(
  prompt: string,
  command: EnhanceCommand,
  flags?: GenerationFlags
): string {
  const contextParts: string[] = [];
  if (command) contextParts.push(`Command: /${command}`);
  if (flags?.ar) contextParts.push(`Target aspect ratio: ${flags.ar}`);
  if (flags?.style && flags.style !== "none") {
    contextParts.push(`Requested style preset: ${flags.style}`);
  }
  if (flags?.steps) contextParts.push(`Quality steps: ${flags.steps}`);

  const header =
    contextParts.length > 0 ? `${contextParts.join(" | ")}\n` : "";

  return `${header}Original user prompt: ${prompt || "Subtle natural camera and subject motion"}`;
}

function cleanEnhancedText(raw: string): string {
  return raw
    .trim()
    .replace(/^```[\w]*\n?/i, "")
    .replace(/\n?```$/i, "")
    .replace(/^["']|["']$/g, "")
    .trim();
}

export async function POST(request: Request) {
  const auth = await getRequestAuthContext(request);
  if (auth.mode === "showcase") {
    return apiErrorResponse(
      "UNAUTHORIZED",
      "Sign in as Admin or supply Browser BYOK keys to use Prompt Enhancer.",
      401
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid JSON request body.", 400);
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return apiErrorResponse("VALIDATION_ERROR", "Expected a JSON object.", 400);
  }

  const body = rawBody as EnhanceRequestBody;
  const originalPrompt =
    typeof body.prompt === "string" ? body.prompt.trim() : "";
  const command: EnhanceCommand =
    body.command === "imagine" ||
    body.command === "video" ||
    body.command === "animate"
      ? body.command
      : null;

  const parsedFlags = parseGenerationFlags(body.flags);
  if (!parsedFlags.ok) {
    return apiErrorResponse("VALIDATION_ERROR", parsedFlags.message, 400);
  }
  const flags = parsedFlags.flags;

  const sourceUploadToken =
    body.sourceUploadToken ?? request.headers.get("x-byok-upload-token");

  let imageInput;
  try {
    imageInput = await resolveImageInput({
      auth,
      sourceAssetId: body.sourceAssetId,
      sourceUploadToken,
      sourceImageBase64: body.sourceImageBase64,
      sourceImageMimeType: body.sourceImageMimeType,
    });
  } catch (err) {
    if (err instanceof MediaInputError) {
      return apiErrorResponse(err.code, err.message, err.status);
    }
    console.error(
      "Failed to resolve attached image:",
      sanitizeSecrets(err instanceof Error ? err.message : String(err), [
        auth.byok?.apiKey,
        auth.byok?.accountId,
      ])
    );
    return apiErrorResponse(
      "PROVIDER_ERROR",
      "Unable to process the attached image.",
      500
    );
  }

  if (!originalPrompt && !imageInput) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Provide a draft prompt or attach an image to enhance.",
      400
    );
  }

  try {
    const result = await routeTextGenerate({
      auth,
      request: {
        messages: [
          {
            role: "user",
            content: buildEnhancerUserPrompt(
              originalPrompt,
              command,
              flags
            ),
          },
        ],
        systemInstruction: buildEnhancerSystemInstruction(
          command,
          Boolean(imageInput)
        ),
        image: imageInput,
        temperature: 0.7,
        maxOutputTokens: 400,
        signal: request.signal,
      },
      preferredProvider: body.preferredProvider,
    });

    const enhancedPrompt = cleanEnhancedText(result.text) || originalPrompt;

    return NextResponse.json(
      {
        originalPrompt,
        enhancedPrompt,
        provider: result.provider,
        model: result.model,
        fallbackReason: result.fallbackReason,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return handleProviderRouteError(error, [
      auth.byok?.apiKey,
      auth.byok?.accountId,
    ]);
  }
}
