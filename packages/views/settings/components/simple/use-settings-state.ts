"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useFeatureEnabled } from "@multica/core/config";
import { dingtalkInstallationsOptions } from "@multica/core/dingtalk";
import {
  BILLING_WORKSPACE_SUBSCRIPTIONS_FLAG,
  PLUGINS_V1_FLAG,
  WORKSPACE_GUESTS_FLAG,
} from "@multica/core/feature-flags";
import { larkInstallationsOptions } from "@multica/core/lark";
import { useV1LayoutOverride } from "@multica/core/navigation";
import { useCurrentWorkspace } from "@multica/core/paths";
import { useCurrentMember } from "@multica/core/permissions";
import { slackInstallationsOptions } from "@multica/core/slack";
import { telegramInstallationsOptions } from "@multica/core/telegram";
import { wecomInstallationsOptions } from "@multica/core/wecom";
import { weixinInstallationsOptions } from "@multica/core/weixin";
import { useWindowStore } from "@multica/core/window";
import { useComposioAvailable } from "../../../common/use-composio-available";
import { getSecretScanningExtension, useHostSettings } from "../../../extensions";
import { useAppShell } from "../../../layout/app-shell-context";
import { isDesktopShell } from "../../../platform/local-directory";
import { useInStudio } from "../../../window/window-host";
import { localVoiceAPI } from "../../../platform/local-voice";
import type { SettingsState } from "./sections";

/** The ten sections are the desktop app's. */
export const simpleSettings = (): boolean => isDesktopShell();

/**
 * A messaging app can be used when the server is set up for it, or one is
 * connected already. An answer without `configured` is an older server: it
 * keeps its page, as before. No answer at all hides it.
 */
function channelUsable(data: { configured?: boolean; installations?: readonly { status?: string }[] } | undefined) {
  if (!data) return false;
  if (data.configured !== false) return true;
  return !!data.installations?.some((bot) => bot.status !== "revoked");
}

function useChannelsUsable(wsId: string, enabled: boolean): boolean {
  const on = enabled && !!wsId;
  const lark = useQuery({ ...larkInstallationsOptions(wsId), enabled: on }).data;
  const slack = useQuery({ ...slackInstallationsOptions(wsId), enabled: on }).data;
  const dingtalk = useQuery({ ...dingtalkInstallationsOptions(wsId), enabled: on }).data;
  const wecom = useQuery({ ...wecomInstallationsOptions(wsId), enabled: on }).data;
  const telegram = useQuery({ ...telegramInstallationsOptions(wsId), enabled: on }).data;
  const weixin = useQuery({ ...weixinInstallationsOptions(wsId), enabled: on }).data;
  return [lark, slack, dingtalk, wecom, telegram, weixin].some(channelUsable);
}

/**
 * The state the sections are read from. `devicePages` are the pages of this
 * device the settings page was given.
 */
export function useSettingsState(devicePages: readonly string[]): SettingsState {
  const { role } = useCurrentMember(useCurrentWorkspace()?.id ?? "");
  return useSettingsStateFor(role, devicePages);
}

/** The same, for a caller that was given the role (search). */
export function useSettingsStateFor(role: SettingsState["role"], devicePages: readonly string[]): SettingsState {
  const workspace = useCurrentWorkspace();
  const wsId = workspace?.id ?? "";
  const shell = useAppShell();
  const { v1LayoutEnabled, canToggleLayout } = useV1LayoutOverride(workspace);
  const classic = !(shell ? shell.v1Enabled : v1LayoutEnabled);
  const fullWindow = useWindowStore((state) => state.enabled);
  const hostPages = useHostSettings();
  const simple = simpleSettings();
  const channels = useChannelsUsable(wsId, simple && !!role && role !== "guest");
  const apps = useComposioAvailable();
  const guests = useFeatureEnabled(WORKSPACE_GUESTS_FLAG, false);
  const hostKey = hostPages.map((page) => page.value).join(",");
  const deviceKey = devicePages.join(",");
  const voice = localVoiceAPI() !== undefined;
  const security = !!getSecretScanningExtension()?.settings;
  const fullWindowOff = !classic && !fullWindow;
  const billing = useFeatureEnabled(BILLING_WORKSPACE_SUBSCRIPTIONS_FLAG, false);
  const plugins = useFeatureEnabled(PLUGINS_V1_FLAG, false);
  const studio = useInStudio();

  return useMemo(
    () => ({
      role: role ?? null,
      classic,
      fullWindowOff,
      canToggleLayout,
      hostPages: new Set(hostKey ? hostKey.split(",") : []),
      devicePages: new Set(deviceKey ? deviceKey.split(",") : []),
      voice,
      security,
      billing,
      plugins,
      channels,
      apps,
      guests,
      studio,
    }),
    [role, classic, fullWindowOff, canToggleLayout, hostKey, deviceKey, voice, security, billing, plugins, channels, apps, guests, studio],
  );
}
