"use client";

import { useState, useEffect, useCallback } from "react";
import {
  getAISettingsConfig,
  getLiveGatewayDiagnostics,
  rotateTunnelSecretAction,
  saveAISettingsConfig,
  testAIConnection,
} from "./actions";
import { useToast } from "@/components/ui/Toast";
import {
  Bot,
  Zap,
  Save,
  CheckCircle2,
  AlertTriangle,
  Server,
  Key,
  Cpu,
  Sparkles,
  HelpCircle,
  RefreshCw,
  Shield,
  Copy,
  Check,
  Smartphone,
} from "lucide-react";

type LiveDiagnostics = {
  connected: boolean;
  hasApiBase: boolean;
  tunnelUrl: string;
  activeModel: string;
  primaryModel: string;
  fallbackModel: string;
  omnirouteGateway: string;
};

export default function AIConfigPage() {
  const [apiBase, setApiBase] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [hasStoredKey, setHasStoredKey] = useState(false);
  const [model, setModel] = useState("agy/gemini-3.1-flash-lite");
  const [fallbackModel, setFallbackModel] = useState("antigravity/claude-sonnet-4-6");
  const [hasTunnelSecret, setHasTunnelSecret] = useState(false);
  const [tunnelSecretMasked, setTunnelSecretMasked] = useState("");
  const [freshTunnelSecret, setFreshTunnelSecret] = useState("");
  const [rotatingSecret, setRotatingSecret] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [originUrl, setOriginUrl] = useState("https://<domain-web-cua-ban>");

  const [diagnostics, setDiagnostics] = useState<LiveDiagnostics | null>(null);
  const [probing, setProbing] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    text?: string;
    error?: string | null;
    latencyMs?: number;
  } | null>(null);

  const { showToast, ToastComponent } = useToast();

  const refreshDiagnostics = useCallback(async (force = false) => {
    setProbing(true);
    const diag = await getLiveGatewayDiagnostics(force);
    setProbing(false);
    if (diag.success && diag.status) {
      setDiagnostics({
        connected: diag.status.connected,
        hasApiBase: diag.status.hasApiBase,
        tunnelUrl: diag.status.tunnelUrl,
        activeModel: diag.status.activeModel,
        primaryModel: diag.status.primaryModel,
        fallbackModel: diag.status.fallbackModel,
        omnirouteGateway: diag.status.omnirouteGateway,
      });
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const [res, diag] = await Promise.all([
        getAISettingsConfig(),
        getLiveGatewayDiagnostics(false),
      ]);
      if (!active) return;

      if (origin) setOriginUrl(origin);
      if (res.success && res.settings) {
        setApiBase(res.settings.apiBase);
        setApiKey(res.settings.apiKey);
        setHasStoredKey(Boolean(res.settings.hasApiKey));
        setModel(res.settings.model);
        setFallbackModel(res.settings.fallbackModel || "antigravity/claude-sonnet-4-6");
        setHasTunnelSecret(Boolean(res.settings.hasTunnelSecret));
        setTunnelSecretMasked(res.settings.tunnelSecretMasked || "");
      } else if (res.error) {
        showToast(res.error, "error");
      }

      if (diag.success && diag.status) {
        setDiagnostics({
          connected: diag.status.connected,
          hasApiBase: diag.status.hasApiBase,
          tunnelUrl: diag.status.tunnelUrl,
          activeModel: diag.status.activeModel,
          primaryModel: diag.status.primaryModel,
          fallbackModel: diag.status.fallbackModel,
          omnirouteGateway: diag.status.omnirouteGateway,
        });
      }

      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [showToast]);

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      showToast("Không sao chép được vào clipboard", "error");
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const res = await saveAISettingsConfig({ apiBase, apiKey, model, fallbackModel });
    setSaving(false);

    if (res.success) {
      showToast("Đã lưu cấu hình OmniRoute AI thành công!", "success");
      const refreshed = await getAISettingsConfig();
      if (refreshed.success && refreshed.settings) {
        setApiKey(refreshed.settings.apiKey);
        setHasStoredKey(Boolean(refreshed.settings.hasApiKey));
      }
      await refreshDiagnostics(true);
    } else {
      showToast(res.error || "Lưu cấu hình thất bại", "error");
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await testAIConnection();
    setTesting(false);
    setTestResult(res);

    if (res.success) {
      showToast(`Kết nối OmniRoute AI thành công (${res.latencyMs}ms)!`, "success");
    } else {
      showToast("Kiểm tra kết nối thất bại!", "error");
    }
    await refreshDiagnostics(true);
  };

  const handleRotateSecret = async () => {
    setRotatingSecret(true);
    const res = await rotateTunnelSecretAction();
    setRotatingSecret(false);
    if (res.success && res.secret) {
      setFreshTunnelSecret(res.secret);
      setHasTunnelSecret(true);
      setTunnelSecretMasked(res.masked || "");
      showToast("Đã tạo mã X-Tunnel-Secret mới! Hãy chép vào Termux trên điện thoại.", "success");
    } else {
      showToast(res.error || "Không thể tạo khóa mới", "error");
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border border-slate-200 border-indigo-600"></div>
        <span className="ml-3 text-slate-500 text-sm font-semibold">Đang tải cấu hình AI...</span>
      </div>
    );
  }

  const secretForSnippet = freshTunnelSecret || "<AI_TUNNEL_SECRET_DA_TAO>";
  const termuxQuickCmd = `export SYNC_URL="${originUrl}/api/settings/ai-tunnel-url"\nexport AI_TUNNEL_SECRET="${secretForSnippet}"\nbash start_termux_chat.sh`;

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {ToastComponent}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gradient-to-r from-indigo-900 to-slate-900 p-6 rounded-3xl text-white shadow-md">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bot className="w-6 h-6 text-indigo-400" />
            <h1 className="text-xl sm:text-2xl font-black">Cấu Hình OmniRoute AI</h1>
          </div>
          <p className="text-xs sm:text-sm text-indigo-200">
            Đồng bộ tự động Cloudflare Tunnel từ điện thoại (Termux), Health Probe 90s &amp; Auto-Fallback
          </p>
        </div>

        <button
          onClick={handleTest}
          disabled={testing}
          className="flex items-center justify-center gap-2 px-4 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white font-extrabold text-xs rounded-xl shadow transition active:scale-95 disabled:opacity-50 shrink-0"
        >
          <Zap className={`w-4 h-4 ${testing ? "animate-pulse" : ""}`} />
          {testing ? "Đang test API..." : "⚡ Thử kết nối AI"}
        </button>
      </div>

      {/* Live Gateway Status Card */}
      <div className="bg-white rounded-3xl p-5 border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                diagnostics?.connected
                  ? "bg-emerald-500"
                  : diagnostics?.hasApiBase
                  ? "bg-amber-500"
                  : "bg-rose-500"
              }`}
            />
            <span>
              Trạng thái OmniRoute ĐT:{" "}
              {diagnostics?.connected
                ? "Đang trực tuyến (Live)"
                : diagnostics?.hasApiBase
                ? "Không phản hồi qua tunnel"
                : "Chưa nhận URL tunnel"}
            </span>
          </div>
          <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1 font-mono">
            <span>active: {diagnostics?.activeModel || model}</span>
            <span>primary: {diagnostics?.primaryModel || model}</span>
            <span>fallback: {diagnostics?.fallbackModel || fallbackModel}</span>
            <span>gateway: {diagnostics?.omnirouteGateway || "unconfigured"}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void refreshDiagnostics(true)}
          disabled={probing}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 transition cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${probing ? "animate-spin" : ""}`} />
          {probing ? "Đang Probe..." : "Probe ngay (cache 90s)"}
        </button>
      </div>

      {/* Termux Method B Auto-Sync Panel */}
      <div className="p-5 bg-sky-50/80 border-2 border-sky-200 rounded-3xl text-xs text-slate-800 space-y-3 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-extrabold text-sm text-sky-950">
            <Smartphone className="w-5 h-5 text-sky-600 shrink-0" />
            Phương án B: Điện thoại Termux tự đẩy Cloudflare URL về Web 24/24 (không cần Python)
          </div>
          <button
            type="button"
            onClick={() => void handleRotateSecret()}
            disabled={rotatingSecret}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs shadow-2xs transition cursor-pointer disabled:opacity-50 shrink-0"
          >
            <Shield className="w-3.5 h-3.5" />
            {rotatingSecret
              ? "Đang tạo..."
              : hasTunnelSecret
              ? "Đổi mã X-Tunnel-Secret"
              : "Tạo mã X-Tunnel-Secret"}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-sky-900">
          <span>Trạng thái khóa đồng bộ:</span>
          {hasTunnelSecret ? (
            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono font-bold border border-emerald-200">
              Đã kích hoạt ({tunnelSecretMasked || "••••"})
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold border border-amber-200">
              Chưa tạo — bấm &ldquo;Tạo mã X-Tunnel-Secret&rdquo; ở trên
            </span>
          )}
        </div>

        {freshTunnelSecret && (
          <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-2xl flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="font-bold text-emerald-900">
                Mã X-Tunnel-Secret mới (chỉ hiển thị lần này — hãy copy ngay):
              </p>
              <code className="font-mono text-emerald-800 font-bold break-all">
                {freshTunnelSecret}
              </code>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy("secret", freshTunnelSecret)}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-bold flex items-center gap-1 shrink-0 cursor-pointer"
            >
              {copiedKey === "secret" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === "secret" ? "Đã chép" : "Chép"}
            </button>
          </div>
        )}

        <div className="bg-white p-3.5 rounded-2xl border border-sky-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="font-bold text-slate-800">
              Chạy trên Termux điện thoại (`scripts/termux/start_termux_chat.sh`):
            </p>
            <button
              type="button"
              onClick={() => void handleCopy("cmd", termuxQuickCmd)}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
            >
              {copiedKey === "cmd" ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              {copiedKey === "cmd" ? "Đã chép" : "Chép lệnh"}
            </button>
          </div>
          <pre className="bg-slate-900 text-emerald-400 p-3 rounded-xl font-mono text-[11px] overflow-x-auto leading-relaxed">
            {termuxQuickCmd}
          </pre>
          <p className="text-[11px] text-slate-600">
            Script sẽ giữ <code>omniroute</code> + <code>cloudflared</code> sống 24/24 (Watchdog 60s) và tự động gửi URL HTTPS mới lên{" "}
            <code>/api/settings/ai-tunnel-url</code> mỗi khi tunnel đổi link.
          </p>
        </div>
      </div>

      {/* Test Result Panel */}
      {testResult && (
        <div
          className={`p-4 rounded-2xl border text-xs leading-relaxed animate-fade-in ${
            testResult.success
              ? "bg-emerald-50 border-emerald-300 text-emerald-900"
              : "bg-rose-50 border-rose-300 text-rose-900"
          }`}
        >
          <div className="flex items-center justify-between font-bold text-sm mb-1">
            <span className="flex items-center gap-1.5">
              {testResult.success ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Kết nối OmniRoute THÀNH CÔNG!
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 text-rose-600" /> Kết nối THẤT BẠI
                </>
              )}
            </span>
            {testResult.latencyMs ? (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-white/70 border">
                ⏱️ {testResult.latencyMs} ms
              </span>
            ) : null}
          </div>

          {testResult.success ? (
            <p className="mt-1 font-mono bg-white/80 p-2.5 rounded-xl border border-emerald-200">
              &ldquo;{testResult.text}&rdquo;
            </p>
          ) : (
            <p className="mt-1 font-mono bg-white/80 p-2.5 rounded-xl border border-rose-200 text-rose-800">
              {testResult.error}
            </p>
          )}
        </div>
      )}

      {/* Main Settings Form */}
      <form onSubmit={handleSave} className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-2xs space-y-5">
        <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2 border-b pb-3">
          <Sparkles className="w-5 h-5 text-indigo-600" />
          Thông số kết nối OmniRoute Gateway
        </h2>

        {/* API Base URL */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Server className="w-4 h-4 text-indigo-600" />
            1. Đường dẫn URL Cổng OmniRoute (API Base URL) *
          </label>
          <input
            type="text"
            value={apiBase}
            onChange={(e) => setApiBase(e.target.value)}
            placeholder="https://xxxx.trycloudflare.com"
            className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-indigo-500"
            required
          />
          <p className="text-[11px] text-slate-500">
            Được tự động cập nhật khi chạy <code>start_termux_chat.sh</code> hoặc dán thủ công URL HTTPS (hỗ trợ cả dạng có và không có <code>/v1</code>).
          </p>
        </div>

        {/* API Key */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Key className="w-4 h-4 text-indigo-600" />
            2. Khóa xác thực OmniRoute (API Key) *
          </label>
          <input
            type="text"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={hasStoredKey ? "Đã lưu API Key (nhập key mới nếu muốn thay đổi)" : "sk-..."}
            className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-indigo-500"
            required={!hasStoredKey}
          />
          <p className="text-[11px] text-slate-500">
            Để nguyên giá trị đã che (<code className="bg-slate-100 px-1 py-0.5 rounded">••••</code>) nếu giữ nguyên key đang dùng.
          </p>
        </div>

        {/* Primary Model Selection */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Cpu className="w-4 h-4 text-indigo-600" />
            3. Mô hình Chính (Primary Model) *
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="agy/gemini-3.1-flash-lite"
              className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-indigo-500"
              required
            />

            <div className="flex items-center gap-1.5 shrink-0 overflow-x-auto">
              {[
                "agy/gemini-3.1-flash-lite",
                "antigravity/gemini-3.7-flash-high",
                "gemini-2.5-flash",
                "gpt-4o-mini",
              ].map((m) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => setModel(m)}
                  className={`text-[10px] font-bold px-2.5 py-2 rounded-xl border transition ${
                    model === m
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200 border-slate-200"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Fallback Model Selection */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Cpu className="w-4 h-4 text-emerald-600" />
            4. Mô hình Dự phòng (Auto-Fallback Model)
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={fallbackModel}
              onChange={(e) => setFallbackModel(e.target.value)}
              placeholder="antigravity/claude-sonnet-4-6"
              className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-indigo-500"
            />

            <div className="flex items-center gap-1.5 shrink-0 overflow-x-auto">
              {["antigravity/claude-sonnet-4-6", "claude-3-5-sonnet", "deepseek-chat"].map((m) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => setFallbackModel(m)}
                  className={`text-[10px] font-bold px-2.5 py-2 rounded-xl border transition ${
                    fallbackModel === m
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200 border-slate-200"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            Tự động chuyển sang model này trước chunk đầu tiên nếu mô hình chính bị lỗi hoặc hết quota.
          </p>
        </div>

        {/* Help box */}
        <div className="p-4 bg-indigo-50/70 border border-indigo-100 rounded-2xl text-xs text-indigo-900 leading-relaxed space-y-1">
          <div className="font-bold flex items-center gap-1">
            <HelpCircle className="w-4 h-4 text-indigo-600" /> Hướng dẫn nhanh:
          </div>
          <ul className="list-disc pl-4 space-y-0.5 text-indigo-800">
            <li>Dùng nút &ldquo;Tạo mã X-Tunnel-Secret&rdquo; ở trên, sau đó chạy <code>start_termux_chat.sh</code> trên điện thoại để web tự nhận link Cloudflare Tunnel 24/24.</li>
            <li>Bấm <strong>&ldquo;⚡ Thử kết nối AI&rdquo;</strong> ở góc trên bên phải để kiểm tra đường truyền thực tế.</li>
            <li>Khi bấm <strong>&ldquo;💾 Lưu Cấu Hình&rdquo;</strong>, mọi tính năng Chat AI trên web sẽ áp dụng ngay cấu hình mới nhất.</li>
          </ul>
        </div>

        {/* Submit */}
        <div className="pt-3 border-t flex justify-end gap-3">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs rounded-xl shadow-xs hover:shadow transition flex items-center gap-2 active:scale-95 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? "Đang lưu..." : "💾 Lưu Cấu Hình"}
          </button>
        </div>
      </form>
    </div>
  );
}
