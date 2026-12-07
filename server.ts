import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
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

// 访问密码门禁:状态存项目根 .access.json,已被 .gitignore 覆盖
const GATE_FILE = process.env.GATE_FILE || path.resolve(__dirname, '.access.json');
const GATE_TTL_MS = 12 * 60 * 60 * 1000;
const gateSessions = new Map<string, number>();

type GateState = { enabled: boolean; hash: string };

function loadGate(): GateState {
  try {
    const raw = JSON.parse(fs.readFileSync(GATE_FILE, 'utf8'));
    return { enabled: Boolean(raw.enabled), hash: String(raw.hash || '') };
  } catch {
    return { enabled: false, hash: '' };
  }
}

function saveGate(next: GateState): void {
  fs.writeFileSync(GATE_FILE, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 });
  // mode 只在文件新建时生效;Windows 上 chmod 是空操作,失败不影响功能
  try {
    fs.chmodSync(GATE_FILE, 0o600);
  } catch {
    undefined;
  }
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.pbkdf2Sync(password, salt, 120000, 32, 'sha256').toString('hex');
  return `pbkdf2$120000$${salt}$${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [algo, iterations, salt, expected] = stored.split('$');
  if (algo !== 'pbkdf2' || !iterations || !salt || !expected) return false;
  const derived = crypto.pbkdf2Sync(password, salt, Number(iterations), 32, 'sha256').toString('hex');
  return crypto.timingSafeEqual(Buffer.from(derived, 'hex'), Buffer.from(expected, 'hex'));
}

function sessionAlive(req: Request): boolean {
  const match = /(?:^|;\s*)aurum_gate=([0-9a-f]+)/.exec(req.headers.cookie || '');
  if (!match) return false;
  const expiresAt = gateSessions.get(match[1]);
  if (!expiresAt) return false;
  if (expiresAt < Date.now()) {
    gateSessions.delete(match[1]);
    return false;
  }
  return true;
}

function openSession(res: Response): void {
  const token = crypto.randomBytes(24).toString('hex');
  gateSessions.set(token, Date.now() + GATE_TTL_MS);
  res.setHeader('Set-Cookie', `aurum_gate=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${GATE_TTL_MS / 1000}`);
}

const GATE_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>访问验证 · AurumQuant</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FAF8F4;color:#1c1917;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}</style>
</head><body><form id="f" style="width:300px;padding:28px;border:1px solid rgba(120,53,15,.15);border-radius:16px;background:#FFFDF9">
<div style="font-size:16px;font-weight:700">AurumQuant</div>
<div style="margin:2px 0 18px;font-size:12px;color:#b45309">输入访问密码</div>
<input id="p" type="password" autocomplete="current-password" required autofocus
 style="width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid rgba(120,53,15,.2);border-radius:9px;font-size:13px">
<p id="e" style="min-height:18px;margin:8px 0 0;font-size:12px;color:#b91c1c"></p>
<button type="submit" style="width:100%;margin-top:6px;padding:10px;border:0;border-radius:9px;background:#d97706;color:#fff;font-size:13px;font-weight:600;cursor:pointer">进入控制台</button>
</form><script>
document.getElementById('f').addEventListener('submit',async(e)=>{e.preventDefault();
const p=document.getElementById('p'),err=document.getElementById('e');err.textContent='';
const r=await fetch('/api/gate/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:p.value})});
if(r.ok){location.href='/';return}
const d=await r.json().catch(()=>({}));err.textContent=d.error||'验证失败';p.select();});
</script></body></html>`;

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

  let gate = loadGate();

  app.get('/gate', (_req: Request, res: Response) => {
    res.type('html').send(GATE_PAGE);
  });

  app.post('/api/gate/login', express.json({ limit: '4kb' }), (req: Request, res: Response) => {
    if (!(gate.enabled && gate.hash)) {
      res.status(200).json({ ok: true, enabled: false });
      return;
    }
    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, gate.hash)) {
      res.status(401).json({ error: '密码不正确' });
      return;
    }
    openSession(res);
    res.status(200).json({ ok: true });
  });

  app.post('/api/gate/logout', (_req: Request, res: Response) => {
    gateSessions.clear();
    res.setHeader('Set-Cookie', 'aurum_gate=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.status(200).json({ ok: true });
  });

  app.use((req: Request, res: Response, next: () => void) => {
    if (!(gate.enabled && gate.hash) || sessionAlive(req)) {
      next();
      return;
    }
    if (req.path === '/api/health' || req.path === '/gate') {
      next();
      return;
    }
    if (req.path.startsWith('/api/')) {
      res.status(401).json({ error: '未登录或会话已过期，请重新登录' });
      return;
    }
    if (req.method === 'GET' && !req.path.includes('.')) {
      res.redirect('/gate');
      return;
    }
    next();
  });

  app.get('/api/gate', (_req: Request, res: Response) => {
    res.json({ enabled: Boolean(gate.enabled && gate.hash), has_password: Boolean(gate.hash) });
  });

  app.post('/api/gate', express.json({ limit: '4kb' }), (req: Request, res: Response) => {
    const enabled = Boolean(req.body?.enabled);
    const password = String(req.body?.password || '');
    if (enabled && !password && !gate.hash) {
      res.status(400).json({ error: '开启访问密码前请先设置密码' });
      return;
    }
    if (password && password.length < 4) {
      res.status(400).json({ error: '密码至少 4 位' });
      return;
    }
    gate = { enabled, hash: password ? hashPassword(password) : gate.hash };
    saveGate(gate);
    openSession(res);
    res.json({ ok: true, enabled: Boolean(gate.enabled && gate.hash), has_password: Boolean(gate.hash) });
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
    app.use((_req: Request, res: Response) => {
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
