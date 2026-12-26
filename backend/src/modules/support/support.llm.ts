import { GoogleGenAI, type Interactions } from '@google/genai';

export interface SupportToolExecutors {
  get_order_status: () => Promise<Record<string, unknown>>;
  get_order_history: () => Promise<Record<string, unknown>>;
  get_dispatch_timeline: () => Promise<Record<string, unknown>>;
  get_live_tracking: () => Promise<Record<string, unknown>>;
}

export type SupportToolName = keyof SupportToolExecutors;

export interface SupportLlmResponse {
  answer: string;
  toolCalls: SupportToolName[];
}

export interface SupportLlmAdapter {
  answerQuestion(params: {
    question: string;
    orderId: string;
    tools: SupportToolExecutors;
  }): Promise<SupportLlmResponse>;
}

const TOOL_DECLARATIONS = [
  {
    type: 'function' as const,
    name: 'get_order_status',
    description: 'Returns the authoritative current order status, payment status, total, and timestamps.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function' as const,
    name: 'get_order_history',
    description: 'Returns the chronological status transition history for the order.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function' as const,
    name: 'get_dispatch_timeline',
    description: 'Returns delivery offer counts (pending/expired/rejected/accepted) and active rider assignment.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function' as const,
    name: 'get_live_tracking',
    description: 'Returns latest assigned rider coordinates and current ETA estimate if available.',
    parameters: { type: 'object', properties: {} },
  },
];

function extractTextFromSteps(steps: Interactions.Step[]): string {
  const chunks: string[] = [];
  for (const step of steps) {
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part.type === 'text' && typeof part.text === 'string') {
          chunks.push(part.text);
        }
      }
    }
  }
  return chunks.join('\n').trim();
}

export function createGeminiSupportAdapter(params: {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
}): SupportLlmAdapter {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const model = params.model ?? 'gemini-2.5-flash';
  const timeoutMs = params.timeoutMs ?? 10_000;

  return {
    async answerQuestion({ question, orderId, tools }) {
      const calledTools: SupportToolName[] = [];

      const history: Interactions.Step[] = [
        {
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: [
                'You are Tomato Live Customer Support.',
                'CRITICAL RULES:',
                '- ALWAYS call the provided tools to read real data for this order BEFORE answering.',
                '- NEVER invent, guess, or assume any status, location, ETA, or delay reason not returned by tools.',
                '- Keep the answer concise, honest, and grounded strictly in tool output.',
                `Order ID: ${orderId}`,
                `User Question: ${question}`,
              ].join('\n'),
            },
          ],
        },
      ];

      const runWithTimeout = async <T>(fn: () => Promise<T>): Promise<T> => {
        let timer: NodeJS.Timeout | undefined;
        try {
          return await Promise.race([
            fn(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('LLM request timed out')), timeoutMs);
            }),
          ]);
        } finally {
          if (timer) clearTimeout(timer);
        }
      };

      // Up to 3 tool-calling turns
      for (let turn = 0; turn < 3; turn++) {
        const response = await runWithTimeout(() =>
          ai.interactions.create({
            model,
            input: history,
            tools: TOOL_DECLARATIONS,
          })
        );

        history.push(...response.steps);

        const toolSteps = response.steps.filter((s) => s.type === 'function_call');
        if (toolSteps.length === 0) {
          const text = extractTextFromSteps(response.steps);
          return {
            answer: text || 'Unable to generate an answer from tool data.',
            toolCalls: calledTools,
          };
        }

        for (const step of toolSteps) {
          const name = step.name as SupportToolName;
          const executor = tools[name];
          let result: Record<string, unknown>;
          if (executor) {
            calledTools.push(name);
            result = await executor();
          } else {
            result = { error: `Unknown tool: ${String(step.name)}` };
          }
          history.push({
            type: 'function_result',
            name: step.name ?? 'unknown',
            call_id: step.id ?? '',
            result: JSON.stringify(result),
          });
        }
      }

      return {
        answer: 'Unable to complete support response within tool call limit.',
        toolCalls: calledTools,
      };
    },
  };
}
