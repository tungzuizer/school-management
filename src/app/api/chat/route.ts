import { NextResponse } from "next/server";
import { getTenantContext } from "@/lib/tenant";
import { getComprehensiveAIContext } from "@/lib/ai-data-engine";
import {
  aiChatCompletion,
  buildSlidingWindowMessages,
  createOmniRouteSSEStream,
  type ChatMessageInput,
} from "@/lib/ai-provider";

export const maxDuration = 60;

interface ChatRequestPayload {
  messages?: Array<{ role?: string; content?: string }>;
  query?: string;
  system_prompt?: string;
  model?: string | null;
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
  useSchoolContext?: boolean;
}

export async function POST(req: Request) {
  try {
    const ctx = await getTenantContext().catch(() => null);
    if (!ctx?.userId) {
      return NextResponse.json(
        { success: false, error: "Vui lòng đăng nhập để sử dụng Trợ lý AI." },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => null)) as ChatRequestPayload | null;
    if (!body) {
      return NextResponse.json({ success: false, error: "JSON body không hợp lệ." }, { status: 400 });
    }

    const rawMessages: ChatMessageInput[] = Array.isArray(body.messages)
      ? body.messages
          .filter(
            (m): m is { role: "user" | "assistant"; content: string } =>
              (m?.role === "user" || m?.role === "assistant") &&
              typeof m?.content === "string" &&
              m.content.trim().length > 0
          )
          .map((m) => ({ role: m.role, content: m.content.trim() }))
      : [];

    if (body.query?.trim()) {
      rawMessages.push({ role: "user", content: body.query.trim() });
    }

    if (rawMessages.length === 0) {
      return NextResponse.json(
        { success: false, error: "Tin nhắn không được để trống." },
        { status: 400 }
      );
    }

    const lastUserMessage =
      [...rawMessages].reverse().find((m) => m.role === "user")?.content || rawMessages[rawMessages.length - 1].content;

    const roleName = ctx.userRole || "USER";
    const includeSchoolContext = body.useSchoolContext !== false;
    const dbContext = includeSchoolContext
      ? await getComprehensiveAIContext(lastUserMessage, {
          schoolId: ctx.schoolId,
          campusId: ctx.campusId,
          userRole: roleName,
        })
      : "";

    const customSystem = typeof body.system_prompt === "string" ? body.system_prompt.trim() : "";
    const systemPrompt = includeSchoolContext
      ? `${customSystem ? `${customSystem}\n\n` : ""}Bạn là Trợ lý AI Thông minh & Thân thiện cho Trường Học.
Vai trò người dùng hiện tại: ${roleName}.

DỮ LIỆU THỰC TẾ TRÍCH XUẤT TỪ CƠ SỞ DỮ LIỆU TRƯỜNG:
${dbContext}

QUY TẮC PHẢN HỒI:
1. Nếu người dùng hỏi về số liệu nhà trường (sĩ số, điểm danh, giáo viên, điểm trường, cảnh báo, tuyên dương), chỉ dùng số liệu có trong DỮ LIỆU THỰC TẾ ở trên, không tự bịa số liệu.
2. Nếu người dùng hỏi kiến thức chung, phương pháp học tập, giảng dạy, kỹ thuật hoặc soạn thảo văn bản, hãy trả lời đầy đủ, rõ ràng bằng tiếng Việt.`
      : customSystem || "Bạn là trợ lý AI trả lời ngắn gọn, chính xác bằng tiếng Việt.";

    const windowedMessages = buildSlidingWindowMessages(rawMessages, systemPrompt);
    const modelParam = typeof body.model === "string" && body.model.trim() ? body.model.trim() : undefined;
    const temperature = typeof body.temperature === "number" ? body.temperature : 0.7;
    const maxTokens = typeof body.max_tokens === "number" ? body.max_tokens : 2048;

    if (body.stream === false) {
      const result = await aiChatCompletion({
        messages: windowedMessages,
        prompt: lastUserMessage,
        model: modelParam,
        temperature,
        max_tokens: maxTokens,
        strictDataIntegrity: false,
      });

      return NextResponse.json({
        success: result.success,
        reply: result.text,
        model_used: result.modelUsed || modelParam,
        provider: result.provider,
        fallback_reason: result.fallbackReason || null,
        error: result.error,
      });
    }

    const sseStream = createOmniRouteSSEStream(
      {
        messages: windowedMessages,
        prompt: lastUserMessage,
        model: modelParam,
        temperature,
        max_tokens: maxTokens,
        strictDataIntegrity: false,
      },
      req.signal
    );

    return new Response(sseStream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err: unknown) {
    console.error("[AI Chat Route Error]:", err);
    return NextResponse.json(
      { success: false, error: "Lỗi máy chủ khi xử lý Chat AI." },
      { status: 500 }
    );
  }
}
