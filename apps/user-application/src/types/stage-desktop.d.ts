import type { DesktopOAuthProvider } from "@shared/models/desktop";
import type {
  ActiveAppInfo,
  CaptureWindowRequest,
  CaptureWindowSource,
  ChatAttachmentTarget,
  ChatImageAttachment,
  ImportChatImageBytesRequest,
  CompanionState,
  CompanionWidgetSettings,
  DesktopPermissionStatus,
  DesktopSession,
  DesktopShortcutSettings,
  DesktopShortcutSettingsResult,
  DesktopUpdateStatus,
  EngineStatus,
  IntegrationOAuthResult,
  PermissionKind,
  ProjectExportAppsResponse,
  ProjectExportRequest,
  ProjectExportResponse,
} from "@shared/models/desktop";
import type {
  ProviderId,
  ProviderListResponse,
  ProviderUpdateResponse,
  RunEvent,
  StartRunRequest,
  StartRunResponse,
  CancelRunResponse,
  CreateFigmaExportRequest,
  CreateFigmaExportResponse,
  CreateFigJamExportRequest,
  CreatePaperExportRequest,
  CreatePaperExportResponse,
  PaperConnectionStatusResponse,
  SaveCodeExportResponse,
  WireframeDeliveryRequest,
  VoiceTranscriptResponse,
  VoiceTranscriptionRequest,
} from "@stage/data-ops/contracts";
import type { VoiceTranscriptionStatus } from "@shared/models/desktop";
import type { HomepagePreview } from "@shared/models/sitePreview";

export type StageDesktopApi = {
  auth: {
    openLogin: () => Promise<void>;
    logout: () => Promise<void>;
    getSession: () => Promise<DesktopSession | null>;
    getAccessToken: () => Promise<string | null>;
    onSessionChanged: (callback: (session: DesktopSession | null) => void) => () => void;
  };
  clipboard: {
    writeText: (text: string) => Promise<void>;
  };
  library: {
    previewHomepage: (url: string) => Promise<HomepagePreview>;
  };
  project: {
    export: (request: ProjectExportRequest) => Promise<ProjectExportResponse>;
    listExportApps: () => Promise<ProjectExportAppsResponse>;
  };
  engine: {
    getStatus: () => Promise<EngineStatus>;
    listProviders: () => Promise<ProviderListResponse>;
    refreshProviders: () => Promise<ProviderListResponse>;
    updateProvider: (providerId: ProviderId) => Promise<ProviderUpdateResponse>;
    setUpProvider: (providerId: ProviderId) => Promise<void>;
    startRun: (request: StartRunRequest) => Promise<StartRunResponse>;
    cancelRun: (runId: string) => Promise<CancelRunResponse>;
    createFigmaExport: (request: CreateFigmaExportRequest) => Promise<CreateFigmaExportResponse>;
    createFigJamExport: (request: CreateFigJamExportRequest) => Promise<CreateFigmaExportResponse>;
    exportWireframeCode: (request: WireframeDeliveryRequest) => Promise<SaveCodeExportResponse>;
    getPaperStatus: () => Promise<PaperConnectionStatusResponse>;
    createPaperExport: (request: CreatePaperExportRequest) => Promise<CreatePaperExportResponse>;
    onRunEvent: (callback: (event: RunEvent) => void) => () => void;
  };
  companion: {
    show: () => Promise<void>;
    hide: () => Promise<void>;
    setState: (state: CompanionState) => Promise<void>;
    setInteractive: (interactive: boolean) => Promise<void>;
    getWidgetSettings: () => Promise<CompanionWidgetSettings>;
    setWidgetSettings: (settings: CompanionWidgetSettings) => Promise<CompanionWidgetSettings>;
  };
  voice: {
    getStatus: (providerPreferences?: {
      claude: boolean;
      codex: boolean;
    }) => Promise<VoiceTranscriptionStatus>;
    transcribe: (input: VoiceTranscriptionRequest) => Promise<VoiceTranscriptResponse>;
    getSettings: () => Promise<DesktopShortcutSettingsResult>;
    updateSettings: (settings: DesktopShortcutSettings) => Promise<DesktopShortcutSettingsResult>;
    onStartStopRecordingShortcut: (callback: () => void) => () => void;
    onOpenLatestChatShortcut: (callback: () => void) => () => void;
  };
  window: {
    toggleMaximize: () => Promise<void>;
  };
  screen: {
    getActiveApp: () => Promise<ActiveAppInfo>;
    listWindowSources: () => Promise<CaptureWindowSource[]>;
    captureWindow: (request: CaptureWindowRequest) => Promise<ChatImageAttachment>;
  };
  chat: {
    importImages: (request: ChatAttachmentTarget) => Promise<ChatImageAttachment[]>;
    importImageBytes: (request: ImportChatImageBytesRequest) => Promise<ChatImageAttachment>;
    deleteAttachments: (request: ChatAttachmentTarget) => Promise<{ ok: true }>;
  };
  permissions: {
    getStatus: () => Promise<DesktopPermissionStatus>;
    requestMicrophone: () => Promise<boolean>;
    openSystemSettings: (permission: PermissionKind) => Promise<void>;
  };
  shell: {
    openExternal: (url: string) => Promise<void>;
  };
  integrations: {
    getOAuthReturnUrl: (provider: DesktopOAuthProvider) => Promise<string>;
    onOAuthCompleted: (callback: (result: IntegrationOAuthResult) => void) => () => void;
  };
  billing: {
    onCheckoutReturn: (
      callback: (payload: { status: "success" | "cancel" | "done" }) => void,
    ) => () => void;
  };
  storage: {
    putR2Upload: (request: {
      uploadUrl: string;
      mimeType: string;
      bytes: Uint8Array;
    }) => Promise<{ ok: true; status: number }>;
  };
  updates: {
    getStatus: () => Promise<DesktopUpdateStatus>;
    check: () => Promise<DesktopUpdateStatus>;
    install: () => Promise<DesktopUpdateStatus>;
    onStatusChanged: (callback: (status: DesktopUpdateStatus) => void) => () => void;
  };
};

declare global {
  interface Window {
    stageDesktop: StageDesktopApi;
  }
}

export {};
