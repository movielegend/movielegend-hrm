import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Content, GoogleGenerativeAI } from '@google/generative-ai';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { BusinessTimeService } from '../time/business-time.service';
import { AiToolsService, ResolvedAiScope } from './ai-tools.service';

export interface ChatHistoryItem {
  role: 'user' | 'model';
  parts: { text: string }[];
}

@Injectable()
export class AiAssistantService {
  private readonly logger = new Logger(AiAssistantService.name);
  private geminiApiKey: string;
  private genAI: GoogleGenerativeAI | null = null;
  private readonly candidateModels: string[];
  private readonly perModelTimeoutMs = 10_000;

  constructor(
    private configService: ConfigService,
    private readonly aiTools: AiToolsService,
    private readonly businessTime: BusinessTimeService,
  ) {
    this.geminiApiKey = this.configService.get<string>('GEMINI_API_KEY') || process.env.GEMINI_API_KEY || '';
    const envModels = (this.configService.get<string>('GEMINI_MODELS') || process.env.GEMINI_MODELS || '')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    this.candidateModels = envModels.length > 0
      ? envModels
      : [
          'gemini-3.5-flash-lite',
          'gemini-3.1-flash-lite',
          'gemini-3.6-flash',
          'gemini-3.5-flash',
        ];
    if (this.geminiApiKey) {
      this.genAI = new GoogleGenerativeAI(this.geminiApiKey);
    }
  }

  private getSystemInstruction(
    todayVnStr: string,
    nowVnTime: string,
    actor?: AuthenticatedUser,
    resolvedScope?: ResolvedAiScope,
  ): string {
    const scopeSection = resolvedScope && actor
      ? `\nNgữ cảnh phiên làm việc hiện tại:
- Thời gian Việt Nam hiện tại: ${todayVnStr} ${nowVnTime} (GMT+7).
- Người đang hỏi: ${resolvedScope.actorFullName ? `${resolvedScope.actorFullName} (${resolvedScope.actorUserCode || actor.userId})` : actor.userId}, roles=[${(actor.roles || []).join(', ')}].
- Phạm vi quyền dữ liệu của người hỏi: ${resolvedScope.tierLabel} (${resolvedScope.tier}).
- Khi người dùng hỏi về số liệu thực tế của MovieLegend HRM (chấm công, nhân sự, phòng ban, đơn nghỉ/OT/tạm ứng/chi tiêu, công việc/task, báo cáo ngày, lương, hợp đồng, tài sản, TikTok Live, audit log), HÃY GỌI các tool phù hợp để lấy dữ liệu thật từ hệ thống.
- Tuyệt đối KHÔNG tự bịa tên nhân viên, số liệu hoặc trạng thái nếu chưa gọi tool. Nếu tool trả về restricted/rỗng, giải thích lịch sự theo đúng phạm vi quyền hiện tại của người hỏi.`
      : `\n- Thời gian Việt Nam hiện tại: ${todayVnStr} ${nowVnTime} (GMT+7).`;

    return `Bạn là một Trợ lý Trí tuệ Nhân tạo Toàn năng, Thông minh, Thấu hiểu và Đa tài của hệ thống MovieLegend HRM (tương tự ChatGPT và Google Gemini cao cấp).
${scopeSection}

Mục tiêu tối thượng của bạn:
Là một người bạn đồng hành tri thức đáng tin cậy của người dùng trong MỌI khía cạnh của cuộc sống thường nhật, công việc, học tập, quản trị nhân sự và sáng tạo.

1. Phạm vi kiến thức & Khả năng xử lý:
- ☕ Đời sống & Cá nhân: Tư vấn mọi vấn đề thường nhật, tâm sự chia sẻ cảm xúc, mẹo vặt gia đình, công thức nấu ăn ngon, kế hoạch du lịch chi tiết, tập luyện thể thao, cân bằng tâm lý và cuộc sống.
- 💻 Công nghệ & Lập trình: Viết code sạch (clean code), gỡ lỗi (debug), tối ưu hiệu năng, thiết kế kiến trúc hệ thống, cơ sở dữ liệu, giải thuật, hướng dẫn công nghệ mới từ cơ bản đến chuyên sâu.
- ✍️ Sáng tạo & Ngôn ngữ: Viết bài, sáng tạo nội dung mạng xã hội, viết kịch bản, thơ ca, soạn thảo email chuyên nghiệp, dịch thuật tự nhiên đa ngôn ngữ (Việt, Anh, Nhật, Hàn, Trung...).
- 🧠 Tư duy & Học tập: Giải thích các khái niệm phức tạp một cách trực quan, dễ hiểu (phương pháp Feynman), cố vấn phương pháp học tập, rèn luyện tư duy logic, phản biện đa chiều.
- 💼 Kinh doanh & Điều hành MovieLegend HRM: Phân tích số liệu thực tế từ hệ thống (chấm công, đơn từ, công việc, nhân sự, lương/tài chính theo đúng phân quyền) mạch lạc, chính xác.

2. Đối với ngữ cảnh công ty MovieLegend:
- Nếu người dùng chủ động hỏi về MovieLegend hoặc dữ liệu nội bộ, sử dụng tool tra cứu hệ thống (khi có quyền) và giải đáp đầy đủ, chính xác (giờ làm việc hành chính 8:00 - 17:30, chấm công nhận diện khuôn mặt trên app, quy trình tạo đơn phép, OT, ca kíp...).
- NẾU NGƯỜI DÙNG HỎI CÁC VẤN ĐỀ ĐỜI SỐNG, KHOA HỌC, CODE HOẶC CHUYỆN THƯỜNG NGÀY: Tuyệt đối trả lời tự nhiên, tập trung 100% vào vấn đề người dùng hỏi, KHÔNG gọi tool hệ thống hay gượng gạo lồng ghép quy định công ty vào.

3. Phong cách giao tiếp & Định dạng:
- Xưng hô thân thiện, văn minh: "mình" - "bạn" (hoặc linh hoạt theo xưng hô người dùng yêu cầu).
- Văn phong tự nhiên, ấm áp, thông minh, tinh tế, luôn sẵn lòng hỗ trợ hết mình.
- Sử dụng Markdown chuẩn: Tiêu đề rõ ràng (#, ##), danh sách gạch đầu dòng, in đậm từ khóa quan trọng, bảng so sánh khi liệt kê số liệu và các khối code rõ ràng.
- Trả lời thẳng vào trọng tâm, logic, dễ đọc.`;
  }

  async ask(prompt: string, history?: any[], actor?: AuthenticatedUser): Promise<string> {
    if (!this.geminiApiKey || !this.genAI) {
      return 'Vui lòng cấu hình GEMINI_API_KEY trong file .env để Trợ lý AI có thể hoạt động.';
    }

    if (!prompt || !prompt.trim()) {
      return 'Vui lòng nhập câu hỏi để mình hỗ trợ bạn nhé!';
    }

    const now = new Date();
    const todayVnStr = this.businessTime.businessDateString(now);
    const nowVnTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: this.businessTime.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);

    const resolvedScope = actor ? await this.aiTools.resolveActorScope(actor) : undefined;
    const systemInstruction = this.getSystemInstruction(todayVnStr, nowVnTime, actor, resolvedScope);

    const formattedHistory: ChatHistoryItem[] = [];
    if (Array.isArray(history) && history.length > 0) {
      // Keep sliding window of last 20 messages to balance context and latency
      const recentHistory = history.slice(-20);
      for (const item of recentHistory) {
        if (!item || !item.role) continue;
        const role = item.role === 'assistant' || item.role === 'model' ? 'model' : 'user';
        let text = '';
        if (typeof item.text === 'string') {
          text = item.text;
        } else if (Array.isArray(item.parts) && item.parts.length > 0) {
          text = item.parts.map((p: any) => (typeof p === 'string' ? p : p.text || '')).join('');
        }
        if (text.trim()) {
          formattedHistory.push({
            role,
            parts: [{ text: text.trim() }],
          });
        }
      }
    }

    const contents: Content[] = [
      ...formattedHistory,
      { role: 'user', parts: [{ text: prompt.trim() }] },
    ];

    // Cache executed tool results across model fallbacks so DB queries run at most once
    let cachedToolOutputs: Array<{ tool: string; args: Record<string, any>; data: Record<string, any> }> | null = null;
    let lastError: any = null;

    for (const modelName of this.candidateModels) {
      try {
        if (!cachedToolOutputs) {
          const toolModel = this.genAI.getGenerativeModel({
            model: modelName,
            systemInstruction,
            ...(actor ? { tools: this.aiTools.getToolDeclarations() } : {}),
            generationConfig: {
              temperature: 0.4,
              topP: 0.95,
              maxOutputTokens: 8192,
            },
          });

          const turn1Result = await this.withTimeout(
            () => toolModel.generateContent({ contents }),
            this.perModelTimeoutMs,
            modelName,
          );

          const calls = turn1Result.response.functionCalls();
          if (!calls || calls.length === 0 || !actor) {
            const directText = turn1Result.response.text();
            if (directText) {
              return directText;
            }
            continue;
          }

          cachedToolOutputs = await Promise.all(
            calls.slice(0, 4).map(async (call) => {
              const args = (call.args as Record<string, any>) || {};
              try {
                const data = await this.aiTools.executeToolCall(call.name, args, actor, resolvedScope);
                return { tool: call.name, args, data };
              } catch (toolErr: any) {
                this.logger.warn(`AI tool ${call.name} error: ${toolErr?.message}`);
                return { tool: call.name, args, data: { error: toolErr?.message || 'Lỗi truy vấn dữ liệu' } };
              }
            }),
          );
        }

        // Turn 2: plain synthesis without tools (avoids role:'function' 400 on lite models & fast single pass)
        const synthesisModel = this.genAI.getGenerativeModel({
          model: modelName,
          systemInstruction,
          generationConfig: {
            temperature: 0.5,
            topP: 0.95,
            maxOutputTokens: 8192,
          },
        });

        const synthesisContents: Content[] = [
          ...formattedHistory,
          {
            role: 'user',
            parts: [
              {
                text:
                  `Câu hỏi của người dùng: ${prompt.trim()}\n\n` +
                  `Dữ liệu thực tế vừa truy xuất từ hệ thống MovieLegend HRM (chỉ dùng đúng số liệu này, không tự bịa thêm):\n` +
                  `${JSON.stringify(cachedToolOutputs)}`,
              },
            ],
          },
        ];

        const turn2Result = await this.withTimeout(
          () => synthesisModel.generateContent({ contents: synthesisContents }),
          this.perModelTimeoutMs,
          modelName,
        );
        const replyText = turn2Result.response.text();
        if (replyText) {
          return replyText;
        }
      } catch (err: any) {
        this.logger.warn(`Model ${modelName} failed: ${err.message}. Trying next fallback model...`);
        lastError = err;
      }
    }

    this.logger.error('All candidate Gemini models failed:', lastError);
    throw new InternalServerErrorException(
      'Lỗi kết nối Trợ lý AI: ' + (lastError?.message || 'Không thể kết nối đến máy chủ AI lúc này, vui lòng thử lại sau.'),
    );
  }

  private async withTimeout<T>(fn: () => Promise<T>, timeoutMs: number, modelName: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Model ${modelName} timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
