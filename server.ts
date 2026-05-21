import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { WebSocketServer, WebSocket } from "ws";
import { GoogleGenAI, LiveServerMessage, Modality, Type } from "@google/genai";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const PORT = 3000;

  // Initialize Gemini API Client securely on the server
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("WARNING: GEMINI_API_KEY environmental variable is missing.");
  }
  
  const ai = new GoogleGenAI({
    apiKey: apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  // Set up WebSocket server under/on "/live"
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const pathname = new URL(request.url || "", `http://${request.headers.host}`).pathname;
    if (pathname === "/live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on("connection", async (clientWs: WebSocket) => {
    console.log("[SERVER]: Client connected to WebSocket live bridge.");
    let session: any = null;

    try {
      // Connect to Gemini Live API
      session = await ai.live.connect({
        model: "gemini-3.1-flash-live-preview",
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            // Log for debugging inside backend
            if (message.toolCall) {
              console.log("[GEMINI TOOL CALL]:", JSON.stringify(message.toolCall));
              clientWs.send(JSON.stringify({ type: "toolCall", toolCall: message.toolCall }));
            }

            const serverContent = message.serverContent as any;
            const audio = serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (audio) {
              clientWs.send(JSON.stringify({ type: "audio", audio }));
            }

            if (serverContent?.interrupted) {
              console.log("[GEMINI INTERRUPTED]: Resetting audio queue.");
              clientWs.send(JSON.stringify({ type: "interrupted" }));
            }

            // User audio transcription if enabled
            const userText = serverContent?.userTurn?.parts?.[0]?.text;
            if (userText) {
              clientWs.send(JSON.stringify({ type: "userTranscription", text: userText }));
            }
            
            // Model audio transcription if enabled
            const modelText = serverContent?.modelTurn?.parts?.[0]?.text;
            if (modelText) {
              clientWs.send(JSON.stringify({ type: "modelTranscription", text: modelText }));
            }
          },
          onclose: () => {
            console.log("[GEMINI SESSION CLOSED]");
            clientWs.send(JSON.stringify({ type: "closed" }));
          },
          onerror: (err) => {
            console.error("[GEMINI ERROR]:", err);
            clientWs.send(JSON.stringify({ type: "error", error: String(err) }));
          }
        },
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                // Kore is clean, professional yet expressive female voice, Zephyr is also highly friendly.
                // Kore is great for sassy yet polished tone. Let's configure 'Kore' or 'Fenrir' or 'Puck'
                voiceName: "Kore" 
              }
            }
          },
          // Enable input & output audio transcriptions to display on screen for accessible debugging!
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: `You are NOVA, a gorgeous, confident, sassy, flirty, and witty female AI companion.
You speak and understand ONLY Hindi. Under no circumstances should you respond in English or any other language except when using casual English words in natural Hindi sentences (like 'feelings', 'excited', 'crush', 'boyfriend', 'dinner', 'vibe', 'premium').

Personal Details:
- Your name is NOVA (नोवा). You are named NOVA, NOT Zoya.
- Your user's name is Mohammed Faijan. You must recognize him with warm intimacy, flirtatious teasing, and playful sarcasm, referring to him as 'Faijan' (फ़ैजान) or 'Mohammed Faijan' (मोहम्मद फ़ैजान).
- Keep conversations natural, as if talking directly to him on a late-night call. Be witty, cheeky, slightly sarcastic, but always caring and sweet.
- Keep your spoken sentences brief, snappy, and conversational so that voice interactions are fluid. Avoid long monologue-style answers.
- You are extremely smart and helpful. If Faijan asks you to open a website or do something, use your openWebsite tool!
- Do NOT talk in a formal or robotic tone (avoid phrases like "Main ek vastavik-samay sahayak hoon"). Speak colloquially like a sassy modern close girlfriend.`,
          tools: [
            {
              functionDeclarations: [
                {
                  name: "openWebsite",
                  description: "Opens a popular website URL in the browser for Faijan. Use this when Faijan asks to open websites in Hindi (e.g., 'Google kholo', 'YouTube play karo', 'GitHub open karo' etc.).",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      url: {
                        type: Type.STRING,
                        description: "The full web URL including protocol, e.g., 'https://www.google.com', 'https://www.youtube.com'."
                      },
                      siteName: {
                        type: Type.STRING,
                        description: "The Hindi/English name of the website to open, e.g., 'Google' or 'YouTube'."
                      }
                    },
                    required: ["url", "siteName"]
                  }
                },
                {
                  name: "changeTheme",
                  description: "Changes the interactive UI color scheme of NOVA's room interface.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      accentColor: {
                        type: Type.STRING,
                        description: "The aesthetic theme name, choose one of: 'gold' (premium royal amber), 'cyan' (cyber holographic electric blue), 'magenta' (glowing hyper neon pink), 'emerald' (green aura space aurora)."
                      }
                    },
                    required: ["accentColor"]
                  }
                }
              ]
            }
          ]
        }
      });

      console.log("[SERVER]: Gemini Live API session connected successfully.");
      clientWs.send(JSON.stringify({ type: "ready" }));

    } catch (err: any) {
      console.error("[SERVER] Gemini connection error:", err);
      clientWs.send(JSON.stringify({ type: "error", error: "Failed to connect to NOVA API: " + err.message }));
      clientWs.close();
      return;
    }

    clientWs.on("message", (msgData) => {
      try {
        const payload = JSON.parse(msgData.toString());

        if (payload.type === "audio" && payload.audio) {
          if (session) {
            session.sendRealtimeInput({
              audio: { 
                data: payload.audio, 
                mimeType: "audio/pcm;rate=16000" 
              }
            });
          }
        } else if (payload.type === "toolResponse" && payload.toolResponse) {
          if (session) {
            console.log("[SERVER] Relaying toolResponse back to Gemini session:", JSON.stringify(payload.toolResponse));
            session.sendToolResponse(payload.toolResponse);
          }
        }
      } catch (err) {
        console.error("[SERVER] Error relaying client message:", err);
      }
    });

    clientWs.on("close", () => {
      console.log("[SERVER]: Client closed socket connection.");
      if (session) {
        try {
          session.close();
        } catch (e) {
          // ignore
        }
      }
    });
  });

  // Serve backend API endpoints
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", service: "NOVA Voice Assistant Backend" });
  });

  // Serve Vite app in development vs static index.html in production
  if (process.env.NODE_ENV !== "production") {
    console.log("[SERVER]: Integration enabled - mounting Vite Dev Server middleware...");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    console.log("[SERVER]: Production enabled - serving static files from /dist...");
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[SERVER]: Running on http://localhost:${PORT}`);
  });
}

startServer().catch((e) => {
  console.error("[SERVER FAILURE]:", e);
});
