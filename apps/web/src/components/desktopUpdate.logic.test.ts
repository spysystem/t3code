import { describe, expect, it } from "vite-plus/test";
import type { DesktopUpdateState } from "@t3tools/contracts/ipc";

import {
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateActionError,
  getDesktopUpdateReleaseUrl,
  installDesktopUpdate,
  resolveDesktopUpdateButtonAction,
} from "./desktopUpdate.logic";

const baseState: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "latest",
  currentVersion: "1.0.0",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

describe("desktop update button state", () => {
  it("explains a restart refused because the downloaded version changed", () => {
    const result = {
      accepted: false,
      completed: false,
      state: { ...baseState, status: "downloaded" as const, downloadedVersion: "1.2.0" },
    };
    expect(getDesktopUpdateActionError(result, "1.1.0")).toContain("1.2.0");
    expect(getDesktopUpdateActionError(result, "1.2.0")).toBeNull();
    expect(getDesktopUpdateActionError(result)).toBeNull();
  });

  it("opens a manual release even after a later check fails, without offering installation", () => {
    const state = {
      ...baseState,
      manual: true,
      status: "available" as const,
      availableVersion: "0.0.41-spy.10",
      releaseUrl: "https://github.com/spysystem/t3code/releases/tag/spy-v0.0.41-spy.10",
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("release");
    expect(getDesktopUpdateButtonTooltip(state)).toContain("View release on GitHub");
    expect(resolveDesktopUpdateButtonAction({ ...state, status: "error" })).toBe("release");
    expect(resolveDesktopUpdateButtonAction({ ...state, status: "checking" })).toBe("none");
    expect(resolveDesktopUpdateButtonAction({ ...baseState, manual: true })).toBe("none");
    const packageState = {
      ...state,
      updateInstructions: "Run sudo dnf upgrade --refresh t3code, then restart T3 Code.",
    };
    expect(getDesktopUpdateButtonTooltip(packageState)).toBe(
      "SPY update available: 0.0.41-spy.10. Run sudo dnf upgrade --refresh t3code, then restart T3 Code.",
    );
  });

  it("keeps retry action available after a download error", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "error",
      availableVersion: "1.1.0",
      message: "network timeout",
      errorContext: "download",
      canRetry: true,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
    expect(getDesktopUpdateButtonTooltip(state)).toContain("Click to retry");
  });

  it("reports an install the desktop refuses after accepting it", async () => {
    const downloaded: DesktopUpdateState = {
      ...baseState,
      status: "downloaded",
      availableVersion: "1.1.0",
      downloadedVersion: "1.1.0",
    };
    const failed: DesktopUpdateState = {
      ...downloaded,
      message: "OSStatus error -60006.",
      errorContext: "install",
      canRetry: true,
    };
    const listeners = new Set<(state: DesktopUpdateState) => void>();
    const emit = (state: DesktopUpdateState) => listeners.forEach((listener) => listener(state));
    const install = installDesktopUpdate({
      onUpdateState: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      installUpdate: async () => {
        // A retry's pre-install check can restore the previous failure before the restart starts.
        emit(failed);
        return { accepted: true, completed: false, state: downloaded };
      },
    });
    let settled = false;
    void install.then(() => {
      settled = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    emit(failed);
    const result = await install;
    expect(getDesktopUpdateActionError(result)).toBe("OSStatus error -60006.");
    expect(listeners.size).toBe(0);
  });

  it("prefers a newly available release over a stale downloaded version", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "available",
      availableVersion: "1.2.0",
      downloadedVersion: "1.1.0",
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
  });
});

describe("desktop update UI helpers", () => {
  it("builds the SPY fork's release URL for a SPY version", () => {
    expect(getDesktopUpdateReleaseUrl("0.0.46-spy.7")).toBe(
      "https://github.com/spysystem/t3code/releases/tag/spy-v0.0.46-spy.7",
    );
    expect(getDesktopUpdateReleaseUrl("0.1.6-nightly.20261031.3969.spy.2")).toBe(
      "https://github.com/spysystem/t3code/releases/tag/0.1.6-nightly.20261031.3969.spy.2",
    );
  });
});
