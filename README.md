# 🏎️ Lamborghini Web Application — 3D Car Configurator & Dealership Platform

Ứng dụng web trưng bày, cấu hình siêu xe 3D thời gian thực và quản lý lịch hẹn / đại lý **Lamborghini** (Backend: **Spring Boot 4 / Java 21 / MariaDB** · Frontend: **React 19 / TypeScript / Vite / Three.js / TanStack Query / Tailwind CSS**).

---

## 🎬 Demo chức năng Cấu hình xe 3D (3D Car Configurator)

> Các bản ghi demo dưới đây hiển thị trực tiếp bằng `.gif` trên GitHub; nhấn vào liên kết `.mp4` bên dưới mỗi mục để xem video chất lượng đầy đủ.

### 1. Vào Configurator & Nạp mô hình 3D (`.glb` + Draco)
![Vào Configurator 3D](docs/videos/configurator/00-vao-configurator.gif)
*Video gốc:* [00-vao-configurator.mp4](docs/videos/configurator/00-vao-configurator.mp4)

### 2. Tùy biến màu sơn ngoại thất thời gian thực
![Tùy biến màu sơn](docs/videos/configurator/01-mau-son.gif)
*Video gốc:* [01-mau-son.mp4](docs/videos/configurator/01-mau-son.mp4)

### 3. Điều khiển góc nhìn 360° & Camera Preset (`OrbitControls`)
![Góc nhìn 360 độ](docs/videos/configurator/02-goc-nhin.gif)
*Video gốc:* [02-goc-nhin.mp4](docs/videos/configurator/02-goc-nhin.mp4)

### 4. Đổi mâm xe (`wheelSwap`) & màu kẹp phanh
![Đổi mâm và kẹp phanh](docs/videos/configurator/03-mam-va-kep-phanh.gif)
*Video gốc:* [03-mam-va-kep-phanh.mp4](docs/videos/configurator/03-mam-va-kep-phanh.mp4)

### 5. Tùy biến nội thất, tổng kết cấu hình & mã chia sẻ
![Nội thất và tổng kết cấu hình](docs/videos/configurator/04-noi-that-tong-ket.gif)
*Video gốc:* [04-noi-that-tong-ket.mp4](docs/videos/configurator/04-noi-that-tong-ket.mp4)

---

## ✨ Tính năng chính

- **3D Car Configurator Studio:** Sử dụng trực tiếp `three.js` (`WebGLRenderer`, `OrbitControls`, `RoomEnvironment`, `GLTFLoader` + `DRACOLoader`) để xoay 360°, đổi màu sơn, mâm xe, kẹp phanh, nội thất, phát âm thanh động cơ, lưu cấu hình vào tài khoản và chia sẻ qua mã (`?code=`).
- **Trưng bày & Tìm kiếm xe:** Xem chi tiết thông số từng dòng xe (Revuelto, Temerario, Huracán, Urus), tìm kiếm lọc theo giá/dòng xe, bản đồ Showroom tương tác (`Leaflet` + ArcGIS tiles).
- **Không gian cá nhân (`/my-space`) phân quyền theo vai trò:**
  - **Customer:** Quản lý lịch hẹn (đặt, xem, hủy, đổi lịch ≥ 24h), xem cấu hình đã lưu, cập nhật thông tin cá nhân.
  - **Dealer:** Tiếp nhận, xác nhận/từ chối lịch hẹn, quản lý khách hàng thuộc showroom.
  - **Admin (`SUPER_ADMIN` / `ADMIN_QUAN_LY_SHOWROOM`):** Quản lý xe, tùy chọn cấu hình, khách hàng, showroom, phân công/điều chuyển Dealer và thống kê xuất PDF.
- **Trợ lý AI & Thông báo:** Chatbot AI Assistant hỗ trợ tư vấn (Spring AI + Gemini + Vector Store) và hệ thống thông báo theo thời gian thực.

---

## 🛠️ Công nghệ sử dụng

| Tầng | Công nghệ |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query 5, React Router 7, Three.js (`^0.187.0`), Leaflet, GSAP |
| **Backend** | Java 21, Spring Boot 4, Spring Security (JWT + Google OAuth), Spring Data JPA / Hibernate, Spring AI (Gemini) |
| **Database** | MariaDB (hỗ trợ Vector Store) |
| **Tài liệu & Test** | OpenAPI (`backend/openapi.yaml`), Postman Collection (`docs/Lamborghini_API_Collection.json`), JUnit 5, Mockito, MockMvc |

---

## 1. Yêu cầu môi trường

Đảm bảo máy của bạn đã cài đặt các công cụ sau:

- **Git**
- **JDK 21** (kiểm tra bằng `java -version`)
- **Node.js** (khuyến nghị bản LTS >= 20)
- **pnpm** (cài đặt nếu chưa có: `npm install -g pnpm`)

> **Lưu ý:** Backend sử dụng Maven Wrapper (`mvnw` / `mvnw.cmd`) có sẵn trong thư mục `backend/`, không cần cài Maven thủ công.

---

## 2. Clone dự án

```bash
git clone <url-repository>
cd Lamborghini
```

---

## 3. Cấu hình biến môi trường (`.env`)

Dự án yêu cầu 2 file `.env` riêng cho Backend và Frontend (**liên hệ thành viên trong nhóm để nhận 2 file `.env` đã cấu hình sẵn**):

1. Đặt file `.env` của Backend vào `backend/.env`
2. Đặt file `.env` của Frontend vào `frontend/.env`

<details>
<summary>Tham khảo cấu trúc biến môi trường (nếu tự cấu hình từ .env.example)</summary>

- **Backend** (`backend/.env.example` -> `backend/.env`):
  - `DB_URL`, `DB_USERNAME`, `DB_PASSWORD`: Thông tin kết nối MariaDB (hỗ trợ Vector Store)
  - `MAIL_USERNAME`, `MAIL_PASSWORD`: Tài khoản Gmail SMTP gửi email xác thực
  - `JWT_SECRET`: Khóa ký JWT
  - `GOOGLE_CLIENT_ID`: Google OAuth Client ID
  - `GEMINI_API_KEY`: API key cho tính năng AI Assistant (Google Gemini)
- **Frontend** (`frontend/.env.example` -> `frontend/.env`):
  - `VITE_GOOGLE_CLIENT_ID`: Google OAuth Client ID

</details>

---

## 4. Chạy Backend (Spring Boot)

Mở terminal tại thư mục gốc và di chuyển vào `backend`:

```bash
cd backend
```

**Trên Windows (PowerShell / CMD):**

```powershell
.\mvnw.cmd spring-boot:run
```

**Trên macOS / Linux:**

```bash
./mvnw spring-boot:run
```

Backend mặc định chạy tại: `http://localhost:8080`

---

## 5. Chạy Frontend (React + Vite)

Mở một terminal mới tại thư mục gốc và di chuyển vào `frontend`:

```bash
cd frontend
pnpm install
pnpm dev
```

Frontend mặc định chạy tại: `http://localhost:5173` (đã cấu hình proxy `/api` và `/images` trỏ về `http://localhost:8080`).

---

## 6. Kiểm tra các lệnh hữu ích khác

- **Build Frontend (kiểm tra TypeScript & bundle):**
  ```bash
  cd frontend
  pnpm build
  ```
- **Chạy test Backend:**
  ```bash
  cd backend
  .\mvnw.cmd test   # hoặc ./mvnw test trên macOS/Linux
  ```
