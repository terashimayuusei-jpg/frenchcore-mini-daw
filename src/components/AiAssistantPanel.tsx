import React, { useState } from 'react';
import { runDawAiCommand } from '../ai/geminiClient';
import { useProjectStore } from '../store/useProjectStore';
import type { RemixProject } from '../types/project';

interface ChatItem {
  id: string;
  prompt: string;
  reply: string;
  actionLogs: string[];
  error?: string;
  beforeSnapshot?: RemixProject;
}

const API_KEY_STORAGE = 'frenchcore_daw_gemini_api_key';
const MODEL_STORAGE = 'frenchcore_daw_gemini_model';

const QUICK_PROMPTS = [
  {
    label: '4つ打ちKick＋裏打ちBass (1〜4小節)',
    text: '1〜4小節に4つ打ちのKick（スロットA）と、Fマイナーの裏拍オクターブBassを打ち込んで。',
  },
  {
    label: 'ビルドアップ作成 (5〜8小節)',
    text: '5〜8小節にBuildupマーカーを置き、riser-noiseとsnare-buildupを配置して、8小節目に16分音符のピッチ上昇Kickロールを入れて。',
  },
  {
    label: 'Dropメロディ＋コード (9〜16小節)',
    text: '9小節目にDropマーカーを置き、9〜16小節に4つ打ちKick、Fマイナーの疾走感あるLeadメロディ、Bass、supersaw-chordsと9小節頭のimpactを打ち込んで。ChordsとNoiseはPunchカーブで85%サイドチェインして。',
  },
];

export const AiAssistantPanel: React.FC = () => {
  const loadProject = useProjectStore((s) => s.loadProject);

  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [apiKey, setApiKey] = useState<string>(
    () => localStorage.getItem(API_KEY_STORAGE) ?? ''
  );
  const [model, setModel] = useState<string>(
    () => localStorage.getItem(MODEL_STORAGE) ?? 'gemini-2.5-flash'
  );
  const [prompt, setPrompt] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [history, setHistory] = useState<ChatItem[]>([]);

  const handleSaveSettings = (nextKey: string, nextModel: string) => {
    setApiKey(nextKey);
    setModel(nextModel);
    localStorage.setItem(API_KEY_STORAGE, nextKey);
    localStorage.setItem(MODEL_STORAGE, nextModel);
  };

  const handleSend = async (customPrompt?: string) => {
    const text = (customPrompt ?? prompt).trim();
    if (!text || loading) return;

    if (!apiKey.trim()) {
      setIsOpen(true);
      setShowSettings(true);
      return;
    }

    setLoading(true);
    setPrompt('');

    // 実行前のプロジェクトをスナップショット保存（1クリック復元用）
    const beforeSnapshot = structuredClone(useProjectStore.getState().project);

    try {
      const result = await runDawAiCommand({
        apiKey,
        model,
        prompt: text,
      });
      setHistory((prev) => [
        {
          id: crypto.randomUUID(),
          prompt: text,
          reply: result.replyText,
          actionLogs: result.actionLogs,
          beforeSnapshot: result.actionLogs.length > 0 ? beforeSnapshot : undefined,
        },
        ...prev,
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setHistory((prev) => [
        {
          id: crypto.randomUUID(),
          prompt: text,
          reply: '',
          actionLogs: [],
          error: msg,
        },
        ...prev,
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleRevert = (snapshot: RemixProject) => {
    loadProject(structuredClone(snapshot));
  };

  return (
    <div className="bg-neutral-900 border border-indigo-500/40 rounded-xl overflow-hidden text-xs">
      {/* ヘッダーバー */}
      <div className="px-3 py-2 bg-neutral-950/80 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          className="flex items-center gap-2 text-left font-bold text-indigo-300 hover:text-indigo-200"
        >
          <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/50 text-[10px]">
            AI
          </span>
          <span>Gemini 自動打ち込みアシスタント</span>
          <span className="text-[10px] text-neutral-400 font-normal">
            {isOpen ? '▲ 閉じる' : '▼ 開く'}
          </span>
        </button>

        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono text-neutral-400 hidden sm:inline">
            {apiKey ? `Model: ${model}` : 'APIキー未設定'}
          </span>
          <button
            type="button"
            onClick={() => {
              setIsOpen(true);
              setShowSettings((v) => !v);
            }}
            className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-[10px] text-neutral-200"
          >
            API設定
          </button>
        </div>
      </div>

      {/* 本体 */}
      {isOpen && (
        <div className="p-3 space-y-3 border-t border-neutral-800">
          {/* API設定エリア */}
          {(showSettings || !apiKey) && (
            <div className="p-2.5 rounded-lg bg-neutral-950 border border-neutral-800 space-y-2">
              <div className="text-[11px] font-semibold text-neutral-300">
                Gemini API 設定（このブラウザの localStorage にのみ保存されます）
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => handleSaveSettings(e.target.value, model)}
                  placeholder="AIzaSy... (Gemini API Key)"
                  className="sm:col-span-2 px-2.5 py-1.5 rounded bg-neutral-900 border border-neutral-700 text-neutral-100 font-mono text-[11px]"
                />
                <select
                  value={model}
                  onChange={(e) => handleSaveSettings(apiKey, e.target.value)}
                  className="px-2 py-1.5 rounded bg-neutral-900 border border-neutral-700 text-neutral-100 text-[11px]"
                >
                  <option value="gemini-2.5-flash">gemini-2.5-flash (高速・推奨)</option>
                  <option value="gemini-2.5-pro">gemini-2.5-pro (高精度)</option>
                  <option value="gemini-2.0-flash">gemini-2.0-flash</option>
                </select>
              </div>
            </div>
          )}

          {/* お試しクイック指示ボタン */}
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp.label}
                type="button"
                disabled={loading}
                onClick={() => handleSend(qp.text)}
                className="px-2 py-1 rounded bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/40 text-indigo-200 text-[10px] disabled:opacity-50"
              >
                + {qp.label}
              </button>
            ))}
          </div>

          {/* プロンプト入力欄 */}
          <div className="flex gap-2">
            <textarea
              rows={2}
              value={prompt}
              disabled={loading}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="例：1〜8小節に4つ打ちKickとAマイナーのリードメロディを打ち込んで（Enterで実行 / Shift+Enterで改行）"
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-700 text-neutral-100 text-xs resize-none focus:outline-none focus:border-indigo-400"
            />
            <button
              type="button"
              disabled={loading || !prompt.trim()}
              onClick={() => void handleSend()}
              className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-white font-bold shrink-0"
            >
              {loading ? '生成中...' : '実行'}
            </button>
          </div>

          {/* 実行履歴 */}
          {history.length > 0 && (
            <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
              {history.map((item) => (
                <div
                  key={item.id}
                  className="p-2.5 rounded-lg bg-neutral-950 border border-neutral-800 space-y-1.5"
                >
                  <div className="text-neutral-300 font-medium">
                    指示: {item.prompt}
                  </div>
                  {item.error ? (
                    <div className="text-red-400 text-[11px]">{item.error}</div>
                  ) : (
                    <>
                      <div className="text-neutral-200 whitespace-pre-wrap text-[11px]">
                        {item.reply}
                      </div>
                      {item.actionLogs.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pt-1">
                          {item.actionLogs.map((log, i) => (
                            <span
                              key={i}
                              className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10px]"
                            >
                              ✓ {log}
                            </span>
                          ))}
                          {item.beforeSnapshot && (
                            <button
                              type="button"
                              onClick={() => handleRevert(item.beforeSnapshot!)}
                              className="ml-auto px-2 py-0.5 rounded bg-neutral-800 hover:bg-amber-600/30 border border-amber-500/50 text-amber-300 text-[10px] font-semibold"
                            >
                              この操作の前に戻す
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};