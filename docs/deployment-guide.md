# 部署手册:单台 VPS + systemd + nginx 反代

只有这一种部署方式。没有 Docker、没有 K8s、没有托管平台。

## 1. 形态

```
公网 → nginx :443 (TLS) → 127.0.0.1:3000 (Node 网关 + Vite 产物)
                              └→ 127.0.0.1:8001 (Python 引擎,由 Node 拉起)
                                   └→ /var/lib/aurumquant/trading.db
```

- 唯一公网入口是 nginx。3000 与 8001 只绑回环(`HOST` 默认 `127.0.0.1`,Python 侧写死回环)。
- Node 进程由 systemd 托管;Python 是它的子进程,退出后 Node 1.5s 自动重启它。
- 数据只有一份 SQLite 文件,备份 = 拷贝该文件。

## 2. 服务器准备

```bash
sudo apt update && sudo apt install -y python3 nginx certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
node -v   # 必须 >= 22.18:网关直接以 node 运行 server.ts,依赖内置类型擦除
sudo useradd -r -m -d /opt/aurumquant aurumquant
sudo mkdir -p /var/lib/aurumquant && sudo chown aurumquant:aurumquant /var/lib/aurumquant
```

## 3. 部署代码与依赖

```bash
sudo -u aurumquant git clone <repo> /opt/aurumquant/app
cd /opt/aurumquant/app
sudo -u aurumquant npm ci
sudo -u aurumquant npm run build          # 产出 dist/,生产环境由 Express 静态托管
```

## 4. 环境文件

```bash
sudo -u aurumquant cp .env.example /opt/aurumquant/app/.env
sudo -u aurumquant chmod 600 /opt/aurumquant/app/.env
sudo -u aurumquant vi /opt/aurumquant/app/.env
```

必填值与检查:

| 键 | 生产值 | 说明 |
|---|---|---|
| `NODE_ENV` | `production` | 必须以生产模式运行,否则会启用 Vite 开发中间件 |
| `HOST` | `127.0.0.1` | 不许写 `0.0.0.0` |
| `PORT` | `3000` | 与 nginx `proxy_pass` 一致 |
| `PYTHON_BACKEND_PORT` | `8001` | 回环端口,不对外 |
| `TRADING_DB_PATH` | `/var/lib/aurumquant/trading.db` | 独立目录,便于备份与权限隔离 |
| `APP_URL` | `https://your-domain` | 反代域名 |
| `GEMINI_API_KEY` | 真实密钥 | 不填则审核退化为规则兜底 |

访问口令不在环境变量里:上线后在控制台「连接与系统配置 → Gateway → 访问密码」开启,状态落在 `/opt/aurumquant/app/.access.json`,该文件已在 `.gitignore`。**上公网前必须开启**,否则等于公开控制台(能改 API key、能下单)。

上传前自检:角色不是开发、数据库不指向本机临时路径、必填键不为空、`.env` 权限 600。`.env` 已在 `.gitignore`,永不进 Git。

## 5. systemd

`/etc/systemd/system/aurumquant.service`:

```ini
[Unit]
Description=AurumQuant AI Trading console
After=network-online.target

[Service]
Type=simple
User=aurumquant
WorkingDirectory=/opt/aurumquant/app
EnvironmentFile=/opt/aurumquant/app/.env
ExecStart=/usr/bin/node server.ts
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/aurumquant

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now aurumquant
sudo systemctl status aurumquant --no-pager
```

## 6. nginx

`/etc/nginx/sites-available/aurumquant`:

```nginx
server {
    listen 443 ssl http2;
    server_name your-domain.example;

    # SSE 必须关闭缓冲,读超时大于前端 15s 心跳间隔
    location /api/stream {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}

server {
    listen 80;
    server_name your-domain.example;
    return 301 https://$host$request_uri;
}
```

```bash
sudo ln -s /etc/nginx/sites-available/aurumquant /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d your-domain.example
```

## 7. 上线验收

按顺序做完,任何一步失败就停:

```bash
# 1) 进程在跑,没有重启循环
sudo systemctl status aurumquant --no-pager | grep -E "Active:|Main PID:"
# 2) 本机健康检查:精确 200
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/health
# 3) 经反代拿到同一次结果:精确 200
curl -s -o /dev/null -w "%{http_code}\n" https://your-domain.example/api/health
# 4) 数据库与引擎端口没有挂在公网(应无输出)
ss -lntp | grep -E ":3000|:8001" | grep -v 127.0.0.1
# 5) 日志末尾没有启动失败
sudo journalctl -u aurumquant -n 50 --no-pager | tail -20
# 6) 访问口令已开启:未带 cookie 访问 API 必须是 401
curl -s -o /dev/null -w "%{http_code}\n" https://your-domain.example/api/snapshot
```

Web 入口另测:浏览器打开 `https://your-domain.example/` 应返回 200 并渲染拓扑页,行情数字在跳动(SSE 通)。

## 8. 备份与恢复

`sudo crontab -e` 加一行,每周日 00:00 备份,保留最近 8 份:

```cron
0 0 * * 0 sqlite3 /var/lib/aurumquant/trading.db ".backup '/var/backups/aurumquant/trading-$(date +\%F).db'" && ls -1t /var/backups/aurumquant/trading-*.db | tail -n +9 | xargs -r rm --
```

恢复会覆盖现有数据,**执行前必须停下来确认**:

```bash
sudo systemctl stop aurumquant
sudo cp /var/backups/aurumquant/trading-<date>.db /var/lib/aurumquant/trading.db
sudo chown aurumquant:aurumquant /var/lib/aurumquant/trading.db
sudo systemctl start aurumquant
```

`.access.json`(访问口令哈希)与数据库一起备份,恢复时一并放回,否则门禁状态退回关闭:

```bash
cp /opt/aurumquant/app/.access.json /var/backups/aurumquant/access-$(date +%F).json
```

## 9. 升级

```bash
cd /opt/aurumquant/app
sudo -u aurumquant git pull
sudo -u aurumquant npm ci && sudo -u aurumquant npm run build
sudo systemctl restart aurumquant
# 迁移由启动时的 init_db 自动执行;回滚则 git checkout <上一个 commit> 后重复上面三步
```

## 10. 本机开发

```bash
npm install
cp .env.example .env
npm run dev            # 自动拉起 Python,默认 127.0.0.1:3000
npm run verify         # 类型检查 + 单测 + 端到端(精确状态码与读写回查)
```

Windows 上 `python3` 不存在,`.env` 里设 `PYTHON_BIN=C:/path/to/.venv/Scripts/python.exe`;Linux 留空即可。
