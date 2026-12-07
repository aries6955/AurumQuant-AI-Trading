import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const PYTHON_PORT = Number(process.env.PYTHON_BACKEND_PORT || 8001);
// Windows 没有 python3 别名,可用 PYTHON_BIN 指向 .venv 里的解释器
const PYTHON_BIN =
  process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');

let pythonProc: ChildProcess | null = null;
let shuttingDown = false;

function startPythonBackend(): void {
  if (shuttingDown) return;
  const scriptPath = path.resolve(__dirname, 'backend', 'app.py');
  pythonProc = spawn(PYTHON_BIN, ['-u', scriptPath], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      PYTHON_BACKEND_PORT: String(PYTHON_PORT),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  pythonProc.stdout?.on('data', (chunk: Buffer) => {
    process.stdout.write(chunk);
  });
  pythonProc.stderr?.on('data', (chunk: Buffer) => {
    process.stderr.write(chunk);
  });

  pythonProc.on('error', (err: Error) => {
    console.error(`[gateway] 无法启动 Python 解释器 "${PYTHON_BIN}": ${err.message}`);
    console.error('[gateway] 请安装 Python 3,或用 PYTHON_BIN 指向解释器路径(例如 .venv/Scripts/python.exe)');
  });

  pythonProc.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[gateway] Python engine exited (${code}), restarting in 1.5s...`);
      setTimeout(startPythonBackend, 1500);
    }
  });
}

async function waitForPythonReady(maxMs = 6000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const ok = await new Promise<boolean>((resolve) => {
      const req = http.get(`http://127.0.0.1:${PYTHON_PORT}/api/health`, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on('error', () => resolve(false));
      req.setTimeout(500, () => {
        req.destroy();
        resolve(false);
      });
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 150));
  }
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function mapThinkingLevel(level: string | undefined): ThinkingLevel | undefined {
  switch ((level || '').toUpperCase()) {
    case 'LOW':
      return ThinkingLevel.LOW;
    case 'MEDIUM':
      return ThinkingLevel.MEDIUM;
    case 'HIGH':
      return ThinkingLevel.HIGH;
    default:
      return undefined;
  }
}

function proxyToPython(req: Request, res: Response): void {
  const targetReq = http.request(
    {
      hostname: '127.0.0.1',
      port: PYTHON_PORT,
      path: req.originalUrl,
      method: req.method,
      headers: {
        ...req.headers,
        host: `127.0.0.1:${PYTHON_PORT}`,
      },
    },
    (targetRes) => {
      const status = targetRes.statusCode || 502;
      const isSse = (targetRes.headers['content-type'] || '').includes('text/event-stream');
      res.writeHead(status, targetRes.headers);
      if (isSse && typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }
      targetRes.pipe(res);
    },
  );

  targetReq.on('error', (err) => {
    if (!res.headersSent) {
      res.status(502).json({ error: `Python 后端暂未就绪: ${err.message}` });
    } else {
      res.end();
    }
  });

  req.pipe(targetReq);
}

async function bootstrap(): Promise<void> {
  startPythonBackend();
  await waitForPythonReady();

  const app = express();

  // Internal server-to-server Gemini bridge called exclusively by local Python engine
  app.post('/_internal/gemini', express.json({ limit: '1mb' }), async (req: Request, res: Response) => {
    const remote = req.socket.remoteAddress || '';
    if (!remote.includes('127.0.0.1') && !remote.includes('::1')) {
      res.status(403).json({ ok: false, error: 'Forbidden' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(200).json({
        ok: false,
        error: '服务端尚未配置 GEMINI_API_KEY，请在 Settings > Secrets 中设置或切换为自定义 OpenAI 兼容接口。',
      });
      return;
    }

    try {
      const model = String(req.body?.model || 'gemini-4-hydrogen');
      const prompt = String(req.body?.prompt || '');
      const systemInstruction = String(req.body?.systemInstruction || '');
      const responseMimeType = req.body?.responseMimeType ? String(req.body.responseMimeType) : undefined;
      const tLevel = mapThinkingLevel(req.body?.thinkingLevel);

      const config: Record<string, unknown> = {};
      if (systemInstruction) config.systemInstruction = systemInstruction;
      if (responseMimeType) config.responseMimeType = responseMimeType;
      if (tLevel && model.startsWith('gemini-4')) {
        config.thinkingConfig = { thinkingLevel: tLevel };
      }

      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config,
      });

      res.json({
        ok: true,
        text: response.text || '',
        model,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(200).json({ ok: false, error: msg });
    }
  });

  // Transparently proxy all /api/* endpoints (including /api/stream SSE) to Python 3.11 engine
  app.use('/api', proxyToPython);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`[gateway] Web + Python proxy listening on http://${HOST}:${PORT}`);
  });

  const cleanup = () => {
    shuttingDown = true;
    server.close();
    if (pythonProc && !pythonProc.killed) {
      pythonProc.kill('SIGTERM');
    }
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

bootstrap().catch((err) => {
  console.error('[gateway] Fatal boot error:', err);
  process.exit(1);
});
