import { useAtomValue } from "@effect/atom-react";
import { getThreadLink, resolveThreadLinkRules } from "@t3tools/client-runtime/thread-links";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ThreadIssueLink } from "@t3tools/contracts/issue";
import { useMessages } from "gt-react";
import { TicketIcon } from "lucide-react";
import { serverEnvironment } from "../state/server";

import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function useThreadLink(thread: {
  title: string;
  environmentId: EnvironmentId;
  projectId: ProjectId;
  issues?: ReadonlyArray<ThreadIssueLink> | undefined;
}) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(thread.environmentId));
  const m = useMessages();
  const task = getThreadLink(thread.title, resolveThreadLinkRules(settings, thread.projectId), m);
  if (task === null) return null;
  // The linked issue's own badge already names it and opens it.
  const linked = thread.issues?.some(
    (link) => link.url === task.url || link.displayKey === task.text || link.key === task.text,
  );
  return linked ? null : task;
}

export function ThreadLink({ task }: { task: NonNullable<ReturnType<typeof getThreadLink>> }) {
  return (
    <SharedTooltipTrigger
      side="top"
      label={task.label}
      render={
        <a
          href={task.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={task.label}
          draggable={false}
          className="inline-flex max-w-40 shrink-0 cursor-pointer items-center gap-0.5 whitespace-nowrap border-b border-transparent text-xs text-muted-foreground tabular-nums hover:border-current hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onAuxClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") event.stopPropagation();
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
        />
      }
    >
      <TicketIcon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{task.text}</span>
    </SharedTooltipTrigger>
  );
}
