import { useState, useEffect, useRef } from "react";
import { 
  ConnectionStatus, 
  InteractionStatus, 
  AccentTheme, 
  ThemeConfig, 
  LiveMessage 
} from "./types";
import { downsampleTo16kPCM, int16ToBase64 } from "./utils/audio";
import Soundwave from "./components/Soundwave";
import { 
  Mic, 
  MicOff, 
  Power, 
  Compass, 
  Palette, 
  Sparkles, 
  Cpu, 
  RefreshCw, 
  ExternalLink,
  Volume2,
  AlertCircle
} from "lucide-react";

// Theme mappings
const THEMES: Record<AccentTheme, ThemeConfig> = {
  gold: {
    name: "gold",
    label: "Royal Amber",
    primary: "#D4AF37",
    secondary: "#F3E5AB",
    bgDark: "#0B0904",
    glow: "rgba(212, 175, 55, 0.5)",
    shadow: "rgba(212, 175, 55, 0.25)",
    textAccent: "text-amber-400"
  },
  cyan: {
    name: "cyan",
    label: "Cyber Hologram",
    primary: "#00F0FF",
    secondary: "#A5F3FC",
    bgDark: "#020B0D",
    glow: "rgba(0, 240, 255, 0.5)",
    shadow: "rgba(0, 240, 255, 0.25)",
    textAccent: "text-cyan-400"
  },
  magenta: {
    name: "magenta",
    label: "Neon Rose",
    primary: "#FF007F",
    secondary: "#FCE7F3",
    bgDark: "#0D0209",
    glow: "rgba(255, 0, 127, 0.5)",
    shadow: "rgba(255, 0, 127, 0.25)",
    textAccent: "text-pink-400"
  },
  emerald: {
    name: "emerald",
    label: "Space Aurora",
    primary: "#10B981",
    secondary: "#D1FAE5",
    bgDark: "#020D08",
    glow: "rgba(16, 185, 129, 0.5)",
    shadow: "rgba(16, 185, 129, 0.25)",
    textAccent: "text-emerald-400"
  }
};

interface ToolActionLog {
  siteName: string;
  url: string;
  timestamp: string;
}

export default function App() {
  const [activeTheme, setActiveTheme] = useState<AccentTheme>("gold");
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("disconnected");
  const [interactionStatus, setInteractionStatus] = useState<InteractionStatus>("idle");
  const [userTranscription, setUserTranscription] = useState<string>("");
  const [modelTranscription, setModelTranscription] = useState<string>("");
  const [micMuted, setMicMuted] = useState<boolean>(false);
  const [recentAction, setRecentAction] = useState<ToolActionLog | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [showHostingGuide, setShowHostingGuide] = useState<boolean>(false);

  // References to bypass React stale closures in WebSocket/Audio callbacks
  const micMutedRef = useRef(micMuted);
  const interactionStatusRef = useRef(interactionStatus);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);

  const currentThemeConfig = THEMES[activeTheme];

  // Sync state with Refs
  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    interactionStatusRef.current = interactionStatus;
  }, [interactionStatus]);

  // Clean elements on unmount
  useEffect(() => {
    return () => {
      cleanupAudioAndSocket();
    };
  }, []);

  const cleanupAudioAndSocket = () => {
    // Close WebSocket
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    // Stop active playback nodes
    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch (e) {
        // Already stopped/ended
      }
    });
    activeSourcesRef.current = [];

    // Stop processor
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }

    // Stop mic recordings
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }

    // Close AudioContext
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close();
      audioCtxRef.current = null;
    }

    setConnectionStatus("disconnected");
    setInteractionStatus("idle");
    setApiError(null);
  };

  const handleToggleConnection = async () => {
    if (connectionStatus === "connected" || connectionStatus === "connecting") {
      cleanupAudioAndSocket();
      return;
    }

    setConnectionStatus("connecting");
    setApiError(null);

    try {
      // 1. Initialize Web Audio API
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx = new AudioCtxClass();
      audioCtxRef.current = audioCtx;

      // Enable custom audio analyzer node
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;

      // 2. Open microphone stream
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          channelCount: 1
        }
      });
      micStreamRef.current = stream;

      const micSource = audioCtx.createMediaStreamSource(stream);

      // Create raw script processor to record Float32 mic input and downsample to PCM16
      const processor = audioCtx.createScriptProcessor(2048, 1, 1);
      processorRef.current = processor;

      micSource.connect(processor);
      processor.connect(audioCtx.destination);

      // 3. Initiate WebSocket connection to our custom server
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/live`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      processor.onaudioprocess = (e) => {
        // Stream audio context only if connected, listening, and not muted
        if (
          ws.readyState === WebSocket.OPEN &&
          interactionStatusRef.current === "listening" &&
          !micMutedRef.current
        ) {
          const inputData = e.inputBuffer.getChannelData(0);
          const pcm16 = downsampleTo16kPCM(inputData, audioCtx.sampleRate);
          const base64Audio = int16ToBase64(pcm16);

          ws.send(JSON.stringify({ type: "audio", audio: base64Audio }));
        }
      };

      ws.onopen = () => {
        console.log("[CLIENT] WebSocket server connected.");
      };

      ws.onmessage = async (event) => {
        try {
          const payload: LiveMessage = JSON.parse(event.data);

          switch (payload.type) {
            case "ready":
              setConnectionStatus("connected");
              setInteractionStatus("listening");
              setApiError(null);
              break;

            case "audio":
              if (payload.audio) {
                playIncomingPCM16(payload.audio);
              }
              break;

            case "interrupted":
              console.log("[CLIENT] User interrupted Gemini. Flushing audio buffer.");
              stopIncomingPlayback();
              setInteractionStatus("listening");
              break;

            case "userTranscription":
              if (payload.text) {
                setUserTranscription(payload.text);
              }
              break;

            case "modelTranscription":
              if (payload.text) {
                setModelTranscription(payload.text);
              }
              break;

            case "toolCall":
              if (payload.toolCall) {
                handleLiveTools(payload.toolCall);
              }
              break;

            case "error":
              setApiError(payload.error || "Gemini connection error occurred.");
              break;

            case "closed":
              cleanupAudioAndSocket();
              break;
          }
        } catch (err) {
          console.error("Error processing websocket payload:", err);
        }
      };

      ws.onerror = (e) => {
        console.error("WS error:", e);
        setApiError("WebSocket network failure.");
        cleanupAudioAndSocket();
      };

      ws.onclose = () => {
        console.log("[CLIENT] WebSocket connection terminated.");
        cleanupAudioAndSocket();
      };

    } catch (err: any) {
      console.error("Failed to connect voice stream:", err);
      setApiError(err.message || "Microphone access denied or connection refused.");
      setConnectionStatus("error");
    }
  };

  /**
   * Schedule 16-bit PCM (24000Hz) audio byte packets dynamically for gapless vocal playback.
   */
  const playIncomingPCM16 = (base64PCM: string) => {
    const audioCtx = audioCtxRef.current;
    const analyser = analyserRef.current;
    if (!audioCtx || !analyser) return;

    if (interactionStatusRef.current !== "speaking") {
      setInteractionStatus("speaking");
    }

    // Convert base64 characters to byte bytes
    const binary = atob(base64PCM);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    // Interpret bytes as Little-Endian signed 16-bit audio PCM integers
    const int16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768.0;
    }

    // Create 24kHz audio channel buffer representing Gemini's native speaking resolution
    const audioBuffer = audioCtx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;

    // Connect node to visualizer and output destination
    source.connect(analyser);
    analyser.connect(audioCtx.destination);

    // Schedule audio timing block safely to avoid network stutter
    const now = audioCtx.currentTime;
    if (nextStartTimeRef.current < now) {
      // Small buffer delay to absorb sudden packet network gaps smoothly
      nextStartTimeRef.current = now + 0.04;
    }

    source.start(nextStartTimeRef.current);
    nextStartTimeRef.current += audioBuffer.duration;

    // Track active sources
    activeSourcesRef.current.push(source);

    source.onended = () => {
      // Remove this end node
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      
      // If no other speech packets remain in the playback queue, listening continues
      if (activeSourcesRef.current.length === 0) {
        setInteractionStatus("listening");
      }
    };
  };

  /**
   * Immediately abort active buffer sessions when barge-in triggers.
   */
  const stopIncomingPlayback = () => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch (e) {
        // already stopped
      }
    });
    activeSourcesRef.current = [];
    nextStartTimeRef.current = 0;
  };

  /**
   * Execute real-time interactive functions dispatched from NOVA.
   */
  const handleLiveTools = (toolCall: any) => {
    const ws = wsRef.current;
    if (!ws) return;

    toolCall.functionCalls.forEach((call: any) => {
      console.log("[CLIENT TOOL EXECUTION]:", call.name, call.args);

      if (call.name === "openWebsite") {
        const { url, siteName } = call.args;
        
        // Push to tool HUD box
        setRecentAction({
          siteName,
          url,
          timestamp: new Date().toLocaleTimeString()
        });

        // Trigger dynamic window open
        try {
          window.open(url, "_blank");
        } catch (e) {
          console.warn("Popup blocked by browser. Rendering click fallback overlay.");
        }

        // Send confirmation back immediately
        ws.send(JSON.stringify({
          type: "toolResponse",
          toolResponse: {
            functionResponses: [{
              id: call.id,
              response: { output: { success: true, opened: siteName, url } }
            }]
          }
        }));

      } else if (call.name === "changeTheme") {
        const { accentColor } = call.args;
        
        if (THEMES[accentColor as AccentTheme]) {
          setActiveTheme(accentColor as AccentTheme);
        }

        // Return confirmation back to Gemini Live
        ws.send(JSON.stringify({
          type: "toolResponse",
          toolResponse: {
            functionResponses: [{
              id: call.id,
              response: { output: { success: true, themeApplied: accentColor } }
            }]
          }
        }));
      }
    });
  };

  // Quick manual theme toggle handler
  const handleManualThemeChange = (themeName: AccentTheme) => {
    setActiveTheme(themeName);
  };

  return (
    <div 
      className="relative w-full h-full flex flex-col font-sans transition-colors duration-1000 select-none pb-safe"
      style={{ 
        backgroundColor: currentThemeConfig.bgDark,
        backgroundImage: `radial-gradient(ellipse at 50% 15%, ${currentThemeConfig.glow} 0%, rgba(0,0,0,0) 65%)`
      }}
    >
      {/* HUD Cyber grid pattern */}
      <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.015)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.015)_1px,transparent_1px)] bg-[size:32px_32px] pointer-events-none opacity-40" />

      {/* Top Header Controls */}
      <header className="relative z-20 flex items-center justify-between px-6 py-4 border-b border-white/5 glass-panel">
        <div className="flex items-center gap-3">
          <div className="relative">
            <span 
              className="block w-3.5 h-3.5 rounded-full transition-all duration-500 animate-pulse-slow"
              style={{ 
                backgroundColor: currentThemeConfig.primary,
                boxShadow: `0 0 12px ${currentThemeConfig.primary}` 
              }}
            />
            {connectionStatus === "connecting" && (
              <span className="absolute inset-0 rounded-full border border-current animate-ping scale-150 opacity-40" style={{ color: currentThemeConfig.primary }} />
            )}
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-wider font-sans uppercase flex items-center gap-1">
              NOVA 
              <span className={`text-xs ml-1 font-mono tracking-normal border px-1.5 rounded opacity-80 uppercase`} style={{ borderColor: currentThemeConfig.primary, color: currentThemeConfig.primary }}>
                {connectionStatus === "connected" ? "Hologram Active" : connectionStatus}
              </span>
            </h1>
            <p className="text-[10px] text-gray-400 font-mono">Real-Time Voice Assistant</p>
          </div>
        </div>

        {/* User HUD Box & Hosting Guide Button */}
        <div className="flex items-center gap-3">
          <div className="hidden lg:flex items-center gap-3 font-mono text-xs border border-white/10 px-3 py-1.5 rounded-lg bg-black/30">
            <Cpu size={14} className="opacity-60" style={{ color: currentThemeConfig.primary }} />
            <span className="text-gray-400">User:</span>
            <span className="font-semibold text-white tracking-wide">Mohammed Faijan</span>
          </div>

          <button 
            type="button"
            onClick={() => setShowHostingGuide(!showHostingGuide)}
            className="flex items-center gap-1.5 px-3 py-1.5 border hover:bg-white/5 border-white/10 text-white font-mono text-xs rounded-lg transition-colors cursor-pointer"
            style={{ borderColor: showHostingGuide ? currentThemeConfig.primary : undefined }}
          >
            <Sparkles size={13} style={{ color: currentThemeConfig.primary }} className={showHostingGuide ? "animate-spin" : ""} />
            <span className="text-white hover:text-white">होस्टिंग गाइड (Guide)</span>
          </button>
        </div>

        {/* Theme select controls */}
        <div className="flex items-center gap-1.5 sm:gap-2.5">
          <palette-picker className="flex items-center gap-1 px-2 py-1 rounded bg-black/20 border border-white/5">
            <Palette size={13} className="text-gray-400 mr-1" />
            {(Object.keys(THEMES) as AccentTheme[]).map((t) => (
              <button
                key={t}
                onClick={() => handleManualThemeChange(t)}
                className={`w-4 h-4 rounded-full transition-transform hover:scale-125 focus:outline-none`}
                style={{ 
                  backgroundColor: THEMES[t].primary,
                  border: activeTheme === t ? "2px solid #ffffff" : "1px solid rgba(255,255,255,0.2)" 
                }}
                title={THEMES[t].label}
              />
            ))}
          </palette-picker>
        </div>
      </header>

      {/* Error alert banner & Hosting Diagnostic Advisory */}
      {apiError && (
        <div className="relative z-20 m-4 p-4 bg-red-950/50 border border-red-500/30 text-red-100 rounded-xl flex flex-col gap-3 text-xs sm:text-sm animate-pulse-slow">
          <div className="flex items-center gap-3">
            <AlertCircle size={18} className="text-red-400 shrink-0" />
            <div className="flex-1 font-sans">
              <span className="font-bold text-white">सिस्टम अलर्ट (System Alert):</span> {apiError}
            </div>
            <button 
              onClick={() => setApiError(null)} 
              className="text-xs text-gray-400 underline hover:text-white"
            >
              खत्म करें (Clear)
            </button>
          </div>
          
          {/* Automatic hosting advisory for Faijan when error occurs */}
          <div className="p-3 border border-red-500/10 rounded-lg bg-black/40 font-mono text-xs text-red-200 flex flex-col gap-1.5">
            <p className="font-semibold text-white">⚠️ CONNECTION LIMIT ADVISORY (होस्टिंग की जानकारी):</p>
            <p className="font-sans text-gray-300">
              Faijan, Vercel एक **Serverless** होस्टिंग है जो continuous WebSocket connections को सपोर्ट नहीं करती। इसलिए वहां NOVA बार-बार डिस्कनेक्ट होगी।
            </p>
            <p className="font-sans text-gray-200 mt-1 font-semibold">NOVA को सही से चलाने के तरीके:</p>
            <ul className="list-disc pl-5 font-sans text-gray-300 flex flex-col gap-1">
              <li>
                <strong>AI Studio Share:</strong> ऊपर दिए AI Studio के "Share Build" या "Deploy" बटन का उपयोग करें, यह इसे Google Cloud Run पर पूरी तरह सक्रिय और चालू रखेगा!
              </li>
              <li>
                <strong>Railway / Render:</strong> आप इसे GitHub के माध्यम से Railway, Render या Kinsta पर पब्लिश करें, जहां persistent Node containers / services सदा के लिए ऐक्टिव रहती हैं।
              </li>
            </ul>
          </div>
        </div>
      )}

      {/* Main Core stage */}
      <main className="flex-1 flex flex-col items-center justify-center p-6 relative">
        
        {/* Ambient surrounding stars */}
        <div className="absolute inset-x-0 top-1/4 h-32 pointer-events-none flex justify-around opacity-60">
          <div className="w-1 h-1 bg-white rounded-full animate-pulse-slow" />
          <div className="w-1.5 h-1.5 bg-white rounded-full animate-ping opacity-30" style={{ animationDuration: '6s' }} />
          <div className="w-0.5 h-0.5 bg-white rounded-full opacity-40 mt-8" />
        </div>

        {/* Outer orbital rings wrapper */}
        <div className="relative w-72 h-72 sm:w-80 sm:h-80 flex items-center justify-center">
          
          {/* Layer 1: Holographic Ring */}
          <div 
            className={`absolute inset-0 rounded-full border border-dashed opacity-25 ${connectionStatus === "connected" ? "animate-orbit" : ""}`}
            style={{ 
              borderColor: currentThemeConfig.primary,
              filter: `drop-shadow(0 0 1px ${currentThemeConfig.primary})`
            }}
          />

          {/* Layer 2: Fast Opposite Counter-Ring */}
          <div 
            className={`absolute inset-4 rounded-full border border-double opacity-20 ${connectionStatus === "connected" ? "animate-orbit-reverse" : ""}`}
            style={{ 
              borderColor: currentThemeConfig.primary,
              animationDuration: "25s"
            }}
          />

          {/* Layer 3: Dynamic Glow Field */}
          <div 
            className="absolute inset-10 rounded-full blur-3xl opacity-20 transition-all duration-1000"
            style={{ 
              backgroundColor: currentThemeConfig.primary,
              transform: interactionStatus === "speaking" ? "scale(1.2)" : interactionStatus === "listening" ? "scale(1.1)" : "scale(0.9)"
            }}
          />

          {/* Core Central Intelligent Orb */}
          <button
            id="nova-core-orb"
            onClick={handleToggleConnection}
            className="relative z-10 w-48 h-48 sm:w-52 sm:h-52 rounded-full flex flex-col items-center justify-center transition-all duration-700 focus:outline-none cursor-pointer overflow-hidden group"
            style={{ 
              background: `radial-gradient(circle at 35% 30%, rgba(20,20,20,0.85) 0%, rgba(2,2,2,0.95) 100%)`,
              border: `2px solid ${connectionStatus === "connected" ? currentThemeConfig.primary : "rgba(255,255,255,0.1)"}`,
              boxShadow: connectionStatus === "connected" 
                ? `0 0 45px -10px ${currentThemeConfig.glow}, inset 0 0 25px -5px ${currentThemeConfig.glow}`
                : `0 0 15px rgba(0,0,0,0.6)`
            }}
          >
            {/* Visual core light nodes reflecting speech */}
            <div 
              className={`absolute inset-5 rounded-full blur-xl transition-all duration-500 scale-95 opacity-50 ${connectionStatus === "connected" ? "animate-pulse" : ""}`}
              style={{
                backgroundColor: connectionStatus === "connected" ? currentThemeConfig.primary : "transparent"
              }}
            />

            {/* Glowing inner aura corresponding to status */}
            <div className="relative z-10 flex flex-col items-center justify-center gap-1 select-none">
              <Power 
                size={32} 
                className={`transition-colors duration-500 ${connectionStatus === "connected" ? "rotate-90" : "opacity-40"}`}
                style={{ color: connectionStatus === "connected" ? currentThemeConfig.primary : "#ffffff" }}
              />
              <span className="text-xl font-bold tracking-widest font-sans uppercase mt-1">
                {connectionStatus === "connected" ? "NOVA" : "START"}
              </span>
              <p className="text-[10px] font-mono tracking-widest uppercase opacity-60">
                {connectionStatus === "connected" ? interactionStatus : "OFFLINE"}
              </p>
            </div>

            {/* Micro decorative coordinates */}
            <div className="absolute bottom-5 font-mono text-[8px] opacity-25 tracking-widest">
              N: {activeTheme.toUpperCase()} // 01
            </div>
          </button>
        </div>

        {/* Under-Orb Canvas Soundwave visualizer */}
        <div className="w-full max-w-xl h-24 mt-8">
          <Soundwave 
            status={interactionStatus}
            analyser={analyserRef.current}
            accentHex={currentThemeConfig.primary}
          />
        </div>

        {/* Live Opened Website Card Feedback Overlay (Hologram Event for iFrame execution debugging) */}
        {recentAction && (
          <div className="w-full max-w-md m-4 p-4 border rounded-xl glass-panel animate-pulse-slow font-mono text-xs flex flex-col gap-2 transition-all duration-500" style={{ borderColor: `${currentThemeConfig.primary}33` }}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-white font-bold uppercase tracking-wider scale-95" style={{ color: currentThemeConfig.primary }}>
                <Compass size={13} className="animate-spin" style={{ animationDuration: '4s' }} /> Hologram Tool Triggered
              </span>
              <span className="text-[9px] opacity-50">{recentAction.timestamp}</span>
            </div>
            <p className="text-gray-300">
              Nova has triggered website opening: <strong className="text-white bg-white/5 px-1 py-0.5 rounded">{recentAction.siteName}</strong>
            </p>
            <div className="flex items-center gap-3 mt-1">
              <a 
                href={recentAction.url} 
                target="_blank" 
                rel="no-referrer"
                className="flex items-center gap-1 px-3 py-1.5 rounded text-black font-semibold tracking-wide transition-opacity hover:opacity-90"
                style={{ backgroundColor: currentThemeConfig.primary }}
              >
                Go to Website <ExternalLink size={12} />
              </a>
              <span className="text-[10px] text-gray-400 italic">Opened in a new window/tab</span>
            </div>
          </div>
        )}

        {/* Holographic Text Captions View */}
        <div className="w-full max-w-2xl mt-4 flex flex-col gap-4 relative z-10 px-4">
          
          {/* User's Hindi Transcripts in holographic subtitles */}
          {userTranscription && (
            <div className={`p-3 rounded-lg bg-white/5 border border-white/5 flex items-start gap-2 max-w-[85%] self-end animate-fade-in`}>
              <div className="text-[10px] uppercase tracking-wide font-mono opacity-50 shrink-0 select-none mt-1">FAiJAN:</div>
              <p className="text-sm font-medium text-gray-300 text-right w-full font-sans">
                "{userTranscription}"
              </p>
            </div>
          )}

          {/* NOVA's verbal sassy captions */}
          {modelTranscription && (
            <div 
              className="p-3.5 rounded-lg border flex items-start gap-2.5 max-w-[90%] self-start"
              style={{ 
                backgroundColor: "rgba(20, 20, 20, 0.75)",
                borderColor: `${currentThemeConfig.primary}22`,
                boxShadow: `0 4px 20px -5px ${currentThemeConfig.shadow}`
              }}
            >
              <div className="shrink-0 text-[10px] uppercase font-mono tracking-widest font-bold mt-1" style={{ color: currentThemeConfig.primary }}>
                NOVA:
              </div>
              <p className="text-sm font-semibold tracking-wide text-white leading-relaxed font-sans">
                {modelTranscription}
              </p>
            </div>
          )}
        </div>
      </main>

      {/* Mic state bar footer */}
      <footer className="relative z-20 p-5 border-t border-white/5 flex flex-col sm:flex-row items-center justify-between gap-4 bg-black/40 backdrop-blur-md">
        
        {/* Left Side: System Details */}
        <div className="flex items-center gap-5 text-[11px] font-mono text-gray-500">
          <div className="flex items-center gap-1.5">
            <Cpu size={12} className="opacity-70" />
            <span>MODEL: GEMINI-3.1-FLASH-LIVE-PREVIEW</span>
          </div>
          <div className="hidden md:flex items-center gap-1.5">
            <Volume2 size={12} className="opacity-70" style={{ color: currentThemeConfig.primary }} />
            <span>OUTPUT: PCM 24KHZ</span>
          </div>
          <div className="flex items-center gap-1">
            <span>LANGUAGE:</span>
            <span className="font-bold underline uppercase" style={{ color: currentThemeConfig.primary }}>Hindi Only</span>
          </div>
        </div>

        {/* Center/Right Side: Connection toggle and Mute toggles */}
        <div className="flex items-center gap-4">
          
          {connectionStatus === "connected" && (
            <button
              onClick={() => setMicMuted(!micMuted)}
              className={`p-3.5 rounded-full transition-all duration-300 cursor-pointer ${
                micMuted 
                  ? "bg-red-950/40 border border-red-500/30 text-red-400" 
                  : "bg-white/5 border border-white/10 hover:bg-white/10 text-white"
              }`}
              title={micMuted ? "Unmute Mic" : "Mute Mic"}
            >
              {micMuted ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
          )}

          <button
            onClick={handleToggleConnection}
            className={`px-5 py-3 rounded-full cursor-pointer transition-all duration-500 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest font-mono border ${
              connectionStatus === "connected"
                ? "bg-red-950/20 border-red-500/30 text-red-300 hover:bg-red-500/10 hover:text-red-200"
                : "text-white transition-opacity hover:opacity-90"
            }`}
            style={{ 
              backgroundColor: connectionStatus !== "connected" ? currentThemeConfig.primary : undefined,
              borderColor: connectionStatus !== "connected" ? currentThemeConfig.primary : undefined,
              color: connectionStatus !== "connected" ? "#000000" : undefined,
              boxShadow: connectionStatus !== "connected" ? `0 0 25px -4px ${currentThemeConfig.glow}` : undefined
            }}
          >
            {connectionStatus === "connected" ? (
              <>
                Disconnect <Power size={14} className="shrink-0" />
              </>
            ) : connectionStatus === "connecting" ? (
              <>
                Connecting <RefreshCw size={14} className="animate-spin shrink-0" />
              </>
            ) : (
              <>
                Connect NOVA Live <Sparkles size={14} className="shrink-0" />
              </>
            )}
          </button>
        </div>

      </footer>

      {/* Holographic interactive Hosting Guide Modal */}
      {showHostingGuide && (
        <div className="absolute inset-0 z-50 bg-black/85 backdrop-blur-xl flex items-center justify-center p-4">
          <div 
            className="w-full max-w-lg rounded-2xl p-6 border glass-panel transition-all shadow-2xl relative"
            style={{ 
              borderColor: currentThemeConfig.primary,
              boxShadow: `0 10px 50px -10px ${currentThemeConfig.shadow}`
            }}
          >
            <div className="absolute top-4 right-4">
              <button 
                onClick={() => setShowHostingGuide(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center border border-white/10 hover:bg-white/10 text-gray-400 hover:text-white transition-colors cursor-pointer font-mono"
              >
                ✕
              </button>
            </div>

            <div className="flex items-center gap-2 mb-4">
              <Sparkles size={20} style={{ color: currentThemeConfig.primary }} />
              <h2 className="text-xl font-bold uppercase tracking-wider text-white">
                NOVA होस्टिंग गाइड (Faijan's Deployment Guide)
              </h2>
            </div>

            <div className="space-y-4 font-sans text-sm text-gray-300">
              <p className="text-gray-300">
                Faijan, NOVA एक **Real-Time Voice Companion** है जो persistent server-side Node.js और WebSockets पर चलती है।
              </p>

              <div className="p-3 bg-red-950/20 border border-red-500/20 rounded-xl">
                <h3 className="font-semibold text-red-300 flex items-center gap-1.5 mb-1 text-xs uppercase font-mono">
                  ❌ Vercel पर एरर क्यों आता है?
                </h3>
                <p className="text-xs text-gray-300 leading-relaxed">
                  Vercel एक "Serverless" प्लेटफॉर्म है। वहां कोई permanent running server नहीं होता। इसके serverish functions 10-15 seconds बाद बंद हो जाते हैं, जिससे NOVA का लगातार WebSocket Live Connection टूट जाता है और वह "बार-बार रीकनेक्ट / connection error" दिखाती है।
                </p>
              </div>

              <div className="space-y-2.5">
                <h3 className="font-semibold text-white flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: currentThemeConfig.primary }} />
                  सही से पब्लिश/डोस्ट करने के 2 सबसे आसान रास्ते:
                </h3>
                
                <div className="space-y-2 font-mono text-xs text-gray-400 pl-3">
                  <div className="bg-white/5 p-2 rounded-lg border border-white/5">
                    <p className="text-white font-bold mb-1">1. AI Studio Native Run (फ्री और सबसे बेस्ट):</p>
                    <p className="font-sans text-[11px] leading-relaxed">
                      AI Studio के ऊपर बने **Share / Deploy** बटन का उपयोग करें। यह आपकी ऐप को Google Cloud Run पर परमानेंट ऐक्टिव रखता है, जहां WebSockets 100% सही से लाइव चलते हैं।
                    </p>
                  </div>

                  <div className="bg-white/5 p-2 rounded-lg border border-white/5">
                    <p className="text-white font-bold mb-1">2. Docker-ready Container Hosting (जैसे Render / Railway):</p>
                    <p className="font-sans text-[11px] leading-relaxed">
                      आप GitHub repository को **Railway.app** या **Render.com** (Web Service tier) के साथ लिंक करें। यह दोनों प्लेटफॉर्म बिना किसी एडिशनल कॉन्फ़िगरेशन के WebSocket के साथ लाइव सपोर्ट करते हैं।
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-white/5 flex items-center justify-between">
                <span className="text-[10px] font-mono opacity-50 uppercase">SYSTEM DIAGNOSTIC ACTIVE</span>
                <button 
                  onClick={() => setShowHostingGuide(false)}
                  className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white font-bold text-xs uppercase cursor-pointer"
                >
                  समझ गया (Close)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
