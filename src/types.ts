export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

export type InteractionStatus = "idle" | "listening" | "speaking";

export type AccentTheme = "gold" | "cyan" | "magenta" | "emerald";

export interface ThemeConfig {
  name: AccentTheme;
  label: string;
  primary: string;
  secondary: string;
  bgDark: string;
  glow: string;
  shadow: string;
  textAccent: string;
}

export interface LiveMessage {
  type: "audio" | "interrupted" | "userTranscription" | "modelTranscription" | "toolCall" | "ready" | "error" | "closed";
  audio?: string;
  text?: string;
  toolCall?: {
    functionCalls: Array<{
      name: string;
      args: any;
      id: string;
    }>;
  };
  error?: string;
}
