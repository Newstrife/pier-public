/**
 * An agent's description in its Edit form in Manage → Agents (T-746). The form sends it only when the owner changed
 * it from what it was when the form opened, so a description the agent or an admin agent set meanwhile is not written
 * back by a Save that only changes the model.
 */
import { AGENT_DESCRIPTION_MAX_LENGTH } from "@pier/shared/protocol";

/** As the server saves it: line breaks as `\n`, trimmed, empty as null. */
export function normalizedDescription(text: string | null): string | null {
  const trimmed = (text ?? "").replace(/\r\n?/g, "\n").trim();
  return trimmed === "" ? null : trimmed;
}

/** Characters it will be saved with, as the server counts them. */
export const descriptionLength = (text: string): number => [...(normalizedDescription(text) ?? "")].length;

/** Whether the server will refuse it for its length. */
export const descriptionTooLong = (text: string): boolean => descriptionLength(text) > AGENT_DESCRIPTION_MAX_LENGTH;

/** What a Save sends of the description: nothing when it is as the form opened with it. */
export function descriptionChange(atOpen: string | null, edited: string): { readonly description?: string | null } {
  const next = normalizedDescription(edited);
  return next === normalizedDescription(atOpen) ? {} : { description: next };
}
