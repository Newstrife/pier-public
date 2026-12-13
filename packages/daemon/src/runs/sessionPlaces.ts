/**
 * Which Task worktree each runtime session started in, kept on this machine under the session's id (T-583).
 *
 * A session keeps the directory it started in for good: several runtimes refuse to continue a session from
 * another one, and the others would load a second project's instructions on top of the first's. So a Run that
 * continues a session works where the session began, whatever the Task's labels say by now. A session with
 * no record here began in its agent's own directory, and goes on there.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** A Task's worktree: the repository's main checkout and where the worktree is. */
export interface SessionPlace {
  readonly repo_path: string;
  readonly path: string;
}

export interface SessionPlaces {
  /** Where the session began, or undefined when it began in its agent's own directory. */
  get(sessionId: string): Promise<SessionPlace | undefined>;
  /** The session works in `place`. Resolves once that is on disk. */
  set(sessionId: string, place: SessionPlace): Promise<void>;
}

const fileName = (sessionId: string): string => `${createHash("sha256").update(sessionId).digest("hex").slice(0, 40)}.json`;

export function sessionPlaces(directory: string): SessionPlaces {
  const known = new Map<string, string>();
  return {
    async get(sessionId) {
      const text = await readFile(join(directory, fileName(sessionId)), "utf8").catch(() => undefined);
      if (text === undefined) return undefined;
      try {
        const place = JSON.parse(text) as Partial<SessionPlace>;
        return typeof place.repo_path === "string" && typeof place.path === "string" ? { repo_path: place.repo_path, path: place.path } : undefined;
      } catch {
        return undefined;
      }
    },
    async set(sessionId, place) {
      const text = JSON.stringify({ repo_path: place.repo_path, path: place.path });
      if (known.get(sessionId) === text) return;
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(join(directory, fileName(sessionId)), text);
      known.set(sessionId, text);
    },
  };
}
