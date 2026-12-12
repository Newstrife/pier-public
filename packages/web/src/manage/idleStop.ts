import { MAX_IDLE_STOP_MINUTES, type RunnerDto } from "@pier/shared/protocol";

/** Empty follows this daemon, including any local override. Zero explicitly keeps idle Runs alive. */
export function parseIdleMinutes(raw: string): number | null | undefined {
  const text = raw.trim();
  if (text === "") return null;
  if (!/^\d+$/.test(text)) return undefined;
  const value = Number(text);
  return value <= MAX_IDLE_STOP_MINUTES ? value : undefined;
}

export function idleDefaultNote(runner: Pick<RunnerDto, "online" | "idle_stop_minutes" | "default_idle_stop_minutes">): string {
  if (runner.idle_stop_minutes === undefined) return "Update the server to edit this setting.";
  if (!runner.online) return "Offline. Changes apply when a compatible daemon connects.";
  const minutes = runner.default_idle_stop_minutes;
  if (minutes === undefined) return "Update the daemon to apply saved changes.";
  if (minutes === 0) return "By default, idle Runs stay open.";
  return `Defaults to ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}
