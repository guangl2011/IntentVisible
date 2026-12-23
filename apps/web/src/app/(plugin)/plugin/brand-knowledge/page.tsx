"use client";

import { useCallback, useEffect, useState } from "react";

import { getPluginClient } from "../../../../lib/plugin/endpoint";
import { useT } from "../../../../lib/plugin/i18n/locale";
import { loadPlugin, type LoadResult } from "../../../../lib/plugin/load";
import type { BrandKnowledgeStateResponse, PluginDataSource } from "../../../../lib/plugin/types";
import { BrandKnowledgeView } from "../components/brand-knowledge-view";
import { BackLink } from "../components/back-link";
import { DemoBanner } from "../components/demo-banner";
import { usePluginPage } from "../use-plugin-page";

/**
 * Brand Knowledge (Deliverable 1) — the versioned KB surface over the
 * real plugin API: GET /v1/plugin/brand-knowledge for the current state
 * (version, provenance, data mode, character count, markdown preview),
 * POST .../generate for evidence-first site research (async job — this
 * page polls while the job runs, like the analyze surfaces), POST
 * .../upload for merchant-provided KB.md, DELETE for reset (PR #58
 * surface). Typed failures render in the view — a failed job or a
 * per-shop write conflict is never silent.
 */

interface BrandKnowledgeData {
  state: BrandKnowledgeStateResponse;
  dataSource: PluginDataSource;
}

function loadBrandKnowledge(shopId: string): Promise<LoadResult<BrandKnowledgeData>> {
  return loadPlugin(async () => {
    const read = await getPluginClient().brandKnowledge(shopId);
    // FIX-6: the brand-knowledge routes send no data_mode header, so the
    // honest served label is the data source (fixtures | live), not a
    // guessed mode.
    return { state: read.payload, dataSource: read.dataSource };
  });
}

export default function BrandKnowledgePage() {
  const t = useT();
  const loader = useCallback((shopId: string) => loadBrandKnowledge(shopId), []);
  const { binding, result, reload } = usePluginPage(loader);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);

  // Async job pattern: while the GET reports an active job, poll every
  // three seconds until it settles — running → complete/failed without a
  // manual refresh.
  useEffect(() => {
    if (result?.ok !== true || result.data.state.status !== "generating") {
      return;
    }
    const timer = setTimeout(reload, 3000);
    return () => clearTimeout(timer);
  }, [result, reload]);

  const generate = useCallback(async () => {
    if (binding === null || generating) {
      return;
    }
    setGenerating(true);
    setGenerateError(null);
    setResetMessage(null);
    try {
      await getPluginClient().generateBrandKnowledge(binding.shopId);
      reload();
    } catch (error) {
      // Typed conflicts (generation_in_progress) and failures surface in
      // place — never swallowed.
      setGenerateError(error instanceof Error && error.message.length > 0 ? error.message : t.common.errorTitle);
    } finally {
      setGenerating(false);
    }
  }, [binding, generating, reload, t]);

  const upload = useCallback(
    async (file: { filename: string; content: string }): Promise<boolean> => {
      if (binding === null || uploading) {
        return false;
      }
      setUploading(true);
      setUploadError(null);
      setResetMessage(null);
      try {
        await getPluginClient().uploadBrandKnowledge(binding.shopId, file);
        reload();
        return true;
      } catch (error) {
        setUploadError(error instanceof Error && error.message.length > 0 ? error.message : t.common.errorTitle);
        return false;
      } finally {
        setUploading(false);
      }
    },
    [binding, uploading, reload, t],
  );

  const reset = useCallback(async () => {
    if (binding === null || resetting) {
      return;
    }
    setResetting(true);
    setGenerateError(null);
    setUploadError(null);
    setResetMessage(null);
    try {
      const read = await getPluginClient().resetBrandKnowledge(binding.shopId);
      setResetMessage(t.brandKnowledge.resetDone(read.payload.versions_removed));
      reload();
    } catch (error) {
      // A 409 (job still running) is a typed conflict — surfaced, not hidden.
      setResetMessage(null);
      setUploadError(error instanceof Error && error.message.length > 0 ? error.message : t.common.errorTitle);
    } finally {
      setResetting(false);
    }
  }, [binding, resetting, reload, t]);

  return (
    <>
      <BackLink href="/plugin/library" label={t.backTo.library} />
      {result?.ok ? <DemoBanner dataSource={result.data.dataSource} /> : null}
      <BrandKnowledgeView
        loaded={result}
        generating={generating}
        generateError={generateError}
        onGenerate={() => void generate()}
        uploading={uploading}
        uploadError={uploadError}
        onUpload={(file) => upload(file)}
        resetting={resetting}
        resetMessage={resetMessage}
        onReset={() => void reset()}
        t={t}
      />
    </>
  );
}
