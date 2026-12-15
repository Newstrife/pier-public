import { HANDLE_PATTERN, isReservedHandle, reservedHandleRefusal } from "@pier/shared/protocol";

import { generateToken, hashToken, issueActorToken } from "./auth/tokens.ts";
import type { DbTx } from "./db/client.ts";
import { actors, conversationMembers, conversations, runners } from "./db/schema.ts";
import { InvalidRequestError } from "./errors.ts";

export interface BootstrapOptions {
  readonly ownerHandle: string;
  readonly agentHandle: string;
  /** The runtime the first agent uses, such as `claude` or `codex`. */
  readonly agentRuntime: string;
}

/** What a fresh installation consists of. The tokens exist nowhere else: only their hashes are stored. */
export interface BootstrapResult {
  readonly owner: { readonly handle: string; readonly token: string };
  readonly agent: { readonly handle: string; readonly runtime: string };
  readonly runner: { readonly name: string; readonly token: string };
  readonly channel: { readonly name: string };
}

export class AlreadyBootstrappedError extends Error {
  override readonly name = "AlreadyBootstrappedError";

  constructor() {
    super("This database already has actors. Bootstrap runs once, on an empty database.");
  }
}

/** What `bootstrap --no-agent` sets up: the owner and `#general`, with no computer yet. */
export interface OwnerOnlyResult {
  readonly owner: { readonly handle: string; readonly token: string };
  readonly channel: { readonly name: string };
}

const GENERAL = "general";

function checkHandle(handle: string): void {
  if (!HANDLE_PATTERN.test(handle)) {
    throw new InvalidRequestError(
      `"${handle}" is not a valid handle. Use 1 to 32 lower-case letters, digits, "-" or "_", starting with a letter or digit.`,
    );
  }
  if (isReservedHandle(handle)) throw new InvalidRequestError(reservedHandleRefusal(handle));
}

/** The owner and `#general` with the owner in it, in an empty database; refused when it has anyone already. */
async function ownerAndChannel(tx: DbTx, ownerHandle: string): Promise<{ readonly ownerId: string; readonly channelId: string }> {
  const [existing] = await tx.select({ id: actors.id }).from(actors).limit(1);
  if (existing !== undefined) throw new AlreadyBootstrappedError();
  const [owner] = await tx
    .insert(actors)
    .values({ kind: "human", handle: ownerHandle, displayName: ownerHandle, role: "owner" })
    .returning({ id: actors.id });
  if (owner === undefined) throw new Error("Creating the owner returned no row");
  const [channel] = await tx
    .insert(conversations)
    .values({ kind: "channel", name: GENERAL })
    .returning({ id: conversations.id });
  if (channel === undefined) throw new Error("Creating the channel returned no row");
  await tx.insert(conversationMembers).values({ conversationId: channel.id, actorId: owner.id, role: "admin" });
  return { ownerId: owner.id, channelId: channel.id };
}


/**
 * Sets up an empty database for one person, who then adds computers and agents in the web page: the owner, and
 * `#general` with them in it.
 */
export async function bootstrapOwner(tx: DbTx, ownerHandle: string): Promise<OwnerOnlyResult> {
  checkHandle(ownerHandle);
  const { ownerId } = await ownerAndChannel(tx, ownerHandle);
  return { owner: { handle: ownerHandle, token: await issueActorToken(tx, ownerId) }, channel: { name: GENERAL } };
}

/**
 * Sets up an empty database for one person: the owner, the runner on their
 * machine, a first agent on that runner, and `#general` with both in it.
 */
export async function bootstrapWorkspace(tx: DbTx, options: BootstrapOptions): Promise<BootstrapResult> {
  for (const handle of [options.ownerHandle, options.agentHandle]) checkHandle(handle);
  if (options.ownerHandle === options.agentHandle) {
    throw new InvalidRequestError("The owner and the agent need different handles.");
  }
  const { ownerId, channelId } = await ownerAndChannel(tx, options.ownerHandle);

  const runnerName = "local";
  const runnerToken = generateToken("pier_rnr");
  const [runner] = await tx
    .insert(runners)
    .values({ name: runnerName, kind: "local_daemon", tokenHash: hashToken(runnerToken), ownerActorId: ownerId })
    .returning({ id: runners.id });
  if (runner === undefined) throw new Error("Creating the runner returned no row");

  const [agent] = await tx
    .insert(actors)
    .values({
      kind: "agent",
      handle: options.agentHandle,
      displayName: options.agentHandle,
      defaultRunnerId: runner.id,
      runtime: options.agentRuntime,
    })
    .returning({ id: actors.id });
  if (agent === undefined) throw new Error("Creating the agent returned no row");
  await tx.insert(conversationMembers).values({ conversationId: channelId, actorId: agent.id });

  return {
    owner: { handle: options.ownerHandle, token: await issueActorToken(tx, ownerId) },
    agent: { handle: options.agentHandle, runtime: options.agentRuntime },
    runner: { name: runnerName, token: runnerToken },
    channel: { name: GENERAL },
  };
}
