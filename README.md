# WorkSpace Town

ออฟฟิศเสมือนจริงแบบ **3D (Three.js)** พร้อมโหมดสลับ **2D (PixiJS)** สำหรับทีมที่ทำงาน WFH รวมระบบเดินคุยงานแบบ Proximity Voice, แชร์หน้าจอสไตล์ Discord, แชทในออฟฟิศ และการลงเวลาทำงาน (WFH Attendance) ไว้ในแอปเดียว

---

## 1. ภาพรวมฟีเจอร์

- **Virtual 3D & 2D Office (`1600x1040` / `50m × 32.5m`)**
  - ค่าเริ่มต้นเป็น **3D Office ด้วย Three.js** (เงาจริง, แสงในอาคาร PBR, ตัวละคร 3D ขยับแขนขา, ผนังกระจกห้องประชุม, โต๊ะทำงานพร้อมจอเรืองแสง, คาเฟ่พื้นไม้) พร้อมปุ่มสลับ **3D / 2D** ในแถบล่าง
  - เดินบังคับตัวละครด้วย `WASD` / ปุ่มลูกศร (สัมพันธ์กับมุมกล้อง 3D) หรือคลิกบนพื้นเพื่อเดิน, **คลิกขวาค้าง หรือกด `Q`/`E`** เพื่อหมุนกล้อง และ **Scroll** เพื่อซูมเข้า-ออก
  - แบ่ง 5 โซน: `reception` (จุดต้อนรับ), `work_zone` (โต๊ะทำงานทีม), `meeting_a` (ห้องประชุม A), `meeting_b` (ห้องประชุม B), `lounge` (โซนพักผ่อนและคาเฟ่) และกดวาร์ปข้ามโซนได้
  - ปรับแต่งชื่อที่แสดง, แผนก, สีตัวละคร, เครื่องประดับ (`none`, `glasses`, `headphones`, `cap`, `coffee`) และกดส่ง Emote (`wave`, `coffee`, `check`, `idea`, `clap`)
- **ระบบสร้างห้องและรหัสห้อง (Multi-Room & Passcode)**
  - กดปุ่มชื่อห้อง (`MAIN`) บนแถบด้านบนเพื่อเปิดหน้าต่าง **เข้าห้องด้วยรหัส / สร้างห้องใหม่**
  - ตั้งชื่อห้อง, กำหนดรหัสห้องเอง (หรือเว้นว่างให้สุ่มรหัส 6 ตัวอักษรอัตโนมัติ), ตั้งรหัสผ่านห้อง (เข้ารหัสด้วย Argon2id) และเลือกได้ว่าจะแสดงในรายการห้องสาธารณะหรือไม่
  - กดปุ่มคัดลอกลิงก์เชิญ (`/?room=CODE`) ส่งให้เพื่อนกดเข้าห้องเดียวกันได้ทันที โดยแยกตัวละคร แชท และวงคุยเสียง/แชร์หน้าจอของแต่ละห้องออกจากกันอย่างอิสระ
- **Discord-style Proximity & Room Voice + Screen Share**
  - คุยเสียงเมื่อเดินเข้าใกล้เพื่อนร่วมงานในระยะ Proximity หรืออยู่ในห้องประชุมเดียวกัน
  - แชร์หน้าจอผ่าน `getDisplayMedia` พร้อมหน้าต่างดูหน้าจอเพื่อนร่วมงานในแอป
  - รองรับทั้ง **LiveKit SFU** (เมื่อตั้งค่า `LIVEKIT_*`) และ **WebRTC P2P Fallback** ผ่าน WebSocket signaling อัตโนมัติเมื่อไม่ได้ตั้งค่า LiveKit
- **WFH Attendance & Export CSV**
  - ลงเวลา 4 ช่วงต่อวันตามเวลา `Asia/Bangkok`: **เข้างาน (`clock_in`) -> พักเที่ยง (`lunch_start`) -> เข้างานรอบบ่าย (`lunch_end`) -> ออกงาน (`clock_out`)**
  - Backend ตรวจลำดับสถานะให้ถูกต้อง และไม่ดีดผู้ใช้เป็น `clocked_out` อัตโนมัติเมื่อ WebSocket หลุดชั่วคราว
  - ดูรายชื่อทีมแบบเรียลไทม์, ดูประวัติย้อนหลังแบบ `เฉพาะฉัน / ทั้งทีม`, คำนวณนาทีทำงานช่วงเช้า/บ่าย/พักเที่ยง และกด **Export CSV** (UTF-8 BOM เปิดภาษาไทยใน Excel ได้ทันที)

---

## 2. สถาปัตยกรรม

| ส่วนประกอบ | เทคโนโลยี | หน้าที่หลัก |
|---|---|---|
| **Backend** | Rust (`axum 0.8`, `tokio`, `sqlx 0.8`) | REST API, JWT Auth (`argon2` + `jsonwebtoken`), WebSocket Presence/Chat/RTC Signaling, เสิร์ฟ static files จาก `FRONTEND_DIST` |
| **Database** | SQLite (`DATABASE_URL`) | เก็บข้อมูลผู้ใช้, ประวัติลงเวลา (`attendance_events`) และข้อความแชท |
| **Frontend & 3D/2D World** | TypeScript, Vite 6, Tailwind CSS v4, **Three.js (r187)**, PixiJS v8 (`pixi.js`), Lucide | หน้าจอ UI, การ์ดลงเวลา, แถบทีม, Dock เสียง/แชร์หน้าจอ, เอนจินออฟฟิศ 3D (ค่าเริ่มต้น) และ 2D |
| **Voice / Screen Share** | `livekit-client` / Browser `RTCPeerConnection` | เชื่อมต่อ LiveKit SFU หรือสลับเป็น WebRTC P2P ผ่าน `/ws` อัตโนมัติตาม `/api/rtc/config` |
| **Reverse Proxy (Prod)** | Caddy 2 (`deploy/Caddyfile`) | ออกใบรับรอง HTTPS อัตโนมัติและ Proxy ทั้ง HTTP และ WebSocket (`/ws`) ไปยัง `app:3001` |

โครงสร้างโฟลเดอร์สำคัญ:

```text
.
├── .env.example              # ตัวอย่างค่า environment variables
├── backend/                  # Rust Axum server + SQLite
├── frontend/                 # TypeScript + Three.js 3D + PixiJS v8 + Tailwind CSS
│   ├── vercel.json           # Config สำหรับ Deploy Frontend ฟรีบน Vercel
│   ├── .env.example          # ตัวอย่าง VITE_API_BASE / VITE_WS_BASE สำหรับแยก Frontend
│   ├── src/game3d/           # เอนจินออฟฟิศ 3D (ฉาก, ตัวละคร 3D, แสงเงา, เอฟเฟกต์, กล้อง)
│   └── src/game/             # ผังออฟฟิศ/collision ที่ใช้ร่วมกัน + เอนจิน 2D (PixiJS)
├── render.yaml               # Blueprint สำหรับ Deploy Rust Backend ฟรีบน Render (Singapore)
├── deploy/
│   ├── Dockerfile            # Multi-stage build (Node 24 -> Rust -> Debian slim)
│   ├── docker-compose.yml    # app + caddy + optional self-hosted livekit
│   ├── Caddyfile             # Reverse proxy + Auto HTTPS
│   └── livekit.yaml          # Config สำหรับโหมด self-hosted LiveKit
└── README.md
```

---

## 3. วิธีรัน Local Dev บน Windows PowerShell

### สิ่งที่ต้องติดตั้งก่อน
- **Rust** (`rustc` / `cargo`)
- **Node.js** (แนะนำ v22 หรือ v24) พร้อม `npm`

> **หมายเหตุสำหรับ Windows PowerShell 5.1:** ใช้ `;` แยกคำสั่งแทน `&&` และใช้ `npm.cmd` / `npx.cmd` หาก PowerShell บล็อก `npm.ps1`

### ขั้นตอนที่ 1: เตรียมไฟล์ `.env`
รันที่โฟลเดอร์รากของโปรเจกต์ (`d:\ProjectGameOnline`):

```powershell
Copy-Item .env.example .env
```

ค่าเริ่มต้นใน `.env.example`:
- `PORT=3001`
- `DATABASE_URL=sqlite://./data/workspace.db`
- `FRONTEND_DIST=../frontend/dist`
- `JWT_SECRET` (ควรเปลี่ยนเป็นข้อความสุ่มยาวๆ ก่อนใช้งานจริง)
- `LIVEKIT_*` เว้นว่างไว้ได้เพื่อใช้โหมด `webrtc_p2p`

### ขั้นตอนที่ 2: รัน Backend (Terminal ที่ 1)
```powershell
cd backend
New-Item -ItemType Directory -Force data | Out-Null
cargo run
```
Backend จะเปิดรับ HTTP และ WebSocket ที่ `http://127.0.0.1:3001` (ตรวจสอบได้ที่ `GET /api/health`)

### ขั้นตอนที่ 3: รัน Frontend Dev Server (Terminal ที่ 2)
```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```
เปิดเบราว์เซอร์ไปที่ `http://localhost:5173` โดย Vite (`frontend/vite.config.ts`) จะ proxy `/api` และ `/ws` ไปยัง `127.0.0.1:3001` ให้อัตโนมัติ

### รัน Automated Checks
```powershell
# ทดสอบ Backend
cd backend
cargo test

# ตรวจ TypeScript และ Build Frontend
cd ..\frontend
npx.cmd tsc --noEmit
npm.cmd run build
```

---

## 4. คู่มือ Host / Deploy จริง (Production)

### ทำไมต้องใช้ HTTPS ใน Production
เบราว์เซอร์อนุญาตให้เปิดไมโครโฟน (`getUserMedia`) และแชร์หน้าจอ (`getDisplayMedia`) เฉพาะบน `https://` หรือ `localhost` เท่านั้น หากเข้าผ่าน `http://<IP>` ระบบเสียงและแชร์หน้าจอจะถูกเบราว์เซอร์บล็อก ดังนั้นใน Production จึงต้องรันผ่าน HTTPS

---

### แบบฟรี 100%: Vercel Hobby (Frontend + HTTPS) + Render Free (Rust WebSocket Backend)

> **หมายเหตุสำคัญเรื่อง Vercel:** แผน **Vercel Hobby (ฟรี)** เหมาะสำหรับโฮสต์หน้าเว็บ **Frontend (`frontend/`)** พร้อม HTTPS ฟรี แต่ Serverless Functions ของ Vercel ไม่รองรับการเปิด **Rust WebSocket ค้างไว้ตลอดเวลา + ไฟล์ SQLite ถาวร** จึงแนะนำให้จับคู่กับ **Render Free (`render.yaml`, โซน Singapore)** สำหรับรัน Rust Backend ฟรี

1. **นำโปรเจกต์ขึ้น GitHub** (Public หรือ Private repo ก็ได้)
2. **Deploy Rust Backend ฟรีบน Render:**
   - เข้า [Render Dashboard](https://dashboard.render.com/) -> **New +** -> **Blueprint** -> เลือก repo ของคุณ
   - Render จะอ่านไฟล์ [`render.yaml`](./render.yaml) และสร้าง Web Service แบบ Docker แผน **Free** โซน **Singapore** ให้อัตโนมัติ
   - เมื่อ Build เสร็จ จะได้ URL เช่น `https://workspace-town-api.onrender.com` (เช็กได้ที่ `/api/health`)
3. **Deploy Frontend ฟรีบน Vercel:**
   - เข้า [Vercel](https://vercel.com/new) -> Import repo เดียวกัน
   - ตั้ง **Root Directory** เป็น `frontend` (ไฟล์ `frontend/vercel.json` ถูกเตรียมไว้แล้ว)
   - เพิ่ม Environment Variable:
     ```env
     VITE_API_BASE=https://workspace-town-api.onrender.com
     ```
     *(ระบบจะแปลง `https://` เป็น `wss://` สำหรับ WebSocket ให้อัตโนมัติ หรือตั้ง `VITE_WS_BASE` แยกก็ได้)*
   - กด **Deploy** -> ได้ลิงก์ `https://<project>.vercel.app` พร้อมเปิดไมค์/แชร์จอทั้งคอมและมือถือได้ทันที!
4. **ข้อจำกัดของแผนฟรีที่ควรทราบ:**
   - Render Free จะพักเครื่อง (sleep) หลังไม่มีคนใช้งาน 15 นาที (เปิดเข้าครั้งแรกหลังพักจะรอตื่น ~30–50 วินาที)
   - ดิสก์บน Render Free เป็นแบบชั่วคราว (ephemeral) ข้อมูล SQLite จะรีเซ็ตเมื่อมีการ redeploy ใหม่ — หากใช้งานจริงกับทีมประจำ แนะนำย้าย Backend ไป VPS ด้านล่างเพื่อเก็บข้อมูลถาวร

---

### สเปกเครื่องที่แนะนำ (กรณีรันเองบน VPS)
- **VPS โซนสิงคโปร์ หรือไทย** (Ping ต่ำสำหรับทีมในไทย เช่น 1–2 vCPU, RAM 2 GB ขึ้นไป, Disk 20 GB+, Ubuntu 24.04 พร้อม Docker และ Docker Compose)
- **Domain Name** ชี้ DNS `A` record มายัง IP ของ VPS (เช่น `office.yourcompany.com`)
- **Firewall Ports ที่ต้องเปิด:**
  - `80/tcp`, `443/tcp` (สำหรับ HTTP -> HTTPS redirect และเว็บ/WebSocket ผ่าน Caddy)
  - หากใช้ Self-hosted LiveKit: เปิดเพิ่ม `7880/tcp`, `7881/tcp` และ `50000-50100/udp`

---

### แบบ A: Deploy ด้วย Docker Compose + Caddy + LiveKit Cloud (แนะนำสำหรับเริ่มใช้งานเร็ว)

1. สร้างโปรเจกต์ฟรีบน [LiveKit Cloud](https://livekit.io/) แล้วนำ `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` มาเตรียมไว้ (หรือเว้นว่างไว้ก่อนถ้าทีมมี 2–5 คนและต้องการใช้ WebRTC P2P)
2. บน VPS ให้ clone โค้ดและสร้างไฟล์ `.env`:
   ```bash
   cp .env.example .env
   ```
   แก้ไขค่าใน `.env` ให้ตรงกับ Production:
   ```env
   PORT=3001
   DATABASE_URL=sqlite:///data/workspace.db
   FRONTEND_DIST=/app/frontend/dist
   JWT_SECRET=<สุ่มรหัสยาวอย่างน้อย 32 ตัวอักษร>
   CORS_ORIGIN=https://office.yourcompany.com
   APP_DOMAIN=office.yourcompany.com

   # ใส่ค่าจาก LiveKit Cloud (หรือเว้นว่างเพื่อใช้ WebRTC P2P)
   LIVEKIT_URL=wss://your-project.livekit.cloud
   LIVEKIT_API_KEY=APIxxxxxxxx
   LIVEKIT_API_SECRET=xxxxxxxxxxxxxxxxxxxxxxxx
   ```
3. Build และรันด้วย Docker Compose จากโฟลเดอร์รากของโปรเจกต์:
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml up -d --build
   ```
4. ตรวจสอบสถานะและ Healthcheck:
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml ps
   curl -fsS https://office.yourcompany.com/api/health
   ```
ข้อมูล SQLite จะถูกเก็บถาวรใน Docker volume ชื่อ `app_data` (`/data/workspace.db`) ไม่หายเมื่ออัปเดต container

---

### แบบ B: Deploy แบบ Self-hosted 100% (รวม LiveKit Server ในเครื่องเดียว)

เหมาะสำหรับทีมที่ต้องการควบคุม Media Server เองทั้งหมดโดยไม่พึ่งบริการภายนอก:

1. ชี้ DNS `A` record เพิ่มอีก 1 subdomain สำหรับ LiveKit (เช่น `livekit.yourcompany.com`) มายัง IP ของ VPS
2. แก้ไฟล์ `deploy/livekit.yaml` ตั้งค่า `keys:` ให้เป็น key/secret ที่ปลอดภัยของทีม
3. เปิดคอมเมนต์บล็อก `livekit.yourcompany.com` ท้ายไฟล์ `deploy/Caddyfile` เพื่อให้ Caddy proxy WebSocket ไปยัง `livekit:7880` ผ่าน HTTPS/WSS
4. ตั้งค่า `.env` ให้ตรงกับ `deploy/livekit.yaml`:
   ```env
   APP_DOMAIN=office.yourcompany.com
   CORS_ORIGIN=https://office.yourcompany.com
   LIVEKIT_URL=wss://livekit.yourcompany.com
   LIVEKIT_API_KEY=workspace_lk_key
   LIVEKIT_API_SECRET=<secret เดียวกับใน deploy/livekit.yaml>
   ```
5. สตาร์ตพร้อมโปรไฟล์ `selfhost-livekit`:
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml --profile selfhost-livekit up -d --build
   ```

---

### เปรียบเทียบ LiveKit Cloud vs Self-hosted LiveKit vs WebRTC P2P

| โหมด | การตั้งค่า | เหมาะกับใคร |
|---|---|---|
| **WebRTC P2P (Built-in)** | ไม่ต้องใส่ `LIVEKIT_*` | ทดสอบระบบ หรือทีมเล็ก 2–5 คนที่ไม่ต้องการตั้ง Media Server |
| **LiveKit Cloud** | ใส่ `LIVEKIT_URL`, `KEY`, `SECRET` | ทีม 5–50 คน อยากเปิดใช้งานเร็ว ไม่ต้องจัดการ UDP firewall / TURN เอง |
| **Self-hosted LiveKit** | เปิด `--profile selfhost-livekit` | องค์กรที่ต้องการเก็บทราฟฟิกเสียง/หน้าจอทั้งหมดไว้บนเซิร์ฟเวอร์ของตัวเอง |
