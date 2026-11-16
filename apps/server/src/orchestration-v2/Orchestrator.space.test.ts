import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2ThreadSpace,
  orchestrationV2ThreadSpaceOf,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for space controls"),
} as ProviderAdapter.ProviderAdapter["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "thread-space" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const createThread = (threadId: ThreadId, space?: OrchestrationV2ThreadSpace) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId: ProjectId.make("project:thread-space"),
      ...(space === undefined ? {} : { space }),
      title: "Ticket",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
  });

it.effect("creates a thread in the requested space and moves it without reordering", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:support");
    yield* createThread(threadId, "support");

    const created = yield* projections.getThreadShell(threadId);
    assert.ok(created);
    assert.equal(created.space, "support");
    const listedSpace = Effect.map(projections.listActiveThreads(), (entries) => {
      const entry = entries.find((candidate) => candidate.id === threadId);
      return entry === undefined ? undefined : orchestrationV2ThreadSpaceOf(entry);
    });
    assert.equal(yield* listedSpace, "support");

    yield* TestClock.adjust("1 minute");
    yield* orchestrator.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make("move-to-development"),
      threadId,
      space: "development",
    });
    const moved = yield* projections.getThreadShell(threadId);
    assert.ok(moved);
    assert.equal(moved.space, "development");
    assert.equal((yield* projections.getThreadProjection(threadId)).thread.space, "development");
    assert.equal(yield* listedSpace, "development");
    assert.equal(
      DateTime.toEpochMillis(moved.updatedAt),
      DateTime.toEpochMillis(created.updatedAt),
    );

    yield* orchestrator.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make("move-to-automation"),
      threadId,
      space: "automation",
    });
    const automated = yield* projections.getThreadShell(threadId);
    assert.ok(automated);
    assert.equal(orchestrationV2ThreadSpaceOf(automated), "automation");
    assert.equal(automated.space, undefined);
    assert.equal(yield* listedSpace, "automation");
    assert.equal(
      DateTime.toEpochMillis(automated.updatedAt),
      DateTime.toEpochMillis(created.updatedAt),
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("counts a rename that also moves the thread as activity", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:rename-and-move");
    yield* createThread(threadId);
    const created = yield* projections.getThreadShell(threadId);
    assert.ok(created);

    yield* TestClock.adjust("1 minute");
    yield* orchestrator.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make("rename-and-move"),
      threadId,
      title: "Investigate #42",
      space: "support",
    });
    const updated = yield* projections.getThreadShell(threadId);
    assert.ok(updated);
    assert.equal(updated.space, "support");
    assert.equal(updated.title, "Investigate #42");
    assert.isAbove(
      DateTime.toEpochMillis(updated.updatedAt),
      DateTime.toEpochMillis(created.updatedAt),
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("leaves the space unset for threads created without one", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:default-space");
    yield* createThread(threadId);
    const shell = yield* projections.getThreadShell(threadId);
    assert.ok(shell);
    assert.equal(shell.space, undefined);
    const [entry] = yield* projections.listActiveThreads();
    assert.equal(entry?.space, undefined);
  }).pipe(Effect.provide(layerTest)),
);
