import {
  buildProjectSummary,
  DAW_FUNCTION_DECLARATIONS,
  executeDawToolCall,
} from './dawTools';

export interface AiTurnResult {
  replyText: string;
  actionLogs: string[];
}

const SYSTEM_INSTRUCTION = `あなたは Frenchcore / EDM 制作に特化したブラウザDAWのAI作曲アシスタントです。
ユーザーからの自然言語の指示に対して、用意されたツール（Function Calling）を呼び出して楽曲データを直接打ち込んでください。

【重要なルール】
1. 1小節 = 4拍です。startBar は「1始まり」です（1小節目=1、5小節目=5、9小節目=9）。
2. beatOffset は指定した startBar の先頭からの相対拍です（1小節目の1拍目=0, 2拍目=1, 3拍目=2, 4拍目=3, 2小節目の1拍目=4）。
3. 4つ打ちキックは beatOffset: 0, 1, 2, 3, 4, 5... のように全拍へ配置します。
4. MIDIノート番号の目安:
   - Bass (24〜60): C2=36, D2=38, Eb2=39, E2=40, F2=41, G2=43, Ab2=44, A2=45, Bb2=46, C3=48, F3=53
   - Lead (36〜96): C4=60, D4=62, Eb4=63, E4=64, F4=65, G4=67, Ab4=68, A4=69, Bb4=70, C5=72, F5=77
   - Fマイナースケール: F(65), G(67), Ab(68), Bb(70), C(72), Db(73), Eb(75), F(77)
   - Aマイナースケール: A(69), B(71), C(72), D(74), E(76), F(77), G(79), A(81)
5. 複数トラックの指示（例: Kick + Bass + Lead + FX）は、1回の応答で必要なツールをすべて並列呼び出ししてください。
6. 返答は日本語で簡潔にしてください。`;

interface GeminiPart {
  text?: string;
  functionCall?: {
    name: string;
    args?: Record<string, unknown>;
  };
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
    };
  }>;
  error?: {
    message?: string;
    status?: string;
  };
}

export async function runDawAiCommand(options: {
  apiKey: string;
  model: string;
  prompt: string;
}): Promise<AiTurnResult> {
  const { apiKey, model, prompt } = options;
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('Gemini APIキーが未入力です。右上の「API設定」から入力してください。');
  }

  const projectSummary = buildProjectSummary();
  const userContent = `【現在のDAWプロジェクト状態】\n${projectSummary}\n\n【ユーザーからの指示】\n${prompt}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(trimmedKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: SYSTEM_INSTRUCTION }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userContent }],
        },
      ],
      tools: [
        {
          functionDeclarations: DAW_FUNCTION_DECLARATIONS,
        },
      ],
      toolConfig: {
        functionCallingConfig: {
          mode: 'AUTO',
        },
      },
      generationConfig: {
        temperature: 0.7,
      },
    }),
  });

  const data = (await res.json()) as GeminiResponse;

  if (!res.ok || data.error) {
    const detail = data.error?.message ?? `HTTP ${res.status}`;
    throw new Error(`Gemini APIエラー: ${detail}`);
  }

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const textChunks: string[] = [];
  const actionLogs: string[] = [];

  for (const part of parts) {
    if (part.text) {
      textChunks.push(part.text);
    }
    if (part.functionCall) {
      const log = executeDawToolCall(
        part.functionCall.name,
        part.functionCall.args ?? {}
      );
      actionLogs.push(log);
    }
  }

  const replyText =
    textChunks.join('\n').trim() ||
    (actionLogs.length > 0
      ? `${actionLogs.length}件の打ち込み操作を実行しました。再生して確認してみてください。`
      : '操作は実行されませんでした。小節番号やトラック名を含めて指示してみてください。');

  return { replyText, actionLogs };
}