import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { OrchestrationV2ThreadSpace } from "@t3tools/contracts/orchestrationV2";

import { threadSpaceOf } from "../../threadSpace";
import type { SidebarThreadSummary } from "../../types";
import {
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
  type ThreadStatusPill,
} from "../Sidebar.logic";

// Statuses that wait on the user, most urgent first. Working and connecting
// threads do not: they need nobody until they finish.
const WAITING_ON_USER: ReadonlyArray<ThreadStatusPill["label"]> = [
  "Pending Approval",
  "Awaiting Input",
  "Plan Ready",
  "Completed",
];

export interface SpaceAttention {
  readonly count: number;
  /** The most urgent waiting status, for the badge colour. */
  readonly status: ThreadStatusPill | null;
}

/** Threads in `space` that wait on the user, ignoring parked (settled or snoozed) ones. */
export function resolveSpaceAttention(input: {
  readonly threads: readonly SidebarThreadSummary[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly space: OrchestrationV2ThreadSpace;
  readonly localLastVisitedAtByKey: Readonly<Record<string, string>>;
  readonly now: string;
}): SpaceAttention {
  let count = 0;
  let mostUrgent: ThreadStatusPill | null = null;
  for (const thread of filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  })) {
    if (threadSpaceOf(thread) !== input.space) continue;
    if (thread.settledOverride === "settled") continue;
    if (effectiveSnoozed(thread, { now: input.now })) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const lastVisitedAt = resolveThreadLastVisitedAt(
      thread.lastVisitedAt,
      input.localLastVisitedAtByKey[key],
    );
    const status = resolveThreadStatusPill({ thread: { ...thread, lastVisitedAt } });
    const urgency = status === null ? -1 : WAITING_ON_USER.indexOf(status.label);
    if (urgency === -1) continue;
    count += 1;
    if (mostUrgent === null || urgency < WAITING_ON_USER.indexOf(mostUrgent.label)) {
      mostUrgent = status;
    }
  }
  return { count, status: mostUrgent };
}
