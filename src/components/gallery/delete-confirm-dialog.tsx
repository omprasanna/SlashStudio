"use client";

import * as React from "react";
import { Loader2, Trash2 } from "lucide-react";
import type { WorkspaceMediaAsset } from "@/components/workspace/types";

interface DeleteConfirmDialogProps {
  asset: WorkspaceMediaAsset | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: (asset: WorkspaceMediaAsset) => Promise<void>;
}

export function DeleteConfirmDialog({
  asset,
  deleting,
  onCancel,
  onConfirm,
}: DeleteConfirmDialogProps) {
  const dialogRef = React.useRef<HTMLDialogElement | null>(null);
  const titleId = React.useId();

  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (asset) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [asset]);

  // Fallback click-outside dismissal for browsers without native `closedby="any"`
  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if ("closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && !deleting) {
        dialog.close();
      }
    };

    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, [deleting]);

  const isExpired = asset?.status === "expired";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = "";
        }
        if (!deleting) {
          onCancel();
        }
      }}
      onCancel={(e) => {
        if (deleting) {
          e.preventDefault();
        }
      }}
      {...({ closedby: deleting ? "none" : "any" } as Record<string, string>)}
      className="m-auto w-[min(92vw,420px)] overflow-hidden rounded-xl border border-border bg-panel p-0 text-foreground shadow-2xl"
    >
      {asset && (
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-destructive/40 bg-destructive/10 text-destructive">
              <Trash2 className="h-4 w-4" strokeWidth={1.5} />
            </div>
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-[15px] font-semibold text-foreground">
                {isExpired ? "Remove expired record?" : "Delete media asset?"}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {isExpired
                  ? "This removes the expired video placeholder from your Media Library history. The file was already cleared to save storage."
                  : "This permanently deletes the media file from disk and removes it from your library."}
                {asset.shareUrl ? (
                  <>
                    {" "}
                    Its shared link{" "}
                    <span className="font-mono text-foreground">{asset.shareUrl}</span>{" "}
                    will stop working immediately.
                  </>
                ) : null}
              </p>
              {asset.prompt && (
                <p className="mt-2.5 line-clamp-2 rounded border border-border bg-background px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
                  {asset.prompt}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
            <button
              type="button"
              autoFocus
              disabled={deleting}
              onClick={() => dialogRef.current?.close()}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void onConfirm(asset)}
              className="inline-flex items-center gap-1.5 rounded-md bg-destructive px-3 py-1.5 text-xs font-medium text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {deleting && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
              )}
              <span>{isExpired ? "Remove Record" : "Delete Permanently"}</span>
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
