# Redesign v2: audit và kế hoạch thiết kế (chỉ thiết kế, chưa code)

Ngày: 2026-11-25. Phạm vi: toàn bộ 40 route trong `apps/web/src/app` (public 5, auth 2, candidate 10, recruiter 13, admin 12 gồm operations/notifications).
Nguồn kiểm tra: grep trên `apps/web/src/{features,components,app}`, đọc `app-shell.tsx`, `page-header.tsx`, `page-empty-state.tsx`, `status-badge.tsx`, skill ReUI (`compose`, `layout`, `anti-patterns`).
**Không chụp được màn hình**: web/API không chạy lúc audit (port 3000/4000 từ chối kết nối). Mọi kết luận dưới đây là từ source, chưa phải từ ảnh.

## 1. Audit

### 1.1 Số liệu

| Chỉ số                                | Hiện trạng                                                                                                                                                                                                                | Chuẩn shadcn/ReUI                                        | Đánh giá                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------- |
| Bảng dữ liệu dùng `DataGrid` (ReUI)   | 1 file (`skill-directory-table`)                                                                                                                                                                                          | mọi bảng quản trị                                        | 14 màn còn bảng shadcn `Table` viết tay |
| Màn có bảng viết tay                  | admin x9 (users, companies, company-detail, jobs, applications, ai-runs, audit-events, recruiter-requests, operations), candidate applications, recruiter x4 (applicants, companies, company-hub, jobs-manage, analytics) | `DataGrid` trong `Frame`                                 | lệch                                    |
| `Frame` (ReUI)                        | 1 file                                                                                                                                                                                                                    | bề mặt chuẩn cho dữ liệu                                 | gần như chưa dùng                       |
| Panel dựng tay `div rounded-* border` | 88 chỗ / 46 file (home views, recruiter-home, operations...)                                                                                                                                                              | `Card` hoặc `Frame`                                      | lệch, mỗi chỗ một padding/radius        |
| `space-y-*` / `space-x-*`             | 191 chỗ / 56 file                                                                                                                                                                                                         | `flex flex-col gap-*`                                    | lệch                                    |
| `Badge variant="secondary"`           | 38 chỗ / 23 file                                                                                                                                                                                                          | nhãn trung tính = `outline`, trạng thái = `<tone>-light` | lệch                                    |
| `StatusBadge`                         | chấm màu + Badge, bảng ánh xạ trạng thái tự định nghĩa                                                                                                                                                                    | 1 badge `<tone>-light` mỗi hàng, không chấm              | lệch                                    |
| `PageEmptyState`                      | 84 chỗ; viền nét đứt, tiêu đề serif, `rounded-xl` đè lên `Empty`                                                                                                                                                          | `Empty` của shadcn, không tự bo                          | trùng nhiệm vụ, ghi đè style            |
| Loader/Spinner làm trạng thái tải     | 77 chỗ / 28 file song song với 198 `Skeleton`                                                                                                                                                                             | `Skeleton` đúng layout                                   | không nhất quán                         |
| `Tabs`                                | 2 file                                                                                                                                                                                                                    | archetype "horizontal tabs" cho trang nhiều view         | chưa dùng cho record detail             |
| `Stepper`, `Timeline`                 | 2 và 1 file                                                                                                                                                                                                               | đúng chỗ (tiến trình phân tích, hoạt động đơn)           | tốt                                     |
| `Kanban`, `EventCalendar`, `Sortable` | 0                                                                                                                                                                                                                         | có sẵn trong ReUI                                        | cơ hội, xem 3.4                         |
| Bộ lọc                                | `CategoryFilter` 6 file, `FilterChips/TableFilters` 13 file, ReUI `Filters` 4 file                                                                                                                                        | `filters` sở hữu mọi lọc có điều kiện                    | 3 cơ chế song song                      |
| `shadow-*`                            | 31 chỗ / 19 file                                                                                                                                                                                                          | không `shadow-*` trên Card/Button/Input                  | cần rà                                  |
| `tabular-nums`                        | 40 chỗ                                                                                                                                                                                                                    | mọi số liệu                                              | chưa phủ hết                            |
| `loading.tsx`/`error.tsx`             | chỉ ở root                                                                                                                                                                                                                | mỗi vùng dữ liệu có empty/loading/error riêng            | thiếu cấp route                         |
| File view > 700 dòng                  | job-recommendations (971), jobs-list (927), job-detail (917), match-result-panel (853), resumes (704)                                                                                                                     | tách theo vùng                                           | khó bảo trì, khó thiết kế lại           |

### 1.2 Phát hiện theo nhóm

1. **Không có một họ container duy nhất.** Cùng một màn trộn `Card`, `section rounded-xl border bg-card`, `div rounded-xl border` và `Table` trần (recruiter-home, candidate-home, operations, analytics). Padding `p-4 sm:p-5` bị lặp bằng tay thay vì dùng slot của primitive.
2. **Bảng quản trị là điểm yếu lớn nhất.** 14 bảng tự dựng nghĩa là 14 bản sắp xếp/phân trang/trạng thái rỗng/tải/cuộn ngang riêng. Chỉ `skill-directory-table` đi đúng `DataGrid`.
3. **Ba hệ thống lọc.** Pills, chip tự viết, ReUI `Filters`. Người dùng gặp ba cách lọc khác nhau giữa jobs, applications, admin.
4. **Serif lan sang giao diện vận hành.** `PageHeader` dùng `text-display` (Source Serif 4) cho mọi tiêu đề trang, kể cả bảng admin. ReUI: màn vận hành phải dày, không hero.
5. **Trạng thái dùng bảng ánh xạ riêng** (`StatusBadge.dotColors`) thay cho variant Badge `*-light`; `PageEmptyState` ghi đè kiểu của `Empty`.
6. **Shell ổn** (shadcn `Sidebar` + `SidebarInset`, breadcrumb, cuộn riêng), nhưng: logo ô vuông `bg-brand` với icon `BriefcaseBusiness` chung chung; breadcrumb luôn 2 cấp cố định; không có thanh tìm/command palette; `p-4 sm:p-6 lg:p-8` gấp đôi so với Frame.
7. **Thiếu "điểm nhớ" theo đặc thù sản phẩm.** Điểm khác biệt của HireSense là bằng chứng truy ngược về CV (grounded quote). Hiện nằm rải trong `match-result-panel`, `cv-job-insights-panel`, `recruiter-application-result-view` với ba cách trình bày.
8. **Chưa kiểm chứng bằng mắt**: dialog, drawer, toast, loading, error, form tạo job, admin (trừ users), resume preview. Ledger `redesign-progress.md` tự ghi điều này.

## 2. Hướng thiết kế (kế hoạch theo skill frontend-design)

### 2.1 Quyết định giữ và đổi

Giữ nguyên token Emerald đã được duyệt (nền ngà `hue 95`, `--primary #047857`, `--brand #059669`, Geist + Source Serif 4). Lý do: người dùng đã chọn hướng này; yêu cầu lần này là chuẩn hóa thành phần, không đổi nhận diện.

Bài soát theo skill: nền ngà + serif là cụm mặc định của giao diện sinh tự động. Hai điều chỉnh để nó thành lựa chọn có chủ đích thay vì mặc định:

- Serif **chỉ** ở bề mặt đọc một lần (public, đầu trang candidate, auth, empty state lớn). Màn vận hành (recruiter, admin, bảng) dùng Geist `text-xl font-semibold tracking-tight`.
- **Một điểm nhớ duy nhất: "Evidence"** (mục 2.3). Mọi thứ còn lại im lặng, đúng thành phần shadcn/ReUI, không trang trí.

Bỏ `shadow-soft` trên Card/Frame; giữ viền `border` làm cấu trúc. Dark mode giữ cặp token hiện có.

### 2.2 Token rút gọn

| Vai trò                  | Giá trị                                                                                        | Ghi chú                    |
| ------------------------ | ---------------------------------------------------------------------------------------------- | -------------------------- |
| Nền                      | ngà `#FAF9F5` (token hiện có)                                                                  | không đổi                  |
| Bề mặt                   | `--card` ngà đậm hơn một bậc, không trắng tinh                                                 | không đổi                  |
| Chữ/hành động            | `--primary #047857`                                                                            | chữ, nút, link             |
| Điểm nhấn không phải chữ | `--brand #059669`                                                                              | chỉ viền, chấm tiến trình  |
| Marker bằng chứng        | `--primary-soft`                                                                               | nền gạch chân trích dẫn CV |
| Trạng thái               | `success/info/warning/destructive` qua `Badge *-light`                                         | không bảng màu riêng       |
| Kiểu chữ                 | Geist (UI, bảng, form); Source Serif 4 chỉ `text-display` ở public/candidate/auth              | không đổi                  |
| Bo góc, cao, padding     | do style `base-nova` quyết định; không `rounded-*`, `h-*`, `px-*` trên Button/Input/Card/Frame | theo ReUI                  |
| Khoảng cách              | `gap-1..2` trong hàng, `gap-3..4` giữa nhóm, `gap-6..8` giữa phần                              | cấm `space-y-*` mới        |

### 2.3 Điểm nhớ: Evidence

CV–JD match là điều khiến HireSense khác ATS thông thường. Trình bày bằng chứng như **ghi chú bên lề tài liệu**:

```
┌ Yêu cầu: "3+ năm Node.js" ─────────────────────────────┐
│ ▍…đã dẫn dắt dịch vụ NestJS phục vụ 2M request/ngày…   │  <- trích CV, nền primary-soft
│ ▍  CV · trang 2 · Kinh nghiệm                          │  <- nguồn, text-xs muted
│ Đáp ứng một phần: thiếu năm bắt đầu rõ ràng            │  <- kết luận 1 dòng + Badge warning-light
└────────────────────────────────────────────────────────┘
```

- Một component `EvidenceItem` (shadcn `Item` + trích dẫn có vạch trái `--brand`), dùng chung ở: kết quả match của candidate, bảng match của recruiter, panel insight CV–JD, giải thích gợi ý việc làm.
- Candidate không thấy phần trăm hay mức fit (đúng ràng buộc sản phẩm). Recruiter thấy bằng chứng + khoảng trống, không thấy tên pipeline/model (quy tắc non-admin).
- Chuyển động: không. Khi mở rộng một mục bằng chứng dùng `Collapsible` (phản hồi hành động, được phép).

### 2.4 Bản đồ archetype theo màn (1 archetype mỗi màn, theo ReUI `compose`)

Bề mặt: **Marketing** = đọc một lần, Card-led. **Operational** = làm việc hằng ngày, Frame-led, dày, không hero. **Flow** = hoàn thành rồi rời đi.

#### Public

| Route                           | Bề mặt          | Archetype                | Thành phần chính                                                                                                                                         |
| ------------------------------- | --------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                             | Marketing       | Marketing spine          | Headline serif + ô tìm việc (`InputGroup`) + `Button`; bằng chứng cụ thể (số tin, số công ty thật từ API) cạnh media; danh sách việc nổi bật bằng `Item` |
| `/jobs`                         | Marketing/duyệt | Danh sách + bộ lọc       | Cột lọc `filters` (desktop) / `Sheet` (dưới `md`), kết quả = danh sách `Item` có `CompanyLogo`, `Pagination`, `Empty`                                    |
| `/jobs/[id]`                    | Marketing       | Record detail            | Một `Card` nhiều phần có tiêu đề (đã chốt trước đó), cột phải `Card` công ty gọn, `Scrollspy` (ReUI) cho mục lục phần                                    |
| `/companies`, `/companies/[id]` | Marketing       | Danh sách; Record detail | giữ phiên bản redesign đầu (hai cột + aside, 3 ngành + `+N`) theo yêu cầu cũ                                                                             |

#### Auth

| Route                     | Bề mặt | Archetype            | Thành phần                                                                            |
| ------------------------- | ------ | -------------------- | ------------------------------------------------------------------------------------- |
| `/login`, `/verify-email` | Flow   | Auth card `max-w-sm` | `Card`, `Field`, `InputOTP`, 1 `Button` full-width, link phụ; lỗi inline bằng `Alert` |

#### Candidate

| Route                          | Bề mặt          | Archetype               | Thành phần                                                                                                                                        |
| ------------------------------ | --------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/candidate`                   | Operational nhẹ | Dashboard grid          | KPI = 4 `Card` (số dẫn đầu, 1 icon xám, không ô tròn màu); dưới là 1 `Frame` "đơn gần đây" (`DataGrid` gọn) + `Card` nhắc việc (hoàn thiện hồ sơ) |
| `/candidate/applications`      | Operational     | Table-backed management | `Frame` > toolbar (`filters`) > `DataGrid` > phân trang                                                                                           |
| `/candidate/applications/[id]` | Operational     | Record detail           | Header (tên việc, `StatusBadge`), cột chính: Evidence + `Timeline`; cột phải: sự kiện phỏng vấn                                                   |
| `/candidate/recommendations`   | Operational     | Danh sách               | `Item` + Evidence rút gọn, trạng thái chạy bằng `Stepper`/`Spinner` đã có                                                                         |
| `/candidate/saved-jobs`        | Operational     | Danh sách               | `Item`, `Empty` với 1 nút "Xem việc làm"                                                                                                          |
| `/candidate/resumes` + preview | Operational     | Danh sách + viewer      | `Frame` danh sách phiên bản; preview giữ PDF viewer, panel phân tích dạng `Tabs`                                                                  |
| `/candidate/profile`           | Operational     | Vertical rail settings  | rail trái (Hồ sơ, Học vấn, Kinh nghiệm, Kỹ năng, Liên hệ), 1 phần mỗi lần; dưới `md` rail ngang                                                   |
| `/candidate/settings`          | Operational     | Vertical rail settings  | Giao diện, Ngôn ngữ, Bố cục, Thông báo, Cá nhân hóa việc làm                                                                                      |
| `/candidate/notifications`     | Operational     | Danh sách               | `Item` + nhóm theo ngày, `Empty`                                                                                                                  |

#### Recruiter

| Route                                                 | Bề mặt             | Archetype                                                                    | Thành phần                                                                                    |
| ----------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `/recruiter`                                          | Operational        | Dashboard grid                                                               | KPI `Card` x4; 1 `Frame` "cần xử lý" (`DataGrid`); biểu đồ nhỏ (shadcn `chart`)               |
| `/recruiter/companies`, `/new`                        | Operational / Flow | Table-backed; Wizard `Dialog` hoặc form trang                                | `DataGrid` trong `Frame`; tạo công ty bằng form `Field` một cột                               |
| `/recruiter/companies/[id]` (hub)                     | Operational        | Horizontal tabs (Tổng quan, Tin tuyển dụng, Ứng viên, Phân tích, Thành viên) | `Tabs` dưới header, 1 cột nội dung                                                            |
| `…/jobs`, `…/jobs/new`, `…/jobs/[id]`                 | Operational        | Table-backed; Wizard/Frame stack                                             | job form theo `Stepper` (Thông tin, Yêu cầu, Quyền lợi, Xem lại) trong trang; bản nháp lưu rõ |
| `…/jobs/[id]/applications`, `/recruiter/applications` | Operational        | Table-backed + Board                                                         | `DataGrid` + `filters`; tùy chọn chế độ Board bằng `kanban` (xem 3.4)                         |
| `…/applications/[id]`                                 | Operational        | Record detail                                                                | Header + trạng thái + hành động; cột chính Evidence + Timeline; cột phải hồ sơ/phỏng vấn      |
| `…/analytics`                                         | Operational        | Dashboard grid                                                               | KPI + `chart` + 1 `DataGrid`                                                                  |
| `/recruiter/profile`, `/notifications`                | Operational        | Frame stack; Danh sách                                                       |                                                                                               |

#### Admin

| Route                                                                                                                 | Bề mặt      | Archetype               | Thành phần                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/admin`                                                                                                              | Operational | Dashboard grid          | KPI `Card`, Frame "hàng đợi cần xử lý"                                                                                                                                                                   |
| `/admin/users`, `/companies`, `/jobs`, `/applications`, `/ai-runs`, `/audit-events`, `/recruiter-requests`, `/skills` | Operational | Table-backed management | **Cùng một khung**: `Frame` > `filters` > `DataGrid` (`manualPagination`, `rowCount`) > hành động hàng bằng `DropdownMenu` ghost; thao tác đổi trạng thái qua `AlertDialog` + ô lý do (đã yêu cầu audit) |
| `/admin/companies/[id]`                                                                                               | Operational | Record detail + `Tabs`  |                                                                                                                                                                                                          |
| `/admin/notifications`, `/operations`                                                                                 | Operational | Frame stack / Dashboard | `Frame` theo nhóm, số liệu hàng đợi bằng `Card` KPI                                                                                                                                                      |

### 2.5 Wireframe hai khung dùng nhiều nhất

Table-backed management (14 màn dùng chung):

```
┌ PageHeader (sans, trái: tiêu đề + 1 mệnh đề)      [Nút chính] ┐
├ Frame ──────────────────────────────────────────────────────┤
│ [Tìm…]  [+ Bộ lọc]  chip lọc đang bật…       [Cột] [Xuất]   │
│ ┌ DataGrid ───────────────────────────────────────────────┐ │
│ │ Tên ▲ │ Trạng thái │ Cập nhật │                     ⋯   │ │
│ │ …                                                       │ │
│ └─────────────────────────────────────────────────────────┘ │
│ 1–20 / 134                                   ‹ 1 2 3 … ›    │
└─────────────────────────────────────────────────────────────┘
```

Record detail:

```
┌ Tiêu đề · Badge trạng thái                  [Outline] [Chính] ┐
├──────────────────────────────────┬──────────────────────────┤
│ Cột chính (Card/Frame)           │ Cột phụ: dữ kiện         │
│  Evidence …                      │  Công ty / hạn / người   │
│  Timeline …                      │  Phỏng vấn sắp tới       │
└──────────────────────────────────┴──────────────────────────┘
dưới lg: cột phụ xếp dưới
```

Căn lề: trái hết; số trong bảng căn phải với `tabular-nums`; không căn giữa trừ auth card và empty state.

### 2.6 Bộ thành phần

Thứ tự ưu tiên khi lấp mỗi vùng: ReUI sở hữu việc (`data-grid`, `filters`, `kanban`, `stepper`, `timeline`, `scrollspy`) > shadcn (`Tabs`, `Dialog`, `AlertDialog`, `Sheet`, `Empty`, `Skeleton`, `sonner`, `Item`, `Field`, `InputGroup`, `Collapsible`, `Sidebar`, `Chart`) > gói tự viết nhỏ.

| Thành phần                                                    | Quyết định                                                                                                                            |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `PageHeader`                                                  | giữ API, thêm biến thể `serif` (mặc định `false`); sans cho vận hành                                                                  |
| `PageEmptyState`                                              | thay bằng `Empty` thuần với 1 nút; xóa lớp ghi đè `rounded-xl border-dashed`                                                          |
| `StatusBadge`                                                 | viết lại thành bảng `status -> variant` (`success-light` / `warning-light` / `destructive-light` / `info-light` / `outline`), bỏ chấm |
| `CategoryFilter`, `FilterChips`, `TableFilters`               | gộp về ReUI `Filters`; giữ pills chỉ cho tab trạng thái ≤ 8 giá trị (quy tắc AGENTS.md)                                               |
| `DataTable` wrapper mới (`components/reui/app-data-grid.tsx`) | 1 wrapper quanh `DataGrid` nhận cột, `rowCount`, `isLoading`, `i18n` (next-intl), `emptyState`, `onRetry`                             |
| `EvidenceItem` / `EvidenceList` (mới, `components/evidence`)  | mục 2.3                                                                                                                               |
| `MetricCard` (mới)                                            | số dẫn đầu `text-2xl font-semibold tracking-tight tabular-nums`, nhãn, 1 icon xám                                                     |
| `RecordLayout` (mới)                                          | khung 2 cột + dưới `lg` xếp dọc                                                                                                       |
| `SettingsRail` (mới)                                          | rail trái / ngang dưới `md`                                                                                                           |
| `loading.tsx` + `error.tsx` theo nhóm route                   | `candidate/`, `recruiter/`, `admin/`: Skeleton đúng layout, lỗi có Retry                                                              |

### 2.7 Trạng thái và chuyển động

- Mỗi vùng dữ liệu: **empty** (1 hành động), **loading** (`Skeleton` đúng layout, bỏ spinner toàn trang), **error** (inline + Retry).
- Chuyển động: **không có** màn vận hành. Public `/` được phép **một** lần vào trang (fade nhẹ khối headline). Thành phần cài sẵn giữ chuyển động riêng. Tôn trọng `prefers-reduced-motion`.
- Chất lượng nền: không cuộn ngang tại 390 px, focus nhìn thấy được, tương phản AA, light/dark đều chạy.

### 2.8 Soát kế hoạch so với brief

| Điểm bị nghi là mặc định        | Xử lý                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| Nền ngà + serif                 | giữ vì brief cũ chốt; thu hẹp serif vào bề mặt đọc một lần                                 |
| Thẻ giống hệt nhau ở mọi nơi    | KPI dùng Card, dữ liệu dùng Frame; record detail có hierarchy (1 cột chính, 1 cột dữ kiện) |
| Nhãn caps / eyebrow / chấm giữa | không dùng; ngăn cách inline bằng chấm `size-1` theo ReUI                                  |
| Bóng đổ mờ chung                | bỏ `shadow-soft`                                                                           |
| Điểm nhớ                        | Evidence, duy nhất                                                                         |

## 3. Kế hoạch triển khai (sau khi duyệt)

### 3.1 Làn (có thể song song, mỗi làn có chủ file riêng)

| Làn              | Phạm vi                                                                                                                                                | File chính                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| A. Nền tảng      | `PageHeader`, `PageEmptyState`->`Empty`, `StatusBadge`, `MetricCard`, `RecordLayout`, `SettingsRail`, `app-data-grid`, `EvidenceItem`, `loading/error` | `components/page`, `components/reui`, `components/evidence`, `app/*/loading.tsx` |
| B. Admin         | 9 màn -> `Frame` + `Filters` + `DataGrid`                                                                                                              | `features/admin/*`                                                               |
| C. Recruiter     | 13 route, hub dạng `Tabs`, job form `Stepper`, applicants `DataGrid`                                                                                   | `features/recruiter/*`, `features/matching/recruiter-*`                          |
| D. Candidate     | 10 route, profile/settings dạng rail, applications `DataGrid`                                                                                          | `features/candidate/*`, `features/resume-profile/*`, `features/notifications/*`  |
| E. Public + Auth | home, jobs, job detail, companies, login                                                                                                               | `features/public/*`, `features/auth/*`                                           |
| F. Evidence      | gộp match panel, insights, recommendations                                                                                                             | `features/matching/*`, `features/candidate/job-recommendations-view.tsx`         |

Làn A phải xong trước B–F (hợp đồng chung). B–F độc lập. Tách 5 file > 700 dòng trong lúc làm làn của chúng.

### 3.2 Thứ tự tối ưu rủi ro

1. A (nền tảng) -> 2. B (admin, 9 màn cùng khuôn, kiểm chứng `DataGrid` + i18n + phân trang server) -> 3. C, D, E, F.

### 3.3 Kiểm chứng mỗi làn

`pnpm --filter @hiresense/web typecheck`, `lint`, `i18n:check` (giữ parity vi/en, không chuỗi cứng); mở từng màn ở 1440/768/390, light + dark, kèm trạng thái empty/loading/error; Playwright audience (3 case lỗi sẵn: 3, 6, 8); cập nhật `docs/FRONTEND.md` và ledger.

### 3.4 Cần quyết định (ảnh hưởng phạm vi)

1. **Kanban cho ứng viên theo trạng thái** (recruiter). Cần chuyển trạng thái kéo-thả khớp luật chuyển trạng thái hiện có của API và audit; nếu không khớp thì giữ `DataGrid` + đổi trạng thái qua menu.
2. **Lịch phỏng vấn** bằng `event-calendar` (recruiter + candidate). Cần xác nhận dữ liệu interview đủ (múi giờ, thời lượng).
3. **Giữ hay bỏ serif ở đầu trang candidate.** Đề xuất giữ ở `/candidate` và recruiter không dùng.
4. **Cài thêm ReUI**: `frame` đã có; cần xác nhận cài `scrollspy`, `kanban` (nếu chọn). Free, không cần license.
5. **Pro blocks**: không dùng; giữ phạm vi shadcn + ReUI free + `@extend`.

### 3.5 Rủi ro

- `DataGrid` (TanStack v9) đã vào repo nhưng mới 1 màn dùng; phân trang/sắp xếp phía server và nhãn i18n phải được chứng minh ở làn B trước khi nhân rộng.
- Gộp ba hệ thống lọc đổi hành vi URL (nuqs). Phải giữ các tham số URL hiện có và quy tắc "bản nháp lọc ở local, chỉ đẩy lên URL khi rule đầy đủ".
- Xóa `shadow-soft`, `text-display` ở vận hành thay đổi ảnh chụp Playwright `-win32.png`; cần duyệt diff trước khi `qa:desktop:update`.
- Lỗi lint sẵn có (6 `set-state-in-effect`) và lỗi typecheck `@types/react` trùng không thuộc phạm vi này.
