
import { GoogleGenAI, Type, Modality } from "@google/genai";
import { Task } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

/**
 * AI PLANNER: Uses Gemini 3 Flash Preview with Google Search 
 */
export const getAISuggestions = async (existingTasks: Task[]): Promise<Partial<Task>[]> => {
  const unfinishedTasks = existingTasks.filter(t => !t.completed).map(t => t.title);
  const prompt = unfinishedTasks.length > 0 
    ? `My current task list: ${unfinishedTasks.join(', ')}. Use Google Search to find up-to-date productivity insights for 2025. Suggest 3 high-impact, actionable tasks that would complement my focus and help me win my day.`
    : `Search for current high-performance habits for 2025. Suggest 3 foundational tasks to start a winning daily routine.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              priority: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
              category: { type: Type.STRING }
            },
            required: ['title', 'priority', 'category']
          }
        },
        systemInstruction: "You are Focura AI. Use Google Search to ensure recommendations are based on 2025 performance data."
      }
    });

    return JSON.parse(response.text || '[]');
  } catch (error) {
    console.error("Focura AI Error:", error);
    return [];
  }
};

/**
 * STRATEGIC DECISION: Uses Gemini 3 Pro Preview with Thinking Mode (32k budget)
 */
export interface FocusRecommendation {
  taskId: string;
  reason: string;
  suggestedDuration: number;
}

export const getBestFocusTask = async (
  tasks: Task[], 
  currentEnergy: 'low' | 'medium' | 'high',
  timeAvailable: number,
  stats: { completedToday: number; focusSessionsToday: number; dailyScore: number }
): Promise<FocusRecommendation | null> => {
  const activeTasks = tasks.filter(t => !t.completed);
  if (activeTasks.length === 0) return null;

  const context = activeTasks.map(t => 
    `- ${t.title} [ID: ${t.id}] (Priority: ${t.priority}, Energy Req: ${t.energy_level})`
  ).join('\n');

  const prompt = `
  OPERATOR STATUS:
  - Energy: ${currentEnergy}
  - Time: ${timeAvailable} min
  - Today's Score: ${stats.dailyScore} (${stats.completedToday} tasks, ${stats.focusSessionsToday} focus cycles)
  
  OBJECTIVES:
  ${context}
  
  Think deeply. Analyze the user's momentum. If their score is low but they have many focus cycles, they are 'drifting'—recommend a high-priority task completion. If they have high tasks but low focus, recommend a deep work session. Provide a definitive 'Next Move'.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-pro-preview',
      contents: prompt,
      config: {
        thinkingConfig: { thinkingBudget: 32768 },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            taskId: { type: Type.STRING },
            reason: { type: Type.STRING },
            suggestedDuration: { type: Type.NUMBER }
          },
          required: ['taskId', 'reason', 'suggestedDuration']
        },
        systemInstruction: "You are the Focura Strategy Engine. Reason through the user's productivity data to maximize their Daily Score and momentum."
      }
    });

    return JSON.parse(response.text || 'null');
  } catch (error) {
    console.error("Strategy Engine Error:", error);
    return null;
  }
};

export const getQuickTip = async (taskTitle: string): Promise<string> => {
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-flash-lite-latest',
      contents: `Tactical advice for: "${taskTitle}". 1 sentence max.`,
    });
    return response.text?.trim() || "Stay focused on the current objective.";
  } catch (e) {
    return "Execute with high intensity.";
  }
};

export const speakGuidance = async (text: string) => {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text: `Say this like a professional focus coach: ${text}` }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (base64Audio) {
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      const audioData = decodeBase64(base64Audio);
      const audioBuffer = await decodeAudioData(audioData, audioContext, 24000, 1);
      const source = audioContext.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(audioContext.destination);
      source.start();
    }
  } catch (error) {
    console.error("TTS Error:", error);
  }
};

function decodeBase64(base64: string) {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function decodeAudioData(data: Uint8Array, ctx: AudioContext, sampleRate: number, numChannels: number): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);
  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}
