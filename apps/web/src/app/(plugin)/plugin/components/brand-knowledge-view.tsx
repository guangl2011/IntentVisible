"use client";

import Link from "next/link";
import { useCallback, useState } from "react";

import { ErrorPanel, LoadingPanel } from "../../../(dashboard)/components/panels";
import type { Dictionary } from "../../../../lib/plugin/i18n/dictionary";
import type { LoadResult } from "../../../../lib/plugin/load";
import type { BrandKnowledgeStateResponse, PluginDataSource } from "../../../../lib/plugin/types";
import { MarkdownPreview } from "./markdown-preview";
import { BlindSpotFooter, EmptyWithWhy } from "./red-lines";

/**
 * Presentational Brand Knowledge states (Deliverable 1), extracted from
 * the page so the empty / generated / uploaded / running / typed-error
 * renders are unit-testable with react-dom/server. The page owns the
 * data path and the async job polling; the view renders state. Typed
 * failures surface in the UI — a failed job shows its reason, never a
 * silent blank (Deliverable 1 red line).
 */

export interface BrandKnowledgeViewProps {
  loaded: LoadResult<{ state: BrandKnowledgeStateResponse; dataSource: PluginDataSource }> | null;
  generating: boolean;
  generateError: string | null;
  onGenerate: () => void;
  uploading: boolean;
  uploadError: string | null;
  /** Posts the upload; resolves true when the API accepted it (the view clears the paste box). */
  onUpload: (upload: { filename: string; content: string }) => Promise<boolean>;
  resetting: boolean;
  resetMessage: string | null;
  onReset: () => void;
  t: Dictionary;
}

/** The upload rules the API enforces (zod) — validated client-side too, same vocabulary. */
export const KB_UPLOAD_EXTENSIONS = [".md", ".markdown", ".txt"] as const;
export const KB_UPLOAD_MAX_BYTES = 256 * 1024;

export type KbUploadValidationError = "extension" | "tooLarge" | "empty";

/**
 * Pure client-side pre-validation mirroring the API's UploadBodySchema:
 * the same extension set, the same byte cap, never-empty content.
 * Returns null when the upload may proceed.
 */
export function validateKbUpload(filename: string, content: string): KbUploadValidationError | null {
  const extensionOk = KB_UPLOAD_EXTENSIONS.some((extension) => filename.toLowerCase().endsWith(extension));
  if (!extensionOk) {
    return "extension";
  }
  if (new TextEncoder().encode(content).length > KB_UPLOAD_MAX_BYTES) {
    return "tooLarge";
  }
  if (content.trim().length === 0) {
    return "empty";
  }
  return null;
}

function isActiveJob(status: BrandKnowledgeStateResponse["status"]): boolean {
  return status === "generating";
}

export function BrandKnowledgeView({
  loaded,
  generating,
  generateError,
  onGenerate,
  uploading,
  uploadError,
  onUpload,
  resetting,
  resetMessage,
  onReset,
  t,
}: BrandKnowledgeViewProps) {
  const st = t.brandKnowledge;
  const state = loaded?.ok ? loaded.data.state : null;
  const dataSource = loaded?.ok ? loaded.data.dataSource : null;
  const job = state?.job ?? null;
  // The typed failure: a terminal job error, shown in place — never silent.
  const jobError = job !== null && job.status === "failed" ? job.error : null;

  // Upload form state — the filename input backs the paste path (the
  // file input takes the real file's name); both post the same route.
  const [pasteContent, setPasteContent] = useState("");
  const [filename, setFilename] = useState("brand-knowledge.md");
  const [validationError, setValidationError] = useState<string | null>(null);

  const submitUpload = useCallback(() => {
    const invalid = validateKbUpload(filename, pasteContent);
    if (invalid !== null) {
      setValidationError(
        invalid === "extension" ? st.uploadErrorExtension : invalid === "tooLarge" ? st.uploadErrorTooLarge : st.uploadErrorEmpty,
      );
      return;
    }
    setValidationError(null);
    void onUpload({ filename, content: pasteContent }).then((accepted) => {
      // A rejected upload keeps the text so nothing the merchant pasted
      // is lost; an accepted upload clears the paste box.
      if (accepted) {
        setPasteContent("");
      }
    });
  }, [filename, pasteContent, onUpload, st]);

  const onFileSelected = useCallback(
    (file: File | null) => {
      if (file === null) {
        return;
      }
      setFilename(file.name);
      void file.text().then((content) => {
        const invalid = validateKbUpload(file.name, content);
        if (invalid !== null) {
          setValidationError(
            invalid === "extension"
              ? st.uploadErrorExtension
              : invalid === "tooLarge"
                ? st.uploadErrorTooLarge
                : st.uploadErrorEmpty,
          );
          return;
        }
        setValidationError(null);
        void onUpload({ filename: file.name, content });
      });
    },
    [onUpload, st],
  );

  const jobStatusLabel = (status: Exclude<BrandKnowledgeStateResponse["job"], null>["status"]): string =>
    st.jobStates[status];

  return (
    <>
      <h1>{st.title}</h1>
      <p className="muted">{st.intro}</p>

      {loaded === null ? (
        <LoadingPanel label={st.title} />
      ) : !loaded.ok ? (
        <ErrorPanel message={loaded.error.message} />
      ) : (
        <>
          {jobError !== null ? (
            <div className="card" data-testid="kb-failed">
              <div className="intent-head">
                <h3>{st.failedTitle}</h3>
              </div>
              <p className="muted">
                {st.errorByReason[jobError.reason] ?? st.errorFallback(jobError.reason, jobError.detail)}{" "}
                (<span className="mono">{jobError.reason}</span>)
              </p>
            </div>
          ) : null}

          {state !== null && isActiveJob(state.status) ? (
            <div className="card" data-testid="kb-generating">
              <div className="intent-head">
                <h3>{st.running}</h3>
              </div>
              <p className="muted">
                {st.jobLabel}:{" "}
                <span className="mono">{job !== null ? jobStatusLabel(job.status) : st.jobStates.queued}</span>
              </p>
            </div>
          ) : null}

          {state !== null && state.status === "missing" && !isActiveJob(state.status) ? (
            <EmptyWithWhy
              title={st.status.missing}
              hint={st.generateIntro}
              why={st.emptyWhy}
            >
              {generateError !== null ? <ErrorPanel message={generateError} /> : null}
              <button type="button" className="primary" data-testid="kb-generate" disabled={generating} onClick={onGenerate}>
                {generating ? st.running : st.generate}
              </button>
            </EmptyWithWhy>
          ) : null}

          {state !== null && state.status === "ready" && state.kb !== null ? (
            <>
              <div className="card" data-testid="kb-ready">
                <div className="intent-head">
                  <h3 data-testid="kb-version">{st.versionLabel(state.kb.version)}</h3>
                </div>
                <p className="muted" data-testid="kb-metadata">
                  {st.provenanceLabel}: <span className="mono" data-testid="kb-provenance">{state.kb.provenance}</span> ·{" "}
                  {st.sourceLabel}: <span className="mono">{state.kb.source}</span> · {st.charsLabel}:{" "}
                  <span className="mono">{state.kb.char_count}</span> · {st.updatedLabel}:{" "}
                  <span className="mono">{state.kb.created_at}</span> · {st.dataSourceLabel}:{" "}
                  <span className="mono" data-testid="kb-data-source">{dataSource}</span>
                </p>
                {generateError !== null ? <ErrorPanel message={generateError} /> : null}
                <button type="button" className="primary" data-testid="kb-regenerate" disabled={generating} onClick={onGenerate}>
                  {generating ? st.running : st.regenerate}
                </button>
              </div>

              <div className="card">
                <div className="intent-head">
                  <h3>{st.previewTitle}</h3>
                </div>
                <MarkdownPreview markdown={state.markdown ?? ""} />
              </div>
            </>
          ) : null}

          <div className="card">
            <div className="intent-head">
              <h3>{st.uploadTitle}</h3>
            </div>
            <p className="muted">{st.uploadIntro}</p>
            {uploadError !== null ? <ErrorPanel message={uploadError} /> : null}
            {validationError !== null ? <ErrorPanel message={validationError} /> : null}
            <p>
              <label htmlFor="kb-upload-file">{st.fileLabel}</label>
              <input
                id="kb-upload-file"
                type="file"
                accept=".md,.markdown,.txt"
                data-testid="kb-upload-file"
                disabled={uploading}
                onChange={(event) => onFileSelected(event.target.files?.[0] ?? null)}
              />
            </p>
            <p>
              <label htmlFor="kb-paste">{st.pasteLabel}</label>
              <textarea
                id="kb-paste"
                data-testid="kb-paste"
                rows={6}
                placeholder={st.pastePlaceholder}
                value={pasteContent}
                disabled={uploading}
                onChange={(event) => setPasteContent(event.target.value)}
              />
            </p>
            <p>
              <label htmlFor="kb-filename">{st.filenameLabel}</label>
              <input
                id="kb-filename"
                type="text"
                data-testid="kb-filename"
                value={filename}
                disabled={uploading}
                onChange={(event) => setFilename(event.target.value)}
              />
            </p>
            <button type="button" data-testid="kb-upload" disabled={uploading || pasteContent.trim().length === 0} onClick={submitUpload}>
              {uploading ? st.uploading : st.upload}
            </button>
          </div>

          <div className="card">
            <div className="intent-head">
              <h3>{st.chainTitle}</h3>
            </div>
            <p className="muted">{st.chainDesc}</p>
            <Link className="btn" href="/plugin/marketing-map" data-testid="kb-chain-link">
              {st.chainCta} →
            </Link>
          </div>

          <div className="card">
            <div className="intent-head">
              <h3>{st.resetTitle}</h3>
            </div>
            <p className="muted">{st.resetIntro}</p>
            {resetMessage !== null ? (
              <p className="muted" data-testid="kb-reset-message">
                {resetMessage}
              </p>
            ) : null}
            <button type="button" data-testid="kb-reset" disabled={resetting} onClick={onReset}>
              {resetting ? st.resetting : st.reset}
            </button>
          </div>
        </>
      )}

      <BlindSpotFooter items={t.blindSpots.brandKnowledge} />
    </>
  );
}
