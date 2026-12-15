import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

const main = fileURLToPath(new URL("./main.ts", import.meta.url));

/** pier-server as a person runs it, with no database to reach: what these cases do happens before it is asked for. */
async function pierServer(...args: string[]): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  const env = { PATH: process.env.PATH ?? "" };
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [main, ...args], { env });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

// Each case starts node on main.ts, which loads the whole server before it looks at its arguments: about a
// second each on CI, more under load, so the cases run side by side and get longer than the default 5 s.
const STARTS_NODE = { timeout: 60_000 };

describe("pier-server's command line", () => {
  it("prints how the commands go for --help, on any command, without a database", STARTS_NODE, async () => {
    const cases = [["--help"], ["bootstrap", "--help"], ["bootstrap", "-h"], ["password", "--help"], ["agent", "create", "x", "--help"]];
    const runs = await Promise.all(cases.map((args) => pierServer(...args)));
    for (const [index, ran] of runs.entries()) {
      expect(ran, cases[index]!.join(" ")).toMatchObject({ code: 0, stderr: "" });
      expect(ran.stdout).toContain("--no-agent");
    }
  });

  it("says which option it does not know, with no stack", STARTS_NODE, async () => {
    const ran = await pierServer("bootstrap", "--agnet", "kit");
    expect(ran.code).toBe(2);
    expect(ran.stderr).toMatch(/^Unknown option '--agnet'/);
    expect(ran.stderr).toContain("Usage: pier-server");
    expect(ran.stderr).not.toContain("    at ");
  });

  it("refuses --no-agent beside --agent or --runtime before it reads DATABASE_URL", STARTS_NODE, async () => {
    const runs = await Promise.all(
      [["--agent", "kit"], ["--runtime", "codex"]].map((extra) => pierServer("bootstrap", "--owner", "ada", "--no-agent", ...extra)),
    );
    for (const ran of runs) {
      expect(ran).toMatchObject({ code: 2, stderr: "--no-agent sets up no agent: leave out --agent and --runtime, or --no-agent.\n" });
    }
  });
});
