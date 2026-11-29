/**
 * Knowledge-file persistence over the existing evidence storage driver
 * (the url-extractor SnapshotStore seam). KB markdown rides the same
 * content-addressed seam as page snapshots, so object storage swaps in
 * as a new driver without touching the brand-knowledge pipeline.
 */

import type { Clock, PageSnapshot, SnapshotStore } from "@intentvisible/url-extractor";
import { contentHash } from "@intentvisible/url-extractor";

export interface StoredKnowledgeFile {
  storage_ref: string;
  content_hash: string;
  char_count: number;
}

export class KnowledgeFileStore {
  constructor(private readonly snapshots: SnapshotStore, private readonly clock: Clock) {}

  /**
   * Persists markdown through the snapshot driver. The KB is text, not
   * HTML — it is carried in the PageSnapshot payload field because that
   * is the driver's content field; the ref stays content-addressed.
   */
  async save(markdown: string, sourceUrl: string): Promise<StoredKnowledgeFile> {
    const snapshot: PageSnapshot = {
      url: sourceUrl,
      status: 200,
      fetched_at: this.clock.isoNow(),
      content_hash: contentHash(markdown),
      raw_html: markdown,
    };
    const stored = await this.snapshots.save(snapshot);
    return {
      storage_ref: stored.storage_ref,
      content_hash: stored.content_hash,
      char_count: markdown.length,
    };
  }

  /** Reads the markdown back for the GET surface and downstream readers. */
  async read(storageRef: string): Promise<string> {
    return this.snapshots.read(storageRef);
  }
}
