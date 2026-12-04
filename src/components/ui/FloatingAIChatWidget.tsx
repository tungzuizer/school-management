"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { Bot, X, Send, RefreshCw, Loader2, Minimize2, Square } from "lucide-react";

type Message = {
  id: string;
  sender: "user" | "ai";
  text: string;
  timestamp: string;
  modelUsed?: string;
  warning?: string | null;
};

type GatewayStatus = {
  checking: boolean;
  connected: boolean;
  activeModel: string;
  gateway: string;
};

type Props = {
  userRole?: "TEACHER" | "STUDENT" | "ADMIN" | "VICE_PRINCIPAL";
};

function formatNowTime(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function FloatingAIChatWidget({ userRole = "TEACHER" }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [statusInfo, setStatusInfo] = useState<GatewayStatus>({
    checking: false,
    connected: false,
    activeModel: "agy/gemini-3.1-flash-lite",
    gateway: "untested",
  });
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "init",
      sender: "ai",
      text:
        userRole === "STUDENT"
          ? "Xin chào bạn! Mình là Trợ lý Học tập AI 🌟. Bạn cần hỗ trợ mẹo học tập, ôn thi hay thắc mắc bài học nào hôm nay?"
          : "Xin chào Thầy/Cô! Tôi là Trợ lý AI Giáo dục 📚. Thầy/Cô cần hỗ trợ phương pháp giảng dạy, quản lý học sinh hay tư vấn chuyên môn gì ạ?",
      timestamp: formatNowTime(),
    },
  ]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const nextMsgIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const probeGatewayStatus = useCallback(async (force = false) => {
    setStatusInfo((prev) => ({ ...prev, checking: true }));
    try {
      const res = await fetch(`/api/chat/status?probe=true${force ? "&force=true" : ""}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setStatusInfo((prev) => ({ ...prev, checking: false, connected: false, gateway: "error" }));
        return;
      }
      const data = await res.json();
      setStatusInfo({
        checking: false,
        connected: Boolean(data?.connected),
        activeModel: data?.info?.active_model || "agy/gemini-3.1-flash-lite",
        gateway: data?.info?.omniroute_gateway || "unconfigured",
      });
    } catch {
      setStatusInfo((prev) => ({ ...prev, checking: false, connected: false, gateway: "unreachable" }));
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen]);

  const handleOpenWidget = () => {
    setIsOpen(true);
    void probeGatewayStatus(false);
  };

  const handleStopStreaming = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
  };

  if (isDismissed) return null;

  const presetQueries =
    userRole === "STUDENT"
      ? [
          "💡 Phương pháp ôn thi hiệu quả?",
          "🎯 Quản lý thời gian học tập?",
          "⭐ Giữ động lực học tập tốt?",
        ]
      : [
          "🌟 Cách tuyên dương học sinh?",
          "📖 Quản lý lớp học tích cực?",
          "⚡ Soạn giáo án nhanh & sáng tạo?",
        ];

  const handleSend = async (textToSend?: string) => {
    const query = (textToSend ?? input).trim();
    if (!query || loading) return;

    nextMsgIdRef.current += 1;
    const userMsg: Message = {
      id: `msg-${nextMsgIdRef.current}`,
      sender: "user",
      text: query,
      timestamp: formatNowTime(),
    };

    nextMsgIdRef.current += 1;
    const aiMsgId = `msg-${nextMsgIdRef.current}`;
    const placeholderAiMsg: Message = {
      id: aiMsgId,
      sender: "ai",
      text: "",
      timestamp: formatNowTime(),
    };

    const history = messages
      .filter((m) => m.id !== "init" && m.text.trim().length > 0)
      .slice(-11)
      .map((m) => ({
        role: m.sender === "user" ? ("user" as const) : ("assistant" as const),
        content: m.text,
      }));

    setMessages((prev) => [...prev, userMsg, placeholderAiMsg]);
    if (!textToSend) setInput("");
    setLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...history, { role: "user", content: query }],
          stream: true,
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const errJson = await response.json().catch(() => null);
        const errText = errJson?.error || `Lỗi kết nối AI (HTTP ${response.status}).`;
        setMessages((prev) =>
          prev.map((m) => (m.id === aiMsgId ? { ...m, text: `⚠️ ${errText}` } : m))
        );
        return;
      }

      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await response.json();
        const isOffline = data?.provider === "offline-fallback";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === aiMsgId
              ? {
                  ...m,
                  text: data?.success ? data.reply : `⚠️ ${data?.error || "Đã xảy ra lỗi."}`,
                  modelUsed: data?.model_used,
                  warning: isOffline
                    ? data?.fallback_reason || "Đang dùng phản hồi mẫu ngoại tuyến (chưa kết nối OmniRoute)."
                    : null,
                }
              : m
          )
        );
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let sseBuffer = "";
      let currentEvent = "message";
      let accumulatedText = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split(/\r?\n/);
        sseBuffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) {
            currentEvent = "message";
            continue;
          }
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
            continue;
          }
          if (!line.startsWith("data:")) continue;

          const dataStr = line.slice(5).trim();
          if (dataStr === "[DONE]") break;

          try {
            const payload = JSON.parse(dataStr);
            if (currentEvent === "meta") {
              const isOffline = payload?.provider === "offline-fallback";
              const warningText = isOffline
                ? payload?.fallback_reason || "Đang dùng phản hồi mẫu ngoại tuyến (chưa kết nối OmniRoute)."
                : null;
              if (payload?.model_used && !isOffline) {
                setStatusInfo((prev) => ({
                  ...prev,
                  connected: true,
                  activeModel: payload.model_used,
                  gateway: "connected",
                }));
              } else if (isOffline) {
                setStatusInfo((prev) => ({ ...prev, connected: false }));
              }
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === aiMsgId
                    ? { ...m, modelUsed: payload?.model_used, warning: warningText }
                    : m
                )
              );
            } else if (currentEvent === "error" || payload?.error) {
              const errDisplay = `⚠️ ${payload?.error || "Lỗi luồng AI."}`;
              accumulatedText = errDisplay;
              setMessages((prev) =>
                prev.map((m) => (m.id === aiMsgId ? { ...m, text: errDisplay } : m))
              );
            } else if (typeof payload?.delta === "string" && payload.delta.length > 0) {
              const deltaChunk = payload.delta;
              accumulatedText += deltaChunk;
              setMessages((prev) =>
                prev.map((m) => (m.id === aiMsgId ? { ...m, text: m.text + deltaChunk } : m))
              );
            }
          } catch {
            // Skip malformed JSON line
          }
        }
      }

      if (!accumulatedText.trim()) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === aiMsgId && !m.text
              ? { ...m, text: "⚠️ Không nhận được phản hồi từ Trợ lý AI." }
              : m
          )
        );
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === aiMsgId
              ? { ...m, text: m.text ? `${m.text}\n\n[Đã dừng]` : "Đã dừng câu trả lời." }
              : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === aiMsgId
              ? { ...m, text: "⚠️ Không thể kết nối với Trợ lý AI. Vui lòng thử lại sau." }
              : m
          )
        );
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  };

  return (
    <div className="fixed bottom-16 right-3 sm:bottom-5 sm:right-5 z-40">
      {/* Compact Trigger Button */}
      {!isOpen && (
        <div className="relative flex items-center gap-1 group">
          <button
            onClick={handleOpenWidget}
            className="flex items-center gap-2 px-3 py-2 bg-slate-900 text-white rounded-full shadow-md hover:bg-slate-800 transition-colors cursor-pointer border border-slate-700"
            title="Mở Trợ lý AI"
          >
            <Bot className="w-4 h-4 text-blue-400" />
            <span className="text-xs font-semibold hidden sm:inline-block">Trợ lý AI</span>
          </button>

          {/* Quick Dismiss Button */}
          <button
            onClick={() => setIsDismissed(true)}
            className="w-5 h-5 rounded-full bg-slate-200 text-slate-500 hover:bg-slate-300 hover:text-slate-800 flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
            title="Ẩn nút AI"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Expanded Modal Window */}
      {isOpen && (
        <div className="w-[92vw] sm:w-[370px] md:w-[390px] h-[480px] bg-white rounded-2xl shadow-xl border border-slate-200 flex flex-col overflow-hidden">
          <div className="bg-slate-900 p-3.5 text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Bot className="w-4 h-4 text-blue-400 shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h3 className="font-bold text-xs truncate">Trợ lý AI</h3>
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-semibold ${
                      statusInfo.checking
                        ? "bg-amber-500/20 text-amber-200"
                        : statusInfo.connected
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-rose-500/20 text-rose-200"
                    }`}
                    title={`Model: ${statusInfo.activeModel} | Gateway: ${statusInfo.gateway}`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        statusInfo.checking
                          ? "bg-amber-400 animate-pulse"
                          : statusInfo.connected
                          ? "bg-emerald-400"
                          : "bg-rose-400"
                      }`}
                    />
                    {statusInfo.checking
                      ? "Đang kiểm tra"
                      : statusInfo.connected
                      ? "OmniRoute Live"
                      : "Chưa nối ĐT"}
                  </span>
                </div>
                <p className="text-[10px] text-slate-400 font-mono truncate">
                  {statusInfo.activeModel}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 text-slate-300 shrink-0">
              <button
                onClick={() => void probeGatewayStatus(true)}
                disabled={statusInfo.checking}
                title="Kiểm tra lại kết nối OmniRoute"
                className="p-1 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${statusInfo.checking ? "animate-spin" : ""}`} />
              </button>
              <button
                onClick={() => {
                  setMessages([
                    {
                      id: "init",
                      sender: "ai",
                      text: "Đã làm mới cuộc trò chuyện. Mình có thể giúp gì thêm cho bạn?",
                      timestamp: formatNowTime(),
                    },
                  ]);
                }}
                title="Tạo cuộc trò chuyện mới"
                className="px-1.5 py-0.5 text-[10px] hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                Mới
              </button>
              <button
                onClick={() => setIsOpen(false)}
                className="p-1 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                title="Thu nhỏ"
              >
                <Minimize2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => {
                  handleStopStreaming();
                  setIsOpen(false);
                  setIsDismissed(true);
                }}
                className="p-1 hover:bg-slate-800 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
                title="Đóng hoàn toàn"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="p-2 bg-slate-50/80 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto hide-scrollbar">
            {presetQueries.map((q, idx) => (
              <button
                key={idx}
                onClick={() => void handleSend(q)}
                disabled={loading}
                className="px-2.5 py-1 bg-white hover:bg-blue-50 border border-slate-200/80 hover:border-blue-300 text-slate-700 hover:text-blue-700 text-[10px] sm:text-[11px] font-semibold rounded-full whitespace-nowrap transition-all shadow-2xs shrink-0 cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50/50 custom-scrollbar">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex gap-2 animate-slide-up ${msg.sender === "user" ? "justify-end" : "justify-start"}`}
              >
                {msg.sender === "ai" && (
                  <div className="w-6 h-6 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0 text-xs shadow-xs mt-0.5">
                    <Bot className="w-3.5 h-3.5" />
                  </div>
                )}
                <div
                  className={`max-w-[85%] px-3 py-2 rounded-2xl text-xs sm:text-sm leading-relaxed transition-all ${
                    msg.sender === "user"
                      ? "bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-medium rounded-tr-none shadow-xs"
                      : "bg-white text-slate-800 border border-slate-200/80 rounded-tl-none shadow-2xs"
                  }`}
                >
                  {msg.sender === "ai" && !msg.text && loading ? (
                    <span className="inline-flex items-center gap-1.5 text-slate-500 text-xs italic">
                      <Loader2 className="w-3 h-3 animate-spin" /> Đang nhận phản hồi...
                    </span>
                  ) : (
                    <p className="whitespace-pre-line">{msg.text}</p>
                  )}
                  {msg.warning && (
                    <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[10px] leading-snug">
                      ⚠️ {msg.warning}
                    </div>
                  )}
                  <div
                    className={`text-[9px] flex items-center gap-2 mt-1 ${
                      msg.sender === "user" ? "text-blue-100 justify-end" : "text-slate-400 justify-between"
                    }`}
                  >
                    <span>{msg.timestamp}</span>
                    {msg.sender === "ai" && msg.modelUsed && (
                      <span className="font-mono text-[9px] text-slate-400">{msg.modelUsed}</span>
                    )}
                  </div>
                </div>
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="p-2.5 bg-white border-t border-slate-200 flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Nhập thắc mắc hoặc yêu cầu..."
              className="flex-1 px-3 py-1.5 bg-slate-100 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-all duration-200"
            />
            {loading ? (
              <button
                type="button"
                onClick={handleStopStreaming}
                title="Dừng sinh câu trả lời"
                className="p-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition-all shadow-xs cursor-pointer shrink-0"
              >
                <Square className="w-4 h-4 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="p-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl disabled:opacity-50 transition-all shadow-xs cursor-pointer active-press shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
