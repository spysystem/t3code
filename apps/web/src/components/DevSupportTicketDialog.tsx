import {
  scopedProjectKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";
import { create } from "zustand";

import {
  devSupportTicketPrompt,
  findDevSupportThread,
  parseDevSupportTaskId,
} from "./devSupportTicket.logic";
import { toastManager } from "./ui/toast";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { createModelSelection } from "@t3tools/shared/model";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../modelSelection";
import {
  providerInstanceEntriesFor,
  resolveDefaultProviderModelSelection,
} from "../providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../state/server";
import { ProviderModelPicker } from "./chat/ProviderModelPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "./settings/settingsLayout";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { newMessageId, newThreadId } from "../lib/utils";
import {
  readThreadShells,
  useProjects,
  useServerConfigs,
  waitForThreadShell,
} from "../state/entities";
import { useEnvironmentProviders } from "../state/environments";
import { readSpyAdminTaskLink } from "../state/spyAdminTasks";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";

const LAST_PROJECT_STORAGE_KEY = "t3code:dev-support:last-project";

const useDialogOpen = create<{ open: boolean }>(() => ({ open: false }));

/** Opens the Start from ticket dialog from anywhere (sidebar, command palette). */
export function openDevSupportTicketDialog(): void {
  useDialogOpen.setState({ open: true });
}

export function DevSupportTicketDialogHost() {
  const open = useDialogOpen((state) => state.open);
  return open ? <DevSupportTicketDialog /> : null;
}

function readLastProjectKey(): string | null {
  try {
    return window.localStorage.getItem(LAST_PROJECT_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** The model picker for the chosen project's environment, as on scheduled tasks. */
function TicketModelPicker({
  environmentId,
  projectId,
  selection,
  disabled,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly selection: ModelSelection;
  readonly disabled: boolean;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const instanceEntries = providerInstanceEntriesFor(providers, settings, projectId);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection.instanceId,
    selection.model,
  );
  return (
    <ProviderModelPicker
      environmentId={environmentId}
      disabled={disabled}
      activeInstanceId={selection.instanceId}
      model={selection.model}
      lockedProvider={null}
      instanceEntries={instanceEntries}
      modelOptionsByInstance={modelOptionsByInstance}
      isComposerOwned={false}
      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
      onInstanceModelChange={(instanceId, model) =>
        onChange(createModelSelection(instanceId, model))
      }
    />
  );
}

function DevSupportTicketDialog() {
  const id = useId();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const providersByEnvironment = useEnvironmentProviders();
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const linkIssue = useAtomCommand(threadEnvironment.linkIssue, { reportFailure: false });
  const gt = useGT();
  const navigate = useNavigate();
  // A server without spaces would drop `space` and file the thread under Development.
  const projectItems = projects
    .filter(
      (project) =>
        serverConfigs.get(project.environmentId)?.environment.capabilities.threadSpaces === true,
    )
    .map((project) => ({
      key: scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      project,
    }))
    .toSorted((left, right) => left.project.title.localeCompare(right.project.title));
  const [taskInput, setTaskInput] = useState("");
  const [projectKey, setProjectKey] = useState<string | null>(() => {
    const last = readLastProjectKey();
    return projectItems.some((item) => item.key === last) ? last : (projectItems[0]?.key ?? null);
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selectedProject = projectItems.find((item) => item.key === projectKey)?.project ?? null;
  const selectedConfig = selectedProject ? serverConfigs.get(selectedProject.environmentId) : null;
  const projectSettings = selectedProject
    ? resolveProjectSettings(
        selectedConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
        selectedProject.id,
        selectedProject,
      ).settings
    : null;
  const defaultModel = projectSettings
    ? resolveDefaultProviderModelSelection(
        (selectedProject && providersByEnvironment.get(selectedProject.environmentId)) ??
          EMPTY_SERVER_PROVIDERS,
        projectSettings.defaultModelSelection,
      )
    : null;
  // A pick belongs to the project it was made for; switching project starts
  // again from that project's default, since models differ per environment.
  const [modelChoice, setModelChoice] = useState<{
    readonly projectKey: string;
    readonly selection: ModelSelection;
  } | null>(null);
  const modelSelection =
    modelChoice !== null && modelChoice.projectKey === projectKey
      ? modelChoice.selection
      : defaultModel;

  const close = () => useDialogOpen.setState({ open: false });

  const submit = async () => {
    const taskId = parseDevSupportTaskId(taskInput);
    if (taskId === null) {
      setError(gt`Enter a task number, for example ${{ example: "12345" }}.`);
      return;
    }
    // A ticket already being worked on reopens its thread instead of starting over.
    const existing = findDevSupportThread(readThreadShells(), taskId);
    if (existing !== null) {
      useUiStateStore.getState().setSidebarSpace("support");
      close();
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(existing.environmentId, existing.id)),
      });
      toastManager.add({
        type: "info",
        title: gt`Opened the existing thread for #${{ taskId }}`,
      });
      return;
    }
    const project = selectedProject;
    if (!project || !projectSettings) {
      setError(gt`Choose a project.`);
      return;
    }
    if (modelSelection === null) {
      setError(gt`No model is available in that project's environment.`);
      return;
    }
    try {
      window.localStorage.setItem(LAST_PROJECT_STORAGE_KEY, projectKey!);
    } catch {
      // Remembering the project is a convenience; a full or blocked storage is not an error.
    }
    setBusy(true);
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    // Read beside the start, so the thread shows its task before the agent has opened it.
    const task = readSpyAdminTaskLink(project.environmentId, project.id, taskId);
    // The skill investigates read-only on the project's checkout. Titled "#<id>"
    // so a second Start from ticket finds it before the skill renames it.
    const thread = {
      projectId: project.id,
      space: "support" as const,
      title: `#${taskId}`,
      modelSelection,
      runtimeMode: projectSettings.defaultRuntimeMode,
      interactionMode: "default" as const,
      branch: null,
      worktreePath: null,
      createdAt,
    };
    const result = await startThreadTurn({
      environmentId: project.environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: devSupportTicketPrompt(taskId),
          attachments: [],
        },
        modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        bootstrap: { createThread: thread },
        createdAt,
      },
    });
    if (result._tag === "Failure") {
      setBusy(false);
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt`Could not start the thread.`);
      return;
    }
    void task.then(
      (link) =>
        link && linkIssue({ environmentId: project.environmentId, input: { threadId, ...link } }),
    );
    // The thread route treats a thread the client has not received yet as
    // deleted and sends the user home, so wait for its shell first.
    const threadRef = scopeThreadRef(project.environmentId, threadId);
    const arrived = await waitForThreadShell(threadRef);
    setBusy(false);
    useUiStateStore.getState().setSidebarSpace("support");
    close();
    if (!arrived) {
      toastManager.add({
        type: "info",
        title: gt`Started #${{ taskId }}`,
        description: gt`It will appear under Dev support in a moment.`,
      });
      return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Start from ticket</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Opens the ticket's Dev support thread, or starts one that runs the ticket
              investigation skill.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel scrollFade={false}>
          <form
            id={`${id}-form`}
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-task`}>
                <T>Task number</T>
              </Label>
              <Input
                id={`${id}-task`}
                autoFocus
                inputMode="numeric"
                placeholder="12345"
                value={taskInput}
                onChange={(event) => {
                  setTaskInput(event.target.value);
                  setError(null);
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-project`}>
                <T>Project</T>
              </Label>
              <Select
                value={projectKey}
                items={Object.fromEntries(
                  projectItems.map((item) => [item.key, item.project.title]),
                )}
                onValueChange={(value) => {
                  setProjectKey(value);
                  setError(null);
                }}
              >
                <SelectTrigger id={`${id}-project`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {projectItems.map((item) => (
                    <SelectItem key={item.key} value={item.key}>
                      {item.project.title}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {selectedProject && modelSelection ? (
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Model</T>
                </Label>
                <TicketModelPicker
                  environmentId={selectedProject.environmentId}
                  projectId={selectedProject.id}
                  selection={modelSelection}
                  disabled={busy}
                  onChange={(selection) => {
                    if (projectKey !== null) setModelChoice({ projectKey, selection });
                  }}
                />
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={busy}>
            {busy ? gt`Starting…` : gt`Start thread`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
