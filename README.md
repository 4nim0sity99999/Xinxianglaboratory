# 心象实验室 · 公测包（无密钥版）

给别人试用的版本。**里面不含任何密钥、密码、授权码和访客记录**，可以放心放到公网上，也可以直接把文件夹发给别人。

和完整部署包的区别：

| | 完整包 | 这个公测包 |
|---|---|---|
| AI 接口密钥 | 有（可直接生成题库） | **无**，需自己填 |
| 后台密码 | 有（默认弱密码） | **无**，默认登不进去 |
| 授权码 / 订单 / 访客记录 | 有真实数据 | **已清空** |
| 题库内容 | 6 套完整 | 6 套完整（一样） |

## 环境要求

- Node.js **18 或以上**（推荐 20 LTS）
- 任何能跑 Node 的机器：自己电脑、云服务器、Docker、PaaS 都行

## 30 秒启动

```bash
# Linux / macOS
chmod +x start.sh && ./start.sh

# Windows
双击 start.bat

# 或者手动
npm install --omit=dev
npm start
```

打开 http://localhost:8787 ，后台在 http://localhost:8787/admin 。

**后台默认是锁死的**（数据库里密码为空，任何密码都登不进去）。要进去看数据，启动时传一个密码：

```bash
ADMIN_PASSWORD='你自己设一个强密码' ./start.sh
```

Windows：

```bat
set ADMIN_PASSWORD=你自己设一个强密码
start.bat
```

设了之后，这个密码**只存在于进程的环境变量里，不写进任何文件**。代价是后台「修改密码」会被它覆盖——想换密码就改环境变量再重启。

如果只是给别人做题、自己不看后台，**什么都不用设**，保持锁定就是最安全的。

## 目录结构

```
deploy-public/
  server/
    index.js     Express 服务：静态文件 + API
    store.js     JSON 文件存储（读写 data/db.json）
    ai.js        AI 生成题库 / 外部内容导入（需要密钥）
  dist/
    index.html   构建产物（JS/CSS 已内联成单文件）
    assets/      原始 js/css，内联后已不引用，留作兜底
  data/
    db.json      题库 + 空的后台设置（无密钥、无密码、无访客数据）
  package.json
  start.sh / start.bat
  Dockerfile
  nginx.conf.example
```

## 环境变量

服务启动时读取，**没有 .env 文件支持**，需要通过命令行或进程管理器传入。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8787` | 监听端口 |
| `ADMIN_PASSWORD` | 空（后台锁定） | 设了才能登录后台。**优先级最高**，会覆盖 `db.json` 里的密码 |

## 想启用 AI 生成题库？

后台「设置 → AI 配置」里填 Base URL、模型名、API Key 就行，兼容 OpenAI 协议的服务都能用（DeepSeek、Moonshot、智谱等）。

**注意**：填了密钥之后，密钥会存进 `data/db.json`，这个包就不再是「无密钥」了。如果要继续把文件夹发给别人，记得先把密钥清掉，或者只发这个原始包、别发你改过的。

公网上暴露的接口里，密钥永远是打码的（返回 `***`），普通访客看不到；但拿到文件的人能看到。

## 数据与备份

所有数据都在 `data/db.json` 一个文件里。**备份它就等于备份整站**。

```bash
cp data/db.json data/db.json.$(date +%Y%m%d).bak
```

注意：

- 单进程写文件，**不要同时起多个实例**，会互相覆盖
- 数据量到几千条时建议换 SQLite / Postgres，现在是全量读写 JSON
- 部署新版本时如果覆盖了 `data/`，线上新增的记录会丢，记得先备份

## 解锁与支付

6 套测试都是「支付 + 授权码」模式，价格 ¥199。这个包里**没有真实支付通道**，弹窗里那个「模拟支付成功（演示用）」按钮点了就直接解锁，不需要付钱。所以访客可以完整走完流程，不会真的扣款。

要接真实支付（虎皮椒 / 微信支付），得改 `server/index.js` 里的 `/api/unlock/pay/*` 三个接口，这块不在公测包范围内。

## 部署到云服务器（systemd）

以 Ubuntu、装在 `/opt/psyche-lab` 为例：

```bash
# 1. 上传
scp -r deploy-public/ user@你的服务器:/opt/psyche-lab

# 2. 装依赖
cd /opt/psyche-lab
npm install --omit=dev

# 3. 注册服务
sudo tee /etc/systemd/system/psyche-lab.service > /dev/null <<'EOF'
[Unit]
Description=Psyche Lab
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/psyche-lab
Environment=PORT=8787
Environment=ADMIN_PASSWORD=换成你的密码
ExecStart=/usr/bin/node server/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now psyche-lab
sudo systemctl status psyche-lab
```

不想开后台就把 `Environment=ADMIN_PASSWORD=...` 那一行删掉。

## 部署到宝塔面板

1. 上传整个文件夹到 `/wwwroot/psyche-lab`
2. 网站 → Node 项目 → 添加，项目目录选这个文件夹
3. 启动命令填 `node server/index.js`，端口 `8787`
4. 反向代理到 80/443，申请证书

## 用 Docker 部署

```bash
docker build -t psyche-lab .
docker run -d --name psyche-lab -p 8787:8787 \
  -e ADMIN_PASSWORD='你的密码' \
  -v $(pwd)/data:/app/data \
  psyche-lab
```

`-v` 把 `data/` 挂出来，容器重建时数据不会丢。

## 部署到 Railway / Render / Zeabur 等

1. 把整个文件夹推到 GitHub 仓库
2. 平台里新建服务，选这个仓库
3. 构建命令 `npm install --omit=dev`，启动命令 `node server/index.js`
4. 平台会自动注入 `PORT`，不用手填
5. 需要后台就在平台的环境变量里设 `ADMIN_PASSWORD`

## 换成自己的短域名

想让别人看到的是 `xinxiang.你的域名.com` 而不是平台分配的地址，需要一层反向代理。完整步骤（Cloudflare Workers 和 Nginx 两套配置）在项目主目录的 `docs/short-domain.md`。

`nginx.conf.example` 是反代配置模板，把域名和上游地址替换掉即可。

## 上线前检查

- [ ] `data/db.json` 里搜一下 `apiKey`，确认是空的
- [ ] 确认包里没有你自己的后台密码（`grep -r adminPassword .`）
- [ ] 已配 HTTPS
- [ ] 试一遍完整流程：首页 → 模拟支付解锁 → 答题 → 结果页
- [ ] 手机打开确认排版正常

## 常见问题

**Q：能不能传到 GitHub Pages / 纯静态托管？**
不能。页面要调 `/api/tests` 拿题目，纯静态托管没有后端，打开是空白。要静态化得把题库打包进前端，同时放弃后台管理和授权码。

**Q：访问显示 403「链接不完整」？**
那是发布平台的网关校验，只出现在 `*.apps.workbuddy.host` 上。自己部署后不会有这个问题。

**Q：后台登不进去？**
默认就是锁定的。启动时加 `ADMIN_PASSWORD='你的密码'`。

**Q：端口被占用？**
改 `PORT` 环境变量，或 `lsof -i:8787` 找占用进程。

**Q：AI 生成题库报错「还没有配置 AI 接口密钥」？**
正常的，这个包刻意不带密钥。到后台「设置 → AI 配置」填自己的。
