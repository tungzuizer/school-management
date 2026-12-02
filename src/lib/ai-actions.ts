"use server";

import { aiChatCompletion } from "@/lib/ai-provider";
import { getComprehensiveAIContext } from "@/lib/ai-data-engine";
import { getTenantContext } from "@/lib/tenant";

export async function askGeneralAI(
  query: string,
  _userRole?: string,
  historyMessages?: { role: "user" | "assistant"; content: string }[]
) {
  if (!query || !query.trim()) {
    return { success: false, text: "", error: "Câu hỏi không được để rỗng." };
  }

  const ctx = await getTenantContext().catch(() => null);
  if (!ctx?.userId) {
    return { success: false, text: "", error: "Vui lòng đăng nhập để sử dụng Trợ lý AI." };
  }

  const roleName = ctx.userRole || "USER";
  const dbContext = await getComprehensiveAIContext(query, {
    schoolId: ctx.schoolId,
    campusId: ctx.campusId,
    userRole: roleName,
  });

  const systemPrompt = `Bạn là Trợ lý AI Thông minh & Thân thiện cho Trường Học (Trợ lý Giáo dục & Quản lý).
Vai trò người dùng hiện tại: ${roleName}.

DỮ LIỆU THỰC TẾ TRÍCH XUẤT TỪ CƠ SỞ DỮ LIỆU TRƯỜNG:
${dbContext}

QUY TẮC PHẢN HỒI:
1. Nếu người dùng hỏi về số liệu nhà trường (sĩ số, điểm danh, giáo viên, điểm trường, cảnh báo, tuyên dương), chỉ dùng số liệu có trong DỮ LIỆU THỰC TẾ ở trên, không tự bịa số liệu.
2. Nếu người dùng hỏi về phương pháp học tập, ôn thi, kỹ năng giảng dạy, soạn giáo án, hoặc kiến thức chuyên môn phổ thông, hãy tư vấn đầy đủ, khoa học và dễ hiểu.
3. Trả lời bằng tiếng Việt ngắn gọn, rõ ràng, nhiệt tình.`;

  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: systemPrompt },
  ];

  if (historyMessages && historyMessages.length > 0) {
    for (const msg of historyMessages.slice(-6)) {
      if ((msg.role === "user" || msg.role === "assistant") && msg.content?.trim()) {
        messages.push({ role: msg.role, content: msg.content.trim() });
      }
    }
  }

  messages.push({ role: "user", content: query.trim() });

  const result = await aiChatCompletion({
    messages,
    prompt: query.trim(),
    max_tokens: 1500,
    temperature: 0.7,
    strictDataIntegrity: false,
  });
  return result;
}
